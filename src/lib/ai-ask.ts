/**
 * askAI: the one stable entry point for asking Super Health's AI a question. Build hub agents on this.
 *
 *   import { askAI } from '@/lib/ai-ask';
 *   const r = await askAI({ text: 'How can I pay less for my Ozempic?', hub: 'medicine', onToken: setLive });
 *   r.text     // the answer to show (markdown with visual blocks; render with <AIAnswer text={r.text} />)
 *   r.actions  // up to 3 Feature objects to show as "Open <feature>" chips (<FeatureChips features={r.actions} />)
 *   r.memory   // a "Remember this?" suggestion, or null
 *   r.flag     // red-flag check of the question (911/988); show <RedFlagCard> when flag.level is set
 *
 * Input (AskAIInput):
 * - text (required): what the person asked.
 * - hub: 'doctor' | 'medicine' | 'labs' adds a specialist focus and hub facts. Leave out for the general Ask tab.
 * - history: earlier turns [{ role: 'me' | 'ai', text }], newest last. The last 6 are used.
 * - lang: any app language ('en', 'es', 'vi', 'zh-Hans'…, see languages.ts). Defaults to the app language.
 * - useProfile: default true. false = a private chat that ignores the saved profile.
 * - tools: let the AI check sensors (location, weather, Apple Health). Default true.
 * - onToken(soFar): live text while answering (streams on the phone; arrives whole from the cloud).
 * - onTool(label): called when the AI checks a sensor, for a "Checking …" line.
 *
 * What every call includes, whichever engine answers (Gemma on the phone, own Google key, own Anthropic key):
 * the persona and layout rules with visual blocks (persona.ts), the full feature catalog (app-features.ts via
 * agent.ts), the safety rules, and the profile block (ai-profile.ts, added in runAI, consent-aware).
 * Safety: the question is checked by code for emergency/crisis words before the AI answers.
 */
import { answerNotes } from '@/lib/answer-notes';
import { aboutEarlier } from '@/lib/follow-up';
import { contextUse, type ContextUse } from '@/lib/ai-context';
import { routeQuestion, ROUTER_MIN_P, type Route } from '@/lib/router/router';
import { mergeActions, suggestFeatures } from '@/lib/app-features';
import { describeSuggestion, isLooping, parseReply, type Suggestion } from '@/lib/agent';
import { loadProfileSnapshot } from '@/lib/ai-profile';
import { AIStopped, aiReady, cloudProvider, runAI, aiState, usingCloud } from '@/lib/ai';
import { cloudAllows } from '@/lib/consent';
import type { Feature } from '@/lib/features';
import type { Clash } from '@/lib/allergy-check';
import { askContext, graphOn, type Cite } from '@/lib/graph';
import { checkCitations, citeStatus, numberedSources, unnumberedLines, type CiteCheck } from '@/lib/kb/answer';
import { setLastWalk } from '@/lib/graph/lit';
import { activeId, peopleNow } from '@/lib/people';
import { otherPersonRule, whoIsAsked } from '@/lib/health-graph/facts';
import { isSensitiveName } from '@/lib/sensitive';
import { sensitiveToCloudAllowed } from '@/lib/sensitive-cloud';
import { pickSkills, settingFactsPrompt, skillsPrompt } from '@/lib/skills';
import type { Lang } from '@/lib/i18n';
import { chatSystem, chatSystemPhone } from '@/lib/persona';
import { detectRedFlags, safetyNoteForAI, type RedFlag } from '@/lib/red-flags';
import AsyncStorage from '@/lib/store';
import { languageInfo } from '@/lib/languages';
import { benchSwitches } from '@/lib/bench-switches';
import { liveGraph } from '@/lib/graph-ui/use-graph';
import { noteCiteCheck } from '@/lib/health-graph/self-learn';

export type Hub = 'doctor' | 'medicine' | 'labs';
export type AskAIInput = {
  text: string;
  hub?: Hub;
  history?: { role: 'me' | 'ai'; text: string }[];
  lang?: Lang;
  useProfile?: boolean;
  /** Refs of what is on screen (a medicine, a lab result), so "this one" means it. */
  screen?: string[];
  tools?: boolean;
  /** The caller shows the saved lists itself under the answer (the chat does), so the AI need not copy them. */
  showsLists?: boolean;
  onToken?: (soFar: string) => void;
  onTool?: (label: string) => void;
  /** A short summary of the earlier conversation ("Compact"), sent instead of those messages. */
  summary?: string;
  /**
   * Gemma on the phone keeps this chat open between questions (ai.ts RunOpts.keep): it reads the
   * instructions once, then only each new question. A new id (New chat) starts over.
   */
  chatId?: string;
  /** Stop if no words have appeared in this many ms (default: 15 s with a key, 45 s on the phone). */
  firstWordMs?: number;
  /** Stop (the chat's Stop button): ends the question at any step, before or during the answer. */
  signal?: AbortSignal;
  /** What is happening now: 'records' while reading the health map, 'answer' while the AI writes. */
  onStage?: (stage: 'records' | 'answer') => void;
  /**
   * Shown at once, before the AI writes a word (no AI needed): the facts from the health map that match
   * the question, and the screens that fit it. The person never stares at an empty "Thinking…".
   */
  onEarly?: (early: { cites: Cite[]; actions: Feature[] }) => void;
};
export type AskAIResult = { text: string; actions: Feature[]; memory: Suggestion | null; flag: RedFlag; checked: string[]; cites: Cite[]; context?: ContextUse; clash?: Clash[]; /** Cited sentences with a number or date not found in what they cite (kb/answer.ts checkCitations). */ unsupported?: CiteCheck['unsupported'] };

/** Specialist focus and hub facts added to the system prompt for a hub. */
export const HUB_FOCUS: Record<Hub, string> = {
  doctor: `Specialist focus: getting this person to the right care at a price they can afford (they may have no insurance).
If the person's profile lists their own doctor (care team), that doctor comes first: suggest calling them or using their patient portal, by name. Offer a video visit only when they have no doctor, it's after hours and can't wait, or they ask for one.
Hub facts: a video (telehealth) visit is usually the cheapest way to see a clinician for common problems; community health centers charge on a sliding scale by income; urgent care is for problems that can't wait but aren't emergencies; the ER is for emergencies only (911). Nonprofit hospitals must have financial aid (charity care). Ask the clinic for the self-pay price before the visit.
Show it: a step diagram (flow) for "where to go", and a price comparison (compare) of video visit, clinic, urgent care and ER using the care prices above.
Features to lean on: triage, nearby, visitprep, translate, call, coverage, aid.`,
  medicine: `Specialist focus: paying less for the medicines this person takes.
Hub facts: ask for the generic or a cheaper medicine in the same class (the prescriber decides); compare cash prices with free discount cards; 90-day supplies and mail order often cost less per month; Mark Cuban Cost Plus Drugs and big-box pharmacies have low generic prices; brand makers often run patient assistance programs for people without insurance; community health centers can get 340B prices. Never tell anyone to stop or change a medicine.
Show it: a price comparison (compare) of their options, cheapest first, only with real prices from tools or the person; otherwise words.
Features to lean on: cheaper, refills, pillscan, interactions, reminders, pharmacy.`,
  labs: `Specialist focus: getting lab tests at a fair cash price and understanding results.
Hub facts: in most states people can order many common tests (cholesterol, A1C, thyroid, vitamin D) themselves from direct-to-consumer labs at cash prices; a few states limit this. Results should go to a clinician who can act on them. Never diagnose from a number; say "above or below the usual range" and to ask their doctor.
Show it: a range block for the person's own number (with the range printed on their report), and a price comparison of labs when prices are known.
If they have no saved results, or mention past blood work, encourage them warmly: "Ask your doctor's office to send you your lab results — then add them here." (the requestlabs feature drafts the message). If their blood type isn't known, mention they can ask for an ABO and Rh test with their next blood work.
Features to lean on: labtests, labphoto, requestlabs, explain, insights.`,
};

/** The system prompt for a hub (or the general chat when hub is undefined). Pure apart from chatSystem. */
export function hubSystem(base: string, hub?: Hub): string {
  return hub ? `${base}\n\n${HUB_FOCUS[hub]}` : base;
}

/** The hub's main feature, offered when nothing more specific fits. */
const HUB_START: Record<Hub, string> = { doctor: 'triage', medicine: 'cheaper', labs: 'labtests' };

async function appLang(): Promise<Lang> {
  const v = await AsyncStorage.getItem('hsl-lang').catch(() => null);
  return languageInfo(v)?.code ?? 'en';
}

export async function askAI(input: AskAIInput): Promise<AskAIResult> {
  const text = input.text.trim();
  const lang = input.lang ?? (await appLang());
  const useProfile = input.useProfile !== false;
  // Checked by code first, so the 911/988 card shows whatever the AI says.
  const flag = detectRedFlags(text);
  const history = (input.history ?? [])
    .slice(-6)
    .map((m) => `${m.role === 'me' ? 'Person' : 'Assistant'}: ${m.role === 'ai' ? m.text.slice(0, 500) : m.text}`)
    .join('\n');
  // The super brain: their own records, found for this question in their health graph (graph.ts askContext), as numbered facts.
  const readMap = useProfile && graphOn() && (!usingCloud(aiState()) || cloudAllows('list'));
  // "What should I do first?" is about the question before it.
  const about = aboutEarlier(text, input.history ?? []);
  if (readMap) input.onStage?.('records');
  // Reading the map is quick; if it ever isn't (10 seconds), answer without it rather than wait.
  const walked = readMap ? await Promise.race([askContext(text, { screen: input.screen, about, lists: input.showsLists }).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 10_000))]) : null;
  if (input.signal?.aborted) throw new AIStopped('stopped', 0, cloudProvider(aiState()) ?? 'phone');
  if (input.onEarly && !flag.level) {
    const snap = useProfile ? await loadProfileSnapshot().catch(() => ({}) as Awaited<ReturnType<typeof loadProfileSnapshot>>) : {};
    const uninsured = (snap.insurance ?? []).some((x) => /none|uninsured|no insurance/i.test(x));
    const ids = suggestFeatures(text, { lang, meds: snap.meds, uninsured });
    if (input.hub) ids.push(HUB_START[input.hub]);
    input.onEarly({ cites: (walked?.cites ?? []).slice(0, 6), actions: mergeActions([], ids) });
  }
  input.onStage?.('answer');
  // A question about someone else: the asker's own profile (medicines, results) stays out, so it can't be
  // read as theirs ("my husband" never gets the asker's statin).
  const asked = walked?.asked ?? whoIsAsked(text, peopleNow(), activeId());
  const graph = walked?.prompt ?? (asked.kind === 'other' ? otherPersonRule(asked.who) : '');
  const ownProfile = useProfile && asked.kind === 'self';
  const note = safetyNoteForAI(flag) || answerNotes(text, about, !!flag.level);
  // The 1 to 3 skills that fit (skills.ts): what each reads and saves, so the model offers the right one.
  // The question router (router/router.ts) is the fast first guess; the word rules and meaning stay as the fallback.
  // It never runs past a 911/988 flag, and never steers a question it thinks sounds urgent.
  const route = flag.level ? null : safeRoute(text);
  const justTalk = !input.hub && route?.kind === 'abstain' && route.why === 'none' && (route.p ?? 0) >= ROUTER_MIN_P;
  const picked =
    flag.level || justTalk
      ? ''
      : skillsPrompt(pickSkills(text, { hub: input.hub, lang, meaning: walked?.skills, ...(route?.kind === 'skill' ? { router: route, routerWeight: route.weight } : {}) }));
  // A cloud model (own key) is told, read-only, whether it may see sensitive results (sensitive-cloud.ts), when it
  // matters: the question names one, or the person let it see them. Gemma on the phone sees everything anyway.
  const allowed = sensitiveToCloudAllowed();
  const facts = usingCloud(aiState()) && (allowed || isSensitiveName(text)) ? settingFactsPrompt({ sensitiveToCloud: allowed }) : '';
  const skills = [picked, facts].filter(Boolean).join('\n\n');
  const summary = input.summary?.trim() ? `Summary of the earlier conversation:\n${input.summary.trim()}\n\n` : '';
  const convo = summary + (history ? `Conversation so far:\n${history}\n\n` : '');
  const prompt =
    (graph ? `${graph}\n\n` : '') +
    (convo ? `${convo}Person: ${text}` : text) +
    (skills ? `\n\n${skills}` : '') +
    (note ? `\n\n${note}` : '') +
    // A small model answers what it read last: the question, not the list above it.
    (graph || convo ? `\n\nAnswer this now, and only this: "${text.slice(0, 600)}"` : '');
  // While the phone chat is open, Gemma already holds the earlier turns: send only the new question.
  const continued = (graph ? `${graph}\n\n` : '') + `Person: ${text}` + (skills ? `\n\n${skills}` : '') + (note ? `\n\n${note}` : '');
  const checked: string[] = [];
  let sent: { base: number; system: number; where: ContextUse['where'] } | null = null;
  // Stuck saying the same lines? Stop it there and keep what it said once.
  let soFar = '';
  const stop = new AbortController();
  const pass = () => stop.abort();
  input.signal?.addEventListener('abort', pass);
  let looped = false;
  const out = await runAI([{ type: 'text', text: prompt }], (so) => {
    soFar = so;
    if (!looped && isLooping(so)) {
      looped = true;
      stop.abort();
    }
    input.onToken?.(parseReply(so).text);
  }, undefined, hubSystem(chatSystem(lang), input.hub), {
    tools: input.tools ?? true,
    profile: ownProfile,
    signal: stop.signal,
    question: text,
    about: about ?? undefined,
    keep: input.chatId ? { id: `${input.chatId}:${input.hub ?? ''}:${lang}:${ownProfile ? 1 : 0}`, continued: [{ type: 'text', text: continued }] } : undefined,
    // Words must start soon. Your own key streams, so 15 seconds. Gemma on the phone reads everything
    // before its first word, so it gets longer until it is measured on real phones (build 46).
    // Your own key streams, so words should start within 30 seconds. Gemma on the phone reads everything
    // first, so it is never cut off for being slow: the person sees the counter and can press Stop.
    firstWordMs: input.firstWordMs ?? (cloudProvider(aiState()) ? 30_000 : undefined),
    phoneSystem: hubSystem(chatSystemPhone(lang), input.hub),
    onContext: (c) => (sent = c),
    onTool: (tool) => {
      if (!checked.includes(tool.label)) {
        checked.push(tool.label);
        input.onTool?.(tool.label);
      }
    },
  })
    .catch((e) => {
      if (looped && !input.signal?.aborted) return soFar.slice(0, soFar.lastIndexOf('\n'));
      throw e;
    })
    .finally(() => input.signal?.removeEventListener('abort', pass));
  const r = parseReply(out);
  let actions = r.actions;
  if (!flag.level) {
    const snap = useProfile ? await loadProfileSnapshot().catch(() => ({}) as Awaited<ReturnType<typeof loadProfileSnapshot>>) : {};
    const uninsured = (snap.insurance ?? []).some((x) => /none|uninsured|no insurance/i.test(x));
    const ids = suggestFeatures(text, { lang, meds: snap.meds, uninsured });
    if (input.hub) ids.push(HUB_START[input.hub]);
    actions = mergeActions(r.actions, ids);
  }
  // Chips for the facts the answer cited ([2] → "from your pill bottle photo").
  const used = new Set([...r.text.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1])));
  const cites = (walked?.cites ?? []).filter((c) => used.has(c.n));
  // Every number and date in a cited sentence must be in what it cites, in a line the app worked out itself, or in
  // the question (graph-core.md §0e). What isn't is shown under the answer, never hidden.
  let unsupported: CiteCheck['unsupported'] = [];
  if (walked?.prompt && used.size) {
    const check = checkCitations(r.text, numberedSources(walked.prompt), { alsoIn: `${unnumberedLines(walked.prompt)}\n${text}\n${about ?? ''}` });
    unsupported = check.unsupported.filter((u) => u.values.length);
    citeStatus.answers++;
    if (unsupported.length) citeStatus.flagged++;
    citeStatus.last = { at: Date.now(), sentences: check.sentences, cited: check.cited, unsupported: unsupported.length };
    if (__DEV__ && unsupported.length) console.log(`[cite] ${unsupported.length} of ${check.cited} cited sentences have numbers not in their source`);
    // Loop 7 (health-graph/self-learn.ts): counted per kind of question for this person; a kind that keeps citing
    // numbers wrong gets a stricter copy-the-numbers rule next time. Counts only, on this phone.
    if (benchSwitches.selfLearn) {
      const who = walked.asked.kind === 'profile' ? walked.asked.id : activeId();
      const missed = unsupported.length;
      liveGraph(who)
        .then((g) => (g ? noteCiteCheck(g.sql, who, text, missed) : undefined))
        .catch(() => {});
    }
  }
  // My Care lights up what this answer read and cited.
  if (walked?.cites.length) setLastWalk({ person: activeId(), question: text, read: walked.cites.map((c) => c.ref), used: cites.map((c) => c.ref), at: Date.now() });
  const s = sent as { base: number; system: number; where: ContextUse['where'] } | null;
  const context = s
    ? contextUse(
        { instructions: s.base, profile: s.system - s.base, records: graph.length, conversation: convo.length, question: prompt.length - graph.length - convo.length, answer: out.length },
        s.where,
      )
    : undefined;
  return { text: r.text, actions, memory: flag.level ? null : r.memory, flag, checked, cites, context, clash: walked?.clash, unsupported };
}

export { describeSuggestion };

/**
 * Warm-up: when a chat opens, Gemma on the phone reads its instructions in the background, so the
 * first question doesn't wait for that. Only when the AI is idle and Gemma answers (not a key). Same
 * instructions and chat id as askAI, so the question continues this conversation. Never throws.
 */
const WARM_UP = false;
export async function warmAI(input: { chatId: string; hub?: Hub; lang?: Lang; useProfile?: boolean }): Promise<void> {
  // Off: on build 46 the warm-up's practice turn made Gemma repeat a canned answer.
  if (!WARM_UP) return;
  const s = aiState();
  if (cloudProvider(s) || s.status !== 'ready') return;
  const lang = input.lang ?? (await appLang());
  const useProfile = input.useProfile !== false;
  const hello = 'The person just opened the chat. Reply with only: OK';
  await runAI([{ type: 'text', text: hello }], undefined, undefined, hubSystem(chatSystem(lang), input.hub), {
    tools: true,
    profile: useProfile,
    warm: true,
    phoneSystem: hubSystem(chatSystemPhone(lang), input.hub),
    keep: { id: `${input.chatId}:${input.hub ?? ''}:${lang}:${useProfile ? 1 : 0}`, continued: [{ type: 'text', text: hello }] },
  }).catch(() => {});
}

/**
 * "Compact": turn the conversation so far into a short summary the AI reads instead of the messages
 * (ai-context.ts). Same engine as the chat, no profile, no tools. Without the AI, keeps the questions.
 */
export async function compactConversation(msgs: { role: 'me' | 'ai'; text: string }[], earlier = ''): Promise<string> {
  const said = msgs.map((m) => `${m.role === 'me' ? 'Person' : 'Assistant'}: ${m.text.slice(0, 1200)}`).join('\n');
  const fallback = [earlier, ...msgs.filter((m) => m.role === 'me').map((m) => `- They asked: ${m.text.slice(0, 160)}`)].filter(Boolean).join('\n').slice(-1500);
  if (!aiReady(aiState())) return fallback;
  try {
    const out = await runAI(
      [
        {
          type: 'text',
          text: `${earlier ? `Earlier summary:\n${earlier}\n\n` : ''}Conversation:\n${said}\n\nWrite a summary of this conversation for yourself, in at most 8 short lines: what the person asked, facts they told you (keep numbers, names, medicines and dates), what you suggested, and anything still open. Plain words. No greeting.`,
        },
      ],
      undefined,
      undefined,
      'You write short, exact notes. Never add facts that are not in the conversation.',
      { profile: false, tools: false },
    );
    return cleanSummary(out) || fallback;
  } catch {
    return fallback;
  }
}
const cleanSummary = (s: string) => s.replace(/<[^>]+>/g, '').trim().slice(0, 1500);

/** The router never breaks an answer: any problem loading it and the current path decides alone. */
function safeRoute(text: string): Route | null {
  try {
    return routeQuestion(text);
  } catch {
    return null;
  }
}
