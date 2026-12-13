#!/usr/bin/env node
/**
 * Translation coverage for the message catalog in src/i18n/.
 *   node scripts/i18n-coverage.mjs            summary per area, plus the missing keys
 *   node scripts/i18n-coverage.mjs --strict   also exit 1 if any safety key lacks es or ht
 * English (`en`) is the source of truth. A key is missing when es/ht has no non-empty string for it
 * (keys whose English is empty are skipped). Catalog files must not import anything.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'i18n');
const strict = process.argv.includes('--strict');
const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'index.ts').sort();

let total = 0;
const missing = { es: 0, ht: 0 };
const details = [];
let safetyGap = false;

for (const f of files) {
  const src = readFileSync(join(dir, f), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const cat = (await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))).default;
  const area = f.replace(/\.ts$/, '');
  const keys = Object.keys(cat.en).filter((k) => cat.en[k]);
  total += keys.length;
  const row = { area, keys: keys.length };
  for (const lang of ['es', 'ht']) {
    const gone = keys.filter((k) => !cat[lang]?.[k]);
    missing[lang] += gone.length;
    row[lang] = gone.length;
    if (gone.length) details.push(`  ${area} (${lang}): ${gone.join(', ')}`);
    if (area === 'safety' && gone.length) safetyGap = true;
  }
  console.log(`${area.padEnd(12)} ${String(keys.length).padStart(4)} keys   es missing ${String(row.es).padStart(3)}   ht missing ${String(row.ht).padStart(3)}`);
}

const pct = (n) => (total ? Math.round(((total - n) / total) * 100) : 100);
console.log(`\n${total} keys. es ${pct(missing.es)}% translated (${missing.es} missing). ht ${pct(missing.ht)}% translated (${missing.ht} missing).`);
if (details.length) console.log('\nMissing:\n' + details.join('\n'));
if (strict && safetyGap) {
  console.error('\nSafety strings must be translated in es and ht.');
  process.exit(1);
}
