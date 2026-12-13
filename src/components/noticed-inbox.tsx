import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { Card, H, Muted } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { answerNoticed, useNoticed, type NoticedItem } from '@/lib/noticed';

/**
 * "I noticed…": things the app learned from chats and photos, waiting for the person's yes.
 * Never more than 3 at once. Yes saves it, Not right means it is never asked again, Edit saves the
 * person's own words. Put it on You, at the end of a chat, or after a photo read. Hidden when empty.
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
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(shown(item));
  const [busy, setBusy] = useState(false);
  const question = t(ASK[item.kind], { text: shown(item) });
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
      {editing ? (
        <View style={{ gap: 8 }}>
          <TextInput
            testID="noticed-edit"
            value={draft}
            onChangeText={setDraft}
            accessibilityLabel={t('ai.editLabel')}
            placeholder={t('ai.editLabel')}
            placeholderTextColor={c.textSecondary}
            autoFocus
            style={{ borderWidth: 1, borderColor: c.line, borderRadius: Radius.md, paddingHorizontal: 12, paddingVertical: 10, color: c.text, backgroundColor: c.surface, fontSize: 16 }}
          />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {btn(t('ai.save'), () => go({ edit: draft }), true, 'noticed-save')}
            {btn(t('ai.cancel'), () => setEditing(false))}
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {btn(t('ai.yes'), () => go('yes'), true, 'noticed-yes')}
          {btn(t('ai.notRight'), () => go('no'), false, 'noticed-no')}
          {btn(t('ai.edit'), () => setEditing(true), false, 'noticed-edit-open')}
        </View>
      )}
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
