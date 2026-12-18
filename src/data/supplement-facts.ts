/**
 * NEEDS CLINICIAN REVIEW before launch. Spanish and Haitian Creole are drafts for a native reviewer.
 *
 * Vitamins and supplements knowledge layer (docs/architecture/supplements.md). Educational only.
 * For each supplement: what it is known to address (with evidence strength), what it does NOT do,
 * who tends to run low (triggers the engine matches against the graph), the test that checks it
 * (lab-catalog id and ranges key, so an offered test feeds the graph), the upper limit and
 * too-much risks, interactions and lab-test interference.
 *
 * - `owner` is the owner's own Health Super List row (src/data/engine.js), copied word for word:
 *   it is the owner's voice and wins over our wording when they disagree on tone.
 * - Evidence words follow the owner's scale: strong / good / modest / weak / none.
 * - Upper limits (UL) are the NIH Office of Dietary Supplements (ODS) adult values.
 * - Triggers are matched in src/lib/supplements.ts. They never become "you have"; every line
 *   ends by pointing to a doctor or pharmacist.
 * - `review: true` marks an entry or line the clinician should check first.
 */
import type { RangeKey } from '@/data/ranges';

export type Words = { en: string; es: string; ht: string };
const t = (en: string, es: string, ht: string): Words => ({ en, es, ht });

export type Evidence = 'strong' | 'good' | 'modest' | 'weak' | 'none';

export type SourceId = keyof typeof SOURCES;
export type Source = { name: string; url: string };

export const SOURCES = {
  'ods-vitd': { name: 'NIH ODS: Vitamin D fact sheet', url: 'https://ods.od.nih.gov/factsheets/VitaminD-HealthProfessional/' },
  'ods-b12': { name: 'NIH ODS: Vitamin B12 fact sheet', url: 'https://ods.od.nih.gov/factsheets/VitaminB12-HealthProfessional/' },
  'ods-folate': { name: 'NIH ODS: Folate fact sheet', url: 'https://ods.od.nih.gov/factsheets/Folate-HealthProfessional/' },
  'ods-iron': { name: 'NIH ODS: Iron fact sheet', url: 'https://ods.od.nih.gov/factsheets/Iron-HealthProfessional/' },
  'ods-mg': { name: 'NIH ODS: Magnesium fact sheet', url: 'https://ods.od.nih.gov/factsheets/Magnesium-HealthProfessional/' },
  'ods-ca': { name: 'NIH ODS: Calcium fact sheet', url: 'https://ods.od.nih.gov/factsheets/Calcium-HealthProfessional/' },
  'ods-omega3': { name: 'NIH ODS: Omega-3 fatty acids fact sheet', url: 'https://ods.od.nih.gov/factsheets/Omega3FattyAcids-HealthProfessional/' },
  'ods-biotin': { name: 'NIH ODS: Biotin fact sheet', url: 'https://ods.od.nih.gov/factsheets/Biotin-HealthProfessional/' },
  'ods-vitc': { name: 'NIH ODS: Vitamin C fact sheet', url: 'https://ods.od.nih.gov/factsheets/VitaminC-HealthProfessional/' },
  'ods-zinc': { name: 'NIH ODS: Zinc fact sheet', url: 'https://ods.od.nih.gov/factsheets/Zinc-HealthProfessional/' },
  'ods-k': { name: 'NIH ODS: Potassium fact sheet', url: 'https://ods.od.nih.gov/factsheets/Potassium-HealthProfessional/' },
  'ods-mvm': { name: 'NIH ODS: Multivitamin/mineral supplements fact sheet', url: 'https://ods.od.nih.gov/factsheets/MVMS-HealthProfessional/' },
  'ods-vitk': { name: 'NIH ODS: Vitamin K fact sheet', url: 'https://ods.od.nih.gov/factsheets/VitaminK-HealthProfessional/' },
  'ods-exercise': { name: 'NIH ODS: Dietary supplements for exercise and athletic performance (creatine)', url: 'https://ods.od.nih.gov/factsheets/ExerciseAndAthleticPerformance-HealthProfessional/' },
  'ods-ashwagandha': { name: 'NIH ODS: Ashwagandha fact sheet', url: 'https://ods.od.nih.gov/factsheets/Ashwagandha-HealthProfessional/' },
  'nccih-melatonin': { name: 'NIH NCCIH: Melatonin', url: 'https://www.nccih.nih.gov/health/melatonin-what-you-need-to-know' },
  'nccih-turmeric': { name: 'NIH NCCIH: Turmeric', url: 'https://www.nccih.nih.gov/health/turmeric' },
  'nccih-sjw': { name: "NIH NCCIH: St. John's wort", url: 'https://www.nccih.nih.gov/health/st-johns-wort' },
  'nccih-ryr': { name: 'NIH NCCIH: Red yeast rice', url: 'https://www.nccih.nih.gov/health/red-yeast-rice' },
  'nccih-goldenseal': { name: 'NIH NCCIH: Goldenseal (berberine)', url: 'https://www.nccih.nih.gov/health/goldenseal' },
  'medlineplus-berberine': { name: 'MedlinePlus: Berberine', url: 'https://medlineplus.gov/druginfo/natural/1126.html' },
  'uspstf-vitamins': { name: 'USPSTF 2022: Vitamin, mineral and multivitamin supplements to prevent heart disease and cancer', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/vitamin-supplementation-to-prevent-cvd-and-cancer-preventive-medication' },
  'uspstf-folic': { name: 'USPSTF 2023: Folic acid to prevent neural tube defects (grade A)', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/folic-acid-for-the-prevention-of-neural-tube-defects-preventive-medication' },
  'uspstf-vitd-screen': { name: 'USPSTF 2021: Screening for vitamin D deficiency (I statement)', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/vitamin-d-deficiency-screening' },
  'uspstf-falls': { name: 'USPSTF 2024: Falls prevention in older adults', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/falls-prevention-community-dwelling-older-adults-interventions' },
  'uspstf-fracture': { name: 'USPSTF 2018: Vitamin D and calcium to prevent fractures', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/vitamin-d-calcium-or-combined-supplementation-for-the-primary-prevention-of-fractures-in-adults-preventive-medication' },
  'uspstf-iron-preg': { name: 'USPSTF 2024: Iron deficiency in pregnancy (I statement)', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/iron-deficiency-anemia-in-pregnant-women-screening-and-supplementation' },
  'endo-vitd': { name: 'Endocrine Society 2024: Vitamin D for the prevention of disease', url: 'https://www.endocrine.org/clinical-practice-guidelines/vitamin-d-for-prevention-of-disease' },
  'fda-biotin': { name: 'FDA: Biotin interference with lab tests (2017, updated 2019)', url: 'https://www.fda.gov/medical-devices/in-vitro-diagnostics/biotin-interference-troponin-lab-tests-assays-subject-biotin-interference' },
  'fda-levo': { name: 'FDA label: levothyroxine (DailyMed)', url: 'https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=levothyroxine' },
  'owner-list': { name: "Owner's Health Super List (src/data/engine.js)", url: 'src/data/engine.js' },
} as const satisfies Record<string, Source>;

/**
 * Things about a person the engine can match against the graph. Medicine triggers come from the
 * medicine list (mapped through src/lib/kb/vocab.ts); person triggers from age, sex, diet and
 * conditions. Matching lives in src/lib/supplements.ts.
 */
export type TriggerId =
  // medicines
  | 'metformin' | 'acid-reducer' | 'loop-thiazide' | 'thiazide' | 'k-raising' | 'blood-thinner' | 'warfarin'
  | 'levothyroxine' | 'statin' | 'antiseizure' | 'steroid' | 'serotonergic' | 'birth-control' | 'hiv-meds'
  | 'transplant' | 'diabetes-meds' | 'abx-binding' | 'bisphosphonate' | 'digoxin' | 'sedative'
  // person
  | 'vegan' | 'vegetarian' | 'age65' | 'heavy-periods' | 'pregnant' | 'bariatric' | 'malabsorption'
  | 'pernicious-anemia' | 'kidney' | 'kidney-stones' | 'liver' | 'little-sun' | 'dark-skin' | 'obesity' | 'alcohol';

/** "strong": a well-known cause. "some": raises the chance; experts may not test everyone. */
export type LowTrigger = { when: TriggerId; strength: 'strong' | 'some'; why: Words; source: SourceId; review?: boolean };

export type SafetyRule = {
  when: TriggerId;
  kind: 'interaction' | 'caution';
  /** high: can cause real harm (bleeding, a medicine stops working). */
  level: 'high' | 'medium';
  why: Words;
  source: SourceId;
  review?: boolean;
};

export type LabInterference = { labs: string[]; why: Words; source: SourceId; review?: boolean };

export type SupplementFact = {
  id: string;
  name: Words;
  /** Words a label or a person may use (lowercase; matched on whole words). */
  words: string[];
  /** One plain line: what it is. */
  what: Words;
  addresses: { what: Words; evidence: Evidence; source: SourceId }[];
  doesNot: { what: Words; source: SourceId }[];
  runsLow: LowTrigger[];
  /** The blood test that checks the level: lab-catalog id, and ranges key when there is one. */
  test?: { lab: string; range?: RangeKey; name: Words };
  /** Suggest checking the level when someone takes it and no recent level is on file. */
  checkWhenTaking?: boolean;
  ul?: string;
  tooMuch: Words;
  safety: SafetyRule[];
  labInterference?: LabInterference[];
  owner?: { item: string; rating: 'Strong' | 'Good' | 'Modest' | 'Weak' | 'Skip'; note: string; for?: string };
  sources: SourceId[];
  review?: boolean;
  reviewNote?: string;
};

const ASK = t('Ask your doctor or pharmacist.', 'Pregunte a su médico o farmacéutico.', 'Mande doktè oswa famasyen ou.');
export const ASK_LINE = ASK;

export const SUPPLEMENT_FACTS: SupplementFact[] = [
  {
    id: 'vitamin-d',
    name: t('Vitamin D', 'Vitamina D', 'Vitamin D'),
    words: ['vitamin d', 'vitamin d3', 'vitamin d2', 'd3', 'cholecalciferol', 'ergocalciferol', 'vitamina d'],
    what: t('A vitamin your skin makes in sunlight. It helps your body use calcium for bones.', 'Una vitamina que su piel hace con el sol. Ayuda al cuerpo a usar el calcio para los huesos.', 'Yon vitamin po ou fè ak solèy. Li ede kò ou sèvi ak kalsyòm pou zo.'),
    addresses: [
      { what: t('Low vitamin D levels, and the bone problems that come with them', 'Niveles bajos de vitamina D y los problemas de huesos que causan', 'Nivo vitamin D ki ba, ak pwoblèm zo ki vini avè l'), evidence: 'strong', source: 'ods-vitd' },
      { what: t('Bone health, mostly when the level is low', 'La salud de los huesos, sobre todo si el nivel está bajo', 'Sante zo, sitou lè nivo a ba'), evidence: 'good', source: 'ods-vitd' },
    ],
    doesNot: [
      { what: t('Pills do not prevent heart disease or cancer in people who are not low (USPSTF: not enough proof).', 'Las pastillas no previenen enfermedades del corazón ni cáncer en personas sin nivel bajo (USPSTF: no hay suficiente prueba).', 'Grenn yo pa anpeche maladi kè oswa kansè nan moun ki pa ba (USPSTF: pa gen ase prèv).'), source: 'uspstf-vitamins' },
      { what: t('It does not prevent falls in older adults living at home (USPSTF recommends against it for that).', 'No previene caídas en adultos mayores que viven en casa (USPSTF no lo recomienda para eso).', 'Li pa anpeche granmoun ki rete lakay yo tonbe (USPSTF pa rekòmande l pou sa).'), source: 'uspstf-falls' },
    ],
    runsLow: [
      { when: 'malabsorption', strength: 'strong', why: t('Gut conditions like celiac or Crohn’s can make it hard to absorb vitamin D.', 'Problemas del intestino como celiaquía o Crohn pueden dificultar absorber la vitamina D.', 'Pwoblèm trip tankou seliyak oswa Crohn ka fè li difisil pou absòbe vitamin D.'), source: 'ods-vitd' },
      { when: 'bariatric', strength: 'strong', why: t('Weight-loss surgery can lower how much vitamin D the body takes in.', 'La cirugía para bajar de peso puede bajar cuánta vitamina D absorbe el cuerpo.', 'Operasyon pou pèdi pwa ka bese kantite vitamin D kò a pran.'), source: 'ods-vitd' },
      { when: 'age65', strength: 'some', why: t('Older skin makes less vitamin D from sunlight.', 'La piel de los mayores hace menos vitamina D con el sol.', 'Po granmoun fè mwens vitamin D ak solèy.'), source: 'ods-vitd' },
      { when: 'little-sun', strength: 'some', why: t('Little time in the sun means the skin makes less vitamin D.', 'Poco tiempo al sol significa que la piel hace menos vitamina D.', 'Ti tan nan solèy vle di po a fè mwens vitamin D.'), source: 'ods-vitd' },
      { when: 'dark-skin', strength: 'some', why: t('Darker skin makes less vitamin D from the same sun.', 'La piel más oscura hace menos vitamina D con el mismo sol.', 'Po ki pi nwa fè mwens vitamin D ak menm solèy la.'), source: 'ods-vitd' },
      { when: 'obesity', strength: 'some', why: t('Body fat can hold on to vitamin D, so blood levels can be lower.', 'La grasa del cuerpo puede guardar vitamina D, y el nivel en sangre puede ser más bajo.', 'Grès nan kò a ka kenbe vitamin D, kidonk nivo nan san an ka pi ba.'), source: 'ods-vitd' },
      { when: 'steroid', strength: 'some', why: t('Steroid medicines like prednisone can lower vitamin D.', 'Los esteroides como la prednisona pueden bajar la vitamina D.', 'Medikaman estewoyid tankou prednizòn ka bese vitamin D.'), source: 'ods-vitd' },
      { when: 'antiseizure', strength: 'some', why: t('Some seizure medicines speed up how fast the body uses vitamin D.', 'Algunos medicamentos para convulsiones hacen que el cuerpo gaste la vitamina D más rápido.', 'Kèk medikaman pou kriz fè kò a itilize vitamin D pi vit.'), source: 'ods-vitd' },
    ],
    test: { lab: 'vitamin-d-25-hydroxy', range: 'vitd', name: t('Vitamin D (25-hydroxy) blood test', 'Prueba de sangre de vitamina D (25-hidroxi)', 'Tès san vitamin D (25-idwoksi)') },
    checkWhenTaking: true,
    ul: '4,000 IU (100 mcg) a day for adults',
    tooMuch: t('More than 4,000 IU a day for a long time can raise calcium too high. That can hurt the kidneys and heart.', 'Más de 4,000 UI al día por mucho tiempo puede subir demasiado el calcio. Eso puede dañar los riñones y el corazón.', 'Plis pase 4,000 IU pa jou pandan lontan ka fè kalsyòm monte twòp. Sa ka fè ren ak kè mal.'),
    safety: [
      { when: 'thiazide', kind: 'caution', level: 'medium', why: t('Some water pills (like hydrochlorothiazide) plus vitamin D can raise calcium too high.', 'Algunas pastillas de agua (como hidroclorotiazida) junto con vitamina D pueden subir mucho el calcio.', 'Kèk grenn dlo (tankou idwoklowotyazid) ansanm ak vitamin D ka fè kalsyòm monte twòp.'), source: 'ods-vitd' },
    ],
    owner: { item: 'Vitamin D3 + K2', rating: 'Good', note: 'helps mainly if your level is low', for: 'Bones, immunity' },
    sources: ['ods-vitd', 'uspstf-vitamins', 'uspstf-falls', 'uspstf-fracture', 'uspstf-vitd-screen', 'endo-vitd', 'owner-list'],
  },
  {
    id: 'b12',
    name: t('Vitamin B12', 'Vitamina B12', 'Vitamin B12'),
    words: ['b12', 'vitamin b12', 'b 12', 'cyanocobalamin', 'methylcobalamin', 'cobalamin', 'vitamina b12'],
    what: t('A vitamin from animal foods. Your nerves and blood cells need it.', 'Una vitamina de alimentos de origen animal. Sus nervios y células de la sangre la necesitan.', 'Yon vitamin ki soti nan manje bèt. Nè ou ak selil san ou bezwen l.'),
    addresses: [
      { what: t('Low B12, which can cause tiredness, anemia and numb or tingling hands and feet', 'B12 baja, que puede causar cansancio, anemia y manos o pies dormidos', 'B12 ki ba, ki ka bay fatig, anemi ak men oswa pye ki angoudi'), evidence: 'strong', source: 'ods-b12' },
    ],
    doesNot: [
      { what: t('Extra B12 does not boost energy in people whose level is normal.', 'Más B12 no da más energía si su nivel es normal.', 'Plis B12 pa bay plis enèji si nivo ou nòmal.'), source: 'ods-b12' },
    ],
    runsLow: [
      { when: 'metformin', strength: 'strong', why: t('Metformin can lower vitamin B12 over time, especially after several years.', 'La metformina puede bajar la vitamina B12 con el tiempo, sobre todo después de varios años.', 'Metfòmin ka bese vitamin B12 avèk tan, sitou apre plizyè ane.'), source: 'ods-b12' },
      { when: 'acid-reducer', strength: 'strong', why: t('Stomach-acid medicines (like omeprazole or famotidine) can lower B12 when taken for a long time.', 'Los medicamentos para el ácido del estómago (como omeprazol o famotidina) pueden bajar la B12 si se toman mucho tiempo.', 'Medikaman pou asid nan vant (tankou omeprazòl oswa famotidin) ka bese B12 si ou pran yo lontan.'), source: 'ods-b12' },
      { when: 'vegan', strength: 'strong', why: t('B12 comes almost only from animal foods, so vegans often run low without fortified foods or a supplement.', 'La B12 viene casi solo de alimentos animales, así que los veganos suelen tenerla baja sin alimentos fortificados o suplemento.', 'B12 soti prèske sèlman nan manje bèt, kidonk moun vegan souvan ba si yo pa pran manje fòtifye oswa sipleman.'), source: 'ods-b12' },
      { when: 'bariatric', strength: 'strong', why: t('Weight-loss surgery makes B12 hard to absorb.', 'La cirugía para bajar de peso hace difícil absorber la B12.', 'Operasyon pou pèdi pwa fè B12 difisil pou absòbe.'), source: 'ods-b12' },
      { when: 'pernicious-anemia', strength: 'strong', why: t('Pernicious anemia stops the stomach from absorbing B12 from food.', 'La anemia perniciosa impide que el estómago absorba la B12 de la comida.', 'Anemi pènisyez anpeche vant lan absòbe B12 nan manje.'), source: 'ods-b12' },
      { when: 'vegetarian', strength: 'some', why: t('Vegetarians eat fewer B12 foods and can run low.', 'Los vegetarianos comen menos alimentos con B12 y pueden tenerla baja.', 'Moun vejetaryen manje mwens manje ki gen B12 epi yo ka ba.'), source: 'ods-b12' },
      { when: 'age65', strength: 'some', why: t('Many older adults absorb less B12 from food.', 'Muchos adultos mayores absorben menos B12 de la comida.', 'Anpil granmoun absòbe mwens B12 nan manje.'), source: 'ods-b12' },
      { when: 'malabsorption', strength: 'some', why: t('Gut conditions like celiac or Crohn’s can lower B12.', 'Problemas del intestino como celiaquía o Crohn pueden bajar la B12.', 'Pwoblèm trip tankou seliyak oswa Crohn ka bese B12.'), source: 'ods-b12' },
    ],
    test: { lab: 'vitamin-b12', range: 'b12', name: t('Vitamin B12 blood test', 'Prueba de sangre de vitamina B12', 'Tès san vitamin B12') },
    checkWhenTaking: true,
    tooMuch: t('No upper limit is set. B12 has low risk of harm from too much.', 'No hay límite máximo. La B12 tiene poco riesgo por exceso.', 'Pa gen limit maksimòm. B12 pa gen anpil risk si ou pran twòp.'),
    safety: [],
    owner: { item: 'Vitamin B12', rating: 'Good', note: 'only if low', for: 'Energy, nerves' },
    sources: ['ods-b12', 'owner-list'],
  },
  {
    id: 'folate',
    name: t('Folic acid (folate)', 'Ácido fólico (folato)', 'Asid folik (folat)'),
    words: ['folic acid', 'folate', 'methylfolate', 'l methylfolate', 'vitamin b9', 'acido folico', 'prenatal', 'prenatal vitamin', 'prenatals'],
    what: t('A B vitamin the body needs to make new cells. Folic acid is the form in pills and fortified foods.', 'Una vitamina B que el cuerpo necesita para hacer células nuevas. El ácido fólico es la forma en pastillas y alimentos fortificados.', 'Yon vitamin B kò a bezwen pou fè nouvo selil. Asid folik se fòm ki nan grenn ak manje fòtifye.'),
    addresses: [
      { what: t('Lowers the chance of serious birth defects of the brain and spine when taken before and early in pregnancy (USPSTF grade A: 0.4 to 0.8 mg a day for anyone who could become pregnant)', 'Baja el riesgo de defectos graves del cerebro y la columna del bebé si se toma antes y al inicio del embarazo (USPSTF grado A: 0.4 a 0.8 mg al día para quien pueda quedar embarazada)', 'Bese chans pou gwo defo nan sèvo ak kolòn ti bebe a si ou pran l anvan ak nan kòmansman gwosès (USPSTF nòt A: 0.4 a 0.8 mg chak jou pou nenpòt moun ki ka vin ansent)'), evidence: 'strong', source: 'uspstf-folic' },
      { what: t('Low folate, which can cause a type of anemia', 'Folato bajo, que puede causar un tipo de anemia', 'Folat ki ba, ki ka bay yon kalite anemi'), evidence: 'strong', source: 'ods-folate' },
    ],
    doesNot: [
      { what: t('Extra folic acid does not prevent heart disease or cancer.', 'Más ácido fólico no previene enfermedades del corazón ni cáncer.', 'Plis asid folik pa anpeche maladi kè oswa kansè.'), source: 'uspstf-vitamins' },
    ],
    runsLow: [
      { when: 'alcohol', strength: 'some', why: t('Heavy drinking lowers folate.', 'Beber mucho alcohol baja el folato.', 'Bwè anpil alkòl bese folat.'), source: 'ods-folate' },
      { when: 'malabsorption', strength: 'some', why: t('Gut conditions like celiac can lower folate.', 'Problemas del intestino como la celiaquía pueden bajar el folato.', 'Pwoblèm trip tankou seliyak ka bese folat.'), source: 'ods-folate' },
      { when: 'antiseizure', strength: 'some', why: t('Some seizure medicines can lower folate.', 'Algunos medicamentos para convulsiones pueden bajar el folato.', 'Kèk medikaman pou kriz ka bese folat.'), source: 'ods-folate' },
    ],
    test: { lab: 'folate', name: t('Folate blood test', 'Prueba de sangre de folato', 'Tès san folat') },
    ul: '1,000 mcg (1 mg) of folic acid a day for adults, from pills and fortified foods',
    tooMuch: t('More than 1,000 mcg of folic acid a day can hide low B12, so nerve damage can go unnoticed.', 'Más de 1,000 mcg de ácido fólico al día puede ocultar una B12 baja, y el daño a los nervios puede pasar sin notarse.', 'Plis pase 1,000 mcg asid folik pa jou ka kache B12 ki ba, epi domaj nan nè ka pase san moun pa remake.'),
    safety: [
      { when: 'antiseizure', kind: 'interaction', level: 'medium', why: t('Folic acid can change the level of some seizure medicines (like phenytoin).', 'El ácido fólico puede cambiar el nivel de algunos medicamentos para convulsiones (como fenitoína).', 'Asid folik ka chanje nivo kèk medikaman pou kriz (tankou fenitoyin).'), source: 'ods-folate' },
    ],
    sources: ['ods-folate', 'uspstf-folic', 'uspstf-vitamins'],
  },
  {
    id: 'iron',
    name: t('Iron', 'Hierro', 'Fè'),
    words: ['iron', 'ferrous sulfate', 'ferrous gluconate', 'ferrous fumarate', 'ferrous', 'hierro', 'iron bisglycinate'],
    what: t('A mineral your red blood cells need to carry oxygen.', 'Un mineral que sus glóbulos rojos necesitan para llevar oxígeno.', 'Yon mineral globil wouj ou bezwen pou pote oksijèn.'),
    addresses: [
      { what: t('Low iron and iron-deficiency anemia (tiredness, short of breath, pale skin)', 'Hierro bajo y anemia por falta de hierro (cansancio, falta de aire, piel pálida)', 'Fè ki ba ak anemi akoz mank fè (fatig, souf kout, po pal)'), evidence: 'strong', source: 'ods-iron' },
    ],
    doesNot: [
      { what: t('Iron does not boost energy if your iron is normal, and extra iron can build up and do harm.', 'El hierro no da energía si su hierro está normal, y el exceso se puede acumular y hacer daño.', 'Fè pa bay enèji si fè ou nòmal, epi twòp fè ka rasanble nan kò a epi fè mal.'), source: 'ods-iron' },
    ],
    runsLow: [
      { when: 'heavy-periods', strength: 'strong', why: t('Heavy periods lose iron every month.', 'Las reglas abundantes pierden hierro cada mes.', 'Règ ki fò fè ou pèdi fè chak mwa.'), source: 'ods-iron' },
      { when: 'pregnant', strength: 'strong', why: t('Pregnancy needs much more iron.', 'El embarazo necesita mucho más hierro.', 'Gwosès bezwen plis fè.'), source: 'ods-iron' },
      { when: 'bariatric', strength: 'strong', why: t('Weight-loss surgery makes iron hard to absorb.', 'La cirugía para bajar de peso hace difícil absorber el hierro.', 'Operasyon pou pèdi pwa fè fè difisil pou absòbe.'), source: 'ods-iron' },
      { when: 'malabsorption', strength: 'some', why: t('Gut conditions like celiac can lower iron.', 'Problemas del intestino como la celiaquía pueden bajar el hierro.', 'Pwoblèm trip tankou seliyak ka bese fè.'), source: 'ods-iron' },
      { when: 'vegan', strength: 'some', why: t('Iron from plants is harder to absorb than iron from meat.', 'El hierro de las plantas se absorbe peor que el de la carne.', 'Fè ki nan plant pi difisil pou absòbe pase fè ki nan vyann.'), source: 'ods-iron' },
      { when: 'vegetarian', strength: 'some', why: t('Iron from plants is harder to absorb than iron from meat.', 'El hierro de las plantas se absorbe peor que el de la carne.', 'Fè ki nan plant pi difisil pou absòbe pase fè ki nan vyann.'), source: 'ods-iron' },
    ],
    test: { lab: 'ferritin', name: t('Ferritin (iron stores) blood test', 'Prueba de ferritina (reservas de hierro)', 'Tès feritin (rezèv fè)') },
    checkWhenTaking: true,
    ul: '45 mg of elemental iron a day for adults',
    tooMuch: t('More than 45 mg a day often upsets the stomach and causes constipation. Iron pills are a top cause of poisoning in young children: keep them locked away.', 'Más de 45 mg al día suele causar malestar de estómago y estreñimiento. Las pastillas de hierro son una causa principal de envenenamiento en niños pequeños: guárdelas bajo llave.', 'Plis pase 45 mg pa jou souvan bay vant fè mal ak konstipasyon. Grenn fè se youn nan pi gwo kòz anpwazònman nan timoun piti: fèmen yo byen.'),
    safety: [
      { when: 'levothyroxine', kind: 'interaction', level: 'high', why: t('Iron can block thyroid pills if taken at the same time. They are usually taken at least 4 hours apart.', 'El hierro puede bloquear las pastillas de tiroides si se toman al mismo tiempo. Por lo general se separan al menos 4 horas.', 'Fè ka bloke grenn tiwoyid si ou pran yo menm lè. Anjeneral yo separe yo omwen 4 èdtan.'), source: 'fda-levo' },
      { when: 'abx-binding', kind: 'interaction', level: 'medium', why: t('Iron can block some antibiotics (like ciprofloxacin or doxycycline). Spacing them apart matters.', 'El hierro puede bloquear algunos antibióticos (como ciprofloxacino o doxiciclina). Es importante separarlos.', 'Fè ka bloke kèk antibyotik (tankou siprofloksasin oswa doksisiklin). Li enpòtan pou separe yo.'), source: 'ods-iron' },
    ],
    sources: ['ods-iron', 'uspstf-iron-preg', 'fda-levo'],
  },
  {
    id: 'magnesium',
    name: t('Magnesium', 'Magnesio', 'Mayezyòm'),
    words: ['magnesium', 'magnesium glycinate', 'magnesium citrate', 'magnesium oxide', 'mag oxide', 'magnesio'],
    what: t('A mineral that helps muscles, nerves, blood sugar and heart rhythm.', 'Un mineral que ayuda a los músculos, los nervios, el azúcar en la sangre y el ritmo del corazón.', 'Yon mineral ki ede misk, nè, sik nan san ak ritm kè.'),
    addresses: [
      { what: t('Low magnesium', 'Magnesio bajo', 'Mayezyòm ki ba'), evidence: 'strong', source: 'ods-mg' },
      { what: t('Constipation (magnesium citrate or oxide, short term)', 'Estreñimiento (citrato u óxido de magnesio, por poco tiempo)', 'Konstipasyon (sitrat oswa oksid mayezyòm, pou yon ti tan)'), evidence: 'strong', source: 'ods-mg' },
      { what: t('Preventing migraines', 'Prevenir migrañas', 'Anpeche migrèn'), evidence: 'modest', source: 'ods-mg' },
      { what: t('Sleep and blood sugar, mostly if you run low', 'El sueño y el azúcar en la sangre, sobre todo si está bajo', 'Dòmi ak sik nan san, sitou si ou ba'), evidence: 'modest', source: 'owner-list' },
    ],
    doesNot: [
      { what: t('Magnesium does not help night leg cramps for most people.', 'El magnesio no ayuda con los calambres nocturnos de piernas en la mayoría de las personas.', 'Mayezyòm pa ede kranp janm lannwit pou pifò moun.'), source: 'owner-list' },
    ],
    runsLow: [
      { when: 'acid-reducer', strength: 'strong', why: t('Taking a stomach-acid medicine like omeprazole for a long time can lower magnesium (FDA warning, 2011).', 'Tomar un medicamento para el ácido como omeprazol por mucho tiempo puede bajar el magnesio (advertencia de la FDA, 2011).', 'Pran yon medikaman pou asid tankou omeprazòl pandan lontan ka bese mayezyòm (avètisman FDA, 2011).'), source: 'ods-mg' },
      { when: 'loop-thiazide', strength: 'some', why: t('Some water pills make the body lose magnesium in urine.', 'Algunas pastillas de agua hacen que el cuerpo pierda magnesio en la orina.', 'Kèk grenn dlo fè kò a pèdi mayezyòm nan pipi.'), source: 'ods-mg' },
      { when: 'alcohol', strength: 'some', why: t('Heavy drinking lowers magnesium.', 'Beber mucho alcohol baja el magnesio.', 'Bwè anpil alkòl bese mayezyòm.'), source: 'ods-mg' },
      { when: 'malabsorption', strength: 'some', why: t('Gut conditions like Crohn’s can lower magnesium.', 'Problemas del intestino como Crohn pueden bajar el magnesio.', 'Pwoblèm trip tankou Crohn ka bese mayezyòm.'), source: 'ods-mg' },
    ],
    test: { lab: 'magnesium', name: t('Magnesium blood test', 'Prueba de sangre de magnesio', 'Tès san mayezyòm') },
    ul: '350 mg a day from supplements for adults (food does not count)',
    tooMuch: t('More than 350 mg a day from pills can cause diarrhea and cramps. Much higher amounts can be dangerous, mostly with kidney disease.', 'Más de 350 mg al día en pastillas puede causar diarrea y cólicos. Cantidades mucho más altas pueden ser peligrosas, sobre todo con enfermedad de los riñones.', 'Plis pase 350 mg pa jou nan grenn ka bay dyare ak doulè vant. Pi gwo kantite ka danjere, sitou si ren yo malad.'),
    safety: [
      { when: 'kidney', kind: 'caution', level: 'high', why: t('With kidney disease, magnesium can build up in the blood.', 'Con enfermedad de los riñones, el magnesio se puede acumular en la sangre.', 'Lè ren yo malad, mayezyòm ka rasanble nan san an.'), source: 'ods-mg' },
      { when: 'abx-binding', kind: 'interaction', level: 'medium', why: t('Magnesium can block some antibiotics (like ciprofloxacin or doxycycline). Spacing them apart matters.', 'El magnesio puede bloquear algunos antibióticos (como ciprofloxacino o doxiciclina). Es importante separarlos.', 'Mayezyòm ka bloke kèk antibyotik (tankou siprofloksasin oswa doksisiklin). Li enpòtan pou separe yo.'), source: 'ods-mg' },
      { when: 'bisphosphonate', kind: 'interaction', level: 'medium', why: t('Magnesium can block bone medicines like alendronate. Spacing them apart matters.', 'El magnesio puede bloquear medicamentos para los huesos como alendronato. Es importante separarlos.', 'Mayezyòm ka bloke medikaman pou zo tankou alendwonat. Li enpòtan pou separe yo.'), source: 'ods-mg' },
    ],
    owner: { item: 'Magnesium glycinate', rating: 'Good', note: 'mostly if you run low', for: 'Sleep, cramps, blood sugar' },
    sources: ['ods-mg', 'owner-list'],
  },
  {
    id: 'calcium',
    name: t('Calcium', 'Calcio', 'Kalsyòm'),
    words: ['calcium', 'calcium carbonate', 'calcium citrate', 'calcio', 'caltrate', 'os cal', 'oscal', 'tums'],
    what: t('The main mineral in bones and teeth.', 'El mineral principal de los huesos y los dientes.', 'Prensipal mineral ki nan zo ak dan.'),
    addresses: [
      { what: t('Bone health when you do not get enough from food, often with vitamin D', 'La salud de los huesos cuando no recibe suficiente de la comida, a menudo con vitamina D', 'Sante zo lè ou pa jwenn ase nan manje, souvan ak vitamin D'), evidence: 'good', source: 'ods-ca' },
    ],
    doesNot: [
      { what: t('Calcium pills do not protect the heart (no heart benefit in large trials).', 'Las pastillas de calcio no protegen el corazón (sin beneficio en estudios grandes).', 'Grenn kalsyòm pa pwoteje kè (pa gen benefis nan gwo etid).'), source: 'uspstf-vitamins' },
      { what: t('Low doses with vitamin D do not prevent broken bones in women after menopause living at home (USPSTF).', 'Dosis bajas con vitamina D no previenen fracturas en mujeres después de la menopausia que viven en casa (USPSTF).', 'Ti dòz ak vitamin D pa anpeche zo kase nan fanm apre menopoz ki rete lakay yo (USPSTF).'), source: 'uspstf-fracture' },
      { what: t('A blood calcium test does not show how much calcium you eat.', 'La prueba de calcio en sangre no muestra cuánto calcio come.', 'Tès kalsyòm nan san pa montre konbyen kalsyòm ou manje.'), source: 'ods-ca' },
    ],
    runsLow: [],
    ul: '2,500 mg a day (ages 19 to 50); 2,000 mg a day (51 and older)',
    tooMuch: t('Too much can cause constipation and kidney stones. Getting calcium from food is preferred.', 'Demasiado puede causar estreñimiento y piedras en los riñones. Es mejor obtener el calcio de la comida.', 'Twòp ka bay konstipasyon ak wòch nan ren. Li pi bon pou jwenn kalsyòm nan manje.'),
    safety: [
      { when: 'levothyroxine', kind: 'interaction', level: 'high', why: t('Calcium can block thyroid pills if taken at the same time. They are usually taken at least 4 hours apart.', 'El calcio puede bloquear las pastillas de tiroides si se toman al mismo tiempo. Por lo general se separan al menos 4 horas.', 'Kalsyòm ka bloke grenn tiwoyid si ou pran yo menm lè. Anjeneral yo separe yo omwen 4 èdtan.'), source: 'fda-levo' },
      { when: 'abx-binding', kind: 'interaction', level: 'medium', why: t('Calcium can block some antibiotics (like ciprofloxacin or doxycycline). Spacing them apart matters.', 'El calcio puede bloquear algunos antibióticos (como ciprofloxacino o doxiciclina). Es importante separarlos.', 'Kalsyòm ka bloke kèk antibyotik (tankou siprofloksasin oswa doksisiklin). Li enpòtan pou separe yo.'), source: 'ods-ca' },
      { when: 'bisphosphonate', kind: 'interaction', level: 'medium', why: t('Calcium can block bone medicines like alendronate. Spacing them apart matters.', 'El calcio puede bloquear medicamentos para los huesos como alendronato. Es importante separarlos.', 'Kalsyòm ka bloke medikaman pou zo tankou alendwonat. Li enpòtan pou separe yo.'), source: 'ods-ca' },
      { when: 'thiazide', kind: 'caution', level: 'medium', why: t('Some water pills (like hydrochlorothiazide) plus calcium can raise calcium too high.', 'Algunas pastillas de agua (como hidroclorotiazida) junto con calcio pueden subir mucho el calcio.', 'Kèk grenn dlo (tankou idwoklowotyazid) ansanm ak kalsyòm ka fè kalsyòm monte twòp.'), source: 'ods-ca' },
      { when: 'kidney-stones', kind: 'caution', level: 'medium', why: t('Calcium pills may raise the chance of kidney stones in some people.', 'Las pastillas de calcio pueden aumentar el riesgo de piedras en los riñones en algunas personas.', 'Grenn kalsyòm ka ogmante chans pou wòch nan ren nan kèk moun.'), source: 'ods-ca' },
    ],
    owner: { item: 'Vitamin E, calcium pills, multivitamins', rating: 'Skip', note: 'no heart benefit in large trials', for: 'Heart protection' },
    sources: ['ods-ca', 'uspstf-vitamins', 'uspstf-fracture', 'fda-levo', 'owner-list'],
  },
  {
    id: 'fish-oil',
    name: t('Fish oil (omega-3)', 'Aceite de pescado (omega-3)', 'Lwil pwason (omega-3)'),
    words: ['fish oil', 'omega 3', 'omega3', 'krill oil', 'epa', 'dha', 'cod liver oil', 'aceite de pescado', 'icosapent', 'lovaza', 'vascepa'],
    what: t('Healthy fats (EPA and DHA) found in oily fish like salmon and sardines.', 'Grasas sanas (EPA y DHA) que hay en pescados grasos como salmón y sardinas.', 'Bon grès (EPA ak DHA) ki nan pwason gra tankou somon ak sadin.'),
    addresses: [
      { what: t('Lowering high triglycerides (a blood fat)', 'Bajar los triglicéridos altos (una grasa de la sangre)', 'Bese trigliserid ki wo (yon grès nan san)'), evidence: 'strong', source: 'ods-omega3' },
    ],
    doesNot: [
      { what: t('Store-bought fish oil has not been shown to prevent heart attacks or strokes in most people. (A prescription form is a different product.)', 'No se ha probado que el aceite de pescado de tienda prevenga infartos o derrames en la mayoría de las personas. (La forma con receta es otro producto.)', 'Pa gen prèv lwil pwason ki vann nan magazen anpeche atak kè oswa estwòk nan pifò moun. (Fòm ak preskripsyon an se yon lòt pwodui.)'), source: 'ods-omega3' },
    ],
    runsLow: [],
    ul: 'None set. FDA: up to 5 g a day of EPA + DHA from supplements is generally safe',
    tooMuch: t('High amounts can raise bleeding risk and, in some studies, the chance of an irregular heartbeat (atrial fibrillation).', 'Cantidades altas pueden aumentar el riesgo de sangrado y, en algunos estudios, de latidos irregulares (fibrilación auricular).', 'Gwo kantite ka ogmante risk senyen epi, nan kèk etid, chans pou kè bat iregilye (fibrilasyon oriikilè).'),
    safety: [
      { when: 'blood-thinner', kind: 'caution', level: 'high', why: t('Fish oil with a blood thinner (like warfarin) may raise the chance of bleeding, especially at high doses.', 'El aceite de pescado con un anticoagulante (como warfarina) puede aumentar el riesgo de sangrado, sobre todo en dosis altas.', 'Lwil pwason ak yon medikaman pou fè san an klè (tankou warfarin) ka ogmante chans pou senyen, sitou ak gwo dòz.'), source: 'ods-omega3' },
    ],
    owner: { item: 'Omega-3 fish oil', rating: 'Strong', note: 'for triglycerides; mixed for everything else', for: 'Triglycerides' },
    sources: ['ods-omega3', 'owner-list'],
  },
  {
    id: 'biotin',
    name: t('Biotin (vitamin B7)', 'Biotina (vitamina B7)', 'Byotin (vitamin B7)'),
    words: ['biotin', 'vitamin b7', 'biotina', 'hair skin nails', 'hair skin and nails', 'hair and nails'],
    what: t('A B vitamin often sold for hair, skin and nails. Most people get enough from food.', 'Una vitamina B que se vende para el cabello, la piel y las uñas. La mayoría recibe suficiente de la comida.', 'Yon vitamin B yo vann pou cheve, po ak zong. Pifò moun jwenn ase nan manje.'),
    addresses: [
      { what: t('Biotin deficiency, which is rare', 'La falta de biotina, que es rara', 'Mank byotin, ki ra'), evidence: 'strong', source: 'ods-biotin' },
    ],
    doesNot: [
      { what: t('It does not help hair, skin or nails unless you are low, which is rare.', 'No ayuda al cabello, la piel ni las uñas a menos que esté bajo, lo cual es raro.', 'Li pa ede cheve, po oswa zong sof si ou ba, sa ki ra.'), source: 'ods-biotin' },
    ],
    runsLow: [],
    tooMuch: t('No upper limit is set. The main risk is wrong lab results: high doses can make heart, thyroid and hormone tests read wrong.', 'No hay límite máximo. El riesgo principal son resultados de laboratorio falsos: dosis altas pueden alterar pruebas del corazón, la tiroides y hormonas.', 'Pa gen limit maksimòm. Pi gwo risk la se rezilta laboratwa ki pa bon: gwo dòz ka fè tès kè, tiwoyid ak òmòn bay move rezilta.'),
    safety: [],
    labInterference: [
      { labs: ['troponin'], why: t('Biotin can make a heart attack test (troponin) read falsely low. Tell the lab and your doctor you take it.', 'La biotina puede hacer que la prueba de infarto (troponina) salga falsamente baja. Dígale al laboratorio y a su médico que la toma.', 'Byotin ka fè tès atak kè (twoponin) parèt ba pou anyen. Di laboratwa a ak doktè ou ke ou pran l.'), source: 'fda-biotin' },
      { labs: ['tsh', 'free-t4', 'free-t3', 'total-t4'], why: t('Biotin can make thyroid tests read wrong. Tell the lab and your doctor you take it; many labs ask you to stop it a few days before.', 'La biotina puede alterar las pruebas de tiroides. Dígale al laboratorio y a su médico que la toma; muchos laboratorios piden dejarla unos días antes.', 'Byotin ka fè tès tiwoyid bay move rezilta. Di laboratwa a ak doktè ou ke ou pran l; anpil laboratwa mande pou ou sispann li kèk jou anvan.'), source: 'fda-biotin' },
      { labs: ['psa', 'testosterone-total', 'estradiol', 'hcg-quantitative'], why: t('High-dose biotin can throw off some hormone tests, like PSA and testosterone.', 'La biotina en dosis altas puede alterar algunas pruebas de hormonas, como PSA y testosterona.', 'Gwo dòz byotin ka chanje kèk tès òmòn, tankou PSA ak testostewòn.'), source: 'fda-biotin', review: true },
    ],
    owner: { item: 'Biotin for hair, skin and nails', rating: 'Skip', note: "doesn't help unless you're low, and high doses can throw off PSA, thyroid, testosterone and heart-attack blood tests", for: 'Hair, skin, nails' },
    sources: ['ods-biotin', 'fda-biotin', 'owner-list'],
  },
  {
    id: 'vitamin-c',
    name: t('Vitamin C', 'Vitamina C', 'Vitamin C'),
    words: ['vitamin c', 'ascorbic acid', 'emergen c', 'emergenc', 'vitamina c'],
    what: t('A vitamin in fruits and vegetables. It helps heal wounds and absorb iron from plants.', 'Una vitamina de frutas y verduras. Ayuda a sanar heridas y absorber el hierro de las plantas.', 'Yon vitamin ki nan fwi ak legim. Li ede blese geri epi absòbe fè ki nan plant.'),
    addresses: [
      { what: t('Vitamin C deficiency (scurvy), which is rare', 'La falta de vitamina C (escorbuto), que es rara', 'Mank vitamin C (eskòbit), ki ra'), evidence: 'strong', source: 'ods-vitc' },
      { what: t('Colds: a tiny effect on how long they last', 'Resfriados: un efecto muy pequeño en cuánto duran', 'Grip: yon ti efè sou konbyen tan li dire'), evidence: 'weak', source: 'ods-vitc' },
    ],
    doesNot: [
      { what: t('It does not prevent colds for most people.', 'No previene los resfriados en la mayoría de las personas.', 'Li pa anpeche grip pou pifò moun.'), source: 'ods-vitc' },
      { what: t('Pills do not prevent heart disease or cancer.', 'Las pastillas no previenen enfermedades del corazón ni cáncer.', 'Grenn yo pa anpeche maladi kè oswa kansè.'), source: 'uspstf-vitamins' },
    ],
    runsLow: [],
    ul: '2,000 mg a day for adults',
    tooMuch: t('More than 2,000 mg a day can cause diarrhea and stomach cramps, and may add to kidney stones.', 'Más de 2,000 mg al día puede causar diarrea y cólicos, y puede contribuir a piedras en los riñones.', 'Plis pase 2,000 mg pa jou ka bay dyare ak doulè vant, epi li ka ede wòch fòme nan ren.'),
    safety: [
      { when: 'kidney-stones', kind: 'caution', level: 'medium', why: t('High-dose vitamin C may raise the chance of kidney stones in people who have had them.', 'La vitamina C en dosis altas puede aumentar el riesgo de piedras en los riñones en quienes ya las tuvieron.', 'Gwo dòz vitamin C ka ogmante chans pou wòch nan ren nan moun ki te deja genyen.'), source: 'ods-vitc' },
    ],
    labInterference: [
      { labs: ['glucose'], why: t('High doses (often over 500 mg a day) can make some glucose sensors read higher than the real sugar. Check your sensor’s instructions.', 'Dosis altas (a menudo más de 500 mg al día) pueden hacer que algunos sensores de glucosa marquen más alto que el azúcar real. Revise las instrucciones de su sensor.', 'Gwo dòz (souvan plis pase 500 mg pa jou) ka fè kèk sansè glikoz make pi wo pase sik reyèl la. Gade enstriksyon sansè ou.'), source: 'ods-vitc', review: true },
      { labs: ['st-fit'], why: t('High doses can hide blood in older stool tests (guaiac type). Tell the lab or doctor before a stool test.', 'Dosis altas pueden ocultar sangre en pruebas de heces antiguas (tipo guayaco). Dígale al laboratorio o al médico antes de una prueba de heces.', 'Gwo dòz ka kache san nan ansyen tès poupou (kalite gayak). Di laboratwa a oswa doktè a anvan yon tès poupou.'), source: 'ods-vitc', review: true },
    ],
    owner: { item: 'Vitamin C', rating: 'Weak', note: 'does not prevent colds; tiny effect on length', for: 'Colds' },
    sources: ['ods-vitc', 'uspstf-vitamins', 'owner-list'],
    review: true,
    reviewNote: 'The glucose-sensor and guaiac stool-test interference lines come from device labels and lab references, not the ODS sheet; confirm sources.',
  },
  {
    id: 'zinc',
    name: t('Zinc', 'Zinc', 'Zenk'),
    words: ['zinc', 'zinc gluconate', 'zinc picolinate', 'zinc lozenges', 'zicam', 'cold eeze', 'zinc acetate'],
    what: t('A mineral the immune system and wound healing need.', 'Un mineral que necesitan las defensas y la curación de heridas.', 'Yon mineral sistèm defans kò a ak geri blese bezwen.'),
    addresses: [
      { what: t('Low zinc', 'Zinc bajo', 'Zenk ki ba'), evidence: 'strong', source: 'ods-zinc' },
      { what: t('Colds: lozenges may cut about 2 days if started on day one', 'Resfriados: las pastillas para chupar pueden acortar unos 2 días si se empiezan el primer día', 'Grip: grenn pou souse ka koupe apeprè 2 jou si ou kòmanse premye jou a'), evidence: 'modest', source: 'ods-zinc' },
    ],
    doesNot: [
      { what: t('Daily zinc does not boost immunity in people who are not low.', 'El zinc diario no mejora las defensas si no está bajo.', 'Zenk chak jou pa ogmante defans kò a si ou pa ba.'), source: 'ods-zinc' },
    ],
    runsLow: [
      { when: 'bariatric', strength: 'some', why: t('Weight-loss surgery can lower zinc.', 'La cirugía para bajar de peso puede bajar el zinc.', 'Operasyon pou pèdi pwa ka bese zenk.'), source: 'ods-zinc' },
      { when: 'malabsorption', strength: 'some', why: t('Gut conditions like Crohn’s can lower zinc.', 'Problemas del intestino como Crohn pueden bajar el zinc.', 'Pwoblèm trip tankou Crohn ka bese zenk.'), source: 'ods-zinc' },
      { when: 'alcohol', strength: 'some', why: t('Heavy drinking lowers zinc.', 'Beber mucho alcohol baja el zinc.', 'Bwè anpil alkòl bese zenk.'), source: 'ods-zinc' },
    ],
    ul: '40 mg a day for adults',
    tooMuch: t('More than 40 mg a day for a long time can cause low copper, which can lead to anemia and nerve problems. Zinc nose sprays have caused loss of smell.', 'Más de 40 mg al día por mucho tiempo puede bajar el cobre, lo que puede causar anemia y problemas de nervios. Los aerosoles nasales de zinc han causado pérdida del olfato.', 'Plis pase 40 mg pa jou pandan lontan ka bese kwiv, sa ki ka bay anemi ak pwoblèm nè. Espre zenk pou nen te fè moun pèdi sant.'),
    safety: [
      { when: 'abx-binding', kind: 'interaction', level: 'medium', why: t('Zinc can block some antibiotics (like ciprofloxacin or doxycycline). Spacing them apart matters.', 'El zinc puede bloquear algunos antibióticos (como ciprofloxacino o doxiciclina). Es importante separarlos.', 'Zenk ka bloke kèk antibyotik (tankou siprofloksasin oswa doksisiklin). Li enpòtan pou separe yo.'), source: 'ods-zinc' },
    ],
    owner: { item: 'Zinc (daily)', rating: 'Modest', note: 'only if low', for: 'Immunity' },
    sources: ['ods-zinc', 'owner-list'],
  },
  {
    id: 'potassium',
    name: t('Potassium', 'Potasio', 'Potasyòm'),
    words: ['potassium', 'potassium chloride', 'potassium citrate', 'potasio', 'k dur', 'klor con', 'salt substitute', 'lite salt', 'nu salt', 'nosalt'],
    what: t('A mineral that helps nerves, muscles and heart rhythm, and balances salt.', 'Un mineral que ayuda a los nervios, los músculos y el ritmo del corazón, y equilibra la sal.', 'Yon mineral ki ede nè, misk ak ritm kè, epi ki balanse sèl.'),
    addresses: [
      { what: t('Low potassium, often from water pills', 'Potasio bajo, a menudo por pastillas de agua', 'Potasyòm ki ba, souvan akoz grenn dlo'), evidence: 'strong', source: 'ods-k' },
      { what: t('Blood pressure and stroke: swapping regular salt for a potassium salt substitute (large trial)', 'Presión y derrames: cambiar la sal común por un sustituto con potasio (estudio grande)', 'Tansyon ak estwòk: chanje sèl nòmal pou yon sèl ak potasyòm (gwo etid)'), evidence: 'strong', source: 'owner-list' },
    ],
    doesNot: [
      { what: t('Potassium pills are not a safe way to lower blood pressure on your own.', 'Las pastillas de potasio no son una forma segura de bajar la presión por su cuenta.', 'Grenn potasyòm pa yon fason ki san danje pou bese tansyon pou kont ou.'), source: 'ods-k' },
    ],
    runsLow: [
      { when: 'loop-thiazide', strength: 'strong', why: t('Many water pills (like furosemide or hydrochlorothiazide) make the body lose potassium.', 'Muchas pastillas de agua (como furosemida o hidroclorotiazida) hacen perder potasio.', 'Anpil grenn dlo (tankou furosemid oswa idwoklowotyazid) fè kò a pèdi potasyòm.'), source: 'ods-k' },
    ],
    test: { lab: 'potassium', range: 'k', name: t('Potassium blood test (part of a basic metabolic panel)', 'Prueba de potasio en sangre (parte del panel metabólico básico)', 'Tès potasyòm nan san (fè pati panèl metabolik debaz)') },
    ul: 'None set. Over-the-counter pills hold 99 mg or less; higher doses are by prescription',
    tooMuch: t('Too much potassium can cause a dangerous heart rhythm. The risk is highest with kidney disease or some blood pressure medicines.', 'Demasiado potasio puede causar un ritmo del corazón peligroso. El riesgo es mayor con enfermedad de los riñones o algunos medicamentos para la presión.', 'Twòp potasyòm ka bay yon ritm kè ki danjere. Risk la pi wo si ren yo malad oswa ak kèk medikaman pou tansyon.'),
    safety: [
      { when: 'k-raising', kind: 'interaction', level: 'high', why: t('Some blood pressure medicines (like lisinopril, losartan or spironolactone) already raise potassium. Adding potassium or a salt substitute can push it too high.', 'Algunos medicamentos para la presión (como lisinopril, losartán o espironolactona) ya suben el potasio. Agregar potasio o un sustituto de sal puede subirlo demasiado.', 'Kèk medikaman pou tansyon (tankou lizinopril, lozatan oswa espiwonolakton) deja fè potasyòm monte. Ajoute potasyòm oswa sèl potasyòm ka fè l monte twòp.'), source: 'ods-k' },
      { when: 'kidney', kind: 'caution', level: 'high', why: t('With kidney disease, potassium can build up to dangerous levels.', 'Con enfermedad de los riñones, el potasio puede subir a niveles peligrosos.', 'Lè ren yo malad, potasyòm ka monte nan nivo ki danjere.'), source: 'ods-k' },
    ],
    owner: { item: 'Potassium salt substitute (Lite Salt, Nu-Salt)', rating: 'Strong', note: '21,000-person trial: 14% fewer strokes, 13% fewer major heart events', for: 'Blood pressure, stroke' },
    sources: ['ods-k', 'owner-list'],
  },
  {
    id: 'multivitamin',
    name: t('Multivitamin', 'Multivitamínico', 'Miltivitamin'),
    words: ['multivitamin', 'multi vitamin', 'multivitamins', 'one a day', 'centrum', 'multivitaminico', 'prenatal', 'prenatal vitamin', 'prenatals'],
    what: t('A pill with many vitamins and minerals in small amounts.', 'Una pastilla con muchas vitaminas y minerales en pequeñas cantidades.', 'Yon grenn ak anpil vitamin ak mineral an ti kantite.'),
    addresses: [
      { what: t('Filling gaps when your diet is very limited', 'Cubrir lo que falta cuando su dieta es muy limitada', 'Ranpli sa ki manke lè manje ou limite anpil'), evidence: 'modest', source: 'ods-mvm' },
      { what: t('Prenatal vitamins give the folic acid advised before and during pregnancy', 'Las vitaminas prenatales dan el ácido fólico recomendado antes y durante el embarazo', 'Vitamin prenatal bay asid folik yo rekòmande anvan ak pandan gwosès'), evidence: 'strong', source: 'uspstf-folic' },
    ],
    doesNot: [
      { what: t('Multivitamins have not been shown to prevent heart disease or cancer (USPSTF: not enough proof).', 'No se ha probado que los multivitamínicos prevengan enfermedades del corazón o cáncer (USPSTF: no hay suficiente prueba).', 'Pa gen prèv miltivitamin anpeche maladi kè oswa kansè (USPSTF: pa gen ase prèv).'), source: 'uspstf-vitamins' },
    ],
    runsLow: [],
    tooMuch: t('Taking a multivitamin plus other single vitamins can add up past the safe limit, mostly for vitamin A, iron and vitamin D.', 'Tomar un multivitamínico más otras vitaminas sueltas puede pasar el límite seguro, sobre todo de vitamina A, hierro y vitamina D.', 'Pran yon miltivitamin ak lòt vitamin apa ka depase limit ki san danje a, sitou pou vitamin A, fè ak vitamin D.'),
    safety: [
      { when: 'levothyroxine', kind: 'interaction', level: 'medium', why: t('Most multivitamins have calcium and iron, which can block thyroid pills. They are usually taken at least 4 hours apart.', 'La mayoría de los multivitamínicos tienen calcio y hierro, que pueden bloquear las pastillas de tiroides. Por lo general se separan al menos 4 horas.', 'Pifò miltivitamin gen kalsyòm ak fè, ki ka bloke grenn tiwoyid. Anjeneral yo separe yo omwen 4 èdtan.'), source: 'fda-levo' },
      { when: 'warfarin', kind: 'caution', level: 'medium', why: t('Many multivitamins have vitamin K. With warfarin, keep the amount steady day to day.', 'Muchos multivitamínicos tienen vitamina K. Con warfarina, mantenga la cantidad igual cada día.', 'Anpil miltivitamin gen vitamin K. Ak warfarin, kenbe menm kantite chak jou.'), source: 'ods-vitk' },
    ],
    owner: { item: 'Vitamin E, calcium pills, multivitamins', rating: 'Skip', note: 'no heart benefit in large trials', for: 'Heart protection' },
    sources: ['ods-mvm', 'uspstf-vitamins', 'uspstf-folic', 'fda-levo', 'owner-list'],
  },
  {
    id: 'vitamin-k2',
    name: t('Vitamin K2', 'Vitamina K2', 'Vitamin K2'),
    words: ['vitamin k2', 'vitamin k', 'k2', 'mk 7', 'mk7', 'menaquinone', 'vitamina k'],
    what: t('A form of vitamin K, which helps blood clot and helps bones.', 'Una forma de vitamina K, que ayuda a la coagulación y a los huesos.', 'Yon fòm vitamin K, ki ede san kaye epi ki ede zo.'),
    addresses: [
      { what: t('Keeping calcium out of arteries: plausible but unproven', 'Mantener el calcio fuera de las arterias: posible pero no probado', 'Kenbe kalsyòm deyò atè yo: li posib men pa pwouve'), evidence: 'weak', source: 'owner-list' },
      { what: t('Bone health: mixed results', 'La salud de los huesos: resultados mixtos', 'Sante zo: rezilta melanje'), evidence: 'weak', source: 'ods-vitk' },
    ],
    doesNot: [
      { what: t('It has not been proven to prevent heart attacks.', 'No se ha probado que prevenga infartos.', 'Pa gen prèv li anpeche atak kè.'), source: 'owner-list' },
    ],
    runsLow: [],
    tooMuch: t('No upper limit is set. The main risk is with warfarin.', 'No hay límite máximo. El riesgo principal es con warfarina.', 'Pa gen limit maksimòm. Pi gwo risk la se ak warfarin.'),
    safety: [
      { when: 'warfarin', kind: 'interaction', level: 'high', why: t('Vitamin K works against warfarin and can make it stop working well. Do not start or stop it without asking.', 'La vitamina K va en contra de la warfarina y puede hacer que deje de funcionar bien. No la empiece ni la deje sin preguntar.', 'Vitamin K travay kont warfarin epi li ka fè l pa mache byen. Pa kòmanse l ni sispann li san ou pa mande.'), source: 'ods-vitk' },
    ],
    owner: { item: 'Vitamin K2 (for arteries)', rating: 'Weak', note: 'plausible but unproven', for: 'Keeping calcium out of arteries' },
    sources: ['ods-vitk', 'owner-list'],
  },
  {
    id: 'creatine',
    name: t('Creatine', 'Creatina', 'Kreyatin'),
    words: ['creatine', 'creatine monohydrate', 'creatina'],
    what: t('A natural compound that gives muscles quick energy. Sold as a powder.', 'Un compuesto natural que da energía rápida a los músculos. Se vende en polvo.', 'Yon konpoze natirèl ki bay misk enèji rapid. Yo vann li an poud.'),
    addresses: [
      { what: t('Muscle and strength with exercise, at any age and in women as well as men', 'Músculo y fuerza con ejercicio, a cualquier edad y en mujeres y hombres', 'Misk ak fòs ak egzèsis, nan nenpòt laj, nan fanm kou nan gason'), evidence: 'strong', source: 'ods-exercise' },
      { what: t('Memory, mostly in older adults: promising but not proven', 'La memoria, sobre todo en mayores: prometedor pero no probado', 'Memwa, sitou nan granmoun: sa bay espwa men li pa pwouve'), evidence: 'weak', source: 'owner-list' },
    ],
    doesNot: [
      { what: t('It does not build muscle without exercise.', 'No crea músculo sin ejercicio.', 'Li pa fè misk san egzèsis.'), source: 'ods-exercise' },
    ],
    runsLow: [],
    ul: 'None set. Studies commonly use 3 to 5 g a day',
    tooMuch: t('It can cause weight gain from water in muscles and stomach upset at high doses.', 'Puede causar aumento de peso por agua en los músculos y malestar de estómago en dosis altas.', 'Li ka fè ou pran pwa akoz dlo nan misk epi bay vant fè mal ak gwo dòz.'),
    safety: [
      { when: 'kidney', kind: 'caution', level: 'high', why: t('With kidney disease, ask a doctor before taking creatine.', 'Con enfermedad de los riñones, pregunte a un médico antes de tomar creatina.', 'Lè ren yo malad, mande yon doktè anvan ou pran kreyatin.'), source: 'owner-list' },
    ],
    labInterference: [
      { labs: ['creatinine', 'egfr'], why: t('Creatine raises creatinine on blood tests, so the kidney number (eGFR) can look worse than it really is. Tell your doctor or the lab you take it.', 'La creatina sube la creatinina en los análisis, y el número de los riñones (eGFR) puede verse peor de lo que es. Dígale a su médico o al laboratorio que la toma.', 'Kreyatin fè kreyatinin monte nan tès san, kidonk nimewo ren an (eGFR) ka sanble pi mal pase jan li ye. Di doktè ou oswa laboratwa a ke ou pran l.'), source: 'owner-list' },
    ],
    owner: { item: 'Creatine monohydrate', rating: 'Strong', note: 'strong evidence for muscle and strength, in women as well as men, and for keeping muscle after 50; memory benefits look promising but are not proven', for: 'Muscle and strength at any age' },
    sources: ['ods-exercise', 'owner-list'],
  },
  {
    id: 'melatonin',
    name: t('Melatonin', 'Melatonina', 'Melatonin'),
    words: ['melatonin', 'melatonina'],
    what: t('A hormone your body makes at night to signal sleep. Sold as pills and gummies.', 'Una hormona que su cuerpo hace de noche para indicar que es hora de dormir. Se vende en pastillas y gomitas.', 'Yon òmòn kò ou fè lannwit pou di li lè pou dòmi. Yo vann li an grenn ak jelly.'),
    addresses: [
      { what: t('Jet lag', 'El desfase horario (jet lag)', 'Fatig vwayaj (jet lag)'), evidence: 'modest', source: 'nccih-melatonin' },
      { what: t('Falling asleep a little faster; low doses work', 'Dormirse un poco más rápido; las dosis bajas funcionan', 'Dòmi yon ti jan pi vit; ti dòz mache'), evidence: 'modest', source: 'nccih-melatonin' },
    ],
    doesNot: [
      { what: t('It does not fix long-term insomnia for most people, and the amount in products often differs from the label.', 'No resuelve el insomnio de largo plazo en la mayoría, y la cantidad real a menudo no coincide con la etiqueta.', 'Li pa rezoud pwoblèm dòmi ki dire lontan pou pifò moun, epi kantite ki nan pwodui a souvan pa menm ak etikèt la.'), source: 'nccih-melatonin' },
    ],
    runsLow: [],
    tooMuch: t('It can cause headache, dizziness and next-day sleepiness. Keep gummies away from children.', 'Puede causar dolor de cabeza, mareo y sueño al día siguiente. Guarde las gomitas lejos de los niños.', 'Li ka bay tèt fè mal, tèt vire ak dòmi nan demen. Kenbe jelly yo lwen timoun.'),
    safety: [
      { when: 'sedative', kind: 'caution', level: 'medium', why: t('With other sleep or anxiety medicines, melatonin can add to the sleepiness.', 'Con otros medicamentos para dormir o la ansiedad, la melatonina puede aumentar el sueño.', 'Ak lòt medikaman pou dòmi oswa enkyetid, melatonin ka ogmante dòmi an.'), source: 'nccih-melatonin' },
      { when: 'pregnant', kind: 'caution', level: 'medium', why: t('There is not enough research on melatonin in pregnancy.', 'No hay suficiente investigación sobre la melatonina en el embarazo.', 'Pa gen ase rechèch sou melatonin pandan gwosès.'), source: 'nccih-melatonin' },
    ],
    owner: { item: 'Melatonin', rating: 'Modest', note: 'low doses work', for: 'Falling asleep, jet lag' },
    sources: ['nccih-melatonin', 'owner-list'],
  },
  {
    id: 'turmeric',
    name: t('Turmeric (curcumin)', 'Cúrcuma (curcumina)', 'Tirmerik (kikimin)'),
    words: ['turmeric', 'curcumin', 'curcuma', 'tumeric'],
    what: t('A yellow spice. Curcumin is its main ingredient.', 'Una especia amarilla. La curcumina es su ingrediente principal.', 'Yon epis jòn. Kikimin se prensipal engredyan li.'),
    addresses: [
      { what: t('Joint pain from arthritis: small studies, modest help', 'Dolor de articulaciones por artritis: estudios pequeños, ayuda modesta', 'Doulè jwenti akoz atrit: ti etid, yon ti èd'), evidence: 'modest', source: 'nccih-turmeric' },
    ],
    doesNot: [
      { what: t('It has not been proven to treat any disease.', 'No se ha probado que trate ninguna enfermedad.', 'Pa gen prèv li trete okenn maladi.'), source: 'nccih-turmeric' },
    ],
    runsLow: [],
    tooMuch: t('Supplements have been linked to rare liver injury.', 'Los suplementos se han relacionado con daño raro al hígado.', 'Sipleman yo te gen rapò ak domaj fwa ki ra.'),
    safety: [
      { when: 'blood-thinner', kind: 'caution', level: 'medium', why: t('Turmeric supplements may add to bleeding risk with a blood thinner.', 'Los suplementos de cúrcuma pueden aumentar el riesgo de sangrado con un anticoagulante.', 'Sipleman tirmerik ka ogmante risk senyen ak yon medikaman pou fè san an klè.'), source: 'owner-list', review: true },
      { when: 'liver', kind: 'caution', level: 'medium', why: t('Turmeric supplements have been linked to rare liver injury.', 'Los suplementos de cúrcuma se han relacionado con daño raro al hígado.', 'Sipleman tirmerik te gen rapò ak domaj fwa ki ra.'), source: 'nccih-turmeric' },
    ],
    owner: { item: 'Curcumin (turmeric)', rating: 'Modest', note: 'rare liver problems', for: 'Joint pain, inflammation' },
    sources: ['nccih-turmeric', 'owner-list'],
  },
  {
    id: 'ashwagandha',
    name: t('Ashwagandha', 'Ashwagandha', 'Ashwagandha'),
    words: ['ashwagandha', 'withania'],
    what: t('An herb from India used for stress and sleep.', 'Una hierba de la India que se usa para el estrés y el sueño.', 'Yon plant ki soti nan peyi End yo itilize pou estrès ak dòmi.'),
    addresses: [
      { what: t('Stress and anxiety: some short studies show help', 'Estrés y ansiedad: algunos estudios cortos muestran ayuda', 'Estrès ak enkyetid: kèk ti etid kout montre li ede'), evidence: 'modest', source: 'ods-ashwagandha' },
      { what: t('Sleep: some short studies show help', 'Sueño: algunos estudios cortos muestran ayuda', 'Dòmi: kèk ti etid kout montre li ede'), evidence: 'modest', source: 'ods-ashwagandha' },
    ],
    doesNot: [
      { what: t('Long-term safety is not known.', 'No se conoce si es seguro a largo plazo.', 'Nou pa konnen si li san danje alontèm.'), source: 'ods-ashwagandha' },
    ],
    runsLow: [],
    tooMuch: t('Rare liver injury has been reported. It may raise thyroid hormone levels.', 'Se ha reportado daño raro al hígado. Puede subir las hormonas de la tiroides.', 'Yo rapòte domaj fwa ki ra. Li ka fè òmòn tiwoyid monte.'),
    safety: [
      { when: 'levothyroxine', kind: 'caution', level: 'medium', why: t('Ashwagandha may raise thyroid hormone, which matters if you take thyroid medicine.', 'La ashwagandha puede subir la hormona de la tiroides, lo que importa si toma medicina para la tiroides.', 'Ashwagandha ka fè òmòn tiwoyid monte, sa ki enpòtan si ou pran medikaman tiwoyid.'), source: 'ods-ashwagandha' },
      { when: 'liver', kind: 'caution', level: 'medium', why: t('Rare liver injury has been reported with ashwagandha.', 'Se ha reportado daño raro al hígado con la ashwagandha.', 'Yo rapòte domaj fwa ki ra ak ashwagandha.'), source: 'ods-ashwagandha' },
      { when: 'pregnant', kind: 'caution', level: 'high', why: t('Ashwagandha may not be safe during pregnancy.', 'La ashwagandha puede no ser segura durante el embarazo.', 'Ashwagandha ka pa san danje pandan gwosès.'), source: 'ods-ashwagandha' },
      { when: 'sedative', kind: 'caution', level: 'medium', why: t('With sleep or anxiety medicines, it may add to the sleepiness.', 'Con medicamentos para dormir o la ansiedad, puede aumentar el sueño.', 'Ak medikaman pou dòmi oswa enkyetid, li ka ogmante dòmi an.'), source: 'ods-ashwagandha', review: true },
    ],
    owner: { item: 'Ashwagandha', rating: 'Modest', note: '', for: 'Stress, sleep' },
    sources: ['ods-ashwagandha', 'owner-list'],
  },
  {
    id: 'st-johns-wort',
    name: t("St. John's wort", 'Hierba de San Juan', 'Fèy Sen Jan'),
    words: ['st johns wort', 'st john s wort', 'saint johns wort', 'st john wort', 'hypericum', 'hierba de san juan', 'hiperico'],
    what: t('An herb used for low mood.', 'Una hierba que se usa para el ánimo bajo.', 'Yon plant yo itilize pou moral ki ba.'),
    addresses: [
      { what: t('Mild to moderate depression: mixed results in studies', 'Depresión leve a moderada: resultados mixtos en estudios', 'Depresyon ti kras oswa mwayen: rezilta melanje nan etid'), evidence: 'modest', source: 'nccih-sjw' },
    ],
    doesNot: [
      { what: t('It is not proven for serious depression, and it is not a safe swap for prescribed medicine.', 'No está probada para la depresión grave y no es un cambio seguro por un medicamento recetado.', 'Li pa pwouve pou depresyon grav, epi li pa yon ranplasman ki san danje pou medikaman doktè bay.'), source: 'nccih-sjw' },
    ],
    runsLow: [],
    tooMuch: t('It makes many medicines work less well, which can be dangerous.', 'Hace que muchos medicamentos funcionen peor, lo que puede ser peligroso.', 'Li fè anpil medikaman mache mwens byen, sa ki ka danjere.'),
    safety: [
      { when: 'blood-thinner', kind: 'interaction', level: 'high', why: t("St. John's wort can make blood thinners like warfarin work less well.", 'La hierba de San Juan puede hacer que los anticoagulantes como la warfarina funcionen peor.', 'Fèy Sen Jan ka fè medikaman pou fè san an klè tankou warfarin mache mwens byen.'), source: 'nccih-sjw' },
      { when: 'birth-control', kind: 'interaction', level: 'high', why: t("St. John's wort can make birth control pills work less well.", 'La hierba de San Juan puede hacer que las pastillas anticonceptivas funcionen peor.', 'Fèy Sen Jan ka fè grenn planin mache mwens byen.'), source: 'nccih-sjw' },
      { when: 'serotonergic', kind: 'interaction', level: 'high', why: t("With antidepressants, St. John's wort can cause a dangerous reaction (serotonin syndrome).", 'Con antidepresivos, la hierba de San Juan puede causar una reacción peligrosa (síndrome serotoninérgico).', 'Ak medikaman pou depresyon, fèy Sen Jan ka bay yon reyaksyon danjere (sendwòm serotonin).'), source: 'nccih-sjw' },
      { when: 'hiv-meds', kind: 'interaction', level: 'high', why: t("St. John's wort can make HIV medicines work less well.", 'La hierba de San Juan puede hacer que los medicamentos del VIH funcionen peor.', 'Fèy Sen Jan ka fè medikaman VIH mache mwens byen.'), source: 'nccih-sjw' },
      { when: 'transplant', kind: 'interaction', level: 'high', why: t("St. John's wort can lower transplant medicines like cyclosporine.", 'La hierba de San Juan puede bajar los medicamentos de trasplante como la ciclosporina.', 'Fèy Sen Jan ka bese medikaman transplantasyon tankou siklosporin.'), source: 'nccih-sjw' },
      { when: 'digoxin', kind: 'interaction', level: 'high', why: t("St. John's wort can lower digoxin, a heart medicine.", 'La hierba de San Juan puede bajar la digoxina, un medicamento del corazón.', 'Fèy Sen Jan ka bese digoksin, yon medikaman pou kè.'), source: 'nccih-sjw' },
      { when: 'pregnant', kind: 'caution', level: 'medium', why: t("St. John's wort is not known to be safe in pregnancy.", 'No se sabe si la hierba de San Juan es segura en el embarazo.', 'Nou pa konnen si fèy Sen Jan san danje pandan gwosès.'), source: 'nccih-sjw' },
    ],
    sources: ['nccih-sjw'],
  },
  {
    id: 'red-yeast-rice',
    name: t('Red yeast rice', 'Arroz de levadura roja', 'Diri leven wouj'),
    words: ['red yeast rice', 'red yeast', 'monascus', 'arroz de levadura roja'],
    what: t('Rice fermented with a yeast. Some products hold monacolin K, the same thing as the statin lovastatin.', 'Arroz fermentado con una levadura. Algunos productos tienen monacolina K, lo mismo que la estatina lovastatina.', 'Diri ki fèmante ak yon leven. Kèk pwodui gen monakolin K, menm bagay ak estatin lovastatin.'),
    addresses: [
      { what: t('Lowering LDL cholesterol, because it can act like a statin', 'Bajar el colesterol LDL, porque puede actuar como una estatina', 'Bese kolestewòl LDL, paske li ka aji tankou yon estatin'), evidence: 'good', source: 'nccih-ryr' },
    ],
    doesNot: [
      { what: t('Strength varies a lot from bottle to bottle, so you cannot know how much statin you get.', 'La potencia varía mucho de un frasco a otro, así que no sabe cuánta estatina recibe.', 'Fòs li chanje anpil de yon boutèy a yon lòt, kidonk ou pa ka konnen konbyen estatin ou jwenn.'), source: 'nccih-ryr' },
    ],
    runsLow: [],
    tooMuch: t('It can cause the same side effects as statins (muscle pain, liver problems). Some products have a kidney toxin (citrinin).', 'Puede causar los mismos efectos que las estatinas (dolor muscular, problemas del hígado). Algunos productos tienen una toxina para los riñones (citrinina).', 'Li ka bay menm efè segondè ak estatin (doulè misk, pwoblèm fwa). Kèk pwodui gen yon pwazon pou ren (sitrinin).'),
    safety: [
      { when: 'statin', kind: 'interaction', level: 'high', why: t('It is a statin too. Taking it with a statin doubles up and raises the chance of muscle and liver harm.', 'También es una estatina. Tomarlo con una estatina es doble dosis y aumenta el riesgo de daño a músculos e hígado.', 'Li se yon estatin tou. Pran l ak yon estatin se double dòz epi li ogmante risk pou misk ak fwa.'), source: 'nccih-ryr' },
      { when: 'liver', kind: 'caution', level: 'high', why: t('Like statins, it can strain the liver.', 'Como las estatinas, puede afectar el hígado.', 'Tankou estatin, li ka fatige fwa a.'), source: 'nccih-ryr' },
      { when: 'pregnant', kind: 'caution', level: 'high', why: t('Like statins, it should not be used during pregnancy.', 'Como las estatinas, no se debe usar durante el embarazo.', 'Tankou estatin, yo pa dwe itilize l pandan gwosès.'), source: 'nccih-ryr' },
    ],
    owner: { item: 'Red yeast rice', rating: 'Good', note: 'works because it contains a natural statin; strength varies by bottle', for: 'LDL cholesterol' },
    sources: ['nccih-ryr', 'owner-list'],
  },
  {
    id: 'berberine',
    name: t('Berberine', 'Berberina', 'Bèbèrin'),
    words: ['berberine', 'berberina'],
    what: t('A plant compound found in goldenseal and other herbs.', 'Un compuesto de plantas que hay en el sello de oro y otras hierbas.', 'Yon konpoze plant ki nan goldenseal ak lòt plant.'),
    addresses: [
      { what: t('Blood sugar: small trials show it lowers it', 'Azúcar en la sangre: estudios pequeños muestran que la baja', 'Sik nan san: ti etid montre li bese l'), evidence: 'good', source: 'medlineplus-berberine' },
      { what: t('LDL cholesterol: small trials show a modest drop', 'Colesterol LDL: estudios pequeños muestran una baja modesta', 'Kolestewòl LDL: ti etid montre yon ti bès'), evidence: 'modest', source: 'medlineplus-berberine' },
    ],
    doesNot: [
      { what: t('It is not a proven swap for diabetes medicine.', 'No es un reemplazo probado del medicamento para la diabetes.', 'Li pa yon ranplasman ki pwouve pou medikaman dyabèt.'), source: 'medlineplus-berberine' },
    ],
    runsLow: [],
    tooMuch: t('It often causes stomach upset, diarrhea or constipation. It changes how the liver handles many medicines.', 'A menudo causa malestar de estómago, diarrea o estreñimiento. Cambia cómo el hígado procesa muchos medicamentos.', 'Li souvan bay vant fè mal, dyare oswa konstipasyon. Li chanje jan fwa a trete anpil medikaman.'),
    safety: [
      { when: 'diabetes-meds', kind: 'interaction', level: 'high', why: t('Berberine adds to diabetes medicines and can push blood sugar too low.', 'La berberina se suma a los medicamentos para la diabetes y puede bajar demasiado el azúcar.', 'Bèbèrin ajoute sou medikaman dyabèt epi li ka fè sik la desann twòp.'), source: 'medlineplus-berberine' },
      { when: 'transplant', kind: 'interaction', level: 'high', why: t('Berberine can raise levels of cyclosporine and similar medicines.', 'La berberina puede subir los niveles de ciclosporina y medicamentos parecidos.', 'Bèbèrin ka fè nivo siklosporin ak medikaman ki sanble monte.'), source: 'nccih-goldenseal' },
      { when: 'pregnant', kind: 'caution', level: 'high', why: t('Berberine is likely unsafe in pregnancy and for newborns.', 'La berberina probablemente no es segura en el embarazo ni para recién nacidos.', 'Bèbèrin pwobableman pa san danje pandan gwosès ni pou tibebe ki fèk fèt.'), source: 'medlineplus-berberine' },
    ],
    owner: { item: 'Berberine', rating: 'Good', note: 'small trials; adds to glucose-lowering drugs', for: 'Blood sugar, LDL' },
    sources: ['medlineplus-berberine', 'nccih-goldenseal', 'owner-list'],
    review: true,
    reviewNote: 'No NIH ODS fact sheet for berberine; sources are MedlinePlus natural medicines and NCCIH goldenseal. Evidence grade "good" follows the owner list.',
  },
];

const BY_ID = new Map(SUPPLEMENT_FACTS.map((f) => [f.id, f]));
export const supplementFact = (id: string): SupplementFact | null => BY_ID.get(id) ?? null;
