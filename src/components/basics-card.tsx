import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { heightFrom } from '@/components/body-card';
import { ActionPill, BloodTypePicker } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { phoneCheckProgress } from '@/components/phone-checks';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { getBloodType, type BloodAnswer } from '@/lib/blood-type';
import { bmi, ftIn, latestWeight, loadBody, parseWeight, saveBody, withWeight, type Body } from '@/lib/body-basics';
import { dbAvailable } from '@/lib/db';
import { rowsToReadings } from '@/lib/reading-rows';
import { onDataChanged } from '@/lib/repo/base';

type Edit = 'height' | 'weight' | 'blood' | null;
type State = { body: Body; blood: BloodAnswer | null; bp: string | null; phone: { done: number; total: number } };

async function load(personId: string): Promise<State> {
  const [body, blood, rows] = await Promise.all([
    loadBody(personId),
    getBloodType(personId),
    dbAvailable ? import('@/lib/repo').then((r) => r.vitals.list(personId)).catch(() => []) : Promise.resolve([]),
  ]);
  const bp = rowsToReadings(rows).find((r) => r.kind === 'bp');
  return { body, blood, bp: bp ? `${bp.sys}/${bp.dia}` : null, phone: phoneCheckProgress(rows) };
}

/**
 * My Care's "Your basics", up front (owner: "so important", it was hidden behind a link): height, weight, BMI,
 * the latest blood pressure and blood type at a glance, an Add chip for each one missing (plain numbers with the
 * ft·lb / cm·kg switch, saved to the person's records like the full form), and "Check with your phone · N of M
 * done". The full form and every phone check stay on /you/profile.
 */
export function BasicsCard({ personId }: { personId: string }) {
  const c = useTheme();
  const t = useT();
  const [s, setS] = useState<State | null>(null);
  const [edit, setEdit] = useState<Edit>(null);
  const [ft, setFt] = useState('');
  const [inch, setInch] = useState('');
  const [cm, setCm] = useState('');
  const [w, setW] = useState('');
  useEffect(() => {
    let live = true;
    const go = () => load(personId).then((x) => live && setS(x)).catch(() => {});
    go();
    const off = onDataChanged(go);
    return () => {
      live = false;
      off();
    };
  }, [personId]);
  if (!s) return null;
  const b = s.body;
  const metric = b.units === 'metric';
  const lw = latestWeight(b);
  const m = bmi(b);

  const open = (e: Edit) => {
    setFt(b.heightIn ? String(Math.floor(b.heightIn / 12)) : '');
    setInch(b.heightIn ? String(Math.round(b.heightIn % 12)) : '');
    setCm(b.heightIn ? String(Math.round(b.heightIn * 2.54)) : '');
    setW('');
    setEdit(edit === e ? null : e);
  };
  const store = (next: Body) => {
    setS({ ...s, body: next });
    saveBody(personId, next).catch(() => {});
  };
  const save = () => {
    let next = { ...b };
    if (edit === 'height') {
      const hi = metric ? (Number(cm) >= 90 && Number(cm) <= 250 ? Math.round((Number(cm) / 2.54) * 10) / 10 : undefined) : heightFrom(ft, inch);
      if (!hi) return;
      next.heightIn = hi;
    } else {
      const wn = Number(w.replace(',', '.'));
      const lb = metric ? (wn >= 20 && wn <= 320 ? Math.round(wn * 2.20462 * 10) / 10 : undefined) : parseWeight(w);
      if (!lb) return;
      next = withWeight(next, lb);
    }
    store(next);
    setEdit(null);
  };

  // A value tile: what it is and the number; a tap updates it. Missing: an Add chip instead.
  const tile = (id: string, label: string, value: string | null, onPress: () => void) =>
    value ? (
      <Pressable
        key={id}
        testID={`basics-${id}`}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value}`}
        accessibilityHint={t('care.bodyUpdate')}
        onPress={onPress}
        style={({ pressed }) => ({ flexGrow: 1, flexBasis: 90, minHeight: 56, padding: 10, borderRadius: Radius.md, backgroundColor: c.backgroundElement, opacity: pressed ? 0.8 : 1, gap: 2 })}>
        <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{label}</Text>
        <Text style={[Type.headline, { color: c.text }]}>{value}</Text>
      </Pressable>
    ) : null;
  const missing: { id: string; label: string; onPress: () => void }[] = [];
  const height = b.heightIn ? (metric ? `${Math.round(b.heightIn * 2.54)} cm` : ftIn(b.heightIn)) : null;
  const weight = lw ? (metric ? `${Math.round((lw.lb / 2.20462) * 10) / 10} kg` : `${lw.lb} lb`) : null;
  const blood = s.blood && s.blood !== 'unknown' ? s.blood : null;
  if (!height) missing.push({ id: 'height', label: t('care.bxHeight'), onPress: () => open('height') });
  if (!weight) missing.push({ id: 'weight', label: t('care.bxWeight'), onPress: () => open('weight') });
  if (!s.bp) missing.push({ id: 'bp', label: t('care.bxBp'), onPress: () => router.push('/tools/meter' as never) });
  if (!blood) missing.push({ id: 'blood', label: t('care.blood'), onPress: () => open('blood') });

  const units = (
    <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', alignSelf: 'flex-start', borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.pill, overflow: 'hidden' }}>
      {(['us', 'metric'] as const).map((u) => {
        const on = (u === 'metric') === metric;
        return (
          <Pressable
            key={u}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t(u === 'us' ? 'care.bodyUnitsUs' : 'care.bodyUnitsMetric')}
            hitSlop={6}
            onPress={() => store({ ...b, units: u })}
            style={{ paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', backgroundColor: on ? c.primary : 'transparent' }}>
            <Text style={[Type.footnote, { fontWeight: '700', color: on ? c.onPrimary : c.text }]}>{u === 'us' ? 'ft · lb' : 'cm · kg'}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  // A number box with its unit beside it: the person types only the number.
  const field = (label: string, value: string, onChange: (v: string) => void, ph: string, id: string, unit: string) => (
    <View key={id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.sm, paddingHorizontal: 10, minHeight: 44, flexGrow: 1, minWidth: 90 }}>
      <TextInput
        testID={id}
        value={value}
        onChangeText={(v) => onChange(v.replace(/[^0-9.,]/g, ''))}
        placeholder={ph}
        placeholderTextColor={c.textSecondary}
        accessibilityLabel={`${label} (${unit})`}
        keyboardType="decimal-pad"
        inputMode="decimal"
        style={{ flex: 1, color: c.text, fontSize: 17, paddingVertical: 10 }}
      />
      <Text importantForAccessibility="no" style={[Type.body, { color: c.textSecondary }]}>{unit}</Text>
    </View>
  );

  return (
    <GlassCard gap={10} padding={14} testID="you-basics">
      {height || weight || m || s.bp || blood ? (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {tile('height', t('care.bxHeight'), height, () => open('height'))}
        {tile('weight', t('care.bxWeight'), weight, () => open('weight'))}
        {tile('bmi', t('care.bxBmi'), m ? String(m) : null, () => router.push('/you/profile' as never))}
        {tile('bp', t('care.bxBp'), s.bp ? `${s.bp} mmHg` : null, () => router.push('/tools/meter' as never))}
        {tile('blood', t('care.blood'), blood, () => open('blood'))}
      </View>
      ) : null}
      {missing.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {missing.map((x) => (
            <ActionPill key={x.id} testID={`basics-add-${x.id}`} icon="+" label={x.label} a11y={t('care.bxAdd', { name: x.label })} onPress={x.onPress} />
          ))}
        </View>
      ) : null}
      {edit === 'height' || edit === 'weight' ? (
        <View style={{ gap: 8 }}>
          {units}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {edit === 'height'
              ? metric
                ? field(t('care.bodyHeight'), cm, setCm, '178', 'basics-height-cm', 'cm')
                : [field(t('care.bodyHeight'), ft, setFt, '5', 'basics-height-ft', 'ft'), field(t('care.bodyHeight'), inch, setInch, '10', 'basics-height-in', 'in')]
              : field(t('care.bodyWeight'), w, setW, lw ? String(metric ? Math.round(lw.lb / 2.20462) : lw.lb) : metric ? '77' : '170', 'basics-weight', metric ? 'kg' : 'lb')}
          </View>
          <View style={{ flexDirection: 'row' }}>
            <ActionPill primary testID="basics-save" label={t('care.bodySave')} onPress={save} />
          </View>
        </View>
      ) : null}
      {edit === 'blood' ? (
        <BloodTypePicker
          personId={personId}
          value={s.blood}
          onChange={(v) => {
            setS({ ...s, blood: v });
            setEdit(null);
          }}
        />
      ) : null}
      <Pressable
        testID="basics-phone"
        accessibilityRole="link"
        onPress={() => router.push('/you/profile' as never)}
        style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: c.link, fontWeight: '700' }}>{`${t('care.bxPhone', { done: String(s.phone.done), n: String(s.phone.total) })} ›`}</Text>
      </Pressable>
    </GlassCard>
  );
}

