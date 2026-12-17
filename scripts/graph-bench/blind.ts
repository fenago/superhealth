/**
 * Blind grading ("What working perfectly means", row 4: beat plain search, graded blind). Two answer files from
 * run.ts (the app's full answers and a plain-search mode) become pairs with the modes hidden: for each question,
 * answer A and answer B in a random order. The key (which is which) goes to a separate file the grader never sees.
 *
 *   bun scripts/graph-bench/blind.ts make <label> <modeX> <modeY> <out folder>
 *       → <out>/pairs.json (question, who, A, B) and <out>/key.json (id → which mode is A): move key.json
 *         to a folder the grader is not given before grading
 *   bun scripts/graph-bench/blind.ts score <out folder>
 *       ← <out>/grades.json from the grader: [{ id, a: "right"|"partly"|"wrong", b: …, better: "A"|"B"|"same" }]
 *       → the score per mode, unblinded
 *
 * The grader is a separate agent given only pairs.json and the made-up people's records (scripts/kb-testset):
 * never the questions file's expected patterns, the modes, or this key. Synthetic data only.
 */
declare const Bun: { argv: string[]; write: (p: string, s: string) => Promise<number>; file: (p: string) => { json: () => Promise<any> } };
const [cmd, ...rest] = Bun.argv.slice(2);
const OUT = 'docs/benchmarks/graph-bench/results';
type Result = { id: string; who: string; q: string; answer: string; ok: boolean };

if (cmd === 'make') {
  const [label, x, y, dir] = rest;
  const X: Result[] = await Bun.file(`${OUT}/${label}-${x}.json`).json();
  const Y: Result[] = await Bun.file(`${OUT}/${label}-${y}.json`).json();
  const yBy = new Map(Y.map((r) => [r.id, r]));
  // A fixed shuffle (the same pairs every time from the same files), not Math.random: the key can be rebuilt.
  let seed = 20261217;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pairs: { id: string; who: string; question: string; A: string; B: string }[] = [];
  const key: Record<string, { A: string; B: string }> = {};
  for (const a of X) {
    const b = yBy.get(a.id);
    if (!b) continue;
    const flip = rnd() < 0.5;
    // Strip the app's own reference marks ([3]) the same way in both, so neither looks more "sourced".
    // and the app's "Next:" line (plain search answers have none, so it would give the app away).
    const clean = (s: string) =>
      s
        .replace(/\s*\[(?:\d+|memory)(?:\]\s*,?\s*\[(?:\d+|memory))*\]/g, '')
        .split('\n')
        .filter((l) => !/^\s*#*\s*(Next|Siguiente|Pwochen)\s*:/i.test(l))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    pairs.push({ id: a.id, who: a.who, question: a.q, A: clean(flip ? b.answer : a.answer), B: clean(flip ? a.answer : b.answer) });
    key[a.id] = flip ? { A: y, B: x } : { A: x, B: y };
  }
  await Bun.write(`${dir}/pairs.json`, JSON.stringify(pairs, null, 1));
  await Bun.write(`${dir}/key.json`, JSON.stringify(key, null, 1));
  console.log(`${pairs.length} pairs → ${dir}/pairs.json (key kept apart in ${dir}/key.json)`);
} else if (cmd === 'score') {
  const [dir] = rest;
  const key: Record<string, { A: string; B: string }> = await Bun.file(`${dir}/key.json`).json();
  const grades: { id: string; a: string; b: string; better: string }[] = await Bun.file(`${dir}/grades.json`).json();
  const s = new Map<string, { right: number; partly: number; wrong: number; wins: number }>();
  const S = (m: string) => s.get(m) ?? (s.set(m, { right: 0, partly: 0, wrong: 0, wins: 0 }), s.get(m)!);
  let same = 0;
  for (const g of grades) {
    const k = key[g.id];
    if (!k) continue;
    for (const [side, v] of [['A', g.a], ['B', g.b]] as const) {
      const m = S(k[side]);
      if (v === 'right') m.right++;
      else if (v === 'partly') m.partly++;
      else m.wrong++;
    }
    if (g.better === 'same') same++;
    else S(k[g.better as 'A' | 'B']).wins++;
  }
  console.log(`| mode | right | partly | wrong | judged better |\n|---|---|---|---|---|`);
  for (const [m, v] of s) console.log(`| ${m} | ${v.right} | ${v.partly} | ${v.wrong} | ${v.wins} |`);
  console.log(`\n${grades.length} questions graded; the same: ${same}`);
} else console.log('use: make <label> <modeX> <modeY> <dir> | score <dir>');
