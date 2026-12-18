/**
 * Old answers that newer records replace. "No regular doctor" (from the first questions) stops being
 * true the day a doctor is added, so once one is on the map it is left out of what the AI reads.
 */
export const NO_DOCTOR_RE = /\bno (regular |primary )?doctor\b|\b(don['’]?t|do not) have a (regular |primary |family )?doctor\b|only use urgent care|sin m[eé]dico (regular|de cabecera)|pa gen dokt[eè]/i;
/** True for an old "no doctor" answer, when the person now has a doctor. */
export const staleNoDoctor = (text: string, hasDoctor: boolean) => hasDoctor && NO_DOCTOR_RE.test(text);
