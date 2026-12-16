// Self-test for src/lib/risk/prevent.ts (AHA PREVENT equations). Run: bun scripts/prevent-selftest.ts
// Expected values come from the unit tests of the R package preventr 0.12.2 (tests/testthat/test-estimate_risk.R
// and tests/testthat/_snaps/estimate_risk.md, github.com/martingmayer/preventr), which already include the
// 2026-10-14 HbA1c erratum. preventr rounds half up to 3 decimals; so do we. See docs/architecture/prevent.md.
import {
  HYPERTENSION_TOTAL_CVD_THRESHOLD,
  MG_DL_TO_MMOL_L,
  ascvdCategory,
  computePrevent,
  roundRisk,
  totalCvdCategory,
  type PreventInput,
} from '../src/lib/risk/prevent';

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

// preventr's test person (R/helpers_test.R, estimate_risk_partial defaults).
const BASE: PreventInput = {
  age: 50, sex: 'female', sbp: 160, bpTreated: true, totalChol: 200, hdl: 45, onStatin: false,
  diabetes: true, currentSmoker: false, egfr: 90, bmi: 35,
};

type Triple = [number, number, number]; // total CVD, ASCVD, HF
const check = (name: string, input: PreventInput, variant: string, ten: Triple, thirty: Triple | null) => {
  const r = computePrevent(input);
  ok(r.variant === variant, `${name}: variant ${variant} (got ${r.variant})`);
  const got10: Triple = [r.tenYear.cvd, r.tenYear.ascvd, r.tenYear.hf].map((v) => (v == null ? NaN : roundRisk(v))) as Triple;
  ten.forEach((e, i) => ok(got10[i] === e, `${name}: 10-yr ${['CVD', 'ASCVD', 'HF'][i]} ${e} (got ${got10[i]})`));
  if (thirty) {
    const got30: Triple = [r.thirtyYear.cvd, r.thirtyYear.ascvd, r.thirtyYear.hf].map((v) => (v == null ? NaN : roundRisk(v))) as Triple;
    thirty.forEach((e, i) => ok(got30[i] === e, `${name}: 30-yr ${['CVD', 'ASCVD', 'HF'][i]} ${e} (got ${got30[i]})`));
  } else {
    ok(r.thirtyYear.cvd === null && r.thirtyYear.ascvd === null && r.thirtyYear.hf === null, `${name}: no 30-yr above age 59`);
  }
};

// --- Published vectors: preventr named tests (10 + 30 year, both sexes, all five variants) ---
// ZIP 14738 in preventr's SDI table is decile 3; ZIP 49507 is decile 10.
const F = BASE;
const M: PreventInput = { ...BASE, sex: 'male' };
check('female base', F, 'base', [0.147, 0.092, 0.081], [0.53, 0.354, 0.39]);
check('female hba1c 9.2', { ...F, hba1c: 9.2 }, 'hba1c', [0.181, 0.112, 0.106], [0.557, 0.378, 0.433]);
check('female uacr 92', { ...F, uacr: 92 }, 'uacr', [0.181, 0.111, 0.105], [0.565, 0.381, 0.437]);
check('female sdi 3', { ...F, sdiDecile: 3 }, 'sdi', [0.127, 0.08, 0.07], [0.485, 0.322, 0.358]);
check('female full', { ...F, hba1c: 9.2, uacr: 92, sdiDecile: 3 }, 'full', [0.181, 0.112, 0.108], [0.539, 0.367, 0.42]);
check('male base', M, 'base', [0.163, 0.102, 0.106], [0.514, 0.349, 0.424]);
check('male hba1c 9.2', { ...M, hba1c: 9.2 }, 'hba1c', [0.185, 0.117, 0.124], [0.525, 0.36, 0.442]);
check('male uacr 92', { ...M, uacr: 92 }, 'uacr', [0.195, 0.123, 0.13], [0.535, 0.368, 0.448]);
check('male sdi 3', { ...M, sdiDecile: 3 }, 'sdi', [0.143, 0.088, 0.089], [0.48, 0.317, 0.384]);
check('male full', { ...M, hba1c: 9.2, uacr: 92, sdiDecile: 3 }, 'full', [0.185, 0.115, 0.12], [0.509, 0.345, 0.42]);

// --- preventr snapshot vectors (shown as % to 1 decimal = 3 decimals as a probability) ---
const older = { age: 75, onStatin: true, diabetes: false, currentSmoker: true, hba1c: 7.5, uacr: 40, sdiDecile: 10 };
check('female 75 full, no DM, smoker, statin', { ...F, ...older }, 'full', [0.356, 0.22, 0.302], null);
check('male 75 full, no DM, smoker, statin', { ...M, ...older }, 'full', [0.4, 0.259, 0.351], null);
check('female 67 hba1c 9', { ...F, age: 67, hba1c: 9 }, 'hba1c', [0.287, 0.176, 0.199], null);
check('male 67 hba1c 9', { ...M, age: 67, hba1c: 9 }, 'hba1c', [0.307, 0.202, 0.236], null);
check('female 67 statin uacr 1000', { ...F, age: 67, onStatin: true, uacr: 1000 }, 'uacr', [0.353, 0.222, 0.289], null);
check('male 67 statin uacr 1000', { ...M, age: 67, onStatin: true, uacr: 1000 }, 'uacr', [0.398, 0.26, 0.349], null);

// --- Units: mmol/L gives the same answer as mg/dL ---
ok(MG_DL_TO_MMOL_L === 0.02586, 'conversion factor is the authors\' 0.02586');
const mg = computePrevent({ ...F, hba1c: 9.2, uacr: 92, sdiDecile: 3 });
const mmol = computePrevent({ ...F, hba1c: 9.2, uacr: 92, sdiDecile: 3, cholUnit: 'mmol/L', totalChol: 200 * MG_DL_TO_MMOL_L, hdl: 45 * MG_DL_TO_MMOL_L });
ok(Math.abs((mg.tenYear.cvd as number) - (mmol.tenYear.cvd as number)) < 1e-12, 'mmol/L path matches mg/dL (10-yr CVD)');
ok(Math.abs((mg.thirtyYear.ascvd as number) - (mmol.thirtyYear.ascvd as number)) < 1e-12, 'mmol/L path matches mg/dL (30-yr ASCVD)');
const mmolRounded = computePrevent({ ...M, cholUnit: 'mmol/L', totalChol: 5.17, hdl: 1.16 });
ok(roundRisk(mmolRounded.tenYear.cvd as number) === 0.163, `mmol/L rounded lab values (5.17/1.16) still give 0.163 (got ${roundRisk(mmolRounded.tenYear.cvd as number)})`);
const mmolOut = computePrevent({ ...F, cholUnit: 'mmol/L', totalChol: 9 });
ok(mmolOut.tenYear.cvd === null && mmolOut.warnings.some((w) => w.input === 'totalChol'), 'mmol/L total cholesterol 9 is out of range 3.36-8.28');

// --- Edge cases ---
const young = computePrevent({ ...F, age: 29 });
ok(young.risks.every((r) => r.risk === null && /30-79/.test(r.reason ?? '')), 'age 29: every risk null with reason');
ok(young.warnings.some((w) => w.input === 'age'), 'age 29: age warning');
const old = computePrevent({ ...F, age: 80 });
ok(old.risks.every((r) => r.risk === null), 'age 80: every risk null');
const noAge = computePrevent({ ...F, age: null });
ok(noAge.missing.includes('age') && noAge.tenYear.cvd === null, 'no age: missing lists age');

const sixty = computePrevent({ ...F, age: 60 });
ok(sixty.tenYear.cvd !== null && sixty.thirtyYear.cvd === null && /30-59/.test(sixty.risks[3].reason ?? ''), 'age 60: 10-yr yes, 30-yr null with reason');
ok(sixty.missing.length === 0, 'age 60: nothing missing');
const fiftyNine = computePrevent({ ...F, age: 59 });
ok(fiftyNine.thirtyYear.cvd !== null, 'age 59: 30-yr computed');

const noEgfr = computePrevent({ ...F, egfr: undefined });
ok(noEgfr.risks.every((r) => r.risk === null), 'no eGFR: nothing computable');
ok(noEgfr.missing.length === 1 && noEgfr.missing[0] === 'egfr', `no eGFR: missing = [egfr] (got ${noEgfr.missing.join(',')})`);
ok(/egfr/.test(noEgfr.risks[0].reason ?? ''), 'no eGFR: reason names egfr');

const noBmi = computePrevent({ ...F, bmi: null });
ok(noBmi.tenYear.hf === null && roundRisk(noBmi.tenYear.cvd as number) === 0.147, 'no BMI: HF null, total CVD still 0.147');
ok(noBmi.missing.join() === 'bmi', 'no BMI: missing = [bmi]');

const noLipids = computePrevent({ ...F, totalChol: null, hdl: null });
ok(noLipids.tenYear.cvd === null && noLipids.tenYear.ascvd === null && roundRisk(noLipids.tenYear.hf as number) === 0.081, 'no lipids: CVD/ASCVD null, HF still 0.081');
ok(noLipids.missing.join() === 'totalChol,hdl', `no lipids: missing = totalChol, hdl (got ${noLipids.missing.join(',')})`);

const empty = computePrevent({});
ok(empty.missing.join() === 'age,sex,sbp,egfr,diabetes,currentSmoker,bpTreated,totalChol,hdl,onStatin,bmi', `empty input: missing lists every required input (got ${empty.missing.join(',')})`);
ok(empty.optionalMissing.join() === 'uacr,hba1c,sdiDecile', 'empty input: optional UACR, HbA1c, SDI listed');

// Out of range: blocked by default, clamped on request (AHA FAQ: closest in-range value).
const highSbp = computePrevent({ ...F, sbp: 210 });
ok(highSbp.risks.every((r) => r.risk === null) && highSbp.warnings.some((w) => w.input === 'sbp'), 'SBP 210: no estimate, warning');
ok(highSbp.missing.length === 0, 'SBP 210: not listed as missing (it is a range problem, not a missing test)');
const clamped = computePrevent({ ...F, sbp: 210 }, { clampToRange: true });
const at200 = computePrevent({ ...F, sbp: 200 });
ok(clamped.tenYear.cvd === at200.tenYear.cvd && clamped.warnings.some((w) => w.input === 'sbp' && /used 200/.test(w.message)), 'SBP 210 clamped: same as 200, with warning');
const bmi45 = computePrevent({ ...F, bmi: 45 });
ok(bmi45.tenYear.hf === null && bmi45.tenYear.cvd !== null, 'BMI 45: HF blocked only');
const youngClamp = computePrevent({ ...F, age: 25 }, { clampToRange: true });
ok(youngClamp.tenYear.cvd === null, 'age is never clamped');

// Invalid optional input is dropped, not fatal.
const badA1c = computePrevent({ ...F, hba1c: 20 });
ok(badA1c.variant === 'base' && roundRisk(badA1c.tenYear.cvd as number) === 0.147 && badA1c.warnings.some((w) => w.input === 'hba1c'), 'HbA1c 20: ignored, base model, warning');
const badSdi = computePrevent({ ...F, sdiDecile: 11, uacr: 92 });
ok(badSdi.variant === 'uacr', 'SDI 11 ignored: UACR model used');
const tinyUacr = computePrevent({ ...F, uacr: 0 });
const uacrFloor = computePrevent({ ...F, uacr: 0.1 });
ok(tinyUacr.tenYear.cvd === uacrFloor.tenYear.cvd, 'UACR 0 is floored to 0.1 (authors\' adjust())');
const forced = computePrevent({ ...F, uacr: 92 }, { variant: 'full' });
ok(forced.variant === 'full' && forced.tenYear.cvd !== null, 'variant can be forced');

// Monotonic sanity: smoking raises risk.
ok((computePrevent({ ...F, currentSmoker: true }).tenYear.cvd as number) > (computePrevent(F).tenYear.cvd as number), 'smoking raises 10-yr CVD');

// --- Categories ---
ok(totalCvdCategory(0.049) === 'low' && totalCvdCategory(0.05) === 'borderline' && totalCvdCategory(0.0749) === 'borderline', 'total CVD: 5% boundary');
ok(totalCvdCategory(0.075) === 'intermediate' && totalCvdCategory(0.1999) === 'intermediate' && totalCvdCategory(0.2) === 'high', 'total CVD: 7.5% and 20% boundaries');
ok(ascvdCategory(0.029) === 'low' && ascvdCategory(0.03) === 'borderline' && ascvdCategory(0.05) === 'intermediate' && ascvdCategory(0.1) === 'high', 'ASCVD: 3/5/10% boundaries');
ok(HYPERTENSION_TOTAL_CVD_THRESHOLD === 0.075, 'hypertension threshold 7.5%');
ok(roundRisk(0.1465) === 0.147 && roundRisk(0.0805) === 0.081, 'round half up');

console.log(`${fail ? '✗' : '✓'} prevent: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
