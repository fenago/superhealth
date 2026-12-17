import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { MicButton } from '@/components/mic-button';
import { Button, Card, H, Muted, Pill, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { listRows, lookupBarcode, niceName, type Drug } from '@/lib/drug-lookup';
import Engine from '@/lib/engine';
import { success } from '@/lib/haptics';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';
import { translateOr, useT } from '@/i18n';
import { useLang } from '@/lib/i18n';

type Found = { name: string; drug?: Drug; code?: string };


export default function Scan() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [perm, requestPerm] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [added, setAdded] = useState(false);

  const onScan = async ({ data }: BarcodeScanningResult) => {
    if (busy) return;
    setBusy(true);
    setScanning(false);
    setMsg(t('toolsc.scanLooking'));
    try {
      const drug = await lookupBarcode(data);
      if (drug) {
        success();
        setFound({ name: niceName(drug.generic || drug.brand), drug, code: data });
        setMsg('');
      } else {
        setFound(null);
        setMsg(t('toolsc.scanNotFound', { code: data }));
      }
    } catch {
      setMsg(t('toolsc.scanOffline'));
    } finally {
      setBusy(false);
      setAdded(false);
    }
  };

  const start = async () => {
    setMsg('');
    setFound(null);
    if (!perm?.granted) {
      const p = await requestPerm();
      if (!p.granted) return setMsg(t('toolsc.scanCameraOff'));
    }
    setScanning(true);
  };

  const lookupTyped = () => {
    const n = typed.trim();
    if (!n) return;
    setFound({ name: niceName(n) });
    setMsg('');
    setAdded(false);
  };

  const addToMyMeds = async () => {
    if (!found) return;
    const f = (await loadForm()) ?? EMPTY_FORM;
    const list = f.meds.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
    if (!list.some((m) => m.toLowerCase() === found.name.toLowerCase())) list.push(found.name);
    await saveForm({ ...f, meds: list.join(', ') });
    success();
    setAdded(true);
  };

  const mm = found ? Engine.matchMeds(found.name) : null;
  const rows = found ? listRows(found.name) : [];

  return (
    <Screen noTopInset>
      <Muted>{t('toolsc.scanIntro')}</Muted>

      {scanning ? (
        <View style={{ height: 320, borderRadius: Radius.lg, overflow: 'hidden', backgroundColor: '#000' }}>
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['upc_a', 'upc_e', 'ean13', 'ean8', 'code128', 'datamatrix'] }}
            onBarcodeScanned={busy ? undefined : onScan}
          />
          <View pointerEvents="none" style={{ position: 'absolute', left: '10%', right: '10%', top: '38%', height: 80, borderWidth: 3, borderColor: c.primary, borderRadius: 12 }} />
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {scanning ? (
          <Button title={t('toolsc.scanStop')} variant="ghost" onPress={() => setScanning(false)} style={{ flex: 1 }} />
        ) : (
          <Button testID="scan-start" title={Platform.OS === 'web' ? t('toolsc.scanNeedsPhone') : t('toolsc.scanBarcode')} onPress={start} style={{ flex: 1 }} />
        )}
      </View>

      <Card>
        <H level={3}>{t('toolsc.scanTypeName')}</H>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput
            testID="scan-typed"
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={lookupTyped}
            placeholder={t('toolsc.scanPlaceholder')}
            placeholderTextColor={c.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            style={{ flex: 1, minWidth: 0, borderWidth: 1, borderColor: c.line, borderRadius: Radius.pill, paddingHorizontal: 14, paddingVertical: 10, color: c.text, backgroundColor: c.surface, fontSize: 15 }}
          />
          <MicButton onText={(x) => setTyped(x)} />
          <Button title={t('toolsc.scanLookUp')} variant="ghost" onPress={lookupTyped} />
        </View>
      </Card>

      {msg ? <Muted testID="scan-msg">{msg}</Muted> : null}

      {found ? (
        <Card testID="scan-result">
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{found.drug?.brand ? niceName(found.drug.brand) : found.name}</Text>
          {found.drug ? (
            <>
              <Muted>
                {found.name}
                {found.drug.form ? ` · ${found.drug.form.toLowerCase()}` : ''} · {found.drug.type.includes('OTC') ? t('toolsc.scanOtc') : t('toolsc.scanRx')}
              </Muted>
              {found.drug.ingredients.map((a) => (
                <Text key={a.name} style={{ color: c.text, fontSize: 14.5 }}>
                  • {niceName(a.name)} {a.strength.replace('/1', '')}
                </Text>
              ))}
              <Muted style={{ fontSize: 12.5 }}>{t('toolsc.scanNdc', { ndc: found.drug.ndc })}</Muted>
            </>
          ) : null}

          {mm?.found.length ? (
            <View style={{ gap: 4, marginTop: 4 }}>
              <Text style={{ color: c.text, fontWeight: '700' }}>{t('toolsc.scanInApp', { list: mm.found.map((x) => Engine.MEDS[x.k].label).join(', ') })}</Text>
              <Muted>{t('toolsc.scanAddHint')}</Muted>
            </View>
          ) : null}
          {rows.length ? (
            <View style={{ gap: 6, marginTop: 4 }}>
              <Text style={{ color: c.text, fontWeight: '700' }}>{t('toolsc.scanFullList')}</Text>
              {rows.map((r) => (
                <View key={r[1]} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Text style={{ color: c.text, fontSize: 14.5, flexShrink: 1 }}>{r[1]}</Text>
                  <Pill kind={'r-' + r[3]} label={translateOr(`toolsc.rating${r[3]}`, lang, r[3])} />
                </View>
              ))}
            </View>
          ) : null}

          <Button testID="scan-add" title={added ? t('toolsc.scanAdded') : t('toolsc.scanAdd')} onPress={addToMyMeds} />
          {added ? <Button title={t('toolsc.scanOpenList')} variant="ghost" onPress={() => router.push('/build')} /> : null}
          <Muted style={{ fontSize: 12.5 }}>{t('toolsc.scanDisclaimer')}</Muted>
        </Card>
      ) : null}
      <NextSteps id="scan" />
    </Screen>
  );
}
