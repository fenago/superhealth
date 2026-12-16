import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { FactEditor } from '@/components/fact-editor';
import { Card, H, Muted } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import type { FactValue } from '@/lib/fact-edit';
import { answerNoticed, noticedFactKind, noticedValue, saveFactEdit, useNoticed, type NoticedItem } from '@/lib/noticed';

/**
 * "I noticed…": things the app learned from chats and photos, waiting for the person's yes.
 * Never more than 3 at once. Yes saves it, Not right means it is never asked again, Edit saves the
 * the fixed values (the same fact editor as everywhere). Put it on You, at the end of a chat, or after a photo read. Hidden when empty.
 */
const ASK: Record<NoticedItem['kind'], MessageKey> = {
  med: 'ai.noticedMed',
  allergy: 'ai.noticedAllergy',
  condition: 'ai.noticedCondition',
  lab: 'ai.noticedLab',
  goal: 'ai.noticedFact',
  worry: 'ai.noticedFact',
  money: 'ai.noticedFact',
  life: 'ai.noticedFact',
  symptom: 'ai.noticedFact',
  care: 'ai.noticedFact',
  insurance: 'ai.noticedFact',
  other: 'ai.noticedFact',
  doctor: 'ai.noticedDoctor',
  blood: 'ai.noticedBlood',
  personal: 'ai.noticedFact',
  contact: 'ai.noticedContact',
};
const shown = (it: NoticedItem) =>
  it.kind === 'lab' ? (it.text.startsWith('said:') ? it.text.slice(5) : it.text.replace(/^(\w+)\s/, (_m, k: string) => `${k.toUpperCase()} `)) : it.text;

function Row({ item }: { item: NoticedItem }) {
  const c = useTheme();
  const t = useT();
  const [editing, setEditing] = useState<FactValue | null>(null);
  const [busy, setBusy] = useState(false);
  // A condition the record lists only as possible says so, before the person answers (condition-status.ts).
  const question = t(ASK[item.kind], { text: shown(item) }) + (item.unconfirmed ? ` (${t('you.notConfirmed')})` : '');
  const go = async (a: 'yes' | 'no' | { edit: string }) => {
    if (busy) return;
    setBusy(true);
    await answerNoticed(item, a).catch(() => {});
    setBusy(false);
  };
  const btn = (label: string, onPress: () => void, primary?: boolean, testID?: string) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${question}`}
      disabled={busy}
      onPress={onPress}
      style={{
        minHeight: 44,
        paddingHorizontal: 14,
        justifyContent: 'center',
        borderRadius: Radius.pill,
        backgroundColor: primary ? c.primary : c.glassFill,
        borderWidth: primary ? 0 : 1,
        borderColor: c.line,
        opacity: busy ? 0.5 : 1,
      }}>
      <Text style={{ color: primary ? c.onPrimary : c.text, fontSize: 15, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
  return (
    <View testID="noticed-item" style={{ gap: 8, paddingVertical: 8, borderTopWidth: 0.5, borderTopColor: c.line }}>
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{question}</Text>
      <Muted style={{ fontSize: 12.5 }}>{t(item.source === 'photo' ? 'ai.noticedFromPhoto' : 'ai.noticedFromChat')}</Muted>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {btn(t('ai.yes'), () => go('yes'), true, 'noticed-yes')}
        {btn(t('ai.notRight'), () => go('no'), false, 'noticed-no')}
        {btn(t('ai.edit'), () => noticedValue(item).then(setEditing), false, 'noticed-edit-open')}
      </View>
      {editing ? (
        <FactEditor
          kind={noticedFactKind(item.kind)}
          value={editing}
          quote={shown(item)}
          onCancel={() => setEditing(null)}
          onSave={async (v) => {
            setBusy(true);
            await saveFactEdit(item, v, { confirm: true, quote: shown(item) });
            setBusy(false);
            setEditing(null);
          }}
        />
      ) : null}
    </View>
  );
}

export function NoticedInbox({ personId, limit = 3 }: { personId: string; limit?: number }) {
  const t = useT();
  const { items, total } = useNoticed(personId, Math.min(3, limit));
  if (!items.length) return null;
  return (
    <Card testID="noticed-inbox">
      <H level={3}>{t('ai.noticedTitle')}</H>
      <Muted style={{ fontSize: 13.5 }}>{t('ai.noticedWhy')}</Muted>
      {items.map((it) => (
        <Row key={`${it.table}:${it.id}`} item={it} />
      ))}
      {total > items.length ? <Muted style={{ fontSize: 13 }}>{t('ai.noticedMore', { count: total - items.length })}</Muted> : null}
    </Card>
  );
}
