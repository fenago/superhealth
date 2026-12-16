// Self-test for src/lib/screen-tests-math.ts (tapping, spiral, connect-the-dots, word recall, color and
// contrast vision). Run: bun scripts/screen-tests-selftest.ts
import {
  CONTRAST_LEVELS,
  PLATE_PLAN,
  SLOAN,
  TRAIL_DOTS,
  WORD_LISTS,
  contrastShouldStop,
  contrastTriplets,
  grayFor,
  handGap,
  lettersRight,
  lmsOf,
  makePlate,
  plateColors,
  plateDigits,
  recallWaitLeft,
  RECALL_DELAY_MS,
  rng,
  scoreColor,
  scoreContrast,
  scoreRecall,
  scoreSpiral,
  scoreTapping,
  scoreTrail,
  spiralError,
  spiralFor,
  spiralPoints,
  trailLabels,
  trailLayout,
  trendVsPast,
  wordList,
  type DrawPoint,
  type Tap,
} from '../src/lib/screen-tests-math';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// ---- Trend against your own past ----
ok(trendVsPast([], 50, false, 5).trend === 'first', 'no past: first');
ok(trendVsPast([60], 50, false, 5).trend === 'first', 'one past result: first');
ok(trendVsPast([60, 62, 58], 45, false, 5).trend === 'drop', 'taps 60 → 45: drop');
ok(trendVsPast([60, 62, 58], 57, false, 5).trend === 'same', 'taps 60 → 57: same');
ok(trendVsPast([30, 32, 31], 50, true, 10).trend === 'drop', 'trail 31 s → 50 s: drop (lower is better)');
ok(trendVsPast([30, 32, 31], 22, true, 5).trend === 'better', 'trail 31 s → 22 s: better');
ok(trendVsPast([5, 5, 4], 3, false, 1.5).trend === 'drop', 'words 5 → 3: drop');
ok(trendVsPast([5, 5, 4], 4, false, 1.5).trend === 'same', 'words 5 → 4: same (one word is noise)');

// ---- Tapping ----
const evenTaps = (n: number, gap: number, start = 1000): Tap[] => Array.from({ length: n }, (_, i) => ({ t: start + i * gap, target: (i % 2) as 0 | 1 }));
const r1 = scoreTapping(evenTaps(60, 160), 1000);
ok(r1.taps === 60 && r1.accuracy === 100, `60 alternating taps: 60, 100% (got ${r1.taps}, ${r1.accuracy})`);
ok(r1.rhythmCv === 0, `perfectly even rhythm: 0% (got ${r1.rhythmCv})`);
const late = scoreTapping(evenTaps(80, 160), 1000);
ok(late.taps === 63, `taps after 10 s are not counted (got ${late.taps})`);
const same: Tap[] = [0, 0, 1, 1, 0, -1, 1].map((target, i) => ({ t: 1000 + i * 200, target: target as 0 | 1 | -1 }));
const r2 = scoreTapping(same, 1000);
ok(r2.taps === 4 && r2.touches === 7, `repeat taps on one target and misses don't count (got ${r2.taps}/${r2.touches})`);
ok(r2.accuracy === 57, `accuracy 4 of 7 = 57% (got ${r2.accuracy})`);
const r3 = scoreTapping(
  Array.from({ length: 30 }, (_, i) => ({ t: 1000 + i * 300 + (i % 2 ? 60 : -60), target: (i % 2) as 0 | 1 })),
  1000,
);
ok((r3.rhythmCv ?? 0) > 20, `uneven rhythm gives a high variation (got ${r3.rhythmCv})`);
ok(scoreTapping([], 0).rhythmCv === null && scoreTapping([], 0).taps === 0, 'no taps: 0 and no rhythm');
ok(handGap(60, 45) === 25 && handGap(0, 0) === 0, 'hand gap 60 vs 45 = 25%');

// ---- Spiral ----
const S = spiralFor(320);
ok(S.turns === 3 && S.a > 0 && S.b > 0, 'spiral fits the box');
const guide = spiralPoints(S);
ok(guide.length > 100, `guide has enough dots (${guide.length})`);
ok(guide.every((p) => Math.abs(spiralError(S, p.x, p.y)) < 0.01), 'points on the guide have no error');
const last = guide[guide.length - 1];
ok(Math.hypot(last.x - S.cx, last.y - S.cy) <= 160 - 13, 'guide stays inside the box');
// A perfect trace, then the same trace with a 6 Hz, 8-point wobble.
const trace = (wobblePt: number, hz: number, seconds = 8): DrawPoint[] => {
  const n = seconds * 60;
  const end = 2 * Math.PI * S.turns;
  return Array.from({ length: n }, (_, i) => {
    const th = (i / (n - 1)) * end;
    const t = (i / 60) * 1000;
    const r = S.a + S.b * th + wobblePt * Math.sin(2 * Math.PI * hz * (t / 1000));
    return { x: S.cx + r * Math.cos(th), y: S.cy + r * Math.sin(th), t };
  });
};
const clean = scoreSpiral(S, trace(0, 0));
ok(clean.ok && clean.meanDevMm < 0.05 && clean.tremorMm < 0.05, `clean trace: near zero error (dev ${clean.meanDevMm}, shake ${clean.tremorMm})`);
ok(clean.tremorHz === null, 'clean trace: no shake rhythm');
ok(near(clean.turns, 3, 0.1), `clean trace covers 3 turns (got ${clean.turns})`);
ok(near(clean.seconds, 8, 0.1) && clean.speedMm > 0, 'clean trace: time and speed');
const shaky = scoreSpiral(S, trace(8, 6));
ok(shaky.ok && shaky.tremorMm > 0.6, `8-point wobble: shake found (${shaky.tremorMm} mm)`);
ok(shaky.tremorHz !== null && near(shaky.tremorHz, 6, 1), `6 Hz wobble: about 6 Hz (got ${shaky.tremorHz})`);
ok(shaky.score > clean.score + 1, `shaky score is higher (${shaky.score} vs ${clean.score})`);
const mild = scoreSpiral(S, trace(3, 5));
ok(mild.score > clean.score && mild.score < shaky.score, `score rises with shake (${clean.score} < ${mild.score} < ${shaky.score})`);
const partial = scoreSpiral(S, trace(0, 0).slice(0, 150));
ok(!partial.ok && partial.problem === 'partial', 'a third of the spiral: asks to finish it');
ok(scoreSpiral(S, trace(0, 0).slice(0, 10)).problem === 'short', 'a few points: too short');
// Drawn the other way (outside in) scores the same.
const back = scoreSpiral(S, trace(8, 6).reverse().map((p, i, a) => ({ ...p, t: a[0].t - p.t })));
ok(back.ok && near(back.tremorMm, shaky.tremorMm, 0.15), `outside-in trace scores the same (${back.tremorMm} vs ${shaky.tremorMm})`);

// ---- Connect the dots ----
ok(trailLabels('A').join(',') === '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15', 'trail A: 1 to 15');
ok(trailLabels('B').join(',') === '1,A,2,B,3,C,4,D,5,E,6,F,7,G,8', 'trail B: 1, A, 2, B … 8');
const lay = trailLayout(TRAIL_DOTS, 340, 520, 24, 7);
ok(lay.length === TRAIL_DOTS, '15 dots placed');
ok(lay.every((p) => p.x >= 24 && p.x <= 340 - 24 && p.y >= 24 && p.y <= 520 - 24), 'dots inside the box');
let minGap = Infinity;
lay.forEach((p, i) => lay.slice(i + 1).forEach((q) => (minGap = Math.min(minGap, Math.hypot(p.x - q.x, p.y - q.y)))));
ok(minGap >= 48, `dots don't overlap (closest ${Math.round(minGap)} pt)`);
ok(JSON.stringify(trailLayout(15, 340, 520, 24, 7)) === JSON.stringify(lay), 'same seed, same layout');
ok(trailLayout(15, 60, 60, 24, 1).length === 15, 'tiny box still gives 15 dots');
const allRight = Array.from({ length: 15 }, (_, i) => ({ t: 1000 + (i + 1) * 2000, index: i }));
const tr1 = scoreTrail(allRight, 1000);
ok(tr1.done && tr1.seconds === 30 && tr1.errors === 0, `15 right taps, 2 s each: 30 s, 0 errors (got ${tr1.seconds}, ${tr1.errors})`);
const withSlips = [{ t: 2000, index: 0 }, { t: 2500, index: 0 }, { t: 3000, index: 5 }, { t: 3500, index: 1 }];
const tr2 = scoreTrail(withSlips, 1000);
ok(tr2.errors === 1 && tr2.next === 2 && !tr2.done, `re-tapping the last dot is not an error; a wrong dot is (got ${tr2.errors})`);

// ---- Word recall ----
for (const lang of ['en', 'es', 'ht'] as const) {
  ok(WORD_LISTS[lang].length === 6 && WORD_LISTS[lang].every((l) => l.length === 5 && new Set(l).size === 5), `${lang}: 6 lists of 5 different words`);
}
ok(wordList('en', 0)[0] === 'apple' && wordList('en', 6)[0] === 'apple' && wordList('en', 1)[0] === 'candle', 'lists rotate');
ok(wordList('zh', 0)[0] === 'apple', 'unknown language: English words');
const words = ['apple', 'river', 'chair', 'blue', 'hammer'];
ok(scoreRecall('apple, river chair blue hammer', words).count === 5, 'all five');
ok(scoreRecall('Apples. CHAIR! hamer', words).count === 3, `plural, capitals, one-letter slip count (got ${scoreRecall('Apples. CHAIR! hamer', words).count})`);
ok(scoreRecall('bleu', words).count === 0, 'short words need the exact word');
ok(scoreRecall('apple apple apple', words).count === 1, 'each word counts once');
ok(scoreRecall('', words).count === 0, 'nothing typed: 0');
ok(scoreRecall('rio, montana', WORD_LISTS.es[0].concat()).count === 1 && scoreRecall('rio', ['río']).count === 1, 'accents are optional (río = rio)');
ok(recallWaitLeft(0, 0) === RECALL_DELAY_MS / 1000 && recallWaitLeft(0, RECALL_DELAY_MS + 5) === 0, 'recall waits 3 minutes');

// ---- Color plates ----
for (const axis of ['protan', 'deutan', 'tritan'] as const) {
  const { base, figure } = plateColors(axis);
  const a = lmsOf(base);
  const b = lmsOf(figure);
  const cone = { protan: 0, deutan: 1, tritan: 2 }[axis];
  const diff = a.map((v, i) => Math.abs(v - b[i]) / v);
  ok(diff[cone] > 0.15, `${axis}: figure and background differ for the ${['long', 'middle', 'short'][cone]} cone (${diff[cone].toFixed(2)})`);
  ok(diff.every((d, i) => i === cone || d < 0.03), `${axis}: the other two cones see the same color (${diff.map((d) => d.toFixed(3)).join(', ')})`);
  ok(base !== figure, `${axis}: colors differ`);
}
const dd = plateColors('demo');
ok(dd.base !== dd.figure, 'demo plate has a visible number');
const plate = makePlate('protan', 7, 300, 42);
ok(plate.dots.length > 250, `plate has many dots (${plate.dots.length})`);
ok(plate.dots.every((d) => Math.hypot(d.x - 150, d.y - 150) + d.r <= 150), 'dots stay inside the disc');
ok(plate.dots.every((d, i) => plate.dots.slice(i + 1).every((q) => Math.hypot(q.x - d.x, q.y - d.y) >= q.r + d.r)), 'dots do not overlap');
ok(new Set(plate.dots.map((d) => d.color)).size > 20, 'dot lightness varies (no brightness clue)');
ok(JSON.stringify(makePlate('protan', 7, 300, 42)) === JSON.stringify(plate), 'same seed, same plate');
const digs = plateDigits(9);
ok(digs.length === PLATE_PLAN.length + 1 && digs.every((d, i) => d >= 1 && d <= 9 && d !== digs[i - 1]), 'digits 1–9, never twice in a row');
ok(PLATE_PLAN.filter((a) => a === 'tritan').length === 3 && PLATE_PLAN.length === 9, '9 scored plates, 3 blue-yellow');
const sc1 = scoreColor(PLATE_PLAN, digs.slice(1), digs.slice(1));
ok(sc1.correct === 9 && sc1.total === 9 && sc1.flag === 'none', 'all right: 9 of 9, nothing flagged');
const missRG = digs.slice(1).map((d, i) => (PLATE_PLAN[i] === 'tritan' ? d : null));
const sc2 = scoreColor(PLATE_PLAN, digs.slice(1), missRG);
ok(sc2.flag === 'redGreen' && sc2.redGreen.correct === 0 && sc2.blueYellow.correct === 3, 'missed every red-green plate: red-green flagged');
const missBY = digs.slice(1).map((d, i) => (PLATE_PLAN[i] === 'tritan' ? null : d));
ok(scoreColor(PLATE_PLAN, digs.slice(1), missBY).flag === 'blueYellow', 'missed every blue-yellow plate: blue-yellow flagged');
const oneSlip = digs.slice(1).map((d, i) => (i === 0 ? null : d));
ok(scoreColor(PLATE_PLAN, digs.slice(1), oneSlip).flag === 'none', 'one slip is not flagged');

// ---- Contrast ----
ok(CONTRAST_LEVELS.length === 14 && CONTRAST_LEVELS[0] === 0 && CONTRAST_LEVELS[13] === 1.95, 'levels 0.00 to 1.95 in 0.15 steps');
ok(grayFor(0).gray === 0, 'full contrast: black letters');
const g = CONTRAST_LEVELS.map((l) => grayFor(l));
ok(g.every((x, i) => i === 0 || x.gray >= g[i - 1].gray), 'letters get paler level by level');
ok(g.every((x) => x.gray <= 254), 'faintest letters are still not white');
ok(near(Math.log10(1 / grayFor(1.05).contrast), 1.05, 0.06), `1.05 level gives about 1.05 log contrast (${Math.log10(1 / grayFor(1.05).contrast).toFixed(2)})`);
const trip = contrastTriplets(3);
ok(trip.length === 14 && trip.every((t) => t.length === 3 && new Set(t).size === 3 && t.every((l) => SLOAN.includes(l))), '14 triplets of 3 different Sloan letters');
ok(lettersRight(['C', 'D', 'H'], ['h', 'C', 'Z']) === 2 && lettersRight(['C', 'D', 'H'], ['C', 'C']) === 1, 'letters match in any order, each once');
ok(contrastShouldStop(1) && !contrastShouldStop(2), 'stop below 2 of 3');
ok(scoreContrast([3]) === 0, 'only the first triplet: 0.00');
ok(scoreContrast([3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1]) === 1.55, `11 full triplets (to 1.50) + 1 letter: 1.55 (got ${scoreContrast([3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1])})`);
ok(scoreContrast(Array(14).fill(3)) === 1.95, 'every letter: 1.95 (the phone ceiling)');
ok(scoreContrast([0]) === 0, 'never below 0');

// ---- Seeded random ----
const a = rng(5);
const b = rng(5);
ok([1, 2, 3].every(() => a() === b()), 'rng repeats for one seed');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
