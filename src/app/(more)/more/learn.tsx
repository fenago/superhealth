import { router } from 'expo-router';
import { Pressable, Switch, Text, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { tick } from '@/lib/haptics';
import { learnPaused, LEARN_SOURCES, type LearnSource } from '@/lib/learn-prefs';
import { pauseLearning24h, resumeLearning, setLearnPrefs, useLearnPrefs } from '@/lib/learning';

/**
 * "Learn about me" settings (owner request): one master switch (on by default), what it may learn
 * from, a 24-hour pause, and the list of what it learned. Off means nothing new is read or queued;
 * adding things by hand and importing your own lab results keep working.
 */
export default function LearnSettings() {
  const c = useTheme();
  const t = useT();
  const p = useLearnPrefs();
  const paused = learnPaused(p);

  const row = (label: string, sub: string, value: boolean, onChange: (v: boolean) => void, disabled = false, testID?: string) => (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={sub}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => {
        tick();
        onChange(!value);
      }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{label}</Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{sub}</Text>
      </View>
      <Switch accessible={false} importantForAccessibility="no" value={value} disabled={disabled} onValueChange={onChange} />
    </Pressable>
  );

  return (
    <Screen noTopInset>
      <GlassCard key="master" gap={6}>
        {row(t('learn.master'), t('learn.masterSub'), p.on, (v) => setLearnPrefs({ on: v }), false, 'learn-master')}
      </GlassCard>

      <GlassCard key="sources" gap={2}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('learn.sources')}
        </Text>
        {LEARN_SOURCES.map((k: LearnSource) => (
          <View key={k} style={{ borderTopWidth: 0.5, borderTopColor: c.line }}>
            {row(t(`learn.${k}` as MessageKey), t(`learn.${k}Sub` as MessageKey), p[k], (v) => setLearnPrefs({ [k]: v }), !p.on, `learn-${k}`)}
          </View>
        ))}
      </GlassCard>

      <GlassCard key="pause" gap={8}>
        {paused ? (
          <Text accessibilityLiveRegion="polite" style={[Type.body, { color: c.text }]}>
            {t('learn.paused', { time: new Date(p.pausedUntil).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) })}
          </Text>
        ) : null}
        <GlassButton
          testID="learn-pause"
          title={paused ? t('learn.resume') : t('learn.pause')}
          variant="glass"
          disabled={!p.on}
          onPress={() => (paused ? resumeLearning() : pauseLearning24h())}
        />
      </GlassCard>

      <GlassButton key="review" testID="learn-review" title={t('learn.review')} onPress={() => router.push('/more/learned' as never)} />
      <GlassButton key="scores" testID="learn-scores" variant="glass" title={t('learn.scoreTitle')} onPress={() => router.push('/more/model-scores' as never)} />
      <Muted key="scoresSub">{t('learn.scoreSub')}</Muted>
      <Muted key="still">{p.on ? t('learn.stillWorks') : `${t('learn.offNote')} ${t('learn.stillWorks')}`}</Muted>
    </Screen>
  );
}
