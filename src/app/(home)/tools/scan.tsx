import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';

import { MicButton } from '@/components/mic-button';
import { Button, Card, H, Muted, Pill, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { lookupBarcode, niceName, type Drug } from '@/lib/drug-lookup';
import Engine from '@/lib/engine';
import { success } from '@/lib/haptics';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';

type Found = { name: string; drug?: Drug; code?: string };

/** Rows of the full list whose name mentions one of the medicine's ingredients. */
function listRows(name: string) {
  const words = name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 4);
  return Engine.D.filter((r) => words.some((w) => r[1].toLowerCase().includes(w))).slice(0, 5);
}

export default function Scan() {
  const c = useTheme();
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
    setMsg('Looking it up…');
    try {
      const drug = await lookupBarcode(data);
      if (drug) {
        success();
        setFound({ name: niceName(drug.generic || drug.brand), drug, code: data });
        setMsg('');
      } else {
        setFound(null);
        setMsg(`Barcode ${data} isn’t in the FDA drug list. Pharmacy labels and many prescription bottles use their own codes. Type the name instead.`);
      }
    } catch {
      setMsg('Couldn’t reach the FDA drug list. Check your internet connection, or type the name instead.');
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
      if (!p.granted) return setMsg('Camera access is off. You can allow it in your phone’s Settings, or type the name instead.');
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
      <Muted>Point the camera at the barcode on a medicine or supplement box. It works best on over-the-counter products.</Muted>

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
          <Button title="Stop" variant="ghost" onPress={() => setScanning(false)} style={{ flex: 1 }} />
        ) : (
          <Button testID="scan-start" title={Platform.OS === 'web' ? 'Scanning needs the phone app' : 'Scan a barcode'} onPress={start} style={{ flex: 1 }} />
        )}
      </View>

      <Card>
        <H level={3}>Or type the name</H>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput
            testID="scan-typed"
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={lookupTyped}
            placeholder="e.g. atorvastatin, omeprazole"
            placeholderTextColor={c.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            style={{ flex: 1, minWidth: 0, borderWidth: 1, borderColor: c.line, borderRadius: Radius.pill, paddingHorizontal: 14, paddingVertical: 10, color: c.text, backgroundColor: c.surface, fontSize: 15 }}
          />
          <MicButton onText={(t) => setTyped(t)} />
          <Button title="Look up" variant="ghost" onPress={lookupTyped} />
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
                {found.drug.form ? ` · ${found.drug.form.toLowerCase()}` : ''} · {found.drug.type.includes('OTC') ? 'over the counter' : 'prescription'}
              </Muted>
              {found.drug.ingredients.map((a) => (
                <Text key={a.name} style={{ color: c.text, fontSize: 14.5 }}>
                  • {niceName(a.name)} {a.strength.replace('/1', '')}
                </Text>
              ))}
              <Muted style={{ fontSize: 12.5 }}>NDC {found.drug.ndc}. From the FDA drug database.</Muted>
            </>
          ) : null}

          {mm?.found.length ? (
            <View style={{ gap: 4, marginTop: 4 }}>
              <Text style={{ color: c.text, fontWeight: '700' }}>In Super Health: {mm.found.map((x) => Engine.MEDS[x.k].label).join(', ')}</Text>
              <Muted>Add it to your medicines to see add-ons to discuss with your prescriber and what not to mix.</Muted>
            </View>
          ) : null}
          {rows.length ? (
            <View style={{ gap: 6, marginTop: 4 }}>
              <Text style={{ color: c.text, fontWeight: '700' }}>In the full list</Text>
              {rows.map((r) => (
                <View key={r[1]} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Text style={{ color: c.text, fontSize: 14.5, flexShrink: 1 }}>{r[1]}</Text>
                  <Pill kind={'r-' + r[3]} label={r[3]} />
                </View>
              ))}
            </View>
          ) : null}

          <Button testID="scan-add" title={added ? 'Added to My list ✓' : 'Add to my medicines'} onPress={addToMyMeds} />
          {added ? <Button title="Open My list" variant="ghost" onPress={() => router.push('/build')} /> : null}
          <Muted style={{ fontSize: 12.5 }}>Always check the label and ask a pharmacist before mixing medicines or supplements.</Muted>
        </Card>
      ) : null}
    </Screen>
  );
}
