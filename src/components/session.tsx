/**
 * Tide-style "set up, then run" pair, used by every timed or overnight tool.
 * - SetupSheet: a frosted panel with a big value, an optional ruler to change it, up to two option rows
 *   and a white Start pill.
 * - RunningScene: almost nothing on the scenery: a small label, one huge number and a round stop button.
 * - DockedSession: a frosted bar on Home while something is running, to jump back to it.
 */
import { router } from 'expo-router';
import React, { useEffect, useRef, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useT } from '@/i18n';
import { fmtTime } from '@/lib/format';
import { tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { useSession } from '@/lib/session-store';
import { fwd } from '@/lib/rtl';

const TICK = 14; // px between ruler marks

/** Horizontal ruler you drag to pick a value; a haptic tick on every step. */
export function Ruler({ values, index, onChange, label }: { values: number[]; index: number; onChange: (i: number) => void; label?: string }) {
  const { width } = useWindowDimensions();
  const ref = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const last = useRef(index);
  const w = Math.min(width - 72, 420);
  const pad = w / 2;

  useEffect(() => {
    ref.current?.scrollTo({ x: index * TICK, animated: false });
    // Only when first shown; after that the person drives it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.max(0, Math.min(values.length - 1, Math.round(e.nativeEvent.contentOffset.x / TICK)));
    if (i !== last.current) {
      last.current = i;
      tick();
      onChange(i);
    }
  };

  return (
    <View style={{ width: w, alignSelf: 'center', height: 44 }} accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ text: String(values[index]) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const i = e.nativeEvent.actionName === 'increment' ? Math.min(values.length - 1, index + 1) : Math.max(0, index - 1);
        onChange(i);
        ref.current?.scrollTo({ x: i * TICK, animated: true });
      }}>
      <ScrollView
        ref={ref}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={TICK}
        decelerationRate="fast"
        scrollEventThrottle={16}
        onScroll={onScroll}
        contentContainerStyle={{ paddingHorizontal: pad, alignItems: 'flex-end', height: 44 }}>
        {values.map((v, i) => (
          <View key={v} style={{ width: TICK, alignItems: 'center', justifyContent: 'flex-end' }}>
            <View style={{ width: 1.5, height: i % 5 === 0 ? 22 : 12, borderRadius: 1, backgroundColor: i % 5 === 0 ? OnScene.soft : OnScene.faint }} />
          </View>
        ))}
      </ScrollView>
      <View style={{ position: 'absolute', left: pad - 1.5, bottom: 0, width: 3, height: 32, borderRadius: 2, backgroundColor: '#FFFFFF', pointerEvents: 'none' }} />
    </View>
  );
}

export type SetupOption = { label: string; value: string; onPress?: () => void; testID?: string };

export function SetupSheet({
  sf,
  title,
  benefit,
  value,
  ruler,
  options,
  children,
  startLabel = 'Start',
  onStart,
  disabled,
  testID,
}: {
  sf?: string;
  title: string;
  benefit?: string;
  value?: string;
  ruler?: { values: number[]; index: number; onChange: (i: number) => void; label?: string };
  options?: SetupOption[];
  children?: ReactNode;
  startLabel?: string;
  onStart: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Frost radius={28} style={{ padding: 20, gap: 16 }}>
      <View style={{ alignItems: 'center', gap: 8 }}>
        {sf ? (
          <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(97,216,254,0.22)', shadowColor: '#61D8FE', shadowOpacity: 0.7, shadowRadius: 18, shadowOffset: { width: 0, height: 0 } }}>
            <Icon sf={sf} size={24} color="#FFFFFF" />
          </View>
        ) : null}
        <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 22, fontWeight: '600', textAlign: 'center' }}>
          {title}
        </Text>
        {benefit ? <Text style={{ color: OnScene.soft, fontSize: 15, lineHeight: 21, textAlign: 'center' }}>{benefit}</Text> : null}
      </View>
      {value ? <Text style={{ color: OnScene.text, fontSize: 44, fontWeight: '300', textAlign: 'center', fontVariant: ['tabular-nums'] }}>{value}</Text> : null}
      {ruler ? <Ruler {...ruler} /> : null}
      {children}
      {options?.length ? (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {options.slice(0, 2).map((o) => (
            <Pressable
              key={o.label}
              testID={o.testID}
              disabled={!o.onPress}
              onPress={o.onPress}
              accessibilityRole={o.onPress ? 'button' : 'text'}
              style={({ pressed }) => ({ flex: 1, padding: 14, borderRadius: 18, backgroundColor: pressed ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.10)', gap: 2 })}>
              <Text style={{ color: OnScene.faint, fontSize: 12.5 }}>{o.label}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Text style={{ color: OnScene.text, fontSize: 15.5, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                  {o.value}
                </Text>
                {o.onPress ? <Text style={{ color: OnScene.faint, fontSize: 16 }}>{fwd()}</Text> : null}
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
      <PressableScale
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ disabled: !!disabled }}
        haptic="light"
        disabled={disabled}
        onPress={onStart}
        style={{ backgroundColor: '#FFFFFF', borderRadius: 999, paddingVertical: 16, alignItems: 'center', opacity: disabled ? 0.45 : 1 }}>
        <Text style={{ color: '#1B2033', fontSize: 17, fontWeight: '600' }}>{startLabel}</Text>
      </PressableScale>
    </Frost>
  );
}

/** The running view: one big number on the scenery and a round stop button. Fills the screen height. */
export function RunningScene({
  label,
  big,
  line,
  extra,
  progress,
  onStop,
  stopLabel = 'Stop',
  testID,
}: {
  label: string;
  big: string;
  line?: string;
  extra?: ReactNode;
  progress?: number; // 0..1
  onStop: () => void;
  stopLabel?: string;
  testID?: string;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ minHeight: height - insets.top - insets.bottom - 200, justifyContent: 'space-between', gap: 20 }}>
      <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '500', ...sceneShadow }}>{label}</Text>
      <View style={{ gap: 14 }}>
        {extra}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ color: OnScene.text, fontSize: 72, fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -1, ...sceneShadow }} adjustsFontSizeToFit numberOfLines={1}>
              {big}
            </Text>
            {line ? <Text style={{ color: OnScene.soft, fontSize: 16, ...sceneShadow }}>{line}</Text> : null}
          </View>
          <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={stopLabel} haptic="light" onPress={onStop}>
            <Frost radius={36} style={{ width: 72, height: 72, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 22, height: 22, borderRadius: 5, backgroundColor: '#FFFFFF' }} />
            </Frost>
          </PressableScale>
        </View>
        {progress !== undefined ? (
          <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' }}>
            <View style={{ width: `${Math.max(0, Math.min(1, progress)) * 100}%`, height: '100%', backgroundColor: '#FFFFFF' }} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** On Home, while a check is running: "Listening since 11:02 pm · Open". */
export function DockedSession() {
  const s = useSession();
  const t = useT();
  const { lang } = useLang();
  if (!s) return null;
  const since = fmtTime(s.since, lang);
  return (
    <PressableScale testID="docked-session" accessibilityRole="button" accessibilityLabel={t('screens.sessionA11y', { label: s.label, time: since })} haptic="selection" onPress={() => router.push(s.route as never)}>
      <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 16 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF5CAD' }} />
        <Text style={{ flex: 1, color: OnScene.text, fontSize: 15, fontWeight: '500' }} numberOfLines={1}>
          {t('screens.sessionSince', { label: s.label, time: since })}
        </Text>
        <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '600' }}>{t('screens.sessionOpen')}</Text>
      </Frost>
    </PressableScale>
  );
}
