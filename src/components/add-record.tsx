/* eslint-disable @typescript-eslint/no-require-imports */
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useReduceMotion } from '@/components/glass';
import { useT } from '@/i18n';
import { pickRecords, pickScreenshots } from '@/lib/add-record';
import { handOffText } from '@/lib/handoff';
import { press, success } from '@/lib/haptics';
import { usePeople } from '@/lib/people';

/**
 * "Add a record" from every screen: the + at the top. One sheet, every way in: a photo, a file
 * (PDF, Word, a hospital or VA download), talking, or typing. Each lands in the person's graph as
 * suggestions they confirm.
 */
export function AddRecordSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const { active } = usePeople();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const go = (path: string) => {
    press();
    setMsg('');
    onClose();
    router.push(path as never);
  };

  const pickFile = async () => {
    press();
    setMsg('');
    setBusy(true);
    try {
      // Many files at once go to the import queue and the Importing list; one small file is read now, as before.
      const many = await pickRecords(active);
      if (!many) return;
      if (many.kind === 'queued') {
        success();
        onClose();
        router.push('/imports' as never);
        return;
      }
      const r = many.picked;
      if (r.kind === 'unreadable') return setMsg(t('care.addUnreadable'));
      if (r.kind === 'fhir') {
        if (!r.result.added && !r.result.known) return setMsg(t('care.addUnreadable'));
        success();
        setMsg(t('care.addFhirDone', { n: String(r.result.added) }));
        return;
      }
      onClose();
      if (r.kind === 'lab' || r.kind === 'scanned') router.push({ pathname: '/tools/lab-photo', params: { open: r.uri } } as never);
      else {
        handOffText(r.text, r.name);
        router.push('/you/tell?file=1' as never);
      }
    } catch {
      setMsg(t('care.addUnreadable'));
    } finally {
      setBusy(false);
    }
  };

  // Several screenshots or pictures at once: read on the phone, then one list to save (Yes, add all).
  const fromPhotos = async () => {
    press();
    setMsg('');
    setBusy(true);
    try {
      const label = t('care.addPhotosName', { date: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) });
      const r = await pickScreenshots(active, label);
      if (!r) return;
      if (r.kind === 'no_ocr') return setMsg(t('care.addPhotosNoOcr'));
      if (r.kind === 'no_text') return setMsg(t('care.addPhotosNoText', { n: String(r.count) }));
      onClose();
      handOffText(r.text, label);
      router.push('/you/tell?file=1' as never);
    } catch {
      setMsg(t('care.addUnreadable'));
    } finally {
      setBusy(false);
    }
  };

  // One tap: whatever they copied (a portal page, an email, a VA report) goes straight to reading.
  const pasteCopied = async () => {
    press();
    setMsg('');
    try {
      const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
      const text = (await Clipboard.getStringAsync()).trim();
      if ((text.match(/[A-Za-z0-9]/g) ?? []).length < 20) return setMsg(t('care.addPasteEmpty'));
      onClose();
      handOffText(text, t('care.addPasteName'));
      router.push('/you/tell?file=1' as never);
    } catch {
      setMsg(t('care.addPasteEmpty'));
    }
  };

  const row = (testID: string, sf: string, label: string, sub: string, onPress: () => void) => (
    <Pressable
      key={testID}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${sub}`}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 60,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: Radius.control,
        backgroundColor: c.backgroundSelected,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        opacity: pressed ? 0.85 : 1,
      })}>
      <Icon sf={sf} size={22} color={c.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{label}</Text>
        <Text style={{ color: c.textSecondary, fontSize: 14 }}>{sub}</Text>
      </View>
    </Pressable>
  );

  return (
    <Modal visible={visible} transparent animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
        <Pressable accessibilityElementsHidden importantForAccessibility="no" style={{ flex: 1 }} onPress={onClose} />
        <View
          accessibilityViewIsModal
          testID="add-record-sheet"
          style={{
            backgroundColor: c.glassFillOpaque,
            borderTopStartRadius: Radius.sheet,
            borderTopEndRadius: Radius.sheet,
            borderWidth: 0.5,
            borderColor: c.line,
            maxHeight: '90%',
          }}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 10 }}>
            <Text accessibilityRole="header" style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>
              {t('care.addTitle')}
            </Text>
            <Text style={{ color: c.textSecondary, fontSize: 15, marginBottom: 4 }}>{t('care.addSub')}</Text>
            {/* First (owner): the most common thing to add, and teeth and eyes live there. */}
            {row('add-body', 'scalemass', t('home.topBodyLabel'), t('home.topBodyHint'), () => go('/you/profile?edit=1'))}
            {row('add-photo', 'camera.fill', t('screens.tileSnap'), t('care.addPhotoSub'), () => go('/tools/snap'))}
            {row('add-photos', 'photo.on.rectangle', t('care.addPhotos'), t('care.addPhotosSub'), fromPhotos)}
            {row('add-file', 'doc.fill', t('care.addFile'), t('care.addFileSub'), pickFile)}
            {row('add-paste', 'doc.on.clipboard', t('care.addPaste'), t('care.addPasteSub'), pasteCopied)}
            {row('add-type', 'keyboard', t('care.addType'), t('care.addTypeSub'), () => go('/you/tell'))}
            {row('add-talk', 'mic.fill', t('care.addTalk'), t('care.addTalkSub'), () => go('/you/tell?talk=1'))}
            {row('add-doctor', 'stethoscope', t('care.addDoctor'), t('care.addDoctorSub'), () => go('/you/doctor-add'))}
            {row('add-where', 'questionmark.circle', t('care.addWhere'), t('care.addWhereSub'), () => go('/tools/va'))}
            {busy ? <ActivityIndicator color={c.accent} accessibilityLabel={t('care.addReading')} /> : null}
            {msg ? (
              <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15 }}>
                {msg}
              </Text>
            ) : null}
            <Pressable
              testID="add-close"
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => ({ minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
              <Text style={{ color: c.link, fontSize: 17, fontWeight: '700' }}>{t('safety.sheetClose')}</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
