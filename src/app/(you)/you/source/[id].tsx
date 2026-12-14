import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { useFmtDate } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { docIdOf } from '@/components/you-ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { docShape, openDocument } from '@/lib/open-document';
import { usePeople } from '@/lib/people';
import { useYou, type YouKind } from '@/lib/you';

/**
 * Where a fact came from: the original pasted email or text, as it was (sender and date if it said
 * so), and everything taken from it (lab values, contacts, facts) with a tap to each list.
 */
export default function SourceScreen() {
  const c = useTheme();
  const t = useT();
  const fmt = useFmtDate();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { active } = usePeople();
  const { data } = useYou(active);
  const doc = data?.documents.find((d) => d.id === id || d.ids.includes(id));
  let meta: { sender?: string | null; sentOn?: string | null; subject?: string | null; label?: string } = {};
  // Build 29 keeps these in columns; documents saved before it had them as JSON in source_ref.
  if (doc?.values.subkind) {
    const v = doc.values;
    const at = Number(v.received_at);
    meta = { subject: v.title || null, sender: [v.sender_name, v.sender_email && `<${v.sender_email}>`].filter(Boolean).join(' ') || null, sentOn: at > 0 ? new Date(at).toLocaleDateString() : null };
  } else
    try {
      meta = JSON.parse(doc?.sourceRef ?? '{}');
    } catch {}
  const kinds: YouKind[] = ['labs', 'contacts', 'meds', 'conditions', 'allergies', 'loose', 'vitals', 'notes', 'visits', 'procedures', 'vaccines'];
  const from = data ? kinds.flatMap((k) => data[k].filter((r) => docIdOf(r.sourceRef) === id || r.values.related_ref === `doc:${id}`).map((r) => ({ k, r }))) : [];

  return (
    <Screen noTopInset>
      <GlassCard key="head" gap={6}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {t('care.sourceTitle')}
        </Text>
        {meta.subject ? <Text style={[Type.headline, { color: c.text }]}>{meta.subject}</Text> : null}
        {meta.sender ? <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.sourceFrom', { sender: meta.sender })}</Text> : null}
        <Text style={[Type.footnote, { color: c.textSecondary }]}>
          {[meta.sentOn, doc ? t('care.sourceSaved', { date: fmt(new Date(doc.createdAt).toISOString().slice(0, 10)) }) : ''].filter(Boolean).join(' · ')}
        </Text>
      </GlassCard>
      {doc && docShape(doc.values.mime, null) && docShape(doc.values.mime, null) !== 'text' ? (
        <Pressable
          key="open"
          testID="source-open-document"
          accessibilityRole="button"
          accessibilityHint={t('share.docOpenHint')}
          onPress={() => openDocument(doc.id)}
          style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
          <Text style={[Type.headline, { color: c.link }]}>{t('share.docOpen')} ›</Text>
        </Pressable>
      ) : null}
      {from.length ? (
        <GlassCard key="from" gap={4}>
          {from.map(({ k, r }) => (
            <Pressable
              key={`${k}:${r.id}`}
              accessibilityRole="button"
              onPress={() => router.push((k === 'contacts' ? `/you/doctor/${r.id}` : `/you/${k}`) as never)}
              style={{ minHeight: 44, justifyContent: 'center', borderTopWidth: 0.5, borderTopColor: c.line }}>
              <Text style={[Type.body, { color: c.text }]}>
                {r.title}
                {r.sub ? <Text style={{ color: c.textSecondary }}> · {r.sub}</Text> : null}
              </Text>
            </Pressable>
          ))}
        </GlassCard>
      ) : null}
      <View key="text" style={{ gap: 8 }}>
        <GlassCard gap={0}>
          <Text selectable style={[Type.body, { color: c.text }]}>
            {doc?.values.extracted_text || t('care.notFound')}
          </Text>
        </GlassCard>
      </View>
    </Screen>
  );
}
