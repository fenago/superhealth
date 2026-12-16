/**
 * Medicines known to raise the chance of a fall, by group, for the fall-risk nudge (fall-risk.ts).
 * Never says to stop or change one: the nudge only says "ask your doctor or pharmacist".
 *
 * Sources:
 * - CDC STEADI, "Medications Linked to Falls" (STEADI-Rx, 2019): anticonvulsants, antidepressants, antipsychotics,
 *   benzodiazepines, opioids, sedative-hypnotics, plus blood-pressure medicines (dizziness on standing), first-generation
 *   antihistamines and other anticholinergics, muscle relaxants, and diabetes medicines that can cause low sugar.
 *   https://www.cdc.gov/steadi/media/pdfs/STEADI-Brochure-MedsLinkedtoFalls-508.pdf
 * - American Geriatrics Society 2023 Updated Beers Criteria, J Am Geriatr Soc 2023;71(7):2052-2081, Table 3
 *   (history of falls or fractures: antiepileptics, antipsychotics, benzodiazepines, Z-drugs, antidepressants (TCAs,
 *   SSRIs, SNRIs), opioids) and Table 2 (strongly anticholinergic drugs, alpha-1 blockers for blood pressure).
 *   https://doi.org/10.1111/jgs.18372
 * Blood-pressure medicines in general count only when started in the last 6 weeks (STEADI: new or changed doses
 * are when dizziness on standing is most likely). Pure, so scripts/fall-risk-selftest.ts checks it with bun.
 */

import { partialRange } from '@/lib/partial-date';

export type FallMedGroup =
  | 'benzodiazepine'
  | 'sleep'
  | 'opioid'
  | 'antidepressant'
  | 'antipsychotic'
  | 'seizure_nerve'
  | 'muscle_relaxant'
  | 'antihistamine_anticholinergic'
  | 'alpha_blocker'
  | 'low_sugar'
  | 'bp_new';

/** Plain words for each group (what it can do, never what to do about it) are i18n keys `fallrisk.g_<group>` (src/i18n/fallrisk.ts). */

/** Generic and common brand names per group (lower case, whole words). */
const GROUPS: Record<Exclude<FallMedGroup, 'bp_new'>, string[]> = {
  benzodiazepine: [
    'alprazolam', 'xanax', 'lorazepam', 'ativan', 'diazepam', 'valium', 'clonazepam', 'klonopin', 'temazepam', 'restoril',
    'triazolam', 'halcion', 'chlordiazepoxide', 'librium', 'clorazepate', 'tranxene', 'oxazepam', 'estazolam', 'flurazepam',
    'quazepam', 'midazolam',
  ],
  sleep: ['zolpidem', 'ambien', 'zaleplon', 'sonata', 'eszopiclone', 'lunesta', 'butalbital', 'phenobarbital', 'secobarbital'],
  opioid: [
    'oxycodone', 'oxycontin', 'percocet', 'roxicodone', 'hydrocodone', 'norco', 'vicodin', 'lortab', 'morphine', 'ms contin',
    'codeine', 'tramadol', 'ultram', 'tapentadol', 'nucynta', 'hydromorphone', 'dilaudid', 'fentanyl', 'duragesic', 'methadone',
    'buprenorphine', 'suboxone', 'butrans', 'oxymorphone', 'meperidine', 'demerol',
  ],
  antidepressant: [
    'amitriptyline', 'elavil', 'nortriptyline', 'pamelor', 'imipramine', 'desipramine', 'clomipramine', 'doxepin', 'protriptyline',
    'trimipramine', 'sertraline', 'zoloft', 'fluoxetine', 'prozac', 'paroxetine', 'paxil', 'citalopram', 'celexa', 'escitalopram',
    'lexapro', 'fluvoxamine', 'venlafaxine', 'effexor', 'desvenlafaxine', 'pristiq', 'duloxetine', 'cymbalta', 'levomilnacipran',
    'mirtazapine', 'remeron', 'trazodone', 'desyrel', 'vilazodone', 'vortioxetine', 'trintellix',
  ],
  antipsychotic: [
    'quetiapine', 'seroquel', 'olanzapine', 'zyprexa', 'risperidone', 'risperdal', 'haloperidol', 'haldol', 'aripiprazole', 'abilify',
    'ziprasidone', 'geodon', 'clozapine', 'clozaril', 'lurasidone', 'latuda', 'paliperidone', 'invega', 'brexpiprazole', 'rexulti',
    'cariprazine', 'vraylar', 'chlorpromazine', 'perphenazine', 'pimavanserin',
  ],
  seizure_nerve: [
    'gabapentin', 'neurontin', 'gralise', 'pregabalin', 'lyrica', 'levetiracetam', 'keppra', 'phenytoin', 'dilantin', 'carbamazepine',
    'tegretol', 'oxcarbazepine', 'trileptal', 'lamotrigine', 'lamictal', 'topiramate', 'topamax', 'valproate', 'valproic acid',
    'divalproex', 'depakote', 'lacosamide', 'vimpat', 'zonisamide', 'primidone', 'brivaracetam', 'eslicarbazepine', 'clobazam',
  ],
  muscle_relaxant: [
    'cyclobenzaprine', 'flexeril', 'methocarbamol', 'robaxin', 'carisoprodol', 'soma', 'tizanidine', 'zanaflex', 'baclofen',
    'metaxalone', 'skelaxin', 'orphenadrine', 'chlorzoxazone',
  ],
  antihistamine_anticholinergic: [
    'diphenhydramine', 'benadryl', 'zzzquil', 'tylenol pm', 'advil pm', 'aleve pm', 'doxylamine', 'unisom', 'hydroxyzine', 'atarax',
    'vistaril', 'chlorpheniramine', 'brompheniramine', 'meclizine', 'antivert', 'dimenhydrinate', 'dramamine', 'promethazine',
    'phenergan', 'cyproheptadine', 'oxybutynin', 'ditropan', 'tolterodine', 'detrol', 'solifenacin', 'vesicare', 'trospium',
    'darifenacin', 'fesoterodine', 'benztropine', 'trihexyphenidyl', 'scopolamine', 'dicyclomine', 'hyoscyamine',
  ],
  alpha_blocker: ['doxazosin', 'cardura', 'terazosin', 'hytrin', 'prazosin', 'minipress', 'clonidine', 'catapres', 'guanfacine', 'methyldopa'],
  low_sugar: [
    'glipizide', 'glucotrol', 'glyburide', 'glynase', 'micronase', 'glimepiride', 'amaryl', 'insulin', 'lantus', 'basaglar', 'toujeo',
    'levemir', 'tresiba', 'humalog', 'novolog', 'admelog', 'fiasp', 'lyumjev', 'humulin', 'novolin', 'semglee', 'repaglinide',
    'nateglinide',
  ],
};

/** Blood-pressure medicines: counted only when started recently. */
const BP: string[] = [
  'lisinopril', 'enalapril', 'ramipril', 'benazepril', 'quinapril', 'fosinopril', 'captopril', 'perindopril', 'trandolapril',
  'losartan', 'valsartan', 'irbesartan', 'olmesartan', 'telmisartan', 'candesartan', 'azilsartan', 'amlodipine', 'nifedipine',
  'felodipine', 'diltiazem', 'verapamil', 'metoprolol', 'atenolol', 'carvedilol', 'propranolol', 'bisoprolol', 'nebivolol',
  'labetalol', 'nadolol', 'hydrochlorothiazide', 'hctz', 'chlorthalidone', 'indapamide', 'furosemide', 'lasix', 'bumetanide',
  'torsemide', 'spironolactone', 'eplerenone', 'triamterene', 'hydralazine', 'minoxidil', 'sacubitril', 'entresto',
];

const RECENT_DAYS = 42;

const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const has = (text: string, name: string) => text.includes(` ${name} `);

export type FallMed = { name: string; group: FallMedGroup };

/**
 * The person's medicines that are linked to falls. `startedOn` (YYYY-MM-DD) marks a blood pressure medicine as new.
 * Each medicine is reported once, under its first matching group.
 */
export function fallRiskMeds(meds: readonly { name: string; startedOn?: string | null }[], now = Date.now()): FallMed[] {
  const out: FallMed[] = [];
  const seen = new Set<string>();
  for (const m of meds) {
    const name = String(m.name ?? '').trim();
    if (!name) continue;
    const w = words(name);
    const key = w.trim();
    if (seen.has(key)) continue;
    let group: FallMedGroup | null = null;
    for (const [g, list] of Object.entries(GROUPS) as [FallMedGroup, string[]][]) {
      if (list.some((n) => has(w, n))) {
        group = g;
        break;
      }
    }
    if (!group && BP.some((n) => has(w, n)) && m.startedOn) {
      // A start known only to the month counts as new while any day of that month would be. Only a year says too little.
      const r = m.startedOn.length >= 7 ? partialRange(m.startedOn.slice(0, 10)) : null;
      if (r && now >= Date.parse(`${r.from}T12:00:00Z`) && now - Date.parse(`${r.to}T12:00:00Z`) <= RECENT_DAYS * 86_400_000) group = 'bp_new';
    }
    if (group) {
      seen.add(key);
      out.push({ name, group });
    }
  }
  return out;
}
