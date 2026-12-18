import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { openRecord } from '@/lib/graph-ui/data';
import { dayTime, fmtNum, trendOfSeries } from '@/lib/graph-ui/pure';
import { useGraph } from '@/lib/graph-ui/use-graph';
import type { Series, SeriesPoint } from '@/lib/pocket-graph/core/query';

import { useGraphWords } from './words';

const H = 150;
const PAD = 16;
const DOT = 14;

/** "A1c went up: 6.1 on Mar 4, 2023, now 7.2 on Jun 2, 2024. 2 of 5 were outside the usual range." */
export function useTrendSummary(series: Series, name: string): string {
  const t = useT();
  const w = useGraphWords();
  const tr = trendOfSeries(series);
  const val = (p: SeriesPoint) => `${fmtNum(p.value)}${p.unit ? ` ${p.unit}` : ''}`;
  const parts: string[] = [];
  if (tr) {
    const dir = t(tr.dir === 'up' ? 'graphui.trendUp' : tr.dir === 'down' ? 'graphui.trendDown' : 'graphui.trendSteady');
    parts.push(t('graphui.trendLine', { name, dir, from: val(tr.first), fromDate: w.day(tr.first.day), to: val(tr.last), toDate: w.day(tr.last.day) }));
  } else if (series.last) parts.push(t('graphui.trendOne', { name, value: val(series.last), date: w.day(series.last.day) }));
  if (series.outOfRange) parts.push(t('graphui.trendOut', { count: series.outOfRange, n: series.n }));
  return parts.join(' ');
}

/**
 * A small line chart of one series, oldest left, spaced by time, with the usual range shaded when known.
 * Each dot is a button that opens its lab report (or record). A dot outside the usual range is hollow, so it
 * doesn't rely on color. Drawn with Views (no SVG dependency), static (nothing to turn off for Reduce Motion).
 * The one-line summary under it says the same thing in words.
 */
export function TrendLine({ series, range, name, field, testID }: { series: Series; range?: [number, number] | null; name: string; field?: string; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const w = useGraphWords();
  const { q, ask } = useGraph();
  const [width, setWidth] = useState(0);
  const summary = useTrendSummary(series, name);
  const pts = series.points;
  if (pts.length < 2) return summary ? <Text style={[Type.subheadline, { color: c.text }]}>{summary}</Text> : null;

  const vals = pts.map((p) => p.value);
  let lo = Math.min(...vals, ...(range ? [range[0]] : []));
  let hi = Math.max(...vals, ...(range ? [range[1]] : []));
  if (hi === lo) {
    hi += 1;
    lo -= 1;
  }
  const pad = (hi - lo) * 0.12;
  lo -= pad;
  hi += pad;
  const times = pts.map((p) => dayTime(p.day));
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  const innerW = Math.max(1, width - PAD * 2);
  const x = (tm: number) => PAD + (t1 === t0 ? innerW / 2 : ((tm - t0) / (t1 - t0)) * innerW);
  const y = (v: number) => PAD + (1 - (v - lo) / (hi - lo)) * (H - PAD * 2);
  const xy = pts.map((p, i) => ({ x: x(times[i]), y: y(p.value), p }));
  const val = (p: SeriesPoint) => `${fmtNum(p.value)}${p.unit ? ` ${p.unit}` : ''}`;
  const open = async (p: SeriesPoint) => {
    const n = await q.node(p.record, ask);
    if (n) openRecord(n);
  };
  const band = range ? t('graphui.trendBand', { low: fmtNum(range[0]), high: fmtNum(range[1]) }) : '';

  return (
    <View testID={testID} style={{ gap: 8 }}>
      {field === 'systolic' ? <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('graphui.trendTop')}</Text> : null}
      <View
        style={{ padding: 8, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}
        accessibilityLabel={t('graphui.trendChartA11y', { name, points: pts.map((p) => t('graphui.trendDot', { value: val(p), date: w.day(p.day) })).join(', ') })}>
        <View style={{ height: H }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          {width > 0 ? (
            <>
              {range ? (
                <View
                  importantForAccessibility="no"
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
                return (
                  <View
                    key={`l${i}`}
                    importantForAccessibility="no"
                    style={{
                      position: 'absolute',
                      left: (a.x + b.x) / 2 - len / 2,
                      top: (a.y + b.y) / 2 - 1.5,
                      width: len,
                      height: 3,
                      borderRadius: 1.5,
                      backgroundColor: c.labs,
                      transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
                    }}
                  />
                );
              })}
              {xy.map((d, i) => {
                const out = d.p.outOfRange === true;
                const label = t('graphui.trendDot', { value: val(d.p), date: w.day(d.p.day) });
                return (
                  <Pressable
                    key={`d${i}`}
                    testID={`trend-dot-${i}`}
                    accessibilityRole="button"
                    accessibilityLabel={out ? `${label}. ${t('graphui.nowOut')}` : label}
                    accessibilityHint={t('graphui.trendDotHint')}
                    onPress={() => void open(d.p)}
                    hitSlop={15}
                    style={({ pressed }) => ({
                      position: 'absolute',
                      left: d.x - DOT / 2,
                      top: d.y - DOT / 2,
                      width: DOT,
                      height: DOT,
                      borderRadius: DOT / 2,
                      backgroundColor: out ? c.glassFillOpaque : c.labs,
                      borderWidth: out ? 3 : 2,
                      borderColor: out ? c.modest : c.glassFillOpaque,
                      opacity: pressed ? 0.6 : 1,
                    })}
                  />
                );
              })}
              <Text
                importantForAccessibility="no"
                accessibilityElementsHidden
                style={[
                  Type.caption1,
                  {
                    position: 'absolute',
                    color: c.text,
                    fontWeight: '800',
                    top: Math.max(0, Math.min(H - 16, xy[xy.length - 1].y - 24)),
                    right: Math.max(0, width - xy[xy.length - 1].x - 8),
                  },
                ]}>
                {fmtNum(pts[pts.length - 1].value)}
              </Text>
            </>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Text style={[Type.caption1, { color: c.textSecondary }]}>{w.day(pts[0].day)}</Text>
          <Text style={[Type.caption1, { color: c.textSecondary }]}>{w.day(pts[pts.length - 1].day)}</Text>
        </View>
      </View>
      {summary ? <Text style={[Type.subheadline, { color: c.text }]}>{summary}</Text> : null}
      {band ? <Text style={[Type.caption1, { color: c.textSecondary }]}>{band}</Text> : null}
    </View>
  );
}
