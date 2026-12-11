/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { askCloud, getEngine, getKey, setEngine as saveEngine } from '@/lib/cloud-ai';
import Engine from '@/lib/engine';
import { inExpoGo, isIOS } from '@/lib/native';
import { loadForm, toProfile } from '@/lib/profile';

/**
 * Gemma 4 E2B running on the phone through LiteRT-LM. Nothing is sent to a server: the model file
 * is downloaded once (about 2.6 GB) and every answer is computed on the device.
 */
export const MODEL = {
  name: 'Gemma 4 E2B',
  url: 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm',
  sha256: '181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c',
  sizeGB: 2.6,
};
const READY_KEY = 'hsl-ai-ready';

function lib(): any | null {
  if (inExpoGo || !isIOS) return null;
  try {
    return require('react-native-litert-lm');
  } catch {
    return null;
  }
}
export const aiSupported = () => !!lib();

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
  engine: string; // 'device' or a Google model id (bring-your-own key)
  hasKey: boolean;
};
let state: State = { status: 'off', progress: 0, error: '', busy: false, engine: 'device', hasKey: false };
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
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
  const [engine, key] = await Promise.all([getEngine(), getKey().catch(() => null)]);
  set({ engine: key ? engine : 'device', hasKey: !!key });
}
loadEngine();

export async function chooseEngine(id: string) {
  await saveEngine(id);
  await loadEngine();
}

/** True when answers can be produced right now, on the phone or with the person's Google key. */
export const aiReady = (s: State) => (s.engine !== 'device' && s.hasKey) || s.status === 'ready';
export const usingCloud = (s: State) => s.engine !== 'device' && s.hasKey;

/** Download (first time) and load the model. Safe to call repeatedly. */
export async function startAI() {
  const L = lib();
  if (!L || state.status === 'ready' || state.status === 'downloading' || state.status === 'loading') return;
  try {
    const cached = (await AsyncStorage.getItem(READY_KEY)) === '1';
    set({ status: cached ? 'loading' : 'downloading', progress: 0, error: '' });
    llm = llm ?? L.createLLM();
    await llm.loadModel(
      MODEL.url,
      { backend: 'gpu', systemPrompt: SYSTEM, maxContextTokens: 4096, maxOutputTokens: 768, temperature: 0.4 },
      {
        sha256: MODEL.sha256,
        onProgress: (p: number) => {
          if (p >= 1) set({ status: 'loading', progress: 1 });
          else set({ progress: p });
        },
      },
    );
    await AsyncStorage.setItem(READY_KEY, '1');
    set({ status: 'ready', progress: 1 });
  } catch (e: any) {
    set({ status: 'error', error: e?.message ?? 'Could not load the model.' });
  }
}

/** Was the model downloaded before? (Then it can load without a big download.) */
export async function aiDownloaded() {
  return (await AsyncStorage.getItem(READY_KEY)) === '1';
}

export async function removeAI() {
  const L = lib();
  try {
    await llm?.unload();
    llm = null;
    L?.ModelRegistry?.deleteFile(MODEL.url);
  } catch {}
  await AsyncStorage.removeItem(READY_KEY);
  set({ status: 'off', progress: 0 });
}

export type Part = { type: 'text'; text: string } | { type: 'image'; path: string; base64?: string };

/** Ask whichever engine is chosen. Cloud answers arrive whole; on-device answers stream. */
export async function runAI(parts: Part[], onToken?: (soFar: string) => void, history?: string): Promise<string> {
  if (usingCloud(state)) {
    set({ busy: true });
    try {
      const prior = history ? [{ type: 'text' as const, text: `Conversation so far:\n${history}` }] : [];
      const out = await askCloud(
        state.engine,
        [...prior, ...parts.map((p) => (p.type === 'image' ? { type: 'image' as const, base64: p.base64 ?? '' } : p))],
        SYSTEM,
      );
      onToken?.(out);
      return out;
    } finally {
      set({ busy: false });
    }
  }
  return ask(parts, onToken);
}

/** Ask Gemma on the phone one fresh question, streaming tokens to onToken. */
export async function ask(parts: Part[], onToken?: (soFar: string) => void): Promise<string> {
  if (!llm || state.status !== 'ready') throw new Error('The AI model is not ready yet.');
  set({ busy: true });
  try {
    llm.resetConversation(undefined, SYSTEM);
    let out = '';
    await llm.execute(
      parts.map((p) => (p.type === 'image' ? { type: 'image', path: p.path.replace(/^file:\/\//, '') } : p)),
      (tok: string) => {
        out += tok;
        onToken?.(out);
      },
    );
    return out.trim();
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

/** A short, private summary of the person's saved list, given to Gemma as context. Stays on the phone. */
export async function listContext(): Promise<string> {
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
