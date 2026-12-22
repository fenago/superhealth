import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { CostBars } from '@/components/charts';
import { GlassButton, GlassCard } from '@/components/glass';
import { Markdown } from '@/components/markdown';
import { H, Muted } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { translate, useT } from '@/i18n';
import { planFromFacts } from '@/lib/diabetes-plan';
import {
  amountCarbs, amountsFor, avoidsSeedOils, dayTotals, plateTop, productType, saveAte, saveSeedOilChoice, splitAiTop, worseTop,
  type Amount, type BottomLine, type FoodAnalysis, type FoodLabel, type FoodPerson, type ProductType,
} from '@/lib/food-label';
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

const MARK = { good: '✓', small: '!', skip: '✕' } as const;
/** The time of a tap (outside render). */
const tapTime = () => Date.now();

/**
 * The bottom line, first and decisive (owner, Dec 2026: "a blob of information and nothing actionable"): Good choice /
 * OK in a small amount / Skip this one, in green, amber or red with a mark (never color alone), one line why with their
 * numbers, and one "Do this". VoiceOver reads it as one line, before anything else.
 */
export function VerdictTop({ top, testID = 'food-top' }: { top: BottomLine; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const color = top.level === 'good' ? c.strong : top.level === 'small' ? c.modest : c.skip;
  const bg = top.level === 'good' ? c.strongBg : top.level === 'small' ? c.modestBg : c.skipBg;
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={t('food.topA11y', { head: top.head, why: top.why, do: top.doThis })}
      style={{ backgroundColor: bg, borderRadius: 16, borderStartWidth: 6, borderStartColor: color, padding: 14, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 2.5, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color, fontSize: 19, fontWeight: '900' }}>{MARK[top.level]}</Text>
        </View>
        <Text testID={`${testID}-${top.level}`} style={{ color, fontSize: 22, lineHeight: 28, fontWeight: '800', flexShrink: 1 }}>
          {top.head}
        </Text>
      </View>
      {top.why ? <Text style={{ color: c.text, fontSize: 17, lineHeight: 24, fontWeight: '600' }}>{top.why}</Text> : null}
      {top.doThis ? (
        <Text style={{ color: c.text, fontSize: 17, lineHeight: 24 }}>
          <Text style={{ fontWeight: '800' }}>{t('food.doLabel')}: </Text>
          {top.doThis}
        </Text>
      ) : null}
    </View>
  );
}

/** "See the details": folded by default when there is a bottom line. */
function Details({ open: start, children }: { open: boolean; children: ReactNode }) {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState(start);
  return (
    <View style={{ gap: 12 }}>
      <Pressable
        testID="food-details-toggle"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((x) => !x)}
        hitSlop={8}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ color: c.link, fontSize: 16.5, fontWeight: '700' }}>
          {open ? '▾' : '▸'} {t(open ? 'food.hideDetails' : 'food.seeDetails')}
        </Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

/**
 * "Did you eat it?" in amounts people think in (owner: "I'm not gonna count the number of chips I had"): a bag gets
 * A few / A handful / Half the bag / The whole bag, a can or box A little / About half / All of it, a plate A few bites /
 * Half / All of it. Each button shows its carbs. Saved to the graph as food:ate with fractional servings.
 */
export function AteAmounts({ label, title, kind, person, guess }: { label: FoodLabel; title: string; kind?: ProductType; person: FoodPerson; guess?: boolean }) {
  const c = useTheme();
  const t = useT();
  const [ate, setAte] = useState<{ text: string; fail?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const net = !!planFromFacts(person.facts)?.net;
  const amounts = amountsFor(label, kind ?? productType(label));

  const eat = async (x: Amount) => {
    setBusy(true);
    try {
      const at = tapTime();
      const today = todayLocal();
      const r = await saveAte(activeId(), label, { title }, x.servings, at, today, translate(x.key, 'en'));
      const repo = await import('@/lib/repo');
      const tot = dayTotals(await repo.looseFacts.list(activeId()), today);
      const time = new Date(at).toTimeString().slice(0, 5);
      setAte({ text: [t('food.ateSavedAmt', { amt: t(x.key), time, carbs: tot.carbs, sodium: tot.sodium }), r.linked ? t('food.ateLinked') : ''].filter(Boolean).join(' ') });
      success();
    } catch (e: any) {
      setAte({ text: t('food.ateFailed', { why: e?.code === 'norecord' ? t('food.noRecord') : (e?.message ?? String(e)) }), fail: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassCard gap={8} testID="food-ate">
      <H level={3}>{t('food.ateTitle')}</H>
      <Muted style={{ fontSize: 13.5 }}>{t('food.ateHintAmt')}</Muted>
      {amounts.map((x) => {
        const g = amountCarbs(label, x.servings);
        const amt = t(x.key);
        const title2 = g.carbs == null ? amt : net && g.net != null && g.net !== g.carbs ? t('food.amtBtnNet', { amt, g: g.carbs, net: g.net }) : t('food.amtBtn', { amt, g: g.carbs });
        return <GlassButton key={x.id} testID={`food-ate-${x.id}`} title={title2} variant="glass" onPress={() => eat(x)} disabled={busy} />;
      })}
      {guess ? <Muted style={{ fontSize: 12.5 }}>{t('food.plateGuess')}</Muted> : null}
      {ate ? (
        <Text accessibilityLiveRegion="polite" style={{ color: ate.fail ? c.danger : c.text, fontSize: 15, fontWeight: '600' }}>
          {ate.fail ? '' : '✓ '}
          {ate.text}
        </Text>
      ) : null}
    </GlassCard>
  );
}

/**
 * A plate photo: the bottom line first (in code from the AI's rough carbs when carbs matter for them or they are
 * fasting, else the AI's own VERDICT/WHY/DO lines), the AI's answer folded under "See the details", then the amounts.
 */
export function PlateAnswer({ text, busy, person, name, estCarbs }: { text: string; busy: boolean; person: FoodPerson; name: string; estCarbs?: number }) {
  const t = useT();
  const mine = plateTop(name, estCarbs, person, t);
  const split = splitAiTop(text, t);
  // The worse of the two: the code judges the carbs, the AI may see an allergen or a medicine mix.
  const top = worseTop(mine, split.top);
  const label: FoodLabel = { name, carbs: estCarbs, servings: 1 };
  return (
    <View style={{ gap: 12 }} testID="plate-result">
      {top ? <VerdictTop top={top} /> : busy ? <Muted>{t('toolsc.snapThinking')}</Muted> : null}
      {top ? (
        <Details open={false}>
          <Markdown text={split.rest} busy={busy} />
        </Details>
      ) : split.rest ? (
        <Markdown text={split.rest} busy={busy} />
      ) : null}
      {!busy ? <AteAmounts label={label} title={name} kind="plate" person={person} guess={estCarbs != null} /> : null}
    </View>
  );
}

/**
 * The food label answer (lib/food-label.ts): the bottom line first (Good choice / OK in a small amount / Skip this one,
 * why, do this), warnings right under it, then everything else folded under "See the details" (the full verdict, bars
 * as a share of their own daily limits, the blood sugar view, the AI's few words, details, what's in it, better choices),
 * then "Did you eat it?" in amounts (saved to the graph) and "I avoid seed oils". Every bar reads its numbers out loud.
 */
export function FoodLabelCard({ label, a, person, savedNote, ai, aiBusy }: Props) {
  const c = useTheme();
  const t = useT();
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

  const details = (
    <>
      <GlassCard tint={a.status === 'ok' ? 'accent' : 'danger'} testID="food-verdict">
        <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '700' }}>{t('food.verdictTitle').toUpperCase()}</Text>
        <Text accessibilityRole={a.top ? undefined : 'header'} style={{ color: c.text, fontSize: 18, lineHeight: 25, fontWeight: '700' }}>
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

      {/* The AI's words go in the details, never above the bottom line. */}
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
    </>
  );

  return (
    <View style={{ gap: 12 }} testID="food-result">
      {a.top ? <VerdictTop top={a.top} /> : null}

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

      {a.top ? <Details open={false}>{details}</Details> : details}

      {a.status === 'ok' ? <AteAmounts label={label} title={a.title} person={person} /> : null}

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
