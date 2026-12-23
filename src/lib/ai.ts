/* eslint-disable @typescript-eslint/no-require-imports */
import { setAISignal } from '@/lib/ai-signal';
import { DEVICE_CONTEXT, PHONE_CHAT_CAP, PHONE_PROMPT_CAP, phoneAnswerFor, phoneWindowFor, setPhoneWindow } from '@/lib/ai-context';
import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as Device from 'expo-device';

import { askCloud, cleanAnswer, getEngine, getKey, setEngine as saveEngine } from '@/lib/cloud-ai';
import { engineKind } from '@/lib/ai-engine';
import { askAnthropic, getAnthropicKey } from '@/lib/anthropic-ai';
import { askOllama, getOllamaKey } from '@/lib/ollama-ai';
import { composeSystem, PROFILE_HEADER, profileBlock } from '@/lib/ai-profile';
import { cloudAllows, cloudConsent, cloudReady, setActiveCloud, type CloudProvider } from '@/lib/consent';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';
import { onModelError, refreshStaleModels } from '@/lib/model-cache';
import { runTool, textToolCalls, toolByName, type SensorTool } from '@/lib/sensor-tools';
import { hideToolText, pickTools, TOOL_ANSWER_MAX, TOOL_ROOM, toolBlock, withChecks, withTools } from '@/lib/ai-tools';
import { defaultDeviceModel, fitForPhone, isTooLong, phoneBudget, PHONE_CHARS_PER_TOKEN } from '@/lib/ai-fit';
import Engine from '@/lib/engine';
import { inExpoGo } from '@/lib/native';
import { phoneWords } from '@/lib/platform-words';
import { loadForm, toProfile } from '@/lib/profile';

/**
 * Where AI answers come from (docs/ai-v2.md), in the order the app offers them:
 * 1. 'device':           Gemma 4 on the phone. The default and the point of the app. Nothing leaves the phone.
 * 2. a Google model id:  the person's own Google key, for bigger Gemma models (cloud-ai.ts). Needs consent.
 * 3. a "claude-…" id:    the person's own Anthropic key, under "Other options" (anthropic-ai.ts). Needs consent.
 * 4. "ollama:<model>":   the person's own Ollama key (Ollama's cloud), under "Other options" (ollama-ai.ts). Needs consent.
 * There is no Super Health server in between: keys go only from the phone to Google, Anthropic or Ollama.
 *
 * Gemma 4 running on the phone through LiteRT-LM. Nothing is sent to a server: the model file
 * is downloaded once and every answer is computed on the device. Two sizes to choose from.
 */
export type DeviceModel = { id: 'e2b' | 'e4b'; name: string; blurb: string; url: string; sha256: string; sizeGB: number };
export const DEVICE_MODELS: DeviceModel[] = [
  {
    id: 'e2b',
    name: 'Standard (3 GB)',
    blurb: phoneWords('Smaller and faster. Works on most iPhones.'),
    // Fine-tuned round 2 (docs/v2/on-device-model.md): Google's Gemma 4 E2B with our LoRA patch, full precision.
    url: 'https://huggingface.co/socrates73/superhealth-gemma-4-e2b/resolve/main/superhealth-gemma-4-e2b-r2.litertlm',
    sha256: '0662265f5d88006442ee318f1790c957ff0e6e5b158d4219b2a337ff1df06fdc',
    sizeGB: 3.0,
  },
  {
    id: 'e4b',
    name: 'Larger (3.7 GB)',
    blurb: phoneWords('Best on newer Pro iPhones. Use Wi-Fi to download it.'),
    url: 'https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm',
    sha256: '0b2a8980ce155fd97673d8e820b4d29d9c7d99b8fa6806f425d969b145bd52e0',
    sizeGB: 3.7,
  },
];
/** The on-phone model in use. Its fields change when the person picks the other size. */
export const MODEL: DeviceModel = { ...DEVICE_MODELS[0] };
const MODEL_KEY = 'hsl-ai-device-model';
// E2B keeps the original key so people who already downloaded it are not asked again.
const readyKey = (id: string) => (id === 'e2b' ? 'hsl-ai-ready' : `hsl-ai-ready-${id}`);
// The flag holds the checksum of the file that loaded, so a new model file (same size name, new address)
// counts as not downloaded: the Wi-Fi and free-space checks run again before the bigger download.
const readyFor = (id: string) => DEVICE_MODELS.find((x) => x.id === id)?.sha256 ?? '1';
/** Earlier files for a size, removed once the new one loads so the phone doesn't keep both. */
const OLD_URLS: Record<string, string[]> = {
  e2b: ['https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm'],
};

/**
 * LiteRT-LM runs Gemma 4 on iPhone and on Android (arm64, API 26+; the config plugin sets that up).
 * On Android the model file is kept in the app's private files folder (files/models) and the GPU
 * runs it through OpenCL, falling back to the CPU by itself when a phone has no usable GPU driver.
 */
function lib(): any | null {
  if (inExpoGo || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return null;
  try {
    return require('react-native-litert-lm');
  } catch {
    return null;
  }
}
export const aiSupported = () => !!lib();

/**
 * The least memory (total RAM the phone reports) each size needs on Android. Phones sold as "4 GB"
 * report about 3.6 GB, so these sit a little under the 4 GB and 6 GB that LiteRT-LM lists.
 * iPhones are not checked here: the library's own pre-flight check covers them, as before.
 */
const MIN_RAM_GB: Record<DeviceModel['id'], number> = { e2b: 3.4, e4b: 5.4 };
type DeviceFacts = { totalMemoryBytes: number; gpuAvailable: boolean };
function deviceFacts(): DeviceFacts | null {
  try {
    const d = lib()?.getDeviceInfo?.();
    return d && typeof d.totalMemoryBytes === 'number' ? d : null;
  } catch {
    return null;
  }
}
/** This phone's memory in GB (rounded), or null if it can't be read. */
export function deviceRamGB(): number | null {
  const d = deviceFacts();
  return d && d.totalMemoryBytes > 0 ? Math.round((d.totalMemoryBytes / 1e9) * 10) / 10 : null;
}
/**
 * iPhones: the bigger size needs about 8 GB of memory (iPhone 15 Pro and newer Pro models; an
 * iPhone 14 Pro Max has 6 GB). An 8 GB iPhone reports a little under 8.
 */
const MIN_RAM_GB_IOS: Record<DeviceModel['id'], number> = { e2b: 3.4, e4b: 7.0 };
/** The memory this size needs on this kind of phone, in GB (rounded up for the message). */
export const needRamGB = (id: DeviceModel['id']) => Math.ceil(Platform.OS === 'ios' ? MIN_RAM_GB_IOS[id] : MIN_RAM_GB[id]);
/** False when this phone has too little memory for this size (then say so, and offer E2B or the person's own Google key). */
export function deviceFits(id: DeviceModel['id'] = MODEL.id): boolean {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return true;
  const ram = deviceRamGB();
  const min = Platform.OS === 'ios' ? MIN_RAM_GB_IOS[id] : MIN_RAM_GB[id];
  return ram === null || ram >= min;
}
/** GPU when the phone has a GPU driver LiteRT-LM can use; otherwise CPU (slower, still private). */
function backendFor(): 'gpu' | 'cpu' {
  if (Platform.OS !== 'android') return 'gpu';
  return deviceFacts()?.gpuAvailable === false ? 'cpu' : 'gpu';
}
/** The on-phone AI library, for the embedder (knowledge graph search). */
export const aiLib = () => lib();
/** Current AI state outside React. */
export const aiState = () => state;

export const SYSTEM = `You are the assistant inside Super Health, an educational health app.
Rules:
- You give general health education only. You do not diagnose, prescribe or replace a clinician.
- Never tell anyone to stop, skip or change a prescription. Say to talk to their prescriber or pharmacist.
- If something sounds like an emergency (chest pain, stroke signs, trouble breathing, thoughts of self-harm), say to call 911 or 988 now.
- Use plain words a 12-year-old could follow. Keep answers short: a few sentences or a short list.
- If you are not sure, say so.
- Answer in the same language the person writes in.`;

type State = {
  status: 'off' | 'downloading' | 'loading' | 'ready' | 'error';
  progress: number;
  error: string;
  busy: boolean;
  engine: string; // 'device' (Gemma on the phone), a Google model id or a "claude-…" id (own keys)
  hasKey: boolean; // a Google key is saved
  hasAnthropicKey: boolean;
  hasOllamaKey: boolean;
  deviceModel: DeviceModel['id'];
  /** Why the model download didn't start: on cellular (ask first), offline, not enough free space, or not enough memory (RAM). */
  hold: 'none' | 'cellular' | 'offline' | 'space' | 'memory';
  /** For hold 'memory': this phone's RAM in GB (0 when unknown) and what the chosen size needs. */
  ramGB: number;
  /** Tokens the on-phone model was loaded with (8K, or more on phones with more memory). */
  phoneWindow: number;
  needRamGB: number;
  /** GB of free space the download needs, and GB free now (for hold 'space'). */
  needGB: number;
  freeGB: number;
  /** The person chose "Wait for Wi-Fi": the download starts by itself when Wi-Fi is back (while the app is open). */
  waitingWifi: boolean;
  /** The phone left Wi-Fi while the model was downloading. */
  offWifi: boolean;
  /** The other size downloading in the background while the current one keeps answering (0..1). */
  switching: { id: DeviceModel['id']; progress: number } | null;
  /** The bigger size couldn't load on this phone, so the app went back to the size that works. */
  switchNote: '' | 'memory' | 'failed';
};
let state: State = {
  status: 'off',
  progress: 0,
  error: '',
  busy: false,
  engine: 'device',
  hasKey: false,
  hasAnthropicKey: false,
  hasOllamaKey: false,
  deviceModel: 'e2b',
  hold: 'none',
  ramGB: 0,
  phoneWindow: DEVICE_CONTEXT,
  needRamGB: 0,
  needGB: 0,
  freeGB: 0,
  waitingWifi: false,
  offWifi: false,
  switching: null,
  switchNote: '',
};
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  setActiveCloud(cloudProvider(state));
  listeners.forEach((l) => l());
};
export function useAI() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

let llm: any = null;

/** Read the saved engine choice once at startup. */
export async function loadEngine() {
  const [engine, key, akey, dm, okey] = await Promise.all([
    getEngine(),
    getKey().catch(() => null),
    getAnthropicKey().catch(() => null),
    AsyncStorage.getItem(MODEL_KEY).catch(() => null),
    getOllamaKey().catch(() => null),
    cloudReady,
  ]);
  const first = dm ? null : defaultDeviceModel(!modelOnPhone('e2b') && (modelOnPhone('e4b') || !!(await AsyncStorage.getItem(readyKey('e4b')).catch(() => null))));
  let m = DEVICE_MODELS.find((x) => x.id === (dm ?? first)) ?? DEVICE_MODELS[0];
  // The bigger size was chosen on a phone without enough memory for it: use the smaller one, and say why.
  let tooBig = false;
  if (m.id === 'e4b' && !deviceFits('e4b') && aiSupported()) {
    m = DEVICE_MODELS[0];
    tooBig = true;
    await AsyncStorage.setItem(MODEL_KEY, 'e2b').catch(() => {});
  }
  if (m.id !== MODEL.id && !llm) Object.assign(MODEL, m);
  // A model in the cloud is used only with the person's own key, after they agreed to what is sent.
  const kind = engineKind(engine);
  const ok =
    (kind === 'google' && !!key && cloudConsent('google').agreed) ||
    (kind === 'anthropic' && !!akey && cloudConsent('anthropic').agreed) ||
    (kind === 'ollama' && !!okey && cloudConsent('ollama').agreed);
  set({ engine: ok ? engine : 'device', hasKey: !!key, hasAnthropicKey: !!akey, hasOllamaKey: !!okey, deviceModel: MODEL.id, ...(tooBig ? { switchNote: 'memory' as const, ramGB: deviceRamGB() ?? 0, needRamGB: needRamGB('e4b') } : {}) });
}

/** Switch between the two on-phone sizes. The other file stays on the phone unless removed. */
export async function chooseDeviceModel(id: DeviceModel['id']) {
  if (id === MODEL.id) return;
  const m = DEVICE_MODELS.find((x) => x.id === id);
  if (!m) return;
  // Say it up front, before a 3.7 GB download that can't run on this phone.
  if (!deviceFits(id)) {
    set({ switchNote: 'memory', ramGB: deviceRamGB() ?? 0, needRamGB: needRamGB(id) });
    return;
  }
  // The current size is answering and the new one isn't on the phone yet: keep answering with the
  // current one and download the new one in the background; switch when it's there.
  const R = lib()?.ModelRegistry;
  if (state.status === 'ready' && !modelOnPhone(id) && R?.resolveModel) {
    if (state.switching?.id === id) return;
    set({ switching: { id, progress: 0 }, switchNote: '' });
    try {
      await R.resolveModel(m.url, { sha256: m.sha256, onProgress: (p: number) => set({ switching: { id, progress: Math.min(p, 1) } }) });
    } catch (e: any) {
      set({ switching: null, error: e?.message ?? '' });
      return;
    }
    set({ switching: null });
    if (MODEL.id === id) return;
  }
  gen++;
  try {
    await llm?.unload();
  } catch {}
  llm = null;
  Object.assign(MODEL, m);
  await AsyncStorage.setItem(MODEL_KEY, id);
  stopWaiting();
  set({ status: 'off', progress: 0, error: '', deviceModel: id, hold: 'none', switchNote: '' });
  if (modelOnPhone(id)) startAI();
}
/** Clear the "went back to the smaller size" note. */
export const clearSwitchNote = () => set({ switchNote: '' });

// At startup: read the choice, then (in the background) refresh model lists older than a week and
// move off a model the provider no longer offers.
loadEngine()
  .then(() => refreshStaleModels())
  .then((changed) => (changed ? loadEngine() : undefined))
  .catch(() => {});

/** After a cloud call fails: if the model is gone, refresh the list and switch to the same tier. */
function afterCloudError(p: CloudProvider, e: unknown) {
  onModelError(p, e)
    .then((changed) => (changed ? loadEngine() : undefined))
    .catch(() => {});
}

export async function chooseEngine(id: string) {
  await saveEngine(id);
  await loadEngine();
  // Back to Gemma on the phone and it's already downloaded: start loading it now, so Ask doesn't offer a download.
  if (!cloudProvider(state) && aiSupported() && state.status === 'off' && (await aiDownloaded())) startAI();
}

/** Whose key answers right now, or null when Gemma on the phone answers. */
export function cloudProvider(s: State): CloudProvider | null {
  const kind = engineKind(s.engine);
  if (kind === 'google' && s.hasKey && cloudConsent('google').agreed) return 'google';
  if (kind === 'anthropic' && s.hasAnthropicKey && cloudConsent('anthropic').agreed) return 'anthropic';
  if (kind === 'ollama' && s.hasOllamaKey && cloudConsent('ollama').agreed) return 'ollama';
  return null;
}
/** True when answers can be produced right now: with the person's own key (agreed to), or on the phone. */
export const aiReady = (s: State) => !!cloudProvider(s) || s.status === 'ready';
export const usingCloud = (s: State) => !!cloudProvider(s);

// ---- Download precautions: Wi-Fi first, enough free space, no surprise data charges ----

type Net = typeof import('expo-network');
function net(): Net | null {
  try {
    return require('expo-network');
  } catch {
    return null; // a build made before expo-network was added: download as before
  }
}
type NetKind = 'wifi' | 'cellular' | 'offline' | 'unknown';
function netKind(s: { isConnected?: boolean; type?: string } | null | undefined): NetKind {
  const N = net();
  if (!N || !s) return 'unknown';
  if (s.isConnected === false || s.type === N.NetworkStateType.NONE) return 'offline';
  if (s.type === N.NetworkStateType.WIFI || s.type === N.NetworkStateType.ETHERNET) return 'wifi';
  if (s.type === N.NetworkStateType.CELLULAR) return 'cellular';
  return 'unknown';
}
async function currentNet(): Promise<NetKind> {
  try {
    return netKind(await net()!.getNetworkStateAsync());
  } catch {
    return 'unknown';
  }
}

/** Free space in bytes, or null if it can't be read. */
function freeBytes(): number | null {
  try {
    const { Paths } = require('expo-file-system') as typeof import('expo-file-system');
    const b = Paths.availableDiskSpace;
    return typeof b === 'number' && b > 0 ? b : null;
  } catch {
    return null;
  }
}
const GB = 1e9;
const HEADROOM_GB = 1;
const roundGB = (b: number) => Math.round((b / GB) * 10) / 10;

// The person said yes to cellular data for this download (until the app closes or the download ends).
let cellularOK = false;
let sub: { remove: () => void } | null = null;
function watchNet(on: boolean) {
  if (!on) {
    sub?.remove();
    sub = null;
    return;
  }
  if (sub) return;
  try {
    sub = net()?.addNetworkStateListener(onNetChange) ?? null;
  } catch {
    sub = null;
  }
}
function onNetChange(s: { isConnected?: boolean; type?: string }) {
  const k = netKind(s);
  if (state.waitingWifi && k === 'wifi') {
    set({ waitingWifi: false, hold: 'none' });
    startAI();
  } else if (state.hold === 'offline' && k === 'cellular') {
    set({ hold: 'cellular', waitingWifi: false }); // back online, but on cellular: ask first
  } else if (state.status === 'downloading') {
    // The library can't pause a download by hand. Leaving Wi-Fi usually drops it; then it waits for Wi-Fi below.
    set({ offWifi: k !== 'wifi' && k !== 'unknown' && !cellularOK });
  }
}

/** "Wait for Wi-Fi": start by itself as soon as the phone is on Wi-Fi (while the app is open). */
export async function waitForWifi() {
  cellularOK = false;
  set({ hold: 'none', waitingWifi: true, error: '' });
  watchNet(true);
  if ((await currentNet()) === 'wifi') {
    set({ waitingWifi: false });
    startAI();
  }
}
/** Stop waiting for Wi-Fi. Nothing downloads. */
export function stopWaiting() {
  if (state.waitingWifi || state.hold !== 'none') set({ waitingWifi: false, hold: 'none' });
  if (state.status !== 'downloading') watchNet(false);
}
/** The person chose to use cellular data for this download. */
export function downloadOnCellular() {
  cellularOK = true;
  set({ hold: 'none', waitingWifi: false });
  startAI();
}

/**
 * Download (first time) and load the model. Safe to call repeatedly. Before a download it checks
 * free space (model size + about 1 GB) and the connection: on Wi-Fi it starts; on cellular it asks
 * first (hold 'cellular'); offline it waits for Wi-Fi. A model already on the phone just loads.
 */
/** The working space (tokens) the loaded model got: the full size, or half when memory was short. */
let phoneContext = DEVICE_CONTEXT;
let gen = 0; // bumps when the size changes, so a load still running for the old size is dropped
export async function startAI() {
  const L = lib();
  if (!L || state.status === 'ready' || state.status === 'downloading' || state.status === 'loading') return;
  const mine = ++gen;
  const id = MODEL.id;
  try {
    // Android phones with too little memory: say so kindly before a 3 GB download that can't run.
    if (!deviceFits()) {
      set({ status: 'off', hold: 'memory', ramGB: deviceRamGB() ?? 0, needRamGB: needRamGB(MODEL.id), waitingWifi: false, error: '' });
      return;
    }
    const cached = await aiDownloaded();
    if (!cached) {
      const free = freeBytes();
      const need = MODEL.sizeGB + HEADROOM_GB;
      if (free !== null && free < need * GB) {
        set({ status: 'off', hold: 'space', needGB: need, freeGB: roundGB(free), waitingWifi: false, error: '' });
        return;
      }
      const k = await currentNet();
      if (k === 'offline') {
        set({ status: 'off', hold: 'offline', waitingWifi: true, error: '' });
        watchNet(true);
        return;
      }
      if (k === 'cellular' && !cellularOK) {
        set({ status: 'off', hold: 'cellular', waitingWifi: false, error: '' });
        return;
      }
      watchNet(true);
    }
    set({ status: cached ? 'loading' : 'downloading', progress: 0, error: '', hold: 'none', waitingWifi: false, offWifi: false });
    llm = llm ?? L.createLLM();
    // Full precision, always. Left unset, the graphics chip rounds to half precision and long prompts come back
    // with wrong numbers (glucose 113 read as 13, 1000 mg as 10000). Measured with scripts/chat-real-answers.ts.
    // The simulator reports a made-up 4 GB, so the memory check is skipped there (never on a phone).
    // No tools here: the library fixes them for as long as the model is loaded, so all 30 went with every question and
    // pushed the person's records out of the window. ask() describes the few that fit each question (ai-tools.ts).
    const load = (ctx: number, extra: Record<string, unknown> = {}) =>
      llm.loadModel(
        MODEL.url,
        { backend: backendFor(), systemPrompt: SYSTEM, maxContextTokens: ctx, maxOutputTokens: phoneAnswerFor(ctx), temperature: 0.4, speculativeDecodingMode: specMode, activationDataType: 'f32', ...(Device.isDevice ? {} : { forceLoad: true }), ...extra },
        {
          sha256: MODEL.sha256,
          onProgress: (p: number) => {
            if (p >= 1) set({ status: 'loading', progress: 1, offWifi: false });
            else set({ progress: p });
          },
        },
      );
    // The library refuses a load its memory check thinks won't fit. Before giving up on this size,
    // try lighter settings: half the working space, then the same on the CPU
    // (which needs less memory than the graphics chip, and is slower).
    // Bigger phones get a bigger window (ai-context.ts phoneWindowFor); each refusal halves it down to 8K first.
    const tries: { ctx: number; extra: Record<string, unknown> }[] = [];
    for (let w = phoneWindowFor(deviceRamGB(), MODEL.id); w >= DEVICE_CONTEXT; w /= 2) tries.push({ ctx: w, extra: {} });
    tries.push({ ctx: DEVICE_CONTEXT / 2, extra: {} }, { ctx: DEVICE_CONTEXT / 2, extra: { backend: 'cpu' } });
    for (let i = 0; ; i++) {
      try {
        await load(tries[i].ctx, tries[i].extra);
        phoneContext = tries[i].ctx;
        setPhoneWindow(phoneContext);
        set({ phoneWindow: phoneContext });
        break;
      } catch (e1) {
        if (!L.isMemoryError?.(e1) || mine !== gen || i === tries.length - 1) throw e1;
        console.warn('ai: not enough free memory, trying lighter settings', i + 1, (e1 as Error)?.message);
      }
    }
    if (mine !== gen || id !== MODEL.id) return; // the size changed while this one loaded
    await AsyncStorage.setItem(readyKey(id), readyFor(id));
    for (const old of OLD_URLS[id] ?? []) {
      if (old === MODEL.url) continue;
      try {
        if (L.ModelRegistry?.isCached?.(old)) L.ModelRegistry.deleteFile(old);
      } catch {}
    }
    cellularOK = false;
    watchNet(false);
    set({ status: 'ready', progress: 1, offWifi: false });
  } catch (e: any) {
    if (mine !== gen || id !== MODEL.id) return;
    // The bigger size won't run here but the smaller one is on the phone: go back to it, and say so.
    if (id === 'e4b' && modelOnPhone('e4b') && modelOnPhone('e2b')) {
      const memory = !!L.isMemoryError?.(e);
      llm = null;
      Object.assign(MODEL, DEVICE_MODELS[0]);
      await AsyncStorage.setItem(MODEL_KEY, 'e2b');
      watchNet(false);
      set({ status: 'off', deviceModel: 'e2b', hold: 'none', error: '', offWifi: false, switchNote: memory ? 'memory' : 'failed' });
      startAI();
      return;
    }
    // The library's pre-flight found the model won't fit in this phone's free memory: same kind message.
    if (L.isMemoryError?.(e)) {
      watchNet(false);
      set({ status: 'off', hold: 'memory', ramGB: deviceRamGB() ?? 0, needRamGB: needRamGB(MODEL.id), offWifi: false, error: '' });
      return;
    }
    // Lost Wi-Fi mid-download (and no OK for cellular): wait for Wi-Fi. The library keeps what was
    // downloaded and picks up from there.
    const k = aiState().status === 'downloading' ? await currentNet() : 'wifi';
    if (k !== 'wifi' && k !== 'unknown' && !cellularOK) {
      set({ status: 'off', waitingWifi: true, offWifi: false, error: '' });
      watchNet(true);
      return;
    }
    watchNet(false);
    console.warn('ai: load failed', MODEL.id, e?.message);
    set({ status: 'error', offWifi: false, error: e?.message ?? 'Could not load the model.' });
  }
}

/** Is this size's file on the phone? The library's own cache is the truth; the saved flag is the fallback. */
export function modelOnPhone(id: DeviceModel['id']): boolean {
  const m = DEVICE_MODELS.find((x) => x.id === id);
  try {
    const R = lib()?.ModelRegistry;
    if (m && R?.isCached) return !!R.isCached(m.url);
  } catch {}
  return false;
}
/** Was the model downloaded before? (Then it can load without a big download.) */
export async function aiDownloaded() {
  return modelOnPhone(MODEL.id) || (await AsyncStorage.getItem(readyKey(MODEL.id))) === readyFor(MODEL.id);
}

/** Delete one size's file from the phone (e.g. the bigger one on a phone that can't run it). */
export async function removeModel(id: DeviceModel['id']) {
  const m = DEVICE_MODELS.find((x) => x.id === id);
  if (!m) return;
  if (id === MODEL.id) return removeAI();
  try {
    lib()?.ModelRegistry?.deleteFile(m.url);
  } catch {}
  await AsyncStorage.removeItem(readyKey(id));
  set({});
}

export async function removeAI() {
  const L = lib();
  try {
    await llm?.unload();
    llm = null;
    L?.ModelRegistry?.deleteFile(MODEL.url);
  } catch {}
  await AsyncStorage.removeItem(readyKey(MODEL.id));
  stopWaiting();
  set({ status: 'off', progress: 0 });
}

export type Part = { type: 'text'; text: string } | { type: 'image'; path: string; base64?: string };

/** The person chose not to send a photo the phone couldn't check (photo-guard.ts). The message is in their language. */
export class PhotoNotSent extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhotoNotSent';
  }
}

export type RunOpts = {
  /** Let the AI check sensors and data (location, weather, steps, Apple Health…) before answering. */
  tools?: boolean;
  /** Called each time the AI checks a sensor, so the screen can show it. */
  onTool?: (t: SensorTool) => void;
  /** Background work (deep memory, daily brief): waits until nobody is waiting on the AI, so it never slows what you're doing. */
  background?: boolean;
  /** Add the person's profile block to the instructions (default true). The chat passes false when its "Use what Super Health knows" switch is off. */
  profile?: boolean;
  /**
   * Use this cloud model (the person's own Google or Anthropic key) for this one call, whatever engine is
   * chosen. Used for an optional "deeper analysis" the person asks for. Needs that provider's saved key
   * and the person's yes in its cloud consent switches (agreed + health); the profile goes only if they
   * allowed their saved list. Sensitive tests are left out by the caller (lab-analysis.ts reportLines).
   */
  cloudOnce?: { provider: CloudProvider; model: string };
  /**
   * Run on Gemma on the phone only, whatever engine is chosen, with the given system prompt as is (no profile):
   * on-phone translation of the app's own words. Throws if Gemma isn't ready.
   */
  device?: boolean;
  /** A long structured reply (reading a document into facts): more output room and no randomness on a cloud model. */
  longOutput?: boolean;
  /**
   * Kept for callers that set it (the lab analysis). Every call to a cloud model now leaves private items
   * (sensitive.ts) out of the profile, unless the person turned on "Let my own cloud AI see sensitive
   * results" (sensitive-cloud.ts); this flag no longer changes anything.
   */
  noSensitiveToCloud?: boolean;
  /** A shorter system prompt for Gemma on the phone (8,192 tokens). The chat passes chatSystemPhone; the full one goes to cloud models. */
  phoneSystem?: string;
  /** Told exactly what was sent: after trimming on the phone, after redaction for a cloud key (the context meter). */
  onSent?: (c: { system: string; text: string; where: 'phone' | CloudProvider }) => void;
  /** Told what a check brought back (a sensor, a price, a saved list), as the AI read it (the context meter). */
  onLooked?: (text: string) => void;
  /**
   * What the pictures in this call are, for the photo check before a cloud key (photo-guard.ts):
   * 'document' (default: reports, bills, cards, labels), 'scene' (a meal, pill, skin, face, meter screen)
   * or 'checked' (the screen already did it, like the lab import).
   */
  photos?: 'document' | 'scene' | 'checked';
  /** Stops this call (a screen's own Stop). stopAI() stops every call. */
  signal?: AbortSignal;
  /** Stop if no words (and no sensor check) have appeared after this many milliseconds. The chat sets it. */
  firstWordMs?: number;
  /**
   * Gemma on the phone: keep this conversation open between questions (id), so the fixed instructions
   * are read once, not before every question. `continued` is what to send when it is still open (the
   * question without the earlier turns, which Gemma already holds); `parts` is sent when it starts over.
   */
  keep?: { id: string; continued: Part[] };
  /** The person's question, for fetching the sensor data it needs before Gemma answers (ai-prefetch.ts). */
  question?: string;
  /** The earlier question a follow-up leans on ("what about 90 pills?"), for picking checks and tools. */
  about?: string;
  /** Tools with no arguments to run first for a brief nobody asked a question for; ones that fail are left out. */
  checks?: string[];
  /** The warm-up: reads the instructions ahead of the first question. Runs only when the AI is idle. */
  warm?: boolean;
  /**
   * Helpful but not asked for (learning from a chat answer): waits until nobody is using the AI, and is
   * stopped as soon as the person asks something, so it never makes them wait. Uses the chosen engine.
   */
  low?: boolean;
};

/** Why an AI call ended early: the person pressed Stop, or it ran past its time limit. */
export type AIStopReason = 'stopped' | 'timeout' | 'slow';
/** The error a stopped call rejects with. code says why; seconds is the limit that ran out. */
export class AIStopped extends Error {
  code: AIStopReason;
  seconds: number;
  where: 'phone' | CloudProvider;
  constructor(code: AIStopReason, seconds: number, where: 'phone' | CloudProvider) {
    super(
      code === 'stopped'
        ? 'Stopped.'
        : code === 'slow'
          ? `No answer had started after ${seconds} seconds, so it was stopped. Try again in a moment.`
        : where === 'phone'
          ? `The AI on your phone took more than ${Math.round(seconds / 60)} minutes, so it was stopped. Try a shorter question.`
          : `The AI took more than ${Math.round(seconds / 60)} minutes to answer, so it was stopped. It may be busy, or the connection is slow. Try again.`,
    );
    this.code = code;
    this.seconds = seconds;
    this.where = where;
  }
}
export const isAIStopped = (e: unknown): e is AIStopped => e instanceof AIStopped;

/** Time limits, in seconds: long enough for a slow phone, short enough that nothing spins forever. */
function limitFor(opts: RunOpts, where: 'phone' | CloudProvider): number {
  if (opts.longOutput) return where === 'phone' ? 600 : 240;
  if (opts.background || opts.low) return where === 'phone' ? 240 : 120;
  return where === 'phone' ? 180 : 120;
}

/** True when a one-time call to this provider (RunOpts.cloudOnce) is allowed: key saved, consent agreed, health details allowed. */
export const cloudOnceAllowed = (p: CloudProvider) =>
  (p === 'google' ? state.hasKey : p === 'anthropic' ? state.hasAnthropicKey : state.hasOllamaKey) && cloudConsent(p).agreed && cloudConsent(p).health;
/** The providers a one-time deeper analysis may use right now, Google first. */
export const cloudOnceProviders = (): CloudProvider[] => (['google', 'anthropic', 'ollama'] as CloudProvider[]).filter(cloudOnceAllowed);

// One AI engine, one job at a time. What you asked for always goes first; background work waits for a quiet moment.
let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;
let lastUse = 0;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** True while someone is using or waiting for the AI, or used it in the last few seconds. */
export const aiBusyNow = () => waiting > 0 || state.busy || Date.now() - lastUse < 4000;

type Job = { ctl: AbortController; low: boolean };
/** Every call queued or running, so Stop can end them all. */
const jobs = new Set<Job>();
let running: Job | null = null;

/** End what the AI is doing now and anything waiting for it (the Stop button). */
export function stopAI() {
  for (const j of jobs) j.ctl.abort('stopped');
}
/** Gemma on the phone: cancel the message it is writing (the library rejects it with INFERENCE_CANCELLED). */
function cancelPhone() {
  dropKept();
  try {
    llm?.resetConversation?.();
  } catch {}
}

/** The open phone conversation (RunOpts.keep): its instructions are read once, then each question adds to it. */
type Kept = { id: string; system: string; handle: any; chars: number; used: number };
let kept: Kept | null = null;
const KEEP_CHAT = false;
function dropKept() {
  const k = kept;
  kept = null;
  k?.handle?.release?.().catch?.(() => {});
}
/** A chat with Gemma was used in the last 2 minutes: other work waits, so the chat stays loaded. */
const keepBusy = () => !!kept && !cloudProvider(state) && Date.now() - kept.used < 120_000;
/** Speculative decoding: Gemma 4's small helper guesses a few words ahead and Gemma checks them all at
 * once; wrong guesses are thrown away, so the answer is the same, only faster. 'adaptive' uses it only
 * while it actually helps on this phone. Turned off for the session if it ever fails. */
// Speculative decoding stays off: build 46 turned it on and answers came out garbled on a real phone.
let specMode: 'adaptive' | 'off' = 'off';

/** Ask whichever engine is chosen. Cloud answers arrive whole; on-device answers stream. Calls queue instead of colliding. */
export async function runAI(parts: Part[], onToken?: (soFar: string) => void, history?: string, system: string = SYSTEM, opts: RunOpts = {}): Promise<string> {
  // The warm-up only runs when the AI is free, and is never stopped for a question: the question needs the same reading.
  if (opts.warm && aiBusyNow()) throw new Error('busy');
  const job: Job = { ctl: new AbortController(), low: !!(opts.background || opts.low) };
  const outer = opts.signal;
  const fromOuter = () => job.ctl.abort('stopped');
  if (outer?.aborted) job.ctl.abort('stopped');
  outer?.addEventListener?.('abort', fromOuter);
  jobs.add(job);
  const where = (): 'phone' | CloudProvider => (opts.device ? 'phone' : (opts.cloudOnce?.provider ?? cloudProvider(state) ?? 'phone'));
  const reasonOf = (): AIStopReason => (job.ctl.signal.reason === 'timeout' ? 'timeout' : job.ctl.signal.reason === 'slow' ? 'slow' : 'stopped');
  const stopped = (seconds = 0) => new AIStopped(reasonOf(), reasonOf() === 'slow' ? Math.round((opts.firstWordMs ?? 0) / 1000) : seconds, where());
  let counted = false;
  let started = false;
  try {
    if (job.low) {
      // Wait for a quiet moment (up to 10 minutes), then take a turn only if still quiet. While a chat with
      // Gemma is going, wait until it has been quiet for 2 minutes: running other work in between would make
      // Gemma read the chat's instructions again (keepBusy).
      for (let i = 0; i < 600 && (aiBusyNow() || keepBusy()) && !job.ctl.signal.aborted; i++) await pause(1000);
      if (job.ctl.signal.aborted) throw stopped();
      if (aiBusyNow() || keepBusy()) throw new Error('busy');
    } else {
      waiting++;
      counted = true;
      // Helpful extras never make the person wait: stop one that is running now.
      if (running?.low) running.ctl.abort('yield');
    }
    const go = async () => {
      if (counted && !started) {
        started = true;
        waiting--;
      }
      if (job.ctl.signal.aborted) throw stopped();
      const seconds = limitFor(opts, where());
      running = job;
      setAISignal(job.ctl.signal);
      const timer = setTimeout(() => job.ctl.abort('timeout'), seconds * 1000);
      // The first words must come soon: no words and no sensor check in time, and it stops (the chat sets 15 s).
      let first = opts.firstWordMs ? setTimeout(() => job.ctl.abort('slow'), opts.firstWordMs) : undefined;
      const started_ = () => {
        if (first) clearTimeout(first);
        first = undefined;
      };
      const tok = onToken ? (t: string) => (t ? (started_(), onToken(t)) : undefined) : opts.firstWordMs ? () => started_() : undefined;
      const runOpts: RunOpts = { ...opts, onTool: (t) => (started_(), opts.onTool?.(t)) };
      // Stopping ends the wait right away; Gemma is also told to stop writing, and a cloud request is cancelled (ai-signal.ts).
      let onAbort = () => {};
      const aborted = new Promise<never>((_, no) => {
        onAbort = () => {
          if (where() === 'phone') cancelPhone();
          no(stopped(seconds));
        };
        job.ctl.signal.addEventListener('abort', onAbort);
      });
      try {
        return await Promise.race([runAINow(parts, tok, history, system, runOpts), aborted]);
      } finally {
        clearTimeout(timer);
        started_();
        job.ctl.signal.removeEventListener('abort', onAbort);
        if (running === job) {
          running = null;
          setAISignal(undefined);
          if (state.busy) set({ busy: false });
        }
        lastUse = Date.now();
      }
    };
    const run = chain.then(go, go);
    chain = run.catch(() => {});
    return await run;
  } finally {
    if (counted && !started) waiting--;
    jobs.delete(job);
    outer?.removeEventListener?.('abort', fromOuter);
  }
}

const NOT_SHARED = '(Their saved health details are private: they have not allowed sending them to the cloud AI.)';

/**
 * Before anything goes to a cloud AI (own key): take out the person's saved list and memory unless they allowed it.
 * Screens paste memoryContext() into prompts, so the exact same text is found and replaced here.
 */
async function redactForCloud(parts: Part[], allowsList: boolean = cloudAllows('list')): Promise<Part[]> {
  if (allowsList) return parts;
  const { memoryContext } = require('@/lib/memory') as typeof import('@/lib/memory');
  const mem = await memoryContext().catch(() => '');
  if (!mem) return parts;
  return parts.map((p) => (p.type === 'text' && p.text.includes(mem) ? { ...p, text: p.text.split(mem).join(NOT_SHARED) } : p));
}

/**
 * Every AI call, on every engine, gets the person's profile (ai-profile.ts) so answers name their own
 * medicines and situation. A cloud model (own key) gets it only if the person allowed sending their
 * saved list; otherwise only a note that it was withheld.
 */
async function withProfile(system: string, opts: RunOpts): Promise<string> {
  if (opts.profile === false) return system;
  const withheld = opts.cloudOnce ? !cloudConsent(opts.cloudOnce.provider).list : usingCloud(state) && !cloudAllows('list');
  const toCloud = !!opts.cloudOnce || usingCloud(state);
  // Private items (HIV, STD, pregnancy, drug screens) go to a cloud model only if the person allowed it (sensitive-cloud.ts).
  const block = withheld ? null : await profileBlock({ noSensitive: hideSensitiveFor(toCloud) }).catch(() => null);
  return composeSystem(system, block, withheld);
}

/** Runs a tool for a cloud model (with the consent check) and tells the context meter what it brought back. */
const toolRunner = (opts: RunOpts) => async (n: string, a: Record<string, unknown>) => {
  const r = await runTool(n, a, true);
  opts.onLooked?.(`${n}: ${JSON.stringify(r)}`);
  return r;
};
const wordsOf = (ps: Part[]) => ps.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n');

async function runAINow(parts: Part[], onToken?: (soFar: string) => void, history?: string, fullSystem: string = SYSTEM, opts: RunOpts = {}): Promise<string> {
  // Translating the app's interface words: nothing about the person is needed, and nothing leaves the phone.
  if (opts.device) return ask(parts, onToken, fullSystem, opts);
  // Gemma on the phone gets the shorter instructions when the caller has them (its window is small).
  const onPhoneNow = !opts.cloudOnce && (!usingCloud(state) || (!!opts.background && !cloudAllows('background')));
  // A photo going to a cloud key while sensitive results are kept from it is read on the phone first
  // (photo-guard.ts): sent as is, sent as the phone's reading without private lines, read on the phone, or not sent.
  if (!onPhoneNow && opts.photos !== 'checked' && parts.some((p) => p.type === 'image')) {
    const { guardCloudPhotos } = require('@/lib/photo-guard') as typeof import('@/lib/photo-guard');
    const g = await guardCloudPhotos(parts, { hide: hideSensitiveFor(true), mode: opts.photos, phoneReady: !!llm && state.status === 'ready' });
    if (g.kind === 'cancel') throw new PhotoNotSent(g.message);
    if (g.kind === 'phone') return ask(parts, onToken, fullSystem, opts);
    parts = g.parts;
  }
  const baseSystem = onPhoneNow && opts.phoneSystem ? opts.phoneSystem : fullSystem;
  const system = await withProfile(baseSystem, opts);
  // One call to the person's own Google or Anthropic model, after their consent (the deeper lab analysis).
  if (opts.cloudOnce) {
    const { provider, model } = opts.cloudOnce;
    if (!cloudOnceAllowed(provider)) throw new Error('cloud-not-allowed');
    set({ busy: true });
    try {
      const safe = await redactForCloud(parts, cloudConsent(provider).list);
      const send = safe.map((p) => (p.type === 'image' ? { type: 'image' as const, base64: p.base64 ?? '' } : p));
      const out =
        provider === 'anthropic'
          ? cleanAnswer(await askAnthropic(model, send, system))
          : provider === 'ollama'
            ? cleanAnswer(await askOllama(model, send, system))
            : await askCloud(model, send, system);
      onToken?.(out);
      return out;
    } catch (e) {
      afterCloudError(provider, e);
      throw e;
    } finally {
      set({ busy: false });
    }
  }
  // Jobs the person didn't start (daily brief, deep memory) never go to the cloud without consent:
  // they use the AI on the phone if it's loaded, or are skipped.
  if (usingCloud(state) && opts.background && !cloudAllows('background')) {
    if (state.status !== 'ready') throw new Error('busy');
    // On the phone, the full profile is fine: nothing leaves it.
    const onPhone = opts.profile === false ? baseSystem : composeSystem(baseSystem, await profileBlock().catch(() => null));
    return ask(parts, onToken, onPhone, opts);
  }
  if (cloudProvider(state) === 'ollama') {
    set({ busy: true });
    try {
      const prior = history ? [{ type: 'text' as const, text: `Conversation so far:\n${history}` }] : [];
      const safe = await redactForCloud(parts);
      opts.onSent?.({ system, text: wordsOf([...prior, ...safe]), where: cloudProvider(state) ?? 'google' });
      // Same tools as Claude (Ollama's Anthropic-compatible API); each runs on the phone with the consent
      // check, so only the kinds the person allowed for Ollama are offered or sent.
      const out = cleanAnswer(
        await askOllama(
          state.engine,
          [...prior, ...safe.map((p) => (p.type === 'image' ? { type: 'image' as const, base64: p.base64 ?? '' } : p))],
          system,
          opts.tools ? { run: toolRunner(opts), onCall: (n) => { const t = toolByName(n); if (t) opts.onTool?.(t); } } : undefined,
        ),
      );
      onToken?.(out);
      return out;
    } catch (e) {
      afterCloudError('ollama', e);
      throw e;
    } finally {
      set({ busy: false });
    }
  }
  if (cloudProvider(state) === 'anthropic') {
    set({ busy: true });
    try {
      const prior = history ? [{ type: 'text' as const, text: `Conversation so far:\n${history}` }] : [];
      const safe = await redactForCloud(parts);
      opts.onSent?.({ system, text: wordsOf([...prior, ...safe]), where: cloudProvider(state) ?? 'google' });
      // Claude gets the same sensor and app tools as Gemini (tool use); each runs on the phone with the
      // consent check, so only the kinds the person allowed for Anthropic are offered or sent.
      const out = cleanAnswer(
        await askAnthropic(
          state.engine,
          [...prior, ...safe.map((p) => (p.type === 'image' ? { type: 'image' as const, base64: p.base64 ?? '' } : p))],
          system,
          opts.tools ? { run: toolRunner(opts), onCall: (n) => { const t = toolByName(n); if (t) opts.onTool?.(t); } } : undefined,
        ),
      );
      onToken?.(out);
      return out;
    } catch (e) {
      afterCloudError('anthropic', e);
      throw e;
    } finally {
      set({ busy: false });
    }
  }
  if (usingCloud(state)) {
    set({ busy: true });
    try {
      const prior = history ? [{ type: 'text' as const, text: `Conversation so far:\n${history}` }] : [];
      const safe = await redactForCloud(parts);
      opts.onSent?.({ system, text: wordsOf([...prior, ...safe]), where: cloudProvider(state) ?? 'google' });
      const out = await askCloud(
        state.engine,
        [...prior, ...safe.map((p) => (p.type === 'image' ? { type: 'image' as const, base64: p.base64 ?? '' } : p))],
        system,
        opts.tools ? { run: toolRunner(opts), onCall: (n) => { const t = toolByName(n); if (t) opts.onTool?.(t); } } : undefined,
        // Chat answers stream and start fast (low thinking); reading a document keeps full room and thinking.
        opts.longOutput ? { maxOutputTokens: 8192, temperature: 0 } : { quick: !opts.background && !opts.low },
        onToken ? (t) => onToken(cleanAnswer(t)) : undefined,
      );
      onToken?.(out);
      return out;
    } catch (e) {
      afterCloudError('google', e);
      throw e;
    } finally {
      set({ busy: false });
    }
  }
  return ask(parts, onToken, system, opts);
}

/** An image costs Gemma about 260 tokens. */
const IMAGE_CHARS = 260 * PHONE_CHARS_PER_TOKEN;

/** Trim the instructions and the longest text part so the whole call fits the phone model (ai-fit.ts). */
function fitParts(parts: Part[], system: string, shrink: number, cap: number = PHONE_PROMPT_CAP, keepFree = 0): { parts: Part[]; system: string } {
  // The window minus the reply, but never more than the cap: a 64K window must not make every answer slow.
  const budget = phoneBudget(Math.min(phoneContext, cap + phoneAnswerFor(phoneContext)), phoneAnswerFor(phoneContext), keepFree, shrink);
  let longest = -1;
  let other = 0;
  parts.forEach((p, i) => {
    if (p.type === 'image') other += IMAGE_CHARS;
    else if (longest < 0 || p.text.length > (parts[longest] as { text: string }).text.length) {
      if (longest >= 0) other += (parts[longest] as { text: string }).text.length;
      longest = i;
    } else other += p.text.length;
  });
  if (longest < 0) {
    const f = fitForPhone(system, '', budget - other);
    return { parts, system: f.system };
  }
  const f = fitForPhone(system, (parts[longest] as { text: string }).text, budget - other);
  return { parts: parts.map((p, i) => (i === longest ? { type: 'text' as const, text: f.text } : p)), system: f.system };
}

/** Ask Gemma on the phone, streaming tokens to onToken. Gemma 4 may call sensor tools; each is run and answered. */
export async function ask(parts: Part[], onToken?: (soFar: string) => void, system: string = SYSTEM, opts: RunOpts = {}): Promise<string> {
  if (!llm || state.status !== 'ready') throw new Error('The AI model is not ready yet.');
  const L = lib();
  set({ busy: true });
  try {
    const stream = (base: string) => (tok: string) => {
      base += tok;
      onToken?.(cleanAnswer(hideToolText(L?.stripToolCalls ? L.stripToolCalls(base) : base)));
    };
    const toNative = (ps: Part[]) => ps.map((p) => (p.type === 'image' ? { type: 'image', path: p.path.replace(/^file:\/\//, '') } : p));
    // What the question clearly calls for is checked by code first (ai-prefetch.ts), so Gemma answers in one pass
    // from real numbers. It goes right before the question (withChecks) and is never trimmed: the records are.
    let checked = '';
    let offered: SensorTool[] = [];
    if (opts.tools) {
      const asked = opts.question ?? '';
      const { checksFor, prefetch } = require('@/lib/ai-prefetch') as typeof import('@/lib/ai-prefetch');
      const { matchLabTest } = require('@/lib/lab-name') as typeof import('@/lib/lab-name');
      const checks = [
        ...(opts.checks ?? []).map((name) => ({ name, args: {}, quiet: true })),
        ...(asked ? checksFor(asked, { about: opts.about, isTest: (n) => !!matchLabTest(n), spanish: /[¿¡ñ]|\b(que|mis?|cuando|cuanto|donde|necesito)\b/i.test(asked) }) : []),
      ];
      const block = await prefetch(checks, (n, a) => runTool(n, a), (n) => {
        const t = toolByName(n);
        if (t) opts.onTool?.(t);
      });
      checked = block;
      if (block) opts.onLooked?.(block);
      // Then a few tools it may still ask for. Without a question (the daily brief), the prompt's own words pick them.
      const words = asked || parts.map((p) => (p.type === 'text' ? p.text.slice(-900) : '')).join(' ');
      offered = pickTools(words, { about: opts.about, done: checks.map((c) => c.name) }).flatMap((n) => toolByName(n) ?? []);
      system = withTools(system, toolBlock(offered), PROFILE_HEADER);
    }
    /** The checks go into the last text part, right before its question. */
    const addChecks = (ps: Part[]): Part[] => {
      if (!checked) return ps;
      const last = ps.findLastIndex((p) => p.type === 'text');
      return last < 0 ? [...ps, { type: 'text', text: checked }] : ps.map((p, i) => (i === last && p.type === 'text' ? { ...p, text: withChecks(p.text, checked) } : p));
    };
    let exec: (p: any[], cb: (t: string) => void) => Promise<string> = (p, cb) => llm.execute(p, cb);
    let reply = '';
    let done = false;
    /** Letters in Gemma's window so far, so a tool's answer is cut to what still fits. */
    let sent = 0;
    // The open conversation: instructions already read, so only the new question is sent.
    // The kept conversation is off (KEEP_CHAT): on build 46 it repeated earlier answers on a real phone.
    if (KEEP_CHAT && opts.keep && llm.createConversation) {
      const k = opts.keep;
      const room = (phoneContext - phoneAnswerFor(phoneContext)) * PHONE_CHARS_PER_TOKEN * 0.8;
      const cont = addChecks(k.continued);
      const contFit = fitParts(cont, '', 1, PHONE_CHAT_CAP).parts;
      const size = (ps: Part[]) => ps.reduce((n, p) => n + (p.type === 'text' ? p.text.length : IMAGE_CHARS), 0);
      const open = !!kept && kept.id === k.id && kept.system === system && kept.chars + size(contFit) < room;
      let send: Part[];
      if (open) send = contFit;
      else {
        dropKept();
        const fitted = fitParts(addChecks(parts), system, 1, PHONE_CHAT_CAP);
        kept = { id: k.id, system, handle: llm.createConversation({ systemPrompt: fitted.system, speculativeDecoding: specMode }), chars: fitted.system.length, used: Date.now() };
        send = fitted.parts;
      }
      const mine = kept!;
      try {
        reply = await mine.handle.execute(toNative(send), stream(''));
        mine.chars += size(send) + reply.length;
        mine.used = Date.now();
        exec = (p, cb) => mine.handle.execute(p, cb);
        done = true;
      } catch (e: any) {
        if (kept === mine) dropKept();
        if (/CANCELLED/i.test(String(e?.code ?? e?.message))) throw e;
        if (specMode !== 'off' && !isTooLong(e)) {
          console.warn('ai: speculative decoding off after an error', e?.message);
          specMode = 'off';
        }
        // Otherwise answer the usual way below (fresh, with the earlier turns in the question).
      }
    }
    // Fit everything into the phone model's window; if it still says "too long", try again smaller.
    const shrinks = [1, 0.65, 0.4];
    if (!done)
      for (let i = 0; i < shrinks.length; i++) {
        const shrink = shrinks[i];
        const f = fitParts(parts, system, shrink, PHONE_PROMPT_CAP, checked.length + (offered.length ? TOOL_ROOM : 0));
        const fitted = { ...f, parts: addChecks(f.parts) };
        llm.resetConversation(undefined, fitted.system);
        try {
          reply = await llm.execute(toNative(fitted.parts), stream(''));
          sent = fitted.system.length + fitted.parts.reduce((n, p) => n + (p.type === 'text' ? p.text.length : IMAGE_CHARS), 0) + reply.length;
          opts.onSent?.({ system: fitted.system, text: wordsOf(fitted.parts), where: 'phone' });
          break;
        } catch (e: any) {
          if (specMode !== 'off' && !isTooLong(e) && !/CANCELLED/i.test(String(e?.code ?? e?.message))) {
            specMode = 'off';
            i--; // the same size again, without the helper
            continue;
          }
          if (!isTooLong(e) || shrink === 0.4) throw e;
        }
      }
    // Gemma asked for a tool: run it and hand back the result, up to 3 times. Then it must answer.
    const ran = new Set<string>();
    for (let step = 0; step < 3 && offered.length; step++) {
      const calls = textToolCalls(reply).slice(0, 3);
      if (!calls.length) break;
      const room = Math.max(300, (phoneContext - phoneAnswerFor(phoneContext) - 200) * PHONE_CHARS_PER_TOKEN - sent - 200);
      const each = Math.min(TOOL_ANSWER_MAX, Math.floor(room / calls.length));
      const results = await Promise.all(
        calls.map(async (c) => {
          const key = JSON.stringify([c.name, c.args]);
          if (ran.has(key)) return `${c.name}: already checked above.`;
          ran.add(key);
          const t = toolByName(c.name);
          if (t) opts.onTool?.(t);
          return `Result of ${c.name}: ${JSON.stringify(await runTool(c.name, c.args)).slice(0, each)}`;
        }),
      );
      opts.onLooked?.(results.join('\n'));
      const back = `${results.join('\n')}\nNow answer the person${opts.question ? `: "${opts.question.slice(0, 300)}"` : ''}. Use these results, and never write about tools.`;
      reply = await exec([{ type: 'text', text: back }], stream(''));
      sent += back.length + reply.length;
    }
    const answer = cleanAnswer(hideToolText(L?.stripToolCalls ? L.stripToolCalls(reply) : reply));
    if (answer || !offered.length) return answer;
    // It only wrote another tool request: ask once more for the words.
    return cleanAnswer(hideToolText(await exec([{ type: 'text', text: 'Answer the person now, in words, from what you have. No tools.' }], stream(''))));
  } finally {
    set({ busy: false });
  }
}

/** Pull the first JSON object out of a model answer (models sometimes wrap it in ``` fences). */
export function parseJSON<T>(text: string): T | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    return null;
  }
}

export const COND: Record<string, string> = {
  c_chol: 'high cholesterol',
  c_bp: 'high blood pressure',
  c_sugar: 'prediabetes or diabetes',
  c_heart: 'heart disease',
  c_kidney: 'kidney disease',
  c_weight: 'overweight',
  c_lactose: 'lactose intolerant',
  s_preg: 'pregnant, trying or breastfeeding',
  s_smoke: 'smokes or used to smoke',
  s_alc: 'drinks most days',
};

/** A short, private summary of the person's saved list, given to the AI as context. Not sent to a cloud AI unless allowed. */
export async function listContext(): Promise<string> {
  if (usingCloud(state) && !cloudAllows('list')) return NOT_SHARED;
  const f = await loadForm();
  if (!f) return 'The person has not built their list yet.';
  // Private items stay out of what a cloud model reads unless the person allowed it (sensitive-cloud.ts).
  const ok = (x: string) => !hideSensitiveFor(usingCloud(state)) || !isSensitiveName(x);
  const p = toProfile(f);
  const o = Engine.plan(p);
  const top = Engine.top5(o, p).map((x) => x.r[1]).filter(ok);
  const conds = f.on.filter((id) => COND[id]).map((id) => COND[id]).filter(ok);
  const labs = o.labs.filter((l) => ok(l.name)).map((l) => `${l.name} ${l.val} (${l.label})`);
  const meds = p.meds.found.map((x: { typed: string }) => x.typed).filter(ok);
  return [
    f.age ? `Age ${f.age}${f.sex ? `, ${f.sex === 'F' ? 'female' : 'male'}` : ''}.` : '',
    conds.length ? `Conditions: ${conds.join(', ')}.` : '',
    meds.length ? `Medicines: ${meds.join(', ')}.` : '',
    f.allergy ? `Allergies: ${f.allergy}.` : '',
    labs.length ? `Lab results: ${labs.join('; ')}.` : '',
    top.length ? `Their top 5 items to ask about: ${top.join('; ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
