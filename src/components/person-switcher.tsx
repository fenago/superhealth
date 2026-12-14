import { useState } from 'react';
import { Alert, ScrollView, Text, TextInput, View } from 'react-native';

import { GlassButton, GlassCard, PressableScale } from '@/components/glass';
import { Chip } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { unlockPerson } from '@/lib/lock';
import { addPerson, RELATIONS, relationEmoji, removePerson, renamePerson, setActive, usePeople, type Relation } from '@/lib/people';

/** "Whose health?" Pills for each family member, plus add, rename and remove. */
export function PersonSwitcher({ compact }: { compact?: boolean }) {
  const c = useTheme();
  const t = useT();
  const { people, active } = usePeople();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [rel, setRel] = useState<Exclude<Relation, 'me'>>('child');
  const current = people.find((p) => p.id === active)!;

  const save = () => {
    addPerson(name, rel);
    setName('');
    setAdding(false);
  };

  const manage = () => {
    if (current.id === 'me') return;
    Alert.alert(current.name, t('you.manageAsk'), [
      { text: t('you.cancel'), style: 'cancel' },
      {
        text: t('you.rename'),
        onPress: () =>
          Alert.prompt?.(t('you.rename'), undefined, (v) => renamePerson(current.id, v ?? ''), 'plain-text', current.name),
      },
      {
        text: t('you.removeName', { name: current.name }),
        style: 'destructive',
        onPress: () =>
          Alert.alert(t('you.removeTitle', { name: current.name }), t('you.removeBody'), [
            { text: t('you.cancel'), style: 'cancel' },
            { text: t('you.remove'), style: 'destructive', onPress: () => removePerson(current.id) },
          ]),
      },
    ]);
  };

  return (
    <View style={{ gap: 8 }} testID="person-switcher">
      {!compact ? (
        <Text accessibilityRole="header" style={[Type.footnote, { color: c.textSecondary, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }]}>
          {t('you.whoseHealth')}
        </Text>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
        {people.map((p) => {
          const on = p.id === active;
          return (
            <PressableScale
              key={p.id}
              testID={`person-${p.id}`}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={p.name}
              haptic="selection"
              onPress={async () => (on ? manage() : (await unlockPerson(t('care.lockOpenPerson', { name: p.id === 'me' ? t('care.lockYou') : p.name }))) && setActive(p.id))}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingVertical: 8,
                paddingHorizontal: 14,
                minHeight: 40,
                borderRadius: Radius.pill,
                backgroundColor: on ? c.primary : c.glassFill,
                borderWidth: 0.5,
                borderColor: on ? c.primary : c.glassStroke,
              }}>
              <Text accessible={false}>{relationEmoji(p.relation)}</Text>
              <Text style={[Type.subheadline, { color: on ? c.onPrimary : c.text, fontWeight: '600' }]}>{p.id === 'me' && p.name === 'Me' ? t('you.me') : p.name}</Text>
            </PressableScale>
          );
        })}
        <PressableScale
          testID="person-add"
          accessibilityRole="button"
          accessibilityLabel={t('you.addFamilyLabel')}
          haptic="selection"
          onPress={() => setAdding((a) => !a)}
          style={{ paddingVertical: 8, paddingHorizontal: 14, minHeight: 40, justifyContent: 'center', borderRadius: Radius.pill, borderWidth: 1, borderStyle: 'dashed', borderColor: c.line }}>
          <Text style={[Type.subheadline, { color: c.link, fontWeight: '600' }]}>{t('you.addFamily')}</Text>
        </PressableScale>
      </ScrollView>

      {adding ? (
        <GlassCard gap={10}>
          <Text style={[Type.headline, { color: c.text }]}>{t('you.addFamilyLabel')}</Text>
          <TextInput
            testID="person-name"
            value={name}
            onChangeText={setName}
            placeholder={t('you.namePh')}
            placeholderTextColor={c.textSecondary}
            style={{ borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: c.text }}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {RELATIONS.map((r) => (
              <Chip key={r.id} label={`${r.emoji} ${t(`you.rel_${r.id}`)}`} selected={rel === r.id} onPress={() => setRel(r.id)} />
            ))}
          </View>
          <GlassButton testID="person-save" title={t('you.add')} onPress={save} />
          <Text style={[Type.footnote, { color: c.textSecondary }]}>
            {t('you.personNote')}
          </Text>
        </GlassCard>
      ) : null}
      {!compact && current.id !== 'me' && !adding ? (
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('you.showing', { name: current.name })}</Text>
      ) : null}
    </View>
  );
}
