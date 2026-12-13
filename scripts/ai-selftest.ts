/**
 * Fixture tests for the AI post-check, the chat summarizer parser and the cloud payload builder.
 * Pure functions only, so no phone is needed. Run: bun scripts/ai-selftest.ts
 * (B-069: a first slice of the AI test suite.)
 */
import { enrichAnswer, looksLikeEmergency, polishAnswer, safetyPostCheck } from '@/lib/ai-format';
import { buildAnthropicBody, DEFAULT_ANTHROPIC_MODEL, engineKind } from '@/lib/ai-engine';
import { factsFromMemoryBlock, parseSummary, summaryPrompt } from '@/lib/ai-summary';
import { CARE_COSTS } from '@/lib/care-costs';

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
  check('default model is claude-sonnet-5-5', body.model === 'claude-sonnet-5-5');
  check('one user message', body.messages.length === 1 && body.messages[0].role === 'user');
  const content = body.messages[0].content as any[];
  check('at most one image, before the text', content.filter((b) => b.type === 'image').length === 1 && content[0].type === 'image');
  check('image is base64 jpeg', content[0].source.type === 'base64' && content[0].source.media_type === 'image/jpeg');
  check('text sent as given', content[content.length - 1].text === 'hello');
  check('low effort for everyday answers', body.output_config?.effort === 'low');
  const old = buildAnthropicBody('claude-haiku-4-5', 'S', [{ type: 'text', text: 'x' }]) as any;
  check('no effort or fallbacks on older models', !old.output_config && !old.fallbacks);
}

console.log(`${failed ? '✗' : '✓'} AI self-test: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
