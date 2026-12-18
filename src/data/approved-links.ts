/**
 * NEEDS CLINICIAN REVIEW before launch.
 *
 * The approved layer's own points and links (docs/architecture/graph-core.md §5). The AI may never
 * make these health links itself; they come only from here (and later from
 * public-data/approved-links.json in the GitHub repository, reviewed by pull request).
 *
 * - TOPICS: health topics a person's conditions link to by their words.
 * - SUPPLEMENTS and DRUG_GROUPS: approved points a person's medicines link to by their words.
 * - APPROVED_LINKS: monitors / can affect test / interacts with, each with one plain sentence and
 *   where it comes from. Lab refs are ids in src/data/lab-catalog.ts.
 * Wording rule: never "you have"; always point to a doctor, pharmacist or the lab.
 */

export type ApprovedThing = { id: string; name: string; words: string[] };

export const TOPICS: ApprovedThing[] = [
  { id: 'diabetes', name: 'Diabetes and blood sugar', words: ['diabetes', 'diabetic', 'blood sugar', 'sugar', 'prediabetes', 'a1c'] },
  { id: 'blood-pressure', name: 'Blood pressure', words: ['blood pressure', 'hypertension', 'high bp'] },
  { id: 'cholesterol', name: 'Cholesterol', words: ['cholesterol', 'lipids', 'ldl', 'triglycerides'] },
  { id: 'heart', name: 'Heart health', words: ['heart', 'cardiac', 'heart attack', 'heart disease', 'chest pain'] },
  { id: 'thyroid', name: 'Thyroid', words: ['thyroid', 'hypothyroid', 'hyperthyroid', 'tsh'] },
  { id: 'kidneys', name: 'Kidneys', words: ['kidney', 'kidneys', 'renal', 'egfr'] },
  { id: 'anemia', name: 'Anemia and iron', words: ['anemia', 'iron', 'low blood'] },
  { id: 'asthma', name: 'Asthma and breathing', words: ['asthma', 'wheeze', 'inhaler', 'breathing'] },
  { id: 'joints', name: 'Joint and muscle pain', words: ['knee', 'joint', 'arthritis', 'back pain', 'muscle'] },
  // Teeth and eyes (dental-eye.ts): dental visits and eye exams, their work and readings, link here.
  { id: 'teeth', name: 'Teeth and gums', words: ['teeth', 'tooth', 'dental', 'dentist', 'gums', 'gum disease', 'cavity', 'cavities', 'periodontal'] },
  { id: 'eyes', name: 'Eyes and vision', words: ['vision', 'eye care', 'glaucoma', 'cataract'] },
];

export const SUPPLEMENTS: ApprovedThing[] = [
  { id: 'biotin', name: 'Biotin (vitamin B7)', words: ['biotin', 'vitamin b7', 'hair skin nails', 'hair and nails'] },
  { id: 'vitamin-d', name: 'Vitamin D', words: ['vitamin d', 'vitamin d3', 'cholecalciferol', 'd3'] },
  { id: 'fish-oil', name: 'Fish oil (omega-3)', words: ['fish oil', 'omega-3', 'omega 3', 'krill oil'] },
  { id: 'b12', name: 'Vitamin B12', words: ['b12', 'vitamin b12', 'cyanocobalamin', 'methylcobalamin'] },
  { id: 'iron', name: 'Iron', words: ['iron', 'ferrous sulfate', 'ferrous'] },
  { id: 'calcium', name: 'Calcium', words: ['calcium'] },
  { id: 'magnesium', name: 'Magnesium', words: ['magnesium'] },
  { id: 'multivitamin', name: 'Multivitamin', words: ['multivitamin', 'multi vitamin', 'one a day', 'centrum'] },
  { id: 'st-johns-wort', name: "St. John's wort", words: ["st john's wort", 'st johns wort', 'hypericum'] },
  { id: 'turmeric', name: 'Turmeric (curcumin)', words: ['turmeric', 'curcumin'] },
];

export const DRUG_GROUPS: ApprovedThing[] = [
  { id: 'nsaid', name: 'NSAID pain relievers', words: ['ibuprofen', 'advil', 'motrin', 'naproxen', 'aleve', 'meloxicam', 'diclofenac'] },
  { id: 'ace-arb', name: 'ACE inhibitor or ARB blood pressure medicines', words: ['lisinopril', 'enalapril', 'ramipril', 'benazepril', 'losartan', 'valsartan', 'olmesartan'] },
  { id: 'metformin', name: 'Metformin', words: ['metformin', 'glucophage'] },
  { id: 'statin', name: 'Statins', words: ['atorvastatin', 'rosuvastatin', 'simvastatin', 'pravastatin', 'lipitor', 'crestor'] },
  { id: 'warfarin', name: 'Warfarin', words: ['warfarin', 'coumadin', 'jantoven'] },
  { id: 'levothyroxine', name: 'Thyroid hormone', words: ['levothyroxine', 'synthroid', 'euthyrox'] },
  // Medicines a dentist or eye doctor needs to know about (dental-eye.ts reads the same names).
  { id: 'blood-thinner', name: 'Blood thinners', words: ['apixaban', 'eliquis', 'rivaroxaban', 'xarelto', 'dabigatran', 'pradaxa', 'edoxaban', 'savaysa', 'clopidogrel', 'plavix', 'ticagrelor', 'brilinta', 'prasugrel', 'effient'] },
  { id: 'bone-medicine', name: 'Bone-strengthening medicines', words: ['alendronate', 'fosamax', 'risedronate', 'actonel', 'ibandronate', 'boniva', 'zoledronic', 'reclast', 'denosumab', 'prolia', 'xgeva'] },
  { id: 'hydroxychloroquine', name: 'Hydroxychloroquine', words: ['hydroxychloroquine', 'plaquenil'] },
];

export type ApprovedLink = { a: string; rel: 'monitors' | 'can affect test' | 'interacts with' | 'matters for'; b: string; note: string; source: string };

export const APPROVED_LINKS: ApprovedLink[] = [
  { a: 'lab:hemoglobin-a1c', rel: 'monitors', b: 'topic:diabetes', note: 'A1c shows average blood sugar over about 3 months.', source: 'MedlinePlus' },
  { a: 'lab:glucose', rel: 'monitors', b: 'topic:diabetes', note: 'Glucose is blood sugar at the moment of the test.', source: 'MedlinePlus' },
  { a: 'lab:ldl-cholesterol', rel: 'monitors', b: 'topic:cholesterol', note: 'LDL is the cholesterol linked to clogged arteries.', source: 'MedlinePlus' },
  { a: 'lab:ldl-cholesterol', rel: 'monitors', b: 'topic:heart', note: 'Doctors use LDL to judge heart risk, along with family history.', source: 'MedlinePlus' },
  { a: 'lab:total-cholesterol', rel: 'monitors', b: 'topic:cholesterol', note: 'Total cholesterol is part of the lipid panel.', source: 'MedlinePlus' },
  { a: 'lab:triglycerides', rel: 'monitors', b: 'topic:cholesterol', note: 'Triglycerides are a blood fat measured with cholesterol.', source: 'MedlinePlus' },
  { a: 'lab:tsh', rel: 'monitors', b: 'topic:thyroid', note: 'TSH is the main test of how the thyroid is working.', source: 'MedlinePlus' },
  { a: 'lab:free-t4', rel: 'monitors', b: 'topic:thyroid', note: 'Free T4 is a thyroid hormone, often checked with TSH.', source: 'MedlinePlus' },
  { a: 'lab:egfr', rel: 'monitors', b: 'topic:kidneys', note: 'eGFR estimates how well the kidneys filter blood.', source: 'MedlinePlus' },
  { a: 'lab:creatinine', rel: 'monitors', b: 'topic:kidneys', note: 'Creatinine is used to work out eGFR.', source: 'MedlinePlus' },
  { a: 'lab:egfr', rel: 'monitors', b: 'drug:metformin', note: 'Doctors check kidney numbers while someone takes metformin.', source: 'FDA label (metformin)' },
  { a: 'lab:potassium', rel: 'monitors', b: 'drug:ace-arb', note: 'These blood pressure medicines can raise potassium, so it gets checked.', source: 'FDA labels (lisinopril, losartan)' },
  { a: 'lab:vitamin-d-25-hydroxy', rel: 'monitors', b: 'supp:vitamin-d', note: 'This is the usual vitamin D blood test.', source: 'MedlinePlus' },
  { a: 'lab:vitamin-b12', rel: 'monitors', b: 'supp:b12', note: 'This test measures vitamin B12 in the blood.', source: 'MedlinePlus' },
  { a: 'lab:ferritin', rel: 'monitors', b: 'topic:anemia', note: 'Ferritin shows how much iron the body has stored.', source: 'MedlinePlus' },
  { a: 'supp:biotin', rel: 'can affect test', b: 'lab:tsh', note: 'Biotin can make some thyroid test results wrong. Tell the lab and your doctor you take it; some labs ask you to stop it a few days before.', source: 'FDA Safety Communication on biotin (2017, updated 2019)' },
  { a: 'supp:biotin', rel: 'can affect test', b: 'lab:free-t4', note: 'Biotin can make some thyroid test results wrong. Tell the lab and your doctor you take it.', source: 'FDA Safety Communication on biotin (2017, updated 2019)' },
  { a: 'supp:biotin', rel: 'can affect test', b: 'lab:troponin', note: 'Biotin can make a heart (troponin) test read falsely low. Tell the lab and your doctor you take it.', source: 'FDA Safety Communication on biotin (2017, updated 2019)' },
  { a: 'drug:nsaid', rel: 'interacts with', b: 'drug:ace-arb', note: 'NSAID pain relievers like ibuprofen can make some blood pressure medicines work less well and can strain the kidneys. Ask a pharmacist before using them often.', source: 'FDA labels (lisinopril, ibuprofen)' },
  { a: 'drug:nsaid', rel: 'interacts with', b: 'drug:warfarin', note: 'NSAIDs with warfarin raise the chance of bleeding. Ask a pharmacist first.', source: 'FDA label (warfarin)' },
  { a: 'supp:st-johns-wort', rel: 'interacts with', b: 'drug:warfarin', note: "St. John's wort can change how warfarin works. Ask a pharmacist first.", source: 'NCCIH' },
  { a: 'supp:calcium', rel: 'interacts with', b: 'drug:levothyroxine', note: 'Calcium and iron can block thyroid pills if taken at the same time. Ask a pharmacist about spacing them.', source: 'FDA label (levothyroxine)' },
  { a: 'supp:iron', rel: 'interacts with', b: 'drug:levothyroxine', note: 'Iron can block thyroid pills if taken at the same time. Ask a pharmacist about spacing them.', source: 'FDA label (levothyroxine)' },
  // Teeth and eyes: what a dentist or eye doctor should know, and why some people go more often.
  { a: 'drug:warfarin', rel: 'matters for', b: 'topic:teeth', note: 'Warfarin raises bleeding. Tell your dentist you take it before any dental work.', source: 'MedlinePlus (warfarin)' },
  { a: 'drug:blood-thinner', rel: 'matters for', b: 'topic:teeth', note: 'Blood thinners raise bleeding. Tell your dentist you take one before any dental work.', source: 'MedlinePlus (apixaban, clopidogrel)' },
  { a: 'drug:bone-medicine', rel: 'matters for', b: 'topic:teeth', note: 'Rarely, these medicines lead to jaw bone problems after dental work. Tell your dentist you take one.', source: 'FDA labels (alendronate, denosumab)' },
  { a: 'drug:hydroxychloroquine', rel: 'matters for', b: 'topic:eyes', note: 'Over years it can affect the retina, so regular eye exams are recommended while taking it.', source: 'American Academy of Ophthalmology screening guidance (2016)' },
  { a: 'topic:diabetes', rel: 'matters for', b: 'topic:eyes', note: 'Diabetes can harm the eyes without symptoms. A dilated eye exam every year is recommended.', source: 'National Eye Institute; ADA Standards of Care' },
  { a: 'topic:diabetes', rel: 'matters for', b: 'topic:teeth', note: 'Diabetes raises the chance of gum disease, and gum disease can make blood sugar harder to control.', source: 'NIDDK (diabetes, gum and tooth problems)' },
];
