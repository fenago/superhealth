/**
 * Templated visit notes (gnn-build-50.md §2e "Reasons in notes only"): when noise blanks a medicine's reason, half
 * the time the reason is written into a short visit note instead, as a phone would hold it (a photo of the
 * after-visit summary). The note names the medicine and the reason, so the passage can be the proof.
 * Templates only; no free text from a model.
 */
const short = (med: string) =>
  med
    .replace(/^\d+\s*HR\s+/i, '')
    .replace(/\s+(Oral|Topical|Inhal|Nasal|Injectable|Transdermal|Prefilled|Auto-Injector|Extended|Delayed|Chewable|Disintegrating)\b.*$/i, '')
    .trim();

export function noteFor(x: { date: string; doctor: string; medicine: string; reason: string }, r: () => number): string {
  const med = short(x.medicine);
  const reason = x.reason.toLowerCase();
  const who = x.doctor ? `${x.doctor}\n` : '';
  const T = [
    `Visit date: ${x.date}\n${who}Assessment: ${reason}.\nPlan: start ${med} for ${reason}.`,
    `After Visit Summary  ${x.date}\n${who}What we talked about: ${reason}\nNew medicine: ${med}. Take as directed. This is for your ${reason}.`,
    `Progress note ${x.date}\n${who}Patient seen for ${reason}. Started ${med}. Follow up in 3 months.`,
  ];
  return T[Math.floor(r() * T.length)];
}
