/**
 * Build 30, track 3: lab and prevention words (rows 12–15). Pure: no phone needed.
 * - MedlinePlus Connect: only a clean code and the language are sent; parsing; private codes.
 * - NLM Clinical Tables: only the letters typed are sent, never private names; parsing.
 * - MyHealthfinder: only age, sex and language; parsing; home-test links; private topics.
 * - USPSTF: no key → nothing; the key never shows in errors; only grade A and B.
 * - The weekly review's prescriptive step, the AI tools (source and date), i18n coverage.
 * Run: bun scripts/build30-labs-selftest.ts        (add --live to also call the real services)
 */
import { HOME_TESTS } from '@/data/home-tests';
import { LAB_TESTS } from '@/data/lab-catalog';
import { getLabTest } from '@/data/lab-tests';
import labwords from '@/i18n/labwords';
import tools from '@/i18n/tools';
import { FEATURES } from '@/lib/features';
import {
  CATALOG_LOINC,
  MONTH_MS,
  ORDERABLE_LOINC,
  SOURCES,
  TOPIC_TESTS,
  cite,
  cleanCode,
  forAI,
  healthfinderKey,
  healthfinderUrl,
  htmlToText,
  isFresh,
  isSensitiveCode,
  loincFor,
  medlineKey,
  medlineUrl,
  pageLang,
  parseHealthfinder,
  parseMedline,
  parseSuggest,
  parseUspstf,
  redactKey,
  shortSummary,
  suggestQuery,
  suggestUrl,
  uspstfUrl,
  validKey,
} from '@/lib/lab-words-core';
import { buildWeeklyReview, WEEK_MS, type WeeklyInput } from '@/lib/weekly-review';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require('node:fs') as { readFileSync: (f: string, enc: 'utf8') => string };

let fails = 0;
let passes = 0;
const check = (name: string, ok: unknown, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  if (!ok) console.log(`FAIL ${name}${got === undefined ? '' : ` → ${JSON.stringify(got)}`}`);
};
const qs = (url: string) => Object.fromEntries(new URL(url).searchParams.entries());

/* ---------------------------------- 1. MedlinePlus Connect ---------------------------------- */
{
  check('LOINC accepted', cleanCode({ system: 'loinc', code: ' 4548-4 ' })?.code === '4548-4');
  check('ICD-10 accepted (upper-cased)', cleanCode({ system: 'icd10', code: 'e11.9' })?.code === 'E11.9');
  for (const bad of ['Maria Lopez', 'hemoglobin a1c', '4548-4; DROP', 'E11.9 diabetes', '', '12345678-9'])
    check(`not a code is never sent: ${bad}`, !cleanCode({ system: 'loinc', code: bad }) && !cleanCode({ system: 'icd10', code: bad }) && !medlineUrl({ system: 'loinc', code: bad }, 'en'));

  const en = medlineUrl({ system: 'loinc', code: '4548-4' }, 'en')!;
  const q = qs(en);
  check('MedlinePlus host', en.startsWith('https://connect.medlineplus.gov/service?'));
  check('only code system, code and format are sent (English)', Object.keys(q).sort().join(',') === 'knowledgeResponseType,mainSearchCriteria.v.c,mainSearchCriteria.v.cs', q);
  check('LOINC code system OID', q['mainSearchCriteria.v.cs'] === '2.16.840.1.113883.6.1');
  const es = qs(medlineUrl({ system: 'icd10', code: 'E11.9' }, 'es-US')!);
  check('Spanish asks for Spanish', es['informationRecipient.languageCode.c'] === 'es');
  check('ICD-10-CM code system OID', es['mainSearchCriteria.v.cs'] === '2.16.840.1.113883.6.90');
  check('Haitian Creole falls back to English pages', pageLang('ht') === 'en' && !qs(medlineUrl({ system: 'loinc', code: '718-7' }, 'ht')!)['informationRecipient.languageCode.c']);
  check('cache key per code and language', medlineKey({ system: 'loinc', code: '4548-4' }, 'es') === 'hsl-mlc:loinc:4548-4:es' && medlineKey({ system: 'loinc', code: '4548-4' }, 'fr') === 'hsl-mlc:loinc:4548-4:en');

  // Shape recorded from connect.medlineplus.gov on 2026-12-13 (trimmed).
  const fixture = {
    feed: {
      entry: [
        {
          title: { _value: 'Hemoglobin A1C (HbA1c) Test', type: 'text' },
          link: [{ href: 'https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/?utm_source=mplusconnect&utm_medium=service', rel: 'alternate' }],
          summary: { type: 'html', _value: '<h2>What is a hemoglobin A1C test?</h2>\n<p>A hemoglobin A1C (HbA1c) test measures the amount of blood sugar (glucose) attached to hemoglobin.</p><ul><li>Diabetes</li><li>Prediabetes &amp; more</li></ul>' },
        },
        { title: { _value: 'Evil' }, link: [{ href: 'https://example.com/phish' }], summary: { _value: 'x' } },
      ],
    },
  };
  const pages = parseMedline(fixture);
  check('MedlinePlus page parsed', pages.length === 1 && pages[0].title === 'Hemoglobin A1C (HbA1c) Test', pages);
  check('tracking removed from link', pages[0]?.url === 'https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/', pages[0]?.url);
  check('only medlineplus.gov links kept', pages.every((p) => p.url.includes('medlineplus.gov')));
  check('HTML to plain lines', pages[0]?.summary.includes('• Prediabetes & more') && !pages[0]?.summary.includes('<'), pages[0]?.summary);
  check('no entries → no pages', parseMedline({ feed: {} }).length === 0 && parseMedline(null).length === 0);
  check('entities decoded', htmlToText('a &lt; b &#233; &#x41;') === 'a < b é A');
  check('short summary is short', shortSummary('x'.repeat(2000)).length <= 420);
  check('short summary ends at a sentence', shortSummary(`${'A long sentence here. '.repeat(30)}`).endsWith('here.'), shortSummary(`${'A long sentence here. '.repeat(30)}`).slice(-30));

  // The catalog's LOINC map.
  const ids = new Set(LAB_TESTS.map((t) => t.id));
  check('every mapped catalog id exists', Object.keys(CATALOG_LOINC).every((id) => ids.has(id)), Object.keys(CATALOG_LOINC).filter((id) => !ids.has(id)));
  check('every mapped code is a LOINC code', Object.values(CATALOG_LOINC).every((c) => !!cleanCode({ system: 'loinc', code: c })));
  check('most catalog tests have a code', Object.keys(CATALOG_LOINC).length >= LAB_TESTS.length - 5, LAB_TESTS.filter((t) => !CATALOG_LOINC[t.id]).map((t) => t.id));
  for (const t of LAB_TESTS.filter((x) => x.sensitive && CATALOG_LOINC[x.id])) check(`private catalog test has a private code: ${t.id}`, isSensitiveCode(loincFor(t.id)));
  check('A1c is not private', !isSensitiveCode({ system: 'loinc', code: '4548-4' }));
  check('HIV (B20), pregnancy (Z33.1), STI (A54.9), opioid use (F11.20) codes are private', ['B20', 'Z33.1', 'A54.9', 'F11.20'].every((c) => isSensitiveCode({ system: 'icd10', code: c })));
  check('diabetes (E11.9) and high blood pressure (I10) are not private', !isSensitiveCode({ system: 'icd10', code: 'E11.9' }) && !isSensitiveCode({ system: 'icd10', code: 'I10' }));
  check('orderable tests exist', Object.keys(ORDERABLE_LOINC).every((id) => !!getLabTest(id as never)), Object.keys(ORDERABLE_LOINC));
}

/* ---------------------------------- 2. Clinical Tables autocomplete ---------------------------------- */
{
  check('two letters are enough', suggestQuery('di') === 'di');
  check('one letter is not sent', suggestQuery('d') === null);
  for (const priv of ['hiv', 'HIV test', 'pregnancy', 'embarazo', 'chlamydia', 'Truvada', 'suboxone', 'drug screen', 'gwoses'])
    check(`private words are never sent: ${priv}`, suggestQuery(priv) === null);
  check('long numbers (dates, phones, IDs) are never sent', suggestQuery('born 1974') === null && suggestQuery('305 555 1234') === null);
  check('symbols stripped', suggestQuery('<script>diab') === 'script diab');
  const u = suggestUrl('condition', 'diab');
  check('condition URL carries only the letters', u.startsWith('https://clinicaltables.nlm.nih.gov/api/conditions/v3/search?') && qs(u).terms === 'diab');
  check('lab URL asks LOINC', suggestUrl('lab', 'a1c').includes('/loinc_items/') && qs(suggestUrl('lab', 'a1c')).terms === 'a1c');
  check('medicine URL asks RxTerms', suggestUrl('medicine', 'metfo').includes('/rxterms/'));

  // Answers recorded from clinicaltables.nlm.nih.gov on 2026-12-13 (trimmed), plus a private row.
  const cond = parseSuggest('condition', [
    23,
    ['3247', '2143', '9999'],
    { icd10cm_codes: ['E11.319', 'E11.9', 'B20'] },
    [['Retinopathy - diabetic'], ['Diabetes mellitus (DM)'], ['AIDS-related wasting']],
  ]);
  check('conditions parsed with ICD-10', cond.length === 2 && cond[1].label === 'Diabetes mellitus (DM)' && cond[1].icd10 === 'E11.9', cond);
  check('private conditions dropped by code', !cond.some((x) => x.icd10 === 'B20'));
  const lab = parseSuggest('lab', [12, ['4548-4', '56888-1'], { LOINC_NUM: ['4548-4', '56888-1'] }, [['Hemoglobin A1c/Hemoglobin.total in Blood'], ['HIV 1+2 Ab+HIV1 p24 Ag [Presence]']]]);
  check('lab parsed with LOINC; private dropped', lab.length === 1 && lab[0].loinc === '4548-4', lab);
  const med = parseSuggest('medicine', [20, ['metFORMIN (Oral Pill)', 'Truvada (Oral Pill)'], { RXCUIS: [['861007', '861021'], ['403875']] }, [['metFORMIN (Oral Pill)'], ['Truvada (Oral Pill)']]]);
  check('medicine parsed with RxCUI; private dropped', med.length === 1 && med[0].rxcui === '861007', med);
  check('bad answers give nothing', parseSuggest('lab', { error: 1 }).length === 0 && parseSuggest('condition', null).length === 0);
}

/* ---------------------------------- 3. MyHealthfinder ---------------------------------- */
{
  const u = healthfinderUrl(50.7, 'F', 'es-MX')!;
  check('only age, sex and language are sent', Object.keys(qs(u)).sort().join(',') === 'age,lang,sex' && qs(u).age === '50' && qs(u).sex === 'female' && qs(u).lang === 'es', qs(u));
  check('MyHealthfinder host', u.startsWith('https://odphp.health.gov/myhealthfinder/api/'));
  check('no age or sex → no request', !healthfinderUrl(NaN, 'F', 'en') && !healthfinderUrl(40, '' as never, 'en') && !healthfinderUrl(200, 'M', 'en'));
  check('cache key', healthfinderKey(50, 'F', 'ht') === 'hsl-hf:50:F:en');

  const fx = {
    Result: {
      MyHFHeading: 'Here are important ways for a woman age 50 to stay healthy.',
      Resources: {
        All: {
          Resource: [
            { Id: '533', MyHFTitle: 'Blood pressure screening', MyHFCategory: 'Screenings/visits/vaccines', Categories: 'Doctor Visits', AccessibleVersion: 'https://odphp.health.gov/myhealthfinder/doctor-visits/screening-tests/get-your-blood-pressure-checked' },
            { Id: '538', MyHFTitle: 'Colorectal cancer screening ', MyHFCategory: 'Screenings/visits/vaccines', Categories: 'Cancer', AccessibleVersion: 'https://odphp.health.gov/myhealthfinder/doctor-visits/screening-tests/get-screened-colorectal-cancer' },
            { Id: '30564', MyHFTitle: 'HIV testing ', MyHFCategory: 'Screenings/visits/vaccines', Categories: 'HIV and Other STDs', AccessibleVersion: 'https://odphp.health.gov/myhealthfinder/topics/hiv' },
            { Id: '30536', MyHFTitle: 'Type 2 diabetes ', MyHFCategory: 'At risk for', Categories: 'Diabetes', AccessibleVersion: 'https://odphp.health.gov/myhealthfinder/topics/diabetes' },
            { Id: '999', MyHFTitle: 'Bad link', MyHFCategory: 'Screenings/visits/vaccines', AccessibleVersion: 'https://evil.example.com/' },
          ],
        },
      },
    },
  };
  const { heading, items } = parseHealthfinder(fx);
  check('heading parsed', heading.startsWith('Here are important ways'));
  check('items parsed, bad links dropped', items.length === 4 && !items.some((x) => x.id === '999'), items.map((x) => x.id));
  check('kinds', items.find((x) => x.id === '533')?.kind === 'screening' && items.find((x) => x.id === '30536')?.kind === 'risk');
  check('colon screening links the FIT home test', items.find((x) => x.id === '538')?.homeTest === 'fit');
  check('HIV testing is private', items.find((x) => x.id === '30564')?.sensitive === true);
  check('blood pressure is not private', items.find((x) => x.id === '533')?.sensitive === false);
  check('titles trimmed', items.find((x) => x.id === '538')?.title === 'Colorectal cancer screening');
  check('every linked home test exists', Object.values(TOPIC_TESTS).every((x) => !x.homeTest || HOME_TESTS.some((h) => h.id === x.homeTest)));
  check('every linked lab test exists', Object.values(TOPIC_TESTS).every((x) => !x.labTest || !!getLabTest(x.labTest as never)));
  check('cloud AI never gets private topics', forAI(items, true).every((x) => !x.sensitive) && forAI(items, false).length === items.length);

  const now = Date.parse('2026-12-13T12:00:00Z');
  check('fresh within a month', isFresh({ at: now - 10 * 86_400_000, data: 1 }, now, MONTH_MS));
  check('stale after a month', !isFresh({ at: now - 31 * 86_400_000, data: 1 }, now, MONTH_MS));
  check('forever cache stays fresh', isFresh({ at: 0, data: 1 }, now, null));
  check('nothing cached is not fresh', !isFresh(null, now, MONTH_MS));
}

/* ---------------------------------- 4. USPSTF (optional key) ---------------------------------- */
{
  check('no key → no request', uspstfUrl('', { age: 50, sex: 'F' }) === null && uspstfUrl('short', { age: 50, sex: 'F' }) === null && !validKey(null));
  const u = uspstfUrl('abcDEF123456', { age: 50, sex: 'M', tobacco: true })!;
  check('sends key, age, sex, tobacco only', Object.keys(qs(u)).sort().join(',') === 'age,key,sex,tobacco' && qs(u).sex === 'Male' && qs(u).tobacco === 'Y', qs(u));
  check('pregnancy is not sent unless asked', !('pregnant' in qs(u)));
  check('key never in a message', !redactKey(`fetch failed ${u}`).includes('abcDEF123456'));
  check('the "no key" reply gives nothing', parseUspstf({ apiKeyWarning: '! needs a key', specificRecommendations: [{ title: '! Starting 2021', grade: 'A' }] }).length === 0);
  const recs = parseUspstf({ specificRecommendations: [
    { title: 'Colorectal Cancer: Screening -- Adults aged 50 to 75 years', grade: 'A', text: '<p>The USPSTF recommends screening…</p>', servFreq: 'See text' },
    { title: 'Something with grade C', grade: 'C', text: 'x' },
    { title: 'Insufficient', grade: 'I', text: 'x' },
  ] });
  check('only grade A and B kept', recs.length === 1 && recs[0].grade === 'A' && recs[0].text.startsWith('The USPSTF'), recs);
  // No key may ever be written in the app's code.
  for (const f of ['src/lib/lab-words.ts', 'src/lib/lab-words-core.ts', 'src/app/(home)/tools/prevention.tsx', 'src/lib/sensor-tools.ts']) {
    const src = readFileSync(f, 'utf8');
    check(`no key in ${f}`, !/key=[A-Za-z0-9]{12,}/.test(src) && !/USPSTF_KEY\s*=\s*['"][A-Za-z0-9]/.test(src));
  }
  check('key read from secure storage or optional config', /SecureStore\.getItemAsync\(KEY\)/.test(readFileSync('src/lib/lab-words.ts', 'utf8')) && /EXPO_PUBLIC_USPSTF_KEY/.test(readFileSync('src/lib/lab-words.ts', 'utf8')));
}

/* ---------------------------------- 5. Sources and dates for the AI ---------------------------------- */
{
  const c = cite('medline', Date.parse('2026-12-13T12:00:00Z'));
  check('cite names MedlinePlus and NLM', c.source === 'MedlinePlus (U.S. National Library of Medicine)' && c.checked === '2026-12-13', c);
  check('all sources named', Object.values(SOURCES).every((s) => s.name.length > 10 && s.url.startsWith('https://')));
  const st = readFileSync('src/lib/sensor-tools.ts', 'utf8');
  for (const n of ['explain_lab_test', 'explain_condition', 'recommended_screenings']) check(`AI tool ${n}`, st.includes(`name: '${n}'`));
  check('tools return source and checked', (st.match(/source: r\.source,\s*checked: r\.checked/g) ?? []).length >= 3);
  check('private tests refused for a cloud AI', /ctx\?\.cloud && \(test\?\.sensitive \|\| lw\.isSensitiveCode/.test(st) && /lw\.forAI\(r\.items, !!ctx\?\.cloud\)/.test(st));
  check('screenings tool needs list consent for the cloud', /name: 'recommended_screenings',\s*consent: 'list'/.test(st));
  check('agent cites sources', /MedlinePlus \(U\.S\. National Library of Medicine\), checked/.test(readFileSync('src/lib/agent.ts', 'utf8')));
  check('no model ids written in the new code', !/claude-[a-z0-9-]+|gemini-\d|gemma-\d/.test(readFileSync('src/lib/lab-words.ts', 'utf8') + readFileSync('src/lib/lab-words-core.ts', 'utf8')));
}

/* ---------------------------------- 6. Weekly review: prescriptive step ---------------------------------- */
{
  const NOW = Date.parse('2026-12-13T15:00:00');
  const base = (): WeeklyInput => ({
    personId: 'me',
    now: NOW,
    today: '2026-12-13',
    sinceMs: NOW - WEEK_MS,
    age: 50,
    labs: [{ key: 'a1c', name: 'A1c', unit: '%', sensitive: false, range: [4, 5.6], points: [{ date: '2026-11-01', value: 5.4, text: '5.4', addedAt: NOW - 40 * 86_400_000 }] }],
    meds: [],
    conditions: [],
    visits: [],
    doctors: [{ id: 'd1', name: 'Dr. Patel', phone: '555', isPrimary: true }],
    refills: [],
    prices: [],
    bp: [],
    steps: {},
    wins: [],
    profile: { pct: 80, prevPct: null },
    learned: [],
    facts: [],
    uninsured: false,
    checkInDue: false,
    screeningsDue: [],
    learnOn: true,
  });
  const prevention: WeeklyInput['prevention'] = [
    { id: '30564', title: 'HIV testing', kind: 'screening', sensitive: true, homeTest: 'hiv' },
    { id: '538', title: 'Colorectal cancer screening', kind: 'screening', sensitive: false, homeTest: 'fit' },
    { id: '533', title: 'Blood pressure screening', kind: 'screening', sensitive: false },
    { id: '30536', title: 'Type 2 diabetes', kind: 'risk', sensitive: false, homeTest: 'a1c', labTest: 'a1c' },
  ];
  const none = buildWeeklyReview(base());
  check('no prevention list → no prevention actions (old inputs still work)', !none.actions.some((a) => a.id.startsWith('prevent:')));
  const r = buildWeeklyReview({ ...base(), prevention });
  const fit = r.actions.find((a) => a.id === 'prevent:538');
  check('colon screening → FIT home test action', !!fit && fit.route === '/tools/home-tests?test=fit' && fit.promise === 'labs' && fit.key === 'labwords.wPreventHome', r.actions.map((a) => a.id));
  check('FIT action names a real price', !!fit && /^\$\d+/.test(String(fit.vars.price)), fit?.vars);
  check('one more screening → the full list', r.actions.some((a) => a.id === 'prevent:533' && a.route === '/tools/prevention'));
  check('private topics never become actions', !r.actions.some((a) => a.id === 'prevent:30564'));
  check('"at risk" topics are not pushed as actions', !r.actions.some((a) => a.id === 'prevent:30536'));
  const withBp = buildWeeklyReview({ ...base(), prevention, bp: [{ t: NOW - 5 * 86_400_000, sys: 120, dia: 80 }] });
  check('blood pressure measured this year → no BP screening action', !withBp.actions.some((a) => a.id === 'prevent:533'));
  check('every prevention key is in the catalog', r.actions.filter((a) => a.id.startsWith('prevent:')).every((a) => !!(labwords.en as Record<string, string>)[a.key.replace('labwords.', '')] && !!(labwords.en as Record<string, string>)[a.sub.replace('labwords.', '')] && !!(labwords.en as Record<string, string>)[a.button.replace('labwords.', '')]));
}

/* ---------------------------------- 7. Words in three languages, and the feature ---------------------------------- */
{
  const en = labwords.en as Record<string, string>;
  for (const lang of ['es', 'ht'] as const) {
    const cat = labwords[lang] as Record<string, string | undefined>;
    const missing = Object.keys(en).filter((k) => !cat[k]);
    check(`labwords ${lang} complete`, !missing.length, missing);
    const vars = Object.keys(en).filter((k) => cat[k] && (en[k].match(/\{\w+\}/g) ?? []).sort().join() !== (cat[k]!.match(/\{\w+\}/g) ?? []).sort().join());
    check(`labwords ${lang} keeps every {variable}`, !vars.length, vars);
  }
  const f = FEATURES.find((x) => x.id === 'prevention');
  check('prevention is a listed feature under Labs', !!f && f.route === '/tools/prevention' && f.promise === 'labs' && f.tier === 'core');
  check('prevention has a name in three languages', ['en', 'es', 'ht'].every((l) => !!(tools as any)[l].n_prevention));
}

/* ---------------------------------- 8. Live (optional) ---------------------------------- */
if (process.argv.includes('--live')) {
  const get = async (u: string) => (await fetch(u)).json();
  const ml = parseMedline(await get(medlineUrl({ system: 'loinc', code: '4548-4' }, 'es')!));
  check('live: MedlinePlus A1c in Spanish', ml.length > 0 && /hemoglobina/i.test(ml.map((p) => p.title).join(' ')), ml.map((p) => p.title));
  const cs = parseSuggest('condition', await get(suggestUrl('condition', 'diab')));
  check('live: Clinical Tables diab', cs.some((s) => s.icd10?.startsWith('E1')), cs);
  const hf = parseHealthfinder(await get(healthfinderUrl(50, 'M', 'en')!));
  check('live: MyHealthfinder 50 M has colon screening', hf.items.some((x) => x.id === '538' && x.homeTest === 'fit'), hf.items.map((x) => x.id));
}

console.log(`build30 labs selftest: ${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
