import { router, useFocusEffect } from 'expo-router';
import { Accelerometer } from 'expo-sensors';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Modal, Platform, Pressable, Text, View, type TextStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { PressableScale, useReduceMotion } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useT } from '@/i18n';
import { dbAvailable } from '@/lib/db';
import {
  averageBpm,
  breathPhase,
  CALM,
  EGG_FLAG,
  FOUR_7_8,
  gasTanks,
  graphMilestone,
  heartbeats,
  inNightWindow,
  isShake,
  PULSE_CHECKS,
  PULSE_GOAL,
  roundBig,
  SAVED_GOAL,
  SHAKE_START,
  TANK_DOLLARS,
  type BreathStep,
} from '@/lib/easter-eggs';
import { markSeen, once, seen, setNightSeen, setRetro, useNightSeen, useRetro } from '@/lib/egg-store';
import { localeOf } from '@/lib/format';
import { POINT_SOURCES } from '@/lib/graph/points';
import { announce, success, tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import * as repo from '@/lib/repo';
import { db, onDataChanged } from '@/lib/repo/base';
import { vitalNumbers } from '@/lib/vital-numbers';
import { addWin, celebrate, money, totalSaved, useWins } from '@/lib/wins';

/**
 * The hidden surprises on screen (the logic is src/lib/easter-eggs.ts, the words src/i18n/eggs.ts). Each one is
 * quiet until found, shows once where it says so, and never stands between a person and the three promises.
 */

const MONO: TextStyle = {
  fontFamily: Platform.select({
    ios: 'Menlo',
    android: 'monospace',
    default: 'monospace',
  }),
};
/** Retro colors: bright green on black, about 15:1. */
const RETRO_INK = '#39FF14';
const RETRO_BG = '#000000';

/* ------------------------------------------------------------------ the breathing moment (eggs 3 and 5) ------------------------------------------------------------------ */

const STEP_KEY: Record<BreathStep, 'eggs.breatheIn' | 'eggs.breatheHold' | 'eggs.breatheOut'> = { in: 'eggs.breatheIn', hold: 'eggs.breatheHold', out: 'eggs.breatheOut' };
const SMALL = 0.55;

/** One minute of calm breathing (or 4-7-8 at night): a circle that grows and shrinks, the words, then "Better?". */
export function Breather({ visible, night, onClose }: { visible: boolean; night?: boolean; onClose: () => void }) {
  const reduce = useReduceMotion();
  // "Once more" starts a fresh run (a new body, its clock back at 0).
  const [run, setRun] = useState(0);
  return (
    <Modal visible={visible} transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={onClose} statusBarTranslucent>
      {visible ? <BreathBody key={run} night={night} onClose={onClose} onAgain={() => setRun((n) => n + 1)} /> : null}
    </Modal>
  );
}

function BreathBody({ night, onClose, onAgain }: { night?: boolean; onClose: () => void; onAgain: () => void }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const pattern = night ? FOUR_7_8 : CALM;
  const [sec, setSec] = useState(0);
  const [glad, setGlad] = useState(false);
  const scale = useSharedValue(SMALL);
  const circle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));
  const phase = breathPhase(pattern, sec);
  const index = phase.done ? -1 : phase.index;

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setSec(Math.floor((Date.now() - start) / 1000)), 250);
    return () => clearInterval(id);
  }, []);

  // Each new step: the circle grows (in), holds, or shrinks (out) over the step's seconds; the words are spoken.
  useEffect(() => {
    const p = breathPhase(pattern, sec);
    if (p.done) {
      cancelAnimation(scale);
      scale.set(reduce ? 0.8 : withTiming(0.8, { duration: 600 }));
      return;
    }
    tick();
    announce(t(STEP_KEY[p.step]));
    const to = p.step === 'in' ? 1 : p.step === 'out' ? SMALL : scale.get();
    if (reduce) scale.set(0.8);
    else
      scale.set(
        withTiming(to, {
          duration: p.len * 1000,
          easing: Easing.inOut(Easing.sin),
        }),
      );
    // Only when the step changes, not every second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, reduce]);

  const close = () => {
    cancelAnimation(scale);
    scale.set(SMALL);
    onClose();
  };
  const better = () => {
    success();
    setGlad(true);
    setTimeout(close, 1400);
  };

  return (
    <View
      testID="egg-breather"
      style={{
        flex: 1,
        backgroundColor: '#0A0C1A',
        paddingTop: insets.top + 12,
        paddingBottom: insets.bottom + 20,
        paddingHorizontal: 24,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: '#F2F4F8', fontSize: 20, fontWeight: '700' }}>
          {t(night ? 'eggs.breatheNight' : 'eggs.breatheTitle')}
        </Text>
        <Pressable
          testID="egg-breather-close"
          accessibilityRole="button"
          accessibilityLabel={t('eggs.breatheClose')}
          hitSlop={10}
          onPress={close}
          style={{
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon sf="xmark" size={20} color="#F2F4F8" />
        </Pressable>
      </View>

      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 28,
        }}
      >
        <View
          style={{
            width: 240,
            height: 240,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <Animated.View
            style={[
              {
                width: 240,
                height: 240,
                borderRadius: 120,
                backgroundColor: 'rgba(125,117,242,0.55)',
                borderWidth: 2,
                borderColor: 'rgba(97,216,254,0.8)',
              },
              circle,
            ]}
          />
          {!phase.done ? (
            <Text
              style={{
                position: 'absolute',
                color: '#FFFFFF',
                fontSize: 40,
                fontWeight: '700',
              }}
            >
              {phase.left}
            </Text>
          ) : null}
        </View>
        {phase.done ? (
          <View style={{ alignItems: 'center', gap: 14, alignSelf: 'stretch' }}>
            <Text
              testID="egg-breather-better"
              accessibilityRole="header"
              style={{
                color: '#FFFFFF',
                fontSize: 30,
                fontWeight: '700',
                textAlign: 'center',
              }}
            >
              {t(glad ? 'eggs.breatheGlad' : 'eggs.breatheBetter')}
            </Text>
            {!glad ? (
              <>
                <BreathButton label={t('eggs.breatheYes')} primary onPress={better} />
                <BreathButton label={t('eggs.breatheAgain')} onPress={onAgain} />
                <BreathButton label={t('eggs.breatheClose')} onPress={close} />
              </>
            ) : null}
          </View>
        ) : (
          <Text
            accessible
            accessibilityLabel={t('eggs.breatheA11y', {
              step: t(STEP_KEY[phase.step]),
              n: phase.left,
            })}
            style={{
              color: '#FFFFFF',
              fontSize: 30,
              fontWeight: '600',
              textAlign: 'center',
            }}
          >
            {t(STEP_KEY[phase.step])}
          </Text>
        )}
      </View>

      {night ? <Line988 /> : null}
    </View>
  );
}

function BreathButton({ label, primary, onPress }: { label: string; primary?: boolean; onPress: () => void }) {
  return (
    <PressableScale accessibilityRole="button" haptic="selection" onPress={onPress} style={{ alignSelf: 'stretch' }}>
      <View
        style={{
          minHeight: 52,
          borderRadius: 999,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 20,
          backgroundColor: primary ? '#FFFFFF' : 'rgba(255,255,255,0.14)',
        }}
      >
        <Text
          style={{
            color: primary ? '#1B2033' : '#FFFFFF',
            fontSize: 17,
            fontWeight: '700',
          }}
        >
          {label}
        </Text>
      </View>
    </PressableScale>
  );
}

/** The crisis line, one tap away. */
function Line988({ color = '#F2F4F8' }: { color?: string }) {
  const t = useT();
  return (
    <Pressable
      testID="egg-988"
      accessibilityRole="button"
      accessibilityLabel={t('eggs.night988A11y')}
      accessibilityHint={t('eggs.night988')}
      onPress={() => Linking.openURL('tel:988').catch(() => {})}
      style={{
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 8,
      }}
    >
      <Icon sf="phone.fill" size={15} color={color} />
      <Text
        style={{
          flex: 1,
          color,
          fontSize: 15,
          fontWeight: '600',
          textDecorationLine: 'underline',
        }}
      >
        {t('eggs.night988')}
      </Text>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ Home's greeting (eggs 3 and 7) ------------------------------------------------------------------ */

/** The Home greeting. Held for 5 seconds (or VoiceOver's double-tap and hold): the breathing moment. Retro day: pixel type. */
export function EggGreeting({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const retro = useRetro();
  return (
    <>
      <Pressable accessible={false} delayLongPress={5000} onLongPress={() => (success(), setOpen(true))}>
        <Text
          testID="home-greeting"
          accessibilityRole="header"
          accessibilityActions={[{ name: 'longpress' }]}
          onAccessibilityAction={(e) => e.nativeEvent.actionName === 'longpress' && setOpen(true)}
          style={[
            {
              color: OnScene.text,
              fontSize: 32,
              fontWeight: '600',
              letterSpacing: -0.4,
              ...sceneShadow,
            },
            retro ? { ...MONO, fontSize: 28, letterSpacing: 0 } : null,
          ]}
        >
          {text}
        </Text>
      </Pressable>
      <Breather visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

/* ------------------------------------------------------------------ retro banner (egg 7) ------------------------------------------------------------------ */

/** Shown on Home and in search on the retro day, with its off switch. Nothing on other days. */
export function RetroBanner() {
  const t = useT();
  const on = useRetro();
  if (!on) return null;
  return (
    <View
      testID="egg-retro"
      accessible
      accessibilityLabel={`${t('eggs.retroA11y')}. ${t('eggs.retroSub')}`}
      style={{
        backgroundColor: RETRO_BG,
        borderWidth: 2,
        borderColor: RETRO_INK,
        padding: 12,
        gap: 8,
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ ...MONO, color: RETRO_INK, fontSize: 14, fontWeight: '700' }}>{`> ${t('eggs.retroOn')}`}</Text>
        <Text style={{ ...MONO, color: RETRO_INK, fontSize: 12 }}>{t('eggs.retroSub')}</Text>
      </View>
      <Pressable
        testID="egg-retro-off"
        accessibilityRole="button"
        accessibilityLabel={t('eggs.retroOff')}
        hitSlop={8}
        onPress={() => setRetro(false)}
        style={{
          minHeight: 44,
          justifyContent: 'center',
          paddingHorizontal: 12,
          borderWidth: 2,
          borderColor: RETRO_INK,
        }}
      >
        <Text style={{ ...MONO, color: RETRO_INK, fontSize: 13, fontWeight: '700' }}>{t('eggs.retroOff').toUpperCase()}</Text>
      </Pressable>
    </View>
  );
}

/* ------------------------------------------------------------------ Home (eggs 1, 4, 5, 9) ------------------------------------------------------------------ */

/** Live things (not deleted, not turned down) in a person's health graph, across the tables it is built from. */
async function graphCount(person: string): Promise<number> {
  if (!dbAvailable) return 0;
  const d = db();
  let n = 0;
  for (const table of Object.keys(POINT_SOURCES)) {
    if (table === 'people') continue;
    const base = `SELECT COUNT(*) AS n FROM ${table} WHERE person_id = ? AND deleted_at IS NULL`;
    try {
      n += (await d.getFirstAsync<{ n: number }>(`${base} AND (status IS NULL OR status <> 'rejected')`, person))?.n ?? 0;
    } catch {
      try {
        n += (await d.getFirstAsync<{ n: number }>(base, person))?.n ?? 0;
      } catch {}
    }
  }
  return n;
}

/** A win for "me" (wins are theirs); for a family member, the confetti only. */
const winFor = (person: string, text: string) => (person === 'me' ? addWin(text, { emoji: '🎉' }) : (celebrate(text), Promise.resolve()));

/**
 * Lives on Home: listens for a shake while Home is on screen, shows the night card from 2 to 5 a.m. and the retro
 * banner, and notices the 100th thing in the graph and $100 saved.
 */
export function HomeEggs() {
  const t = useT();
  const { active } = usePeople();
  const wins = useWins();
  const nightSeen = useNightSeen();
  const [now, setNow] = useState(() => new Date());
  const [breathe, setBreathe] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    busy.current = breathe;
  }, [breathe]);

  // 1. Shake: only while Home is focused; the listener goes when Home loses focus.
  useFocusEffect(
    useCallback(() => {
      setNow(new Date());
      if (Platform.OS === 'web') return;
      let alive = true;
      let sub: { remove: () => void } | null = null;
      let st = SHAKE_START;
      Accelerometer.isAvailableAsync()
        .then((ok) => {
          if (!ok || !alive) return;
          Accelerometer.setUpdateInterval(60);
          sub = Accelerometer.addListener((m) => {
            const r = isShake(st, { x: m.x, y: m.y, z: m.z, t: Date.now() });
            st = r.st;
            if (!r.shake || busy.current) return;
            success();
            void markSeen(EGG_FLAG.shakeFound);
            router.push('/health-map?egg=1' as never);
          });
        })
        .catch(() => {});
      return () => {
        alive = false;
        sub?.remove();
      };
    }, []),
  );

  // 4. The 100th thing in their graph: once per person. Checked on Home and after each save.
  useEffect(() => {
    if (!dbAvailable) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      if (await seen(EGG_FLAG.graph100(active))) return;
      const n = await graphCount(active).catch(() => 0);
      const m = graphMilestone(n);
      if (m === 'skip') return void markSeen(EGG_FLAG.graph100(active));
      if (m === 'celebrate' && (await once(EGG_FLAG.graph100(active)))) await winFor(active, t('eggs.graph100'));
    };
    void check();
    const off = onDataChanged(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void check(), 1500);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [active, t]);

  // 9. $100 saved, all time: once.
  const saved = totalSaved(wins);
  useEffect(() => {
    if (saved < SAVED_GOAL) return;
    void (async () => {
      if (await once(EGG_FLAG.saved100))
        await addWin(
          t('eggs.saved100', {
            amount: money(saved),
            count: gasTanks(saved),
            tank: TANK_DOLLARS,
          }),
          { emoji: '⛽' },
        );
    })();
  }, [saved, t]);

  // 5. Between 2:00 and 4:59 a.m.: one gentle card, at most once a night.
  const night = inNightWindow(now) && !nightSeen;
  return (
    <>
      <RetroBanner />
      {night ? (
        <Frost radius={22} style={{ padding: 16, gap: 10 }}>
          <View testID="egg-night" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon sf="moon.stars.fill" size={20} color={OnScene.text} />
            <Text
              accessibilityRole="header"
              style={{
                flex: 1,
                color: OnScene.text,
                fontSize: 18,
                fontWeight: '700',
                ...sceneShadow,
              }}
            >
              {t('eggs.nightTitle')}
            </Text>
          </View>
          <Text
            style={{
              color: OnScene.soft,
              fontSize: 15,
              lineHeight: 21,
              ...sceneShadow,
            }}
          >
            {t('eggs.nightBody')}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <PressableScale testID="egg-night-try" accessibilityRole="button" haptic="selection" onPress={() => setBreathe(true)} style={{ flex: 1 }}>
              <View
                style={{
                  minHeight: 46,
                  borderRadius: 999,
                  backgroundColor: '#FFFFFF',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 14,
                }}
              >
                <Text style={{ color: '#1B2033', fontSize: 16, fontWeight: '700' }}>{t('eggs.nightTry')}</Text>
              </View>
            </PressableScale>
            <PressableScale testID="egg-night-no" accessibilityRole="button" haptic="selection" onPress={setNightSeen} style={{ flex: 1 }}>
              <View
                style={{
                  minHeight: 46,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.16)',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 14,
                }}
              >
                <Text
                  style={{
                    color: OnScene.text,
                    fontSize: 16,
                    fontWeight: '700',
                  }}
                >
                  {t('eggs.nightNo')}
                </Text>
              </View>
            </PressableScale>
          </View>
          <Line988 color={OnScene.text} />
        </Frost>
      ) : null}
      <Breather
        visible={breathe}
        night
        onClose={() => {
          setBreathe(false);
          setNightSeen();
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ after a pulse check (eggs 6 and 8) ------------------------------------------------------------------ */

/**
 * Put under a saved pulse check. Ten checks made in the app: the Steady Heart win (once per person). The first time
 * with a birth year: "Your heart has beaten about N times since you were born" (once per person).
 */
export function HeartbeatsLine({ person, color }: { person: string; color: string }) {
  const t = useT();
  const { lang } = useLang();
  const [line, setLine] = useState('');
  useEffect(() => {
    if (!dbAvailable) return;
    let off = false;
    void (async () => {
      const rows = await repo.vitals.list(person).catch(() => []);
      const hr = rows.filter((r) => r.name === 'Heart rate');
      const checks = hr.filter((r) => PULSE_CHECKS.has((r as { source_detail?: string | null }).source_detail ?? ''));
      if (checks.length >= PULSE_GOAL && (await once(EGG_FLAG.steadyHeart(person)))) await winFor(person, t('eggs.steadyHeart'));
      if (off || (await seen(EGG_FLAG.heartbeats(person)))) return;
      const who = await repo.people.get(person).catch(() => null);
      const bpm = averageBpm((checks.length ? checks : hr).map((r) => vitalNumbers(r.value_text)[0] ?? NaN));
      const n = heartbeats(who?.birth_year, bpm, new Date());
      if (n == null || off) return;
      await markSeen(EGG_FLAG.heartbeats(person));
      const big = roundBig(n);
      const num = big.n.toLocaleString(localeOf(lang), {
        maximumFractionDigits: 1,
      });
      setLine(
        t(big.unit === 'billion' ? 'eggs.beatsBillion' : 'eggs.beatsMillion', {
          n: num,
        }),
      );
    })();
    return () => {
      off = true;
    };
  }, [person, lang, t]);
  if (!line) return null;
  return (
    <View testID="egg-heartbeats" accessible style={{ gap: 2 }}>
      <Text style={{ color, fontSize: 16, fontWeight: '600', textAlign: 'center' }}>{`💓 ${line}`}</Text>
      <Text style={{ color, fontSize: 13, textAlign: 'center' }}>{t('eggs.beatsHow')}</Text>
    </View>
  );
}
