import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { GlassCard } from '@/components/glass';
import { Muted } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { faceHistory, removeFaceVital, type SavedReading } from '@/lib/face-checks';
import { useLang } from '@/lib/i18n';
import { intlLocale } from '@/lib/languages';

/** The last five saved heart-rate readings from one kind of check, newest first, each with Remove. `refresh` changes when one is saved. */
export function RecentPulse({ person, detail, title, refresh }: { person: string; detail: string; title: string; refresh: unknown }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [rows, setRows] = useState<SavedReading[]>([]);
  const [gone, setGone] = useState(0);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    faceHistory(person, 'Heart rate', detail).then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, [person, detail, refresh, gone]);
  if (!rows.length) return null;
  const line = (h: SavedReading) => t('tools.fpRow', { date: new Date(h.t).toLocaleString(intlLocale(lang), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), n: Math.round(h.value) });
  const remove = (h: SavedReading) =>
    Alert.alert(t('tools.fpRemoveAsk'), line(h), [
      { text: t('tools.fpKeep'), style: 'cancel' },
      {
        text: t('ai.remove'),
        style: 'destructive',
        onPress: async () => {
          setErr(!(await removeFaceVital(h.id)));
          setGone((n) => n + 1);
        },
      },
    ]);
  return (
    <GlassCard gap={6} testID="recent-checks">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {title}
      </Text>
      {rows
        .slice(-5)
        .reverse()
        .map((h) => (
          <View key={h.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <Muted style={{ flex: 1 }}>{line(h)}</Muted>
            <Pressable accessibilityRole="button" accessibilityLabel={`${t('ai.remove')}: ${line(h)}`} onPress={() => remove(h)} style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' }}>
              <Text style={[Type.subheadline, { color: c.accent, fontWeight: '600' }]}>{t('ai.remove')}</Text>
            </Pressable>
          </View>
        ))}
      {err ? <Muted style={{ color: c.danger }}>{t('tools.fpRemoveFail')}</Muted> : null}
    </GlassCard>
  );
}
