import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Disclosure, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { FEATURES, type Feature } from '@/lib/features';
import { inExpoGo } from '@/lib/native';
import { NEEDS } from '@/lib/needs';

function Row({ label, text }: { label: string; text: string }) {
  const c = useTheme();
  return (
    <Text style={[Type.subheadline, { color: c.text }]}>
      <Text style={{ fontWeight: '700' }}>{label} </Text>
      {text}
    </Text>
  );
}

// The newest AI + sensor features, shown first with a Try this button.
const NEW = ['translate', 'visit', 'headsup', 'graph', 'progress', 'wrapped', 'snap', 'sensors', 'brief', 'week', 'walktest', 'journal', 'wins', 'interview'];

// Each feature appears once, under the first need it helps with. The rest go under "Your body and settings".
const seen = new Set<string>();
type Section = { key: string; title: string; promise: string; sf: string; emoji: string; tint: 'primary' | 'accent' | 'human' | 'danger'; items: Feature[] };
const SECTIONS: Section[] = NEEDS.map((n) => {
  const ids = [n.start, ...n.also].filter((id) => !seen.has(id));
  ids.forEach((id) => seen.add(id));
  return { key: n.id, title: n.title, promise: n.promise, sf: n.sf, emoji: n.emoji, tint: n.tint, items: ids.map((id) => FEATURES.find((f) => f.id === id)!).filter(Boolean) };
});
SECTIONS.push({
  key: 'more',
  title: 'Your body, privacy and settings',
  promise: 'Steps, Apple Health, voice, Face ID and the AI helper.',
  sf: 'gearshape',
  emoji: '⚙️',
  tint: 'accent',
  items: FEATURES.filter((f) => !seen.has(f.id)),
});

function FeatureCard({ f, tint }: { f: Feature; tint: 'primary' | 'accent' | 'human' | 'danger' }) {
  const c = useTheme();
  return (
    <GlassCard testID={`feature-${f.id}`} gap={10}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <IconBadge sf={f.sf} emoji={f.icon} tint={tint} size={42} />
        <View style={{ flex: 1 }}>
          <Text style={[Type.headline, { color: c.text }]}>{f.title}</Text>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>
            {f.tagline}
            {f.fullAppOnly && inExpoGo ? ' · in the full app' : ''}
          </Text>
        </View>
      </View>
      <Text style={[Type.subheadline, { color: c.text }]}>{f.what}</Text>
      <Disclosure title="Where it comes from and your privacy">
        <View style={{ gap: 8 }}>
          <Row label="Where it comes from:" text={f.source} />
          <Row label="Your privacy:" text={f.privacy} />
          <Row label="Needs:" text={f.needs} />
        </View>
      </Disclosure>
      <GlassButton testID={`try-${f.id}`} title="Try this" variant="glass" onPress={() => router.push(f.route as never)} />
    </GlassCard>
  );
}

/** The tour: everything Super Health can do, grouped by what people need. */
export default function Tools() {
  const c = useTheme();
  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {FEATURES.length} free ways Super Health helps
        </Text>
        <Muted style={{ fontSize: 15.5 }}>
          Your camera, microphone, step counter, alarms and maps, a free AI that runs on your phone, and trusted public data like the FDA drug database. All working to help you
          get care, understand it and pay less for it. No account. Your info stays on your phone.
        </Muted>
      </FadeIn>
      <FadeIn index={1} style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 }}>
          <IconBadge sf="sparkles" emoji="✨" tint="human" size={46} />
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
              New: AI plus your phone’s sensors
            </Text>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>Gemma 4 checks your camera, steps, weather and health on its own. Try each one.</Text>
          </View>
        </View>
        {NEW.map((id) => FEATURES.find((f) => f.id === id)).filter((f): f is Feature => !!f).map((f) => (
          <GlassCard key={f.id} testID={`new-${f.id}`} gap={8} tint="human">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <IconBadge sf={f.sf} emoji={f.icon} tint="human" size={40} />
              <View style={{ flex: 1 }}>
                <Text style={[Type.headline, { color: c.text }]}>{f.title}</Text>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>{f.tagline}</Text>
              </View>
            </View>
            <GlassButton title="Try this" onPress={() => router.push(f.route as never)} />
          </GlassCard>
        ))}
      </FadeIn>
      {SECTIONS.map((s, i) => (
        <FadeIn key={s.key} index={i + 2} style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 }}>
            <IconBadge sf={s.sf} emoji={s.emoji} tint={s.tint} size={46} />
            <View style={{ flex: 1 }}>
              <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
                {s.title}
              </Text>
              <Text style={[Type.subheadline, { color: c.textSecondary }]}>{s.promise}</Text>
            </View>
          </View>
          {s.items.map((f) => (
            <FeatureCard key={f.id} f={f} tint={s.tint} />
          ))}
        </FadeIn>
      ))}
      <Muted style={{ fontSize: 13, textAlign: 'center' }}>These features are for education and convenience, not medical advice.</Muted>
    </Screen>
  );
}
