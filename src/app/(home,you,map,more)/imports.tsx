import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { FileAction, ImportBar, importCounts, jobWords, tallyWords } from '@/components/import-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { pickToQueue } from '@/lib/add-record';
import { press } from '@/lib/haptics';
import {
  clearFinishedImports,
  IMPORT_LIMITS,
  importFileUri,
  isActive,
  parseResult,
  retryImport,
  stopAllImports,
  stopImport,
  useImports,
  type ImportJob,
} from '@/lib/import';
import { openDocument } from '@/lib/open-document';
import { usePeople } from '@/lib/people';

/**
 * Adding files: every file picked at once, its state in plain words, progress, Stop, and for a file
 * that could not be added the real reason and what to do next. Shared by all tabs (/imports).
 */
export default function ImportsScreen() {
  const c = useTheme();
  const t = useT();
  const snap = useImports();
  const { active } = usePeople();
  const [msg, setMsg] = useState('');
  const [picking, setPicking] = useState(false);

  const jobs = (snap?.jobs ?? []).filter((j) => j.person_id === active);
  const mine = snap ? { ...snap, jobs, total: jobs.length, finished: jobs.filter((j) => !isActive(j.status)).length, failed: jobs.filter((j) => j.status === 'failed').length } : null;
  const counts = mine ? importCounts(mine) : null;

  const addMore = async () => {
    press();
    setMsg('');
    setPicking(true);
    try {
      const r = await pickToQueue(active);
      // Every picked file already on the list: say so, never "Adding 0 files".
      if (r?.kind === 'queued')
        setMsg(
          r.over
            ? t('imports.over', { n: r.added + r.duplicates + r.failed + r.over, limit: IMPORT_LIMITS.filesPerBatch })
            : !r.added && r.duplicates
              ? t('imports.alreadyAdded', { n: r.duplicates, count: r.duplicates })
              : t('imports.started', { n: r.added, count: r.added }),
        );
    } catch {
      setMsg(t('imports.err_unreadable'));
    } finally {
      setPicking(false);
    }
  };

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: counts?.total && !counts.active ? t('imports.titleDone') : t('imports.title') }} />
      <Card testID="imports-summary">
        <View style={{ gap: 8 }}>
          {counts && counts.total ? (
            <>
              <Text accessibilityLiveRegion="polite" style={[Type.title3, { color: c.text }]}>
                {counts.active ? t('imports.summary', { done: counts.done, total: counts.total }) : t('imports.allDone', { total: counts.total })}
              </Text>
              {counts.active ? <ImportBar pct={Math.round((counts.done / counts.total) * 100)} label={t('imports.summary', { done: counts.done, total: counts.total })} /> : null}
              <Text testID="imports-tally" style={[Type.callout, { color: c.text }]}>{tallyWords(jobs, t)}</Text>
              {mine?.failed ? <Text style={[Type.callout, { color: c.danger }]}>{t('imports.failedCount', { n: mine.failed })}</Text> : null}
              <Text style={[Type.callout, { color: c.text }]}>{t('imports.savedWhere')}</Text>
            </>
          ) : snap ? (
            <Text style={[Type.title3, { color: c.text }]}>{t('imports.empty')}</Text>
          ) : (
            <ActivityIndicator color={c.accent} />
          )}
          <Muted>{t('imports.privacy')}</Muted>
        </View>
      </Card>

      <View style={{ gap: 10 }}>
        {counts?.active ? (
          <Button testID="imports-stop-all" variant="danger" title={t('imports.stopAll')} onPress={() => void stopAllImports(active)} />
        ) : null}
        <Button testID="imports-add" variant={counts?.total ? 'ghost' : 'primary'} title={counts?.total ? t('imports.addMore') : t('imports.addFiles')} onPress={addMore} />
        {picking ? <ActivityIndicator color={c.accent} /> : null}
        {msg ? (
          <Text accessibilityLiveRegion="polite" style={[Type.callout, { color: c.text }]}>
            {msg}
          </Text>
        ) : null}
      </View>

      {/* Newest first, so files just added are right under the buttons. */}
      {mine ? [...jobs].reverse().map((j) => <JobCard key={j.id} j={j} snap={mine} />) : null}

      {counts && counts.done > 0 ? (
        <View style={{ gap: 10 }}>
          <Button testID="imports-see-docs" variant="ghost" title={t('imports.seeDocs')} onPress={() => router.push('/you/documents' as never)} />
          <Button testID="imports-clear" variant="ghost" title={t('imports.clear')} onPress={() => void clearFinishedImports(active)} />
        </View>
      ) : null}
    </Screen>
  );
}

function JobCard({ j, snap }: { j: ImportJob; snap: NonNullable<ReturnType<typeof useImports>> }) {
  const c = useTheme();
  const t = useT();
  const w = jobWords(j, snap, t);
  const res = parseResult(j);
  const failed = j.status === 'failed';
  return (
    <Card testID={`import-${j.id}`} tint={failed ? 'danger' : 'none'}>
      <View style={{ gap: 8 }}>
        <View accessible accessibilityLabel={t('imports.fileA11y', { name: j.name, state: [w.line, w.warn, w.next].filter(Boolean).join(' ') })} style={{ gap: 6 }}>
          <Text style={[Type.headline, { color: c.text }]} numberOfLines={3}>
            {j.name}
          </Text>
          <Text style={[Type.body, { color: failed ? c.danger : c.text }]}>{w.line}</Text>
          {w.warn ? <Text style={[Type.callout, { color: c.text }]}>{w.warn}</Text> : null}
          {w.next ? <Text style={[Type.callout, { color: c.textSecondary }]}>{w.next}</Text> : null}
        </View>
        {w.pct != null ? <ImportBar pct={w.pct} label={t('imports.progressA11y', { name: j.name })} /> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {isActive(j.status) ? (
            <FileAction testID={`import-stop-${j.id}`} danger title={t('imports.stop')} a11y={t('imports.stopA11y', { name: j.name })} onPress={() => void stopImport(j.id)} />
          ) : null}
          {j.status === 'done' && res.lab && j.file ? (
            <FileAction
              testID={`import-lab-${j.id}`}
              strong
              title={t('imports.checkLab')}
              a11y={`${t('imports.checkLab')}: ${j.name}`}
              onPress={() => router.push({ pathname: '/tools/lab-photo', params: { open: importFileUri(j.file!) } } as never)}
            />
          ) : null}
          {j.status === 'done' && res.docIds?.length && j.kind !== 'photo' ? (
            <FileAction testID={`import-open-${j.id}`} title={t('imports.open')} a11y={t('imports.openA11y', { name: j.name })} onPress={() => openDocument({ id: res.docIds![0], title: j.name })} />
          ) : null}
          {failed && j.error === 'not_health' ? (
            <FileAction testID={`import-anyway-${j.id}`} strong title={t('imports.saveAnyway')} a11y={`${t('imports.saveAnyway')}: ${j.name}`} onPress={() => void retryImport(j.id, true)} />
          ) : null}
          {(failed && (j.error === 'save_failed' || j.error === 'unreadable')) || j.status === 'stopped' ? (
            <FileAction testID={`import-retry-${j.id}`} title={t('imports.retry')} a11y={`${t('imports.retry')}: ${j.name}`} onPress={() => void retryImport(j.id)} />
          ) : null}
        </View>
      </View>
    </Card>
  );
}
