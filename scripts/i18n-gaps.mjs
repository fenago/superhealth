#!/usr/bin/env node
/**
 * Inventory of user-visible English that doesn't go through t() yet (hard-coded strings).
 *   node scripts/i18n-gaps.mjs              counts by file (stdout)
 *   node scripts/i18n-gaps.mjs --md FILE    also write the markdown report (docs/i18n-gaps.md)
 *   node scripts/i18n-gaps.mjs --list FILE  print every string found in one file (to move it into a catalog)
 *
 * Heuristic, using the TypeScript parser:
 * - JSX text with letters ("<Text>Save</Text>")
 * - string literals / templates in user-facing JSX props (title, label, accessibilityLabel, placeholder…)
 * - Alert.alert(...) titles and messages
 * - in data/lib files: string values of display fields (title, label, sub, body, what, why, tip…)
 * It skips imports, keys, ids, URLs, style values, testIDs, and AI prompts (strings passed to runAI/ask or named like PROMPT or SYSTEM).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const root = join(new URL('.', import.meta.url).pathname, '..');
const args = process.argv.slice(2);
const mdOut = args.includes('--md') ? args[args.indexOf('--md') + 1] : null;
const listOne = args.includes('--list') ? args[args.indexOf('--list') + 1] : null;

/** Files other engineers own right now (don't edit them in the sweep). */
export const OWNED = [
  /src\/lib\/repo\/schema\.ts$/,
  /found-list\.tsx$/,
  /noticed-inbox\.tsx$/,
  /\(home\)\/start\.tsx$/,
  /ai-settings\.tsx$/,
  /cloud-ai\.ts$/,
  /anthropic-ai\.ts$/,
  /ai-engine\.ts$/,
  /lab-analysis\.ts$/,
  /tools\/health\.tsx$/,
  /health-source\.ts$/,
  /settings/i,
  /(vitals-kit|skin|cabinet|receipt|steady|fast|technique)/,
];

const PROPS = new Set([
  'title', 'subtitle', 'sub', 'label', 'accessibilityLabel', 'accessibilityHint', 'placeholder', 'hint', 'body', 'text', 'message',
  'heading', 'emptyText', 'cta', 'caption', 'note', 'description', 'line', 'header', 'headerTitle', 'tagline', 'action', 'confirm', 'empty',
]);
const DATA_KEYS = new Set([
  'title', 'sub', 'subtitle', 'label', 'body', 'text', 'what', 'why', 'tip', 'tips', 'hint', 'desc', 'description', 'tagline', 'say', 'ask',
  'ifHigh', 'ifLow', 'plain', 'meaning', 'note', 'cta', 'headline', 'summary', 'question', 'q', 'a', 'answer', 'blurb', 'detail', 'example', 'steps',
  'name', 'short', 'long', 'help', 'warn', 'warning', 'action', 'button', 'msg', 'message', 'reason', 'next', 'prep', 'cost',
]);
const SKIP_NAMES = /prompt|system|PROMPT|SYSTEM|instructions|regex|RE$|^R$/;
const letters = (s) => /[A-Za-z]{2,}/.test(s);
const looksLikeCode = (s) => /^[a-z0-9_.\-\/:#@%]+$/i.test(s.trim()) && !/\s/.test(s.trim()) && s.trim() === s.trim().toLowerCase();
const isUrlish = (s) => /^(https?:|tel:|sms:|mailto:|\/|#|\.\/)/.test(s.trim());

function walkDir(d, out = []) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walkDir(p, out);
    else if (/\.(tsx?|jsx?)$/.test(f) && !/\.d\.ts$/.test(f)) out.push(p);
  }
  return out;
}

function textOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => '{…}' + s.literal.text).join('');
  return null;
}

function scan(file) {
  const src = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') || file.endsWith('.js') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rel = relative(root, file);
  const dataFile = /src\/(data|lib)\//.test(rel);
  const found = [];
  const add = (node, s, kind) => {
    const t = s.replace(/\s+/g, ' ').trim();
    if (!t || !letters(t) || looksLikeCode(t) || isUrlish(t)) return;
    found.push({ line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, kind, text: t });
  };
  const inPrompt = (node) => {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && SKIP_NAMES.test(p.name.text)) return true;
      if (ts.isFunctionDeclaration(p) && p.name && SKIP_NAMES.test(p.name.text)) return true;
      if (ts.isCallExpression(p)) {
        const callee = p.expression.getText(sf);
        if (/runAI|\bask\b|askCloud|askAnthropic|console\.|require|import|RegExp|test\(|match|replace|split|startsWith|includes|getItem|setItem|translateOr|t\(|tr\(|tc\(/.test(callee)) return true;
      }
      if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && /^(text|system)$/.test(p.name.text) && p.parent && ts.isObjectLiteralExpression(p.parent) && p.parent.properties.some((q) => q.name?.getText(sf) === 'type')) return true;
    }
    return false;
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isJsxText(node)) {
      if (letters(node.text)) add(node, node.text, 'jsx');
    } else if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(sf);
      if (PROPS.has(name)) {
        const init = node.initializer;
        const lit = ts.isStringLiteral(init) ? init : ts.isJsxExpression(init) && init.expression ? init.expression : null;
        const s = lit ? textOf(lit) : null;
        if (s != null) add(node, s, `prop:${name}`);
        else if (lit && ts.isConditionalExpression(lit)) for (const b of [lit.whenTrue, lit.whenFalse]) if (textOf(b) != null) add(b, textOf(b), `prop:${name}`);
      }
    } else if (ts.isJsxExpression(node) && node.expression && node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      const e = node.expression;
      if (textOf(e) != null) add(e, textOf(e), 'jsx');
      else if (ts.isConditionalExpression(e)) for (const b of [e.whenTrue, e.whenFalse]) if (textOf(b) != null && !inPrompt(b)) add(b, textOf(b), 'jsx');
    } else if (ts.isCallExpression(node) && /Alert\.alert$/.test(node.expression.getText(sf))) {
      for (const a of node.arguments.slice(0, 2)) if (textOf(a) != null) add(a, textOf(a), 'alert');
    } else if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) {
      const key = node.name.text;
      const v = node.initializer;
      const s = textOf(v);
      const wanted = dataFile ? DATA_KEYS.has(key) : ['title', 'headerTitle', 'label', 'body', 'sub', 'subtitle', 'text', 'hint', 'message'].includes(key);
      if (s != null && wanted) {
        if (!inPrompt(node) && (/\s/.test(s.trim()) || /^[A-Z][a-z]+$/.test(s.trim()))) add(v, s, `field:${key}`);
      } else if (dataFile && DATA_KEYS.has(key) && ts.isArrayLiteralExpression(v) && !inPrompt(node)) {
        for (const el of v.elements) if (textOf(el) != null && /\s/.test(textOf(el))) add(el, textOf(el), `field:${key}[]`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const files = [...walkDir(join(root, 'src/app')), ...walkDir(join(root, 'src/components')), ...walkDir(join(root, 'src/lib')), ...walkDir(join(root, 'src/data')), ...walkDir(join(root, 'src/widgets'))]
  .filter((f) => !/src\/i18n\/|__selftest/.test(f))
  .sort();

if (listOne) {
  for (const f of scan(join(root, listOne))) console.log(`${String(f.line).padStart(5)}  ${f.kind.padEnd(16)} ${f.text}`);
  process.exit(0);
}

const rows = [];
for (const f of files) {
  const found = scan(f);
  if (found.length) rows.push({ file: relative(root, f), n: found.length, owned: OWNED.some((re) => re.test(f)) });
}
rows.sort((a, b) => b.n - a.n);
const total = rows.reduce((s, r) => s + r.n, 0);
const owned = rows.filter((r) => r.owned).reduce((s, r) => s + r.n, 0);
for (const r of rows) console.log(`${String(r.n).padStart(5)}  ${r.owned ? '(owned) ' : ''}${r.file}`);
console.log(`\n${total} hard-coded strings in ${rows.length} files (${owned} in files other engineers own right now).`);

if (mdOut) {
  const group = (re) => rows.filter((r) => re.test(r.file));
  const section = (title, list) =>
    `### ${title} (${list.reduce((s, r) => s + r.n, 0)} strings, ${list.length} files)\n\n| Strings | File | Note |\n|---:|---|---|\n` +
    list.map((r) => `| ${r.n} | \`${r.file}\` | ${r.owned ? 'owned by another engineer: not touched' : ''} |`).join('\n') +
    '\n';
  const md = `# Hard-coded English: the i18n gap list

Generated by \`node scripts/i18n-gaps.mjs --md docs/i18n-gaps.md\`. Heuristic (TypeScript parser): JSX text, user-facing
props (title, label, accessibilityLabel, placeholder…), \`Alert.alert\` text, and display fields in data files. It can miss
strings built in code and can count a few that aren't shown. AI prompts are skipped on purpose (they stay English;
the model is told which language to answer in).

**Total: ${total} strings in ${rows.length} files.** ${owned} of them are in files other engineers own right now.

Re-run after each sweep. \`node scripts/i18n-gaps.mjs --list <file>\` prints every string in one file with its line.

${section('Screens (src/app)', group(/^src\/app\//))}
${section('Components (src/components)', group(/^src\/components\//))}
${section('Logic (src/lib)', group(/^src\/lib\//))}
${section('Data (src/data)', group(/^src\/data\//))}
${section('Widgets (src/widgets)', group(/^src\/widgets\//))}
## Data files: how they get translated

\`src/data/engine.js\`, \`src/data/lab-catalog.ts\` and \`src/data/blood-types.ts\` hold plain words next to medical data
(ranges, ids, panels). We don't copy the data per language. Instead each has a parallel words file per language that
only maps an id to its words, and a helper picks the language with English fallback:

- \`src/data/words/<file>.<lang>.json\` (for example \`lab-catalog.es.json\`): \`{ "<id>.<field>": "text" }\`, the same
  flat shape as \`src/i18n/locales/<lang>.json\`.
- \`dataWords(file, lang, id, field, english)\` in \`src/data/words/index.ts\` returns the translation or the English.
- Languages without a words file fall back to English. They can also be machine-translated on the phone later: the ids
  are stable keys, so the same cache as the app catalog works.
`;
  writeFileSync(join(root, mdOut), md);
  console.log(`Wrote ${mdOut}`);
}
