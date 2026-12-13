/** Profile, "About you", memory and More. Source: docs/audits/2026-12-12/words.md. */
const en = {
  languageNote: 'Español and Kreyòl are new. Many screens are still in English. We’re adding more each update.',
  whichLanguage: 'What language do you want to read in?',
};

// NEEDS NATIVE REVIEW
const es: Partial<typeof en> = {
  languageNote: 'El español es nuevo. Muchas pantallas siguen en inglés. Agregamos más en cada actualización.',
  whichLanguage: '¿En qué idioma quiere leer?',
};

// NEEDS NATIVE REVIEW
const ht: Partial<typeof en> = {
  languageNote: 'Kreyòl la nouvo. Anpil paj toujou an angle. N ap ajoute plis chak mizajou.',
  whichLanguage: 'Nan ki lang ou vle li?',
};

export default { en, es, ht };
