import { visitsByRules } from '@/lib/extract';
import AsyncStorage from '@/lib/store';
import { newVisitDay, savedVisitDays } from '@/lib/visit-days';
import { loadYou, saveVisit } from '@/lib/you';

/**
 * Once per person: pasted notes saved before visits were read from them ("Date of Service: 11/20/2026")
 * become visits, so My Care stops saying "No doctor visit saved". Only the exact rules (extract.ts
 * visitsByRules), no AI; only pasted, shared or visit-note documents; never a visit on a day that
 * already has one. The flag is a setting (done or not), not health data: the visits are records.
 */
const flag = (personId: string) => `hsl-visit-backfill-v1-${personId}`;
const running = new Set<string>();

export async function backfillPastedVisits(personId: string): Promise<number> {
  if (running.has(personId)) return 0;
  running.add(personId);
  try {
    if (await AsyncStorage.getItem(flag(personId)).catch(() => null)) return 0;
    const d = await loadYou(personId);
    let n = 0;
    const days = savedVisitDays(d.visits);
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    for (const doc of d.documents) {
      const v = doc.values;
      const pasted = v.origin === 'paste' || v.origin === 'share_sheet' || ['pasted_text', 'visit_notes', 'email'].includes(v.subkind ?? '');
      const text = v.extracted_text ?? '';
      if (!pasted || text.length < 20) continue;
      for (const f of visitsByRules(text)) {
        const day = newVisitDay(f.date, days, today);
        if (!day) continue;
        await saveVisit(personId, { summary: f.name, visitedOn: day, doctor: f.detail, found: [], medChanges: [], tests: [], raw: '', docId: doc.id });
        n++;
      }
    }
    await AsyncStorage.setItem(flag(personId), '1');
    return n;
  } catch (e) {
    console.warn('visit backfill', e);
    return 0;
  } finally {
    running.delete(personId);
  }
}
