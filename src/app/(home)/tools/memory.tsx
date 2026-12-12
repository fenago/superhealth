import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { PersonSwitcher } from '@/components/person-switcher';
import { Chip, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLang } from '@/lib/i18n';
import { addFacts, CHECKS, completeness, displayName, KINDS, removeFact, useMemory, type FactKind } from '@/lib/memory';

/** "What Super Health knows about you": the health memory the AI uses, all editable, all on this phone. */
export default function Memory() {
  const c = useTheme();
  const { lang } = useLang();
  const mem = useMemory();
  const [kind, setKind] = useState<FactKind>('condition');
  const [text, setText] = useState('');
  const { score, missing } = completeness(mem);
  const name = displayName(mem);
  const f = mem.form;
  const fromForm: [string, string][] = [
    ...(f.age ? [['About', `Age ${f.age}${f.sex ? `, ${f.sex === 'F' ? 'female' : 'male'}` : ''}`] as [string, string]] : []),
    ...f.on.filter((x) => CHECKS[x]).map((x) => ['Health form', CHECKS[x]] as [string, string]),
    ...(f.meds ? [['Medicines', f.meds] as [string, string]] : []),
    ...(f.allergy ? [['Allergies', f.allergy] as [string, string]] : []),
    ...Object.entries(f.labs).map(([k, v]) => ['Lab', `${k.replace('lab_', '').toUpperCase()} ${v}`] as [string, string]),
  ];

  const add = async () => {
    if (!text.trim()) return;
    await addFacts([{ kind, text }], 'you');
    setText('');
  };

  return (
    <Screen noTopInset>
      <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
        {name ? `What I know about ${name}` : 'What Super Health knows'}
      </Text>
      <Muted>The AI helper uses this to give answers that fit. It stays on this phone. Change or remove anything.</Muted>
      <PersonSwitcher compact />

      <GlassCard gap={8}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={[Type.headline, { color: c.text }]}>Profile {Math.round(score * 100)}% complete</Text>
        </View>
        <View style={{ height: 10, borderRadius: 5, backgroundColor: c.backgroundSelected, overflow: 'hidden' }}>
          <View style={{ width: `${Math.max(4, score * 100)}%`, height: '100%', backgroundColor: c.primary, borderRadius: 5 }} />
        </View>
        {missing.length ? <Muted style={{ fontSize: 13 }}>Still missing: {missing.join(', ')}.</Muted> : <Muted style={{ fontSize: 13 }}>Great, the AI has a full picture.</Muted>}
        <GlassButton testID="memory-interview" title="Answer a few questions (2 minutes)" icon="mic.fill" onPress={() => router.push('/tools/interview' as never)} />
      </GlassCard>

      <GlassCard gap={10}>
        <Text style={[Type.headline, { color: c.text }]}>Tell me something new</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {KINDS.map((k) => (
            <Chip key={k.id} label={`${k.emoji} ${k.label}`} selected={kind === k.id} onPress={() => setKind(k.id)} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <TextInput
            testID="memory-input"
            value={text}
            onChangeText={setText}
            onSubmitEditing={add}
            placeholder="e.g. I take metformin 500 mg twice a day"
            placeholderTextColor={c.textSecondary}
            style={{ flex: 1, minWidth: 0, borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, padding: 12, fontSize: 16, color: c.text }}
          />
          <MicButton lang={lang} onText={(t) => setText((p) => (p ? `${p} ${t}` : t))} />
        </View>
        <GlassButton testID="memory-add" title="Save" variant="glass" onPress={add} />
      </GlassCard>

      {KINDS.map((k) => {
        const xs = mem.facts.filter((x) => x.kind === k.id);
        if (!xs.length) return null;
        return (
          <GlassCard key={k.id} gap={6}>
            <Text style={[Type.headline, { color: c.text }]}>
              {k.emoji} {k.label}
            </Text>
            {xs.map((x) => (
              <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
                <Text style={[Type.body, { color: c.text, flex: 1 }]}>{x.text}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${x.text}`}
                  hitSlop={10}
                  onPress={() =>
                    Alert.alert('Remove this?', x.text, [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Remove', style: 'destructive', onPress: () => removeFact(x.id) },
                    ])
                  }>
                  <Text style={{ color: c.textSecondary, fontSize: 18 }}>✕</Text>
                </Pressable>
              </View>
            ))}
          </GlassCard>
        );
      })}

      {fromForm.length ? (
        <GlassCard gap={6}>
          <Text style={[Type.headline, { color: c.text }]}>📋 From the health form</Text>
          {fromForm.map(([a, b], i) => (
            <Text key={i} style={[Type.body, { color: c.text }]}>
              <Text style={{ color: c.textSecondary }}>{a}: </Text>
              {b}
            </Text>
          ))}
          <GlassButton title="Edit the health form" variant="glass" onPress={() => router.push('/build')} />
        </GlassCard>
      ) : (
        <GlassButton title="Fill in the health form" variant="glass" onPress={() => router.push('/build')} />
      )}
    </Screen>
  );
}
