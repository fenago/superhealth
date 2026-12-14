/**
 * Text handed from one screen to the next without putting it in the URL (a record can be long and
 * private, so it never goes into a route parameter). The receiving screen takes it once.
 */
let pending: { text: string; name: string } | null = null;
export function handOffText(text: string, name: string) {
  pending = { text, name };
}
export function takeHandedText(): { text: string; name: string } | null {
  const p = pending;
  pending = null;
  return p;
}
