import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import {
  IMPORT_LIMITS,
  isActive,
  parseResult,
  resumeImports,
  scannedMinutes,
  scanSecondsFor,
  ScanPace,
  sizeWords,
  useImports,
  type ImportJob,
  type ImportSnapshot,
} from '@/lib/import';

type T = ReturnType<typeof useT>;

/** How fast this phone really reads scanned pages, per file, so the minutes left follow the real speed. */
const pace = new ScanPace();

/** One file's state in plain words: what is happening now, any warning, and the next step for a failure. */
export function jobWords(j: ImportJob, snap: ImportSnapshot, t: T): { line: string; warn?: string; next?: string; pct: number | null } {
  const live = snap.live?.jobId === j.id ? snap.live : null;
  const res = parseResult(j);
  const pct = (a: number, b: number) => (b > 0 ? Math.max(0, Math.min(100, Math.round((a / b) * 100))) : null);
  switch (j.status) {
    case 'queued':
      return { line: t('imports.waiting'), pct: null };
    case 'reading': {
      if (snap.paused && live) return { line: t('imports.waitAsk'), pct: pct(j.pages_done, j.pages_total) };
      if (!j.pages_total) return { line: t('imports.opening'), pct: null };
      if (j.kind === 'photo') return { line: t('imports.photoReading'), pct: null };
      const key = j.kind === 'pdf' ? 'imports.page' : 'imports.piece';
      return { line: t(key, { page: Math.max(1, j.pages_done), total: j.pages_total }), pct: pct(j.pages_done, j.pages_total) };
    }
    case 'reading_pages': {
      const total = j.scanned_pages || 1;
      pace.note(j.id, j.scanned_done, Date.now());
      const min = scannedMinutes(Math.max(0, j.scanned_pages - j.scanned_done), pace.seconds(j.id, scanSecondsFor(Platform.OS)));
      const warn = j.scanned_pages > IMPORT_LIMITS.scannedWarnOver ? t('imports.slowWarn', { n: j.scanned_pages, min, count: min }) : undefined;
      if (snap.paused && live) return { line: t('imports.waitAsk'), warn, pct: pct(j.scanned_done, total) };
      return { line: t('imports.scanPage', { page: Math.min(total, j.scanned_done + 1), total }), warn, pct: pct(j.scanned_done, total) };
    }
    case 'saving':
      // One document per file: a long one shows how far saving is, never "part 2 of 3".
      return live && live.phase === 'save' && live.total > 1 ? { line: t('imports.saving'), pct: pct(live.page, live.total) } : { line: t('imports.saving'), pct: null };
    case 'done': {
      const extra = res.ocrCapped ? t('imports.ocrCapped', { n: res.ocrCapped, limit: IMPORT_LIMITS.scannedPagesPerFile }) : res.noOcrPages ? t('imports.noOcrPages', { n: res.noOcrPages }) : undefined;
      if (res.added != null) return { line: res.added ? t('imports.doneFhir', { n: res.added }) : t('imports.doneFhirNone'), pct: null };
      if (j.kind === 'photo') return { line: res.photoNoOcr ? t('imports.photoNoOcr') : t('imports.donePhoto'), pct: null };
      if (res.sameText) return { line: t('imports.doneSame'), pct: null };
      if (res.lab) return { line: t('imports.doneLab'), warn: extra, pct: null };
      if ((res.docIds?.length ?? 0) > 1) return { line: t('imports.doneParts', { n: res.docIds!.length }), warn: extra, pct: null };
      return { line: t('imports.done'), warn: extra, pct: null };
    }
    case 'duplicate':
      return { line: t('imports.duplicate'), pct: null };
    case 'stopped':
      return { line: t('imports.stopped'), pct: null };
    case 'failed': {
      const e = j.error ?? 'unreadable';
      const vars =
        e === 'too_big'
          ? { size: sizeWords(j.bytes), limit: sizeWords(Number(j.error_detail) || 0) }
          : e === 'too_many_pages'
            ? { n: Number(j.error_detail) || j.pages_total, limit: IMPORT_LIMITS.textPdfPages }
            : undefined;
      return { line: t(`imports.err_${e}` as never, vars as never), next: t(`imports.next_${e}` as never), pct: null };
    }
  }
}

/** A plain progress bar that VoiceOver reads as a percentage. */
export function ImportBar({ pct, label, onScene }: { pct: number; label: string; onScene?: boolean }) {
  const c = useTheme();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      style={{ height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: onScene ? 'rgba(255,255,255,0.22)' : c.backgroundSelected }}>
      <View style={{ width: `${pct}%`, height: 8, borderRadius: 4, backgroundColor: onScene ? '#FFFFFF' : c.accent }} />
    </View>
  );
}

/** A button on one file's card, with a label that names the file (several cards each have a Stop). */
export function FileAction({ title, a11y, onPress, strong, danger, testID }: { title: string; a11y: string; onPress: () => void; strong?: boolean; danger?: boolean; testID?: string }) {
  const c = useTheme();
  const bg = danger ? c.danger : strong ? c.accent : c.backgroundSelected;
  const fg = danger || strong ? '#FFFFFF' : c.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 48, minWidth: 48, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center', borderRadius: Radius.control, backgroundColor: bg, opacity: pressed ? 0.8 : 1 })}>
      <Text style={{ color: fg, fontSize: 17, fontWeight: '700' }}>{title}</Text>
    </Pressable>
  );
}

/** Counts for a snapshot: files finished (done, skipped, stopped, failed) of all on the list. */
export const importCounts = (s: ImportSnapshot) => ({ done: s.finished, total: s.total, active: s.jobs.some((j) => isActive(j.status)) });

/** What happened to each file: saved, stopped, already added (skipped), could not be added. */
export const importTally = (jobs: ImportJob[]) => ({
  saved: jobs.filter((j) => j.status === 'done').length,
  stopped: jobs.filter((j) => j.status === 'stopped').length,
  already: jobs.filter((j) => j.status === 'duplicate').length,
  failed: jobs.filter((j) => j.status === 'failed').length,
  total: jobs.length,
});

/** "5 of 7 saved, 1 stopped, 1 already added": only saved files count as saved. */
export function tallyWords(jobs: ImportJob[], t: T): string {
  const n = importTally(jobs);
  return [
    t('imports.tallySaved', { saved: n.saved, total: n.total }),
    n.stopped ? t('imports.tallyStopped', { n: n.stopped }) : '',
    n.already ? t('imports.tallyAlready', { n: n.already }) : '',
    n.failed ? t('imports.tallyFailed', { n: n.failed }) : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * The small line on Home while files are being added (and once after, until the list is cleared).
 * It also picks the queue up again after the app was closed. Counts only, never file names (a name
 * can be private).
 */
export function ImportingLine() {
  const t = useT();
  const snap = useImports();
  const counts = snap ? importCounts(snap) : null;
  useEffect(() => {
    void resumeImports();
  }, []);
  if (!snap || !counts || !snap.total) return null;
  const { done, total, active } = counts;
  // Once files were added while the app is open, the line stays (saying "done") until the list is cleared.
  if (!active && !snap.failed && !snap.ranThisSession) return null;
  // Only saved files count as saved ("5 of 7 saved, 1 stopped, 1 already added"), never "7 of 7 done".
  const tally = tallyWords(snap.jobs, t);
  const label = active ? t('imports.homeAdding', { tally }) : t('imports.homeAdded', { tally });
  return (
    <PressableScale testID="home-importing" accessibilityRole="button" accessibilityLabel={label} accessibilityHint={t('imports.homeHint')} haptic="selection" onPress={() => router.push('/imports' as never)} style={{ alignSelf: 'stretch' }}>
      <Frost radius={16} style={{ gap: 8, paddingVertical: 10, paddingHorizontal: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon sf={active ? 'arrow.down.doc' : 'checkmark.circle'} size={18} color={OnScene.text} />
          <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600', flex: 1, ...sceneShadow }}>{label}</Text>
          <Icon sf="chevron.right" size={14} color={OnScene.soft} />
        </View>
        {active ? <ImportBar onScene pct={total ? Math.round((done / total) * 100) : 0} label={label} /> : null}
      </Frost>
    </PressableScale>
  );
}
