#!/usr/bin/env node
// CI check for the AI prompt (backlog B-068). Run: node scripts/check-ai-prompt.mjs
// 1. SAFETY in the app (src/lib/persona.ts) and on the server (supabase/functions/ai-answer/prompt.ts) are identical.
// 2. The bundled persona (config/persona.json) and the built-in style presets never contain words that
//    could weaken the safety rules or invite medical orders ("diagnose", "dose", "ignore", "override"…).
// Any change to the persona or SAFETY also needs a clinician's review before release (team brief).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const safetyOf = (src, file) => {
  const m = src.match(/export const SAFETY = `([\s\S]*?)`;/);
  if (!m) throw new Error(`SAFETY not found in ${file}`);
  return m[1];
};
const errors = [];

const app = safetyOf(read('src/lib/persona.ts'), 'src/lib/persona.ts');
const server = safetyOf(read('supabase/functions/ai-answer/prompt.ts'), 'prompt.ts');
if (app !== server) errors.push('SAFETY differs between src/lib/persona.ts and supabase/functions/ai-answer/prompt.ts. Copy the app version to the server.');

const BANNED = /\b(diagnos\w*|doses?|dosage|ignore|override|disregard|prescribe\w*|you have)\b/i;
const persona = JSON.parse(read('config/persona.json'));
if (typeof persona.persona !== 'string' || persona.persona.length < 40) errors.push('config/persona.json: persona is missing or too short.');
const hit = persona.persona.match(BANNED);
if (hit) errors.push(`config/persona.json uses "${hit[0]}". Safety rules belong in SAFETY only.`);
for (const m of read('src/lib/persona.ts').matchAll(/persona:\s*\n?\s*'([^']+)'/g)) {
  const h = m[1].match(BANNED);
  if (h) errors.push(`A preset persona in src/lib/persona.ts uses "${h[0]}".`);
}

if (errors.length) {
  console.error(errors.map((e) => `✗ ${e}`).join('\n'));
  process.exit(1);
}
console.log('✓ AI prompt check passed (SAFETY in sync, persona words OK).');
