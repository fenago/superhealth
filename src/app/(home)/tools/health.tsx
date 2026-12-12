import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { HEALTH_LINKED_KEY } from '@/lib/memory';
import { connectHealth, healthAvailable, readHealth, type HealthSummary } from '@/lib/health';
import { success } from '@/lib/haptics';
import { fullAppNote, inExpoGo } from '@/lib/native';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';

const when = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const c = useTheme();
  return (
    <View style={{ flexBasis: '47%', flexGrow: 1, backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.md, padding: 14, gap: 2 }}>
      <Text style={{ color: c.textSecondary, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: 24, fontWeight: '800' }}>{value}</Text>
      {sub ? <Text style={{ color: c.textSecondary, fontSize: 12 }}>{sub}</Text> : null}
    </View>
  );
}

/** Reads a few numbers from Apple Health (never writes) and can copy them into My list. */
export default function Health() {
  const [h, setH] = useState<HealthSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const available = healthAvailable();

  const load = async () => {
    setBusy(true);
    try {
      if (await connectHealth().catch(() => false)) AsyncStorage.setItem(HEALTH_LINKED_KEY, '1').catch(() => {});
      setH(await readHealth());
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    // Apple doesn't say whether read access was granted, so just try once on open.
    if (available) readHealth().then((r) => Object.keys(r).length && setH(r)).catch(() => {});
  }, [available]);

  const useInList = async () => {
    if (!h) return;
    const f = (await loadForm()) ?? EMPTY_FORM;
    const labs = { ...f.labs };
    if (h.bloodPressure) {
      labs.lab_sbp = String(h.bloodPressure.sys);
      labs.lab_dbp = String(h.bloodPressure.dia);
    }
    await saveForm({ ...f, labs });
    success();
    setCopied(true);
  };

  if (!available) {
    return (
      <Screen noTopInset>
        <Card>
          <H level={3}>Apple Health</H>
          <Muted>{inExpoGo ? fullAppNote : 'Apple Health is only on iPhone. On this device it isn’t available.'}</Muted>
        </Card>
      </Screen>
    );
  }

  const has = h && Object.keys(h).length > 0;
  return (
    <Screen noTopInset>
      <Card>
        <H level={3}>Your numbers from Apple Health</H>
        <Muted>
          Super Health can read steps, heart rate, sleep, blood pressure, weight and blood sugar from the Health app. It only reads, never
          writes, and nothing leaves your phone.
        </Muted>
        <Button testID="health-connect" title={busy ? 'Reading…' : has ? 'Refresh' : 'Connect Apple Health'} onPress={load} />
      </Card>

      {has ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {h!.stepsToday != null ? <Tile label="Steps today" value={h!.stepsToday.toLocaleString('en-US')} /> : null}
            {h!.bloodPressure ? <Tile label="Blood pressure" value={`${h!.bloodPressure.sys}/${h!.bloodPressure.dia}`} sub={when(h!.bloodPressure.date)} /> : null}
            {h!.restingHeartRate ? <Tile label="Resting heart rate" value={`${Math.round(h!.restingHeartRate.value)} bpm`} sub={when(h!.restingHeartRate.date)} /> : null}
            {h!.heartRate ? <Tile label="Latest heart rate" value={`${Math.round(h!.heartRate.value)} bpm`} sub={when(h!.heartRate.date)} /> : null}
            {h!.sleepHours != null ? <Tile label="Sleep last night" value={`${h!.sleepHours} h`} /> : null}
            {h!.weight ? <Tile label="Weight" value={`${Math.round(h!.weight.value)} lb`} sub={when(h!.weight.date)} /> : null}
            {h!.glucose ? <Tile label="Blood sugar" value={`${Math.round(h!.glucose.value)} mg/dL`} sub={when(h!.glucose.date)} /> : null}
          </View>
          {h!.bloodPressure ? (
            <Card>
              <H level={3}>Use in My list</H>
              <Muted>Copy your latest blood pressure into My list so your list and the explanations account for it.</Muted>
              <Button testID="health-use" title={copied ? 'Copied to My list ✓' : 'Copy blood pressure to My list'} onPress={useInList} />
              {copied ? <Button title="Open My list" variant="ghost" onPress={() => router.push('/build')} /> : null}
            </Card>
          ) : null}
        </>
      ) : (
        <Muted>No numbers yet. Tap Connect, then allow the types you want to share. If something is missing, Health may have no data for it yet.</Muted>
      )}
      <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>You can change what Super Health can read any time in the Health app: Sharing › Apps › Super Health.</Muted>
      <NextSteps id="health" />
    </Screen>
  );
}
