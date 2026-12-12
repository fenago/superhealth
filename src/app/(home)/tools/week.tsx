import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Share, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { healthAvailable, healthTrends, type HealthTrends } from '@/lib/health';
import { displayName, HEALTH_LINKED_KEY, useMemory } from '@/lib/memory';
import { chatSystem } from '@/lib/persona';
import { loadReadings, type Reading } from '@/lib/readings';
import { track } from '@/lib/progress';
import { toolByName } from '@/lib/sensor-tools';
import { celebrate, money, totalSaved, useWins } from '@/lib/wins';

type Day = { day: string; steps: number };
const WEEK = 7 * 86_400_000;
const MILE = 2100; // steps in a mile, roughly

/** Fun distance comparisons for walking milestones. */
const PLACES: [number, string][] = [
  [1, 'around a high-school track 4 times'],
  [3, 'the length of Central Park, there and back'],
  [5, 'across the Golden Gate Bridge 3 times'],
  [10, 'a 10-mile race'],
  [13.1, 'a half marathon'],
  [26.2, 'a full marathon'],
  [50, 'from Miami to Fort Lauderdale, and then some'],
];
export function milestone(miles: number) {
  const hit = [...PLACES].reverse().find(([m]) => miles >= m);
  return hit ? `That’s like walking ${hit[1]}!` : 'Every step counts. Keep going!';
}

/** "Your week in health": steps, milestones, readings, wins and money saved, ready to share. */
export default function Week() {
  const c = useTheme();
  const ai = useAI();
  useMemory();
  const wins = useWins();
  const [days, setDays] = useState<Day[]>([]);
  const [trends, setTrends] = useState<HealthTrends | null>(null);
  const [reads, setReads] = useState<Reading[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [since] = useState(() => Date.now() - WEEK);

  useEffect(() => {
    (async () => {
      const s = (await toolByName('get_steps')
        ?.run({})
        .catch(() => null)) as { days?: Day[] } | null;
      setDays(s?.days ?? []);
      if (healthAvailable() && (await AsyncStorage.getItem(HEALTH_LINKED_KEY)) === '1') setTrends(await healthTrends().catch(() => null));
      setReads((await loadReadings().catch(() => [])).filter((r) => r.t >= since));
    })();
  }, [since]);

  const weekWins = wins.filter((w) => w.t >= since);
  const saved = totalSaved(wins, since);
  const steps = days.reduce((a, d) => a + d.steps, 0);
  const miles = steps / MILE;
  const best = days.reduce((a, d) => (d.steps > a.steps ? d : a), { day: '', steps: 0 });
  const max = Math.max(1, ...days.map((d) => d.steps));
  const rhr = trends?.restingHeartRate;
  const bp = reads.filter((r) => r.kind === 'bp');
  const name = displayName();

  const lines = [
    `🌟 ${name ? `${name}’s` : 'My'} week in health`,
    steps ? `👟 ${steps.toLocaleString('en-US')} steps (${miles.toFixed(1)} miles). ${milestone(miles)}` : '',
    best.steps ? `🏅 Best day: ${best.day}, ${best.steps.toLocaleString('en-US')} steps` : '',
    rhr?.thisWeek && rhr.lastWeek ? `❤️ Resting heart rate ${Math.round(rhr.thisWeek)} bpm (last week ${Math.round(rhr.lastWeek)})` : '',
    bp.length ? `🩺 ${bp.length} blood pressure reading${bp.length > 1 ? 's' : ''} logged` : '',
    weekWins.length ? `🏆 ${weekWins.length} win${weekWins.length > 1 ? 's' : ''}: ${weekWins.map((w) => w.text).slice(0, 3).join('; ')}` : '',
    saved ? `💰 ${money(saved)} saved on health care` : '',
  ].filter(Boolean);

  const cheer = async () => {
    setBusy(true);
    try {
      const out = await runAI(
        [{ type: 'text', text: `Here is someone's week in health:\n${lines.join('\n')}\nWrite 2 short, warm sentences: celebrate one specific thing, then suggest one small, doable goal for next week. No headings.` }],
        (so) => setNote(so),
        undefined,
        chatSystem(),
        { tools: false },
      );
      setNote(out);
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    celebrate('Shared your week!', '📣');
    track('share');
    await Share.share({ message: [...lines, note ? `\n${note}` : '', '\nTracked with Super Health'].join('\n') });
  };

  return (
    <Screen noTopInset>
      <FadeIn index={0}>
        <GlassCard tint="accent" gap={12} testID="week-card">
          <Text style={[Type.caption1, { color: c.textSecondary }]}>THE LAST 7 DAYS</Text>
          <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
            🌟 {name ? `${name}’s` : 'Your'} week in health
          </Text>

          {days.length ? (
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 110 }} accessibilityLabel={`Steps by day: ${days.map((d) => `${d.day} ${d.steps}`).join(', ')}`}>
                {days.map((d, i) => (
                  <View key={i} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                    <View style={{ width: '100%', height: Math.max(4, (d.steps / max) * 90), borderRadius: Radius.sm, backgroundColor: d === best ? c.human : c.primary }} />
                    <Text style={[Type.caption2, { color: c.textSecondary }]}>{d.day}</Text>
                  </View>
                ))}
              </View>
              <Text style={[Type.headline, { color: c.text }]}>
                👟 {steps.toLocaleString('en-US')} steps · {miles.toFixed(1)} miles
              </Text>
              <Muted>{milestone(miles)}</Muted>
            </View>
          ) : (
            <Muted>Turn on step counting (Apple Health or motion) to see your steps here.</Muted>
          )}

          {lines.slice(1).filter((l) => !l.startsWith('👟')).map((l) => (
            <Text key={l} style={[Type.subheadline, { color: c.text }]}>
              {l}
            </Text>
          ))}
          {note ? <Text style={[Type.callout, { color: c.text, fontStyle: 'italic' }]}>{note}</Text> : null}
        </GlassCard>
      </FadeIn>

      {aiReady(ai) ? <GlassButton title={busy ? 'Writing…' : '✨ Add a note from my AI coach'} variant="glass" onPress={cheer} disabled={busy} /> : null}
      <GlassButton testID="week-share" title="Share my week" icon="square.and.arrow.up" onPress={share} />
      <Muted style={{ fontSize: 12.5 }}>Sharing sends only the lines you see on the card. Nothing else leaves your phone.</Muted>
    </Screen>
  );
}
