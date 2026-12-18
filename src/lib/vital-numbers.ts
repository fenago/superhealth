/** "120/80" → [120, 80]; "70.5 kg" → [70.5, null]. */
export function vitalNumbers(text: unknown): [number | null, number | null] {
  const m = /(-?\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+(?:[.,]\d+)?))?/.exec(String(text ?? ''));
  if (!m) return [null, null];
  const n = (x?: string) => (x ? parseFloat(x.replace(',', '.')) : null);
  return [n(m[1]), n(m[2])];
}

let lastCheck = { key: '', at: 0, seen: 0 };
/** One time for all the readings one check saves in a row (top lung numbers, cuff pulse), so the graph keeps them together. */
export function checkTime(key: string, now: number): number {
  const same = lastCheck.key === key && now - lastCheck.seen >= 0 && now - lastCheck.seen < 2000;
  lastCheck = { key, at: same ? lastCheck.at : now, seen: now };
  return lastCheck.at;
}
