/**
 * Sensor and camera tools, pure parts (no phone needed):
 * - breathing rate from the accelerometer (src/lib/breathing.ts) on synthetic signals,
 * - vitals kit ranges (src/lib/vitals-kit.ts),
 * - pill-label and receipt text parsing (src/lib/snap-parse.ts) on synthetic text,
 * - skin and wound trigger rules (src/lib/skin-rules.ts).
 * Run: bun scripts/sensor-camera-selftest.ts
 */
import cabinetCatalog from '@/i18n/cabinet';
import receiptCatalog from '@/i18n/receipt';
import skinCatalog from '@/i18n/skin';
import vitalsCatalog from '@/i18n/vitals';
import { autocorr, bandPass, breathingRate, type Accel } from '@/lib/breathing';
import { compareWords, nextRetake, normalizeCompare, skinAdvice, type PhotoCheck } from '@/lib/skin-rules';
import { bottleAge, cleanDrug, normalizeBottles, normalizeReceipt, parseDate, parseLabelText, parseMoney, parseReceiptText, parseStrength, yearlySaving } from '@/lib/snap-parse';
import { adultAge, emergencyVital, hasEmergency, judgeVitals, lowSugar, parseBP, presentVitals, tempToF } from '@/lib/vitals-kit';

let fails = 0;
let passes = 0;
const check = (name: string, ok: unknown, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  if (!ok) console.log(`FAIL ${name}${got === undefined ? '' : ` → ${JSON.stringify(got)}`}`);
};

/* ------------------------------- breathing ------------------------------- */

let seed = 42;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647 - 0.5;
};

/** Phone flat on a chest: gravity on z, a breathing tilt of `amp` g, sensor noise, a tiny heartbeat and slow drift. */
function chest(bpm: number, o: { seconds?: number; hz?: number; amp?: number; noise?: number; jitter?: number } = {}): Accel[] {
  const { seconds = 30, hz = 50, amp = 0.01, noise = 0.003, jitter = 0 } = o;
  const out: Accel[] = [];
  let phase = 0;
  for (let i = 0; i < seconds * hz; i++) {
    const t = i / hz;
    // Breaths that are a little uneven, like real ones.
    phase += (2 * Math.PI * (bpm / 60) * (1 + jitter * Math.sin(t / 3))) / hz;
    const b = amp * Math.sin(phase);
    out.push({
      t: 1000 + t,
      x: 0.03 + 0.4 * b + noise * rnd(),
      y: -0.06 + 0.2 * b + noise * rnd(),
      z: -0.99 + b + noise * rnd() + 0.0006 * Math.sin(2 * Math.PI * 1.25 * t) + 0.0001 * t,
    });
  }
  return out;
}

for (const bpm of [8, 12, 16, 20, 26, 34]) {
  const r = breathingRate(chest(bpm));
  check(`breath ${bpm}/min`, r && Math.abs(r.rate - bpm) <= 1, r);
}
{
  const r = breathingRate(chest(14, { jitter: 0.15 }));
  check('breath uneven 14/min within 2', r && Math.abs(r.rate - 14) <= 2, r);
  const slow = breathingRate(chest(15, { hz: 10 }));
  check('breath at 10 Hz sampling', slow && Math.abs(slow.rate - 15) <= 1, slow);
  const faint = breathingRate(chest(18, { amp: 0.004, noise: 0.002 }));
  check('breath faint but clean', faint && Math.abs(faint.rate - 18) <= 1, faint);
}
{
  const noise: Accel[] = Array.from({ length: 1500 }, (_, i) => ({ t: i / 50, x: 0.004 * rnd(), y: 0.004 * rnd(), z: -1 + 0.004 * rnd() }));
  check('breath: noise only → null', breathingRate(noise) === null, breathingRate(noise));
  const flat: Accel[] = Array.from({ length: 1500 }, (_, i) => ({ t: i / 50, x: 0, y: 0, z: -1 }));
  check('breath: phone on a table → null', breathingRate(flat) === null);
  check('breath: too short → null', breathingRate(chest(15, { seconds: 12 })) === null);
  const walking = chest(15).map((p, i) => ({ ...p, z: p.z + 0.5 * Math.sin(i / 3) }));
  check('breath: big movement → null', breathingRate(walking) === null);
}
{
  // One slip must not spoil 30 seconds of good breathing: a cough, the hand letting go, two bumps.
  const slip = (xs: Accel[], at: [number, number, number][]) =>
    xs.map((p) => {
      const t = p.t - 1000;
      const hit = at.find(([from, len]) => t >= from && t < from + len);
      return hit ? { ...p, x: p.x + hit[2] * (1 + rnd()), y: p.y + hit[2] * rnd(), z: p.z + hit[2] * (1 + rnd()) } : p;
    });
  for (const bpm of [10, 14, 20])
    for (const [name, at] of [
      ['a cough', [[14, 0.7, 0.15]]],
      ['the hand letting go', [[0, 2.5, 0.5]]],
      ['two bumps', [[6, 0.5, 0.1], [20, 1, 0.2]]],
    ] as [string, [number, number, number][]][]) {
      const r = breathingRate(slip(chest(bpm, { hz: 20 }), at));
      check(`breath ${bpm}/min with ${name}`, r && Math.abs(r.rate - bpm) <= 1 && r.quality >= 0.5, r);
    }
  let made = 0;
  for (let k = 0; k < 100; k++) {
    const r = breathingRate(slip(chest(14, { hz: 20, amp: 0 }), [[14, 0.7, 0.15]]));
    if (r && r.quality >= 0.5) made++;
  }
  check('breath: a cough and no breathing → no number', made === 0, made);
}
{
  // Band-pass keeps 0.25 Hz and removes 2 Hz.
  const fs = 50;
  const slow = Array.from({ length: 1500 }, (_, i) => Math.sin((2 * Math.PI * 0.25 * i) / fs));
  const fast = Array.from({ length: 1500 }, (_, i) => Math.sin((2 * Math.PI * 2 * i) / fs));
  const rms = (xs: number[]) => Math.sqrt(xs.slice(200, -200).reduce((a, v) => a + v * v, 0) / (xs.length - 400));
  check('bandPass keeps breathing band', rms(bandPass(slow, fs)) > 0.6, rms(bandPass(slow, fs)));
  check('bandPass removes 2 Hz', rms(bandPass(fast, fs)) < 0.05, rms(bandPass(fast, fs)));
  check('autocorr of a sine at its period ≈ 1', autocorr(slow, 200) > 0.95);
}

/* ------------------------------- vitals kit ------------------------------- */

{
  const ok = judgeVitals({ pulse: 72, breath: 16, tempF: 98.6, sys: 118, dia: 76, glucose: 105 });
  check('vitals all ok', ok.length === 5 && ok.every((j) => j.level === 'ok'), ok);
  const tell = judgeVitals({ pulse: 108, tempF: 101.2, sys: 148, dia: 92, glucose: 62 });
  check('vitals tell the doctor', tell.every((j) => j.level === 'tell'), tell);
  check('fever is high', tell.find((j) => j.id === 'temp')?.why === 'high');
  check('low sugar is low', tell.find((j) => j.id === 'glucose')?.why === 'low');
  check('emergency pulse 160', hasEmergency(judgeVitals({ pulse: 160 })));
  check('emergency breathing 34', hasEmergency(judgeVitals({ breath: 34 })));
  check('emergency BP 190/100', hasEmergency(judgeVitals({ sys: 190, dia: 100 })));
  check('emergency sugar 45', hasEmergency(judgeVitals({ glucose: 45 })));
  check('emergency temp 105.4', hasEmergency(judgeVitals({ tempF: 105.4 })));
  check('no values → nothing', judgeVitals({}).length === 0);
  // M1: blood sugar usual 70 to 180, low sugar note at tell and emergency levels.
  const g = (glucose: number) => judgeVitals({ glucose })[0];
  check('sugar 150 ok (usual 70–180)', g(150).level === 'ok', g(150));
  check('sugar 200 tell high', g(200).level === 'tell' && g(200).why === 'high', g(200));
  check('sugar 60 tell low → low sugar', g(60).level === 'tell' && lowSugar([g(60)]), g(60));
  check('sugar 50 emergency low → low sugar, glucose is the reason', g(50).level === 'emergency' && lowSugar([g(50)]) && emergencyVital([g(50)]) === 'glucose', g(50));
  check('sugar 420 emergency high, not low sugar', g(420).level === 'emergency' && !lowSugar([g(420)]));
  check('emergency reason is the real vital (pulse)', emergencyVital(judgeVitals({ pulse: 160, breath: 16 })) === 'pulse');
  check('no emergency → reason null', emergencyVital(judgeVitals({ pulse: 72 })) === null);
  check('i18n rGlucose 70 to 180', vitalsCatalog.en.rGlucose === 'usual: 70 to 180' && /habitual/.test(vitalsCatalog.es.rGlucose ?? '') && /abityèl/.test(vitalsCatalog.ht.rGlucose ?? ''));
  check('i18n lowSugarNote says juice and 911', /juice/.test(vitalsCatalog.en.lowSugarNote) && /911/.test(vitalsCatalog.en.lowSugarNote));
  check('es/ht ranges say usual, not normal', !['rPulse', 'rBreath', 'rTemp', 'rBp', 'rGlucose', 'okLine', 'tellHigh', 'tellLow', 'allUsual', 'emergencyNote'].some((k) => /normal|nòmal/i.test(`${(vitalsCatalog.es as Record<string, string>)[k]} ${(vitalsCatalog.ht as Record<string, string>)[k]}`)));
  // S6: blood pressure flags at 130/80.
  check('BP 132/78 tell', judgeVitals({ sys: 132, dia: 78 })[0].level === 'tell');
  check('BP 124/82 tell', judgeVitals({ sys: 124, dia: 82 })[0].level === 'tell');
  check('BP 122/76 ok', judgeVitals({ sys: 122, dia: 76 })[0].level === 'ok');
  check('BP 85/60 low', judgeVitals({ sys: 85, dia: 60 })[0].why === 'low');
  // M2: adult ranges only from 18; children and unknown ages get the numbers only.
  check('adult 18', adultAge('18') && adultAge(40));
  check('child 17 not adult', !adultAge('17'));
  check('unknown age not adult', !adultAge('') && !adultAge(null) && !adultAge(undefined));
  check('present vitals without verdicts', JSON.stringify(presentVitals({ pulse: 130, tempF: 101, glucose: 60 })) === '["pulse","temp","glucose"]');
  check('childNote: baby 100.4 °F and 911', /100\.4 °F/.test(vitalsCatalog.en.childNote) && /911/.test(vitalsCatalog.en.childNote));
  check('38.5 °C auto → 101.3 °F', tempToF('38.5') === 101.3, tempToF('38.5'));
  check('101,2 F', tempToF('101,2', 'F') === 101.2);
  check('temp nonsense', tempToF('12') === null);
  check('BP 128/82', JSON.stringify(parseBP('128/82')) === '{"sys":128,"dia":82}');
  check('BP 130 over 85', parseBP('130 over 85')?.dia === 85);
  check('BP backwards rejected', parseBP('80/120') === null);
}

/* ------------------------------ label parsing ------------------------------ */

const TODAY = '2026-12-13';
{
  const label = `CVS Pharmacy #1234  Tel (305) 555-0100
RX# 7654321
JANE DOE
ATORVASTATIN CALCIUM 20MG TAB
TAKE 1 TABLET BY MOUTH EVERY EVENING
QTY: 30   REFILLS: 3
Dr. Ana Ruiz
Filled: 01/15/2026
Discard after: 01/15/2027`;
  const b = parseLabelText(label);
  check('label drug', b?.drug === 'Atorvastatin Calcium', b);
  check('label strength', b?.strength === '20 mg', b?.strength);
  check('label rx', b?.rxNumber === '7654321', b?.rxNumber);
  check('label qty', b?.quantity === 30, b?.quantity);
  check('label directions', /^TAKE 1 TABLET/.test(b?.directions ?? ''), b?.directions);
  check('label prescriber', b?.prescriber === 'Dr. Ana Ruiz', b?.prescriber);
  check('label pharmacy', /CVS Pharmacy/.test(b?.pharmacy ?? ''), b?.pharmacy);
  check('label filled', b?.filled === '2026-01-15', b?.filled);
  check('label expires', b?.expires === '2027-01-15', b?.expires);
  check('label not expired', b && bottleAge(b, TODAY) === null);
}
{
  const label = `Walgreens
Rx 0012345-01
Lisinopril 10 mg tablet
Take one tablet daily
Qty 90
Fill Date 11/02/23
Exp 05/2025
Prescriber: Smith`;
  const b = parseLabelText(label);
  check('label2 drug', b?.drug === 'Lisinopril', b);
  check('label2 expires month-only', b?.expires === '2025-05-31', b?.expires);
  check('label2 filled 2-digit year', b?.filled === '2023-11-02', b?.filled);
  check('label2 expired', b && bottleAge(b, TODAY) === 'expired');
  check('label2 prescriber', b?.prescriber === 'Dr. Smith', b?.prescriber);
}
{
  check('old bottle (no expiry, filled 2024)', bottleAge({ filled: '2024-06-01' }, TODAY) === 'old');
  check('recent bottle', bottleAge({ filled: '2026-10-01' }, TODAY) === null);
  check('parseDate Jan 5, 2026', parseDate('Jan 5, 2026') === '2026-01-05');
  check('parseDate bad', parseDate('13/45/2026') === undefined);
  check('parseStrength 0.5MG/ML', parseStrength('0.5MG/ML') === '0.5 mg/ml', parseStrength('0.5MG/ML'));
  check('parseStrength 90 mcg', parseStrength('albuterol 90 mcg/act') === '90 mcg/act', parseStrength('albuterol 90 mcg/act'));
  check('cleanDrug', cleanDrug('METFORMIN HCL 500MG TAB') === 'Metformin Hcl', cleanDrug('METFORMIN HCL 500MG TAB'));
  check('parseMoney', parseMoney('$1,234.50') === 1234.5 && parseMoney('n/a') === undefined);
  const many = normalizeBottles({
    bottles: [
      { drug: 'LIPITOR 20MG', quantity: '30', expires: '03/2026' },
      { name: 'atorvastatin', strength: '20 mg', filled: '2026-11-01' },
      { drug: 'null' },
      { text: 'METFORMIN 500MG TAB\nTAKE 1 TABLET TWICE DAILY\nQTY 60' },
    ],
  });
  check('normalizeBottles count', many.length === 3, many);
  check('normalizeBottles brand strength', many[0].strength === '20 mg' && many[0].quantity === 30, many[0]);
  check('normalizeBottles expires month', many[0].expires === '2026-03-31', many[0].expires);
  check('normalizeBottles from text', many[2].drug === 'Metformin' && many[2].quantity === 60, many[2]);
}

/* ----------------------------- receipt parsing ----------------------------- */

{
  const receipt = `WALGREENS #4411
RX 1234567
ATORVASTATIN 20MG TAB  QTY 30
30 DAY SUPPLY
RETAIL PRICE      $87.99
INSURANCE SAVINGS $40.00
YOUR PRICE        $47.99
LISINOPRIL 10 MG TABLET #90
TOTAL 18.75
SUBTOTAL 66.74
TAX 0.00`;
  const r = parseReceiptText(receipt);
  check('receipt 2 items', r.length === 2, r);
  check('receipt item1', r[0]?.drug === 'Atorvastatin' && r[0].strength === '20 mg' && r[0].quantity === 30 && r[0].daysSupply === 30 && r[0].price === 47.99, r[0]);
  check('receipt item2', r[1]?.drug === 'Lisinopril' && r[1].quantity === 90 && r[1].price === 18.75, r[1]);
  const tag = parseReceiptText('Equate Ibuprofen 200 mg 100 tablets $8.97');
  check('shelf tag', tag.length === 1 && tag[0].drug === 'Equate Ibuprofen' && tag[0].quantity === 100 && tag[0].price === 8.97, tag);
  const fromAI = normalizeReceipt({ items: [{ drug: 'METFORMIN 500MG', quantity: 60, price: '$24.00' }], text: 'METFORMIN 500MG TAB QTY 60 DS 30\nYOUR PRICE $24.00' });
  check('normalizeReceipt merges text', fromAI[0]?.price === 24 && fromAI[0].daysSupply === 30 && fromAI[0].strength === '500 mg', fromAI);
  check('normalizeReceipt empty', normalizeReceipt(null).length === 0);
  check('yearly saving 30-day', yearlySaving(47.99, 10.5, 30) === 456, yearlySaving(47.99, 10.5, 30));
  check('yearly saving 90-day', yearlySaving(30, 10, 90) === 81, yearlySaving(30, 10, 90));
  check('no saving when cheaper is not cheaper', yearlySaving(9, 12) === 0);
}

/* ------------------------------- skin rules ------------------------------- */

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-13T12:00:00Z');
const C = (size: string, color = 'same', edges = 'same', shape = 'same') => normalizeCompare({ size, color, edges, shape });
const at = (daysAgo: number, extra: Partial<PhotoCheck> = {}): PhotoCheck => ({ at: NOW - daysAgo * DAY, ...extra });
{
  check('normalizeCompare cleans', JSON.stringify(normalizeCompare({ size: 'Larger', color: 'more red', edges: 'blurry', shape: 'x' })) === '{"size":"larger","color":"more_red","edges":"unclear","shape":"unclear"}');
  check('skin: one photo → watch', skinAdvice('mole', [at(0)], NOW).level === 'watch');
  check('skin: red streaks → urgent', skinAdvice('wound', [at(3), at(0, { streaks: true })], NOW).level === 'urgent');
  const sf = skinAdvice('wound', [at(3), at(0, { spreading: true, fever: true })], NOW);
  check('skin: spreading + fever → urgent', sf.level === 'urgent' && sf.reasons.includes('spreadFever'), sf);
  // S1: spreading redness alone, a fever with a wound, pus with worse pain, any bite, a diabetic foot wound.
  check('skin: spreading alone → urgent', skinAdvice('wound', [at(3), at(0, { spreading: true, compare: C('same') })], NOW).level === 'urgent');
  check('skin: fever with a wound → urgent', skinAdvice('wound', [at(3), at(0, { fever: true })], NOW).reasons.includes('woundFever'));
  check('skin: fever with a mole is not urgent', skinAdvice('mole', [at(30), at(0, { fever: true, compare: C('same') })], NOW).level !== 'urgent');
  check('skin: pus + worse pain → urgent', skinAdvice('rash', [at(3), at(0, { pus: true, painWorse: true })], NOW).reasons.includes('pusPain'));
  check('skin: pus alone is not urgent', skinAdvice('rash', [at(3), at(0, { pus: true, compare: C('same') })], NOW).level !== 'urgent');
  check('skin: any bite → urgent', skinAdvice('other', [at(0, { bite: true })], NOW).reasons.includes('bite'));
  check('skin: foot wound with diabetes → urgent', skinAdvice('wound', [at(0)], NOW, { foot: true, diabetes: true }).reasons.includes('diabeticFoot'));
  check('skin: foot wound without diabetes → not urgent', skinAdvice('wound', [at(0)], NOW, { foot: true, diabetes: false }).level !== 'urgent');
  // M8: a mole that got smaller is a size change (soon), never "healing"; a rash that's smaller heals.
  const moleSmaller = skinAdvice('mole', [at(30), at(0, { compare: C('smaller') })], NOW);
  check('skin: mole smaller → soon (size changed)', moleSmaller.level === 'soon' && moleSmaller.reasons.includes('growing'), moleSmaller);
  check('skin: other smaller → not healing', skinAdvice('other', [at(7), at(0, { compare: C('smaller') })], NOW).level !== 'healing');
  check('skin: rash smaller → healing', skinAdvice('rash', [at(3), at(0, { compare: C('smaller') })], NOW).level === 'healing');
  check('skin: r_growing says the size changed', skinCatalog.en.r_growing === 'The size changed.');
  check('skin: soonShare says not always', /don't always/.test(skinCatalog.en.soonShare));
  const grow = skinAdvice('rash', [at(6), at(3, { compare: C('larger') }), at(0, { compare: C('larger') })], NOW);
  check('skin: keeps growing → soon', grow.level === 'soon' && grow.reasons.includes('growing'), grow);
  check('skin: rash larger once → watch', skinAdvice('rash', [at(3), at(0, { compare: C('larger') })], NOW).level === 'watch');
  check('skin: mole larger once → soon', skinAdvice('mole', [at(30), at(0, { compare: C('larger') })], NOW).reasons.includes('growing'));
  check('skin: mole darker → color', skinAdvice('mole', [at(30), at(0, { compare: C('same', 'darker') })], NOW).reasons.includes('color'));
  check('skin: wound less red is fine', skinAdvice('wound', [at(3), at(0, { compare: C('smaller', 'less_red') })], NOW).level === 'healing');
  check('skin: edges less clear → shape', skinAdvice('mole', [at(30), at(0, { compare: C('same', 'same', 'less_clear') })], NOW).reasons.includes('shape'));
  check('skin: bleeds → soon', skinAdvice('mole', [at(30), at(0, { bled: true, compare: C('same') })], NOW).reasons.includes('bleeds'));
  const stuck = skinAdvice('wound', [at(15), at(12, { compare: C('smaller') }), at(6, { compare: C('same') }), at(0, { compare: C('same') })], NOW);
  check('skin: wound no improvement after 2 weeks → soon', stuck.level === 'soon' && stuck.reasons.includes('noImprove'), stuck);
  const healing = skinAdvice('wound', [at(15), at(3, { compare: C('smaller') }), at(0, { compare: C('smaller') })], NOW);
  check('skin: wound still shrinking at 2 weeks → healing', healing.level === 'healing', healing);
  check('skin: young wound not judged on 2 weeks', !skinAdvice('wound', [at(5), at(0, { compare: C('same') })], NOW).reasons.includes('noImprove'));
  check('retake wound 3 days', nextRetake('wound', NOW) === NOW + 3 * DAY);
  check('retake mole 30 days', nextRetake('mole', NOW) === NOW + 30 * DAY);
  const words = compareWords(C('smaller', 'less_red'), 'wound');
  check('words: healing smaller', words.includes('w_healingSmaller') && words.includes('w_lessRed'), words);
}

/* ----------------------- words exist in all three languages ----------------------- */

const cats = { cabinet: cabinetCatalog, receipt: receiptCatalog, skin: skinCatalog, vitals: vitalsCatalog } as Record<string, { en: Record<string, string>; es: Record<string, string>; ht: Record<string, string> }>;
for (const [name, cat] of Object.entries(cats)) {
  const missing = Object.keys(cat.en).filter((k) => !cat.es[k] || !cat.ht[k]);
  check(`i18n ${name}: es and ht complete`, !missing.length, missing);
}
for (const w of ['w_larger', 'w_smaller', 'w_healingSmaller', 'w_moreRed', 'w_lessRed', 'w_darker', 'w_lighter', 'w_colorChanged', 'w_edgesLess', 'w_edgesClearer', 'w_shapeChanged', 'w_same', 'w_unclear'])
  check(`skin word ${w}`, !!skinCatalog.en[w as keyof typeof skinCatalog.en]);
// The AI's words never name a condition: none of the shown phrases do either.
const CONDITION = /\b(cancer|melanoma|infection|infected|cellulitis|eczema|psoriasis|carcinoma|tumou?r|abscess|ringworm|shingles)\b/i;
check('skin words never name a condition', !Object.values(skinCatalog.en).some((s) => CONDITION.test(s) && !/never names?/i.test(s)), Object.values(skinCatalog.en).filter((s) => CONDITION.test(s)));

console.log(`${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
