import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Text, TextInput, View } from 'react-native';

import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { BackupError, clearBackupFiles, lastBackup, makeBackup, noteBackup, readBackup, recordSize, restoreBackup, saveBackup, type BackupInfo, type BackupStep } from '@/lib/backup';
import { passwordProblem, sizeText } from '@/lib/backup-rules';
import { useLang } from '@/lib/i18n';
import { restartApp } from '@/lib/privacy';

const STEP: Record<BackupStep, MessageKey> = { record: 'backup.stepRecord', files: 'backup.stepFiles', check: 'backup.stepCheck', swap: 'backup.stepSwap' };
const ERROR: Record<BackupError['code'], MessageKey> = { space: 'backup.eSpace', password: 'backup.ePassword', newer: 'backup.eNewer', damaged: 'backup.eDamaged', unavailable: 'backup.eUnavailable', failed: 'backup.eFailed' };

/** Back up my record: everything in one file locked with the person's password, saved where they choose; and bring one back. */
export default function Backup() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [size, setSize] = useState<ReturnType<typeof recordSize> | null>(null);
  const [last, setLast] = useState<number | null>(null);
  const [busy, setBusy] = useState<{ what: 'make' | 'restore'; text: string } | null>(null);
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [made, setMade] = useState<{ uri: string; size: number } | null>(null);
  const [msg, setMsg] = useState<{ what: 'make' | 'restore'; text: string; bad?: boolean } | null>(null);
  const [file, setFile] = useState<{ uri: string; name: string } | null>(null);
  const [oldPw, setOldPw] = useState('');
  const [found, setFound] = useState<BackupInfo | null>(null);

  useEffect(() => {
    const load = setTimeout(() => {
      try {
        setSize(recordSize());
      } catch (e) {
        console.warn('record size', e);
      }
      lastBackup().then(setLast);
    }, 0);
    return () => {
      clearTimeout(load);
      // Android hands the file over by copying it; on iPhone the share sheet is done by the time the screen closes.
      clearBackupFiles();
    };
  }, []);

  const date = (ms: number) => new Date(ms).toLocaleDateString(lang, { year: 'numeric', month: 'long', day: 'numeric' });
  const step = (what: 'make' | 'restore') => (s: BackupStep, done = 0, total = 0) => setBusy({ what, text: t(STEP[s], { done: done + 1, total }) });
  const fail = (what: 'make' | 'restore', e: unknown) => {
    const err = e instanceof BackupError ? e : new BackupError('failed', e instanceof Error ? e.message : String(e));
    setMsg({ what, bad: true, text: t(ERROR[err.code], { why: err.detail }) });
  };

  const save = async (b: { uri: string; size: number }) => {
    if (!(await saveBackup(b.uri))) return setMsg({ what: 'make', text: t('backup.ready', { size: sizeText(b.size) }) });
    await noteBackup();
    setLast(Date.now());
    // The iPhone share sheet doesn't say whether the person saved, so neither do we.
    setMsg({ what: 'make', text: t(Platform.OS === 'android' ? 'backup.saved' : 'backup.ready', { size: sizeText(b.size) }) });
  };

  const make = async () => {
    const bad = passwordProblem(pw, again);
    if (bad) return setMsg({ what: 'make', bad: true, text: t(`backup.${bad}` as MessageKey) });
    setMsg(null);
    setBusy({ what: 'make', text: t('backup.stepRecord') });
    try {
      const b = await makeBackup(pw, new Date().toLocaleDateString('en-CA'), step('make'));
      setMade(b);
      setPw('');
      setAgain('');
      setBusy(null);
      await save(b);
    } catch (e) {
      fail('make', e);
    } finally {
      setBusy(null);
    }
  };

  const pick = async () => {
    setMsg(null);
    try {
      const DocumentPicker = await import('expo-document-picker');
      const r = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
      if (r.canceled || !r.assets?.[0]) return;
      setFile({ uri: r.assets[0].uri, name: r.assets[0].name });
      setFound(null);
      setOldPw('');
    } catch (e) {
      fail('restore', e);
    }
  };

  const open = async () => {
    if (!file) return;
    setMsg(null);
    setBusy({ what: 'restore', text: t('backup.stepCheck') });
    try {
      setFound(await readBackup(file.uri, oldPw));
    } catch (e) {
      fail('restore', e);
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (!file) return;
    setMsg(null);
    setBusy({ what: 'restore', text: t('backup.stepCheck') });
    try {
      await restoreBackup(file.uri, oldPw, step('restore'));
      Alert.alert(t('backup.done'), t('backup.doneBody'), [{ text: 'OK', onPress: () => restartApp() }], { cancelable: false });
    } catch (e) {
      fail('restore', e);
      setBusy(null);
    }
  };
  const ask = () =>
    Alert.alert(t('backup.confirmTitle'), t('backup.replace'), [
      { text: t('backup.cancel'), style: 'cancel' },
      { text: t('backup.restore'), style: 'destructive', onPress: restore },
    ]);

  const input = { borderWidth: 1, borderColor: c.line, borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 12, minHeight: 48, color: c.text, backgroundColor: c.surface, fontSize: 16 } as const;
  const field = (testID: string, label: string, value: string, set: (s: string) => void) => (
    <TextInput testID={testID} accessibilityLabel={label} placeholder={label} placeholderTextColor={c.textSecondary} value={value} onChangeText={set} secureTextEntry={!show} autoCapitalize="none" autoCorrect={false} style={input} />
  );
  const toggle = (
    <Text accessibilityRole="button" onPress={() => setShow((x) => !x)} style={[Type.subheadline, { color: c.primary, fontWeight: '600', paddingVertical: 10 }]}>
      {t(show ? 'backup.hide' : 'backup.show')}
    </Text>
  );
  const status = (what: 'make' | 'restore') =>
    busy?.what === what ? (
      <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <ActivityIndicator color={c.primary} />
        <Text style={[Type.subheadline, { color: c.text, flex: 1 }]}>{busy.text}</Text>
      </View>
    ) : msg?.what === what ? (
      <Text testID="backup-msg" accessibilityLiveRegion="polite" style={[Type.subheadline, { color: msg.bad ? c.danger : c.text }]}>
        {msg.text}
      </Text>
    ) : null;

  return (
    <Screen noTopInset>
      <Card>
        <Text style={[Type.body, { color: c.text }]}>{t('backup.intro')}</Text>
        {size ? (
          <View accessible style={{ gap: 2 }}>
            <Text testID="backup-size" style={[Type.headline, { color: c.text }]}>
              {t('backup.size', { size: sizeText(size.record + size.files) })}
            </Text>
            <Muted>{t('backup.sizeFiles', { record: sizeText(size.record), n: size.count, files: size.files ? sizeText(size.files) : '0 KB' })}</Muted>
          </View>
        ) : null}
        <Muted>{last ? t('backup.last', { date: date(last) }) : t('backup.never')}</Muted>
      </Card>
      <Card>
        <H level={3}>{t('backup.makeTitle')}</H>
        <Muted>{t('backup.pwHint')}</Muted>
        {field('backup-pw', t('backup.pw'), pw, setPw)}
        {field('backup-pw2', t('backup.pwAgain'), again, setAgain)}
        {toggle}
        <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('backup.warn')}</Text>
        <Muted>{t(Platform.OS === 'android' ? 'backup.whereAndroid' : 'backup.whereIos')}</Muted>
        {busy ? null : <Button testID="backup-make" title={t('backup.make')} onPress={make} />}
        {status('make')}
        {made && !busy ? <Button testID="backup-save-again" title={t('backup.saveAgain')} variant="ghost" onPress={() => save(made).catch((e) => fail('make', e))} /> : null}
      </Card>
      <Card>
        <H level={3}>{t('backup.restoreTitle')}</H>
        <Muted>{t('backup.restoreSub')}</Muted>
        {busy ? null : <Button testID="backup-pick" title={t('backup.pick')} variant="ghost" onPress={pick} />}
        {file ? (
          <>
            <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{file.name}</Text>
            {found ? (
              <>
                <Text testID="backup-found" style={[Type.body, { color: c.text }]}>
                  {t('backup.found', { date: date(found.at), records: found.records, files: found.files })}
                </Text>
                <Text style={[Type.subheadline, { color: c.text }]}>{t('backup.replace')}</Text>
                {busy ? null : <Button testID="backup-restore" title={t('backup.restore')} variant="danger" onPress={ask} />}
              </>
            ) : (
              <>
                {field('backup-old-pw', t('backup.pwOld'), oldPw, setOldPw)}
                {toggle}
                {busy ? null : <Button testID="backup-open" title={t('backup.open')} onPress={open} />}
              </>
            )}
          </>
        ) : null}
        {status('restore')}
      </Card>
    </Screen>
  );
}
