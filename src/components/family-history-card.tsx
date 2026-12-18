import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { ActionPill, ChoiceChip } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { familyRow, ILLNESSES, illnessLabel, RELATIVES, shownRow, type FamilyShown, type RelKey } from '@/lib/family-history';
import { baseLang, useLang } from '@/lib/i18n';
import { onDataChanged } from '@/lib/repo/base';
import { addRow, editRow, removeRow } from '@/lib/you';

/**
 * "Family health history" (owner): which relative had which illness, and at what age. Saved as family_history
 * records (lib/family-history.ts), so screening advice, lab suggestions and chat use it at once. Rows from the
 * interview's family boxes or an import show here too; a row with no relative can get one.
 */
type Raw = { id: string; label: string; code?: string | null; relative?: string | null; onset_age?: number | null };
/** Their family_history rows, with relative and age (the row form only carries label and since). */
async function familyRows(pid: string): Promise<Raw[]> {
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) return [];
  const repo = await import('@/lib/repo');
  return (await repo.conditions.list(pid)).filter((r) => r.category === 'family_history') as unknown as Raw[];
}

export function FamilyHistoryCard({ personId }: { personId: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const L = baseLang(lang);
  const [rows, setRows] = useState<FamilyShown[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [who, setWho] = useState<RelKey | null>(null);
  const [what, setWhat] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const [age, setAge] = useState('');
  const [fixing, setFixing] = useState<string | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    let live = true;
    const load = () =>
      familyRows(personId)
        .then((fam) => live && setRows(fam.map((r) => shownRow(r, L))))
        .catch(() => live && setRows([]));
    load();
    const off = onDataChanged(load);
    return () => {
      live = false;
      off();
    };
  }, [personId, L]);
  if (!rows) return null;

  const reset = () => {
    setWho(null);
    setWhat(null);
    setOther('');
    setAge('');
    setAdding(false);
    setFixing(null);
  };
  const ageNum = () => {
    const n = Number(age.replace(/[^0-9]/g, ''));
    return age.trim() && n > 0 && n < 120 ? n : undefined;
  };
  const save = async () => {
    if (!who) return;
    if (fixing) {
      await editRow('conditions', fixing, {}, { relative: who, ...(ageNum() ? { onset_age: ageNum() } : {}) });
    } else {
      const plan = familyRow({ relative: who, illness: what === 'other' ? { text: other } : { id: what ?? undefined }, age: ageNum() });
      if (!plan) return;
      await addRow('conditions', personId, { label: plan.label }, { category: 'family_history', code: plan.code, relative: plan.relative, onset_age: plan.onset_age });
    }
    reset();
    setNote(t('life.famSaved'));
  };
  const relName = (r: string | null) => (r && (RELATIVES as string[]).includes(r) ? t(`life.rel_${r}` as MessageKey) : r ?? t('life.famSomeone'));
  const ready = !!who && (fixing || (what && (what !== 'other' || other.trim())));

  const form = (
    <View style={{ gap: 8 }}>
      <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{fixing ? t('life.famAddWho') : t('life.famWho')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {RELATIVES.map((r) => (
          <ChoiceChip key={r} testID={`fam-rel-${r}`} label={t(`life.rel_${r}` as MessageKey)} selected={who === r} onPress={() => setWho(r)} />
        ))}
      </View>
      {!fixing ? (
        <>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('life.famWhat')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {ILLNESSES.map((i) => (
              <ChoiceChip key={i.id} testID={`fam-ill-${i.id}`} label={illnessLabel(i.id, L)} selected={what === i.id} onPress={() => setWhat(i.id)} />
            ))}
            <ChoiceChip testID="fam-ill-other" label={t('life.famOther')} selected={what === 'other'} onPress={() => setWhat('other')} />
          </View>
          {what === 'other' ? (
            <TextInput
              testID="fam-other"
              value={other}
              onChangeText={setOther}
              placeholder={t('life.famOtherHint')}
              placeholderTextColor={c.textSecondary}
              accessibilityLabel={t('life.famOtherHint')}
              style={{ color: c.text, fontSize: 17, borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.sm, paddingHorizontal: 10, minHeight: 44 }}
            />
          ) : null}
        </>
      ) : null}
      <View style={{ gap: 4 }}>
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('life.famAge')}</Text>
        <TextInput
          testID="fam-age"
          value={age}
          onChangeText={(v) => setAge(v.replace(/[^0-9]/g, ''))}
          keyboardType="number-pad"
          accessibilityLabel={t('life.famAge')}
          style={{ color: c.text, fontSize: 17, borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.sm, paddingHorizontal: 10, minHeight: 44, maxWidth: 120 }}
        />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {ready ? <ActionPill primary testID="fam-save" label={t('life.save')} onPress={save} /> : null}
        <ActionPill label={t('backup.cancel')} onPress={reset} />
      </View>
    </View>
  );

  return (
    <GlassCard gap={10} testID="family-history-card">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('life.famTitle')}
      </Text>
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('life.famWhy')}</Text>
      {rows.length ? (
        <View style={{ gap: 2 }}>
          {rows.map((r) => (
            <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
              <Text selectable style={[Type.body, { color: c.text, flex: 1 }]}>
                {`${relName(r.relative)}: ${r.what}${r.age ? ` ${t('life.famAgeIs', { n: String(r.age) })}` : ''}`}
              </Text>
              {r.needsWho && !adding && !fixing ? (
                <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setFixing(r.id)} style={{ minHeight: 44, justifyContent: 'center' }}>
                  <Text style={{ color: c.link, fontWeight: '700' }}>{t('life.famAddWho')}</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel={t('life.remove', { what: r.what })} hitSlop={8} onPress={() => removeRow('conditions', r.id)} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: c.link, fontSize: 20 }}>×</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : (
        <Text style={[Type.body, { color: c.textSecondary }]}>{t('life.famNone')}</Text>
      )}
      {adding || fixing ? form : (
        <View style={{ flexDirection: 'row' }}>
          <ActionPill testID="fam-add" label={t('life.famAdd')} onPress={() => setAdding(true)} />
        </View>
      )}
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[Type.footnote, { color: c.textSecondary }]}>
          {note}
        </Text>
      ) : null}
    </GlassCard>
  );
}
