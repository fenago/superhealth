import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Field } from '@/components/tool-ui';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { addWin, money, removeWin, startOfYear, totalSaved, useWins } from '@/lib/wins';
import { fmtDate } from '@/lib/format';
import { useT, type MessageKey } from '@/i18n';

const QUICK: MessageKey[] = ['toolsc.winsQuickGeneric', 'toolsc.winsQuickCard', 'toolsc.winsQuickBill', 'toolsc.winsQuickAid', 'toolsc.winsQuickClinic', 'toolsc.winsQuickPlan'];

/** Every win and every dollar saved, so progress is easy to see and celebrate. */
export default function Wins() {
  const c = useTheme();
  const t = useT();
  const wins = useWins();
  const [what, setWhat] = useState('');
  const [amt, setAmt] = useState('');
  const year = totalSaved(wins, startOfYear());
  const all = totalSaved(wins);

  const save = async () => {
    const n = parseFloat(amt.replace(/[$,]/g, ''));
    if (!what.trim() && !(n > 0)) return;
    await addWin(what.trim() || 'Saved money on health care', { saved: n > 0 ? n : undefined, emoji: n > 0 ? '💰' : '🏆' });
    setWhat('');
    setAmt('');
  };

  return (
    <Screen noTopInset>
      <FadeIn index={0}>
        <GlassCard tint="primary" gap={6}>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('toolsc.winsSavedYear')}</Text>
          <Text testID="saved-total" accessibilityRole="header" style={{ fontSize: 48, fontWeight: '800', color: c.text }}>
            {money(year)}
          </Text>
          {all > year ? <Muted>{t('toolsc.winsTotal', { amount: money(all) })}</Muted> : null}
          <Muted>{t('toolsc.winsIntro')}</Muted>
        </GlassCard>
      </FadeIn>

      <GlassCard gap={10}>
        <Text style={[Type.headline, { color: c.text }]}>{t('toolsc.winsLog')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {QUICK.map((q) => (
            <Chip key={q} label={t(q)} selected={what === t(q)} onPress={() => setWhat(t(q))} />
          ))}
        </View>
        <Field testID="win-what" value={what} onChangeText={setWhat} placeholder={t('toolsc.winsWhatPh')} />
        <Field testID="win-amount" value={amt} onChangeText={setAmt} placeholder={t('toolsc.winsAmtPh')} keyboardType="decimal-pad" />
        <GlassButton testID="win-save" title={t('toolsc.winsSave')} onPress={save} />
      </GlassCard>

      <GlassButton title={t('toolsc.winsSeeWeek')} variant="glass" onPress={() => router.push('/tools/week' as never)} />

      {wins.length ? (
        <GlassCard gap={8}>
          <Text style={[Type.headline, { color: c.text }]}>{t('toolsc.winsYours')}</Text>
          {[...wins].reverse().map((w) => (
            <View key={w.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ fontSize: 22 }}>{w.emoji ?? '🏆'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={[Type.subheadline, { color: c.text }]}>
                  {w.text}
                  {w.saved ? <Text style={{ fontWeight: '800' }}> · {money(w.saved)}</Text> : null}
                </Text>
                <Text style={[Type.caption1, { color: c.textSecondary }]}>{fmtDate(w.t)}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={t('toolsc.winsRemove')} hitSlop={10} onPress={() => removeWin(w.t)}>
                <Text style={{ color: c.textSecondary, fontSize: 18 }}>×</Text>
              </Pressable>
            </View>
          ))}
        </GlassCard>
      ) : (
        <EmptyState
          sf="rosette"
          emoji="🏅"
          title={t('toolsc.winsEmptyTitle')}
          body={t('toolsc.winsEmptyBody')}
          action={{ title: t('toolsc.winsOpenSnap'), onPress: () => router.push('/tools/snap' as never) }}
        />
      )}
    </Screen>
  );
}
