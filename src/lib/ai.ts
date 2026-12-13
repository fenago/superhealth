/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';

import { askCloud, cleanAnswer, getEngine, getKey, setEngine as saveEngine } from '@/lib/cloud-ai';
import { aiCloudAvailable, askSuperHealth, type AITask } from '@/lib/ai-cloud';
import { cloudAllows, cloudConsent, cloudReady, setActiveCloud, type CloudProvider } from '@/lib/consent';
import type { Lang } from '@/lib/i18n';
import { LITERT_TOOLS, runTool, toolByName, type SensorTool } from '@/lib/sensor-tools';
import Engine from '@/lib/engine';
import { inExpoGo, isIOS } from '@/lib/native';
import { loadForm, toProfile } from '@/lib/profile';

/**
 * Where AI answers come from (docs/ai-v2.md):
 * - 'superhealth': Super Health AI, our cloud proxy (ai-cloud.ts → supabase/functions/ai-answer). Needs consent.
 * - 'device':      Private mode, Gemma on the phone. Nothing leaves the phone. Optional 2.6 GB download.
 * - a Google model id: the person's own Google AI key (advanced). Needs consent.
 *
 * Gemma 4 running on the phone through LiteRT-LM. Nothing is sent to a server: the model file
 * is downloaded once and every answer is computed on the device. Two sizes to choose from.
 */
export type DeviceModel = { id: 'e2b' | 'e4b'; name: string; blurb: string; url: string; sha256: string; sizeGB: number };
export const DEVICE_MODELS: DeviceModel[] = [
  {
    id: 'e2b',
    name: 'Gemma 4 E2B',
    blurb: 'Smaller and faster. Works on most iPhones.',
    url: 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm',
    sha256: '181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c',
    sizeGB: 2.6,
  },
  {
    id: 'e4b',
    name: 'Gemma 4 E4B',
    blurb: 'Larger and smarter. Best on newer Pro and Pro Max iPhones.',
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

function lib(): any | null {
  if (inExpoGo || !isIOS) return null;
  try {
    return require('react-native-litert-lm');
  } catch {
    return null;
  }
}
export const aiSupported = () => !!lib();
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
  engine: string; // 'superhealth', 'device' (Private mode) or a Google model id (bring-your-own key)
  hasKey: boolean;
  deviceModel: DeviceModel['id'];
};
let state: State = { status: 'off', progress: 0, error: '', busy: false, engine: 'device', hasKey: false, deviceModel: 'e2b' };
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
  const [engine, key, dm] = await Promise.all([getEngine(), getKey().catch(() => null), AsyncStorage.getItem(MODEL_KEY).catch(() => null), cloudReady]);
  const m = DEVICE_MODELS.find((x) => x.id === dm) ?? DEVICE_MODELS[0];
  if (m.id !== MODEL.id && !llm) Object.assign(MODEL, m);
  // A cloud AI is used only after the person has read and agreed to what is sent to it.
  const sh = engine === 'superhealth' && aiCloudAvailable && cloudConsent('superhealth').agreed;
  const google = engine !== 'device' && engine !== 'superhealth' && !!key && cloudConsent('google').agreed;
  set({ engine: sh ? 'superhealth' : google ? engine : 'device', hasKey: !!key, deviceModel: MODEL.id });
}

/** Switch between the two on-phone sizes. The other file stays on the phone unless removed. */
export async function chooseDeviceModel(id: DeviceModel['id']) {
  if (id === MODEL.id) return;
  const m = DEVICE_MODELS.find((x) => x.id === id);
  if (!m) return;
  try {
    await llm?.unload();
  } catch {}
  llm = null;
  Object.assign(MODEL, m);
  await AsyncStorage.setItem(MODEL_KEY, id);
  set({ status: 'off', progress: 0, error: '', deviceModel: id });
}
loadEngine();

export async function chooseEngine(id: string) {
  await saveEngine(id);
  await loadEngine();
}

/** Which cloud AI answers right now, or null for Private mode (on the phone). */
export function cloudProvider(s: State): CloudProvider | null {
  if (s.engine === 'superhealth') return cloudConsent('superhealth').agreed ? 'superhealth' : null;
  if (s.engine !== 'device' && s.hasKey) return 'google';
  return null;
}
/** True when answers can be produced right now: by a cloud AI the person agreed to, or on the phone. */
export const aiReady = (s: State) => !!cloudProvider(s) || s.status === 'ready';
export const usingCloud = (s: State) => !!cloudProvider(s);
/** Turn on Super Health AI (after the person agreed in the consent card). */
export const turnOnSuperHealthAI = () => chooseEngine('superhealth');

/** Download (first time) and load the model. Safe to call repeatedly. */
export async function startAI() {
  const L = lib();
  if (!L || state.status === 'ready' || state.status === 'downloading' || state.status === 'loading') return;
  try {
    const cached = (await AsyncStorage.getItem(readyKey(MODEL.id))) === '1';
    set({ status: cached ? 'loading' : 'downloading', progress: 0, error: '' });
    llm = llm ?? L.createLLM();
    await llm.loadModel(
      MODEL.url,
      { backend: 'gpu', systemPrompt: SYSTEM, maxContextTokens: 8192, maxOutputTokens: 1024, temperature: 0.4, tools: LITERT_TOOLS },
      {
        sha256: MODEL.sha256,
        onProgress: (p: number) => {
          if (p >= 1) set({ status: 'loading', progress: 1 });
          else set({ progress: p });
        },
      },
    );
    await AsyncStorage.setItem(readyKey(MODEL.id), '1');
    set({ status: 'ready', progress: 1 });
  } catch (e: any) {
    set({ status: 'error', error: e?.message ?? 'Could not load the model.' });
  }
}

/** Was the model downloaded before? (Then it can load without a big download.) */
export async function aiDownloaded() {
  return (await AsyncStorage.getItem(readyKey(MODEL.id))) === '1';
}

export async function removeAI() {
  const L = lib();
  try {
    await llm?.unload();
    llm = null;
    L?.ModelRegistry?.deleteFile(MODEL.url);
  } catch {}
  await AsyncStorage.removeItem(readyKey(MODEL.id));
  set({ status: 'off', progress: 0 });
}

export type Part = { type: 'text'; text: string } | { type: 'image'; path: string; base64?: string };

export type RunOpts = {
  /** Let the AI check sensors and data (location, weather, steps, Apple Health…) before answering. */
  tools?: boolean;
  /** Called each time the AI checks a sensor, so the screen can show it. */
  onTool?: (t: SensorTool) => void;
  /** Background work (deep memory, daily brief): waits until nobody is waiting on the AI, so it never slows what you're doing. */
  background?: boolean;
  /** For Super Health AI: what kind of request this is, and the app language. */
  task?: AITask;
  lang?: Lang;
};

// One AI engine, one job at a time. What you asked for always goes first; background work waits for a quiet moment.
let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;
let lastUse = 0;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** True while someone is using or waiting for the AI, or used it in the last few seconds. */
export const aiBusyNow = () => waiting > 0 || state.busy || Date.now() - lastUse < 4000;

/** Ask whichever engine is chosen. Cloud answers arrive whole; on-device answers stream. Calls queue instead of colliding. */
export async function runAI(parts: Part[], onToken?: (soFar: string) => void, history?: string, system: string = SYSTEM, opts: RunOpts = {}): Promise<string> {
  if (opts.background) {
    // Wait for a quiet moment (up to 5 minutes), then take a turn only if still quiet.
    for (let i = 0; i < 300 && aiBusyNow(); i++) await pause(1000);
    if (aiBusyNow()) throw new Error('busy');
  } else waiting++;
  let started = false;
  const job = () => {
    if (!opts.background && !started) {
      started = true;
      waiting--;
    }
    return runAINow(parts, onToken, history, system, opts).finally(() => {
      lastUse = Date.now();
    });
  };
  const run = chain.then(job, job);
  chain = run.catch(() => {});
  return run;
}

const NOT_SHARED = '(Their saved health details are private: they have not allowed sending them to the cloud AI.)';

/**
 * Before anything goes to Google: take out the person's saved list and memory unless they allowed it.
 * Screens paste memoryContext() into prompts, so the exact same text is found and replaced here.
 */
async function redactForCloud(parts: Part[]): Promise<Part[]> {
  if (cloudAllows('list')) return parts;
  const { memoryContext } = require('@/lib/memory') as typeof import('@/lib/memory');
  const mem = await memoryContext().catch(() => '');
  if (!mem) return parts;
  return parts.map((p) => (p.type === 'text' && p.text.includes(mem) ? { ...p, text: p.text.split(mem).join(NOT_SHARED) } : p));
}

async function runAINow(parts: Part[], onToken?: (soFar: string) => void, history?: string, system: string = SYSTEM, opts: RunOpts = {}): Promise<string> {
  // Jobs the person didn't start (daily brief, deep memory) never go to Google without consent:
  // they use the AI on the phone if it's loaded, or are skipped.
  if (usingCloud(state) && opts.background && !cloudAllows('background')) {
    if (state.status !== 'ready') throw new Error('busy');
    return ask(parts, onToken, system, opts);
  }
  if (cloudProvider(state) === 'superhealth') {
    set({ busy: true });
    try {
      const prior = history ? [{ type: 'text' as const, text: `Conversation so far:\n${history}` }] : [];
      const safe = await redactForCloud(parts);
      // Sensor tools stay on the phone: Super Health AI answers from what is sent, nothing else.
      const r = await askSuperHealth({
        task: opts.task ?? (parts.some((p) => p.type === 'image') ? 'photo' : 'chat'),
        lang: opts.lang,
        system,
        parts: [...prior, ...safe.map((p) => (p.type === 'image' ? { type: 'image' as const, base64: p.base64 ?? '' } : p))],
      });
      const out = cleanAnswer(r.text);
      onToken?.(out);
      return out;
    } finally {
      set({ busy: false });
    }
  }
  if (usingCloud(state)) {
    set({ busy: true });
    try {
      const prior = history ? [{ type: 'text' as const, text: `Conversation so far:\n${history}` }] : [];
      const safe = await redactForCloud(parts);
      const out = await askCloud(
        state.engine,
        [...prior, ...safe.map((p) => (p.type === 'image' ? { type: 'image' as const, base64: p.base64 ?? '' } : p))],
        system,
        opts.tools ? { run: (n, a) => runTool(n, a, true), onCall: (n) => { const t = toolByName(n); if (t) opts.onTool?.(t); } } : undefined,
      );
      onToken?.(out);
      return out;
    } finally {
      set({ busy: false });
    }
  }
  return ask(parts, onToken, system, opts);
}

/** Ask Gemma on the phone, streaming tokens to onToken. Gemma 4 may call sensor tools; each is run and answered. */
export async function ask(parts: Part[], onToken?: (soFar: string) => void, system: string = SYSTEM, opts: RunOpts = {}): Promise<string> {
  if (!llm || state.status !== 'ready') throw new Error('The AI model is not ready yet.');
  const L = lib();
  set({ busy: true });
  try {
    llm.resetConversation(undefined, system);
    const stream = (base: string) => (tok: string) => {
      base += tok;
      onToken?.(cleanAnswer(L?.stripToolCalls ? L.stripToolCalls(base) : base));
    };
    let reply: string = await llm.execute(
      parts.map((p) => (p.type === 'image' ? { type: 'image', path: p.path.replace(/^file:\/\//, '') } : p)),
      stream(''),
    );
    for (let step = 0; step < 4 && L?.parseToolCalls; step++) {
      const calls: { name: string; arguments: Record<string, unknown> }[] = L.parseToolCalls(reply);
      if (!calls.length) break;
      const results = await Promise.all(
        calls.map(async (c) => {
          const t = toolByName(c.name);
          if (t) opts.onTool?.(t);
          const r = opts.tools === false ? { error: 'Not available here.' } : await runTool(c.name, c.arguments);
          return L.toolResultPart(c.name, r);
        }),
      );
      reply = await llm.execute(results, stream(''));
    }
    return cleanAnswer(L?.stripToolCalls ? L.stripToolCalls(reply) : reply);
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

/** A short, private summary of the person's saved list, given to the AI as context. Not sent to Google unless allowed. */
export async function listContext(): Promise<string> {
  if (usingCloud(state) && !cloudAllows('list')) return NOT_SHARED;
  const f = await loadForm();
  if (!f) return 'The person has not built their list yet.';
  const p = toProfile(f);
  const o = Engine.plan(p);
  const top = Engine.top5(o, p).map((x) => x.r[1]);
  const conds = f.on.filter((id) => COND[id]).map((id) => COND[id]);
  const labs = o.labs.map((l) => `${l.name} ${l.val} (${l.label})`);
  const meds = p.meds.found.map((x: { typed: string }) => x.typed);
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
