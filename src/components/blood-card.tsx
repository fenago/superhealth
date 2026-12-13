import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';

import { ActionPill, BloodTypePicker } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { ALL_TYPES, BLOOD_DRIVE_URL, bloodWords, explainBlood, pairNote, type BloodT } from '@/data/blood-types';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { getBloodType, type BloodAnswer } from '@/lib/blood-type';
import { useLang } from '@/lib/i18n';
import { usePeople, type Person } from '@/lib/people';
import { loadForm } from '@/lib/profile';

/** 8 small boxes; the ones that match are filled. Read aloud as a list of types. */
function TypeGrid({ label, on }: { label: string; on: BloodT[] }) {
  const c = useTheme();
  return (
    <View style={{ gap: 6 }} accessible accessibilityRole="text" accessibilityLabel={`${label}: ${on.join(', ')}`}>
      <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {ALL_TYPES.map((b) => {
          const yes = on.includes(b);
          return (
            <View
              key={b}
              style={{
                minWidth: 48,
                paddingVertical: 6,
                alignItems: 'center',
                borderRadius: Radius.sm,
                backgroundColor: yes ? c.primary : 'transparent',
                borderWidth: 1,
                borderColor: yes ? c.primary : c.glassStroke,
              }}>
              <Text style={{ color: yes ? c.onPrimary : c.textSecondary, fontWeight: '800', fontSize: 15, textDecorationLine: yes ? 'none' : 'line-through' }}>{b}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/**
 * "Your blood type": pick it, or see what it means in plain words, who you can get red cells from and
 * give to, how common it is, why it matters (transfusion, Rh in pregnancy), donation, and a calm Rh
 * note between family members. Unknown → the tip to ask for an ABO and Rh test.
 */
export function BloodCard({ personId }: { personId: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { people } = usePeople();
  const [blood, setBlood] = useState<BloodAnswer | null>(null);
  const [family, setFamily] = useState<{ id: string; name: string; type: BloodT; relation: Person['relation']; sex: string }[]>([]);
  const [mySex, setMySex] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    getBloodType(personId).then(setBlood).catch(() => {});
    loadForm(personId)
      .then((f) => setMySex(f?.sex ?? ''))
      .catch(() => {});
    Promise.all(
      people
        .filter((p) => p.id !== personId)
        .map(async (p) => ({
          id: p.id,
          name: p.name,
          relation: p.relation,
          type: (await getBloodType(p.id).catch(() => null)) as BloodAnswer | null,
          sex: (await loadForm(p.id).catch(() => null))?.sex ?? '',
        })),
    ).then((all) => setFamily(all.filter((x): x is typeof x & { type: BloodT } => !!x.type && x.type !== 'unknown')));
  }, [personId, people]);
  const w = bloodWords(lang);
  const me = people.find((p) => p.id === personId);
  const known = blood && blood !== 'unknown' ? (blood as BloodT) : null;
  const x = known ? explainBlood(known, lang) : null;

  return (
    <GlassCard gap={10} testID="blood-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text, flexShrink: 1 }]}>
          {w.title}
          {known ? <Text style={{ color: c.primary }}> · {known}</Text> : null}
        </Text>
        {blood ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('care.edit')} hitSlop={10} onPress={() => setEditing((e) => !e)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontWeight: '700' }}>{t('care.edit')}</Text>
          </Pressable>
        ) : null}
      </View>
      {!blood || editing ? (
        <BloodTypePicker
          value={blood}
          personId={personId}
          onChange={(v) => {
            setBlood(v);
            setEditing(false);
          }}
        />
      ) : null}
      {blood === 'unknown' && !editing ? <Text style={[Type.body, { color: c.text }]}>{w.unknownTip}</Text> : null}
      {x && !editing ? (
        <>
          <Text style={[Type.body, { color: c.text }]}>
            {x.letter} {x.rh}
          </Text>
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>{x.common}</Text>
          <TypeGrid label={w.receive} on={x.receivesFrom} />
          {open ? (
            <>
              <TypeGrid label={w.give} on={x.donatesTo} />
              <Text style={[Type.body, { color: c.text }]}>{x.why}</Text>
              {x.pregnancy ? <Text style={[Type.body, { color: c.text }]}>{x.pregnancy}</Text> : null}
              {family.map((f) => {
                // The Rh pregnancy note is only for partners (you and your partner), never parents or children.
                const partners = (personId === 'me' && f.relation === 'partner') || (f.id === 'me' && me?.relation === 'partner');
                const note = partners ? (pairNote({ name: me?.name || t('care.blood'), type: known!, sex: mySex }, { name: f.name, type: f.type, sex: f.sex }, lang) ?? w.pairNone) : null;
                return (
                  <Text key={f.id} style={[Type.body, { color: c.text }]}>
                    {`${f.name}: ${f.type}. `}
                    {note ?? ''}
                  </Text>
                );
              })}
              <Text style={[Type.body, { color: c.text }]}>
                {x.donate} {x.donateYou}
              </Text>
              <View style={{ flexDirection: 'row' }}>
                <ActionPill label={w.findDrive} onPress={() => Linking.openURL(BLOOD_DRIVE_URL).catch(() => {})} />
              </View>
            </>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontWeight: '700' }}>{open ? t('care.less') : t('care.more')}</Text>
          </Pressable>
        </>
      ) : null}
    </GlassCard>
  );
}

/**
 * Labs hub, first steps: "Have past lab results? Ask your doctor's office to send them — then add
 * them here", and, when the blood type isn't known, the tip to add an ABO and Rh test next time.
 */
export function LabsAskCard() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const [blood, setBlood] = useState<BloodAnswer | null | undefined>(undefined);
  useEffect(() => {
    getBloodType(active).then(setBlood).catch(() => setBlood(null));
  }, [active]);
  return (
    <GlassCard gap={8} testID="labs-ask">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('care.labsAskTitle')}
      </Text>
      <Text style={[Type.body, { color: c.textSecondary }]}>{t('care.labsAskBody')}</Text>
      {blood === null || blood === 'unknown' ? <Text style={[Type.subheadline, { color: c.text }]}>{bloodWords(lang).unknownTip}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <ActionPill primary testID="labs-ask-request" label={t('care.reqTitle')} onPress={() => router.push('/you/request-labs' as never)} />
      </View>
    </GlassCard>
  );
}
