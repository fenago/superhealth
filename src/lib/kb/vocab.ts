/**
 * Words of the knowledge base (docs/architecture/graph-core.md §0e): one place that knows that
 * "Glucophage" is metformin, "HbA1c" is the A1c test, "presión alta" is high blood pressure and that
 * "metforman" was meant to be "metformin". Used when the knowledge base is built (aliases of each
 * thing) and when a question is searched (the question's words are widened the same way).
 * Pure: no database, no AI. English, Spanish and Haitian Creole.
 */
import { LAB_TESTS } from '@/data/lab-catalog';
import { DRUG_GROUPS, SUPPLEMENTS } from '@/data/approved-links';
/** The shared private-name check (lib/sensitive.ts), here so search reads every word list from one place. */
export { isSensitiveName } from '@/lib/sensitive';

/** Lowercase, no accents, letters/digits only. "Azúcar" → "azucar", "HbA1c" → "hba1c". */
export const norm = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export const toks = (s: string) => norm(s).split(' ').filter(Boolean);

/** Brand → generic (ingredient) names of common medicines in the US. */
export const BRANDS: Record<string, string> = {
  glucophage: 'metformin', 'glucophage xr': 'metformin', glumetza: 'metformin', fortamet: 'metformin',
  januvia: 'sitagliptin', janumet: 'sitagliptin metformin', jardiance: 'empagliflozin', farxiga: 'dapagliflozin', invokana: 'canagliflozin',
  ozempic: 'semaglutide', wegovy: 'semaglutide', rybelsus: 'semaglutide', mounjaro: 'tirzepatide', zepbound: 'tirzepatide', trulicity: 'dulaglutide', victoza: 'liraglutide',
  lantus: 'insulin glargine', basaglar: 'insulin glargine', toujeo: 'insulin glargine', semglee: 'insulin glargine', levemir: 'insulin detemir', tresiba: 'insulin degludec',
  humalog: 'insulin lispro', admelog: 'insulin lispro', novolog: 'insulin aspart', fiasp: 'insulin aspart', humulin: 'insulin human', novolin: 'insulin human',
  amaryl: 'glimepiride', glucotrol: 'glipizide', actos: 'pioglitazone',
  lipitor: 'atorvastatin', crestor: 'rosuvastatin', zocor: 'simvastatin', pravachol: 'pravastatin', livalo: 'pitavastatin', zetia: 'ezetimibe', vytorin: 'ezetimibe simvastatin', repatha: 'evolocumab', praluent: 'alirocumab', lovaza: 'omega 3 acid ethyl esters', vascepa: 'icosapent ethyl', tricor: 'fenofibrate',
  zestril: 'lisinopril', prinivil: 'lisinopril', vasotec: 'enalapril', altace: 'ramipril', lotensin: 'benazepril',
  cozaar: 'losartan', hyzaar: 'losartan hydrochlorothiazide', diovan: 'valsartan', benicar: 'olmesartan', avapro: 'irbesartan', micardis: 'telmisartan', entresto: 'sacubitril valsartan',
  norvasc: 'amlodipine', cardizem: 'diltiazem', procardia: 'nifedipine', lopressor: 'metoprolol', toprol: 'metoprolol', 'toprol xl': 'metoprolol', tenormin: 'atenolol', coreg: 'carvedilol', bystolic: 'nebivolol',
  lasix: 'furosemide', microzide: 'hydrochlorothiazide', aldactone: 'spironolactone', bumex: 'bumetanide', catapres: 'clonidine', apresoline: 'hydralazine',
  eliquis: 'apixaban', xarelto: 'rivaroxaban', coumadin: 'warfarin', jantoven: 'warfarin', plavix: 'clopidogrel', brilinta: 'ticagrelor', pradaxa: 'dabigatran',
  synthroid: 'levothyroxine', levoxyl: 'levothyroxine', unithroid: 'levothyroxine', euthyrox: 'levothyroxine', tirosint: 'levothyroxine', armour: 'thyroid', cytomel: 'liothyronine',
  prilosec: 'omeprazole', nexium: 'esomeprazole', protonix: 'pantoprazole', prevacid: 'lansoprazole', pepcid: 'famotidine', zantac: 'ranitidine',
  zoloft: 'sertraline', lexapro: 'escitalopram', celexa: 'citalopram', prozac: 'fluoxetine', paxil: 'paroxetine', wellbutrin: 'bupropion', cymbalta: 'duloxetine', effexor: 'venlafaxine', trazodone: 'trazodone', desyrel: 'trazodone', remeron: 'mirtazapine',
  xanax: 'alprazolam', ativan: 'lorazepam', klonopin: 'clonazepam', valium: 'diazepam', ambien: 'zolpidem', buspar: 'buspirone', seroquel: 'quetiapine', abilify: 'aripiprazole', lamictal: 'lamotrigine', depakote: 'divalproex',
  neurontin: 'gabapentin', lyrica: 'pregabalin', flexeril: 'cyclobenzaprine', ultram: 'tramadol', norco: 'hydrocodone acetaminophen', vicodin: 'hydrocodone acetaminophen', percocet: 'oxycodone acetaminophen', oxycontin: 'oxycodone',
  advil: 'ibuprofen', motrin: 'ibuprofen', aleve: 'naproxen', naprosyn: 'naproxen', mobic: 'meloxicam', celebrex: 'celecoxib', voltaren: 'diclofenac', tylenol: 'acetaminophen', aspirin: 'aspirin', bayer: 'aspirin', ecotrin: 'aspirin',
  ventolin: 'albuterol', proair: 'albuterol', proventil: 'albuterol', flovent: 'fluticasone', advair: 'fluticasone salmeterol', symbicort: 'budesonide formoterol', breo: 'fluticasone vilanterol', spiriva: 'tiotropium', singulair: 'montelukast', qvar: 'beclomethasone', pulmicort: 'budesonide',
  zyrtec: 'cetirizine', claritin: 'loratadine', allegra: 'fexofenadine', xyzal: 'levocetirizine', benadryl: 'diphenhydramine', flonase: 'fluticasone', nasonex: 'mometasone',
  flomax: 'tamsulosin', proscar: 'finasteride', avodart: 'dutasteride', viagra: 'sildenafil', cialis: 'tadalafil',
  augmentin: 'amoxicillin clavulanate', amoxil: 'amoxicillin', keflex: 'cephalexin', zithromax: 'azithromycin', 'z pak': 'azithromycin', cipro: 'ciprofloxacin', levaquin: 'levofloxacin', bactrim: 'sulfamethoxazole trimethoprim', doxycycline: 'doxycycline', macrobid: 'nitrofurantoin', flagyl: 'metronidazole', valtrex: 'valacyclovir', tamiflu: 'oseltamivir', paxlovid: 'nirmatrelvir ritonavir',
  zyloprim: 'allopurinol', uloric: 'febuxostat', colcrys: 'colchicine', prednisone: 'prednisone', medrol: 'methylprednisolone', plaquenil: 'hydroxychloroquine', fosamax: 'alendronate', boniva: 'ibandronate',
  biktarvy: 'bictegravir emtricitabine tenofovir', truvada: 'emtricitabine tenofovir', descovy: 'emtricitabine tenofovir', genvoya: 'elvitegravir', triumeq: 'dolutegravir abacavir lamivudine',
  demadex: 'torsemide', soaanz: 'torsemide', zaroxolyn: 'metolazone', 'k dur': 'potassium chloride', kdur: 'potassium chloride', 'klor con': 'potassium chloride', klorcon: 'potassium chloride', 'micro k': 'potassium chloride',
  zofran: 'ondansetron', phenergan: 'promethazine', reglan: 'metoclopramide', lanoxin: 'digoxin', pacerone: 'amiodarone', cordarone: 'amiodarone', multaq: 'dronedarone', savaysa: 'edoxaban', lovenox: 'enoxaparin',
  imdur: 'isosorbide mononitrate', nitrostat: 'nitroglycerin', inspra: 'eplerenone', renvela: 'sevelamer', veltassa: 'patiromer', lokelma: 'sodium zirconium cyclosilicate', mitigare: 'colchicine', gloperba: 'colchicine',
  levothroid: 'levothyroxine', trandate: 'labetalol', aldomet: 'methyldopa', diflucan: 'fluconazole',
  adderall: 'amphetamine', ritalin: 'methylphenidate', concerta: 'methylphenidate', vyvanse: 'lisdexamfetamine', narcan: 'naloxone', suboxone: 'buprenorphine naloxone',
};

/** Groups of words that mean the same thing in a question (each group: canonical first). */
const SAME_WORDS: string[][] = [
  ['a1c', 'hba1c', 'hemoglobin a1c', 'glycohemoglobin', 'glycated hemoglobin', 'hgba1c', 'azucar promedio', 'hemoglobina glicosilada'],
  ['glucose', 'blood sugar', 'sugar', 'azucar', 'glucosa', 'sik', 'sik nan san'],
  ['diabetes', 'diabetic', 'diabetica', 'diabetico', 'dyabet'],
  ['hypertension', 'high blood pressure', 'blood pressure', 'bp', 'presion alta', 'presion', 'tansyon', 'tansyon wo'],
  // "High blood pressure in pregnancy" is gestational hypertension (a reason on a medicine row).
  ['gestational', 'in pregnancy', 'during pregnancy', 'pregnancy induced', 'del embarazo', 'en el embarazo'],
  ['cholesterol', 'colesterol', 'lipid', 'lipids', 'kolestewol'],
  ['ldl', 'ldl cholesterol', 'ldl c', 'bad cholesterol', 'colesterol malo'],
  ['hdl', 'hdl cholesterol', 'good cholesterol', 'colesterol bueno'],
  ['triglycerides', 'trigliceridos', 'tg'],
  ['kidney', 'kidneys', 'renal', 'egfr', 'rinon', 'rinones', 'ren'],
  ['thyroid', 'tsh', 'tiroides', 'tiwoyid'],
  ['doctor', 'physician', 'provider', 'medico', 'doctora', 'dokte', 'pcp', 'primary care'],
  ['eye doctor', 'ophthalmologist', 'ophthalmology', 'optometrist', 'eye exam', 'retina', 'oftalmologo', 'ojos'],
  ['medicine', 'medication', 'meds', 'pill', 'pills', 'drug', 'medicina', 'medicamento', 'pastilla', 'medikaman', 'grenn'],
  ['prescription', 'rx', 'receta', 'preskripsyon', 'refill'],
  ['pharmacy', 'drugstore', 'farmacia', 'famasi', 'mail order'],
  ['lab', 'labs', 'test', 'tests', 'blood work', 'bloodwork', 'analisis', 'examen', 'laboratorio', 'egzamen', 'tes'],
  ['result', 'results', 'resultado', 'resultados', 'rezilta'],
  ['insurance', 'coverage', 'plan', 'seguro', 'asirans'],
  ['bill', 'bills', 'invoice', 'statement', 'factura', 'cuenta', 'bodwo'],
  ['allergy', 'allergies', 'alergia', 'alergias', 'aleji'],
  ['vaccine', 'vaccines', 'shot', 'shots', 'immunization', 'vacuna', 'vaksen'],
  ['visit', 'appointment', 'cita', 'consulta', 'randevou'],
  ['er', 'emergency', 'emergency room', 'emergencia', 'ijans'],
  ['low blood sugar', 'hypoglycemia', 'hypo', 'azucar baja', 'hipoglucemia'],
  ['insulin', 'insulina', 'ensilin'],
  ['cough', 'tos', 'tous'],
  ['weight', 'weigh', 'weighed', 'peso', 'pwa'],
  ['heart', 'cardiac', 'corazon', 'ke'],
  ['hiv', 'vih'],
  ['last', 'latest', 'recent', 'most recent', 'ultimo', 'ultima', 'denye'],
  ['primary care', 'primary doctor', 'pcp', 'family medicine', 'family doctor', 'internal medicine', 'medico de cabecera'],
  ['endocrinologist', 'endocrinology', 'endocrine', 'diabetes doctor', 'endocrinologo'],
  ['dentist', 'dental', 'dentista', 'dantis'],
  ['dietitian', 'nutritionist', 'nutrition', 'dietician', 'nutricionista'],
  ['physical', 'annual physical', 'checkup', 'check up', 'wellness visit', 'annual exam', 'annual visit', 'preventive visit', 'chequeo'],
  ['shingles', 'shingrix', 'zoster', 'herpes zoster', 'culebrilla'],
  ['diabetic eye disease', 'diabetic retinopathy', 'retinopathy', 'npdr', 'eye disease', 'retinopatia'],
  ['continuous glucose monitor', 'cgm', 'dexcom', 'freestyle libre', 'libre', 'glucose sensor', 'sensor'],
  ['blood type', 'blood group', 'tipo de sangre'],
  ['gonorrhea', 'gonorrhoeae', 'neisseria', 'gonorrea'],
  ['chlamydia', 'trachomatis', 'clamidia'],
  ['emergency contact', 'next of kin', 'contacto de emergencia'],
  ['emergencias', 'emergency', 'sala de emergencias', 'urgencias'],
  ['allergic', 'alergica', 'alergico', 'allergy'],
  ['price', 'prices', 'cost', 'costs', 'pay', 'paid', 'copay', 'precio', 'costo', 'pago', 'cuanto', 'pri'],
  ['inhaler', 'inhalers', 'puffer', 'inhalador'],
  ['dose', 'dosage', 'strength', 'dosis', 'mg', 'doz'],
  // Kidneys, heart, gout and blood thinners (the blind test's synonym misses), with Spanish and Haitian Creole.
  ['egfr', 'gfr', 'glomerular filtration rate', 'filtration rate', 'kidney filter rate', 'filtrado glomerular', 'tasa de filtracion'],
  ['creatinine', 'creat', 'creatinina', 'kreyatinin'],
  ['uric acid', 'urate', 'acido urico', 'asid irik'],
  ['inr', 'pt inr', 'protime', 'prothrombin time', 'tiempo de protrombina'],
  ['potassium', 'potasio', 'potasyom'],
  // Common blood counts and chemistry in Spanish and Haitian Creole: "¿cómo están mis plaquetas?" found nothing while
  // "platelets" found the result.
  ['hemoglobin', 'hgb', 'hb', 'hemoglobina', 'emoglobin'],
  ['hematocrit', 'hct', 'hematocrito', 'ematokrit'],
  ['platelets', 'platelet', 'platelet count', 'plt', 'plaquetas', 'plaqueta', 'plakèt', 'plaket'],
  ['white blood cells', 'white blood cell', 'white count', 'wbc', 'leukocytes', 'globulos blancos', 'leucocitos', 'globil blan'],
  ['red blood cells', 'red blood cell', 'rbc', 'erythrocytes', 'globulos rojos', 'eritrocitos', 'globil wouj'],
  ['calcium', 'calcio', 'kalsyom'],
  ['magnesium', 'magnesio', 'mayezyom'],
  ['albumin', 'albumina', 'albimin'],
  ['ferritin', 'ferritina', 'feritin'],
  ['iron', 'hierro', 'fe', 'fè'],
  ['vitamin d', 'vit d', 'vitamina d', 'vitamin d3', 'vitamin d 25 hydroxy', 'vitamin d, 25 hydroxy'],
  ['vitamin b12', 'b12', 'vitamina b12', 'cobalamin', 'cobalamina'],
  ['bilirubin', 'bilirrubina', 'bilirubin total'],
  ['liver', 'higado', 'fwa', 'alt', 'ast', 'liver enzymes', 'enzimas del higado'],
  ['chronic kidney disease', 'ckd', 'kidney disease', 'renal disease', 'enfermedad renal', 'enfermedad renal cronica', 'maladi ren'],
  ['atrial fibrillation', 'afib', 'a fib', 'fibrilacion auricular', 'fibrilasyon atriyal', 'fibrilasyon'],
  ['gout', 'gouty arthritis', 'gota', 'lagout'],
  ['heart failure', 'chf', 'congestive heart failure', 'hfref', 'weak heart', 'insuficiencia cardiaca', 'fayit kadyak'],
  ['ejection fraction', 'lvef', 'heart pumping', 'pumping', 'pump', 'fraccion de eyeccion', 'echo', 'echocardiogram', 'ecocardiograma'],
  ['obstetrician', 'obstetrics', 'ob', 'obgyn', 'ob gyn', 'gynecologist', 'gynecology', 'pregnancy doctor', 'obstetra', 'ginecologo', 'ginecologa', 'doctora del embarazo', 'doctor del embarazo'],
  ['nephrologist', 'nephrology', 'kidney doctor', 'kidney specialist', 'nefrologo', 'nefrologia', 'doktè ren'],
  ['cardiologist', 'cardiology', 'heart doctor', 'heart specialist', 'cardiologo', 'cardiologia', 'kadyolog'],
  ['sodium', 'salt', 'sal', 'sel', 'sodio'],
  ['fluid', 'fluids', 'liquids', 'liquidos', 'likid', 'water intake'],
  ['avoid', 'evitar', 'evite'],
  ['food', 'foods', 'diet', 'comida', 'comidas', 'dieta', 'manje'],
  ['recheck', 'repeat', 'repetir', 'refe', 'follow up'],
  ['hypothyroidism', 'underactive thyroid', 'hipotiroidismo', 'tiwoyid fèb'],
  ['warfarin', 'warfarina'], ['torsemide', 'torsemida'], ['furosemide', 'furosemida'], ['levothyroxine', 'levotiroxina', 'levotiwoksin'], ['allopurinol', 'alopurinol'],
  ['weight', 'peso', 'pwa'],
  ['blood pressure', 'tansyon', 'presion arterial'],
  ['drug screen', 'drug test', 'tox screen', 'urine drug screen', 'prueba de drogas', 'tes dwog'],
  ['pregnancy', 'pregnant', 'embarazada', 'embarazo', 'ansent', 'gwoses'],
];

/** One-way: a class word names its members ("statin" → atorvastatin…), the members don't name the class. */
export const CLASS_WORDS: Record<string, string[]> = {
  statin: ['atorvastatin', 'rosuvastatin', 'simvastatin', 'pravastatin', 'lovastatin', 'pitavastatin'],
  statins: ['atorvastatin', 'rosuvastatin', 'simvastatin', 'pravastatin', 'lovastatin', 'pitavastatin'],
  'ace inhibitor': ['lisinopril', 'enalapril', 'ramipril', 'benazepril', 'quinapril'],
  ace: ['lisinopril', 'enalapril', 'ramipril', 'benazepril', 'quinapril'],
  arb: ['losartan', 'valsartan', 'olmesartan', 'irbesartan', 'telmisartan', 'candesartan'],
  arbs: ['losartan', 'valsartan', 'olmesartan', 'irbesartan', 'telmisartan', 'candesartan'],
  'blood pressure medicine': ['lisinopril', 'losartan', 'amlodipine', 'hydrochlorothiazide', 'metoprolol'],
  'presion medicine': ['lisinopril', 'losartan', 'amlodipine'],
  'pressure medicine': ['lisinopril', 'losartan', 'amlodipine', 'hydrochlorothiazide', 'metoprolol'],
  'pressure pills': ['lisinopril', 'losartan', 'amlodipine', 'hydrochlorothiazide', 'metoprolol'],
  'sugar pills': ['metformin', 'sitagliptin', 'glipizide'],
  'long acting insulin': ['insulin glargine', 'insulin detemir', 'insulin degludec'],
  'basal insulin': ['insulin glargine', 'insulin detemir', 'insulin degludec'],
  // The shot people take every night is insulin, not a vaccine ("how many units is my bedtime shot").
  'bedtime shot': ['insulin glargine', 'insulin detemir', 'insulin degludec'],
  'night shot': ['insulin glargine', 'insulin detemir', 'insulin degludec'],
  'nighttime shot': ['insulin glargine', 'insulin detemir', 'insulin degludec'],
  'insulin shot': ['insulin glargine', 'insulin lispro', 'insulin aspart', 'insulin detemir', 'insulin degludec'],
  'mealtime shot': ['insulin lispro', 'insulin aspart'],
  insulin: ['insulin glargine', 'insulin lispro', 'insulin aspart', 'insulin detemir', 'insulin degludec'],
  insulina: ['insulin glargine', 'insulin lispro', 'insulin aspart', 'insulin detemir', 'insulin degludec'],
  'diabetes medicine': ['metformin', 'sitagliptin', 'insulin glargine', 'glipizide', 'semaglutide', 'empagliflozin'],
  'diabetes medicines': ['metformin', 'sitagliptin', 'insulin glargine', 'glipizide', 'semaglutide', 'empagliflozin'],
  'cholesterol medicine': ['atorvastatin', 'rosuvastatin', 'simvastatin', 'pravastatin', 'ezetimibe'],
  inhaler: ['albuterol', 'fluticasone', 'budesonide', 'salmeterol', 'ipratropium'],
  inhalers: ['albuterol', 'fluticasone', 'budesonide', 'salmeterol', 'ipratropium'],
  'blood thinner': ['warfarin', 'apixaban', 'rivaroxaban', 'dabigatran', 'edoxaban', 'enoxaparin', 'heparin'],
  'blood thinners': ['warfarin', 'apixaban', 'rivaroxaban', 'dabigatran', 'edoxaban', 'enoxaparin', 'heparin'],
  anticoagulant: ['warfarin', 'apixaban', 'rivaroxaban', 'dabigatran', 'edoxaban', 'enoxaparin', 'heparin'],
  anticoagulante: ['warfarin', 'apixaban', 'rivaroxaban', 'dabigatran', 'edoxaban', 'enoxaparin', 'heparin'],
  antikoagilan: ['warfarin', 'apixaban', 'rivaroxaban', 'dabigatran', 'edoxaban', 'enoxaparin', 'heparin'],
  'water pill': ['furosemide', 'torsemide', 'bumetanide', 'hydrochlorothiazide', 'chlorthalidone', 'spironolactone', 'metolazone'],
  'water pills': ['furosemide', 'torsemide', 'bumetanide', 'hydrochlorothiazide', 'chlorthalidone', 'spironolactone', 'metolazone'],
  diuretic: ['furosemide', 'torsemide', 'bumetanide', 'hydrochlorothiazide', 'chlorthalidone', 'spironolactone', 'metolazone'],
  diuretics: ['furosemide', 'torsemide', 'bumetanide', 'hydrochlorothiazide', 'chlorthalidone', 'spironolactone', 'metolazone'],
  diuretico: ['furosemide', 'torsemide', 'bumetanide', 'hydrochlorothiazide', 'chlorthalidone', 'spironolactone', 'metolazone'],
  'pastilla de agua': ['furosemide', 'torsemide', 'bumetanide', 'hydrochlorothiazide', 'chlorthalidone', 'spironolactone', 'metolazone'],
  'kidney number': ['egfr', 'creatinine'],
  'kidney numbers': ['egfr', 'creatinine'],
  'numero del rinon': ['egfr', 'creatinine'],
  'kidney function': ['egfr'],
  'kidney labs': ['egfr', 'creatinine', 'potassium'],
  'kidney test': ['egfr', 'creatinine'],
  'kidney tests': ['egfr', 'creatinine'],
  'tes ren': ['egfr', 'creatinine'],
  'gout number': ['uric acid'],
  'gout level': ['uric acid'],
  'blood thinner level': ['inr'],
  'blood thinner number': ['inr'],
  'clotting number': ['inr'],
  'heart pumping number': ['ejection fraction', 'lvef'],
  'gout medicine': ['allopurinol', 'febuxostat', 'colchicine'],
  'thyroid medicine': ['levothyroxine', 'liothyronine'],
  std: ['chlamydia', 'gonorrhea', 'syphilis', 'hiv', 'trichomonas', 'herpes'],
  stds: ['chlamydia', 'gonorrhea', 'syphilis', 'hiv', 'trichomonas', 'herpes'],
  sti: ['chlamydia', 'gonorrhea', 'syphilis', 'hiv', 'trichomonas', 'herpes'],
};

/** Health words a question may use that are not names of a thing (used by the misspelling fixer). */
// Everyday question words that are close to a health word but never mean one ("starting" is not "statin").
const EVERYDAY = 'start starts starting started stopped stopping change changed changes changing causing caused instead recheck sends sending switch switched switching better worse lately going'.split(' ');
const COMMON = new Set([...SAME_WORDS.flat().flatMap(toks), ...EVERYDAY]);

/** word or phrase (normalized) → every word or phrase that means the same. */
const SAME = new Map<string, string[]>();
const addGroup = (g: string[]) => {
  const ns = [...new Set(g.map(norm).filter(Boolean))];
  for (const w of ns) SAME.set(w, [...new Set([...(SAME.get(w) ?? []), ...ns])]);
};
SAME_WORDS.forEach(addGroup);
for (const [b, g] of Object.entries(BRANDS)) addGroup([g, b]);
for (const t of LAB_TESTS) addGroup([t.name.replace(/\(.*?\)/g, ''), ...t.aliases]);
// Topics ("diabetes and blood sugar" holds a1c, sugar, diabetes) are what things are about, not other names, so they are not here.
for (const t of [...SUPPLEMENTS, ...DRUG_GROUPS.filter((g) => g.words.length <= 3)]) addGroup(t.words);

/** The main word of a phrase's group ("high blood pressure" → "hypertension", "Glucophage" → "metformin"). */
const CANON = new Map<string, string>();
for (const g of SAME_WORDS) for (const w of g) if (!CANON.has(norm(w))) CANON.set(norm(w), norm(g[0]));
for (const [b, g] of Object.entries(BRANDS)) CANON.set(norm(b), norm(g));
export const canon = (phrase: string): string => CANON.get(norm(phrase)) ?? norm(phrase);

/** Everything a word or phrase also goes by. */
export const sameAs = (w: string): string[] => {
  const k = norm(w);
  const cls = CLASS_WORDS[k];
  return cls ? [...new Set([...(SAME.get(k) ?? []), ...cls])] : (SAME.get(k) ?? []);
};
/** A phrase that is a known health word or class ("blood work", "eye doctor"), not a name. */
export const isKnownPhrase = (w: string): boolean => SAME.has(norm(w)) || norm(w) in CLASS_WORDS;

/** The generic name of a medicine name ("Glucophage XR 500 mg" → "metformin"), or the cleaned name. */
const INSULIN_KINDS = new Set(['glargine', 'lispro', 'aspart', 'detemir', 'degludec', 'glulisine']);
export function genericName(name: string): string {
  // A salt after the drug is part of its form ("losartan potassium"); first, it is the drug ("potassium chloride",
  // "calcium carbonate", which was read as "chloride").
  const all = toks(name).filter((w) => !/^\d/.test(w));
  const salt = SALTS.has(all[0]) && !!all[1] && !FORM_WORDS.has(all[1]);
  const ws = all.filter((w, i) => !FORM_WORDS.has(w) || (salt && i === 0));
  for (let n = Math.min(3, ws.length); n >= 1; n--)
    for (let i = 0; i + n <= ws.length; i++) {
      const phrase = ws.slice(i, i + n).join(' ');
      if (BRANDS[phrase]) return BRANDS[phrase];
    }
  // An insulin said by its kind alone ("glargine 12 units") is that insulin.
  if (ws.length && INSULIN_KINDS.has(ws[0])) return `insulin ${ws[0]}`;
  // Two-word names: "insulin glargine", "vitamin d3", "fish oil", "folic acid".
  return ws.slice(0, (TWO_WORD.has(ws[0]) || SALTS.has(ws[0])) && ws[1] ? 2 : 1).join(' ');
}
const TWO_WORD = new Set(['insulin', 'vitamin', 'vitamina', 'fish', 'omega', 'folic', 'coenzyme', 'co', 'cod', 'krill', 'flax', 'evening', 'milk', 'saw', 'green', 'apple', 'aloe', 'black', 'st']);
const SALTS = new Set(['sodium', 'potassium', 'calcium', 'magnesium']);
const FORM_WORDS = new Set('mg mcg ml g iu units unit tab tabs tablet tablets cap caps capsule capsules er xr sr dr xl la hcl hydrochloride sodium potassium calcium oral solution pen inj injection inhaler aerosol spray cream daily once twice take by mouth extended release delayed'.split(' '));

// ---------- misspellings ----------

/** Edit distance with swaps (Damerau-Levenshtein, optimal string alignment), capped. */
export function editDistance(a: string, b: string, cap = 3): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = cap + 1;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      best = Math.min(best, d[i][j]);
    }
    if (best > cap) return cap + 1;
  }
  return d[a.length][b.length];
}

/** Known words for spelling fixes: medicine names (brand and generic), test names, health words. */
export const KNOWN_WORDS: Set<string> = new Set(
  [...Object.keys(CLASS_WORDS).flatMap(toks), ...Object.values(CLASS_WORDS).flat().flatMap(toks)].concat(
  [...Object.keys(BRANDS), ...Object.values(BRANDS), ...LAB_TESTS.flatMap((t) => [t.name, ...t.aliases]), ...SAME_WORDS.flat(), ...DRUG_GROUPS.flatMap((g) => g.words), ...SUPPLEMENTS.flatMap((g) => g.words)]
    .flatMap(toks)
    .filter((w) => w.length >= 5),
  ),
);

/**
 * The word they meant, when a word of 5+ letters is not known and is one or two letters off a known
 * word ("metforman" → "metformin", "lisinipril" → "lisinopril"). `extra` adds the person's own names
 * (their doctors, their medicines). Null when it is a known word or nothing is close.
 */
export function fixSpelling(word: string, extra: Iterable<string> = []): string | null {
  const w = norm(word);
  // Five letters fix only to the person's own names ("okafr" → okafor); six or more to any health word
  // (shorter everyday words are too often one letter off one: write → white).
  if (w.length < 5 || /\d/.test(w) || KNOWN_WORDS.has(w) || COMMON.has(w)) return null;
  const pool = w.length < 6 ? [...extra] : [...KNOWN_WORDS, ...extra];
  // A plural or a verb form of a known word is not a misspelling ("medicines", "fills").
  for (const end of ['s', 'es', 'ed', 'ing']) if (w.endsWith(end) && (KNOWN_WORDS.has(w.slice(0, -end.length)) || COMMON.has(w.slice(0, -end.length)))) return null;
  const cap = w.length >= 8 ? 2 : 1;
  let best: string | null = null;
  let bestD = cap + 1;
  for (const k of pool) {
    if (k === w) return null;
    if (Math.abs(k.length - w.length) > cap || k[0] !== w[0]) continue;
    const dd = editDistance(w, k, cap);
    if (dd < bestD) {
      best = k;
      bestD = dd;
    }
  }
  return best;
}

/**
 * A table of contents or a "Report Includes" list: a heading like that, then mostly short list lines with
 * no values ("1. Demographics", "  * VA Vitals and Readings").
 */
export function isToc(text: string): boolean {
  if (!/(^|\n)\s*(table of contents|contents|report includes|this report includes|in this report|sections|indice|contenido)\s*:?\s*(\n|$)/i.test(text)) return false;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const items = lines.filter((l) => /^(\*|-|•|\d{1,2}[.)])\s+[A-Za-z][A-Za-z ,()/&'-]{2,48}$/.test(l)).length;
  return items >= 4 && items * 2 >= lines.length - 4;
}
