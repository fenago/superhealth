import AsyncStorage from '@/lib/store';
import { useEffect, useState } from 'react';
import { Share, Text, View } from 'react-native';

import { GlassButton } from '@/components/glass';
import { OnCard, ReportCard, ReportHero } from '@/components/report';
import { Muted, Screen } from '@/components/ui';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { healthAvailable, healthTrends, type HealthTrends } from '@/lib/health';
import { healthName } from '@/lib/platform-words';
import { displayName, HEALTH_LINKED_KEY, useMemory } from '@/lib/memory';
import { chatSystem } from '@/lib/persona';
import { loadReadings, type Reading } from '@/lib/readings';
import { track } from '@/lib/progress';
import { toolByName } from '@/lib/sensor-tools';
import { celebrate, money, totalSaved, useWins } from '@/lib/wins';
import { fmtNumber } from '@/lib/format';
import { useT, type MessageKey, type TFn } from '@/i18n';

type Day = { day: string; steps: number };
const WEEK = 7 * 86_400_000;
const MILE = 2100; // steps in a mile, roughly

/** Fun distance comparisons for walking milestones. */
const PLACES: [number, MessageKey][] = [
  [1, 'toolsc.weekPlace1'],
  [3, 'toolsc.weekPlace3'],
  [5, 'toolsc.weekPlace5'],
  [10, 'toolsc.weekPlace10'],
  [13.1, 'toolsc.weekPlace13'],
  [26.2, 'toolsc.weekPlace26'],
  [50, 'toolsc.weekPlace50'],
];
export function milestone(miles: number, t: TFn) {
  const hit = [...PLACES].reverse().find(([m]) => miles >= m);
  return hit ? t('toolsc.weekLikeWalking', { place: t(hit[1]) }) : t('toolsc.weekEveryStep');
}

/** "Your week in health": steps, milestones, readings, wins and money saved, ready to share. */
export default function Week() {
  const t = useT();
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

  const mi = fmtNumber(miles, undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const lines = [
    `🌟 ${name ? t('toolsc.weekTitleNamed', { name }) : t('toolsc.weekTitleMine')}`,
    steps ? `👟 ${t('toolsc.weekStepsLine', { steps: fmtNumber(steps), miles: mi, milestone: milestone(miles, t) })}` : '',
    best.steps ? `🏅 ${t('toolsc.weekBestLine', { day: best.day, steps: fmtNumber(best.steps) })}` : '',
    rhr?.thisWeek && rhr.lastWeek ? `❤️ ${t('toolsc.weekRhrLine', { now: Math.round(rhr.thisWeek), last: Math.round(rhr.lastWeek) })}` : '',
    bp.length ? `🩺 ${t('toolsc.weekBpLine', { count: bp.length })}` : '',
    weekWins.length ? `🏆 ${t('toolsc.weekWinsLine', { count: weekWins.length, list: weekWins.map((w) => w.text).slice(0, 3).join('; ') })}` : '',
    saved ? `💰 ${t('toolsc.weekSavedLine', { amount: money(saved) })}` : '',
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
    celebrate(t('toolsc.weekShared'), '📣');
    track('share');
    await Share.share({ message: [...lines, note ? `\n${note}` : '', '\n' + t('toolsc.weekTracked')].join('\n') });
  };

  const stats = [
    steps ? { label: t('toolsc.weekStatMiles'), value: mi } : null,
    best.steps ? { label: t('toolsc.weekStatBest', { day: best.day }), value: fmtNumber(best.steps) } : null,
    saved ? { label: t('toolsc.weekStatSaved'), value: money(saved) } : weekWins.length ? { label: t('toolsc.weekStatWins', { count: weekWins.length }), value: fmtNumber(weekWins.length) } : null,
  ].filter((x): x is { label: string; value: string } => !!x);
  const others = lines.slice(1).filter((l) => !l.startsWith('👟') && !l.startsWith('🏅'));

  return (
    <Screen noTopInset>
      <ReportHero
        testID="week-card"
        label={name ? t('toolsc.weekHeroNamed', { name }) : t('toolsc.weekHeroYour')}
        value={steps ? fmtNumber(steps) : fmtNumber(weekWins.length + bp.length)}
        unit={steps ? t('toolsc.weekUnitSteps') : t('toolsc.weekUnitThings', { count: weekWins.length + bp.length })}
        caption={steps ? milestone(miles, t) : t('toolsc.weekNoSteps')}
        stats={stats}
      />

      {days.length ? (
        <ReportCard title={t('toolsc.weekByDay')} index={1}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 110 }} accessibilityLabel={t('toolsc.weekByDayA11y', { list: days.map((d) => `${d.day} ${d.steps}`).join(', ') })}>
            {days.map((d, i) => (
              <View key={i} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                <View style={{ width: '100%', height: Math.max(4, (d.steps / max) * 90), borderRadius: 8, backgroundColor: d === best ? '#FF5CAD' : '#544AE9' }} />
                <Text style={{ fontSize: 11, color: OnCard.soft }}>{d.day}</Text>
              </View>
            ))}
          </View>
        </ReportCard>
      ) : null}

      {others.length || note ? (
        <ReportCard title={t('toolsc.weekThisWeek')} index={2}>
          {others.map((l) => (
            <Text key={l} style={{ fontSize: 15.5, lineHeight: 21, color: OnCard.text }}>
              {l}
            </Text>
          ))}
          {note ? <Text style={{ fontSize: 15.5, lineHeight: 21, color: OnCard.text, fontStyle: 'italic' }}>{note}</Text> : null}
        </ReportCard>
      ) : null}

      {aiReady(ai) ? <GlassButton title={busy ? t('toolsc.weekWriting') : t('toolsc.weekAddNote')} variant="glass" onPress={cheer} disabled={busy} /> : null}
      <GlassButton testID="week-share" title={t('toolsc.weekShare')} icon="square.and.arrow.up" onPress={share} />
      <Muted style={{ fontSize: 12.5 }}>{t('toolsc.weekShareNote')}</Muted>
    </Screen>
  );
}
