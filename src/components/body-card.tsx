import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { ActionPill, ChoiceChip } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { bmi, ftIn, latestWeight, loadBody, parseWeight, saveBody, weightChange, withWeight, type Body, type Drink, type Smoke } from '@/lib/body-basics';
import { onDataChanged } from '@/lib/repo/base';

/**
 * "Body basics": height, weight (each one dated, so change shows over time), waist, smoking, alcohol
 * and exercise. Tap answers where possible. The AI reads them with the profile (ai-profile.ts).
 */
/** Feet + inches (two plain numbers) → inches; 3–8 ft. */
export function heightFrom(ft: string, inch: string): number | undefined {
  const f = Number(ft || 0);
  const n = Number((inch || '0').replace(',', '.'));
  const total = f * 12 + n;
  return f >= 3 && f <= 8 && n >= 0 && n < 12 ? total : undefined;
}

export function BodyCard({ personId, edit }: { personId: string; /** Open the form right away (from "Update your weight"). */ edit?: boolean }) {
  const c = useTheme();
  const t = useT();
  const [b, setB] = useState<Body | null>(null);
  const [editing, setEditing] = useState(false);
  // Plain numbers only (owner: "5 and 10", "170", never typed units): feet + inches, or centimeters.
  const [ft, setFt] = useState('');
  const [inch, setInch] = useState('');
  const [cm, setCm] = useState('');
  const [w, setW] = useState('');
  const [waist, setWaist] = useState('');
  const fillFrom = (x: Body) => {
    const m = x.units === 'metric';
    setFt(x.heightIn ? String(Math.floor(x.heightIn / 12)) : '');
    setInch(x.heightIn ? String(Math.round(x.heightIn % 12)) : '');
    setCm(x.heightIn ? String(Math.round(x.heightIn * 2.54)) : '');
    setWaist(x.waistIn ? String(m ? Math.round(x.waistIn * 2.54) : x.waistIn) : '');
  };
  useEffect(() => {
    let live = true;
    // loadBody reads the person's records (and copies old body basics into them once).
    loadBody(personId).then((x) => {
      if (!live) return;
      setB(x);
      // Nothing saved yet: the form stays open until Save (a tap on a choice must not close it).
      setEditing(!!edit || (!x.heightIn && !x.weights?.length && !x.smoke && !x.drink && x.activeDays === undefined));
      fillFrom(x);
    });
    // A weight from Apple Health / Health Connect, or an edit made elsewhere, shows here too.
    const off = onDataChanged(() => {
      loadBody(personId).then((x) => live && setB(x));
    });
    return () => {
      live = false;
      off();
    };
  }, [personId, edit]);
  if (!b) return null;
  const metric = b.units === 'metric';
  const has = !!(b.heightIn || b.weights?.length || b.smoke || b.drink || b.activeDays !== undefined);
  const lw = latestWeight(b);
  const ch = weightChange(b);
  const m = bmi(b);
  const update = (next: Body) => {
    setB(next);
    saveBody(personId, next).catch(() => {});
  };
  const save = () => {
    let next = { ...b };
    const hi = metric ? (Number(cm) >= 90 && Number(cm) <= 250 ? Math.round((Number(cm) / 2.54) * 10) / 10 : undefined) : heightFrom(ft, inch);
    if (hi) next.heightIn = hi;
    const wn = Number(w.replace(',', '.'));
    const lb = metric ? (wn >= 20 && wn <= 320 ? Math.round(wn * 2.20462 * 10) / 10 : undefined) : parseWeight(w);
    if (lb) next = withWeight(next, lb);
    const wi = Number(waist.replace(',', '.')) / (metric ? 2.54 : 1);
    if (wi >= 15 && wi <= 90) next.waistIn = Math.round(wi * 10) / 10;
    update(next);
    setW('');
    setEditing(false);
  };
  const setUnits = (u: 'us' | 'metric') => {
    const next = { ...b, units: u };
    setB(next);
    saveBody(personId, next).catch(() => {});
    fillFrom(next);
  };
  // A number box with its unit written beside it (the person types only the number).
  const field = (label: string, value: string, onChange: (v: string) => void, ph: string, id: string, unit: string, minWidth = 120) => (
    <View style={{ gap: 4, flexGrow: 1, minWidth }}>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.sm, paddingHorizontal: 10, minHeight: 44 }}>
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
    </View>
  );
  const pick = <K extends 'smoke' | 'drink'>(k: K, opts: Body[K][]) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {opts.map((o) => (
        <ChoiceChip key={String(o)} label={t(`care.body_${k}_${o}` as MessageKey)} selected={b[k] === o} onPress={() => update({ ...b, [k]: o })} />
      ))}
    </View>
  );
  return (
    <GlassCard gap={10} testID="body-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text, flexShrink: 1 }]}>
          {t('care.bodyTitle')}
        </Text>
        {editing ? (
          // A small switch, not two big buttons (owner: respect the screen). Full words for VoiceOver.
          <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.pill, overflow: 'hidden' }}>
            {(['us', 'metric'] as const).map((u) => {
              const on = (u === 'metric') === metric;
              return (
                <Pressable
                  key={u}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={t(u === 'us' ? 'care.bodyUnitsUs' : 'care.bodyUnitsMetric')}
                  hitSlop={6}
                  onPress={() => setUnits(u)}
                  style={{ paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', backgroundColor: on ? c.primary : 'transparent' }}>
                  <Text style={[Type.footnote, { fontWeight: '700', color: on ? c.onPrimary : c.text }]}>{u === 'us' ? 'ft · lb' : 'cm · kg'}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {has && !editing ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setEditing((e) => !e)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontWeight: '700' }}>{t('care.bodyUpdate')}</Text>
          </Pressable>
        ) : null}
      </View>
      {!has ? <Text style={[Type.body, { color: c.textSecondary }]}>{t('care.bodyWhy')}</Text> : null}
      {!editing && has ? (
        <View style={{ gap: 4 }}>
          {b.heightIn ? <Text selectable style={[Type.body, { color: c.text }]}>{t('care.bodyHeightIs', { v: metric ? `${Math.round(b.heightIn * 2.54)} cm` : ftIn(b.heightIn) })}</Text> : null}
          {lw ? (
            <Text selectable style={[Type.body, { color: c.text }]}>
              {t('care.bodyWeightIs', { v: metric ? `${Math.round((lw.lb / 2.20462) * 10) / 10} kg` : `${lw.lb} lb`, date: new Date(lw.at).toLocaleDateString() })}
              {ch && ch.lb ? ` · ${t('care.bodyChange', { v: `${ch.lb > 0 ? '+' : ''}${ch.lb}`, date: new Date(ch.since).toLocaleDateString() })}` : ''}
            </Text>
          ) : null}
          {m ? <Text selectable style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.bodyBmi', { v: String(m) })}</Text> : null}
          {b.waistIn ? <Text selectable style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.bodyWaistIs', { v: metric ? `${Math.round(b.waistIn * 2.54)} cm` : `${b.waistIn} in` })}</Text> : null}
          {b.smoke || b.drink || b.activeDays !== undefined ? (
            <Text selectable style={[Type.subheadline, { color: c.textSecondary }]}>
              {[
                b.smoke ? `${t('care.bodySmoke')}: ${t(`care.body_smoke_${b.smoke}` as MessageKey)}` : '',
                b.drink ? `${t('care.bodyDrink')}: ${t(`care.body_drink_${b.drink}` as MessageKey)}` : '',
                b.activeDays !== undefined ? t('care.bodyActiveIs', { n: String(b.activeDays) }) : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          ) : null}
        </View>
      ) : null}
      {editing ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {metric ? (
              field(t('care.bodyHeight'), cm, setCm, '178', 'body-height', 'cm')
            ) : (
              <>
                {field(t('care.bodyHeight'), ft, setFt, '5', 'body-height', 'ft', 90)}
                {field(' ', inch, setInch, '10', 'body-height-in', 'in', 90)}
              </>
            )}
            {field(t('care.bodyWeight'), w, setW, lw ? String(metric ? Math.round(lw.lb / 2.20462) : lw.lb) : metric ? '77' : '170', 'body-weight', metric ? 'kg' : 'lb')}
            {field(t('care.bodyWaist'), waist, setWaist, metric ? '86' : '34', 'body-waist', metric ? 'cm' : 'in')}
          </View>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('care.bodySmoke')}</Text>
          {pick('smoke', ['never', 'former', 'current'] as Smoke[])}
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('care.bodyDrink')}</Text>
          {pick('drink', ['none', 'some', 'most'] as Drink[])}
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('care.bodyActive')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {[0, 1, 3, 5, 7].map((d) => (
              <ChoiceChip key={d} label={String(d)} selected={b.activeDays === d} onPress={() => update({ ...b, activeDays: d })} />
            ))}
          </View>
          <View style={{ flexDirection: 'row' }}>
            <ActionPill primary testID="body-save" label={t('care.bodySave')} onPress={save} />
          </View>
        </>
      ) : null}
    </GlassCard>
  );
}

/**
 * My Care's compact "Your basics": how much is filled in and why it matters, one tap to the form (/you/profile).
 * The form itself no longer sits in the middle of the page (owner: a dashboard, not paperwork).
 */
export function ProfileCard({ personId }: { personId: string }) {
  const c = useTheme();
  const t = useT();
  const [n, setN] = useState<number | null>(null);
  const TOTAL = 7;
  useEffect(() => {
    let live = true;
    Promise.all([loadBody(personId), import('@/lib/blood-type').then((m) => m.getBloodType(personId)).catch(() => null)]).then(([b, blood]) => {
      const filled = [b.heightIn, b.weights?.length, b.waistIn, b.smoke, b.drink, b.activeDays !== undefined || undefined, blood && blood !== 'unknown'].filter(Boolean).length;
      if (live) setN(filled);
    });
    return () => {
      live = false;
    };
  }, [personId]);
  if (n === null) return null;
  const done = n >= TOTAL;
  return (
    <Pressable testID="you-profile" accessibilityRole="button" accessibilityHint={t('care.profileOpen')} onPress={() => import('expo-router').then(({ router }) => router.push('/you/profile' as never))} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
      <GlassCard gap={6} padding={14} tint={done ? undefined : 'primary'}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>{t('care.profileTitle')}</Text>
            <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('care.profileCount', { n: String(n), total: String(TOTAL) })}</Text>
          </View>
          <Text style={{ color: c.link, fontSize: 22, fontWeight: '600' }}>›</Text>
        </View>
        {/* A bar, so progress reads at a glance. */}
        <View importantForAccessibility="no" style={{ height: 6, borderRadius: 3, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
          <View style={{ width: `${Math.round((n / TOTAL) * 100)}%`, height: 6, backgroundColor: c.accent }} />
        </View>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{done ? t('care.profileDone') : t('care.profileWhy')}</Text>
      </GlassCard>
    </Pressable>
  );
}
