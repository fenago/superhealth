import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { ActionPill, ChoiceChip } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { bmi, ftIn, latestWeight, loadBody, parseHeight, parseWeight, saveBody, weightChange, withWeight, type Body, type Drink, type Smoke } from '@/lib/body-basics';

/**
 * "Body basics": height, weight (each one dated, so change shows over time), waist, smoking, alcohol
 * and exercise. Tap answers where possible. The AI reads them with the profile (ai-profile.ts).
 */
export function BodyCard({ personId }: { personId: string }) {
  const c = useTheme();
  const t = useT();
  const [b, setB] = useState<Body | null>(null);
  const [editing, setEditing] = useState(false);
  const [h, setH] = useState('');
  const [w, setW] = useState('');
  const [waist, setWaist] = useState('');
  useEffect(() => {
    loadBody(personId).then((x) => {
      setB(x);
      // Nothing saved yet: the form stays open until Save (a tap on a choice must not close it).
      setEditing(!x.heightIn && !x.weights?.length && !x.smoke && !x.drink && x.activeDays === undefined);
      setH(x.heightIn ? ftIn(x.heightIn).replace(' ft ', "'").replace(' in', '"') : '');
      setWaist(x.waistIn ? String(x.waistIn) : '');
    });
  }, [personId]);
  if (!b) return null;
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
    const hi = parseHeight(h);
    if (hi) next.heightIn = hi;
    const lb = parseWeight(w);
    if (lb) next = withWeight(next, lb);
    const wi = Number(waist);
    if (wi >= 15 && wi <= 90) next.waistIn = wi;
    update(next);
    setW('');
    setEditing(false);
  };
  const field = (label: string, value: string, onChange: (v: string) => void, ph: string, id: string) => (
    <View style={{ gap: 4, flexGrow: 1, minWidth: 120 }}>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{label}</Text>
      <TextInput
        testID={id}
        value={value}
        onChangeText={onChange}
        placeholder={ph}
        placeholderTextColor={c.textSecondary}
        accessibilityLabel={label}
        style={{ color: c.text, borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.sm, padding: 10, fontSize: 17, minHeight: 44 }}
      />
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
        {has && !editing ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setEditing((e) => !e)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontWeight: '700' }}>{t('care.bodyUpdate')}</Text>
          </Pressable>
        ) : null}
      </View>
      {!has ? <Text style={[Type.body, { color: c.textSecondary }]}>{t('care.bodyWhy')}</Text> : null}
      {!editing && has ? (
        <View style={{ gap: 4 }}>
          {b.heightIn ? <Text selectable style={[Type.body, { color: c.text }]}>{t('care.bodyHeightIs', { v: ftIn(b.heightIn) })}</Text> : null}
          {lw ? (
            <Text selectable style={[Type.body, { color: c.text }]}>
              {t('care.bodyWeightIs', { v: String(lw.lb), date: new Date(lw.at).toLocaleDateString() })}
              {ch && ch.lb ? ` · ${t('care.bodyChange', { v: `${ch.lb > 0 ? '+' : ''}${ch.lb}`, date: new Date(ch.since).toLocaleDateString() })}` : ''}
            </Text>
          ) : null}
          {m ? <Text selectable style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.bodyBmi', { v: String(m) })}</Text> : null}
          {b.waistIn ? <Text selectable style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.bodyWaistIs', { v: String(b.waistIn) })}</Text> : null}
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
            {field(t('care.bodyHeight'), h, setH, `5'10"`, 'body-height')}
            {field(t('care.bodyWeight'), w, setW, lw ? `${lw.lb} lb` : '170 lb', 'body-weight')}
            {field(t('care.bodyWaist'), waist, setWaist, '34', 'body-waist')}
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
