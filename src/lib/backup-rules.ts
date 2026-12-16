/**
 * The rules of a backup file, kept pure for the self-test (scripts/backup-selftest.ts). The work is in backup.ts.
 */
/** Bumped when the file's own layout changes. A newer number than this app knows is refused, never half-read. */
export const BACKUP_FORMAT = 1;
export const MIN_PASSWORD = 10;
export const BACKUP_EXT = 'shbackup';
/** Folders under Paths.document whose files belong to the person's record. */
export const BACKUP_DIRS = ['health', 'journal'] as const;

/**
 * Settings that belong to one phone, not to the person: notification ids, downloaded AI files, links to this phone's
 * health app, cloud consents (their keys never leave the Keychain). After a restore this phone keeps its own.
 * SQL GLOB patterns over kv keys.
 */
export const THIS_PHONE_KEYS = [
  'hsl-visit-prep-notifs', 'hsl-nudge-notif', 'weekly:notif', 'hsl-refill-reminders', 'hsl-lab-fast-id', 'hsl-pharmacy-watch',
  'hsl-health-connected', 'hsl-ai-ready*', 'hsl-ai-engine', 'hsl-ai-device-model', 'graph-embed-ready', 'graph-embed-fallback',
  'hsl-cloud-consent*', 'hsl-sensitive-to-cloud-v1', 'hsl-mt-google-ok', 'hsl-cal-choice', 'hsl-lock', 'hsl-fall-on', 'enc-imported-at',
  'hsl-last-backup', 'hsl-restored-at',
];

export type PasswordProblem = 'short' | 'simple' | 'mismatch';
/** What is wrong with a new password, or null. Only the password protects the file, so short or repeated ones are refused. */
export function passwordProblem(pw: string, again: string): PasswordProblem | null {
  if ([...pw].length < MIN_PASSWORD) return 'short';
  if (new Set([...pw.toLowerCase()]).size < 5 || /^(0?1234567890?|password|superhealth)/i.test(pw.replace(/\s/g, ''))) return 'simple';
  return pw === again ? null : 'mismatch';
}

export const backupName = (day: string) => `Super Health backup ${day}.${BACKUP_EXT}`;

/** A file name from inside a backup that is safe to write: no folders, no "..", no hidden files. */
export const safeName = (n: string) => /^[^/\\\0]{1,200}$/.test(n) && !n.startsWith('.');

/** "4.2 MB". */
export const sizeText = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);
