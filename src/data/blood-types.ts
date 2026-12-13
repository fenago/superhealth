/**
 * Blood types explained in plain words: what the letter and the +/− mean, red-cell compatibility,
 * how common each type is (US), why it matters (transfusion, Rh in pregnancy) and donation.
 * Pure data + helpers (no React Native), en/es/ht.
 *
 * NEEDS CLINICIAN REVIEW: compatibility follows the standard ABO/Rh red-cell rules; frequencies are
 * approximate US figures (American Red Cross). Nothing here on "blood type diets" or personality:
 * they aren't supported by evidence.
 */
export type BloodT = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';
export type Lang = 'en' | 'es' | 'ht';

export const ALL_TYPES: BloodT[] = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];

/** About how many people in the US have each type, in percent. */
export const US_PERCENT: Record<BloodT, number> = { 'O+': 37, 'O-': 7, 'A+': 36, 'A-': 6, 'B+': 9, 'B-': 2, 'AB+': 3, 'AB-': 1 };

const abo = (t: BloodT) => t.slice(0, -1) as 'A' | 'B' | 'AB' | 'O';
const rhPos = (t: BloodT) => t.endsWith('+');

/** Red cells: can a person with `recipient` get red cells from `donor`? */
export function redCellsOk(donor: BloodT, recipient: BloodT): boolean {
  if (rhPos(donor) && !rhPos(recipient)) return false;
  const d = abo(donor);
  const r = abo(recipient);
  return d === 'O' || d === r || r === 'AB';
}
export const receivesFrom = (t: BloodT) => ALL_TYPES.filter((d) => redCellsOk(d, t));
export const donatesTo = (t: BloodT) => ALL_TYPES.filter((r) => redCellsOk(t, r));

export const BLOOD_DRIVE_URL = 'https://www.redcrossblood.org/give.html/find-drive';

type Words = {
  title: string;
  letter: Record<'A' | 'B' | 'AB' | 'O', string>;
  rh: { pos: string; neg: string };
  common: string; // {pct}
  receive: string;
  give: string;
  why: string;
  pregnancyNeg: string;
  donate: string;
  donateYou: Record<'oneg' | 'abpos' | 'other', string>;
  findDrive: string;
  unknownTip: string;
  pairRh: string; // {a} {b}
  pairNone: string;
};

const W: Record<Lang, Words> = {
  en: {
    title: 'Your blood type',
    letter: {
      A: 'The letter A means your red blood cells carry the A marker.',
      B: 'The letter B means your red blood cells carry the B marker.',
      AB: 'AB means your red blood cells carry both the A and B markers.',
      O: 'O means your red blood cells carry neither the A nor the B marker.',
    },
    rh: { pos: 'Positive (+) means you have the Rh marker. Most people do.', neg: 'Negative (−) means you don’t have the Rh marker. About 1 in 7 people don’t.' },
    common: 'About {pct} in 100 people in the US have this type.',
    receive: 'You can get red cells from',
    give: 'Your red cells can go to',
    why: 'Why it matters: if you ever need blood, the hospital tests and matches it for you. Knowing your type helps with donating and with pregnancy.',
    pregnancyNeg: 'If you’re Rh-negative and pregnant, you may need a simple shot (Rh immune globulin) to protect the baby. You may also need it after any bleeding, a miscarriage, an abortion or an injury to the belly. Ask your doctor or midwife.',
    donate: 'Donating: O− red cells can go to anyone. AB+ people can get red cells from anyone. For plasma it’s the reverse: AB plasma can go to anyone.',
    donateYou: {
      oneg: 'Your O− blood is often needed in emergencies.',
      abpos: 'Your AB plasma can help anyone.',
      other: 'Every type is needed. One donation can help several people.',
    },
    findDrive: 'Find a blood drive',
    unknownTip: 'Next time you get blood work, ask your doctor to add a blood type test (ABO and Rh).',
    pairRh: '{a} is Rh-negative and {b} is Rh-positive. In a pregnancy, the doctor checks this and may give the Rh shot. It’s routine and safe.',
    pairNone: 'Your doctor still checks Rh early in every pregnancy.',
  },
  es: {
    title: 'Su tipo de sangre',
    letter: {
      A: 'La letra A significa que sus glóbulos rojos tienen el marcador A.',
      B: 'La letra B significa que sus glóbulos rojos tienen el marcador B.',
      AB: 'AB significa que sus glóbulos rojos tienen los marcadores A y B.',
      O: 'O significa que sus glóbulos rojos no tienen ni el marcador A ni el B.',
    },
    rh: { pos: 'Positivo (+) significa que tiene el marcador Rh. La mayoría lo tiene.', neg: 'Negativo (−) significa que no tiene el marcador Rh. Cerca de 1 de cada 7 personas no lo tiene.' },
    common: 'Cerca de {pct} de cada 100 personas en EE. UU. tienen este tipo.',
    receive: 'Puede recibir glóbulos rojos de',
    give: 'Sus glóbulos rojos pueden ir a',
    why: 'Por qué importa: si alguna vez necesita sangre, el hospital la analiza y la compara por usted. Saber su tipo ayuda para donar y en el embarazo.',
    pregnancyNeg: 'Si es Rh negativo y está embarazada, puede necesitar una inyección sencilla (inmunoglobulina Rh) para proteger al bebé. También puede necesitarla después de cualquier sangrado, un aborto espontáneo, un aborto o un golpe en la barriga. Pregunte a su médico o partera.',
    donate: 'Donar: los glóbulos rojos O− sirven para cualquiera. Las personas AB+ pueden recibir glóbulos rojos de cualquiera. Para el plasma es al revés: el plasma AB sirve para cualquiera.',
    donateYou: {
      oneg: 'Su sangre O− se necesita mucho en emergencias.',
      abpos: 'Su plasma AB puede ayudar a cualquiera.',
      other: 'Se necesitan todos los tipos. Una donación puede ayudar a varias personas.',
    },
    findDrive: 'Buscar dónde donar sangre',
    unknownTip: 'La próxima vez que le hagan análisis de sangre, pida a su médico que agregue la prueba de tipo de sangre (ABO y Rh).',
    pairRh: '{a} es Rh negativo y {b} es Rh positivo. En un embarazo, el médico revisa esto y puede dar la inyección Rh. Es algo de rutina y seguro.',
    pairNone: 'Su médico igual revisa el Rh al principio de cada embarazo.',
  },
  ht: {
    title: 'Gwoup san ou',
    letter: {
      A: 'Lèt A a vle di globil wouj ou yo gen mak A.',
      B: 'Lèt B a vle di globil wouj ou yo gen mak B.',
      AB: 'AB vle di globil wouj ou yo gen tou de mak A ak B.',
      O: 'O vle di globil wouj ou yo pa gen ni mak A ni mak B.',
    },
    rh: { pos: 'Pozitif (+) vle di ou gen mak Rh la. Pifò moun genyen l.', neg: 'Negatif (−) vle di ou pa gen mak Rh la. Anviwon 1 moun sou 7 pa genyen l.' },
    common: 'Anviwon {pct} moun sou 100 Ozetazini gen gwoup sa a.',
    receive: 'Ou ka resevwa globil wouj nan men',
    give: 'Globil wouj ou yo ka ale bay',
    why: 'Poukisa sa enpòtan: si ou janm bezwen san, lopital la teste l epi chèche youn ki mache pou ou. Konnen gwoup ou ede pou bay san ak pou gwosès.',
    pregnancyNeg: 'Si ou Rh negatif epi ou ansent, ou ka bezwen yon piki senp (imunoglobilin Rh) pou pwoteje tibebe a. Ou ka bezwen l tou apre nenpòt senyen, yon foskouch, yon avòtman oswa yon blesi nan vant. Mande doktè w oswa fanmsaj ou.',
    donate: 'Bay san: globil wouj O− ka ale bay nenpòt moun. Moun AB+ ka resevwa globil wouj nan men nenpòt moun. Pou plasma se lekontrè: plasma AB ka ale bay nenpòt moun.',
    donateYou: {
      oneg: 'Yo bezwen san O− ou anpil nan ijans.',
      abpos: 'Plasma AB ou ka ede nenpòt moun.',
      other: 'Yo bezwen tout gwoup. Yon sèl don ka ede plizyè moun.',
    },
    findDrive: 'Jwenn kote pou bay san',
    unknownTip: 'Pwochen fwa yo fè tès san pou ou, mande doktè w ajoute tès gwoup san (ABO ak Rh).',
    pairRh: '{a} se Rh negatif epi {b} se Rh pozitif. Nan yon gwosès, doktè a tcheke sa epi li ka bay piki Rh la. Se bagay nòmal ki an sekirite.',
    pairNone: 'Doktè w toujou tcheke Rh la byen bonè nan chak gwosès.',
  },
};

export const bloodWords = (lang: string): Words => W[(lang as Lang) in W ? (lang as Lang) : 'en'];

/** The plain-words explanation for one type. */
export function explainBlood(t: BloodT, lang: string) {
  const w = bloodWords(lang);
  return {
    letter: w.letter[abo(t)],
    rh: rhPos(t) ? w.rh.pos : w.rh.neg,
    common: w.common.replace('{pct}', String(US_PERCENT[t])),
    receivesFrom: receivesFrom(t),
    donatesTo: donatesTo(t),
    why: w.why,
    pregnancy: rhPos(t) ? null : w.pregnancyNeg,
    donate: w.donate,
    donateYou: t === 'O-' ? w.donateYou.oneg : abo(t) === 'AB' ? w.donateYou.abpos : w.donateYou.other,
  };
}

/** Two family members: a calm Rh note when one is negative and the other positive (pregnancy). */
export function pairNote(a: { name: string; type: BloodT; sex?: string }, b: { name: string; type: BloodT; sex?: string }, lang: string): string | null {
  const w = bloodWords(lang);
  if (rhPos(a.type) === rhPos(b.type)) return null;
  const [neg, pos] = rhPos(a.type) ? [b, a] : [a, b];
  // Only a concern when the Rh-negative person could be the pregnant one (sex not saved counts as could be).
  if (neg.sex === 'M') return null;
  return w.pairRh.replace('{a}', neg.name).replace('{b}', pos.name);
}

/** One line for the AI profile: "Blood type: A+ (Rh-positive)". */
export function bloodProfileLine(t: BloodT | 'unknown' | null): string | null {
  if (!t) return null;
  if (t === 'unknown') return 'Blood type: not known (suggest an ABO and Rh test with their next blood work).';
  return `Blood type: ${t} (Rh-${rhPos(t) ? 'positive' : 'negative'}; can receive red cells from ${receivesFrom(t).join(', ')}).`;
}
