import { Fragment, useEffect, type ReactNode } from 'react';
import { Text, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useReduceMotion } from '@/components/glass';
import { Motion, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type TFn } from '@/i18n';
import { fmtNumber } from '@/lib/format';

/**
 * Charts and diagrams that explain at a glance, inside and outside chat (one visual language).
 *
 * Every chart is ONE accessible element (role "image") whose label reads the numbers or steps aloud,
 * so VoiceOver never walks loose bars or arrows. Decorative glyphs are hidden. Text rows have no fixed
 * heights, so labels wrap at large text sizes. Bars grow in once, and hold still with Reduce Motion.
 *
 * Pass `accent` (a color, e.g. `usePromise('medicine').accent`) to tint the highlighted bar or steps
 * with the promise's color. The spoken label is built by the exported `describe*` functions.
 */

/* ---------------------------- number helpers ---------------------------- */

const MONEY = new Set(['$', 'usd', 'us$', 'dollars', 'dollar']);
export const isMoney = (unit?: string) => !!unit && MONEY.has(unit.trim().toLowerCase());

const num = (n: number) => {
  const r = Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 100) / 100;
  return fmtNumber(r, undefined, { maximumFractionDigits: 2 });
};

/** "$30", "7.2%", "120 mg/dL". Money always puts the $ first (fixes "30$"). */
export function fmt(n: number, unit?: string) {
  if (isMoney(unit)) return `${n < 0 ? '-' : ''}$${num(Math.abs(n))}`;
  if (!unit) return num(n);
  return unit === '%' ? `${num(n)}%` : `${num(n)} ${unit}`;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Plain text for spoken labels: drops **bold**, _italic_, `code` and [link](url) markup. */
export const plainText = (s: string) =>
  s
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/(^|\s)[*_]([^*_]+)[*_]/g, '$1$2')
    .trim();

/* ------------------------------ shared bits ------------------------------ */

/** Grows its width from 0 to `pct` once. With Reduce Motion it is drawn at full size. */
function Grow({ pct, style, children }: { pct: number; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const reduce = useReduceMotion();
  const target = Math.max(0, Math.min(100, pct));
  const w = useSharedValue(reduce ? target : 0);
  useEffect(() => {
    w.set(reduce ? target : withTiming(target, { duration: Motion.slow, reduceMotion: ReduceMotion.System }));
  }, [reduce, target, w]);
  const st = useAnimatedStyle(() => ({ width: `${w.get()}%` as DimensionValue }));
  return <Animated.View style={[style, st]}>{children}</Animated.View>;
}

/** A solid bar fill inside a track. */
const Fill = ({ pct, color, height = 12 }: { pct: number; color: string; height?: number }) => (
  <Grow pct={pct} style={{ height, borderRadius: height / 2, backgroundColor: color }} />
);

function Frame({ label, children, testID }: { label: string; children: ReactNode; testID?: string }) {
  const c = useTheme();
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{ gap: 10, padding: 12, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
      {children}
    </View>
  );
}

function Title({ text }: { text?: string }) {
  const c = useTheme();
  if (!text) return null;
  return <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{text}</Text>;
}

function Note({ text }: { text?: string }) {
  const c = useTheme();
  if (!text) return null;
  return <Text style={{ color: c.textSecondary, fontSize: 12.5, lineHeight: 17 }}>{text}</Text>;
}

function Tag({ text, color }: { text: string; color: string }) {
  return (
    <View style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radius.pill, borderWidth: 1, borderColor: color }}>
      <Text style={{ color, fontSize: 12, fontWeight: '800' }}>{text}</Text>
    </View>
  );
}

/* -------------------------------- CostBars -------------------------------- */

export type Bar = { label: string; value: number; note?: string };
export type CostBarsProps = {
  title?: string;
  /** '$' (or 'USD') puts the sign first; '%' and other units go after the number. */
  unit?: string;
  bars: Bar[];
  /** Highlight one bar: its index, or 'low' / 'high' for the smallest / largest value. */
  best?: number | 'low' | 'high';
  note?: string;
  accent?: string;
  testID?: string;
};

const bestIndex = (bars: Bar[], best: CostBarsProps['best']) => {
  if (best === undefined || !bars.length) return -1;
  if (typeof best === 'number') return best >= 0 && best < bars.length ? best : -1;
  const vals = bars.map((b) => b.value);
  return vals.indexOf(best === 'low' ? Math.min(...vals) : Math.max(...vals));
};

export function describeCostBars(p: CostBarsProps, t: TFn) {
  const bars = p.bars.filter((b) => b && finite(b.value));
  if (!bars.length) return '';
  const parts = [`${t('charts.chart')}: ${p.title ?? ''}.`, ...bars.map((b) => `${b.label}, ${fmt(b.value, p.unit)}.`)];
  const bi = bestIndex(bars, p.best);
  if (bi >= 0) parts.push(`${t('charts.best')}: ${bars[bi].label}.`);
  if (bars.length > 1) {
    const vals = bars.map((b) => b.value);
    const lo = vals.indexOf(Math.min(...vals));
    if (lo !== bi) parts.push(t('charts.lowest', { label: bars[lo].label }));
    parts.push(t('charts.highest', { label: bars[vals.indexOf(Math.max(...vals))].label }));
  }
  if (p.note) parts.push(p.note);
  return parts.join(' ').replace(/\s+/g, ' ');
}

/** Horizontal bars with labels and values; one bar can be highlighted as the best choice. */
export function CostBars(p: CostBarsProps) {
  const c = useTheme();
  const t = useT();
  const bars = p.bars.filter((b) => b && finite(b.value));
  if (!bars.length) return null;
  const max = Math.max(...bars.map((b) => Math.abs(b.value))) || 1;
  const bi = bestIndex(bars, p.best);
  const hi = p.accent ?? c.accent;
  return (
    <Frame label={describeCostBars({ ...p, bars }, t)} testID={p.testID}>
      <Title text={p.title} />
      {bars.map((b, i) => {
        const on = i === bi;
        return (
          <View key={i} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 }}>
              <Text style={{ color: c.text, fontSize: 14, fontWeight: on ? '700' : '400', flexShrink: 1, flexGrow: 1 }}>{b.label}</Text>
              {on ? <Tag text={t('charts.best')} color={hi} /> : null}
              <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>{fmt(b.value, p.unit)}</Text>
            </View>
            <View style={{ height: 12, borderRadius: 6, backgroundColor: c.backgroundSelected, overflow: 'hidden' }}>
              <Fill pct={Math.max(4, (Math.abs(b.value) / max) * 100)} color={on ? hi : bi >= 0 ? c.textSecondary : hi} />
            </View>
            <Note text={b.note} />
          </View>
        );
      })}
      <Note text={p.note} />
    </Frame>
  );
}

/* ------------------------------ PriceCompare ------------------------------ */

export type PriceItem = { label: string; low: number; high?: number; note?: string; estimate?: boolean };
export type PriceCompareProps = {
  title?: string;
  /** Two items read as before/after; more read as several sources. The lowest is highlighted. */
  items: PriceItem[];
  unit?: string;
  note?: string;
  /** Show "Save about $X" (most expensive low price minus the cheapest). Default true. */
  showSavings?: boolean;
  accent?: string;
  testID?: string;
};

const cleanItems = (items: PriceItem[]) =>
  items
    .filter((it) => it && finite(it.low))
    .map((it) => ({ ...it, high: finite(it.high) && it.high > it.low ? it.high : undefined }));

const priceText = (it: PriceItem, unit: string) => (it.high !== undefined ? `${fmt(it.low, unit)}–${fmt(it.high, unit)}` : fmt(it.low, unit));

const savingsOf = (items: PriceItem[]) => (items.length > 1 ? Math.max(...items.map((i) => i.low)) - Math.min(...items.map((i) => i.low)) : 0);

export function describePriceCompare(p: PriceCompareProps, t: TFn) {
  const unit = p.unit ?? '$';
  const items = cleanItems(p.items);
  if (!items.length) return '';
  const parts = [`${p.title ?? t('charts.prices')}.`];
  items.forEach((it) => parts.push(`${it.label}, ${priceText(it, unit)}${it.estimate ? ` (${t('charts.estimate')})` : ''}.`));
  if (items.length > 1) parts.push(t('charts.lowest', { label: items[items.map((i) => i.low).indexOf(Math.min(...items.map((i) => i.low)))].label }));
  const save = savingsOf(items);
  if (p.showSavings !== false && save > 0) parts.push(t('charts.saveAboutSpoken', { amount: fmt(save, unit) }));
  if (p.note) parts.push(p.note);
  return parts.join(' ');
}

/** Prices side by side (before/after, or several pharmacies or labs), cheapest highlighted, with "Save about $X". */
export function PriceCompare(p: PriceCompareProps) {
  const c = useTheme();
  const t = useT();
  const unit = p.unit ?? '$';
  const items = cleanItems(p.items);
  if (!items.length) return null;
  const max = Math.max(...items.map((i) => i.high ?? i.low)) || 1;
  const lows = items.map((i) => i.low);
  const cheapest = items.length > 1 ? lows.indexOf(Math.min(...lows)) : -1;
  const save = savingsOf(items);
  const hi = p.accent ?? c.strong;
  return (
    <Frame label={describePriceCompare(p, t)} testID={p.testID}>
      <Title text={p.title} />
      {items.map((it, i) => {
        const on = i === cheapest;
        const color = on ? hi : c.textSecondary;
        const top = it.high ?? it.low;
        return (
          <View key={i} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 }}>
              <Text style={{ color: c.text, fontSize: 14, fontWeight: on ? '700' : '400', flexShrink: 1, flexGrow: 1 }}>{it.label}</Text>
              {on ? <Tag text={t('charts.lowestTag')} color={hi} /> : null}
              <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>
                {priceText(it, unit)}
                {it.estimate ? <Text style={{ color: c.textSecondary, fontWeight: '400' }}> ({t('charts.estimate')})</Text> : null}
              </Text>
            </View>
            {/* Solid up to the low price; a lighter stripe from low to high when there's a range. */}
            <View style={{ height: 12, borderRadius: 6, backgroundColor: c.backgroundSelected, overflow: 'hidden' }}>
              <Grow pct={Math.max(4, (top / max) * 100)} style={{ height: 12, flexDirection: 'row', borderRadius: 6, overflow: 'hidden' }}>
                <View style={{ flex: Math.max(it.low, top * 0.04), backgroundColor: color }} />
                {it.high !== undefined ? <View style={{ flex: it.high - it.low, backgroundColor: color, opacity: 0.4 }} /> : null}
              </Grow>
            </View>
            <Note text={it.note} />
          </View>
        );
      })}
      {p.showSavings !== false && save > 0 ? <Text style={{ color: hi, fontSize: 16, fontWeight: '800' }}>{t('charts.saveAbout', { amount: fmt(save, unit) })}</Text> : null}
      <Note text={p.note} />
    </Frame>
  );
}

/* ------------------------------- RangeGauge ------------------------------- */

export type RangeGaugeProps = {
  /** e.g. "Your A1c". Never put a disease name here or in the note. */
  title?: string;
  value: number;
  unit?: string;
  /** The usual (reference) range from the person's lab report or our checked table. */
  usual: [number, number];
  /** Scale ends; default is a little past the usual range and the value. */
  min?: number;
  max?: number;
  /** Where the range came from, e.g. "your lab report". */
  source?: string;
  /** True when the range came from the AI's answer, not our data or the lab: adds a caution line. */
  fromAnswer?: boolean;
  testID?: string;
};

type Position = 'below' | 'in' | 'above';
const positionOf = (v: number, [lo, hi]: [number, number]): Position => (v < lo ? 'below' : v > hi ? 'above' : 'in');
const POS_KEY = { below: 'charts.belowRange', in: 'charts.inRange', above: 'charts.aboveRange' } as const;

const validRange = (p: RangeGaugeProps) => finite(p.value) && Array.isArray(p.usual) && finite(p.usual[0]) && finite(p.usual[1]) && p.usual[1] > p.usual[0];

export function describeRange(p: RangeGaugeProps, t: TFn) {
  if (!validRange(p)) return '';
  const [lo, hi] = p.usual;
  return [
    p.title ? `${p.title}.` : '',
    t('charts.yourValueSpoken', { value: fmt(p.value, p.unit) }),
    t('charts.usualRangeSpoken', { low: fmt(lo, p.unit), high: fmt(hi, p.unit) }),
    `${t(POS_KEY[positionOf(p.value, p.usual)])}.`,
    p.fromAnswer ? t('charts.fromAnswer') : '',
    t('charts.rangesVary'),
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Where the person's value sits against the usual range: three bands (below, usual, above) and a dot.
 * Wording is only "in / below / above the usual range" plus "Ranges vary by lab": no disease names.
 */
export function RangeGauge(p: RangeGaugeProps) {
  const c = useTheme();
  const t = useT();
  if (!validRange(p)) return null;
  const [lo, hi] = p.usual;
  const pad = (hi - lo) * 0.6;
  const floor = Math.min(lo - pad, p.value - pad * 0.25);
  const min = finite(p.min) ? Math.min(p.min, p.value) : lo >= 0 && p.value >= 0 ? Math.max(0, floor) : floor;
  const max = finite(p.max) ? Math.max(p.max, p.value) : Math.max(hi + pad, p.value + pad * 0.25);
  const span = max - min || 1;
  const pct = (v: number) => ((v - min) / span) * 100;
  const pos = positionOf(p.value, p.usual);
  const dot = Math.max(0, Math.min(100, pct(p.value)));
  return (
    <Frame label={describeRange(p, t)} testID={p.testID}>
      <Title text={p.title} />
      <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{t('charts.yourValue', { value: fmt(p.value, p.unit) })}</Text>
      <Text style={{ color: pos === 'in' ? c.strong : c.modest, fontSize: 14, fontWeight: '700' }}>{t(POS_KEY[pos])}</Text>
      <View style={{ height: 28, justifyContent: 'center' }}>
        <View style={{ height: 12, borderRadius: 6, overflow: 'hidden', flexDirection: 'row' }}>
          <View style={{ width: `${pct(lo)}%`, backgroundColor: c.modestBg }} />
          <View style={{ width: `${pct(hi) - pct(lo)}%`, backgroundColor: c.strong }} />
          <View style={{ flex: 1, backgroundColor: c.modestBg }} />
        </View>
        <View
          style={{
            position: 'absolute',
            left: `${dot}%`,
            marginStart: -12,
            width: 24,
            height: 24,
            borderRadius: 12,
            backgroundColor: c.text,
            borderWidth: 4,
            borderColor: c.glassFillOpaque,
          }}
        />
      </View>
      {/* The usual range's ends, lined up under the green band. */}
      <View style={{ flexDirection: 'row' }}>
        <View style={{ width: `${pct(lo)}%` }} />
        <Text style={{ color: c.textSecondary, fontSize: 12.5 }}>{fmt(lo, p.unit)}</Text>
        <View style={{ flex: 1 }} />
        <Text style={{ color: c.textSecondary, fontSize: 12.5 }}>{fmt(hi, p.unit)}</Text>
        <View style={{ width: `${100 - pct(hi)}%` }} />
      </View>
      <Text style={{ color: c.text, fontSize: 14 }}>{t('charts.usualRange', { range: `${fmt(lo, p.unit)}–${fmt(hi, p.unit)}` })}</Text>
      {p.fromAnswer ? <Note text={t('charts.fromAnswer')} /> : null}
      <Note text={t('charts.rangesVary')} />
      {p.source ? <Note text={t('charts.source', { source: p.source })} /> : null}
    </Frame>
  );
}

/* -------------------------------- StepFlow -------------------------------- */

export type StepFlowProps = {
  title?: string;
  steps: string[];
  accent?: string;
  /** Draw a step's text yourself (markdown uses this for **bold** and links). Default: plain text. */
  renderStep?: (text: string, index: number) => ReactNode;
  testID?: string;
};

export function describeSteps(steps: string[], t: TFn, title?: string) {
  const n = steps.length;
  return [title ? `${title}.` : '', t('charts.steps', { count: n }), ...steps.map((s, i) => t('charts.stepOf', { n: i + 1, count: n, text: plainText(s) }))]
    .filter(Boolean)
    .join(' ');
}

/** Numbered steps, top to bottom. */
export function StepFlow(p: StepFlowProps) {
  const c = useTheme();
  const t = useT();
  const steps = p.steps.map((s) => s.trim()).filter(Boolean);
  if (!steps.length) return null;
  const acc = p.accent ?? c.primary;
  const onAcc = p.accent ? c.glassFillOpaque : c.onPrimary;
  return (
    <View testID={p.testID} accessible accessibilityRole="image" accessibilityLabel={describeSteps(steps, t, p.title)} style={{ gap: 0 }}>
      {p.title ? <View style={{ marginBottom: 8 }}><Title text={p.title} /></View> : null}
      {steps.map((s, i) => (
        <Fragment key={i}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
            <View style={{ minWidth: 28, minHeight: 28, borderRadius: 14, paddingHorizontal: 4, backgroundColor: acc, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: onAcc, fontWeight: '800', fontSize: 14 }}>{i + 1}</Text>
            </View>
            <View style={{ flex: 1 }}>{p.renderStep ? p.renderStep(s, i) : <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>{s}</Text>}</View>
          </View>
          {i < steps.length - 1 ? (
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ alignItems: 'center' }}>
              <View style={{ width: 2, height: 12, backgroundColor: acc, opacity: 0.7 }} />
            </View>
          ) : null}
        </Fragment>
      ))}
    </View>
  );
}

/* -------------------------------- Timeline -------------------------------- */

export type TimelineItem = { when: string; what: string };
export type TimelineProps = { title?: string; items: TimelineItem[]; accent?: string; testID?: string };

export function describeTimeline(p: TimelineProps, t: TFn) {
  const items = p.items.filter((it) => it && it.what);
  return [p.title ? `${p.title}.` : '', t('charts.timeline', { count: items.length }), ...items.map((it) => `${plainText(it.when)}: ${plainText(it.what)}.`)]
    .filter(Boolean)
    .join(' ');
}

/** Dated points down a line: a time column ("Today", "1–3 days") and what happens. */
export function Timeline(p: TimelineProps) {
  const c = useTheme();
  const t = useT();
  const items = p.items.filter((it) => it && it.what);
  if (!items.length) return null;
  const acc = p.accent ?? c.accent;
  return (
    <Frame label={describeTimeline({ ...p, items }, t)} testID={p.testID}>
      <Title text={p.title} />
      {items.map((it, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ width: 14, alignItems: 'center' }}>
            <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: acc, marginTop: 4 }} />
            {i < items.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: acc, opacity: 0.5, marginTop: 2 }} /> : null}
          </View>
          <View style={{ flex: 1, gap: 2, paddingBottom: i < items.length - 1 ? 8 : 0 }}>
            <Text style={{ color: acc, fontSize: 13.5, fontWeight: '800' }}>{plainText(it.when)}</Text>
            <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>{plainText(it.what)}</Text>
          </View>
        </View>
      ))}
    </Frame>
  );
}

/* ------------------- parse the JSON the AI writes in chat ------------------- */

const jsonIn = (body: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined);
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const n = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/[$,%\s]/g, '')) : NaN);

/** ```chart {"title","unit","bars":[{"label","value","note"}],"best":"low"|"high"|index,"note"} */
export function parseChart(body: string): CostBarsProps | null {
  const j = jsonIn(body);
  if (!j) return null;
  const bars = arr(j.bars).map((b) => ({ label: str(b.label) ?? '', value: n(b.value), note: str(b.note) })).filter((b) => finite(b.value));
  if (!bars.length) return null;
  const best = j.best === 'low' || j.best === 'high' ? j.best : typeof j.best === 'number' ? j.best : undefined;
  return { title: str(j.title), unit: str(j.unit), bars, best, note: str(j.note) };
}

/**
 * ```compare (alias ```prices)
 *   {"title","unit","items":[{"label","low","high","note","estimate"}],"note"}
 *   or before/after: {"title","before":{"label","value"},"after":{"label","value"}}
 */
export function parseCompare(body: string): PriceCompareProps | null {
  const j = jsonIn(body);
  if (!j) return null;
  let items: PriceItem[] = arr(j.items).map((it) => ({
    label: str(it.label) ?? '',
    low: n(it.low ?? it.price ?? it.value),
    high: it.high === undefined ? undefined : n(it.high),
    note: str(it.note),
    estimate: it.estimate === true,
  }));
  const ba = [j.before, j.after].filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
  if (!items.length && ba.length) items = ba.map((x) => ({ label: str(x.label) ?? '', low: n(x.value ?? x.price ?? x.low) }));
  items = items.filter((it) => finite(it.low));
  if (!items.length) return null;
  return { title: str(j.title), unit: str(j.unit), items, note: str(j.note) };
}

/** ```range {"title","value","unit","usual":[low,high],"source"} (model-given ranges are marked "from the answer"; the app's own, from src/data/ranges.ts or the report, carry "from":"app-ranges"). */
export function parseRange(body: string): RangeGaugeProps | null {
  const j = jsonIn(body);
  if (!j || !Array.isArray(j.usual) || j.usual.length < 2) return null;
  const p: RangeGaugeProps = { title: str(j.title), value: n(j.value), unit: str(j.unit), usual: [n(j.usual[0]), n(j.usual[1])], source: str(j.source), fromAnswer: j.from !== 'app-ranges' };
  return validRange(p) ? p : null;
}

/** ```timeline {"title","steps":[{"when","what"}]} (also accepts "items"). */
export function parseTimeline(body: string): TimelineProps | null {
  const j = jsonIn(body);
  if (!j) return null;
  const items = arr(j.steps ?? j.items).map((s) => ({ when: str(s.when) ?? '', what: str(s.what) ?? '' })).filter((s) => s.what);
  return items.length ? { title: str(j.title), items } : null;
}

/** ```flow: one step per line, or "a -> b -> c". */
export const parseFlow = (body: string) =>
  body
    .split(/\n|->|→/)
    .map((s) => s.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim())
    .filter(Boolean);
