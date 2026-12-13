#!/usr/bin/env node
/**
 * Translation coverage for the message catalog in src/i18n/.
 *   node scripts/i18n-coverage.mjs            summary per area (es/ht), then every locale file, plus the missing keys
 *   node scripts/i18n-coverage.mjs --strict   also exit 1 if any safety key lacks es or ht, or a locale file has a
 *                                             {placeholder} mismatch or a key English doesn't have
 * English (`en`) is the source of truth. A key is missing when es/ht has no non-empty string for it
 * (keys whose English is empty are skipped). Catalog files must not import anything.
 * Locale files: src/i18n/locales/<lang>.json, flat { "area.key": "text" }. Plural variants (key_few…) count as known.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
const enFlat = {};
const allKeys = new Set();

for (const f of files) {
  const src = readFileSync(join(dir, f), 'utf8');
  // Catalog files import nothing; helpers that do (lang-context, machine-store…) aren't catalogs.
  if (/^import\s/m.test(src)) continue;
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const cat = (await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))).default;
  if (!cat || !cat.en) continue; // not a catalog (safety-glossary.ts, machine-store.ts)
  const area = f.replace(/\.ts$/, '');
  for (const [k, v] of Object.entries(cat.en)) {
    allKeys.add(`${area}.${k}`);
    if (v) enFlat[`${area}.${k}`] = v;
  }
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

// ---- Every locale file
const locDir = join(dir, 'locales');
const ph = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join('|');
const PLURAL = /_(zero|one|two|few|many|other)$/;
const known = (k) => allKeys.has(k) || (PLURAL.test(k) && (k.replace(PLURAL, '') in enFlat || `${k.replace(PLURAL, '')}_other` in enFlat));
let localeProblem = false;
const enKeys = Object.keys(enFlat);
console.log(`\nLocale files (src/i18n/locales/), ${enKeys.length} English keys:`);
const locFiles = existsSync(locDir) ? readdirSync(locDir).filter((f) => f.endsWith('.json')).sort() : [];
const locDetails = [];
for (const f of locFiles) {
  const lang = f.replace(/\.json$/, '');
  const m = JSON.parse(readFileSync(join(locDir, f), 'utf8'));
  const have = enKeys.filter((k) => m[k]);
  const gone = enKeys.filter((k) => !m[k]);
  const extra = Object.keys(m).filter((k) => !known(k));
  const bad = Object.keys(m).filter((k) => known(k) && enFlat[k] != null && ph(enFlat[k]) !== ph(m[k]));
  const safety = gone.filter((k) => k.startsWith('safety.'));
  if (extra.length || bad.length) localeProblem = true;
  const pct = enKeys.length ? Math.round((have.length / enKeys.length) * 100) : 100;
  console.log(`${lang.padEnd(8)} ${String(pct).padStart(3)}%  ${String(have.length).padStart(5)} translated  ${String(gone.length).padStart(5)} missing  ${String(safety.length).padStart(3)} safety missing  ${extra.length} unknown keys  ${bad.length} placeholder mismatches`);
  if (gone.length && gone.length <= 40) locDetails.push(`  ${lang} missing: ${gone.join(', ')}`);
  if (extra.length) locDetails.push(`  ${lang} unknown keys: ${extra.slice(0, 20).join(', ')}${extra.length > 20 ? '…' : ''}`);
  if (bad.length) locDetails.push(`  ${lang} placeholder mismatches: ${bad.slice(0, 20).join(', ')}${bad.length > 20 ? '…' : ''}`);
}
if (locDetails.length) console.log('\n' + locDetails.join('\n'));

if (strict && safetyGap) {
  console.error('\nSafety strings must be translated in es and ht.');
  process.exit(1);
}
if (strict && localeProblem) {
  console.error('\nA locale file has unknown keys or placeholder mismatches.');
  process.exit(1);
}
