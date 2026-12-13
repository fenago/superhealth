import * as Location from 'expo-location';
import { Link } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Field } from '@/components/tool-ui';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { myMeds } from '@/lib/doses';
import { success } from '@/lib/haptics';
import { arrivalSupported, loadPharmacy, removePharmacy, savePharmacy, watching, type Pharmacy } from '@/lib/pharmacy';

const BASIC = 'Ask: Is there a generic? What’s the cash price with a discount card vs. my copay? Can I get a 90-day supply?';

/** Writes the short tip the notice shows. Done now, while the app is open, so the notice needs no AI later. */
async function makeTips(useAi: boolean): Promise<string> {
  const meds = await myMeds();
  if (!useAi || !meds.length) return BASIC;
  try {
    const out = await runAI([
      {
        type: 'text',
        text: `This person takes ${meds.length} medicine${meds.length > 1 ? 's' : ''}.
Write ONE phone notification, under 170 characters, reminding them what to ask at the pharmacy counter to pay less: whether there's a generic, the cash price with a discount card, and a 90-day supply. It shows on the Lock Screen, so NEVER name any medicine or health condition. Plain words, no quotes, no emojis.`,
      },
    ]);
    const t = out.trim().replace(/^"|"$/g, '');
    return t.length > 20 && t.length < 240 ? t : BASIC;
  } catch {
    return BASIC;
  }
}

export default function PharmacyScreen() {
  const c = useTheme();
  const ai = useAI();
  const [saved, setSaved] = useState<Pharmacy | null>(null);
  const [on, setOn] = useState(false);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadPharmacy().then((p) => {
      setSaved(p);
      if (p) setName(p.name);
    });
    watching().then(setOn);
  }, []);

  const save = async (where: 'here' | 'address') => {
    setMsg('');
    setBusy(true);
    try {
      let lat: number, lng: number;
      if (where === 'here') {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (!perm.granted) throw new Error('Location is off. You can allow it in Settings, or type the address.');
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      } else {
        const hits = await Location.geocodeAsync(address.trim());
        if (!hits.length) throw new Error('Couldn’t find that address. Add the city and state.');
        lat = hits[0].latitude;
        lng = hits[0].longitude;
      }
      const tips = await makeTips(aiReady(ai));
      const p: Pharmacy = { name: name.trim() || 'your pharmacy', lat, lng, tips };
      const problem = await savePharmacy(p);
      setSaved(p);
      setOn(await watching());
      setMsg(problem || `Saved. Next time you arrive at ${p.name}, you’ll get a tip.`);
      if (!problem) success();
    } catch (e: any) {
      setMsg(e?.message ?? 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    if (!saved) return;
    setBusy(true);
    const p = { ...saved, tips: await makeTips(aiReady(ai)) };
    await savePharmacy(p);
    setSaved(p);
    setBusy(false);
  };

  return (
    <Screen noTopInset>
      <Muted>Save your pharmacy once. When you walk in, your phone shows a short reminder of what to ask so you pay less: the generic, the cash price with a discount card, or a 90-day supply.</Muted>

      {saved ? (
        <Card testID="pharmacy-saved">
          <H level={3}>{saved.name}</H>
          <Muted>{on ? 'Watching for when you arrive.' : arrivalSupported ? 'Not watching yet. Allow location “Always” to get the notice.' : 'Arrival notices need the full app.'}</Muted>
          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>“{saved.tips}”</Text>
          <Button title={busy ? 'Working…' : 'Update the tip for my current medicines'} variant="ghost" onPress={refresh} />
          <Button
            title="Forget this pharmacy"
            variant="ghost"
            onPress={async () => {
              await removePharmacy();
              setSaved(null);
              setOn(false);
            }}
          />
        </Card>
      ) : null}

      <Card>
        <H level={3}>{saved ? 'Change pharmacy' : 'Set your pharmacy'}</H>
        <Field value={name} onChangeText={setName} placeholder="Pharmacy name, like CVS on Main St" testID="pharmacy-name" />
        <Button title={busy ? 'Working…' : 'I’m at my pharmacy now'} onPress={() => save('here')} testID="pharmacy-here" />
        <Muted>Or type its address:</Muted>
        <Field value={address} onChangeText={setAddress} placeholder="Street, city, state" testID="pharmacy-address" />
        {address.trim().length > 6 ? <Button title={busy ? 'Working…' : 'Save this address'} variant="ghost" onPress={() => save('address')} /> : null}
        {msg ? <Muted>{msg}</Muted> : null}
      </Card>

      <Link href="/tools/cheaper" style={{ color: c.textSecondary, fontSize: 14 }}>
        See cheaper options for each medicine →
      </Link>
      <Text style={{ color: c.textSecondary, fontSize: 12 }}>
        Your phone, not Super Health, watches for arriving at this one place. Your location is not tracked over time, saved or sent anywhere.
      </Text>
      <NextSteps id="pharmacy" />
    </Screen>
  );
}
