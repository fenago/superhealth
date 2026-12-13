import * as Location from 'expo-location';
import { intlLocale, ttsLocale } from '@/lib/languages';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { labsFor } from '@/components/first-steps';
import { GlassCard } from '@/components/glass';
import { Field } from '@/components/tool-ui';
import { Button, Chip, H, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { LAB_MAP_QUERY, LAB_NAMES, LAB_TESTS, type LabId, type LabTestId } from '@/data/lab-tests';
import { useT, type MessageKey } from '@/i18n';
import { useTheme } from '@/hooks/use-theme';
import { announce, success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { fastingHours, stopEatingAt, visitPrice, type LabHint, type LabPlace, type LabVisit } from '@/lib/lab-day';
import { armVisit, findLabHint, forgetVisit, labArrivalSupported, labWatching, loadVisit } from '@/lib/lab-day-run';
import { useMemory } from '@/lib/memory';
import { usePlan } from '@/lib/onboarding';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TIMES = ['07:00', '08:00', '09:00', '10:00', '11:00', '14:00'];

/** Opens the phone's maps app searching near the person. The location only goes to the maps app. */
function mapsUrl(q: string) {
  const e = encodeURIComponent(q);
  return Platform.OS === 'android' ? `geo:0,0?q=${e}` : `https://maps.apple.com/?q=${e}`;
}

/** Lab-day alerts: a fasting reminder the evening before and a note with your price when you arrive. */
export default function LabDay() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const mem = useMemory();
  const plan = usePlan();
  const [saved, setSaved] = useState<LabVisit | null>(null);
  const [on, setOn] = useState(false);
  const [hint, setHint] = useState<LabHint>(null);
  const [tests, setTests] = useState<LabTestId[]>([]);
  const [lab, setLab] = useState<LabId | null>(null);
  const [date, setDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return iso(d);
  });
  const [time, setTime] = useState<string | null>('08:00');
  const [place, setPlace] = useState<LabPlace | null>(null);
  const [address, setAddress] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [needSettings, setNeedSettings] = useState(false);

  const age = parseInt(mem.form.age, 10);
  const planTests = useMemo(() => labsFor(mem.form.on, Number.isFinite(age) ? age : undefined), [mem.form.on, age]);

  useEffect(() => {
    loadVisit().then((v) => {
      setSaved(v);
      if (v) {
        setTests(v.tests);
        setLab(v.lab);
        setDate(v.date);
        setTime(v.time);
        setPlace(v.place);
      }
    });
    labWatching().then(setOn);
  }, []);

  useEffect(() => {
    if (!plan.loaded) return;
    findLabHint({ opened: !!plan.opened.labs, done: !!plan.done.labs, tests: planTests }).then(setHint);
  }, [plan.loaded, plan.opened.labs, plan.done.labs, planTests]);

  const days = useMemo(
    () =>
      Array.from({ length: 10 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() + i);
        return { id: iso(d), label: d.toLocaleDateString(intlLocale(lang), { weekday: 'short', month: 'short', day: 'numeric' }) };
      }),
    [lang],
  );

  const draft: LabVisit = { tests, lab, place, date, time, source: hint && tests.join() === hint.tests.join() ? hint.source : 'manual' };
  const price = visitPrice(draft);
  const hours = fastingHours(draft);
  const stop = stopEatingAt(draft);
  const name = (id: LabTestId) => t(`labs.t_${id}` as MessageKey);
  const clock = (ms: number) => new Date(ms).toLocaleString(intlLocale(lang), { weekday: 'short', hour: 'numeric', minute: '2-digit' });

  const toggle = (id: LabTestId) => setTests((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));

  const locate = async (how: 'here' | 'address') => {
    setMsg('');
    setBusy(true);
    try {
      // Android needs location permission before geocoding; iOS asks only for "here".
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted && (how === 'here' || Platform.OS === 'android')) throw new Error(t('labday.locOff'));
      if (how === 'here') {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        setPlace({ name: lab ? LAB_NAMES[lab] : t('labday.labOther'), lat: pos.coords.latitude, lng: pos.coords.longitude, address: t('labday.placeHere') });
      } else {
        const hits = await Location.geocodeAsync(address.trim());
        if (!hits.length) throw new Error(t('labday.noAddr'));
        setPlace({ name: lab ? LAB_NAMES[lab] : t('labday.labOther'), lat: hits[0].latitude, lng: hits[0].longitude, address: address.trim() });
      }
      success();
    } catch (e: any) {
      setMsg(e?.message || t('labday.noAddr'));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!tests.length) return setMsg(t('labday.needTest'));
    setBusy(true);
    setMsg('');
    setNeedSettings(false);
    try {
      const r = await armVisit(draft, lang);
      setSaved(draft);
      setOn(r.watching);
      const PROBLEM = { unsupported: 'labday.pUnsupported', location: 'labday.pLocation', always: 'labday.pAlways', notifications: 'labday.pNotifications' } as const;
      const text = r.problem
        ? t(PROBLEM[r.problem])
        : !hours
          ? t('labday.savedNoFast')
          : draft.place
            ? t('labday.saved')
            : t('labday.savedNoPlace');
      setNeedSettings(r.problem === 'always' || r.problem === 'location' || r.problem === 'notifications');
      setMsg(r.reminderAt ? `${text} ${t('labday.reminderAt', { when: clock(r.reminderAt) })}` : text);
      announce(text);
      if (!r.problem) success();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen noTopInset>
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('labday.title')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('labday.sub')}</Muted>
      </View>

      {hint && !saved ? (
        <GlassCard tint="accent" gap={8} testID="labday-hint">
          <Text style={[Type.headline, { color: c.text }]}>{t('labday.foundH')}</Text>
          <Text style={{ color: c.text, fontSize: 15 }}>{t(hint.source === 'report' ? 'labday.foundReport' : 'labday.foundPlan', { tests: hint.tests.map(name).join(', ') })}</Text>
          <Button title={t('labday.usePick')} variant="ghost" onPress={() => setTests(hint.tests)} testID="labday-use-hint" />
        </GlassCard>
      ) : null}

      <GlassCard gap={10}>
        <H level={3}>{t('labday.testsH')}</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {LAB_TESTS.map((x) => (
            <Chip key={x.id} label={name(x.id)} selected={tests.includes(x.id)} onPress={() => toggle(x.id)} />
          ))}
        </View>

        <H level={3}>{t('labday.labH')}</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(['jason', 'quest', 'labcorp'] as LabId[]).map((l) => (
            <Chip key={l} label={LAB_NAMES[l]} selected={lab === l} onPress={() => setLab(l)} />
          ))}
          <Chip label={t('labday.labOther')} selected={lab === null} onPress={() => setLab(null)} />
        </View>

        <H level={3}>{t('labday.dayH')}</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {days.map((d) => (
            <Chip key={d.id} label={d.label} selected={date === d.id} onPress={() => setDate(d.id)} />
          ))}
        </View>

        <H level={3}>{t('labday.timeH')}</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {TIMES.map((x) => (
            <Chip key={x} label={new Date(`2000-01-01T${x}:00`).toLocaleTimeString(intlLocale(lang), { hour: 'numeric', minute: '2-digit' })} selected={time === x} onPress={() => setTime(x)} />
          ))}
          <Chip label={t('labday.timeUnsure')} selected={time === null} onPress={() => setTime(null)} />
        </View>
      </GlassCard>

      <GlassCard gap={10}>
        <H level={3}>{t('labday.placeH')}</H>
        <Button
          title={lab ? t('labday.findNear', { lab: LAB_NAMES[lab] }) : t('labday.findNearAny')}
          variant="ghost"
          onPress={() => Linking.openURL(mapsUrl(lab ? LAB_MAP_QUERY[lab] : 'Labcorp OR Quest Diagnostics')).catch(() => {})}
          testID="labday-find"
        />
        <Muted>{t('labday.findNote')}</Muted>
        <Button title={busy ? t('labday.saving') : t('labday.atLab')} variant="ghost" onPress={() => locate('here')} testID="labday-here" />
        <Muted>{t('labday.typeAddr')}</Muted>
        <Field value={address} onChangeText={setAddress} placeholder={t('labday.addrPh')} accessibilityLabel={t('labday.typeAddr')} testID="labday-address" />
        {address.trim().length > 6 ? <Button title={busy ? t('labday.saving') : t('labday.saveAddr')} variant="ghost" onPress={() => locate('address')} testID="labday-geocode" /> : null}
        {place ? <Text style={{ color: c.text, fontSize: 15 }}>{t('labday.placeSaved', { place: place.address || place.name })}</Text> : null}
      </GlassCard>

      {tests.length ? (
        <GlassCard tint="primary" gap={8} testID="labday-summary">
          <Text style={[Type.headline, { color: c.text }]}>{t('labday.summaryH')}</Text>
          {price != null ? (
            <>
              <Text style={[Type.title2, { color: c.text }]}>{t('labday.price', { price: `$${price}` })}</Text>
              <Muted>{lab ? t('labday.priceNote', { lab: LAB_NAMES[lab] }) : t('labday.priceNoteAny')}</Muted>
            </>
          ) : null}
          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
            {hours ? t('labday.fastYes', { hours }) : t('labday.fastNo')}
            {hours && stop ? ` ${t('labday.fastStop', { time: clock(stop) })}` : ''}
          </Text>
          {hours ? <Muted>{t('labday.medsAsk')}</Muted> : null}
          <Text style={{ color: c.text, fontSize: 15 }}>{t('labday.bring')}</Text>
          <Muted style={{ fontSize: 12.5 }}>{t('labday.labRules')}</Muted>
          <Button title={busy ? t('labday.saving') : t('labday.save')} onPress={save} testID="labday-save" />
        </GlassCard>
      ) : null}

      {msg ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15, lineHeight: 21 }} testID="labday-msg">
          {msg}
        </Text>
      ) : null}
      {needSettings ? <Button title={t('labday.openSettings')} variant="ghost" onPress={() => Linking.openSettings().catch(() => {})} /> : null}

      {saved ? (
        <GlassCard gap={8} testID="labday-saved">
          <Muted>{on ? t('labday.watching') : t('labday.notWatching')}</Muted>
          <Button
            title={t('labday.forget')}
            variant="ghost"
            onPress={async () => {
              await forgetVisit();
              setSaved(null);
              setOn(false);
              setMsg(t('labday.forgotten'));
            }}
            testID="labday-forget"
          />
        </GlassCard>
      ) : null}

      <Muted style={{ fontSize: 12.5 }}>{t('labday.privacy')}</Muted>
      {!labArrivalSupported ? <Muted style={{ fontSize: 12.5 }}>{t('labday.noArrivalHere')}</Muted> : null}
      <NextSteps id="labday" />
    </Screen>
  );
}
