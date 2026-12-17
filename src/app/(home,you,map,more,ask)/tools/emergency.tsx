import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, Switch, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { makeQr, QrCode } from '@/components/qr';
import { openLink } from '@/components/rich-text';
import { SafetyBar } from '@/components/safety-bar';
import { ShareButton } from '@/components/share-button';
import { Field, Label } from '@/components/tool-ui';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { draftIce, EMPTY_ICE, ICE_FIELDS, ICE_FROM_RECORD, ICE_LABELS, iceText, loadIce, saveIce, type Contact, type EmergencyInfo } from '@/lib/emergency';
import { success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { savePDF } from '@/lib/pdf';
import { emergencyHTML } from '@/lib/share';
import { usePeople } from '@/lib/people';

const L = ICE_LABELS;
const FIELDS = ICE_FIELDS;
// On a phone these come live from the person's record in You, so they are shown, not typed again.
const FROM_RECORD: Partial<Record<keyof EmergencyInfo, string>> = ICE_FROM_RECORD ? { allergies: '/you/allergies', conditions: '/you/conditions', meds: '/you/meds' } : {};

/** Emergency card: what first responders need in the first minute. QR code, wallet card and Lock Screen widget. */
/**
 * Android: open the phone's Emergency information (Safety app or Settings), which shows on the
 * emergency call screen without unlocking. Phone makers differ, so fall back to Settings.
 */
function openEmergencyInfo() {
  Linking.sendIntent('android.telephony.action.EMERGENCY_ASSISTANCE')
    .catch(() => Linking.sendIntent('android.settings.SETTINGS'))
    .catch(() => {});
}

export default function Emergency() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const { lang } = useLang();
  const [info, setInfo] = useState<EmergencyInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EmergencyInfo>(EMPTY_ICE);

  useEffect(() => {
    let alive = true;
    loadIce().then(async (v) => {
      if (!alive) return;
      if (v) {
        setInfo(v);
        setEditing(false);
      } else {
        setDraft(await draftIce());
        setEditing(true);
        setInfo(null);
      }
    });
    return () => {
      alive = false;
    };
  }, [active]);

  const save = async () => {
    const v = { ...draft, contacts: draft.contacts.filter((x) => x.name.trim() || x.phone.trim()) };
    await saveIce(v);
    setInfo(v);
    setEditing(false);
    success();
  };

  const set = (k: keyof EmergencyInfo, val: string | boolean) => setDraft((d) => ({ ...d, [k]: val }));
  const setContact = (i: number, k: keyof Contact, val: string) =>
    setDraft((d) => ({ ...d, contacts: d.contacts.map((x, j) => (j === i ? { ...x, [k]: val } : x)) }));

  const printCard = async (v: EmergencyInfo) => {
    await savePDF(emergencyHTML(v, lang, makeQr(iceText(v)).createDataURL(4, 2)), 'Emergency card');
  };

  // First thing on the card in both states: people reach this screen from Simple mode's big Emergency button.
  const call911 = (
    <GlassButton
      testID="ice-call-911"
      title={t('safety.call911')}
      icon="phone.fill"
      variant="danger"
      size="lg"
      onPress={() => openLink('tel:911')}
    />
  );

  if (editing) {
    return (
      <Screen noTopInset>
        {call911}
        <FadeIn index={0} style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
            {t('toolsa.iceTitle')}
          </Text>
          <Muted style={{ fontSize: 15.5 }}>{t('toolsa.iceIntro')}</Muted>
          <Text style={[Type.callout, { color: c.text, fontWeight: '600' }]}>{t('safety.iceCheckLines')}</Text>
        </FadeIn>
        <GlassCard gap={10}>
          <Label>{t('toolsa.adminName')}</Label>
          <Field value={draft.name} onChangeText={(t) => set('name', t)} placeholder={t('toolsa.iceFullName')} />
          {FIELDS.map((k) => (
            <View key={k} style={{ gap: 6 }}>
              <Label>{L[k]}</Label>
              {FROM_RECORD[k] ? (
                <View style={{ gap: 2 }}>
                  <Text style={[Type.body, { color: c.text }]}>{String(draft[k] ?? '') || t('safety.iceNotEntered')}</Text>
                  <Text accessibilityRole="link" onPress={() => router.push(FROM_RECORD[k] as never)} style={[Type.subheadline, { color: c.link, fontWeight: '600', paddingVertical: 6 }]}>
                    {t('you.changeInYou')} ›
                  </Text>
                </View>
              ) : (
              <Field
                value={String(draft[k] ?? '')}
                onChangeText={(t) => set(k, t)}
                multiline={k === 'meds' || k === 'conditions' || k === 'notes'}
                placeholder={k === 'allergies' ? t('toolsa.iceAllergiesPlaceholder') : k === 'devices' ? t('toolsa.iceDevicesPlaceholder') : k === 'language' ? t('toolsa.iceLanguagePlaceholder') : ''}
              />
              )}
            </View>
          ))}
        </GlassCard>
        <GlassCard gap={10}>
          <Text style={[Type.headline, { color: c.text }]}>{t('toolsa.iceWhoToCall')}</Text>
          {draft.contacts.map((x, i) => (
            <View key={i} style={{ gap: 6 }}>
              <Field value={x.name} onChangeText={(t) => setContact(i, 'name', t)} placeholder={t('toolsa.adminName')} />
              <Field value={x.relation} onChangeText={(t) => setContact(i, 'relation', t)} placeholder={t('toolsa.iceRelation')} />
              <Field value={x.phone} onChangeText={(t) => setContact(i, 'phone', t)} placeholder={t('toolsa.icePhone')} keyboardType="phone-pad" />
            </View>
          ))}
          {draft.contacts.length < 3 ? <GlassButton title={t('toolsa.iceAddContact')} variant="glass" icon="plus" onPress={() => setDraft((d) => ({ ...d, contacts: [...d.contacts, { name: '', relation: '', phone: '' }] }))} /> : null}
        </GlassCard>
        <GlassCard gap={8}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <Text style={[Type.callout, { color: c.text, flex: 1 }]}>{t('toolsa.iceShowOnLock')}</Text>
            <Switch value={draft.showOnLock} onValueChange={(v) => set('showOnLock', v)} />
          </View>
        </GlassCard>
        <GlassButton testID="ice-save" title={t('toolsa.iceSave')} size="lg" onPress={save} />
        {info ? <GlassButton title={t('toolsa.cancel')} variant="glass" onPress={() => setEditing(false)} /> : null}
        <GlassButton testID="ice-fast" title={t('fast.sheetRow')} variant="glass" icon="brain.head.profile" onPress={() => router.push('/tools/fast' as never)} />
        <SafetyBar full />
      </Screen>
    );
  }

  if (!info) return <Screen noTopInset>{call911}</Screen>;
  const call = info.contacts.find((x) => x.phone);
  return (
    <Screen noTopInset>
      {call911}
      <View style={{ borderWidth: 3, borderColor: c.danger, borderRadius: 18, padding: 16, gap: 10, backgroundColor: c.surface }}>
        <Text style={{ color: c.danger, fontWeight: '900', fontSize: 20, letterSpacing: 1 }}>EMERGENCY · EMERGENCIA</Text>
        {info.name ? <Text style={[Type.title2, { color: c.text }]}>{info.name}</Text> : null}
        {FIELDS.filter((k) => info[k]).map((k) => (
          <View key={k}>
            <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{L[k]}</Text>
            <Text style={[Type.body, { color: c.text }]}>{String(info[k])}</Text>
          </View>
        ))}
        {!info.allergies ? (
          <View>
            <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{L.allergies}</Text>
            <Text style={[Type.body, { color: c.text }]}>{t('safety.iceNotEntered')}</Text>
          </View>
        ) : null}
        {info.contacts.map((x) => (
          <GlassButton key={x.phone + x.name} title={x.relation ? t('toolsa.iceCallNameRel', { name: x.name, relation: x.relation }) : t('toolsa.iceCallName', { name: x.name })} icon="phone.fill" variant="danger" onPress={() => openLink('tel:' + x.phone.replace(/[^0-9+]/g, ''))} />
        ))}
        <View style={{ alignItems: 'center', gap: 6, paddingTop: 6 }}>
          <QrCode text={iceText(info)} size={220} />
          <Muted style={{ textAlign: 'center' }}>{t('toolsa.iceQrNote')}</Muted>
        </View>
      </View>

      <GlassButton title={t('toolsa.icePrint')} icon="printer" variant="glass" onPress={() => printCard(info)} />
      <ShareButton kind="emergency" info={info} label={t('toolsa.iceShareFamily')} />
      <GlassButton title={t('toolsa.edit')} icon="pencil" variant="glass" onPress={() => {
        setDraft(info);
        setEditing(true);
      }} />

      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>{t('toolsa.iceLockTitle')}</Text>
        {Platform.OS === 'ios' ? (
          <Muted>{t('toolsa.iceLockIos')}</Muted>
        ) : (
          <Muted>{t('toolsa.iceLockAndroid')}</Muted>
        )}
        {Platform.OS === 'ios' ? <GlassButton title={t('toolsa.iceOpenMedicalId')} variant="glass" onPress={() => openLink('x-apple-health://')} /> : null}
        {Platform.OS === 'android' ? <GlassButton title={t('toolsa.iceOpenEmergencyInfo')} variant="glass" icon="cross.case" onPress={openEmergencyInfo} /> : null}
        {!call ? <Muted style={{ color: c.danger }}>{t('toolsa.iceAddOne')}</Muted> : null}
      </GlassCard>
      <GlassButton testID="ice-fast-view" title={t('fast.sheetRow')} variant="glass" icon="brain.head.profile" onPress={() => router.push('/tools/fast' as never)} />
      <SafetyBar full />
    </Screen>
  );
}
