import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { CostBars } from '@/components/charts';
import { GlassButton, GlassCard } from '@/components/glass';
import { Markdown } from '@/components/markdown';
import { H, Muted } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { avoidsSeedOils, dayTotals, saveAte, saveSeedOilChoice, type FoodAnalysis, type FoodLabel, type FoodPerson, type Portion } from '@/lib/food-label';
import { success } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { todayLocal } from '@/lib/use-care';

type Props = {
  label: FoodLabel;
  a: FoodAnalysis;
  person: FoodPerson;
  /** What was saved when the photo was read ("Saved this food…" or why not). */
  savedNote?: string;
  /** The AI's few sentences on top of the code's answer (or '' with the AI off). */
  ai?: string;
  aiBusy?: boolean;
};

/**
 * The food label answer (lib/food-label.ts): warnings first in a red-edged card, the verdict for this person, bars as a
 * share of their own daily limits, the blood sugar view, the details, what's in it, better choices, then "I ate this"
 * (saved to the graph) and "I avoid seed oils". Every bar reads its numbers out loud (CostBars).
 */
export function FoodLabelCard({ label, a, person, savedNote, ai, aiBusy }: Props) {
  const c = useTheme();
  const t = useT();
  const [ate, setAte] = useState<{ text: string; fail?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [noSeed, setNoSeed] = useState(avoidsSeedOils(person.facts));
  const [seedNote, setSeedNote] = useState('');

  const list = (title: string, xs: string[], id: string) =>
    xs.length ? (
      <View style={{ gap: 6 }} testID={id}>
        <H level={3}>{title}</H>
        {xs.map((x, i) => (
          <Text key={i} style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>
            • {x}
          </Text>
        ))}
      </View>
    ) : null;

  const eat = async (p: Portion) => {
    setBusy(true);
    try {
      const at = Date.now();
      const today = todayLocal();
      const r = await saveAte(activeId(), label, a, p, at, today);
      const repo = await import('@/lib/repo');
      const tot = dayTotals(await repo.looseFacts.list(activeId()), today);
      const time = new Date(at).toTimeString().slice(0, 5);
      setAte({ text: [t('food.ateSaved', { n: r.servings, time, carbs: tot.carbs, sodium: tot.sodium }), r.linked ? t('food.ateLinked') : ''].filter(Boolean).join(' ') });
      success();
    } catch (e: any) {
      setAte({ text: t('food.ateFailed', { why: e?.code === 'norecord' ? t('food.noRecord') : (e?.message ?? String(e)) }), fail: true });
    } finally {
      setBusy(false);
    }
  };

  const seed = async () => {
    const next = !noSeed;
    try {
      await saveSeedOilChoice(activeId(), next);
      setNoSeed(next);
      setSeedNote(t(next ? 'food.seedSaved' : 'food.seedRemoved'));
      success();
    } catch (e: any) {
      setSeedNote(t('food.ateFailed', { why: e?.code === 'norecord' ? t('food.noRecord') : (e?.message ?? String(e)) }));
    }
  };

  return (
    <View style={{ gap: 12 }} testID="food-result">
      {a.alerts.length ? (
        <View accessibilityRole="alert" testID="food-alerts" style={{ borderStartWidth: 5, borderStartColor: c.danger, paddingStart: 12, gap: 8 }}>
          <Text style={{ color: c.danger, fontSize: 15, fontWeight: '800' }}>{t('food.alertsTitle')}</Text>
          {a.alerts.map((x, i) => (
            <Text key={i} style={{ color: c.text, fontSize: 16, lineHeight: 23, fontWeight: '700' }}>
              ⚠️ {x}
            </Text>
          ))}
        </View>
      ) : null}

      <GlassCard tint={a.status === 'ok' ? 'accent' : 'danger'} testID="food-verdict">
        <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '700' }}>{t('food.verdictTitle').toUpperCase()}</Text>
        <Text accessibilityRole="header" style={{ color: c.text, fontSize: 18, lineHeight: 25, fontWeight: '700' }}>
          {a.verdict}
        </Text>
      </GlassCard>

      {a.bars.length ? (
        <CostBars title={a.barsTitle} unit="%" bars={[...a.bars, { label: t('food.barWholeDay'), value: 100 }]} note={a.barsNote} testID="food-bars" />
      ) : null}

      {a.diabetes.length ? (
        <GlassCard gap={10} testID="food-diabetes">
          {list(t('food.diabetesTitle'), a.diabetes, 'food-diabetes-list')}
          {a.carbBar ? <CostBars title={a.carbBar.title} unit="%" bars={[...a.carbBar.bars, { label: '100%', value: 100 }]} note={a.carbBar.note} testID="food-carb-bar" /> : null}
        </GlassCard>
      ) : null}

      {ai || aiBusy ? (
        <View style={{ gap: 4 }} testID="food-ai">
          <H level={3}>{t('food.aiTitle')}</H>
          {ai ? <Markdown text={ai} busy={aiBusy} /> : <Muted>{t('toolsc.snapThinking')}</Muted>}
        </View>
      ) : null}

      {list(t('food.detailsTitle'), a.details, 'food-details')}
      {list(t('food.insideTitle'), a.inside, 'food-inside')}
      {list(t('food.betterTitle'), a.better, 'food-better')}
      {a.invite ? <Muted testID="food-invite">{a.invite}</Muted> : null}
      {savedNote ? <Muted style={{ fontSize: 13 }}>{savedNote}</Muted> : null}

      {a.status === 'ok' ? (
        <GlassCard gap={8} testID="food-ate">
          <H level={3}>{t('food.ateTitle')}</H>
          <Muted style={{ fontSize: 13.5 }}>{t('food.ateHint')}</Muted>
          <GlassButton testID="food-ate-1" title={t('food.ate1')} variant="glass" onPress={() => eat(1)} disabled={busy} />
          {label.servings && label.servings < 2 ? null : <GlassButton testID="food-ate-2" title={t('food.ate2')} variant="glass" onPress={() => eat(2)} disabled={busy} />}
          {label.servings && label.servings > 2 ? <GlassButton testID="food-ate-all" title={t('food.ateAll')} variant="glass" onPress={() => eat('all')} disabled={busy} /> : null}
          {ate ? (
            <Text accessibilityLiveRegion="polite" style={{ color: ate.fail ? c.danger : c.text, fontSize: 15, fontWeight: '600' }}>
              {ate.fail ? '' : '✓ '}
              {ate.text}
            </Text>
          ) : null}
        </GlassCard>
      ) : null}

      {a.seedOils.length || noSeed ? (
        <View style={{ gap: 6 }}>
          <GlassButton testID="food-seed" title={t(noSeed ? 'food.seedBtnOff' : 'food.seedBtn')} variant="glass" onPress={seed} />
          {seedNote ? <Text accessibilityLiveRegion="polite" style={{ color: c.textSecondary, fontSize: 14 }}>{seedNote}</Text> : null}
        </View>
      ) : null}

      {a.links.map((l) => (
        <GlassButton key={l.route} title={l.label} variant="glass" onPress={() => router.push(l.route as never)} />
      ))}
      <Muted style={{ fontSize: 12 }}>{t('food.notAdvice')}</Muted>
    </View>
  );
}
