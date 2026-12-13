/* eslint-disable @typescript-eslint/no-require-imports */
import { dbAvailable } from '@/lib/db';

/**
 * Delete saved health files (Paths.document/health/<name>) after their documents rows are gone:
 * purge, a family member's delete. Names only (never paths), so nothing outside that folder can go.
 * Never throws.
 */
export function deleteHealthFiles(names: string[]) {
  if (!dbAvailable || !names.length) return;
  try {
    const F = require('expo-file-system') as typeof import('expo-file-system');
    for (const n of names) {
      if (!n || n.includes('/') || n.includes('\\') || n.startsWith('.')) continue;
      try {
        const f = new F.File(F.Paths.document, 'health', n);
        if (f.exists) f.delete();
      } catch (e) {
        console.warn('delete file', e);
      }
    }
  } catch {}
}
