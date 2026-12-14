/** Self-test for lib/va.ts (veterans who use the VA). Synthetic data only. Run: bun scripts/va-selftest.ts */
import { formatProfile } from '@/lib/ai-profile';
import { CATALOGS } from '@/i18n';
import {
  VA_CHECKED,
  VA_CRISIS,
  VA_EMERGENCY_NOTIFY_HOURS,
  VA_INSURANCE_LABEL,
  VA_LABS_NO_COPAY,
  VA_LINKS,
  VA_RX_COPAYS,
  VA_URGENT,
  isVeteran,
  mentionsVA,
  vaAiRule,
  vaMonthRange,
} from '@/lib/va';

declare const process: { exit(code: number): never };

let pass = 0,
  fail = 0;
const check = (name: string, ok: boolean) => (ok ? pass++ : (fail++, console.log('✗', name)));

/* ------------------------------ isVeteran ------------------------------ */
check('va coverage is a veteran', isVeteran(['va']));
check('va among others', isVeteran(['medicare', 'va']));
check('case and spaces', isVeteran([' VA ']));
check('tricare is not VA', !isVeteran(['tricare']));
check('none', !isVeteran(['none', 'medicaid']));
check('empty', !isVeteran([]) && !isVeteran(null) && !isVeteran(undefined) && !isVeteran([null, undefined]));

/* ------------------------------ mentionsVA (saved insurance facts) ------------------------------ */
for (const s of ['VA', 'VA health care', 'I get my care through the VA', 'I am a veteran', 'Veterans Affairs', 'uses the VA pharmacy', 'soy veterano', 'mwen se veteran'])
  check(`mentions VA: ${s}`, mentionsVA(s));
for (const s of ['', 'Medicaid', 'VA Medicaid', 'Virginia marketplace plan', 'Medicare Advantage', 'no insurance', 'lives in VA Beach'])
  check(`not VA: ${s}`, !mentionsVA(s));

/* ------------------------------ facts (checked on VA.gov 2026-12-14) ------------------------------ */
check('checked date', VA_CHECKED === '2026-12-14');
check('tier 1 $5 / $10 / $15', VA_RX_COPAYS.tiers[1].d30 === 5 && VA_RX_COPAYS.tiers[1].d60 === 10 && VA_RX_COPAYS.tiers[1].d90 === 15);
check('tier 2 $8 / $16 / $24', VA_RX_COPAYS.tiers[2].d30 === 8 && VA_RX_COPAYS.tiers[2].d90 === 24);
check('tier 3 $11 / $22 / $33', VA_RX_COPAYS.tiers[3].d30 === 11 && VA_RX_COPAYS.tiers[3].d90 === 33);
check('tier 0 free', VA_RX_COPAYS.tiers[0].d30 === 0 && VA_RX_COPAYS.tiers[0].d90 === 0);
check('every tier: 60 days = 2x, 90 days = 3x', Object.values(VA_RX_COPAYS.tiers).every((x) => x.d60 === 2 * x.d30 && x.d90 === 3 * x.d30));
check('year cap $700', VA_RX_COPAYS.yearCap === 700);
const r = vaMonthRange();
check('30-day range $5 to $11', r.low === 5 && r.high === 11);
check('urgent care: 3 free visits then $30', VA_URGENT.freeVisits === 3 && VA_URGENT.copay === 30 && VA_URGENT.pastCareMonths === 24);
check('emergency: tell VA within 72 hours', VA_EMERGENCY_NOTIFY_HOURS === 72);
check('labs have no copay', VA_LABS_NO_COPAY === true);
check('crisis line: 988 then 1, text 838255', VA_CRISIS.call === 'tel:988' && VA_CRISIS.press === '1' && VA_CRISIS.text === 'sms:838255' && VA_CRISIS.textNumber === '838255');
check('every link is https on an official site', Object.values(VA_LINKS).every((u) => /^https:\/\/(www\.va\.gov|mobile\.va\.gov|www\.veteranscrisisline\.net)\//.test(u)));

/* ------------------------------ the AI rule ------------------------------ */
const rule = vaAiRule([VA_INSURANCE_LABEL]);
check('rule for VA label', !!rule && /VA pharmacy/.test(rule) && /988, press 1/.test(rule) && /\$5-\$11/.test(rule) && /urgent care/.test(rule) && /care team/.test(rule));
check('rule is short (fits the phone prompt)', !!rule && rule.length <= 240);
check('rule from a saved fact', !!vaAiRule(['through work', 'I use the VA']));
check('no rule without VA', vaAiRule(['Medicaid']) === null && vaAiRule([]) === null && vaAiRule(undefined) === null);
const withVA = formatProfile({ name: 'Carlos Test', insurance: [VA_INSURANCE_LABEL], meds: ['metformin'] });
check('profile names VA coverage', withVA.includes(`Insurance: ${VA_INSURANCE_LABEL}`));
check('profile adds the VA rule', withVA.includes('VA user: before cash prices'));
check('no VA rule for others', !formatProfile({ insurance: ['none (uninsured)'] }).includes('VA user'));

/* ------------------------------ words ------------------------------ */
const en = CATALOGS.va.en as Record<string, string>;
const es = CATALOGS.va.es as Record<string, string | undefined>;
const ht = CATALOGS.va.ht as Record<string, string | undefined>;
const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
for (const k of Object.keys(en)) {
  check(`es has ${k}`, !!es[k] && holes(es[k]!) === holes(en[k]));
  check(`ht has ${k}`, !!ht[k] && holes(ht[k]!) === holes(en[k]));
}
for (const k of ['crisisCall', 'sheetRowSub']) for (const [l, m] of [['en', en], ['es', es], ['ht', ht]] as const) check(`${l} ${k} keeps 988 and 1`, /988/.test(m[k] ?? '') && /\b1\b/.test(m[k] ?? ''));
for (const [l, m] of [['en', en], ['es', es], ['ht', ht]] as const) check(`${l} text number`, (m.crisisText ?? '').includes('838255'));

console.log(`va-selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
