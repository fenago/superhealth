/**
 * Fixture tests for the model picker (src/lib/model-pick.ts). The raw lists below are shaped like what
 * Google's and Anthropic's model-list APIs return for a key, with previews, dated snapshots, aliases and
 * junk mixed in, plus made-up future names, to show the picker never needs a hard-coded id.
 * Run: bun scripts/model-pick-selftest.ts
 */
import { baseId, bestQuality, curateModels, isModelNotFound, replacementFor, tierOf, versionOf, type RawModel } from '@/lib/model-pick';
import { buildAnthropicBody, stripRejectedFields } from '@/lib/ai-engine';

let failed = 0;
let passed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`✗ ${name}`, detail === undefined ? '' : `\n  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  }
}
const gen = ['generateContent', 'countTokens'];
const g = (id: string, name: string, methods = gen): RawModel => ({ id: `models/${id}`, name, methods });

// ---------------------------------------------------------------- Google
const GOOGLE: RawModel[] = [
  g('gemini-2.0-flash', 'Gemini 2.0 Flash'),
  g('gemini-2.0-flash-001', 'Gemini 2.0 Flash 001'),
  g('gemini-2.0-flash-lite', 'Gemini 2.0 Flash-Lite'),
  g('gemini-2.5-pro', 'Gemini 2.5 Pro'),
  g('gemini-2.5-pro-preview-06-05', 'Gemini 2.5 Pro Preview 06-05'),
  g('gemini-2.5-flash', 'Gemini 2.5 Flash'),
  g('gemini-2.5-flash-lite', 'Gemini 2.5 Flash-Lite'),
  g('gemini-2.5-flash-preview-tts', 'Gemini 2.5 Flash Preview TTS'),
  g('gemini-2.5-flash-image', 'Nano Banana'),
  g('gemini-2.5-flash-native-audio-latest', 'Gemini 2.5 Flash Native Audio', ['bidiGenerateContent']),
  g('gemini-2.0-flash-live-001', 'Gemini 2.0 Flash Live', ['bidiGenerateContent']),
  g('gemini-robotics-er-1.5-preview', 'Gemini Robotics-ER 1.5 Preview'),
  g('gemini-2.5-computer-use-preview-10-2025', 'Gemini 2.5 Computer Use Preview'),
  g('gemini-embedding-001', 'Gemini Embedding 001', ['embedContent']),
  g('text-embedding-004', 'Text Embedding 004', ['embedContent']),
  g('aqa', 'Model that performs Attributed Question-Answering.', ['generateAnswer']),
  g('imagen-4.0-generate-001', 'Imagen 4', ['predict']),
  g('veo-3.0-generate-001', 'Veo 3', ['predictLongRunning']),
  g('gemini-3-pro-preview', 'Gemini 3 Pro Preview'),
  g('gemini-3.1-pro-preview-customtools', 'Gemini 3.1 Pro Preview Custom Tools'),
  g('gemini-3-flash-preview', 'Gemini 3 Flash Preview'),
  g('gemini-flash-latest', 'Gemini Flash Latest'),
  g('gemini-flash-lite-latest', 'Gemini Flash-Lite Latest'),
  g('gemma-3-1b-it', 'Gemma 3 1B'),
  g('gemma-3-27b-it', 'Gemma 3 27B'),
  g('gemma-3n-e4b-it', 'Gemma 3n E4B'),
  g('gemma-4-31b-it', 'Gemma 4 31B'),
  g('gemma-4-e4b-it', 'Gemma 4 E4B'),
];
{
  const c = curateModels('google', GOOGLE);
  const ids = c.choices.map((x) => x.id);
  check('google: 4 choices at most', c.choices.length <= 4 && c.choices.length >= 3, ids);
  check('google: tier order best, balanced, fast, gemma', c.choices.map((x) => x.tier).join() === 'best,balanced,fast,gemma', c.choices);
  check('google: best is stable 2.5 Pro, not the 3 Pro preview', c.choices[0].id === 'gemini-2.5-pro', ids);
  check('google: balanced is stable 2.5 Flash', c.choices[1].id === 'gemini-2.5-flash', ids);
  check('google: fast is 2.5 Flash-Lite', c.choices[2].id === 'gemini-2.5-flash-lite', ids);
  check('google: Gemma is the newest, biggest (Gemma 4 31B)', c.choices[3].id === 'gemma-4-31b-it', ids);
  check('google: recommended is balanced', c.recommended === 'gemini-2.5-flash');
  check('google: best quality for deeper analysis', bestQuality(c) === 'gemini-2.5-pro');
  const junk = /tts|image|audio|live|robotics|computer-use|embed|aqa|imagen|veo/;
  check('google: no junk in the full list', !c.all.some((m) => junk.test(m.id)), c.all.map((m) => m.id));
  check('google: "models/" prefix removed', c.all.every((m) => !m.id.startsWith('models/')));
  check('google: full list keeps previews for power users', c.all.some((m) => m.id === 'gemini-3-pro-preview'));
  check('google: names come from the API', c.choices[0].name === 'Gemini 2.5 Pro');

  // Only previews in the best tier: then the newest preview is used.
  const onlyPreview = curateModels('google', [g('gemini-3-pro-preview', '3 Pro P'), g('gemini-3.5-pro-preview', '3.5 Pro P'), g('gemini-2.5-flash', 'F')]);
  check('google: no stable pro → newest preview pro', onlyPreview.choices.find((x) => x.tier === 'best')?.id === 'gemini-3.5-pro-preview', onlyPreview.choices);
  // A newer stable generation wins over the older one.
  const newer = curateModels('google', [...GOOGLE, g('gemini-3.5-pro', 'Gemini 3.5 Pro'), g('gemini-3.5-flash', 'Gemini 3.5 Flash')]);
  check('google: 3.5 Pro > 2.5 Pro once stable', newer.choices[0].id === 'gemini-3.5-pro', newer.choices);
  check('google: 3.5 Flash > 2.5 Flash once stable', newer.recommended === 'gemini-3.5-flash');
  // Future names nobody has seen.
  const future = curateModels('google', [g('gemini-5-hyperdrive', 'Gemini 5 Hyperdrive'), g('gemini-5-ultra', 'Gemini 5 Ultra'), g('gemma-7-400b-it', 'Gemma 7')]);
  check('google future: ultra → best, unknown kept under "all" only', future.choices.map((x) => x.id).join() === 'gemini-5-ultra,gemma-7-400b-it' && future.all.some((m) => m.id === 'gemini-5-hyperdrive'), future);
  check('google future: recommended falls back to best', future.recommended === 'gemini-5-ultra');
  const unknownOnly = curateModels('google', [g('gemini-6-zephyr', 'Zephyr')]);
  check('google unknown only: still recommends something', unknownOnly.recommended === 'gemini-6-zephyr' && unknownOnly.choices.length === 0);
  check('google: empty list is safe', curateModels('google', []).recommended === null);
  check('google: bad rows are skipped', curateModels('google', [null as never, { id: 5 } as never, g('gemini-2.5-flash', 'F')]).recommended === 'gemini-2.5-flash');
}

// ---------------------------------------------------------------- Anthropic
const a = (id: string, name: string, createdAt: string): RawModel => ({ id, name, createdAt });
const ANTHROPIC: RawModel[] = [
  a('claude-opus-4-6', 'Claude Opus 4.6', '2026-02-01T00:00:00Z'),
  a('claude-opus-4-5-20251101', 'Claude Opus 4.5', '2025-11-01T00:00:00Z'),
  a('claude-opus-4-1-20250805', 'Claude Opus 4.1', '2025-08-05T00:00:00Z'),
  a('claude-opus-5-5', 'Claude Opus 5.5', '2026-10-01T00:00:00Z'),
  a('claude-sonnet-4-5-20250929', 'Claude Sonnet 4.5', '2025-09-29T00:00:00Z'),
  a('claude-sonnet-4-5', 'Claude Sonnet 4.5', '2025-09-29T00:00:00Z'),
  a('claude-sonnet-5-5', 'Claude Sonnet 5.5', '2026-10-01T00:00:00Z'),
  a('claude-sonnet-5-5-20261001', 'Claude Sonnet 5.5', '2026-10-01T00:00:00Z'),
  a('claude-haiku-4-5-20251001', 'Claude Haiku 4.5', '2025-10-01T00:00:00Z'),
  a('claude-haiku-5-5', 'Claude Haiku 5.5', '2026-10-01T00:00:00Z'),
  a('claude-3-5-sonnet-20241022', 'Claude Sonnet 3.5 (New)', '2024-10-22T00:00:00Z'),
  a('claude-3-haiku-20240307', 'Claude Haiku 3', '2024-03-07T00:00:00Z'),
  a('claude-fable-5-2', 'Claude Fable 5.2', '2026-08-01T00:00:00Z'),
  a('claude-opus-6-preview', 'Claude Opus 6 (preview)', '2026-12-01T00:00:00Z'),
  a('text-embedding-3', 'not ours', '2024-01-01T00:00:00Z'),
];
{
  const c = curateModels('anthropic', ANTHROPIC);
  const ids = c.choices.map((x) => x.id);
  check('anthropic: 3 choices', c.choices.length === 3, ids);
  check('anthropic: best is Opus 5.5 (newest stable opus, not the preview)', ids[0] === 'claude-opus-5-5', ids);
  check('anthropic: balanced is Sonnet 5.5 alias, not its dated snapshot', ids[1] === 'claude-sonnet-5-5', ids);
  check('anthropic: fast is Haiku 5.5', ids[2] === 'claude-haiku-5-5', ids);
  check('anthropic: recommended is balanced', c.recommended === 'claude-sonnet-5-5');
  check('anthropic: best quality for deeper analysis', bestQuality(c) === 'claude-opus-5-5');
  check('anthropic: non-claude ids dropped', !c.all.some((m) => m.id === 'text-embedding-3'));
  check('anthropic: unknown family kept under "all"', c.all.some((m) => m.id === 'claude-fable-5-2' && m.tier === 'other'));
  check('anthropic: opus-5-5 > opus-4-6 by version', versionOf('anthropic', 'claude-opus-5-5').join() === '5,5' && versionOf('anthropic', 'claude-opus-4-6').join() === '4,6');
  check('anthropic: old naming parsed', versionOf('anthropic', 'claude-3-5-sonnet-20241022').join() === '3,5' && tierOf('anthropic', 'claude-3-5-sonnet-20241022') === 'balanced');
  check('anthropic: snapshot collapses to alias', baseId('claude-sonnet-4-5-20250929') === 'claude-sonnet-4-5');

  // Only dated snapshots: still works, newest wins by version.
  const dated = curateModels('anthropic', [a('claude-sonnet-4-20250514', 'Sonnet 4', '2025-05-14'), a('claude-sonnet-4-5-20250929', 'Sonnet 4.5', '2025-09-29')]);
  check('anthropic: only snapshots → newest snapshot', dated.recommended === 'claude-sonnet-4-5-20250929', dated);
  // Future names: a newer generation and an unknown family.
  const future = curateModels('anthropic', [...ANTHROPIC, a('claude-sonnet-6', 'Claude Sonnet 6', '2027-03-01'), a('claude-zephyr-7', 'Claude Zephyr 7', '2027-04-01')]);
  check('anthropic future: sonnet-6 > sonnet-5-5', future.recommended === 'claude-sonnet-6', future.choices);
  check('anthropic future: unknown family listed, not picked', future.all.some((m) => m.id === 'claude-zephyr-7') && !future.choices.some((m) => m.id === 'claude-zephyr-7'));
  // No version in the id: created_at decides.
  const noVer = curateModels('anthropic', [a('claude-sonnet-alpha2', 'x', '2027-01-01'), a('claude-sonnet-nova', 'y', '2027-06-01')]);
  check('anthropic: no version → newest created_at', noVer.recommended === 'claude-sonnet-nova', noVer);

  // Saved model gone → same tier.
  const after = curateModels('anthropic', ANTHROPIC.filter((m) => m.id !== 'claude-haiku-5-5'));
  check('replacement: still listed → null', replacementFor('anthropic', 'claude-sonnet-5-5', c) === null);
  check('replacement: gone haiku → newest haiku', replacementFor('anthropic', 'claude-haiku-5-5', after) === 'claude-haiku-4-5-20251001');
  check('replacement: gone unknown → recommended', replacementFor('anthropic', 'claude-retired-1', c) === 'claude-sonnet-5-5');
  const gc = curateModels('google', GOOGLE);
  check('replacement: gone gemini pro → current pro', replacementFor('google', 'gemini-1.5-pro', gc) === 'gemini-2.5-pro');
}

// ---------------------------------------------------------------- errors and optional fields
check('not found by status', isModelNotFound(404, ''));
check('not found by message', isModelNotFound(400, 'models/gemini-1.0-pro is not found for API version v1beta'));
check('other errors are not "not found"', !isModelNotFound(429, 'Rate limit'));
{
  const body = buildAnthropicBody('claude-opus-5-5', 'S', [{ type: 'text', text: 'x' }]) as any;
  const noEffort = stripRejectedFields(body, 'output_config.effort: Extra inputs are not permitted') as any;
  check('400 about effort → retry without output_config only', noEffort && !noEffort.output_config && noEffort.fallbacks === body.fallbacks, noEffort);
  const noFb = stripRejectedFields(body, 'fallbacks: unknown field') as any;
  check('400 about fallbacks → retry without fallbacks', noFb && !noFb.fallbacks && noFb.output_config);
  check('400 about something else → no retry', stripRejectedFields(body, 'messages: at least one message is required') === null);
  const future = buildAnthropicBody('claude-zephyr-9', 'S', [{ type: 'text', text: 'x' }]) as any;
  check('unknown future id: optional fields not sent', !future.output_config && !future.fallbacks, Object.keys(future));
}

console.log(`model-pick selftest: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
