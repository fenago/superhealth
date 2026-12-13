import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Share, Switch, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { makeQr, QrCode } from '@/components/qr';
import { openLink } from '@/components/rich-text';
import { SafetyBar } from '@/components/safety-bar';
import { Field, Label } from '@/components/tool-ui';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { draftIce, EMPTY_ICE, ICE_FROM_RECORD, iceText, loadIce, saveIce, type Contact, type EmergencyInfo } from '@/lib/emergency';
import { success } from '@/lib/haptics';
import { escapeHTML, PDF_CSS, savePDF } from '@/lib/pdf';
import { usePeople } from '@/lib/people';

// English / Spanish labels, so ER staff and family can both read the card.
const L: Record<string, string> = {
  allergies: 'Allergies · Alergias',
  conditions: 'Conditions · Condiciones',
  meds: 'Medicines · Medicamentos',
  devices: 'Devices · Dispositivos',
  blood: 'Blood type · Tipo de sangre',
  language: 'Speaks · Habla',
  birth: 'Born · Nacimiento',
  doctor: 'Doctor · Médico',
  insurance: 'Insurance · Seguro',
  notes: 'Notes · Notas',
};
const FIELDS: (keyof EmergencyInfo)[] = ['allergies', 'conditions', 'meds', 'devices', 'blood', 'language', 'birth', 'doctor', 'insurance', 'notes'];
// On a phone these come live from the person's record in You, so they are shown, not typed again.
const FROM_RECORD: Partial<Record<keyof EmergencyInfo, string>> = ICE_FROM_RECORD ? { allergies: '/you/allergies', conditions: '/you/conditions', meds: '/you/meds' } : {};

/** Emergency card: what first responders need in the first minute. QR code, wallet card and Lock Screen widget. */
export default function Emergency() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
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
    const qr = makeQr(iceText(v)).createDataURL(4, 2);
    const rows = FIELDS.filter((k) => v[k])
      .map((k) => `<tr><th>${escapeHTML(L[k])}</th><td>${escapeHTML(String(v[k]))}</td></tr>`)
      .join('');
    const calls = v.contacts.map((x) => `<tr><th>Call · Llamar</th><td>${escapeHTML(`${x.name}${x.relation ? ` (${x.relation})` : ''} ${x.phone}`)}</td></tr>`).join('');
    const html = `<html><head><meta charset="utf-8"><style>${PDF_CSS}.card{border:3px solid #B42318;border-radius:12px;padding:14px;width:560px}.top{display:flex;justify-content:space-between;align-items:flex-start}h1{color:#B42318}</style></head><body>
<div class="card"><div class="top"><div><h1>EMERGENCY · EMERGENCIA</h1><div style="font-size:16px;font-weight:700">${escapeHTML(v.name)}</div></div><img src="${qr}" width="140" height="140"/></div>
<table>${rows}${calls}</table><p><small>Scan the code with any phone camera to read this card. Cut out, fold and keep in your wallet.</small></p></div></body></html>`;
    await savePDF(html, 'Emergency card');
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
            Emergency card
          </Text>
          <Muted style={{ fontSize: 15.5 }}>What paramedics and the ER need in the first minute. We filled in what Super Health already knows. Check it and add who to call.</Muted>
          <Text style={[Type.callout, { color: c.text, fontWeight: '600' }]}>{t('safety.iceCheckLines')}</Text>
        </FadeIn>
        <GlassCard gap={10}>
          <Label>Name</Label>
          <Field value={draft.name} onChangeText={(t) => set('name', t)} placeholder="Full name" />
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
                placeholder={k === 'allergies' ? 'e.g. penicillin, peanuts, or "none"' : k === 'devices' ? 'e.g. pacemaker, insulin pump, oxygen' : k === 'language' ? 'e.g. Spanish' : ''}
              />
              )}
            </View>
          ))}
        </GlassCard>
        <GlassCard gap={10}>
          <Text style={[Type.headline, { color: c.text }]}>Who to call</Text>
          {draft.contacts.map((x, i) => (
            <View key={i} style={{ gap: 6 }}>
              <Field value={x.name} onChangeText={(t) => setContact(i, 'name', t)} placeholder="Name" />
              <Field value={x.relation} onChangeText={(t) => setContact(i, 'relation', t)} placeholder="Relation (daughter, husband…)" />
              <Field value={x.phone} onChangeText={(t) => setContact(i, 'phone', t)} placeholder="Phone" keyboardType="phone-pad" />
            </View>
          ))}
          {draft.contacts.length < 3 ? <GlassButton title="Add someone to call" variant="glass" icon="plus" onPress={() => setDraft((d) => ({ ...d, contacts: [...d.contacts, { name: '', relation: '', phone: '' }] }))} /> : null}
        </GlassCard>
        <GlassCard gap={8}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <Text style={[Type.callout, { color: c.text, flex: 1 }]}>Show on the Lock Screen widget (anyone holding the phone can see it)</Text>
            <Switch value={draft.showOnLock} onValueChange={(v) => set('showOnLock', v)} />
          </View>
        </GlassCard>
        <GlassButton testID="ice-save" title="Save my emergency card" size="lg" onPress={save} />
        {info ? <GlassButton title="Cancel" variant="glass" onPress={() => setEditing(false)} /> : null}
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
          <GlassButton key={x.phone + x.name} title={`Call ${x.name}${x.relation ? ` (${x.relation})` : ''}`} icon="phone.fill" variant="danger" onPress={() => openLink('tel:' + x.phone.replace(/[^0-9+]/g, ''))} />
        ))}
        <View style={{ alignItems: 'center', gap: 6, paddingTop: 6 }}>
          <QrCode text={iceText(info)} size={220} />
          <Muted style={{ textAlign: 'center' }}>Any phone camera can read this code. No app needed.</Muted>
        </View>
      </View>

      <GlassButton title="Print a wallet card" icon="printer" variant="glass" onPress={() => printCard(info)} />
      <GlassButton title="Share with family" icon="square.and.arrow.up" variant="glass" onPress={() => Share.share({ message: iceText(info) })} />
      <GlassButton title="Edit" icon="pencil" variant="glass" onPress={() => {
        setDraft(info);
        setEditing(true);
      }} />

      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>Put it on your Lock Screen</Text>
        {Platform.OS === 'ios' ? (
          <Muted>
            Touch and hold your Lock Screen, tap Customize, then Lock Screen, tap the widget area and choose Super Health, Emergency card. Also fill in Medical ID in the Health app: first responders can open it from the Emergency button without unlocking.
          </Muted>
        ) : (
          <Muted>
            Touch and hold your home screen, tap Widgets, and add Super Health, Emergency card. Also add your info in Settings, Safety and emergency, Medical information: it shows on the emergency call screen without unlocking.
          </Muted>
        )}
        {Platform.OS === 'ios' ? <GlassButton title="Open Medical ID in Health" variant="glass" onPress={() => openLink('x-apple-health://')} /> : null}
        {!call ? <Muted style={{ color: c.danger }}>Add at least one person to call.</Muted> : null}
      </GlassCard>
      <SafetyBar full />
    </Screen>
  );
}
