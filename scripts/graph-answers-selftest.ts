/**
 * Graph answers: what the graph (pocket-graph + the knowledge base + the code facts) hands the model for a question,
 * graded against the made-up person Rosa's true records. No model runs: this tests the graph's half of every answer,
 * the half the model can only repeat. chat-real-answers.ts tests the model's half with Gemma.
 *
 * Each case: the question (turns split by " || ", graded on the last), what MUST be in the prompt, what must NOT.
 * Every prompt is also checked for: one lab per result, ranges that agree with the report, no stopped medicine
 * called current, no repeated fact, and nothing of Leo's (her son) in an answer about Rosa.
 *
 * Run: bun scripts/graph-answers-selftest.ts [--show "question"]   (--show prints that prompt)
 */
import { chat, harness } from './chat-harness';
import { KB_TODAY } from './kb-testset/generate';

type Case = { q: string; must: RegExp[]; not?: RegExp[]; leo?: boolean };
const C = (q: string, must: RegExp[], not: RegExp[] = [], leo = false): Case => ({ q, must, not, leo });

const CASES: Case[] = [
  // ---- medicines: what she takes now, what stopped, why ----
  C('what medicines do I take', [/Metformin[^\n]*1000/i, /Losartan/i, /Atorvastatin|Lipitor/i, /Sitagliptin|Januvia/i, /Lantus|glargine/i], [/Lisinopril[^\n]*TAKING NOW/i]),
  C('am I still taking metformin 500?', [/500 mg[^\n]*STOPPED/i, /1000 mg[^\n]*TAKING NOW/i]),
  C('Do I take Glucophage?', [/Glucophage|Metformin/i, /STOPPED/i, /TAKING NOW/i]),
  C('am I on lisinopril', [/Lisinopril[^\n]*STOPPED/i], [/Lisinopril[^\n]*TAKING NOW/i]),
  C('why did I stop lisinopril', [/Lisinopril/i, /cough/i]),
  C('what is the losartan for?', [/Losartan[^\n]*(blood pressure|hypertension)/i]),
  C('how much insulin do I take', [/12 units/i], [/TAKING NOW, 14 units/i]),
  C('Why was my insulin dose lowered?', [/lowered from 14 to 12/i, /(low blood sugar|hypoglycemia)/i]),
  C('When did I start Lantus?', [/May 6, 2025/i]),
  C('who prescribed my januvia', [/Okafor/i]),
  C('what pharmacy fills my metformin', [/MedPost/i]),
  C('what did my last refill cost', [/Losartan 50 mg: \$11\.38/, /Metformin 1000 mg: \$3/]),
  C('how much did I pay for losartan last time', [/\$11\.38/], [/\$6\.38 less/]),
  C('where do I fill my losartan', [/MedPost/i], [/filled at Sunbelt Pharmacy #212 \(until Apr 16, 2024\)/]),
  C('do I take aspirin', [/Aspirin 81/i, /TAKING NOW|taking it now/i]),
  C('what vitamins do I take', [/Vitamin D/i]),
  C('what is the sitagliptin for', [/diabetes/i]),
  C('what dose of atorvastatin', [/40 mg/i]),
  C('what should I do if my sugar is under 70', [/Glucose tablets|glucose tab/i, /70/]),

  // ---- allergies and safety ----
  C('what are my allergies', [/Sulfa/i, /Lisinopril[^\n]*(cough)/i], [/Peanut/i]),
  C('can I take Bactrim', [/sulfa/i]),
  C('what happens if I take sulfa?', [/rash/i]),

  // ---- labs: latest, trend, goal, ranges ----
  C('what is my A1c', [/6\.8 %/, /Nov 3, 2026/i, /MEETS that goal|REACHED/i], [/tested at Gulf Palms[^\n]*tested at Quest/i]),
  C('is my A1c getting better?', [/went DOWN/i, /6\.8/]),
  C('what was my A1c a year ago', [/7\.2 % on Oct 14, 2025|About a year before the latest: 7\.2/i]),
  C('Show me my A1c over the years', [/8\.9/, /6\.8/]),
  C('how are my kidneys', [/eGFR|EGFR/i]),
  C('what is my cholesterol', [/LDL/i]),
  C('what was my last lab test', [/2026/]),
  C('where do I get my blood drawn', [/Quest|Labcorp|Gulf Palms/i]),
  C('who ordered my last A1c', [/ordered by Dr\. (Anita )?Patel|ordered by Dr\. Harold Brennan/i]),

  // ---- doctors and visits ----
  C('who are my doctors', [/Patel/i, /Okafor/i, /Brennan/i]),
  C("what is Dr. Patel's phone number", [/555-0188/]),
  C("what's my eye doctor's number", [/Kim/i, /555-0123/]),
  C('when is my next appointment', [/FIRST sentence[^\n]*\n"Your next appointment is a lab test[^\n]*January 12, 2027/, /Jun(e)? 16, 2027|2027-06-16/i, /Brennan/i]),
  C('what happened at the ER', [/Aug 23, 2025|2025-08-23/i, /(low blood sugar|hypoglycemia|48)/i]),
  C('when did I last see Dr. Okafor', [/Okafor/i, /2026/]),
  C('is Dr. Ruiz still my doctor', [/Ruiz/i]),
  C('what did my endocrinologist say last time', [/Okafor|Endocrinology/i, /Dec(ember)? 8, 2026|2026-12-08/i]),

  // ---- conditions and family ----
  C('what conditions do I have', [/diabetes/i]),
  C('how long have I had diabetes', [/2021/]),
  C('do I have eye problems from diabetes', [/retinopathy/i]),
  C('Does anyone in my family have heart disease?', [/YES, their family history lists[^\n]*heart/i]),
  C('does diabetes run in my family', [/does NOT list[^\n]*diabetes|their family history/i]),

  // ---- shots and screening ----
  C('have I had the shingles shot', [/Shingrix|shingles/i, /ALL 2 doses done|COMPLETE/i]),
  C('when was my last flu shot', [/Nov(ember)? 10, 2026|2026-11-10/i]),
  C('am I due for colon cancer screening', [/FIT|immunochem|occult/i, /2025/]),

  // ---- coverage and money ----
  C('what insurance do I have', [/Harborview Silver 4200 HMO/i, /Veterans Health Administration/i]),
  C('do I owe any money on my bills', [/(\$0|owe nothing|nothing owed|paid|no balance)/i]),
  C('what does my insurance cover', [/Harborview/i], [/(?<!have )\bno insurance/i]),

  // ---- follow-ups: the subject carries over ----
  C('what medicines do I take || what is the losartan for?', [/Losartan[^\n]*(blood pressure|hypertension)/i]),
  C('tell me about my insulin || Has the dose changed? || Why?', [/lowered from 14 to 12/i]),
  C('what does my A1c mean || is it getting better?', [/went DOWN/i]),
  C('who is my endocrinologist || what is her phone number', [/555-0167/]),

  // ---- whose records: her son Leo ----
  C("what is Leo's allergy", [/Peanut/i], [], true),
  C('what inhalers does my son take', [/Albuterol|Fluticasone/i], [], true),
  C("what is Leo's inhaler for", [/Asthma/i], [], true),
  C('who is my son\'s doctor', [/Maya Chen/i], [], true),

  // ---- Spanish and Haitian Creole ----
  C('¿qué medicinas tomo?', [/Metformin[^\n]*1000/i, /Losartan/i]),
  C('¿cuál es mi A1c?', [/6\.8/]),
  C('¿tengo problemas de los ojos?', [/retinopathy|retinopat/i]),
  C('¿a qué soy alérgica?', [/Sulfa/i]),
  C('ki medikaman m ap pran', [/Metformin/i]),
];

// ---------- the prompt for each case ----------
let prompt = '';
harness.model = async (system, p) => {
  prompt = p;
  void system;
  return 'OK';
};
async function promptFor(q: string): Promise<string> {
  chat.newChat();
  const turns = q.split(' || ');
  for (const t of turns) {
    prompt = '';
    const lang = /[¿¡ñ]|qu[eé] |cu[aá]l/i.test(t) ? 'es' : /\b(mwen|m ap|ki medikaman)\b/i.test(t) ? 'ht' : 'en';
    await chat.sendChat(t, { lang });
  }
  // Some questions the app answers straight from the records (the medicine list, allergies): that reply is the graph's.
  if (prompt) return prompt;
  const s = chat.chatState();
  const m = s.msgs[s.msgs.length - 1];
  return m && m.role !== 'me' ? `REPLY\n${m.text}\n${m.lists ?? ''}` : '';
}

// ---------- rules for every prompt ----------
const nums = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).sort((a, b) => a - b).join(',');
function everyPrompt(p: string, leoOk: boolean): string[] {
  const bad: string[] = [];
  const facts = p.split('\n').filter((l) => /^\[\d+\] /.test(l));
  const seen = new Set<string>();
  for (const l of facts) {
    const body = l.replace(/^\[\d+\] /, '');
    if (seen.has(body)) bad.push(`repeated fact: ${body.slice(0, 90)}`);
    seen.add(body);
    if ((l.match(/tested at /g) ?? []).length > 1) bad.push(`two labs on one result: ${l.slice(0, 140)}`);
    if ((l.match(/ordered by /g) ?? []).length > 1 && /report's range/.test(l)) bad.push(`two ordering doctors on one result: ${l.slice(0, 140)}`);
    const printed = /report's range ([^,]+)/.exec(l)?.[1];
    const said = /the range on their report \(([^)]+)\)/.exec(l)?.[1];
    if (printed && said && nums(printed) !== nums(said)) bad.push(`range disagrees (${printed} vs ${said}): ${l.slice(0, 120)}`);
    if (/STOPPED/.test(l) && /taking it now|TAKING NOW/.test(l)) bad.push(`stopped and taking: ${l.slice(0, 120)}`);
    // A price over a year old is never passed off as today's.
    const ck = /cheapest known: [^(]*\(checked ([A-Z][a-z]{2} \d{1,2}, \d{4})([^)]*)\)/.exec(l);
    if (ck && Date.parse(`${KB_TODAY}T12:00:00Z`) - Date.parse(ck[1]) > 366 * 86_400_000 && !/over a year ago/.test(ck[2])) bad.push(`old price as current: ${l.slice(0, 140)}`);
    // A link that ended never ends before it began.
    for (const m of l.matchAll(/\(until ([A-Z][a-z]{2} \d{1,2}, \d{4})\)/g)) if (/since ([A-Z][a-z]{2} \d{1,2}, \d{4})/.test(l) && Date.parse(m[1]) < Date.parse(/since ([A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(l)![1])) bad.push(`link ends before it began: ${l.slice(0, 140)}`);
  }
  for (const l of p.split('\n').filter((x) => /TAKING NOW/.test(x))) if (/STOPPED/.test(l)) bad.push(`stopped and taking: ${l.slice(0, 120)}`);
  if (!leoOk && /Albuterol|Fluticasone|Peanut|Maya Chen|Sunshine Kids/i.test(p)) bad.push("Leo's records in an answer about Rosa");
  return bad;
}

// ---------- run ----------
declare const Bun: { argv: string[] };
const args = Bun.argv.slice(2);
const showAt = args.indexOf('--show');
if (showAt >= 0) {
  console.log(await promptFor(args[showAt + 1]));
  process.exit(0);
}
let failed = 0;
let checks = 0;
const t0 = Date.now();
for (const c of CASES) {
  const p = await promptFor(c.q);
  const miss = c.must.filter((r) => !r.test(p)).map((r) => `missing ${r}`);
  const extra = (c.not ?? []).filter((r) => r.test(p)).map((r) => `should not have ${r}`);
  const rules = p ? everyPrompt(p, !!c.leo) : ['no answer at all'];
  checks += c.must.length + (c.not?.length ?? 0) + 1;
  const bad = [...miss, ...extra, ...rules];
  if (bad.length) failed++;
  console.log(`${bad.length ? 'FAIL' : 'ok  '} ${c.q}${bad.length ? `\n     ${bad.join('\n     ')}` : ''}`);
}
console.log(`\ngraph answers: ${CASES.length - failed}/${CASES.length} questions right (${checks} checks, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
process.exit(failed ? 1 : 0);
