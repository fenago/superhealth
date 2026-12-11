import { router } from 'expo-router';
import { Text, TextInput, View } from 'react-native';

import { GlassButton, GlassCard, PressableScale } from '@/components/glass';
import { Disclosure, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { choosePersona, PRESETS, SAFETY, setCustomPersona, usePersona } from '@/lib/persona';

function Option({ id, name, blurb, selected }: { id: string; name: string; blurb: string; selected: boolean }) {
  const c = useTheme();
  return (
    <PressableScale
      testID={`persona-${id}`}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${name}, ${blurb}`}
      haptic="selection"
      onPress={() => choosePersona(id)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
      <View style={{ flex: 1 }}>
        <Text style={[Type.headline, { color: c.text }]}>{name}</Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{blurb}</Text>
      </View>
      <Text style={[Type.title3, { color: selected ? c.primary : c.line }]}>{selected ? '✓' : '○'}</Text>
    </PressableScale>
  );
}

/** Choose how the chat AI talks: the app's default, a ready-made style, or your own words. */
export default function Persona() {
  const c = useTheme();
  const s = usePersona();
  return (
    <Screen noTopInset>
      <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
        AI personality
      </Text>
      <Muted>Choose how the chat talks to you. You can change it any time.</Muted>

      <GlassCard padding={14} gap={0}>
        <Option id="default" name={`Super Health default (${s.adminName})`} blurb="The style set by the Super Health team." selected={s.choice === 'default'} />
        {PRESETS.map((p) => (
          <View key={p.id} style={{ borderTopWidth: 0.5, borderTopColor: c.line }}>
            <Option id={p.id} name={p.name} blurb={p.blurb} selected={s.choice === p.id} />
          </View>
        ))}
        <View style={{ borderTopWidth: 0.5, borderTopColor: c.line }}>
          <Option id="custom" name="Write my own" blurb="Describe the personality in your own words." selected={s.choice === 'custom'} />
        </View>
      </GlassCard>

      {s.choice === 'custom' ? (
        <GlassCard gap={8}>
          <Text style={[Type.headline, { color: c.text }]}>Your personality</Text>
          <TextInput
            testID="persona-custom"
            value={s.custom}
            onChangeText={setCustomPersona}
            multiline
            placeholder="For example: You are a cheerful Haitian grandmother who gives practical advice and loves a good joke."
            placeholderTextColor={c.textSecondary}
            style={{ minHeight: 120, textAlignVertical: 'top', borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, padding: 12, fontSize: 16, color: c.text }}
          />
          <Muted style={{ fontSize: 12.5 }}>Saved as you type, on this phone only.</Muted>
        </GlassCard>
      ) : null}

      <Disclosure title="Safety rules (always on)">
        <Text style={[Type.footnote, { color: c.text }]}>{SAFETY}</Text>
      </Disclosure>

      <GlassButton testID="persona-try" title="Try it in Chat" icon="bubble.left.and.bubble.right" onPress={() => router.push('/chat' as never)} />
    </Screen>
  );
}
