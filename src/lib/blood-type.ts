
/**
 * Blood type, one profile field per person. Key: `blood_type` (people.blood_type on phones, added by
 * schema.ts ensureCareTeamColumns; a kv entry on the web preview). Values: one of BLOOD_TYPES, or
 * 'unknown' when the person said "I don't know".
 *
 * parseBloodType is pure ("I'm O positive", "tipo de sangre A+", "ABO: B Rh: Negative" → "B-").
 * Lab reports and chats propose it through the "I noticed" inbox (noticed.ts proposeBloodType);
 * nothing is saved without the person's yes.
 */
export const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export type BloodType = (typeof BLOOD_TYPES)[number];
export type BloodAnswer = BloodType | 'unknown';

const POS = '(?:\\+|pos(?:itive|itivo|itif)?|plus)';
const NEG = '(?:-|−|–|neg(?:ative|ativo|atif)?|minus)';
const GROUP = '(AB|A|B|O|0)';

/** Read a blood type out of text. Returns null when there isn't a clear one. */
export function parseBloodType(text: string): BloodType | null {
  const s = String(text ?? '');
  // "ABO Group: B   Rh Type: Negative" (how lab reports print it)
  const abo = /\bABO(?:\s*(?:group|grouping|type))?\s*[:=]?\s*(AB|A|B|O)\b[\s\S]{0,40}?\bRh(?:\s*(?:\(D\)|type|factor))?\s*[:=]?\s*(pos(?:itive)?|neg(?:ative)?|\+|-)/i.exec(s);
  if (abo) return norm(abo[1], abo[2]);
  // "blood type O+", "type A negative", "I'm O positive", "tipo de sangre B+", "san mwen O+"
  const said = new RegExp(
    `(?:blood\\s*(?:type|group)|type|tipo(?:\\s+de\\s+sangre)?|grupo\\s+sangu[ií]neo|sangre|gwoup\\s+san|san\\s+mwen|i'?m|i\\s+am|soy|mwen\\s+se)\\s*(?:is|es|se|:)?\\s*${GROUP}\\s*(${POS}|${NEG})(?![a-z])`,
    'i',
  ).exec(s);
  // "I'm a positive person" / "be positive" are not blood types: a lone lowercase a or b doesn't count.
  if (said && !/^[ab]$/.test(said[1])) return norm(said[1], said[2]);
  // A bare "O+" / "AB-" token, only when the text is about blood ("an A+ on my test" is not)
  if (!/\b(blood|sangre|sangu[ií]neo|san)\b/i.test(s)) return null;
  const bare = /(?:^|[\s(,;:])(AB|A|B|O)\s*([+-])(?=$|[\s),.;])/.exec(s);
  if (bare) return norm(bare[1], bare[2]);
  return null;
}

function norm(group: string, rh: string): BloodType | null {
  const g = group.toUpperCase().replace('0', 'O');
  const plus = /^(\+|pos|plus)/i.test(rh.trim());
  const t = `${g}${plus ? '+' : '-'}` as BloodType;
  return (BLOOD_TYPES as readonly string[]).includes(t) ? t : null;
}

const webKey = (pid: string) => `hsl-blood-type-${pid}`;

// Storage is loaded lazily so parseBloodType stays pure (scripts/care-selftest.ts runs it with bun).
const store = async () => (await import('@/lib/store')).default;
const hasDB = async () => (await import('@/lib/db')).dbAvailable;

export async function getBloodType(personId: string): Promise<BloodAnswer | null> {
  try {
    if (await hasDB()) {
      const { db } = await import('@/lib/repo/base');
      const r = await db().getFirstAsync<{ blood_type: string | null }>('SELECT blood_type FROM people WHERE id = ?', personId);
      return clean(r?.blood_type);
    }
    return clean(await (await store()).getItem(webKey(personId)));
  } catch {
    return null;
  }
}

export async function setBloodType(personId: string, v: BloodAnswer | null) {
  const value = v ? clean(v) : null;
  if (await hasDB()) {
    const { db, write } = await import('@/lib/repo/base');
    await write(() => db().runAsync('UPDATE people SET blood_type = ?, updated_at = ? WHERE id = ?', value, Date.now(), personId));
  } else if (value) await (await store()).setItem(webKey(personId), value);
  else await (await store()).removeItem(webKey(personId));
  const { refreshYou } = await import('@/lib/you');
  refreshYou();
}

const clean = (v: unknown): BloodAnswer | null => {
  const s = String(v ?? '').trim();
  if (s === 'unknown') return 'unknown';
  return (BLOOD_TYPES as readonly string[]).includes(s) ? (s as BloodType) : null;
};
