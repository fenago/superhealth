/**
 * The clinic that issued an exported record (graph-db-v3.md §11 B3): a VA Blue Button / My HealtheVet export
 * prints its facility in the header ("Facility: GULF PALMS VA CLINIC (548GP)"). Read once, so a lab result
 * from that export is "tested at" that clinic when it names no lab of its own.
 */
const FACILITY = /^\s*(?:facility|location|treating facility|va facility)\s*:\s*(.+?)\s*$/im;

/** The facility named in an export's text, in plain case without the station code; '' when none. */
export function facilityOf(text: string): string {
  const head = String(text ?? '').slice(0, 6000);
  if (!/\b(VA|veterans|my healthevet|blue button)\b/i.test(head)) return '';
  const m = head.match(FACILITY);
  if (!m) return '';
  return m[1]
    .replace(/\(\s*[0-9A-Z]{3,6}\s*\)\s*$/, '')
    .trim()
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\bVa\b/g, 'VA');
}
