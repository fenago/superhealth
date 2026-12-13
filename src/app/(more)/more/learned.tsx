import { useFocusEffect } from 'expo-router';
import { intlLocale } from '@/lib/languages';
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, Text, View } from 'react-native';

import { FactEditor } from '@/components/fact-editor';
import { GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import type { FactValue } from '@/lib/fact-edit';
import { useLang } from '@/lib/i18n';
import { listLearned, noticedFactKind, noticedValue, removeLearned, restoreLearned, saveFactEdit, useNoticedVersion, type LearnedItem } from '@/lib/noticed';
import { usePeople } from '@/lib/people';

const sourceKey = (it: LearnedItem): MessageKey => {
  const ref = it.source_ref ?? '';
  if (it.source === 'photo' || it.source === 'barcode') return 'learn.fromPhoto';
  if (/^visit|doc:.*visit/.test(ref) || it.source_detail === 'video') return 'learn.fromVisit';
  if (/^checkin/.test(ref)) return 'learn.fromCheckin';
  if (it.source === 'chat' || it.source === 'ai') return 'learn.fromChat';
  if (it.source === 'interview') return 'learn.fromPaste';
  return 'learn.fromOther';
};

/** "Review what I've learned": each thing, where it came from and when, with Edit and Delete (Undo). */
export default function Learned() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const v = useNoticedVersion();
  const [items, setItems] = useState<LearnedItem[] | null>(null);
  const [editing, setEditing] = useState<{ item: LearnedItem; value: FactValue } | null>(null);
  const [undo, setUndo] = useState<LearnedItem | null>(null);

  const load = useCallback(() => {
    listLearned(active)
      .then(setItems)
      .catch(() => setItems([]));
  }, [active]);
  useFocusEffect(load);
  useEffect(load, [load, v]);

  const fmt = (ms: number) => new Date(ms).toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric', year: 'numeric' });
  const del = async (it: LearnedItem) => {
    await removeLearned(it);
    setUndo(it);
    AccessibilityInfo.announceForAccessibility(t('learn.deleted', { name: it.text }));
  };
  const pill = (label: string, onPress: () => void, hint: string, testID: string, danger = false) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${hint}`}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, minWidth: 44, paddingHorizontal: 14, justifyContent: 'center', borderRadius: Radius.pill, borderWidth: 1, borderColor: c.line, opacity: pressed ? 0.6 : 1 })}>
      <Text style={[Type.subheadline, { color: danger ? c.danger : c.link, fontWeight: '700' }]}>{label}</Text>
    </Pressable>
  );

  return (
    <Screen noTopInset>
      {undo ? (
        <GlassCard key="undo" padding={12} testID="learned-undo">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.text, flex: 1 }]}>
              {t('learn.deleted', { name: undo.text })}
            </Text>
            <Text
              accessibilityRole="button"
              onPress={async () => {
                await restoreLearned(undo);
                setUndo(null);
              }}
              style={[Type.headline, { color: c.link, paddingVertical: 8, paddingHorizontal: 4 }]}>
              {t('learn.undo')}
            </Text>
          </View>
        </GlassCard>
      ) : null}
      {items && !items.length ? <Muted key="empty">{t('learn.reviewEmpty')}</Muted> : null}
      {items?.length ? (
        <GlassCard key="list" gap={0}>
          {items.map((it, i) => (
            <View key={`${it.table}:${it.id}`} testID="learned-item" style={{ gap: 6, paddingVertical: 12, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.line }}>
              <Text style={[Type.caption1, { color: c.textSecondary, fontWeight: '700' }]}>{t(`learn.k_${noticedFactKind(it.kind)}` as MessageKey)}</Text>
              <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{it.text}</Text>
              <Text style={[Type.footnote, { color: c.textSecondary }]}>
                {t('learn.onDate', { source: t(sourceKey(it)), date: fmt(it.created_at) })} · {t(it.status === 'suggested' ? 'learn.reviewWaiting' : 'learn.reviewSaved')}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {pill(t('learn.edit'), () => noticedValue(it).then((value) => setEditing({ item: it, value })), it.text, `learned-edit-${i}`)}
                {pill(t('learn.delete'), () => del(it), it.text, `learned-delete-${i}`, true)}
              </View>
            </View>
          ))}
        </GlassCard>
      ) : null}
      {editing ? (
        <FactEditor
          kind={noticedFactKind(editing.item.kind)}
          value={editing.value}
          quote={editing.item.text}
          onCancel={() => setEditing(null)}
          onSave={async (val) => {
            await saveFactEdit(editing.item, val, { quote: editing.item.text });
            setEditing(null);
            load();
          }}
        />
      ) : null}
    </Screen>
  );
}
