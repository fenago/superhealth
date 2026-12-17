import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/calm';
import { GlassCard, PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useTheme } from '@/hooks/use-theme';
import { useT, type TFn } from '@/i18n';
import { fmtDate } from '@/lib/format';
import { announce, success } from '@/lib/haptics';
import { useLang, type Lang } from '@/lib/i18n';
import type { Highlight } from '@/lib/next-steps/highlight';
import type { LogEntry, NextStep } from '@/lib/next-steps/types';
import type { NextSteps } from '@/lib/next-steps/use-next-steps';
import { usePeople } from '@/lib/people';
import { PROMISES } from '@/lib/promises';
import { celebrate } from '@/lib/wins';

const day = (iso: string, lang: Lang) => fmtDate(new Date(`${iso}T12:00:00`), lang, { month: 'long', day: 'numeric', ...(iso.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) });

function words(s: NextStep, t: TFn, lang: Lang) {
  const vars = { ...s.vars, ...(typeof s.vars.date === 'string' ? { date: day(s.vars.date, lang) } : null), ...(s.pick?.word ? { [s.pick.word.slot]: t(s.pick.word.key) } : null) };
  return { title: t(s.title, vars), why: t(s.why, vars).trim(), action: t(s.action) };
}

/** Text and button colors on Home's moving scene, or on a plain page. */
function useLook(scene: boolean) {
  const c = useTheme();
  return scene
    ? { text: OnScene.text, soft: OnScene.soft, shadow: sceneShadow, btn: '#FFFFFF', onBtn: '#14161F', line: OnScene.faint, track: 'rgba(128,128,128,0.4)' }
    : { text: c.text, soft: c.textSecondary, shadow: undefined, btn: c.primary, onBtn: c.onPrimary, line: c.line, track: c.line };
}
type Look = ReturnType<typeof useLook>;

/** A small ring, filled clockwise from the top. The words beside it say the same thing. */
function Ring({ part, look, size = 20, width = 3 }: { part: number; look: Look; size?: number; width?: number }) {
  const half = (side: 'left' | 'right', p: number) => (
    <View style={{ position: 'absolute', top: 0, [side]: 0, width: size / 2, height: size, overflow: 'hidden' }}>
      <View
        style={{
          position: 'absolute', top: 0, [side]: 0, width: size, height: size, borderRadius: size / 2, borderWidth: width,
          borderColor: 'transparent', borderTopColor: look.text, borderRightColor: look.text, transform: [{ rotate: `${360 * p - 135}deg` }],
        }}
      />
    </View>
  );
  return (
    <View accessible={false} style={{ width: size, height: size, direction: 'ltr' }}>
      <View style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: width, borderColor: look.track }} />
      {part > 0 ? half('right', Math.min(part, 0.5)) : null}
      {part > 0.5 ? half('left', Math.min(part, 1)) : null}
    </View>
  );
}

function Step({ s, look, onAct }: { s: NextStep; look: Look; onAct: (s: NextStep, e: 'opened' | 'done' | 'dismissed' | 'not_for_me') => void }) {
  const t = useT();
  const { lang } = useLang();
  const tall = useWindowDimensions().fontScale > 1.2;
  const w = words(s, t, lang);
  const small = (id: 'done' | 'dismissed' | 'not_for_me', label: string, hint: string) => (
    <PressableScale
      key={id}
      testID={`step-${id}`}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${w.title}`}
      accessibilityHint={hint}
      haptic="selection"
      onPress={() => onAct(s, id)}
      style={{ ...(tall ? { alignSelf: 'stretch' } : { flex: 1 }), minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, borderRadius: 24, borderWidth: 1, borderColor: look.line }}>
      <Text style={{ color: look.text, fontSize: 15, fontWeight: '600', textAlign: 'center', ...look.shadow }}>{label}</Text>
    </PressableScale>
  );
  const p = PROMISES[s.promise];
  return (
    <View testID={`step-${s.id}`} style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View accessible={false} style={{ paddingTop: 2 }}>
          <Icon sf={s.urgent ? 'exclamationmark.triangle.fill' : p.sf} size={22} color={look.text} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text accessibilityRole="header" style={{ color: look.text, fontSize: 18, fontWeight: '700', lineHeight: 23, ...look.shadow }}>{w.title}</Text>
          <Text style={{ color: look.soft, fontSize: 15, lineHeight: 21, ...look.shadow }}>{w.why}</Text>
          {s.urgent || s.source === 'start' ? null : <Text style={{ color: look.soft, fontSize: 14, ...look.shadow }}>{t(`nextstep.effort${s.effort}`)}</Text>}
        </View>
      </View>
      <PressableScale
        testID="step-go"
        accessibilityRole="button"
        accessibilityLabel={`${w.action}. ${w.title}`}
        haptic="light"
        onPress={() => onAct(s, 'opened')}
        style={{ alignSelf: 'stretch', minHeight: 52, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 8, borderRadius: 26, backgroundColor: look.btn }}>
        <Text style={{ color: look.onBtn, fontSize: 17, fontWeight: '700', textAlign: 'center' }}>{w.action}</Text>
      </PressableScale>
      {s.urgent ? null : (
        <View style={{ flexDirection: tall ? 'column' : 'row', gap: 8 }}>
          {/* A first step is done by doing it: adding the medicine takes the card away. */}
          {s.source === 'start' ? null : small('done', t('nextstep.done'), t('nextstep.doneHint'))}
          {small('dismissed', t('nextstep.notNow'), t('nextstep.notNowHint'))}
          {small('not_for_me', t('nextstep.notMe'), t('nextstep.notMeHint'))}
        </View>
      )}
    </View>
  );
}

/**
 * "Your next step": the one thing most worth doing, why, and one button that starts it. Done, Not now and Not for me
 * put it away (Undo brings it back) and teach the next ones. `scene`: frosted, for Home. Nothing to suggest: nothing shown.
 */
export function NextStepCard({ next, scene = false }: { next: NextSteps; scene?: boolean }) {
  const t = useT();
  const look = useLook(scene);
  const { people, active } = usePeople();
  const [more, setMore] = useState(false);
  const [said, setSaid] = useState<{ person: string; text: string; e: LogEntry | null } | null>(null);
  const { steps, week, act, seen, undo } = next;
  const top = steps[0];
  const seenNow = useRef(seen);
  useEffect(() => {
    seenNow.current = seen;
  });
  useEffect(() => {
    if (top) seenNow.current(top).catch(() => {});
    // Only when another step comes to the top (or another person's).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [top?.id, active]);

  const note = said?.person === active ? said : null;
  if (!top && !note) return null;

  const onAct = async (s: NextStep, event: 'opened' | 'done' | 'dismissed' | 'not_for_me') => {
    if (event === 'opened') {
      setSaid(null);
      act(s, event).catch(() => {});
      router.push(s.route as never);
      return;
    }
    const e = await act(s, event);
    const text = t(event === 'done' ? 'nextstep.didIt' : event === 'dismissed' ? 'nextstep.hidNow' : 'nextstep.hidMe');
    setSaid({ person: active, text, e: s.pick && event === 'not_for_me' ? null : e });
    if (event === 'done') {
      success();
      celebrate(t('nextstep.cheer'), PROMISES[s.promise].emoji);
    } else announce(text);
  };

  const who = people.find((p) => p.id === active);
  const extra = steps.slice(1, 3);
  const weekText = t('nextstep.week', { done: week.done, total: week.total });
  const inside = (
    <View testID="next-step" style={{ gap: 14 }}>
      {top ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ color: look.soft, fontSize: 14, fontWeight: '700', ...look.shadow }}>{who && who.id !== 'me' && who.name ? t('nextstep.kickerFor', { name: who.name }) : t('nextstep.kicker')}</Text>
          {/* Only once something is done: never a reminder of what wasn't. */}
          {week.done > 0 ? (
            <View accessible accessibilityLabel={weekText} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
              <Ring part={week.done / week.total} look={look} />
              <Text style={{ color: look.soft, fontSize: 14, flexShrink: 1, ...look.shadow }}>{weekText}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {note ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <Text testID="step-said" style={{ flex: 1, minWidth: 140, color: look.soft, fontSize: 15, ...look.shadow }}>{note.text}</Text>
          {note.e ? (
            <PressableScale
              testID="step-undo"
              accessibilityRole="button"
              haptic="selection"
              onPress={() => {
                const e = note.e!;
                setSaid(null);
                undo(e).catch((x) => console.warn('undo step', x));
              }}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 }}>
              <Text style={{ color: look.text, fontSize: 15, fontWeight: '700', textDecorationLine: 'underline', ...look.shadow }}>{t('nextstep.undo')}</Text>
            </PressableScale>
          ) : null}
        </View>
      ) : null}
      {top ? <Step key={top.id} s={top} look={look} onAct={onAct} /> : null}
      {more ? extra.map((s) => <View key={s.id} style={{ borderTopWidth: 1, borderTopColor: look.line, paddingTop: 14 }}><Step s={s} look={look} onAct={onAct} /></View>) : null}
      {extra.length ? (
        <PressableScale testID="step-more" accessibilityRole="button" accessibilityState={{ expanded: more }} haptic="selection" onPress={() => setMore((x) => !x)} style={{ alignSelf: 'stretch', minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: look.text, fontSize: 15, fontWeight: '600', ...look.shadow }}>{more ? t('nextstep.less') : t('nextstep.more', { count: extra.length })}</Text>
        </PressableScale>
      ) : null}
    </View>
  );
  return scene ? <Frost radius={24} style={{ padding: 16 }}>{inside}</Frost> : <GlassCard padding={16}>{inside}</GlassCard>;
}

/** "From your health map": one true thing from their own records and links, and the way to see it there. */
export function MapHighlight({ h }: { h: Highlight | null }) {
  const t = useT();
  const { lang } = useLang();
  if (!h) return null;
  const since = typeof h.vars.since === 'string' ? fmtDate(new Date(`${h.vars.since}T12:00:00`), lang, { month: 'long', ...(h.vars.since.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) }) : '';
  const text = t(h.text, { ...h.vars, since });
  return (
    <PressableScale testID="map-highlight" accessibilityRole="button" accessibilityLabel={`${t('nextstep.hlKicker')}. ${text}`} accessibilityHint={t('nextstep.hlOpen')} haptic="selection" onPress={() => router.push({ pathname: '/health-map', params: { open: h.open } } as never)}>
      <Frost radius={20} style={{ padding: 16, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon sf="point.3.connected.trianglepath.dotted" size={18} color={OnScene.text} />
          <Text style={{ flex: 1, color: OnScene.soft, fontSize: 14, fontWeight: '700', ...sceneShadow }}>{t('nextstep.hlKicker')}</Text>
        </View>
        <Text style={{ color: OnScene.text, fontSize: 17, fontWeight: '600', lineHeight: 23, ...sceneShadow }}>{text}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '700', ...sceneShadow }}>{t('nextstep.hlOpen')}</Text>
          <Icon sf="chevron.right" size={13} color={OnScene.text} />
        </View>
      </Frost>
    </PressableScale>
  );
}
