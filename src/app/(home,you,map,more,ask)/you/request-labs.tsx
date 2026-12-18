import * as Clipboard from 'expo-clipboard';
import * as MailComposer from 'expo-mail-composer';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Text, TextInput, View } from 'react-native';

import { ActionPill, ChoiceChip, CopyButton, telUrl } from '@/components/care-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { bloodWords } from '@/data/blood-types';
import { useT } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { draftLabRequest, labRequestSubject, type RequestHow } from '@/lib/lab-request';
import { displayName } from '@/lib/memory';
import { usePeople } from '@/lib/people';
import { useCare } from '@/lib/use-care';

/**
 * "Request my lab results": pick the office, pick how (email, patient portal, phone call), and get a
 * ready message asking for every past result with the full PDF reports. Opens Mail with it filled in,
 * copies it, or shows a call script. The person always sends it themselves.
 */
export default function RequestLabs() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { doctor } = useLocalSearchParams<{ doctor?: string }>();
  const { active, people } = usePeople();
  const { care } = useCare(active);
  const doctors = care?.doctors ?? [];
  // Undefined until they choose: the primary (first) doctor is picked for them.
  const [picked, setPick] = useState<string | null | undefined>(doctor ?? undefined);
  const pick = picked === undefined ? (doctors[0]?.id ?? null) : picked;
  const [how, setHow] = useState<RequestHow>('email');
  const [since, setSince] = useState('');
  const [note, setNote] = useState('');
  const m = doctors.find((d) => d.id === pick) ?? null;
  const me = people.find((p) => p.id === active);
  const body = draftLabRequest({ how, doctorName: m?.name, since, patientName: me && me.relation !== 'me' ? me.name : displayName() || undefined });

  const openMail = async () => {
    setNote('');
    if (await MailComposer.isAvailableAsync().catch(() => false)) {
      // Opens the Mail compose sheet, filled in. Nothing is sent unless they tap Send there.
      await MailComposer.composeAsync({ recipients: m?.email ? [m.email] : [], subject: labRequestSubject(), body }).catch(() => {});
    } else {
      await Clipboard.setStringAsync(body).catch(() => {});
      setNote(t('care.reqNoMail'));
    }
  };

  return (
    <Screen noTopInset>
      <Text key="sub" style={[Type.body, { color: c.textSecondary }]}>
        {t('care.reqSub')}
      </Text>
      <GlassCard key="who" gap={10}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('care.reqWho')}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {doctors.map((d) => (
            <ChoiceChip key={d.id} label={d.name} selected={pick === d.id} onPress={() => setPick(d.id)} />
          ))}
          <ChoiceChip label={t('care.reqOther')} selected={pick === null} onPress={() => setPick(null)} />
        </View>
        {!doctors.length ? <ActionPill label={t('care.addDoctor')} onPress={() => router.push('/you/doctor-add' as never)} /> : null}
      </GlassCard>
      <GlassCard key="how" gap={10}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('care.reqHow')}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(['email', 'portal', 'call'] as const).map((h) => (
            <ChoiceChip key={h} testID={`req-${h}`} label={t(`care.how_${h}`)} selected={how === h} onPress={() => setHow(h)} />
          ))}
        </View>
        <TextInput
          value={since}
          onChangeText={setSince}
          placeholder={t('care.reqSince')}
          placeholderTextColor={c.textSecondary}
          accessibilityLabel={t('care.reqSince')}
          keyboardType="numbers-and-punctuation"
          style={{ borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, color: c.text }}
        />
      </GlassCard>
      <GlassCard key="draft" gap={10} testID="req-draft">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {how === 'call' ? t('care.reqScript') : t('care.reqDraft')}
        </Text>
        {how === 'portal' ? <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.reqPortalTip')}</Text> : null}
        <Text selectable style={[Type.body, { color: c.text }]}>
          {body}
        </Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.reqEnglish')}</Text>
        {!care?.blood || care.blood === 'unknown' ? <Text style={[Type.subheadline, { color: c.text }]}>{bloodWords(lang).unknownTip}</Text> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {how === 'email' ? <ActionPill primary testID="req-mail" label={t('care.reqOpenMail')} onPress={openMail} /> : null}
          {how === 'call' && m?.phone ? <ActionPill primary label={t('care.reqCallNow', { name: m.name })} onPress={() => Linking.openURL(telUrl(m.phone, m.phoneExt)).catch(() => {})} /> : null}
          <CopyButton text={body} label={t('care.reqCopy')} />
        </View>
        {note ? (
          <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.text }]}>
            {note}
          </Text>
        ) : null}
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.reqNote')}</Text>
      </GlassCard>
      <GlassCard key="then" gap={8}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('care.reqThen')}
        </Text>
        <GlassButton title={t('care.reqAddPhoto')} variant="glass" onPress={() => router.push('/tools/lab-photo' as never)} />
      </GlassCard>
    </Screen>
  );
}
