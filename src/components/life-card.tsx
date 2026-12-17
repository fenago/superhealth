import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { ActionPill, ChoiceChip } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { EMPTY_LIFE, hasLife, loadLife, saveLife, type Home, type Life, type Named, type Pet } from '@/lib/life-basics';
import { onDataChanged } from '@/lib/repo/base';

/**
 * "Your life" (owner): partner, kids, pets, who they live with, work, who they look after. All optional, so answers
 * can fit their real life. Saved as records the health graph is built from (lib/life-basics.ts).
 */
const HOMES: Home[] = ['alone', 'partner', 'family', 'others'];
const PETS = ['dog', 'cat', 'bird'] as const;
const ageOf = (s: string) => {
  const n = Number(s.replace(/[^0-9]/g, ''));
  return s.trim() && n >= 0 && n <= 120 ? n : undefined;
};

export function LifeCard({ personId }: { personId: string }) {
  const c = useTheme();
  const t = useT();
  const [life, setLife] = useState<Life | null>(null);
  const [draft, setDraft] = useState<Life>(EMPTY_LIFE);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    let live = true;
    const load = () => loadLife(personId).then((l) => live && setLife(l)).catch(() => live && setLife({ ...EMPTY_LIFE }));
    load();
    const off = onDataChanged(load);
    return () => {
      live = false;
      off();
    };
  }, [personId]);
  if (!life) return null;

  const start = () => {
    setDraft({ ...life, kids: life.kids.length ? [...life.kids] : [], pets: [...life.pets] });
    setNote('');
    setEditing(true);
  };
  const save = async () => {
    const clean: Life = {
      ...draft,
      kids: draft.kids.filter((k) => k.name?.trim() || k.age !== undefined),
      pets: draft.pets.filter((p) => p.kind.trim()),
    };
    setLife(clean);
    setEditing(false);
    await saveLife(personId, clean).catch(() => 0);
    setNote(t('life.saved'));
  };

  const box = (label: string, value: string, onChange: (v: string) => void, opts: { ph?: string; id: string; num?: boolean; width?: number }) => (
    <View style={{ gap: 4, flexGrow: 1, minWidth: opts.width ?? 120 }}>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{label}</Text>
      <TextInput
        testID={opts.id}
        value={value}
        onChangeText={onChange}
        placeholder={opts.ph}
        placeholderTextColor={c.textSecondary}
        accessibilityLabel={label}
        keyboardType={opts.num ? 'number-pad' : 'default'}
        autoCapitalize={opts.num ? 'none' : 'words'}
        style={{ color: c.text, fontSize: 17, borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.sm, paddingHorizontal: 10, minHeight: 44 }}
      />
    </View>
  );
  const nameAge = (n: Named, set: (n: Named) => void, id: string) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {box(t('life.name'), n.name ?? '', (v) => set({ ...n, name: v }), { id: `${id}-name`, width: 160 })}
      {box(t('life.age'), n.age !== undefined ? String(n.age) : '', (v) => set({ ...n, age: ageOf(v) }), { id: `${id}-age`, num: true, width: 80 })}
    </View>
  );
  const removeBtn = (what: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={t('life.remove', { what })} hitSlop={8} onPress={onPress} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: c.link, fontSize: 20 }}>×</Text>
    </Pressable>
  );
  const heading = (k: MessageKey) => <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t(k)}</Text>;

  const shown = (l: Life) =>
    [
      l.partner && (l.partner.name || l.partner.age !== undefined) ? `${t('life.partner')}: ${[l.partner.name, l.partner.age].filter((x) => x !== undefined && x !== '').join(', ')}` : '',
      l.kids.length ? `${t('life.kids')}: ${l.kids.map((k) => [k.name, k.age].filter((x) => x !== undefined && x !== '').join(', ')).join(' · ')}` : '',
      l.pets.length ? `${t('life.pets')}: ${l.pets.map((p) => [p.name, p.kind].filter(Boolean).join(', ')).join(' · ')}` : '',
      l.home ? `${t('life.home')}: ${t(`life.home_${l.home}` as MessageKey)}` : '',
      l.work ? `${t('life.work')}: ${l.work}` : '',
      l.caresFor ? `${t('life.cares')}: ${l.caresFor}` : '',
    ].filter(Boolean);

  return (
    <GlassCard gap={10} testID="life-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text, flexShrink: 1 }]}>
          {t('life.title')}
        </Text>
        {!editing ? (
          <Pressable testID="life-edit" accessibilityRole="button" hitSlop={10} onPress={start} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontWeight: '700' }}>{hasLife(life) ? t('life.edit') : t('life.add')}</Text>
          </Pressable>
        ) : null}
      </View>
      {!editing ? (
        hasLife(life) ? (
          <View style={{ gap: 4 }}>
            {shown(life).map((line) => (
              <Text key={line} selectable style={[Type.body, { color: c.text }]}>
                {line}
              </Text>
            ))}
          </View>
        ) : (
          <Text style={[Type.body, { color: c.textSecondary }]}>{t('life.why')}</Text>
        )
      ) : (
        <>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('life.why')}</Text>
          {heading('life.partner')}
          {nameAge(draft.partner ?? {}, (n) => setDraft({ ...draft, partner: n }), 'life-partner')}

          {heading('life.kids')}
          {draft.kids.map((k, i) => (
            <View key={`kid-${i}`} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
              <View style={{ flex: 1 }}>{nameAge(k, (n) => setDraft({ ...draft, kids: draft.kids.map((x, j) => (j === i ? n : x)) }), `life-kid-${i}`)}</View>
              {removeBtn(k.name || t('life.kids'), () => setDraft({ ...draft, kids: draft.kids.filter((_, j) => j !== i) }))}
            </View>
          ))}
          <View style={{ flexDirection: 'row' }}>
            <ActionPill testID="life-add-kid" label={t('life.addKid')} onPress={() => setDraft({ ...draft, kids: [...draft.kids, {}] })} />
          </View>

          {heading('life.pets')}
          {draft.pets.map((p, i) => {
            const set = (next: Pet) => setDraft({ ...draft, pets: draft.pets.map((x, j) => (j === i ? next : x)) });
            const known = (PETS as readonly string[]).includes(p.kind);
            return (
              <View key={`pet-${i}`} style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  {PETS.map((k) => (
                    <ChoiceChip key={k} label={t(`life.pet_${k}` as MessageKey)} selected={p.kind === k} onPress={() => set({ ...p, kind: k })} />
                  ))}
                  <ChoiceChip label={t('life.pet_other')} selected={!!p.kind && !known} onPress={() => set({ ...p, kind: known || !p.kind ? ' ' : p.kind })} />
                  {removeBtn(p.name || t('life.pets'), () => setDraft({ ...draft, pets: draft.pets.filter((_, j) => j !== i) }))}
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  {!known && p.kind ? box(t('life.petKind'), p.kind.trim(), (v) => set({ ...p, kind: v || ' ' }), { id: `life-pet-kind-${i}`, width: 140 }) : null}
                  {box(t('life.petName'), p.name ?? '', (v) => set({ ...p, name: v }), { id: `life-pet-name-${i}`, width: 140 })}
                </View>
              </View>
            );
          })}
          <View style={{ flexDirection: 'row' }}>
            <ActionPill testID="life-add-pet" label={t('life.addPet')} onPress={() => setDraft({ ...draft, pets: [...draft.pets, { kind: 'dog' }] })} />
          </View>

          {heading('life.home')}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {HOMES.map((h) => (
              <ChoiceChip key={h} label={t(`life.home_${h}` as MessageKey)} selected={draft.home === h} onPress={() => setDraft({ ...draft, home: draft.home === h ? undefined : h })} />
            ))}
          </View>
          {box(t('life.work'), draft.work ?? '', (v) => setDraft({ ...draft, work: v }), { ph: t('life.workHint'), id: 'life-work' })}
          {box(t('life.cares'), draft.caresFor ?? '', (v) => setDraft({ ...draft, caresFor: v }), { ph: t('life.caresHint'), id: 'life-cares' })}
          <View style={{ flexDirection: 'row' }}>
            <ActionPill primary testID="life-save" label={t('life.save')} onPress={save} />
          </View>
        </>
      )}
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[Type.footnote, { color: c.textSecondary }]}>
          {note}
        </Text>
      ) : null}
    </GlassCard>
  );
}
