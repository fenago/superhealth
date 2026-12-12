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

const QUICK = ['Switched to a generic', 'Used a discount card', 'Bill was lowered', 'Got financial aid', 'Free clinic or screening', 'Medicaid or a plan I can afford'];

/** Every win and every dollar saved, so progress is easy to see and celebrate. */
export default function Wins() {
  const c = useTheme();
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
          <Text style={[Type.footnote, { color: c.textSecondary }]}>SAVED ON HEALTH CARE THIS YEAR</Text>
          <Text testID="saved-total" accessibilityRole="header" style={{ fontSize: 48, fontWeight: '800', color: c.text }}>
            {money(year)}
          </Text>
          {all > year ? <Muted>{money(all)} in total since you started.</Muted> : null}
          <Muted>Every generic switch, lowered bill and discount adds up. Log it here and Super Health celebrates with you.</Muted>
        </GlassCard>
      </FadeIn>

      <GlassCard gap={10}>
        <Text style={[Type.headline, { color: c.text }]}>Log a win</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {QUICK.map((q) => (
            <Chip key={q} label={q} selected={what === q} onPress={() => setWhat(q)} />
          ))}
        </View>
        <Field testID="win-what" value={what} onChangeText={setWhat} placeholder="What happened? (e.g. walked every day this week)" />
        <Field testID="win-amount" value={amt} onChangeText={setAmt} placeholder="Money saved, if any (e.g. 45)" keyboardType="decimal-pad" />
        <GlassButton testID="win-save" title="Celebrate it 🎉" onPress={save} />
      </GlassCard>

      <GlassButton title="📅 See your week in health" variant="glass" onPress={() => router.push('/tools/week' as never)} />

      {wins.length ? (
        <GlassCard gap={8}>
          <Text style={[Type.headline, { color: c.text }]}>Your wins</Text>
          {[...wins].reverse().map((w) => (
            <View key={w.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ fontSize: 22 }}>{w.emoji ?? '🏆'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={[Type.subheadline, { color: c.text }]}>
                  {w.text}
                  {w.saved ? <Text style={{ fontWeight: '800' }}> · {money(w.saved)}</Text> : null}
                </Text>
                <Text style={[Type.caption1, { color: c.textSecondary }]}>{new Date(w.t).toLocaleDateString()}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Remove" hitSlop={10} onPress={() => removeWin(w.t)}>
                <Text style={{ color: c.textSecondary, fontSize: 18 }}>×</Text>
              </Pressable>
            </View>
          ))}
        </GlassCard>
      ) : (
        <EmptyState
          sf="rosette"
          emoji="🏅"
          title="No wins yet"
          body="Your first one is waiting: try Magic Snap on a medicine bottle to find a cheaper option."
          action={{ title: 'Open Magic Snap', onPress: () => router.push('/tools/snap' as never) }}
        />
      )}
    </Screen>
  );
}
