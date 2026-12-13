/**
 * "Request my lab results": a short message the person sends their doctor's office (email, patient
 * portal) or reads on a call, asking for every past lab result including the full PDF reports.
 * Pure (scripts/care-selftest.ts). The message is in English so any US office can read it; the
 * screen explains that in the person's language. Nothing is ever sent by the app.
 */
export type RequestHow = 'email' | 'portal' | 'call';
export type RequestInput = { how: RequestHow; patientName?: string; birthDate?: string; doctorName?: string; since?: string };

export function labRequestSubject(): string {
  return 'Request for copies of my lab results';
}

export function draftLabRequest(i: RequestInput): string {
  const who = i.doctorName ? `Dr. ${i.doctorName.replace(/^(dr|dra|doctor)\.?\s+/i, '')}'s office` : 'the office';
  const since = i.since?.trim() ? ` since ${i.since.trim()}` : '';
  const id = [i.patientName?.trim() && `Name: ${i.patientName.trim()}`, i.birthDate?.trim() && `Date of birth: ${i.birthDate.trim()}`].filter(Boolean);
  if (i.how === 'call')
    return [
      `Hi, I'm a patient of ${who}. I'd like copies of all my lab results${since}.`,
      ...(id.length ? [id.join('. ') + '.'] : []),
      'Please send the full lab reports (the PDFs from the lab, with the reference ranges), not just a summary.',
      'Can you send them to my email or my patient portal? How long will it take?',
      'Thank you.',
    ].join('\n');
  return [
    'Hello,',
    '',
    `I'm a patient of ${who}. Please send me copies of all my lab results${since}: blood work, urine tests and any other tests.`,
    '',
    'Please include the full lab reports (the PDF from the lab with reference ranges and dates), not only a summary.',
    i.how === 'portal' ? 'You can attach them here in the portal.' : 'You can reply to this email with the files attached.',
    '',
    ...(id.length ? [...id, ''] : []),
    'Thank you,',
    i.patientName?.trim() || '',
  ]
    .join('\n')
    .trim();
}
