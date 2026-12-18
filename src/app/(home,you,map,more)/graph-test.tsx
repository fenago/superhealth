import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';

import { useGtWords } from '@/components/graph-tools/words';
import { GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { ModelSpeedCard } from '@/components/model-speed';
import { cleanTemp, resultText, runDeviceTest, type DeviceRun, type DevProgress } from '@/lib/graph-tools/devtest';

/**
 * The hidden graph test (graph tools §6). Reached by tapping the app version in More 7 times. Runs the
 * built-in question set about a MADE-UP person against a separate, temporary database (never the person's
 * records), then deletes it. Shows pass rate, recall, p50/p95 search time and the phone model, with
 * "Copy results"; plus a 10x speed run. Also links to the architecture diagrams (owner's claude.ai artifact).
 */
const ARCH_URL = 'https://claude.ai/artifact/L62BwMZ6HDyR9jRGLjsZVB';
export default function GraphTestScreen() {
  const c = useTheme();
  const { gt } = useGtWords();
  const [busy, setBusy] = useState(false);
  const [p, setP] = useState<DevProgress | null>(null);
  const [runs, setRuns] = useState<DeviceRun[]>([]);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const stop = useRef(false);

  // A run cut short (app closed) leaves its temporary file: remove it when the screen opens and when it closes.
  useEffect(() => {
    void cleanTemp();
    return () => {
      stop.current = true;
    };
  }, []);

  const run = async (scale: number) => {
    if (busy) return;
    setBusy(true);
    setErr('');
    setCopied(false);
    stop.current = false;
    try {
      const r = await runDeviceTest({ scale, onProgress: setP, stop: () => stop.current });
      setRuns((xs) => [...xs, r]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setP(null);
    }
  };
  const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
  const phase = (x: DevProgress['phase']) => gt(x === 'cleaning' ? 'testCleaning' : x === 'building' ? 'testBuilding' : x === 'asking' ? 'testAsking' : 'done');

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: gt('testTitle') }} />
      <Screen noTopInset>
        <Muted style={{ fontSize: 15.5 }}>{gt('testIntro')}</Muted>
        {Platform.OS === 'web' ? (
          <Muted>{gt('testNeedsPhone')}</Muted>
        ) : (
          <GlassCard gap={8}>
            {busy ? (
              <>
                <Text testID="test-progress" accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text }]}>
                  {p ? gt('testProgress', { phase: phase(p.phase), done: p.done, total: p.total }) : '…'}
                </Text>
                <GlassButton testID="test-stop" title={gt('stop')} variant="glass" onPress={() => {
                    stop.current = true;
                  }}
                />
              </>
            ) : (
              <>
                <GlassButton testID="test-run" title={gt('testRun')} onPress={() => void run(1)} />
                <GlassButton testID="test-run10" title={gt('testRun10')} variant="glass" onPress={() => void run(10)} />
              </>
            )}
            {err ? <Text style={{ color: c.danger, fontSize: 15.5 }}>{gt('testError', { reason: err })}</Text> : null}
          </GlassCard>
        )}
        {Platform.OS === 'web' ? null : <ModelSpeedCard />}
        <GlassCard gap={8} testID="test-arch">
          <Text style={[Type.headline, { color: c.text }]}>{gt('testArchTitle')}</Text>
          <Muted style={{ fontSize: 15.5 }}>{gt('testArchSub')}</Muted>
          <GlassButton
            testID="test-arch-open"
            title={gt('testArchOpen')}
            variant="glass"
            onPress={() => void WebBrowser.openBrowserAsync(ARCH_URL).catch(() => Linking.openURL(ARCH_URL).catch(() => {}))}
          />
        </GlassCard>
        {runs.map((r, i) => (
          <GlassCard key={i} gap={4} testID={`test-result-${i}`}>
            <Text style={[Type.headline, { color: c.text }]}>{gt('testScale', { scale: r.scale })}</Text>
            <Text style={{ color: c.text, fontSize: 16 }}>{gt('testPass', { passed: r.passed, n: r.n, pct: pct(r.n ? r.passed / r.n : 0) })}</Text>
            <Text style={{ color: c.text, fontSize: 16 }}>{gt('testRecall', { pct: pct(r.recall) })}</Text>
            <Text style={{ color: c.text, fontSize: 16 }}>{gt('testTime', { p50: r.p50, p95: r.p95 })}</Text>
            <Text style={{ color: c.text, fontSize: 16 }}>{gt('testBuild', { ms: r.buildMs, passages: r.passages })}</Text>
            <Text style={{ color: c.text, fontSize: 16 }}>{gt('testDevice', { device: r.device, os: r.os })}</Text>
            {r.failed.length ? <Muted style={{ fontSize: 14 }}>{gt('testFailed', { list: r.failed.join('; ') })}</Muted> : null}
          </GlassCard>
        ))}
        {runs.length ? (
          <>
            <GlassButton
              testID="test-copy"
              title={gt('testCopy')}
              variant="glass"
              onPress={async () => {
                await Clipboard.setStringAsync(resultText(runs));
                setCopied(true);
              }}
            />
            {copied ? (
              <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15.5 }}>
                {gt('testCopied')}
              </Text>
            ) : null}
          </>
        ) : null}
      </Screen>
    </View>
  );
}
