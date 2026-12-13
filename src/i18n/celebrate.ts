/**
 * Words for wins: the relief glow banner and money milestones (src/components/celebrate.tsx).
 * One voice: a calm friend. No party words, no emoji. Never used on triage beyond a calm line.
 */
const en = {
  warm1: 'That’s one less thing to worry about.',
  warm2: 'You took a good step for your health.',
  warm3: 'Nice work. We saved this for you.',
  saved: '{amount} saved',
  milestone: 'You’ve saved {amount} this year.',
};

const es: Partial<typeof en> = {
  warm1: 'Es una preocupación menos.',
  warm2: 'Dio un buen paso por su salud.',
  warm3: 'Muy bien. Lo guardamos para usted.',
  saved: '{amount} ahorrados',
  milestone: 'Este año ha ahorrado {amount}.',
};

const ht: Partial<typeof en> = {
  warm1: 'Se yon bagay mwens pou w enkyete.',
  warm2: 'Ou fè yon bon pa pou sante w.',
  warm3: 'Bon travay. Nou sere sa pou ou.',
  saved: '{amount} ekonomize',
  milestone: 'Ou ekonomize {amount} ane sa a.',
};

export default { en, es, ht };
