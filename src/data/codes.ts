/**
 * Small bundled code lists for the common items, used on the phone with no network (lib/codes.ts).
 *
 * Every code here was looked up, not remembered, on 2026-12-15:
 * - RxNorm ingredient (IN) codes: NLM RxNav `rxcui.json?name=<name>&search=0` (exact name).
 * - ICD-10-CM: NLM Clinical Tables `icd10cm/v3/search?sf=code` (the code's own name matched).
 * - SNOMED CT: tx.fhir.org `CodeSystem/$lookup` on the International Edition 2026-07-01 (active concepts only;
 *   PCOS 69878008 was inactive and was left out).
 * - CVX: tx.fhir.org `CodeSystem/$lookup` on CVX 2025-07-15.
 * - LOINC (readings): NLM Clinical Tables `loinc_items/v3/search`.
 * Lab tests already have their LOINC codes in lib/lab-words-core.ts CATALOG_LOINC (checked 2026-12-13).
 *
 * Rule: a name that is not in these lists stays uncoded. Never add a code from memory: look it up and say where.
 * Keys are lowercase words (lib/kb/vocab.ts norm), so "High Blood Pressure" and "high blood pressure" match.
 */

/** Generic name → RxNorm ingredient code. Brand names reach these through lib/kb/vocab.ts BRANDS. */
export const RXNORM_IN: Record<string, string> = {
  metformin: '6809', lisinopril: '29046', atorvastatin: '83367', amlodipine: '17767', levothyroxine: '10582', simvastatin: '36567',
  omeprazole: '7646', losartan: '52175', hydrochlorothiazide: '5487', metoprolol: '6918', gabapentin: '25480', sertraline: '36437',
  albuterol: '435', aspirin: '1191', ibuprofen: '5640', acetaminophen: '161', prednisone: '8640', amoxicillin: '723', furosemide: '4603',
  rosuvastatin: '301542', pantoprazole: '40790', escitalopram: '321988', fluoxetine: '4493', warfarin: '11289', clopidogrel: '32968',
  tamsulosin: '77492', montelukast: '88249', carvedilol: '20352', glipizide: '4821', citalopram: '2556', trazodone: '10737', bupropion: '42347',
  pravastatin: '42463', spironolactone: '9997', duloxetine: '72625', venlafaxine: '39786', meloxicam: '41493', cyclobenzaprine: '21949',
  apixaban: '1364430', rivaroxaban: '1114195', empagliflozin: '1545653', dapagliflozin: '1488564', semaglutide: '1991302', tirzepatide: '2601723',
  liraglutide: '475968', dulaglutide: '1551291', sitagliptin: '593411', lamotrigine: '28439', alprazolam: '596', zolpidem: '39993', tramadol: '10689',
  oxycodone: '7804', hydrocodone: '5489', cetirizine: '20610', loratadine: '28889', fexofenadine: '87636', famotidine: '4278', diphenhydramine: '3498',
  cholecalciferol: '2418', ergocalciferol: '4018', cyanocobalamin: '11248', melatonin: '6711', naproxen: '7258', azithromycin: '18631',
  doxycycline: '3640', cephalexin: '2231', ciprofloxacin: '2551', nitrofurantoin: '7454', valacyclovir: '73645', fluticasone: '41126',
  budesonide: '19831', pioglitazone: '33738', glimepiride: '25789', allopurinol: '519', colchicine: '2683', propranolol: '8787', atenolol: '1202',
  diltiazem: '3443', verapamil: '11170', hydralazine: '5470', clonidine: '2599', chlorthalidone: '2409', triamterene: '10763', valsartan: '69749',
  olmesartan: '321064', irbesartan: '83818', benazepril: '18867', enalapril: '3827', ramipril: '35296', ezetimibe: '341248', fenofibrate: '8703',
  estradiol: '4083', progesterone: '8727', medroxyprogesterone: '6691', norethindrone: '7514', finasteride: '25025', sildenafil: '136411',
  tadalafil: '358263', oxybutynin: '32675', buspirone: '1827', hydroxyzine: '5553', quetiapine: '51272', aripiprazole: '89013', risperidone: '35636',
  olanzapine: '61381', lithium: '6448', topiramate: '38404', levetiracetam: '114477', methotrexate: '6851', hydroxychloroquine: '5521',
  adalimumab: '327361', ondansetron: '26225', metoclopramide: '6915', docusate: '82003', loperamide: '6468', nicotine: '7407', naltrexone: '7243',
  buprenorphine: '1819', sumatriptan: '37418', methylphenidate: '6901', amphetamine: '725', lorazepam: '6470', clonazepam: '2598', diazepam: '3322',
  mirtazapine: '15996', nortriptyline: '7531', amitriptyline: '704', tiotropium: '69120',
  'folic acid': '4511', 'ferrous sulfate': '24947', 'magnesium oxide': '6582', 'calcium carbonate': '1897', 'fish oil': '4419',
  'insulin glargine': '274783', 'insulin lispro': '86009', 'insulin aspart': '51428', 'polyethylene glycol 3350': '221147', 'potassium chloride': '8591',
  // Everyday names for the same ingredient (the same code as above).
  'vitamin d3': '2418', 'vitamin d2': '4018', 'vitamin b12': '11248', paracetamol: '161', salbutamol: '435', miralax: '221147',
};

/**
 * Condition words → ICD-10-CM and SNOMED CT. A family-history row gets the Z8x code below instead.
 *
 * Never assume a type: when the ICD-10-CM code's own name states a type, cause or stage the words don't say
 * (E11.9 "Type 2", I10 "Essential (primary)", E78.00 "Pure", M81.0 "Age-related", I25.10 "of native coronary
 * artery", B20 "HIV disease"), only the general SNOMED concept is given. This is on purpose, also where ICD-10-CM's billing
 * rules would default to that code: these codes tell the person and the model what is known, not what to bill.
 */
export const CONDITION_CODES: { names: string[]; icd10?: string; snomed?: string }[] = [
  { names: ['hypertension', 'high blood pressure', 'htn', 'presion alta', 'hipertension', 'tansyon wo'], snomed: '38341003' },
  { names: ['essential hypertension', 'primary hypertension', 'essential primary hypertension'], icd10: 'I10', snomed: '59621000' },
  { names: ['type 2 diabetes', 'diabetes type 2', 'type ii diabetes', 't2d', 't2dm', 'diabetes mellitus type 2', 'diabetes tipo 2'], icd10: 'E11.9', snomed: '44054006' },
  { names: ['type 1 diabetes', 'diabetes type 1', 'type i diabetes', 't1d', 'diabetes tipo 1'], icd10: 'E10.9', snomed: '46635009' },
  { names: ['diabetes', 'diabetes mellitus', 'dyabet'], snomed: '73211009' },
  { names: ['prediabetes', 'pre diabetes', 'prediabetic', 'prediabetes'], icd10: 'R73.03', snomed: '714628002' },
  { names: ['high cholesterol', 'hypercholesterolemia', 'colesterol alto', 'kolestewol wo'], snomed: '13644009' },
  { names: ['hyperlipidemia', 'dyslipidemia'], icd10: 'E78.5', snomed: '55822004' },
  { names: ['asthma', 'asma', 'opresyon'], icd10: 'J45.909', snomed: '195967001' },
  { names: ['copd', 'chronic obstructive pulmonary disease', 'epoc'], icd10: 'J44.9', snomed: '13645005' },
  { names: ['gerd', 'acid reflux', 'reflux', 'gastroesophageal reflux disease', 'gastroesophageal reflux'], icd10: 'K21.9', snomed: '235595009' },
  { names: ['hypothyroidism', 'underactive thyroid', 'low thyroid', 'hipotiroidismo'], icd10: 'E03.9', snomed: '40930008' },
  { names: ['hyperthyroidism', 'overactive thyroid', 'hipertiroidismo'], icd10: 'E05.90', snomed: '34486009' },
  { names: ['depression', 'depressive disorder', 'depresion', 'depresyon'], icd10: 'F32.A', snomed: '35489007' },
  { names: ['anxiety', 'anxiety disorder', 'ansiedad'], icd10: 'F41.9', snomed: '197480006' },
  { names: ['obesity', 'obese', 'obesidad'], icd10: 'E66.9', snomed: '414916001' },
  { names: ['overweight', 'sobrepeso'], icd10: 'E66.3', snomed: '238131007' },
  { names: ['chronic kidney disease', 'ckd'], icd10: 'N18.9', snomed: '709044004' },
  { names: ['atrial fibrillation', 'afib', 'a fib'], icd10: 'I48.91', snomed: '49436004' },
  { names: ['heart failure', 'congestive heart failure', 'chf'], icd10: 'I50.9', snomed: '84114007' },
  { names: ['coronary artery disease', 'cad'], snomed: '53741008' },
  { names: ['migraine', 'migraines', 'migrana'], icd10: 'G43.909', snomed: '37796009' },
  { names: ['osteoarthritis'], icd10: 'M19.90', snomed: '396275006' },
  { names: ['rheumatoid arthritis'], icd10: 'M06.9', snomed: '69896004' },
  { names: ['osteoporosis'], snomed: '64859006' },
  { names: ['obstructive sleep apnea', 'osa'], icd10: 'G47.33', snomed: '78275009' },
  { names: ['sleep apnea'], icd10: 'G47.30', snomed: '73430006' },
  { names: ['insomnia', 'insomnio'], icd10: 'G47.00', snomed: '193462001' },
  { names: ['allergic rhinitis', 'hay fever', 'seasonal allergies'], icd10: 'J30.9', snomed: '61582004' },
  { names: ['irritable bowel syndrome', 'ibs'], icd10: 'K58.9', snomed: '10743008' },
  { names: ['constipation', 'estrenimiento', 'konstipasyon'], icd10: 'K59.00', snomed: '14760008' },
  { names: ['anemia', 'anaemia'], icd10: 'D64.9', snomed: '271737000' },
  { names: ['iron deficiency anemia'], icd10: 'D50.9', snomed: '87522002' },
  { names: ['gout', 'gota'], icd10: 'M10.9', snomed: '90560007' },
  { names: ['psoriasis'], icd10: 'L40.9', snomed: '9014002' },
  { names: ['atopic dermatitis', 'atopic eczema'], icd10: 'L20.9', snomed: '24079001' },
  { names: ['eczema'], icd10: 'L30.9', snomed: '43116000' },
  { names: ['adhd', 'attention deficit hyperactivity disorder'], icd10: 'F90.9', snomed: '406506008' },
  { names: ['bipolar disorder', 'bipolar'], icd10: 'F31.9', snomed: '13746004' },
  { names: ['ptsd', 'post traumatic stress disorder'], icd10: 'F43.10', snomed: '47505003' },
  { names: ['epilepsy', 'seizure disorder'], icd10: 'G40.909', snomed: '84757009' },
  { names: ['glaucoma'], icd10: 'H40.9', snomed: '23986001' },
  { names: ['benign prostatic hyperplasia', 'bph', 'enlarged prostate'], icd10: 'N40.0', snomed: '266569009' },
  { names: ['fatty liver', 'fatty liver disease', 'nafld'], icd10: 'K76.0', snomed: '197321007' },
  { names: ['lactose intolerance', 'lactose intolerant'], icd10: 'E73.9', snomed: '190751001' },
  { names: ['vitamin d deficiency', 'low vitamin d'], icd10: 'E55.9', snomed: '34713006' },
  { names: ['hiv'], snomed: '86406008' },
  { names: ['chronic hepatitis c'], icd10: 'B18.2', snomed: '128302006' },
  { names: ['polycystic ovary syndrome', 'pcos'], icd10: 'E28.2' },
  { names: ['endometriosis'], icd10: 'N80.9', snomed: '129103003' },
  { names: ['low back pain', 'lower back pain'], icd10: 'M54.50', snomed: '279039007' },
  { names: ['peripheral neuropathy', 'neuropathy'], icd10: 'G62.9', snomed: '302226006' },
  { names: ['dementia'], icd10: 'F03.90', snomed: '52448006' },
  { names: ["parkinson's disease", 'parkinsons disease', 'parkinson disease'], snomed: '49049000' },
  { names: ['celiac disease', 'coeliac disease'], icd10: 'K90.0', snomed: '396331005' },
  { names: ["crohn's disease", 'crohns disease', 'crohn disease'], icd10: 'K50.90', snomed: '34000006' },
  { names: ['ulcerative colitis'], icd10: 'K51.90', snomed: '64766004' },
  { names: ['sickle cell disease'], icd10: 'D57.1' },
];

/** The intake form's checkboxes that name one clear condition (data/form.json). Vague ones stay uncoded. */
export const FORM_CONDITION: Record<string, string> = {
  c_chol: 'high cholesterol', c_bp: 'hypertension', c_weight: 'overweight', c_lactose: 'lactose intolerance', c_constip: 'constipation',
};

/** Family history words → ICD-10-CM Z codes ("family history of …"). */
export const FAMILY_HISTORY_ICD10: { names: string[]; icd10: string }[] = [
  { names: ['diabetes', 'type 2 diabetes', 'type 1 diabetes', 'f_sugar'], icd10: 'Z83.3' },
  { names: ['colon cancer', 'colorectal cancer', 'f_colon'], icd10: 'Z80.0' },
  { names: ['prostate cancer', 'f_prostate'], icd10: 'Z80.42' },
  { names: ['breast cancer', 'f_breast'], icd10: 'Z80.3' },
  { names: ['osteoporosis', 'f_bone'], icd10: 'Z82.62' },
];

/** Vaccine words → CVX. "Unspecified formulation" codes when the brand or type isn't known. */
export const CVX_CODES: { names: string[]; cvx: string }[] = [
  { names: ['shingrix', 'zoster recombinant', 'recombinant zoster'], cvx: '187' },
  { names: ['prevnar 20', 'pcv20'], cvx: '216' },
  { names: ['pneumovax 23', 'pneumovax', 'ppsv23', 'ppv23'], cvx: '33' },
  { names: ['gardasil 9', 'hpv9'], cvx: '165' },
  { names: ['tdap', 'boostrix', 'adacel'], cvx: '115' },
  { names: ['dtap'], cvx: '107' },
  { names: ['td'], cvx: '139' },
  { names: ['tetanus'], cvx: '112' },
  { names: ['flu', 'influenza', 'flu shot', 'gripe', 'grip'], cvx: '88' },
  { names: ['covid', 'covid 19', 'covid19', 'coronavirus', 'sars cov 2'], cvx: '213' },
  { names: ['hepatitis b', 'hep b'], cvx: '45' },
  { names: ['hepatitis a', 'hep a'], cvx: '85' },
  { names: ['mmr', 'measles mumps rubella'], cvx: '03' },
  { names: ['varicella', 'chickenpox', 'chicken pox'], cvx: '21' },
  { names: ['shingles', 'zoster'], cvx: '188' },
  { names: ['pneumococcal', 'pneumonia'], cvx: '109' },
  { names: ['hpv', 'gardasil'], cvx: '137' },
  { names: ['meningococcal', 'menacwy', 'meningitis'], cvx: '108' },
  { names: ['polio'], cvx: '89' },
  { names: ['ipv'], cvx: '10' },
  { names: ['rotavirus'], cvx: '122' },
  { names: ['hib'], cvx: '17' },
  { names: ['typhoid'], cvx: '91' },
  { names: ['yellow fever'], cvx: '37' },
  { names: ['rabies'], cvx: '90' },
];

/** Reading names (vitals.name) → LOINC. Blood pressure gets the panel and both parts. */
export const VITAL_LOINC: { names: string[]; loinc: string[] }[] = [
  { names: ['blood pressure', 'bp'], loinc: ['85354-9', '8480-6', '8462-4'] },
  { names: ['heart rate', 'pulse', 'resting heart rate'], loinc: ['8867-4'] },
  { names: ['weight', 'body weight'], loinc: ['29463-7'] },
  { names: ['height', 'body height'], loinc: ['8302-2'] },
  { names: ['bmi', 'body mass index'], loinc: ['39156-5'] },
  { names: ['temperature', 'body temperature'], loinc: ['8310-5'] },
  { names: ['oxygen level', 'oxygen saturation', 'spo2', 'blood oxygen'], loinc: ['59408-5'] },
  { names: ['respiratory rate', 'breathing rate'], loinc: ['9279-1'] },
  { names: ['blood sugar', 'blood glucose', 'glucose'], loinc: ['2339-0'] },
  { names: ['steps'], loinc: ['55423-8'] },
  { names: ['hrv', 'heart rate variability'], loinc: ['80404-7'] },
];
