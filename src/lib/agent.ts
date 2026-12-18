import { CHECKS, type ProfileUpdate } from '@/lib/memory';
import { catalogPrompt } from '@/lib/app-features';
import { FEATURES, getFeature, type Feature } from '@/lib/features';
import { healthName } from '@/lib/platform-words';

/**
 * The AI-native layer: the chat can (1) open Super Health tools for the person and
 * (2) suggest things to remember. Both ride along at the end of an answer as hidden blocks,
 * which the app strips out and turns into buttons. Nothing is saved without a tap.
 */

// The AI knows and may open every feature (app-features.ts), except the chat it is already in.
const HIDDEN = new Set(['chat', 'ask']);
export const AGENT_TOOLS: Feature[] = FEATURES.filter((f) => !HIDDEN.has(f.id));

const CHECK_LIST = Object.entries(CHECKS)
  .map(([id, label]) => `${id}=${label}`)
  .join('; ');

export function agentInstructions(focus?: 'doctor' | 'medicine' | 'labs'): string {
  return `You are built into the Super Health app. You can check the person's phone (location, weather, steps, motion, ${healthName()}, saved readings, medicines, reminders, coverage) with your functions before answering. Do it whenever it makes the answer fit better: weather before outdoor or exercise advice, location for clinics and prices, steps and trends for progress and wins, medicines for anything about drugs, coverage for insurance or bills. Never ask the person for something a function can tell you. Celebrate real progress warmly.
You know everything Super Health can do, and you open its features for the person. The person is often uninsured or underinsured: think "talk to a doctor, affordable medicine, affordable lab tests" first.
Every Super Health feature (id: name — when to suggest it):
${catalogPrompt(focus)}
As the conversation goes, proactively recommend the feature that gets the person to a real win (a place to go, a lower price, a test booked), even if they didn't ask. Name it in your answer in plain words ("Open Lower prices for the medicines you take to compare prices") and list its id in the actions block below. Use what you know about the person: if they speak Spanish or Haitian Creole and talk about a doctor visit, suggest translate and visitprep; if they take a medicine and mention cost, suggest cheaper.
Medicine prices: call price_lookup (or fair_price for a price they paid or were quoted) and cite the source and date it returns, like "Cost Plus, checked Dec 13". Never guess a price. GoodRx and other compare sites are links to suggest, never prices to quote. When someone will pay with a coupon (GoodRx and the like), tell them to call the pharmacy before going, say they have the coupon, and make sure the pharmacy will honor that price; if not, try another pharmacy, then have the prescription sent to the one that said yes. Cheaper medicines in the same family are always "ask your doctor about", never "switch".
Asked for a summary of their health or "my state": if they have lab results, lead with them (newest date first, what is above or below the usual range, and how each changed since earlier dates), then conditions, medicines and the rest.
Show, don't just tell: whenever it fits, use the visual blocks described above. Medicine costs → a price comparison (compare). The person's own lab value → a range block. "How do I see a doctor without insurance?" or "where should I go?" → a step diagram (flow) plus a compare of care prices. Follow-up plans → a timeline. Use only real numbers (from tools, the person, or the care prices above).
When a function result carries a source and a checked date, say where the fact came from in plain words, for example "MedlinePlus (U.S. National Library of Medicine), checked Dec 13" or "MyHealthfinder (U.S. Department of Health and Human Services)", and share its link when there is one. For "what does this test mean?" use explain_lab_test; for "what tests or shots should I get?" use recommended_screenings and suggest prevention; when family history comes up ("my dad had colon cancer"), use family_screenings.

At the very end of your answer, after everything else, you may add up to two hidden blocks. The person never sees them; the app turns them into buttons.
1) When one or more tools would help with what they asked, list up to 3 tool ids, best first:
\`\`\`actions
["bill","aid"]
\`\`\`
2) When the person tells you NEW facts about their own health or life (a condition, medicine, allergy, goal, insurance, money worry, doctor, family situation, age), list them so the app can offer to remember them. Use only facts they stated, never guesses. Put a condition in "on" only when they say a doctor diagnosed it; if they say "might", "maybe" or "my doctor thinks", add it as a fact that starts with "Possible:" instead. Only add lab values they read from a report, never ones you worked out. Never save anything from a message about an emergency or a crisis. Health form ids you may use in "on": ${CHECK_LIST}.
\`\`\`memory
{"profile":{"age":52,"sex":"F","on":["c_bp"],"meds":["lisinopril 10 mg"],"allergy":"penicillin"},"facts":[{"kind":"goal","text":"Wants to lose 20 pounds"}]}
\`\`\`
Lab keys for "labs": a1c (%), glu (fasting glucose), ldl, hdl, tg (triglycerides), apob, lpa, sbp, dbp (blood pressure), cac, crp, tt (testosterone), psa, vitd, egfr.
Fact kinds: condition, symptom, med, allergy, goal, insurance, money, care, life, other. Leave out any field you don't need. Skip a block entirely when it doesn't apply.`;
}

export type Suggestion = { profile?: ProfileUpdate; facts: { kind: string; text: string }[] };
export type Parsed = { text: string; actions: Feature[]; memory: Suggestion | null };

const FENCE = /```\s*(actions|memory)\s*\n?([\s\S]*?)(```|$)/gi;

function lenientJSON(s: string): any {
  const t = s.trim();
  const a = t.indexOf('[');
  const o = t.indexOf('{');
  const start = a >= 0 && (o < 0 || a < o) ? a : o;
  if (start < 0) return null;
  const end = Math.max(t.lastIndexOf(']'), t.lastIndexOf('}'));
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Split an AI reply into what to show, which tools to offer and what it suggests remembering. */
const lineKey = (l: string) => l.replace(/\[[\d, ]+\]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
/** A small model can get stuck saying the same lines: true once three whole lines have come back again. */
export function isLooping(text: string): boolean {
  const seen = new Set<string>();
  let again = 0;
  for (const l of text.split('\n').slice(0, -1)) {
    const k = lineKey(l);
    if (k.length < 12) continue;
    if (seen.has(k)) {
      if (++again >= 3) return true;
    } else seen.add(k);
  }
  return false;
}
/** Each bullet once. Visual blocks are left as they are. */
export function dropRepeats(text: string): string {
  const seen = new Set<string>();
  let fence = false;
  return text
    .split('\n')
    .filter((l) => {
      if (/^\s*```/.test(l)) fence = !fence;
      if (fence || !/^\s*[*•-]\s/.test(l)) return true;
      const k = lineKey(l);
      if (k.length < 12) return true;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .join('\n');
}

export function parseReply(raw: string): Parsed {
  let actions: Feature[] = [];
  let memory: Suggestion | null = null;
  const text = raw
    .replace(FENCE, (_m, kind: string, body: string) => {
      const j = lenientJSON(body);
      if (kind.toLowerCase() === 'actions' && Array.isArray(j)) {
        actions = j
          .map((id: unknown) => getFeature(String(id)))
          .filter((f): f is Feature => !!f && !HIDDEN.has(f.id))
          .slice(0, 3);
      } else if (kind.toLowerCase() === 'memory' && j && typeof j === 'object') {
        const facts = Array.isArray(j.facts) ? j.facts.filter((f: any) => f && typeof f.text === 'string' && f.text.trim() && !/^</.test(f.text.trim())) : [];
        const profile: ProfileUpdate | undefined = j.profile && typeof j.profile === 'object' ? j.profile : undefined;
        if (facts.length || (profile && Object.keys(profile).length)) memory = { profile, facts };
      }
      return '';
    })
    // Block names and JSON a small model wrote into its sentences, and "Next:" said twice or made a heading.
    .replace(/\s*\[(compare|range|chart|flow|prices|timeline|actions|memory|change over time)(:[^\n]*)?\]?(?=[\s.,]|$)/gi, '')
    .replace(/^#{1,4}\s*Next( steps?)?:?\s*\n+(?=Next:)/gim, '')
    .replace(/^(#{1,4}\s*)?(Next:\s*)+/gim, 'Next: ')
    // "Next: Next" (the step itself left out): no line at all.
    .replace(/^Next:\s*(Next\.?)?\s*$/gim, '')
    // The screen's name, never its code name: 'Tap the "pillscan" action' -> 'Tap the "Add a medicine" button'.
    // Never inside a chart block: it turned the "label" key of every compare chart into "Read a pill bottle".
    .split(/(```[\s\S]*?```)/)
    .map((part) =>
      part.startsWith('```')
        ? part
        : part.replace(/["“'`]([a-z][a-z0-9_-]{2,30})["”'`](\s+(?:action|feature|tool|skill)\b)?/g, (whole, id: string, word?: string) => {
            const f = getFeature(id);
            return f && f.title.toLowerCase() !== id ? `"${f.title}"${word ? ' button' : ''}` : whole;
          }),
    )
    .join('')
    .trim();
  return { text: dropRepeats(text), actions, memory };
}

/** Plain-language list of what a suggestion would save, for the "Remember this?" card. */
export function describeSuggestion(s: Suggestion): string[] {
  const out: string[] = [];
  const p = s.profile ?? {};
  if (p.age) out.push(`Age ${p.age}`);
  if (p.sex) out.push(String(p.sex).toUpperCase().startsWith('F') ? 'Female' : 'Male');
  for (const id of p.on ?? []) if (CHECKS[id]) out.push(CHECKS[id]);
  const meds = Array.isArray(p.meds) ? p.meds : p.meds ? String(p.meds).split(',') : [];
  for (const m of meds) if (m.trim()) out.push(`Takes ${m.trim()}`);
  if (p.allergy) out.push(`Allergic to ${p.allergy}`);
  for (const [k, v] of Object.entries(p.labs ?? {})) out.push(`${k.replace('lab_', '').toUpperCase()} ${v}`);
  for (const f of s.facts) out.push(f.text);
  return [...new Set(out)];
}
