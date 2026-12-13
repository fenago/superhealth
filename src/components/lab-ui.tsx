import { useState } from 'react';
import { Text, View } from 'react-native';

import { Radius, Type } from '@/constants/theme';
import { LAB_CATEGORIES } from '@/data/lab-catalog';
import { useTheme } from '@/hooks/use-theme';
import { translateOr, useT, type MessageKey, type TFn } from '@/i18n';
import { useLang, type Lang } from '@/lib/i18n';
import { positionWord, trendOf, usualRange, type LabPoint, type LabSeries } from '@/lib/lab-store';

/**
 * Lab results UI shared by "Your lab results" and one test's history: a trend line chart with the
 * usual range shaded, and plain-word trend lines. Drawn with Views (no SVG dependency). Static, so
 * there is nothing to turn off for Reduce Motion. Every chart reads its numbers out loud.
 */

const LOCALE: Record<Lang, string> = { en: 'en-US', es: 'es-US', ht: 'fr-HT' };

/** "Mar 4, 2021" in the person's language. */
export function dateText(iso: string | null, lang: Lang, t: TFn): string {
  if (!iso) return t('labres.resNoDate');
  const d = new Date(`${iso}T12:00:00`);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(LOCALE[lang], { month: 'short', day: 'numeric', year: 'numeric' });
}

export const valueText = (p: LabPoint) => `${p.text}${p.unit ? ` ${p.unit}` : ''}`;

/** "Rising: 112 on Mar 4, 2021, now 131 on Jun 2, 2024." plus where the newest one sits. Empty when there is no trend. */
export function trendWords(s: LabSeries, t: TFn, lang: Lang): string[] {
  const tr = trendOf(s);
  const out: string[] = [];
  if (tr) {
    const dir = t(tr.dir === 'up' ? 'labres.resUp' : tr.dir === 'down' ? 'labres.resDown' : 'labres.resSteady');
    out.push(t('labres.resTrend', { dir, from: valueText(tr.first), fromDate: dateText(tr.first.date, lang, t), to: valueText(tr.last), toDate: dateText(tr.last.date, lang, t) }));
  }
  const r = usualRange(s.key, s.latest);
  if (r && s.latest.value != null) {
    const pos = positionWord(s.latest.value, r);
    out.push(t(pos === 'in' ? 'labres.resNowIn' : pos === 'above' ? 'labres.resNowAbove' : 'labres.resNowBelow'));
  }
  return out;
}

/** A small arrow for the trend direction (decorative; the words carry the meaning). */
export function TrendBadge({ s }: { s: LabSeries }) {
  const c = useTheme();
  const t = useT();
  const tr = trendOf(s);
  if (!tr) return null;
  const label = t(tr.dir === 'up' ? 'labres.resUp' : tr.dir === 'down' ? 'labres.resDown' : 'labres.resSteady');
  const arrow = tr.dir === 'up' ? '↗' : tr.dir === 'down' ? '↘' : '→';
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radius.pill, borderWidth: 1, borderColor: c.glassStroke }}
      accessibilityLabel={label}>
      <Text style={{ color: c.text, fontSize: 13, fontWeight: '800' }} importantForAccessibility="no">
        {arrow}
      </Text>
      <Text style={{ color: c.text, fontSize: 13, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

const H = 150;
const PAD = 14;

/** Line chart of one test over time, oldest left. Dates are spaced by time, the usual range is a shaded band. */
export function TrendChart({ s, testID }: { s: LabSeries; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [w, setW] = useState(0);
  const pts = s.points.filter((p) => p.value != null && p.date);
  if (pts.length < 2) return null;
  const range = usualRange(s.key, s.latest);
  const vals = pts.map((p) => p.value!);
  let lo = Math.min(...vals, ...(range ? [range[0]] : []));
  let hi = Math.max(...vals, ...(range ? [range[1]] : []));
  if (hi === lo) {
    hi += 1;
    lo -= 1;
  }
  const padV = (hi - lo) * 0.12;
  lo -= padV;
  hi += padV;
  const times = pts.map((p) => new Date(`${p.date}T12:00:00`).getTime());
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  const innerW = Math.max(1, w - PAD * 2);
  const x = (tm: number) => PAD + (t1 === t0 ? innerW / 2 : ((tm - t0) / (t1 - t0)) * innerW);
  const y = (v: number) => PAD + (1 - (v - lo) / (hi - lo)) * (H - PAD * 2);
  const xy = pts.map((p, i) => ({ x: x(times[i]), y: y(p.value!), p }));
  const spoken = [
    t('labres.chartLabel', {
      name: s.name || s.key,
      points: pts.map((p) => t('labres.chartPoint', { value: valueText(p), date: dateText(p.date, lang, t) })).join(', '),
    }),
    range ? t('labres.chartBand', { low: String(range[0]), high: String(range[1]) }) : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel={spoken}
      style={{ gap: 6, padding: 10, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
      <View style={{ height: H }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {w > 0 ? (
          <>
            {range ? (
              <View
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: Math.max(0, y(range[1])),
                  height: Math.max(2, Math.min(H, y(range[0])) - Math.max(0, y(range[1]))),
                  backgroundColor: c.strongBg,
                  borderRadius: 4,
                }}
              />
            ) : null}
            {xy.slice(1).map((b, i) => {
              const a = xy[i];
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const len = Math.sqrt(dx * dx + dy * dy);
              const ang = Math.atan2(dy, dx);
              return (
                <View
                  key={`l${i}`}
                  style={{
                    position: 'absolute',
                    left: (a.x + b.x) / 2 - len / 2,
                    top: (a.y + b.y) / 2 - 1.5,
                    width: len,
                    height: 3,
                    borderRadius: 1.5,
                    backgroundColor: c.primary,
                    transform: [{ rotate: `${ang}rad` }],
                  }}
                />
              );
            })}
            {xy.map((d, i) => {
              const r = usualRange(s.key, d.p);
              const out = r && positionWord(d.p.value!, r) !== 'in';
              return (
                <View
                  key={`d${i}`}
                  style={{
                    position: 'absolute',
                    left: d.x - 6,
                    top: d.y - 6,
                    width: 12,
                    height: 12,
                    borderRadius: 6,
                    backgroundColor: out ? c.modest : c.text,
                    borderWidth: 2,
                    borderColor: c.glassFillOpaque,
                  }}
                />
              );
            })}
            {/* The newest value, labelled next to its dot. */}
            <Text
              style={[
                Type.caption1,
                {
                  position: 'absolute',
                  color: c.text,
                  fontWeight: '800',
                  top: Math.max(0, Math.min(H - 16, xy[xy.length - 1].y - 22)),
                  right: Math.max(0, w - xy[xy.length - 1].x - 8),
                },
              ]}>
              {pts[pts.length - 1].text}
            </Text>
          </>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={[Type.caption1, { color: c.textSecondary }]}>{dateText(pts[0].date, lang, t)}</Text>
        <Text style={[Type.caption1, { color: c.textSecondary }]}>{dateText(pts[pts.length - 1].date, lang, t)}</Text>
      </View>
      {range ? <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('labres.chartBand', { low: String(range[0]), high: String(range[1]) })}</Text> : null}
    </View>
  );
}

/** Panel to group a test under: the one printed on the report, else one for the tests the app knows. */
const KNOWN_PANEL: Record<string, MessageKey> = {
  a1c: 'labres.p_sugar',
  glu: 'labres.p_sugar',
  ldl: 'labres.p_lipids',
  hdl: 'labres.p_lipids',
  tg: 'labres.p_lipids',
  chol: 'labres.p_lipids',
  apob: 'labres.p_lipids',
  lpa: 'labres.p_lipids',
  egfr: 'labres.p_kidney',
  k: 'labres.p_kidney',
  na: 'labres.p_kidney',
  tsh: 'labres.p_thyroid',
  vitd: 'labres.p_vitamins',
  b12: 'labres.p_vitamins',
  hgb: 'labres.p_blood',
  crp: 'labres.p_heart',
  cac: 'labres.p_heart',
  sbp: 'labres.p_heart',
  dbp: 'labres.p_heart',
  tt: 'labres.p_hormones',
  psa: 'labres.p_hormones',
};
export const panelOf = (s: LabSeries, t: TFn) => s.panel || (KNOWN_PANEL[s.key] ? t(KNOWN_PANEL[s.key]) : t('labres.p_other'));

/** The group a test sits in on "Your lab results": the catalog's category when known, else its panel. */
export function categoryOf(s: LabSeries, t: TFn, lang: Lang): { label: string; order: number } {
  if (!s.test) return { label: panelOf(s, t), order: 100 };
  const slug = s.test.category.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return { label: translateOr(`labres.cat_${slug}`, lang, s.test.category), order: LAB_CATEGORIES.indexOf(s.test.category) };
}

/** The display name: as printed, else the app's name for a test it knows, else the key. */
export function seriesName(s: LabSeries, t: TFn, lang: Lang): string {
  if (s.name) return s.name;
  const k = `labs.r_${s.key}`;
  return translateOr(k, lang, s.key.replace(/^x:/, '').toUpperCase());
}

/** A compact "where the newest value sits" bar for lists. The full RangeGauge is on the test's own page. */
export function MiniRange({ s }: { s: LabSeries }) {
  const c = useTheme();
  const t = useT();
  const r = usualRange(s.key, s.latest);
  const v = s.latest.value;
  if (!r || v == null) return null;
  const [lo, hi] = r;
  const pad = (hi - lo) * 0.6;
  const floor = Math.min(lo - pad, v - pad * 0.25);
  const min = lo >= 0 && v >= 0 ? Math.max(0, floor) : floor;
  const max = Math.max(hi + pad, v + pad * 0.25);
  const pct = (x: number) => Math.max(0, Math.min(100, ((x - min) / (max - min || 1)) * 100));
  const pos = positionWord(v, r);
  const label = `${t(pos === 'in' ? 'labres.resNowIn' : pos === 'above' ? 'labres.resNowAbove' : 'labres.resNowBelow')} ${t('labres.resRange', { range: `${lo}–${hi}` })}`;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ height: 18, justifyContent: 'center' }}>
      <View style={{ height: 8, borderRadius: 4, overflow: 'hidden', flexDirection: 'row' }}>
        <View style={{ width: `${pct(lo)}%`, backgroundColor: c.modestBg }} />
        <View style={{ width: `${pct(hi) - pct(lo)}%`, backgroundColor: c.strong }} />
        <View style={{ flex: 1, backgroundColor: c.modestBg }} />
      </View>
      <View
        style={{
          position: 'absolute',
          left: `${pct(v)}%`,
          marginLeft: -8,
          width: 16,
          height: 16,
          borderRadius: 8,
          backgroundColor: pos === 'in' ? c.text : c.modest,
          borderWidth: 3,
          borderColor: c.glassFillOpaque,
        }}
      />
    </View>
  );
}
