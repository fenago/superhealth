/** Doctor promise ("See a doctor"): hub, triage, where to go. Source: docs/audits/2026-12-12/words.md. */
const en = {
  name: 'See a doctor',
  subline: 'Where to go and about what it costs.',
  start: 'Find where to go',
  screenTitle: 'Where to go',
};

// NEEDS NATIVE REVIEW
const es: Partial<typeof en> = {
  name: 'Ver a un médico',
  subline: 'Adónde ir y cuánto cuesta, más o menos.',
  start: 'Ver adónde ir',
  screenTitle: 'Adónde ir',
};

// NEEDS NATIVE REVIEW
const ht: Partial<typeof en> = {
  name: 'Wè yon doktè',
  subline: 'Ki kote pou ale ak konbyen sa ap koute apeprè.',
  start: 'Jwenn ki kote pou ale',
  screenTitle: 'Ki kote pou ale',
};

export default { en, es, ht };
