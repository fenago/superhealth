/** First run (src/components/first-run.tsx). Source: docs/audits/2026-12-12/words.md ("Onboarding"). */
const en = {
  welcome: 'Help with doctors, medicines and lab tests. First, pick your language.',
  next: 'Next',
  privacy: 'Your info stays on your phone. No account needed, no tracking.',
  understand: 'I understand',
  notNow: 'Not now',
  skipForNow: 'Skip for now',
};

// NEEDS NATIVE REVIEW
const es: Partial<typeof en> = {
  welcome: 'Ayuda con médicos, medicinas y análisis. Primero, elija su idioma.',
  next: 'Siguiente',
  privacy: 'Su información se queda en su teléfono. No necesita cuenta. No le rastreamos.',
  understand: 'Entiendo',
  notNow: 'Ahora no',
  skipForNow: 'Saltar por ahora',
};

// NEEDS NATIVE REVIEW
const ht: Partial<typeof en> = {
  welcome: 'Èd pou doktè, medikaman ak tès laboratwa. Anvan, chwazi lang ou.',
  next: 'Swivan',
  privacy: 'Enfòmasyon w rete sou telefòn ou. Ou pa bezwen kont. Nou pa swiv ou.',
  understand: 'Mwen konprann',
  notNow: 'Pa kounye a',
  skipForNow: 'Sote pou kounye a',
};

export default { en, es, ht };
