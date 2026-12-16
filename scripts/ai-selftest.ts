/**
 * Fixture tests for the AI post-check, the chat summarizer parser and the cloud payload builder.
 * Pure functions only, so no phone is needed. Run: bun scripts/ai-selftest.ts
 * (B-069: a first slice of the AI test suite.)
 */
import { defaultDeviceModel, fitForPhone, isTooLong, phoneBudget } from '@/lib/ai-fit';
import { enrichAnswer, looksLikeEmergency, polishAnswer, safetyPostCheck } from '@/lib/ai-format';
import { buildAnthropicBody, buildOllamaBody, engineKind, ollamaEngineId, ollamaModelName, ollamaProblem } from '@/lib/ai-engine';
import { curateModels, type RawModel } from '@/lib/model-pick';
import { factsFromMemoryBlock, parseSummary, summaryPrompt } from '@/lib/ai-summary';
import { CARE_COSTS } from '@/lib/care-costs';
import { APP_FEATURES, catalogPrompt, suggestFeatures } from '@/lib/app-features';
import { composeSystem, formatProfile, PROFILE_HEADER, PROFILE_WITHHELD, withoutSensitive } from '@/lib/ai-profile';
import { isSensitiveName } from '@/lib/sensitive';
import { FEATURES } from '@/lib/features';
import { routeWords } from '@/lib/route-words';
// Bun runs this; node modules are required so the app's tsconfig (no Node types) still checks it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readdirSync, readFileSync, statSync } = require('node:fs') as {
  readdirSync: (d: string) => string[];
  readFileSync: (f: string, enc: 'utf8') => string;
  statSync: (f: string) => { isDirectory: () => boolean };
};
const join = (...p: string[]) => p.join('/');

let failed = 0;
let passed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`✗ ${name}`, detail === undefined ? '' : `\n  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  }
}
const block = (text: string, lang: string) => {
  const m = text.match(new RegExp('```' + lang + '\\n([\\s\\S]*?)\\n```'));
  return m ? m[1] : null;
};
const jsonBlock = (text: string, lang: string) => {
  const b = block(text, lang);
  return b ? JSON.parse(b) : null;
};

// ---------------------------------------------------------------- enrichAnswer: prices
{
  const a = `**Generic atorvastatin can cost very little.**
### Where to buy 30 tablets
- Walmart: $4
- **Cost Plus Drugs:** about $5 to $8
- CVS cash price — $40-$60
Next: Ask the pharmacy for the generic.`;
  const out = enrichAnswer(a);
  const j = jsonBlock(out, 'compare');
  check('price list → compare block', j && j.items.length === 3, out);
  check('compare sorted cheapest first', j?.items[0].label === 'Walmart' && j.items[0].low === 4, j);
  check('model prices tagged estimate', j?.items.every((i: { estimate?: boolean }) => i.estimate === true), j);
  check('range parsed (5 to 8)', j?.items[1].low === 5 && j.items[1].high === 8, j);
  check('dash range parsed ($40-$60)', j?.items[2].low === 40 && j.items[2].high === 60, j);
  check('title from heading', j?.title === 'Where to buy 30 tablets', j);
  check('list text replaced, rest kept', !out.includes('- Walmart: $4') && out.includes('Next: Ask the pharmacy'), out);
}
// care places use the app's own price table, never the model's numbers
{
  const a = `Here is what a visit might cost:
- Video visit: $40 to $80
- Urgent care: $150
- ER: $2,000`;
  const j = jsonBlock(enrichAnswer(a, { careLabel: (id) => `L-${id}`, careTitle: 'Care costs' }), 'compare');
  check('care list → app-filled compare', j?.items.length === 3, j);
  check('care prices from care-costs.ts', j?.items[0].low === CARE_COSTS.tele.low && j.items[0].high === CARE_COSTS.tele.high, j);
  check('care labels translated by caller', j?.items[0].label === 'L-tele' && j.title === 'Care costs', j);
  check('care items not tagged estimate', j?.items.every((i: { estimate?: boolean }) => !i.estimate), j);
}
// single price: nothing to compare
{
  const a = 'A generic usually costs about $4 a month.\n- Ask for it at Walmart: $4';
  check('one price line → unchanged', enrichAnswer(a) === a);
}
// ---------------------------------------------------------------- enrichAnswer: numbers
{
  const a = `### A gentle week
- Walking: 30 minutes
- Stretching: 10 minutes
- Strength: 20 minutes`;
  const j = jsonBlock(enrichAnswer(a), 'chart');
  check('safe-unit list → chart', j?.bars.length === 3 && j.unit === 'minutes', j);
}
{
  const labs = `Your numbers:
- A1c: 6.8 %
- LDL: 130 mg/dL
- Glucose: 110 mg/dL`;
  check('lab numbers never become a bar chart', !enrichAnswer(labs).includes('```chart'), enrichAnswer(labs));
  const doses = `- Metformin: 500 mg
- Lisinopril: 10 mg
- Atorvastatin: 20 mg`;
  check('doses never become a chart', !enrichAnswer(doses).includes('```chart'));
}
// ---------------------------------------------------------------- enrichAnswer: steps
{
  const a = `**Here's how to get your A1C test.**
1. Ask your clinic for a lab order
2. Pick a lab near you
3. Get the blood draw
Next: Call your clinic today.`;
  const out = enrichAnswer(a);
  const f = block(out, 'flow');
  check('numbered steps → flow', f?.split('\n').length === 3 && f.startsWith('Ask your clinic'), out);
  const two = '1. Call\n2. Ask';
  check('two steps → unchanged', enrichAnswer(two) === two);
}
// ---------------------------------------------------------------- limits and emergencies
{
  const twoViz = '```flow\nA\nB\n```\n\n```timeline\n{"steps":[{"when":"Today","what":"x"}]}\n```\n- Walmart: $4\n- CVS: $40';
  check('already 2 visuals → unchanged', enrichAnswer(twoViz) === twoViz);
  const oneViz = '```flow\nA\nB\n```\n\n1. One\n2. Two\n3. Three';
  check('flow not added when a visual exists', (enrichAnswer(oneViz).match(/```flow/g) ?? []).length === 1);
  const em = 'Call 911 now.\n```compare\n{"items":[{"label":"ER","low":1000}]}\n```\n- Walmart: $4\n- CVS: $40';
  const out = polishAnswer(em);
  check('emergency answer: visuals stripped, none added', !out.includes('```'), out);
  check('looksLikeEmergency (es)', looksLikeEmergency('**Llame al 911 ahora.**'));
  check('not an emergency when 911 is a side note', !looksLikeEmergency('A video visit is about $30.\nIf it gets worse, call 911.'));
  const fenced = '```\n- Walmart: $4\n- CVS: $40\n```';
  check('lists inside code fences are left alone', enrichAnswer(fenced) === fenced);
}
// ---------------------------------------------------------------- safety post-check (B-082)
{
  const r1 = safetyPostCheck('If you feel dizzy, stop taking your lisinopril for a few days.');
  check('med change → reminder added', r1.flags.includes('meds') && r1.text.includes('prescriber or pharmacist'), r1);
  const r2 = safetyPostCheck('Before you stop taking it, ask your pharmacist.');
  check('med change already sends to pharmacist → no extra line', r2.flags.length === 0, r2);
  const r3 = safetyPostCheck('Based on your number, you have diabetes.');
  check('diagnosis wording → doctor line added', r3.flags.includes('diagnosis'), r3);
  const r4 = safetyPostCheck('Usted tiene diabetes según esto.', { meds: 'M', diagnosis: 'D-es' });
  check('diagnosis wording (es) → translated line', r4.text.endsWith('> D-es'), r4);
  const r5 = safetyPostCheck('A video visit costs about $30 to $90.');
  check('ordinary answer → unchanged', r5.flags.length === 0 && r5.text === 'A video visit costs about $30 to $90.');
}
// ---------------------------------------------------------------- summarizer parser
{
  const raw = `Here you go:
\`\`\`json
{"summary":["Worried about her A1C.","Can't afford her inhaler.","Has no insurance."],
 "facts":[{"kind":"money","text":"Can't afford her inhaler","promise":"medicine"},
          {"kind":"condition","text":"My doctor thinks I might have prediabetes"},
          {"kind":"lab","text":"A1C 6.1","test":"a1c","value":"6,1","unit":"%"},
          {"kind":"lab","text":"Ferritin 20","test":"ferritin","value":20},
          {"kind":"med","text":"You should take 2 pills"},
          {"kind":"money","text":"can't afford her inhaler!"},
          {"kind":"spaceship","text":"nope"}]}
\`\`\``;
  const s = parseSummary(raw);
  check('summary parsed from fenced JSON', s && s.summary.split('\n').length === 3, s);
  check('money fact kept with promise', s?.facts.some((f) => f.kind === 'money' && f.promise === 'medicine'), s?.facts);
  check('unsure condition → worry "Possible:"', s?.facts.some((f) => f.kind === 'worry' && f.text.startsWith('Possible:')), s?.facts);
  check('no condition saved from "might"', !s?.facts.some((f) => f.kind === 'condition'), s?.facts);
  check('lab kept, comma decimal read', s?.facts.some((f) => f.kind === 'lab' && f.test === 'a1c' && f.value === 6.1), s?.facts);
  check('unknown lab test dropped', !s?.facts.some((f) => f.test === 'ferritin'));
  check('advice wording dropped', !s?.facts.some((f) => /should/i.test(f.text)));
  check('duplicate fact dropped', s?.facts.filter((f) => f.kind === 'money').length === 1, s?.facts);
  check('unknown kind dropped', !s?.facts.some((f) => f.text === 'nope'));
  check('emergency reply (empty) → null', parseSummary('{"summary":[],"facts":[]}') === null);
  check('garbage → null', parseSummary('Sorry, I cannot do that.') === null);
  check('max 5 facts', (parseSummary(JSON.stringify({ summary: ['x'], facts: Array.from({ length: 9 }, (_, i) => ({ kind: 'goal', text: `goal number ${i}` })) }))?.facts.length ?? 0) === 5);

  const p = summaryPrompt(
    [
      { role: 'me', text: 'I take metformin 500 mg and my A1C was 7.2' },
      { role: 'ai', text: 'Here is a chart\n```chart\n{"bars":[]}\n```\nNext: ask' },
    ],
    'es',
  );
  check('prompt has the transcript', p.includes('Person: I take metformin 500 mg'));
  check('prompt strips visual blocks from the transcript', !p.includes('"bars"'));
  check('prompt asks for the app language', p.includes('in Spanish'));

  const mem = factsFromMemoryBlock({
    profile: { meds: ['lisinopril 10 mg'], allergy: 'penicillin', labs: { a1c: 7.2, zzz: 1 } },
    facts: [{ kind: 'goal', text: 'Wants to lose 20 pounds' }, { kind: 'condition', text: 'Possible: asthma' }],
  });
  check('memory block → med, allergy, lab, goal', ['med', 'allergy', 'lab', 'goal'].every((k) => mem.some((f) => f.kind === k)), mem);
  check('memory block: "Possible:" condition → worry', mem.some((f) => f.kind === 'worry'), mem);
  check('memory block: unknown lab dropped', !mem.some((f) => f.test === 'zzz'));
}
// ---------------------------------------------------------------- engines and own-key payload (docs/ai-v2.md)
{
  // A fixture id, as an Anthropic key's model list would return it (the app itself names no model).
  const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';
  check('device is the default engine', engineKind('') === 'device' && engineKind('device') === 'device');
  check('gemma id → Google key', engineKind('gemma-4-31b-it') === 'google');
  check('gemini id → Google key', engineKind('gemini-3-flash') === 'google');
  check('claude id → Anthropic key', engineKind(DEFAULT_ANTHROPIC_MODEL) === 'anthropic');
  check('unknown or old engine id falls back to the phone', engineKind('superhealth') === 'device');

  const body = buildAnthropicBody(DEFAULT_ANTHROPIC_MODEL, 'SYS', [
    { type: 'text', text: 'hello' },
    { type: 'image', base64: 'AAAA' },
    { type: 'image', base64: 'BBBB' },
  ]) as any;
  check(
    'payload has only model, limits, system, messages and settings',
    Object.keys(body).sort().join(',') === 'fallbacks,max_tokens,messages,model,output_config,system',
    Object.keys(body),
  );
  check('model sent as given', body.model === 'claude-sonnet-5-5');
  check('one user message', body.messages.length === 1 && body.messages[0].role === 'user');
  const content = body.messages[0].content as any[];
  check('at most one image, before the text', content.filter((b) => b.type === 'image').length === 1 && content[0].type === 'image');
  check('image is base64 jpeg', content[0].source.type === 'base64' && content[0].source.media_type === 'image/jpeg');
  check('text sent as given', content[content.length - 1].text === 'hello');
  check('low effort for everyday answers', body.output_config?.effort === 'low');
  const old = buildAnthropicBody('claude-haiku-4-5', 'S', [{ type: 'text', text: 'x' }]) as any;
  check('no effort or fallbacks on older models', !old.output_config && !old.fallbacks);
}

// ---------------------------------------------------------------- the AI knows the whole app
{
  const ids = FEATURES.filter((f) => f.tier !== 'dev' && f.id !== 'chat' && f.id !== 'ask').map((f) => f.id);
  const cat = catalogPrompt();
  check('catalog lists every feature', ids.every((id) => cat.includes(`- ${id}: `)), ids.filter((id) => !cat.includes(`- ${id}: `)));
  check('every feature has a promise and a when line', APP_FEATURES.every((f) => f.promise && f.when.length > 5));
  const agent = readFileSync('src/lib/agent.ts', 'utf8');
  check('agent instructions carry the full catalog', /catalogPrompt\(/.test(agent) && /proactively recommend/.test(agent) && /Show, don't just tell/.test(agent));
  const sug = (t: string, p = {}) => suggestFeatures(t, p);
  check('no insurance + doctor → triage', sug('I don’t have insurance and need a doctor').includes('triage'), sug('I don’t have insurance and need a doctor'));
  check('no insurance → coverage too', sug('I don’t have insurance and need a doctor').includes('coverage'));
  check('Ozempic too expensive → cheaper', sug('my Ozempic is too expensive')[0] === 'cheaper', sug('my Ozempic is too expensive'));
  check('saved med + cost → cheaper', sug('rosuvastatin costs too much for me', { meds: ['rosuvastatin 10 mg'] }).includes('cheaper'));
  check('cholesterol test without doctor → labtests', sug('Can I get a cholesterol test without a doctor?').includes('labtests'));
  check('explain lab results → labphoto', sug('Explain my lab results').includes('labphoto'));
  check('Spanish speaker + doctor visit → translate', sug('Tengo una cita con el médico mañana', { lang: 'es' }).includes('translate'), sug('Tengo una cita con el médico mañana', { lang: 'es' }));
  check('telehealth visit → visitprep', sug('Help me get ready for a telehealth visit').includes('visitprep'));
  check('hospital bill → bill', sug('I got a huge hospital bill').includes('bill'));
  check('at most 3 suggestions', sug('no insurance, sick, Ozempic too expensive, lab test, bill, denied').length <= 3);
  check('small talk → no chips', sug('thanks!').length === 0);
}
// ---------------------------------------------------------------- the profile goes into every engine and entry point
{
  const block = formatProfile({ name: 'Rosa', lang: 'es', insurance: ['none (uninsured)'], area: '33101, FL', meds: ['rosuvastatin 10 mg'], conditions: ['high cholesterol'], possible: ['prediabetes'] });
  check('profile block has header and items', block.startsWith(PROFILE_HEADER) && /Rosa/.test(block) && /Spanish/.test(block) && /rosuvastatin/.test(block) && /33101/.test(block));
  check('suggested items marked possible', /Possible[^\n]*prediabetes/.test(block));
  check('device/Google/Anthropic (allowed): profile in system', composeSystem('SYS', block).includes(PROFILE_HEADER));
  check('cloud without consent: only the withheld note', composeSystem('SYS', block, true).includes(PROFILE_WITHHELD) && !composeSystem('SYS', block, true).includes('rosuvastatin'));
  const ai = readFileSync('src/lib/ai.ts', 'utf8');
  const run = ai.slice(ai.indexOf('async function runAINow'), ai.indexOf('/** Ask Gemma on the phone'));
  check('runAINow adds the profile before choosing an engine', /const system = await withProfile\(baseSystem, opts\)/.test(run));
  check('Anthropic, Google and device branches use the profiled system', /askAnthropic\(\s*state\.engine,[\s\S]*system,/.test(run) && /askCloud\([\s\S]*system,/.test(run) && /return ask\(parts, onToken, system, opts\)/.test(run));
  check('withheld only for a cloud model without consent', /usingCloud\(state\) && !cloudAllows\('list'\)/.test(ai));
  const askSrc = readFileSync('src/lib/ai-ask.ts', 'utf8');
  check('askAI (hub agents, Ask tab) goes through runAI with the profile switch', /await runAI\(/.test(askSrc) && /profile: useProfile/.test(askSrc));
  // Every other entry point (Home, lab and pill readers…) calls runAI, so it gets the profile; none turns it off.
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) && files.push(join(d, f))));
  walk('src');
  const off = files.filter((f) => f !== 'src/lib/ai-ask.ts' && /runAI\([\s\S]*?profile:\s*false/.test(readFileSync(f, 'utf8')));
  check('no entry point turns the profile off', off.length === 0, off);
  check('chat screen uses askAI', /askAI\(/.test(readFileSync('src/app/(home)/tools/chat.tsx', 'utf8')));
}
// ---------------------------------------------------------------- Anthropic models under "Other options"
// ---------------------------------------------------------------- no hard-coded cloud model ids (they come from each key's model list)
{
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) && files.push(join(d, f))));
  walk('src');
  // On-phone Gemma download URLs (huggingface.co) are files, not cloud model ids, so they are allowed.
  const hits = files.flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .filter((l) => /['"`](gemini|gemma|claude)-[a-z0-9][a-z0-9.-]*['"`]/i.test(l) && !/huggingface\.co/.test(l))
      .map((l) => `${f}: ${l.trim()}`),
  );
  check('no literal gemini-/gemma-/claude- model ids in src', hits.length === 0, hits);
  const ai = readFileSync('src/lib/ai.ts', 'utf8');
  check('one-time cloud call is generalized (cloudOnce, both providers)', /cloudOnce\?: \{ provider: CloudProvider; model: string \}/.test(ai) && !/cloudModel/.test(ai));
  check('Anthropic chat gets the sensor tools', /askAnthropic\([\s\S]*runTool\(n, a, true\)/.test(ai));
  const an = readFileSync('src/lib/anthropic-ai.ts', 'utf8');
  check('Anthropic tool loop: tool_use → tool_result, at most 4 rounds', /tool_result/.test(an) && /MAX_TOOL_ROUNDS = 4/.test(an) && /anthropicTools\(\)/.test(an));
  const lab = readFileSync('src/lib/lab-analysis.ts', 'utf8');
  check('deeper analysis: best model from the key’s list, sensitive tests left out (unless the person allowed them: sensitive-cloud.ts)', /bestModel\(opts\.deep\)/.test(lab) && /reportLines\(personId, reportId, hideSensitiveFor\(!!opts\.deep/.test(lab));
}

// ---------------------------------------------------------------- B-057: keyword routing when the AI is off
{
  const kinds = (s: string, meds?: string[]) => routeWords(s, { meds }).map((r) => r.kind).join(',');
  const first = (s: string, meds?: string[]) => routeWords(s, { meds })[0];
  check('sore throat → triage', first('I have a sore throat')?.kind === 'triage' && first('I have a sore throat')?.href === '/tools/triage', routeWords('I have a sore throat'));
  check('fever → triage', first('my kid has a fever')?.kind === 'triage');
  check('Spanish symptom → triage', first('Me duele la garganta')?.kind === 'triage', routeWords('Me duele la garganta'));
  check('Creole symptom → triage', first('Mwen gen lafyèv')?.kind === 'triage', routeWords('Mwen gen lafyèv'));
  const met = first('how much is metformin');
  check('drug name → Cheaper with the name', met?.kind === 'cheaper' && met.href === '/tools/cheaper?q=metformin', met);
  check('brand name → Cheaper', first('Is Lipitor expensive?')?.q === 'lipitor', routeWords('Is Lipitor expensive?'));
  check('drug-like ending not in list → Cheaper', first('price of telmisartan')?.q === 'telmisartan', routeWords('price of telmisartan'));
  check('person’s own med → Cheaper', first('my zoryve cream', ['Zoryve 0.3% cream'])?.q === 'zoryve', routeWords('my zoryve cream', { meds: ['Zoryve 0.3% cream'] }));
  check('"medicine" alone → Cheaper, nothing filled in', first('cheap medicine')?.href === '/tools/cheaper', routeWords('cheap medicine'));
  const a1c = first('what is a good A1c');
  check('A1c → Labs on the A1C test', a1c?.kind === 'labs' && a1c.href === '/tools/lab-tests?test=a1c', a1c);
  check('cholesterol → lipid', first('cholesterol test price')?.test === 'lipid', routeWords('cholesterol test price'));
  check('blood test → Labs hub', first('where can I get a blood test')?.href === '/need/labs', routeWords('where can I get a blood test'));
  check('Spanish colesterol → lipid', first('examen de colesterol')?.test === 'lipid', routeWords('examen de colesterol'));
  check('doctor → telehealth', first('I need a doctor')?.href === '/doctor?tele=1', routeWords('I need a doctor'));
  check('appointment / video → telehealth', kinds('book a video appointment') === 'telehealth', kinds('book a video appointment'));
  check('Spanish cita → telehealth', first('quiero una cita con el médico')?.kind === 'telehealth', routeWords('quiero una cita con el médico'));
  check('symptom leads when mixed', kinds('my lisinopril, a doctor, and fever') === 'triage,cheaper,telehealth', kinds('my lisinopril, a doctor, and fever'));
  check('no match → empty (screen shows the three doors)', routeWords('hello there').length === 0, routeWords('hello there'));
  check('"routine" is not a drug', !routeWords('my routine').some((r) => r.kind === 'cheaper'), routeWords('my routine'));
  check('"sugar test" is labs, not a symptom', kinds('blood sugar test') === 'labs', kinds('blood sugar test'));
  check('empty text → nothing', routeWords('   ').length === 0);
}

/* ---------------- S3: one shared sensitive-name fallback ---------------- */
{
  const yes = ['HIV 1/2 Ag/Ab, 4th Gen', 'VIH', 'Biktarvy 50-200-25 mg', 'Truvada', 'Descovy', 'Genvoya', 'PrEP', 'buprenorphine', 'Suboxone film', 'naltrexone', 'methadone', 'hCG, Quantitative', 'Pregnancy test', 'Prueba de embarazo', 'tès gwosès', 'Chlamydia trachomatis, NAA', 'Gonorrhea', 'Syphilis', 'RPR', 'Trichomonas', 'Herpes simplex', 'HSV-2 IgG', 'Hepatitis C Ab', 'Urine drug screen', 'THC', 'Cannabinoids', 'Opiates', 'Fentanyl', 'Cocaine', 'Amphetamines', 'Benzodiazepines', 'Sífilis', 'Clamidia'];
  const no = ['Potassium', 'Glucose', 'Metformin 500 mg', 'Hemoglobin A1c', 'Lisinopril', 'Benzonatate', 'Archive', 'Prepare', 'Atorvastatin', 'TSH', 'Vitamin D'];
  const missed = yes.filter((x) => !isSensitiveName(x));
  const wrong = no.filter((x) => isSensitiveName(x));
  check('sensitive: private names caught', !missed.length, missed);
  check('sensitive: ordinary names not caught', !wrong.length, wrong);
  // NOTE 11a: the profile sent to a cloud model drops private conditions and medicines.
  const stripped = formatProfile(withoutSensitive({ conditions: ['HIV', 'high blood pressure'], meds: ['Biktarvy', 'lisinopril 10 mg'], labs: ['saved result: HIV 1/2 Ag/Ab Nonreactive', 'A1C 6.1'] }));
  check('cloud profile drops HIV, Biktarvy and the HIV test', !/HIV|Biktarvy/.test(stripped) && /lisinopril/.test(stripped) && /high blood pressure/.test(stripped) && /A1C/.test(stripped), stripped);
}

/* ---------------- Build 41: fit into the phone model's window ---------------- */
{
  const budget = phoneBudget(8192, 1024, 9000);
  const sys = `${'base rules '.repeat(400)}\n\n${PROFILE_HEADER}\n${Array.from({ length: 80 }, (_, i) => `- Lab results: test ${i} value ${i}`).join('\n')}\nMake every answer personal.`;
  const text = `${Array.from({ length: 400 }, (_, i) => `[${i}] saved record number ${i} with some words`).join('\n')}\n\nPerson: Tell me about my ALT 49`;
  const f = fitForPhone(sys, text, budget);
  check('fit: total under the budget', f.system.length + f.text.length <= budget + 50, f.system.length + f.text.length);
  check('fit: question kept', f.text.endsWith('Person: Tell me about my ALT 49'), f.text.slice(-80));
  check('fit: base rules kept whole', f.system.startsWith('base rules') && f.system.includes('base rules '.repeat(399)), f.system.length);
  check('fit: profile header kept', f.system.includes(PROFILE_HEADER) && f.system.includes('Make every answer personal'), '');
  check('fit: small calls untouched', !fitForPhone('a', 'b', budget).trimmed, '');
  check('fit: too-long error spotted', isTooLong(new Error('Input token ids are too long. Exceeding the maximum number of tokens allowed: 12054 >= 8192')), '');
}

// Build 42: which on-phone size a first run starts with.
{
  check('a 12 GB phone starts with the bigger size', defaultDeviceModel(12, false) === 'e4b');
  check('an 8 GB phone starts with the bigger size', defaultDeviceModel(8, false) === 'e4b');
  check('a 6 GB phone starts with the smaller size', defaultDeviceModel(6, false) === 'e2b');
  check('unknown memory: the smaller size', defaultDeviceModel(null, false) === 'e2b');
  check('someone who already has the smaller size keeps it', defaultDeviceModel(12, true) === 'e2b');
}

// Own Ollama key (Ollama's cloud): engine ids, the default-model rule and the request shape.
{
  const GB = 1e9;
  const row = (name: string, size: number, caps: string[], at = '2026-10-01T00:00:00Z'): RawModel => ({ id: ollamaEngineId(name), name, sizeBytes: size, caps, createdAt: at });
  check('ollama id → Ollama key, even for a Gemma build', engineKind(ollamaEngineId('gemma4:31b')) === 'ollama');
  check('ollama id → model name for the API', ollamaModelName(ollamaEngineId('gpt-oss:20b')) === 'gpt-oss:20b');
  const list = [
    row('huge-model', 1500 * GB, ['completion', 'tools', 'vision']),
    row('mid-model', 120 * GB, ['completion', 'tools']),
    row('small-model', 13 * GB, ['completion', 'tools']),
    row('gemma4:31b', 62 * GB, ['completion', 'tools', 'vision']),
    row('ranker', 50 * GB, ['decision', 'vision']),
    row('mystery', 0, ['completion']),
  ];
  const c = curateModels('ollama', list);
  check('ollama default: a Gemma model when the list has one', c.recommended === ollamaEngineId('gemma4:31b'), c.recommended);
  check('ollama: models that can’t chat are left out', !c.all.some((m) => m.id.endsWith('ranker')));
  check('ollama: unknown size is listed, not guessed', c.all.find((m) => m.id.endsWith('mystery'))?.tier === 'other');
  check('ollama tiers by size', ['best', 'balanced', 'fast', 'gemma'].every((t) => c.choices.some((m) => m.tier === t)), c.choices);
  const noGemma = curateModels('ollama', list.filter((m) => !/gemma/.test(m.id)));
  check('ollama default without Gemma: the mid-size model', noGemma.recommended === ollamaEngineId('mid-model'), noGemma.recommended);
  const mids = curateModels('ollama', [row('mid-old', 100 * GB, ['completion', 'tools'], '2026-01-01T00:00:00Z'), row('mid-notools', 100 * GB, ['completion'], '2026-12-01T00:00:00Z'), row('mid-new', 100 * GB, ['completion', 'tools'], '2026-11-01T00:00:00Z')]);
  check('ollama default prefers tools, then newest', mids.recommended === ollamaEngineId('mid-new'), mids.recommended);
  check('ollama: empty list → no default', curateModels('ollama', []).recommended === null);

  const tools = [{ name: 'get_steps', description: 'Steps today', input_schema: { type: 'object', properties: {} } }];
  const b = buildOllamaBody(ollamaEngineId('gemma4:31b'), 'Be kind.', [{ type: 'text', text: 'Hi' }, { type: 'image', base64: 'AAAA' }], tools) as any;
  check('ollama body: model name without the prefix', b.model === 'gemma4:31b', b.model);
  check('ollama body: Anthropic-style system and messages', b.system === 'Be kind.' && b.messages?.[0]?.role === 'user');
  check('ollama body: photo sent as base64', b.messages[0].content.some((p: any) => p.type === 'image' && p.source?.type === 'base64'));
  check('ollama body: tools offered', Array.isArray(b.tools) && b.tools.length === 1);
  check('ollama body: no fields Ollama’s cloud doesn’t take', !('tool_choice' in b) && !('output_config' in b) && !('fallbacks' in b));
  check('ollama body: no key or ids in it', !JSON.stringify(b).match(/key|authorization/i));

  check('ollama 401 → bad key', ollamaProblem(401, 'Unauthorized') === 'key');
  check('ollama 402 → plan', ollamaProblem(402) === 'plan');
  check('ollama 403 subscription → plan', ollamaProblem(403, 'this model requires a subscription') === 'plan');
  check('ollama 404 → model', ollamaProblem(404, 'model "x" not found') === 'model');
  check('ollama 429 usage limit → limit', ollamaProblem(429, 'you have reached your weekly usage limit') === 'limit');
  check('ollama 429 rate → busy (retried)', ollamaProblem(429, 'too many requests') === 'busy');
  check('ollama 503 → busy (retried)', ollamaProblem(503) === 'busy');
}

console.log(`${failed ? '✗' : '✓'} AI self-test: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
