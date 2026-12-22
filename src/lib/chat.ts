/**
 * The chat. There is ONE conversation in the app: the Ask tab and the chat button on every screen show the
 * same messages (components/chat-panel.tsx), so a question gets the same answer wherever it is asked.
 *
 * Every question goes to the AI with the person's whole record (ai-ask.ts askAI). Plain commands ("call my
 * doctor", "find a cheaper price for metformin") are run by code (voice-intent.ts) and answer in the chat
 * with a button; the page behind the chat never changes by itself. With the AI off or failing, the answer
 * comes straight from the saved records (graph.ts recordsAnswer), with the reason said plainly.
 *
 * Settings and screen state only: nothing here is saved. What the chat learns goes through the "I noticed"
 * inbox, as before.
 */
import { isJustList, listsShown, tablesAsked } from '@/lib/health-graph/facts';
import { isExtraDose, isLowSugar, smallTalk, namesNsaid } from '@/lib/answer-notes';
import { aboutEarlier } from '@/lib/follow-up';
import { FOUNDERS, isAreYouDoctor, isWhoMadeYou, joinNames } from '@/lib/easter-eggs';
import { router } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { Linking } from 'react-native';

import { translate, type MessageKey, type Vars } from '@/i18n';
import { aiDownloaded, aiReady, aiState, aiSupported, isAIStopped, startAI, stopAI, usingCloud } from '@/lib/ai';
import { askAI, compactConversation } from '@/lib/ai-ask';
import { tokens, type ContextUse } from '@/lib/ai-context';
import type { Suggestion } from '@/lib/agent';
import { forgetProfileBlock } from '@/lib/ai-profile';
import { recordsSay, recordsUnder, friendlyDates } from '@/lib/chat-records';
import { myMeds } from '@/lib/doses';
import { getFeature, type Feature } from '@/lib/features';
import { recordsAnswer, type Cite } from '@/lib/graph';
import type { Lang } from '@/lib/i18n';
import { learnFromExchange } from '@/lib/learn-exchange';
import { addFacts, applyProfile } from '@/lib/memory';
import { activeId } from '@/lib/people';
import { track } from '@/lib/progress';
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';
import { isSickNow, labFromSaved, labInQuestion, labPosition, medsForCost, paidAmount, rangeBlock } from '@/lib/offline-answer';
import type { RangeRow } from '@/lib/record-tools';
import { normalize } from '@/lib/rx';
import type { WordRoute } from '@/lib/route-words';
import { isLongAnswer } from '@/lib/tell';
import { bloodWords, doctorToCall, priceWords, resultsWords, tookWords, videoWords } from '@/lib/voice-actions';
import { medReply, offlineIntent, sayPhone, speakable, voiceIntent, type VoiceIntent } from '@/lib/voice-intent';
import { closeVoiceMode, sayOut, setVoicePrefs, stopSaying, voicePrefs } from '@/lib/voice-mode';
import { saveSourceText } from '@/lib/you';
import { getHomeTest } from '@/data/home-tests';
import { ROW_LABEL, homeTestSaid, saidPicks, type HomeSaid } from '@/lib/home-test-results';
import { saveHomeBody } from '@/lib/home-test-save';
import { isSugarFoodQuestion, sugarAnswer, sugarSafety } from '@/lib/sugar-foods';
import { carbGoalSaid, isDiabetesPageAsk } from '@/lib/diabetes-words';
import type { DiabetesPlan } from '@/lib/diabetes-plan';
import { analyzeFood, foodAnswer, isLabelQuestion, labelFromWords, loadFoodPerson, NO_ONE } from '@/lib/food-label';

/** A button under an answer: opens a screen, or dials. Nothing opens or dials without a tap (or a "yes"). */
export type ChatLink = { label: string; href?: string; tel?: string };
export type Msg = {
  role: 'me' | 'ai';
  text: string;
  at: number;
  flag?: RedFlag;
  actions?: Feature[];
  links?: ChatLink[];
  /** Short replies to tap ("Metformin", "Lisinopril"). */
  quick?: string[];
  memory?: Suggestion | null;
  saved?: 'yes' | 'no';
  checked?: string[];
  learned?: number;
  cites?: Cite[];
  /** Answered by the AI (its card, with the AI note) or by the app itself (plain text). */
  by: 'ai' | 'app';
  /** Their saved lists, shown under a whole-health answer (copied by the app, not read aloud). */
  lists?: string;
  /** A home test result said in chat, offered to save (home-test-results.ts): saved only after a tap. */
  homeTest?: HomeSaid;
  /** "Home test" in their language: the lab name the saved result gets. */
  homeLab?: string;
  homeSaved?: 'yes' | 'no' | 'fail';
  /** A private message (a sensitive home test result): never sent on to an AI as history. */
  private?: boolean;
  /** A carb goal said in chat (diabetes-words.ts), offered to save to the Diabetes page: saved only after a tap. */
  plan?: Partial<DiabetesPlan>;
  /** The goal in their words, for the saved line. */
  planText?: string;
  planSaved?: 'yes' | 'no' | 'fail';
};
export type ChatState = {
  personId: string;
  chatId: string;
  msgs: Msg[];
  asking: boolean;
  /** What is happening now ("Reading your records"). */
  stage: string;
  live: string;
  checking: string[];
  early: { cites: Cite[]; actions: Feature[] } | null;
  /** "Stopped.", said plainly, not as an error. */
  note: string;
  ctx: ContextUse | null;
  summary: string;
  /** Messages before this index are in the summary, not sent again. */
  from: number;
  compacting: boolean;
  useProfile: boolean;
  /** Goes up when a spoken answer has finished and the mic should listen again. */
  listenN: number;
};

const fresh = (personId: string, useProfile = true): ChatState => ({
  personId,
  chatId: Date.now().toString(36),
  msgs: [],
  asking: false,
  stage: '',
  live: '',
  checking: [],
  early: null,
  note: '',
  ctx: null,
  summary: '',
  from: 0,
  compacting: false,
  useProfile,
  listenN: 0,
});
let state: ChatState = fresh('me');
const subs = new Set<() => void>();
const set = (patch: Partial<ChatState>) => {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const chatState = () => state;
export const useChat = () => useSyncExternalStore(subscribe, chatState, chatState);

/** Set by the always-mounted host: summarizes the finished chat (ai-learn.ts). */
let onEnd: () => void = () => {};
export const setChatEnd = (f: () => void) => void (onEnd = f);

/** One question at a time; a new chat or Stop makes the old answer's words go nowhere. */
let run = 0;
let ctl: AbortController | null = null;
/** "Which medicine?" was asked. */
let wantMed = false;
/** The last answer offered something a "yes" can do. */
let offer: ChatLink | null = null;
/** Open a button's screen, or dial. The chat over a page closes first, so the screen is what you see. */
export function openChatLink(l: ChatLink) {
  if (l.tel) return void Linking.openURL(l.tel.startsWith('tel:') ? l.tel : `tel:${l.tel}`).catch(() => {});
  if (!l.href) return;
  closeVoiceMode();
  router.push(l.href as never);
}

const say = (m: Omit<Msg, 'role' | 'at'>, o: { lang: Lang; spoken?: boolean }) => {
  const text = friendlyDates(m.text, o.lang);
  set({ msgs: [...state.msgs, { role: 'ai', at: Date.now(), ...m, text, ...(m.lists ? { lists: friendlyDates(m.lists, o.lang) } : {}) }] });
  if (voicePrefs().muted) return;
  sayOut(speakable(text), o.lang, () => {
    if (o.spoken && !state.asking) set({ listenN: state.listenN + 1 });
  });
};

export function stopChat() {
  ctl?.abort();
  stopAI();
}
export function newChat() {
  onEnd();
  run++;
  ctl?.abort();
  if (state.asking) stopAI();
  stopSaying();
  wantMed = false;
  offer = null;
  set({ ...fresh(activeId(), state.useProfile) });
}
/** The person being looked after changed: their chat is not this person's chat. */
export function chatForPerson(id: string) {
  if (state.personId === id) return;
  if (state.msgs.length || state.asking) newChat();
  set({ personId: id });
}
export const setUseProfile = (on: boolean) => set({ useProfile: on, chatId: Date.now().toString(36) });

export async function compactChat() {
  if (state.compacting) return;
  const { chatId, msgs, from, summary } = state;
  set({ compacting: true });
  try {
    const sum = await compactConversation(msgs.slice(from).map((m) => ({ role: m.role, text: m.text })), summary);
    if (state.chatId !== chatId) return;
    const x = state.ctx;
    set({ summary: sum, from: msgs.length, ctx: x ? { ...x, parts: { ...x.parts, conversation: tokens(sum) }, used: x.used - x.parts.conversation + tokens(sum) } : x });
  } finally {
    set({ compacting: false });
  }
}

/** "Remember this?": yes saves it to their record, no leaves it. */
export async function answerMemory(at: number, yes: boolean) {
  const m = state.msgs.find((x) => x.at === at);
  if (yes && m?.memory) {
    if (m.memory.profile) await applyProfile(m.memory.profile);
    if (m.memory.facts.length) await addFacts(m.memory.facts, 'ai');
    forgetProfileBlock();
  }
  set({ msgs: state.msgs.map((x) => (x.at === at && x.memory ? { ...x, saved: yes ? 'yes' : 'no' } : x)) });
}

/** The AI on this phone was downloaded but isn't running yet: start it and wait, so the first question works. */
async function wakeAI(alive: () => boolean): Promise<boolean> {
  if (aiReady(aiState())) return true;
  if (!aiSupported()) return false;
  const s = aiState().status;
  if (s === 'downloading') return false;
  let settled = true; // startAI has finished, so a hold is its answer and not one left from before
  if (s !== 'loading') {
    if (!(await aiDownloaded().catch(() => false))) return false;
    settled = false;
    void startAI().finally(() => (settled = true));
  }
  const end = Date.now() + 120_000;
  while (alive() && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 250));
    const now = aiState();
    if (aiReady(now)) return true;
    if (now.status === 'error' || now.status === 'downloading' || (settled && now.hold !== 'none')) return false;
  }
  return false;
}

const FEATURE_OF: Record<WordRoute['kind'], string> = { triage: 'triage', cheaper: 'cheaper', labs: 'labtests', telehealth: 'telehealth' };

/** Send one message: typed, tapped, or spoken (`spoken` keeps the hands-free back and forth going). */
export async function sendChat(text: string, o: { lang: Lang; spoken?: boolean }): Promise<void> {
  const said = text.trim();
  if (!said || state.asking) return;
  chatForPerson(activeId());
  const t = (key: MessageKey, vars?: Vars) => translate(key, o.lang, vars);
  const my = ++run;
  const alive = () => my === run;
  const person = state.personId;
  const history = state.msgs
    .slice(state.from)
    .filter((m) => !m.private)
    .slice(-6)
    .map((m) => ({ role: m.role, text: m.text }));
  const red = detectRedFlags(said);
  const waiting = offer;
  const wasMed = wantMed;
  offer = null;
  wantMed = false;
  stopSaying();
  ctl = new AbortController();
  const { signal } = ctl;
  set({ msgs: [...state.msgs, { role: 'me', text: said, at: Date.now(), by: 'app', flag: red.level ? red : undefined }], asking: true, note: '', stage: '', live: '', checking: [], early: null });
  track('chat');
  const reply = (m: Omit<Msg, 'role' | 'at' | 'by'>) => alive() && say({ ...m, by: 'app' }, o);
  const openLink = (label: string, href: string): ChatLink => ({ label: t('ai.openFeature', { name: label }), href });

  try {
    const meds = await myMeds().catch(() => [] as string[]);
    let i: VoiceIntent = voiceIntent(said, { meds, waiting: !!waiting });
    // "Which medicine?": only a medicine's name is the answer. Anything else is a new message.
    if (wasMed && (i.kind === 'ask' || i.kind === 'cheaper')) {
      const med = medReply(said, meds);
      // An unknown word or two is a medicine only if the drug lists know it ("Leqembi" yes, "knee hurts" no).
      if (med) i = med.sure || (await normalize(med.med).catch(() => ({ ok: false }))).ok ? { kind: 'cheaper', med: med.med } : { kind: 'ask', text: said };
    }
    // "My covid test came back positive": the app offers to save it as a home test (a tap saves it), with
    // what to do next. Answered by the app itself, so a private result never reaches any AI.
    const home = !red.level && i.kind !== 'emergency' ? homeTestSaid(said) : null;
    if (home) return void offerHomeTest(home);
    switch (i.kind) {
      case 'emergency':
        if (!red.level) {
          const flag = i.flag;
          set({ msgs: state.msgs.map((m, k) => (k === state.msgs.length - 1 ? { ...m, flag } : m)) });
        }
        return void reply({ text: t(i.flag.level === '988' ? 'voice.emergency988' : 'voice.emergency911') });
      case 'yes':
        if (waiting) return openChatLink(waiting);
        break;
      case 'no':
        return void reply({ text: t('voice.cancelled') });
      case 'repeat': {
        const last = [...state.msgs].reverse().find((m) => m.role === 'ai');
        return void reply({ text: last?.text ?? t('voice.nothingToRepeat') });
      }
      case 'slower':
      case 'faster':
        await setVoicePrefs({ slow: i.kind === 'slower' });
        return void reply({ text: t(i.kind === 'slower' ? 'voice.slowerOn' : 'voice.fasterOn') });
      case 'stop':
        return void reply({ text: t('voice.bye') });
      case 'help':
        return void reply({ text: t('voice.cxHelp'), quick: [t('voice.cxStart_whole'), t('voice.start_medicine'), t('voice.start_labs')] });
      case 'took':
        return void reply({ text: await tookWords(o.lang), links: [openLink(t('voice.cxDoses'), '/tools/took')] });
      case 'results':
        return void reply({ text: await resultsWords(person, o.lang), links: [openLink(t('voice.cxResults'), '/tools/lab-results')] });
      case 'cheaper': {
        let med = i.med;
        // "My blood pressure pill costs $60": their own medicine for that (offline-answer.ts).
        const fit = med ? null : medsForCost(said, meds);
        const inferred = !med && fit?.length === 1;
        if (inferred) med = fit![0];
        if (!med && meds.length === 1) med = meds[0];
        if (!med) {
          wantMed = true;
          return void reply({ text: t(meds.length ? 'voice.cxWhichMed' : 'voice.cheaperAsk'), quick: (fit?.length ? fit : meds).slice(0, 8) });
        }
        set({ stage: t('voice.cheaperLooking', { med }) });
        const words = await priceWords(med, o.lang);
        const paid = paidAmount(said);
        const text = [inferred ? t('voice.cxCostYours', { med }) : '', words, paid ? t('voice.cxCostPaid', { paid: `$${paid % 1 ? paid.toFixed(2) : paid}` }) : ''].filter(Boolean).join('\n\n');
        return void reply({ text, links: [openLink(t('voice.cxPrices'), `/tools/cheaper?q=${encodeURIComponent(med)}`)] });
      }
      case 'callDoctor': {
        const doc = await doctorToCall(person);
        if (!doc) return void reply({ text: t('voice.callNone'), links: [openLink(t('care.careTeam'), '/you/care-team')] });
        offer = { label: t('voice.callBtn', { name: doc.name }), tel: doc.tel };
        return void reply({ text: t('voice.cxCall', { name: doc.name, phone: o.spoken ? sayPhone(doc.phone) : doc.phone }), links: [offer] });
      }
      case 'bookVideo':
        return void reply({ text: videoWords(o.lang), links: [openLink(t('voice.cxVideo'), '/doctor?tele=1')] });
      case 'bloodType':
        return void reply({ text: await bloodWords(person, o.lang) });
      case 'readLabel':
        return void reply({ text: t('voice.cxLabel'), links: [openLink(t('voice.cxCamera'), '/tools/label?voice=1')] });
      case 'technique':
        return void reply({ text: t('voice.cxTechnique'), links: [openLink(t('voice.cxCoach'), i.device ? `/tools/technique?device=${i.device}` : '/tools/technique')] });
      case 'route': {
        const f = getFeature(FEATURE_OF[i.route.kind]);
        return void reply({ text: t('voice.cxRoute'), links: [{ ...openLink('', i.route.href), label: t('voice.cxRouteBtn') }], actions: f && f.route !== i.route.href ? [f] : undefined });
      }
      case 'ask':
        break;
    }

    // A double dose: Poison Control first, at once, whatever the AI is doing.
    // A low blood sugar now: the rule of 15 and when to call 911, at once.
    // Food for blood sugar, safety first (sugar-foods.ts sugarSafety): a low sugar now, or sick with diabetes, keto or an
    // SGLT2 medicine, gets what to do and a 911 button before any food answer (the guide, a food label) can run.
    const sugarSafe = sugarSafety(said);
    if (sugarSafe) return void reply({ text: t(sugarSafe === 'low' ? 'sugar.safeLow' : 'sugar.safeSick'), links: [{ label: t('voice.cxCall911'), tel: 'tel:911' }] });
    if (isLowSugar(said)) return void reply({ text: t('voice.cxLowSugar'), links: [{ label: t('voice.cxCall911'), tel: 'tel:911' }] });
    if (isExtraDose(said)) return void reply({ text: t('voice.cxPoison'), links: [{ label: t('voice.callBtn', { name: t('voice.cxPoisonName') }), tel: 'tel:+18002221222' }] });
    // Two hidden surprises, answered straight away without the AI (src/lib/easter-eggs.ts, words in i18n/eggs.ts).
    if (isWhoMadeYou(said))
      return void reply({ text: [t('eggs.whoMade1', { names: joinNames(FOUNDERS, o.lang) }), t('eggs.whoMade2'), t('eggs.whoMade3'), t('eggs.whoMade4')].join('\n\n'), links: [openLink(t('eggs.aboutUs'), '/more/about')] });
    if (isAreYouDoctor(said)) return void reply({ text: t('eggs.notDoctor'), links: [openLink(t('voice.cxVideo'), '/doctor?tele=1')] });
    const small = smallTalk(said, [...history].reverse().find((m) => m.role === 'ai')?.text);
    if (small) return void reply({ text: t(small === 'hello' ? 'voice.cxHello' : small === 'ok' ? 'voice.cxOk' : 'voice.cxWelcome'), quick: small === 'hello' ? [t('voice.cxStart_whole'), t('voice.start_medicine'), t('voice.start_labs')] : undefined });

    // The Diabetes page (diabetes.ts): "set my carb goal to 30 g a day" is offered to save (a tap saves it, with the caution
    // for their own insulin, sulfonylurea or SGLT2 medicine); "my diabetes page", "carb goal", "remind me to take my
    // insulin" open the page. After the 911/988 and low-sugar answers above.
    if (!red.level) {
      const goal = carbGoalSaid(said);
      if (goal) return void (await offerPlan(goal, meds));
      if (isDiabetesPageAsk(said)) return void reply({ text: t('diabetes.chatOpen'), links: [openLink(t('diabetes.chatBtn'), '/tools/diabetes')] });
    }

    // Food for high blood sugar ("what can I eat with high sugar", "is keto ok", "are Quest bars ok"): the app's own guide
    // at once, the plate drawn, and the keto caution for their own medicine first (sugar-foods.ts). Works with the AI off.
    if (!red.level && isSugarFoodQuestion(said)) return void reply({ text: sugarAnswer(said, meds, t), links: [openLink(t('sugar.chatBtn'), '/tools/sugar-foods')] });

    // A food label typed in ("tuna, sodium 230 mg, carbs 7 g, is this ok for me?"): the same check in code as Magic Snap's
    // food label, against their own record (food-label.ts), with bars. After the 911/988 and low-sugar answers above.
    // Nothing is saved from the chat; the button opens the camera.
    if (!red.level && isLabelQuestion(said)) {
      const d = new Date();
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const who = await loadFoodPerson(person, day).catch(() => ({ ...NO_ONE(day, Date.now()), meds }));
      if (!alive()) return;
      return void reply({ text: foodAnswer(analyzeFood(labelFromWords(said) ?? {}, who, t), t), links: [openLink(t('food.chatBtn'), '/tools/snap?food=1')] });
    }

    // Only a list is wanted: the saved list itself, word for word, at once.
    if (state.useProfile && isJustList(said)) {
      const a = await recordsAnswer(said, person).catch(() => null);
      if (!alive()) return;
      const only = a && { ...a, groups: a.groups.filter((g) => listsShown(said).includes(g.table as never)) };
      if (only?.groups.length) return void reply({ text: recordsSay(only, '', t), quick: only.groups[0].table === 'medications' ? [t('voice.cxAskFor'), t('voice.cxAskTogether')] : undefined });
    }

    // ---- a question ----
    if (!aiReady(aiState())) set({ stage: t('voice.cxWaking') });
    if (!(await wakeAI(() => alive() && !signal.aborted))) {
      if (signal.aborted) return void (alive() && set({ note: t('ai.stopped') }));
      const s = aiState();
      const why = s.status === 'downloading' ? t('voice.cxWhyDownloading', { pct: Math.round(s.progress * 100) }) : s.status === 'error' && s.error ? t('voice.cxWhyError', { why: s.error }) : s.hold === 'memory' ? t('voice.cxWhyMemory') : t('voice.cxWhyOff');
      return void (await fromRecords(said, meds, why, true));
    }
    // The AI on the phone writes Haitian Creole badly: it called a high A1c low (scripts/chat-real-answers.ts).
    // So the records themselves answer questions about them, and any other answer says it may be wrong.
    const weak = o.lang === 'ht' && !usingCloud(aiState()) && !red.level;
    const leansOn = aboutEarlier(said, history);
    if (weak && state.useProfile && (tablesAsked(said).length || (leansOn && tablesAsked(leansOn).length))) return void (await fromRecords(said, meds, t('voice.cxWeakRecords'), false, false));
    const shown = listsShown(said);
    if (state.useProfile) set({ stage: t('ai.stageRecords') });
    try {
      const r = await askAI({
        text: said,
        history,
        showsLists: true,
        summary: state.summary,
        lang: o.lang,
        useProfile: state.useProfile,
        chatId: state.chatId,
        signal,
        onEarly: (early) => alive() && set({ early }),
        onStage: (s) => alive() && set({ stage: s === 'records' ? t('ai.stageRecords') : '' }),
        onToken: (live) => alive() && set({ live: friendlyDates(live, o.lang) }),
        onTool: (label) => alive() && set({ checking: state.checking.includes(label) ? state.checking : [...state.checking, label] }),
      });
      if (!alive()) return;
      if (r.context) set({ ctx: r.context });
      if (!r.text.trim()) return void (await fromRecords(said, meds, t('voice.cxWhyEmpty'), false));
      const lists = state.useProfile && shown.length ? recordsUnder(await recordsAnswer(said, person).catch(() => null), shown, t) : '';
      if (!alive()) return;
      // Only the app's own range bars may say they come from the app's ranges: a model copying the mark loses it.
      const text = r.text.replace(/"app-ranges"/g, '"model"');
      let body = namesNsaid(text, said) ? `${text}\n\n${t('voice.cxNsaid')}` : text;
      // Their own allergy or side effect, said by the app itself above the answer, whatever the AI wrote.
      if (r.clash?.length) body = `${r.clash.map((c) => t(c.sideEffect ? 'voice.cxSideEffectClash' : 'voice.cxAllergyClash', { drug: c.drug, substance: c.substance, reaction: c.reaction ? ` (${c.reaction})` : '', family: c.family ? t('voice.cxSameFamily', { drug: c.drug, family: c.family }) : '' })).join('\n\n')}\n\n${body}`;
      // Numbers the answer cites that aren't in what it cites: said under the answer, the answer itself kept.
      const unchecked = [...new Set((r.unsupported ?? []).flatMap((u) => u.values))].slice(0, 6);
      const shownValue = (v: string) => (/^\d{2}-\d{2}$/.test(v) ? v.split('-').map(Number).join('/') : v);
      if (unchecked.length) body = `${body}\n\n${t('voice.cxCheckNumbers', { values: unchecked.map(shownValue).join(', ') })}`;
      // "Next:" in their language (the AI writes the word in English whatever the language).
      if (o.lang !== 'en') body = body.replace(/^Next:\s*/gm, `${t('care.nextStep')}: `);
      say({ text: weak ? `${t('voice.cxWeakAI')}\n\n${body}` : body, lists: lists || undefined, by: 'ai', actions: r.actions, memory: r.memory, checked: r.checked, cites: r.cites }, o);
      const at = state.msgs[state.msgs.length - 1].at;
      // Learn from the exchange: facts go to the "I noticed" inbox (never saved silently). Not in a private chat.
      if (state.useProfile && !red.level) void learn(person, said, r.text, at);
    } catch (e: any) {
      if (!alive()) return;
      if (isAIStopped(e) && e.code === 'stopped') return void set({ note: t('ai.stopped') });
      const why = isAIStopped(e)
        ? e.code === 'slow'
          ? t(e.where === 'phone' ? 'ai.slowStartPhone' : 'ai.slowStartCloud', { s: e.seconds })
          : t(e.where === 'phone' ? 'ai.timeoutPhone' : 'ai.timeoutCloud', { min: Math.round(e.seconds / 60) })
        : t('voice.cxWhyError', { why: e?.message ?? t('toolsa.somethingWrong') });
      await fromRecords(said, meds, why, false);
    }
  } catch (e: any) {
    reply({ text: t('voice.cxWhyError', { why: e?.message ?? t('toolsa.somethingWrong') }), quick: [said] });
  } finally {
    if (alive()) set({ asking: false, stage: '', live: '', checking: [], early: null });
  }

  function offerHomeTest(h: HomeSaid) {
    const test = getHomeTest(h.test);
    if (!test) return;
    if (h.sensitive) set({ msgs: state.msgs.map((m, k) => (k === state.msgs.length - 1 ? { ...m, private: true } : m)) });
    const word = (v: string) => (/^[A-Z][a-z]+$/.test(v) ? t(`hometests.${v.toLowerCase()}` as MessageKey) : v);
    const results = h.rows.map((r) => `${t(`hometests.r_${ROW_LABEL[r.id] ?? 'd_other'}` as MessageKey)} ${word(r.value)}`).join(', ');
    const name = t(`hometests.n_${h.test}` as MessageKey);
    const text = [
      h.rows.length ? t('hometests.chatHeard', { test: name, results }) : '',
      t(`hometests.then_${h.test}` as MessageKey),
      h.sensitive ? t('hometests.chatPrivate') : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const links: ChatLink[] = [{ label: t('hometests.chatOpen'), href: `/tools/home-tests?test=${h.test}` }];
    if (test.emergency) links.unshift({ label: t('voice.cxCall911'), tel: 'tel:911' });
    reply({ text, links, homeTest: h.rows.length ? h : undefined, homeLab: t('hometests.homeLab'), private: h.sensitive || undefined });
  }

  /** A carb goal from the chat: the plan it would save (merged with the saved one), its cautions, and Save / Not now. */
  async function offerPlan(goal: Partial<DiabetesPlan>, meds: string[]) {
    let base: DiabetesPlan | null = null;
    try {
      const { dbAvailable } = await import('@/lib/db');
      if (dbAvailable) {
        const repo = await import('@/lib/repo');
        const { planFromFacts } = await import('@/lib/diabetes-plan');
        base = planFromFacts(await repo.looseFacts.list(person));
      }
    } catch {}
    if (!alive()) return;
    const plan: Partial<DiabetesPlan> = { ...(base ?? { style: 'custom' }), ...goal };
    const { cautionWords, planCautions, planNeedsAsk, planWords } = await import('@/lib/diabetes');
    const words = planWords(goal, t);
    const cautions = planCautions(plan, meds).map((c) => cautionWords(c, t));
    const text = [t('diabetes.chatPlanQ', { plan: words }), ...cautions, cautions.length ? `${t('diabetes.noChange')} ${t('diabetes.cautionSave')}` : '', planNeedsAsk(plan) ? t('diabetes.cautionWho') : ''].filter(Boolean).join('\n\n');
    reply({ text, plan, planText: words, links: [openLink(t('diabetes.chatBtn'), '/tools/diabetes')] });
  }

  /** The AI can't answer now: what the records say, the reason, and what to tap. */
  async function fromRecords(q: string, mine: string[], why: string, off: boolean, again = true) {
    // Day-one questions the app answers by itself, without the AI (offline-answer.ts).
    if (await answeredByApp(q, mine, off)) return;
    const a = state.useProfile ? await recordsAnswer(q, person, aboutEarlier(q, history)).catch(() => null) : null;
    if (!alive()) return;
    const route = red.level ? null : offlineIntent(q, mine);
    const f = route ? getFeature(FEATURE_OF[route.kind]) : undefined;
    reply({
      text: recordsSay(a, why, t),
      actions: f ? [f] : undefined,
      links: off ? [{ label: t('voice.cxTurnOn'), href: '/tools/ai-settings' }] : undefined,
      quick: off || !again ? undefined : [q],
    });
  }

  /** A red flag, a medicine's cost, a lab number or feeling sick now, answered in code. False: not one of these. */
  async function answeredByApp(q: string, mine: string[], off: boolean): Promise<boolean> {
    const answer = (m: Omit<Msg, 'role' | 'at' | 'by'>) => (reply(m), true);
    if (red.level) return answer({ text: t(red.level === '988' ? 'voice.emergency988' : 'voice.emergency911') });
    const turnOn: ChatLink[] = off ? [{ label: t('voice.cxTurnOn'), href: '/tools/ai-settings' }] : [];
    const byApp = t('voice.cxByApp');
    const cost = medsForCost(q, mine);
    if (cost) {
      if (cost.length > 1) {
        wantMed = true;
        return answer({ text: t('voice.cxWhichMed'), quick: cost });
      }
      if (!cost.length) return answer({ text: `${t('voice.cxCostNone')}\n\n${byApp}`, links: [openLink(t('voice.cxPrices'), '/tools/cheaper'), ...turnOn] });
      const med = cost[0];
      set({ stage: t('voice.cheaperLooking', { med }) });
      const words = await priceWords(med, o.lang).catch(() => t('voice.cheaperOffline'));
      if (!alive()) return true;
      const paid = paidAmount(q);
      const text = [t('voice.cxCostYours', { med }), words, paid ? t('voice.cxCostPaid', { paid: `$${paid % 1 ? paid.toFixed(2) : paid}` }) : '', byApp].filter(Boolean).join('\n\n');
      return answer({ text, links: [openLink(t('voice.cxPrices'), `/tools/cheaper?q=${encodeURIComponent(med)}`), ...turnOn] });
    }
    const asked = labInQuestion(q);
    const rows = state.useProfile ? await savedLabs(person) : [];
    if (!alive()) return true;
    const lab = asked ?? labFromSaved(q, rows);
    if (lab) {
      const s = labPosition(lab, rows);
      const unit = lab.unit === '%' ? '%' : ` ${lab.unit}`;
      const KEY = { above: 'voice.cxLabAbove', inside: 'voice.cxLabInside', below: 'voice.cxLabBelow' } as const;
      const where = t(`${KEY[s.position]}${s.from === 'report' ? 'Report' : ''}` as MessageKey, { test: lab.test, value: `${lab.value}${unit}`, range: s.range });
      const was = s.before ? `${s.before.value}${unit}${s.before.date ? ` (${s.before.date})` : ''}` : '';
      const moved = s.before ? t(s.before.value < lab.value ? 'voice.cxLabUp' : s.before.value > lab.value ? 'voice.cxLabDown' : 'voice.cxLabSame', { was }) : '';
      // The bar shows the usual range: drawn when it agrees with the words.
      const usualPos = lab.value < lab.usual[0] ? 'below' : lab.value > lab.usual[1] ? 'above' : 'inside';
      const bar = s.from === 'usual' || usualPos === s.position ? rangeBlock(s, t('voice.cxLabYour', { test: lab.test })) : '';
      const text = [
        where,
        bar,
        s.higherIsBetter && s.position === 'above' ? t('voice.cxLabHigherBetter') : '',
        moved,
        s.urgent ? t(`labs.u_${s.urgent.msg}` as MessageKey) : '',
        t('voice.cxLabDoctor'),
        byApp,
      ]
        .filter(Boolean)
        .join('\n\n');
      const call: ChatLink[] = s.urgent?.level === 'now' ? [{ label: t('voice.cxCall911'), tel: '911' }] : [];
      return answer({ text, links: [...call, openLink(t('voice.cxVideo'), '/doctor?tele=1'), openLink(t('voice.cxResults'), '/tools/lab-results'), ...turnOn] });
    }
    if (isSickNow(q, mine)) return answer({ text: `${t('voice.cxSickNow')}\n\n${byApp}`, links: [{ label: t('voice.cxWhereToGo'), href: '/tools/triage' }, ...turnOn] });
    return false;
  }
}

/** Their saved lab results, for the no-AI lab answer. Empty when they can't be read. */
async function savedLabs(person: string): Promise<RangeRow[]> {
  try {
    const { labResults } = await import('@/lib/repo');
    return ((await labResults.list(person)) ?? []) as RangeRow[];
  } catch {
    return [];
  }
}

/** Save (or not) a home test result offered in chat. Nothing is saved without this tap. */
export async function answerHomeTest(at: number, yes: boolean) {
  const m = state.msgs.find((x) => x.at === at);
  if (!m?.homeTest || m.homeSaved) return;
  const mark = (homeSaved: Msg['homeSaved']) => set({ msgs: state.msgs.map((x) => (x.at === at ? { ...x, homeSaved } : x)) });
  if (!yes) return mark('no');
  const test = getHomeTest(m.homeTest.test);
  if (!test) return mark('fail');
  const r = await saveHomeBody(state.personId, test, saidPicks(m.homeTest), m.homeLab ?? 'Home test').catch(() => null);
  mark(r?.ok ? 'yes' : 'fail');
}

/** Save (or not) a carb goal offered in chat to the Diabetes page. Nothing is saved without this tap. */
export async function answerPlan(at: number, yes: boolean) {
  const m = state.msgs.find((x) => x.at === at);
  if (!m?.plan || m.planSaved) return;
  const mark = (planSaved: Msg['planSaved']) => set({ msgs: state.msgs.map((x) => (x.at === at ? { ...x, planSaved } : x)) });
  if (!yes) return mark('no');
  try {
    const { dbAvailable } = await import('@/lib/db');
    if (!dbAvailable) return mark('fail');
    const { saveDiabetesPlan } = await import('@/lib/diabetes-plan');
    const d = new Date();
    await saveDiabetesPlan(state.personId, m.plan, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    forgetProfileBlock();
    mark('yes');
  } catch {
    mark('fail');
  }
}

async function learn(person: string, said: string, answer: string, at: number) {
  // A pasted email or long text is kept as a document so its facts can point back to it.
  const docId = isLongAnswer(said) ? await saveSourceText(person, said, new Date().toLocaleDateString()).catch(() => null) : null;
  const n = await learnFromExchange(person, said, answer, { ref: docId ? `doc:${docId}` : `chat:${at.toString(36)}` }).catch(() => 0);
  if (n) set({ msgs: state.msgs.map((x) => (x.at === at ? { ...x, learned: n } : x)) });
}
