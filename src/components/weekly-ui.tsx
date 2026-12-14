import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';

import { Icon } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { Colors } from '@/constants/theme';
import { useT, type MessageKey, type Vars } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { fmtDate, reviewText, useWeekly } from '@/lib/weekly-run';
import { careTeamOf } from '@/lib/care-team';
import { stillToDo, type Action, type Spark } from '@/lib/weekly-review';
import { useYou } from '@/lib/you';

/** The review's next steps, minus the ones already done since it was made. */
export function useLiveActions(actions: Action[] | undefined): Action[] {
  const { data } = useYou('me');
  const team = careTeamOf(data);
  return stillToDo(actions ?? [], { hasDoctor: team.some((m) => m.kind !== 'pharmacy'), hasPharmacy: team.some((m) => m.kind === 'pharmacy') });
}

/** Translate review lines in the person's language (dates and test names filled in). */
export function useReviewT() {
  const { lang } = useLang();
  return useCallback((key: MessageKey, vars: Vars = {}) => reviewText(key, vars, lang), [lang]);
}

const PROMISE_COLOR: Record<Action['promise'], string> = {
  doctor: Colors.dark.doctor,
  medicine: Colors.dark.medicine,
  labs: Colors.dark.labs,
  foundation: '#F7D98E',
};
export const promiseColor = (p: Action['promise']) => PROMISE_COLOR[p];

/** A white pill button on the scene (the one main action of a card). */
export function ScenePill({ label, onPress, a11y, testID, strong = true }: { label: string; onPress: () => void; a11y?: string; testID?: string; strong?: boolean }) {
  return (
    <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={a11y ?? label} haptic="selection" onPress={onPress} style={{ alignSelf: 'flex-start' }}>
      <View
        style={{
          minHeight: 44,
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderRadius: 999,
          justifyContent: 'center',
          backgroundColor: strong ? '#FFFFFF' : 'rgba(255,255,255,0.16)',
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.5)',
        }}>
        <Text style={{ color: strong ? '#1B2033' : OnScene.text, fontSize: 16, fontWeight: '700' }}>{label}</Text>
      </View>
    </PressableScale>
  );
}

/**
 * Home's "Your week in health": the big number and the top next step. Shown for two weeks after a
 * review is made. Never shows a private result (the engine keeps those out of the highlight and actions).
 */
export function WeekCard() {
  const t = useT();
  const rt = useReviewT();
  const { latest, recent } = useWeekly('me');
  const live = useLiveActions(latest?.review.actions);
  if (!latest || !recent) return null;
  const r = latest.review;
  const top = live[0];
  const label = t(r.highlight.key);
  const action = top ? rt(top.key, top.vars) : '';
  return (
    <Frost radius={22} style={{ padding: 16, gap: 10 }}>
      <PressableScale
        testID="home-week"
        accessibilityRole="button"
        accessibilityLabel={t('weekly.cardA11y', { value: r.highlight.value, label, action: action || t('weekly.cardOpen') })}
        accessibilityHint={t('weekly.cardOpen')}
        haptic="selection"
        onPress={() => router.push('/tools/week-review' as never)}
        style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon sf="calendar.badge.checkmark" size={18} color={OnScene.text} />
          <Text style={{ flex: 1, color: OnScene.text, fontSize: 17, fontWeight: '700', ...sceneShadow }}>{t('weekly.title')}</Text>
          {!latest.seenAt ? (
            <View style={{ borderRadius: 999, paddingVertical: 2, paddingHorizontal: 8, backgroundColor: '#FFFFFF' }}>
              <Text style={{ color: '#1B2033', fontSize: 12, fontWeight: '700' }}>{t('weekly.newBadge')}</Text>
            </View>
          ) : null}
          <Icon sf="chevron.right" size={14} color={OnScene.soft} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ color: OnScene.text, fontSize: 34, fontWeight: '700', letterSpacing: -0.5, ...sceneShadow }}>{r.highlight.value}</Text>
          <Text style={{ color: OnScene.soft, fontSize: 16, flexShrink: 1, ...sceneShadow }}>{label}</Text>
        </View>
        {action ? <Text style={{ color: OnScene.soft, fontSize: 15, ...sceneShadow }}>{t('weekly.cardNext', { action })}</Text> : null}
      </PressableScale>
      {top ? <ScenePill testID="home-week-action" label={rt(top.button, top.vars)} a11y={`${rt(top.button, top.vars)}: ${action}`} onPress={() => router.push(top.route as never)} /> : null}
    </Frost>
  );
}

/**
 * A small line chart drawn with plain views (no SVG): the usual range as a soft band, the values as
 * dots joined by lines, the newest dot larger. VoiceOver reads the values and the range.
 */
export function Sparkline({ s, height = 64 }: { s: Spark; height?: number }) {
  const t = useT();
  const { lang } = useLang();
  const [w, setW] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setW(Math.round(e.nativeEvent.layout.width));
  const vals = s.points.map((p) => p.value);
  const lo = Math.min(...vals, ...(s.range ? [s.range[0]] : []));
  const hi = Math.max(...vals, ...(s.range ? [s.range[1]] : []));
  const pad = (hi - lo) * 0.12 || 1;
  const min = lo - pad;
  const max = hi + pad;
  const dot = 8;
  const y = (v: number) => height - ((v - min) / (max - min)) * height;
  const n = s.points.length;
  const x = (i: number) => (n === 1 ? w / 2 : dot / 2 + (i * (w - dot)) / (n - 1));
  const color = s.dir === 'steady' ? '#9DF0BE' : '#F7D98E';
  const unit = s.unit ? ` ${s.unit}` : '';
  const values = s.points.map((p) => `${p.text || p.value}${unit} (${fmtDate(p.date, lang, { month: 'short', year: 'numeric' })})`).join(', ');
  const dir = t(s.dir === 'up' ? 'weekly.dirUp' : s.dir === 'down' ? 'weekly.dirDown' : 'weekly.dirSteady');
  const label = `${t('weekly.sparkA11y', { name: s.name, dir, values })}${s.range ? ` ${t('weekly.sparkRange', { low: s.range[0], high: s.range[1] })}` : ''}`;
  const first = s.points[0];
  const last = s.points[n - 1];
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <Text style={{ flex: 1, color: OnScene.text, fontSize: 16, fontWeight: '700', ...sceneShadow }} numberOfLines={1}>
          {s.name}
        </Text>
        {s.sensitive ? <Text style={{ color: OnScene.faint, fontSize: 12, fontWeight: '600' }}>{t('weekly.privateTag')}</Text> : null}
        <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '700', ...sceneShadow }}>
          {last.text || last.value}
          {unit}
        </Text>
      </View>
      <View onLayout={onLayout} style={{ height, position: 'relative' }}>
        {w > 0 ? (
          <>
            {s.range ? (
              <View
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: y(s.range[1]),
                  height: Math.max(2, y(s.range[0]) - y(s.range[1])),
                  backgroundColor: 'rgba(157,240,190,0.16)',
                  borderRadius: 6,
                }}
              />
            ) : null}
            {s.points.slice(1).map((p, i) => {
              const x1 = x(i);
              const y1 = y(s.points[i].value);
              const x2 = x(i + 1);
              const y2 = y(p.value);
              const len = Math.hypot(x2 - x1, y2 - y1);
              const ang = Math.atan2(y2 - y1, x2 - x1);
              return (
                <View
                  key={`l${i}`}
                  style={{ position: 'absolute', left: (x1 + x2) / 2 - len / 2, top: (y1 + y2) / 2 - 1, width: len, height: 2, backgroundColor: color, opacity: 0.85, transform: [{ rotate: `${ang}rad` }] }}
                />
              );
            })}
            {s.points.map((p, i) => {
              const big = i === n - 1;
              const d = big ? dot + 4 : dot;
              return (
                <View
                  key={`d${i}`}
                  style={{ position: 'absolute', left: x(i) - d / 2, top: y(p.value) - d / 2, width: d, height: d, borderRadius: d / 2, backgroundColor: big ? '#FFFFFF' : color, borderWidth: big ? 2 : 0, borderColor: color }}
                />
              );
            })}
          </>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: OnScene.faint, fontSize: 12 }}>{fmtDate(first.date, lang, { month: 'short', year: 'numeric' })}</Text>
        {s.range ? <Text style={{ color: OnScene.faint, fontSize: 12 }}>{t('weekly.sparkRange', { low: s.range[0], high: s.range[1] })}</Text> : null}
        <Text style={{ color: OnScene.faint, fontSize: 12 }}>{fmtDate(last.date, lang, { month: 'short', year: 'numeric' })}</Text>
      </View>
    </View>
  );
}
