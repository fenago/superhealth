import { requestRecordingPermissionsAsync, setAudioModeAsync } from 'expo-audio';
import { requireOptionalNativeModule } from 'expo';
import * as Device from 'expo-device';
import { useEffect, useRef, useState } from 'react';
import { Animated, Text, View } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { RideNote } from '@/components/moving-note';
import { OnScene } from '@/components/scene';
import { SavedToRecord } from '@/components/saved-to-record';
import { SetupSheet } from '@/components/session';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { loadBody } from '@/lib/body-basics';
import { analyzeEffort, bestOf, blowState, frameAmps, peakZone, predictedLung, type Effort, type Predicted } from '@/lib/breath-math';
import { dbAvailable } from '@/lib/db';
import { press, success } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';
import { useCues } from '@/lib/voice-cues';

/**
 * Lung function estimate (SpiroSmart-style): one hard blow at the phone, held at arm's length. One good blow is
 * enough: blowing hard again and again makes people dizzy, so another comes only after a rest, and three at most.
 * The microphone sound is measured in memory and thrown away (no file, nothing sent); only the numbers
 * go into the person's health record. Estimates, compared mostly with the person's own best.
 */
const V_PEF = 'Peak flow (phone estimate)';
const V_FEV1 = 'FEV1 (phone estimate)';
const V_FVC = 'FVC (phone estimate)';
const QUIET_S = 1;
const BLOW_S = 6;
/** Seconds of normal breathing before another hard blow, and the most in one visit to this screen. */
const REST_S = 30;
const MOST = 3;
const RATE = 16000;

const supported = (() => {
  try {
    // A real phone only: on a simulator with no microphone input, starting the stream aborts the app.
    return Device.isDevice && !!(requireOptionalNativeModule('ExpoAudio') as any)?.AudioStream;
  } catch {
    return false;
  }
})();

const QUALITY: Record<Effort['quality'], MessageKey> = {
  good: 'tools.lungQ_good',
  none: 'tools.lungQ_none',
  clipped: 'tools.lungQ_clipped',
  slowStart: 'tools.lungQ_slowStart',
  cough: 'tools.lungQ_cough',
  short: 'tools.lungQ_short',
};

type Who = { age?: number; sex?: string | null; heightCm?: number };
type Past = { at: number; pef: number };

async function loadWho(pid: string): Promise<Who> {
  const out: Who = {};
  try {
    const b = await loadBody(pid);
    if (b.heightIn) out.heightCm = b.heightIn * 2.54;
  } catch {}
  if (!dbAvailable) return out;
  try {
    const repo = await import('@/lib/repo');
    const p = await repo.people.get(pid);
    const year = p?.birth_date ? Number(String(p.birth_date).slice(0, 4)) : p?.birth_year;
    if (year && year > 1900) {
      const born = p?.birth_date && /^\d{4}-\d{2}-\d{2}/.test(p.birth_date) ? new Date(p.birth_date) : null;
      out.age = born ? Math.floor((Date.now() - born.getTime()) / (365.25 * 86_400_000)) : new Date().getFullYear() - year;
    }
    out.sex = p?.sex ?? null;
  } catch {}
  return out;
}

async function loadPast(pid: string): Promise<Past[]> {
  if (!dbAvailable) return [];
  try {
    const repo = await import('@/lib/repo');
    const rows = await repo.vitals.list(pid);
    return rows
      // A result where no blow passed the checks is kept, but never becomes their "own best".
      .filter((v) => v.name === V_PEF && !/, 0 passed/.test(String(v.context ?? '')))
      .map((v) => ({ at: Number(v.measured_at ?? v.created_at), pef: Number(v.value_num ?? parseFloat(v.value_text)) }))
      .filter((p) => p.pef > 0)
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

type Speak = (text: string, o?: { now?: boolean }) => Promise<void>;

/**
 * Records one blow: breathe in (spoken), a second of quiet room, then the blow, until it is over. The moments when the
 * phone itself is talking are cut out. Samples stay in memory only.
 */
async function captureBlow(o: { say: Speak; inWord: string; blowWord: string; onPhase: (p: 'in' | 'blow') => void; onLevel: (level: number) => void }): Promise<{ samples: Float32Array; fs: number }> {
  const M = requireOptionalNativeModule('ExpoAudio') as any;
  const stream = new M.AudioStream({ sampleRate: RATE, channels: 1, encoding: 'float32' });
  const chunks: Float32Array[] = [];
  let fs = RATE;
  let count = 0;
  const sub = stream.addListener('audioStreamBuffer', (b: { data: ArrayBuffer; sampleRate: number }) => {
    fs = b.sampleRate || fs;
    const c = new Float32Array(b.data.slice(0));
    chunks.push(c);
    count += c.length;
  });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const all = () => {
    const x = new Float32Array(count);
    let at = 0;
    for (const c of chunks) {
      x.set(c, at);
      at += c.length;
    }
    return x;
  };
  let quiet: [number, number] = [0, 0];
  let from = 0;
  try {
    o.onPhase('in');
    await stream.start();
    await o.say(o.inWord, { now: true });
    const q = count;
    await wait(QUIET_S * 1000 + 300);
    quiet = [q, count];
    o.onPhase('blow');
    press();
    await o.say(o.blowWord, { now: true });
    from = count;
    const room = (() => {
      const a = frameAmps(all().subarray(quiet[0], quiet[1]), fs).amps;
      return a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0.002;
    })();
    const t0 = Date.now();
    while (Date.now() - t0 < BLOW_S * 1000) {
      await wait(120);
      const now = blowState(frameAmps(all().subarray(from), fs).amps, room);
      o.onLevel(now.level);
      if (now.over) break;
    }
  } finally {
    sub.remove();
    try {
      stream.stop();
      stream.release?.();
    } catch {}
  }
  const x = all();
  chunks.length = 0;
  const lead = x.subarray(quiet[0], quiet[1]);
  const body = x.subarray(from);
  const samples = new Float32Array(lead.length + body.length);
  samples.set(lead);
  samples.set(body, lead.length);
  return { samples, fs };
}

/** The setup shows everywhere; starting a blow needs the full app on a real phone. */
export default function LungScreen() {
  const c = useTheme();
  const t = useT();
  const say = useCues();
  const [phase, setPhase] = useState<'idle' | 'in' | 'blow' | 'done'>('idle');
  const [level, setLevel] = useState(0);
  const [effort, setEffort] = useState<Effort | null>(null);
  const [blows, setBlows] = useState(0);
  const [rest, setRest] = useState(0);
  const [past, setPast] = useState<Past[]>([]);
  const [who, setWho] = useState<Who>({});
  const [rec, setRec] = useState<RecordState>(null);
  const [err, setErr] = useState('');
  const [pid] = useState(activeId);
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    loadPast(pid).then(setPast);
    loadWho(pid).then(setWho);
    return () => {
      gone.current = true;
    };
  }, [pid]);
  useEffect(() => {
    if (rest <= 0) return;
    const id = setTimeout(() => setRest((n) => n - 1), 1000);
    return () => clearTimeout(id);
  }, [rest]);

  /** A loud blow still counts; a slow, stopped or short one is saved only if the person says so. */
  const passed = (e: Effort) => e.quality === 'good' || e.quality === 'clipped';

  const save = async (e: Effort) => {
    const ctx = `1 blow, ${passed(e) ? 1 : 0} passed the checks${e.quality === 'clipped' ? ', loud' : ''}; phone microphone at arm's length, uncalibrated estimate`;
    try {
      const a = await saveReading(pid, { name: V_PEF, value: String(e.pef), unit: 'L/min', context: ctx, tool: 'lung' });
      await saveReading(pid, { name: V_FEV1, value: e.fev1.toFixed(2), unit: 'L', context: ctx, tool: 'lung' });
      await saveReading(pid, { name: V_FVC, value: e.fvc.toFixed(2), unit: 'L', context: ctx, tool: 'lung' });
      setRec(a ? 'saved' : null);
      return !!a;
    } catch {
      setRec('failed');
      return false;
    }
  };

  const blow = async () => {
    setErr('');
    setRec(null);
    if (!supported) return setErr(t('tools.lungNeedsApp'));
    const p = await requestRecordingPermissionsAsync();
    if (!p.granted) return setErr(t('tools.lungMicOff'));
    // What this blow is compared with: everything before it.
    loadPast(pid).then(setPast);
    setLevel(0);
    let e: Effort | null = null;
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      const { samples, fs } = await captureBlow({ say, inWord: t('tools.lungSayIn'), blowWord: t('tools.lungSayBlow'), onPhase: setPhase, onLevel: setLevel });
      e = analyzeEffort(samples, fs, { quietS: QUIET_S * 0.8 });
    } catch (x: any) {
      setErr(x?.message ?? t('tools.lungMicOff'));
    }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    if (gone.current) return;
    if (!e || e.quality === 'none') {
      setPhase('idle');
      setRest(0);
      if (e) {
        setErr(t(QUALITY.none));
        say(t(QUALITY.none));
      }
      return;
    }
    setEffort(e);
    setBlows((n) => n + 1);
    setPhase('done');
    setRest(REST_S);
    say(t('tools.lungRelax'), { now: true });
    if (passed(e)) {
      success();
      if (await save(e)) say(t('tools.lungResultSay', { n: e.pef }));
    } else say(t(QUALITY[e.quality]));
    if (!gone.current) say(t('tools.lungRestSay'));
  };

  const running = phase === 'in' || phase === 'blow';
  return (
    <Screen noTopInset>
      <RideNote />
      {running ? (
        <Card>
          <Text accessibilityRole="header" testID="lung-running" style={{ color: phase === 'blow' ? c.accent : c.text, fontSize: 36, fontWeight: '800', textAlign: 'center', paddingTop: 12 }}>
            {phase === 'in' ? t('tools.lungReady') : level > 0 ? t('tools.lungKeep') : t('tools.lungBlow')}
          </Text>
          <Lungs phase={phase} level={level} />
          <Muted style={{ textAlign: 'center' }}>{t('tools.lungListening')}</Muted>
        </Card>
      ) : null}

      {phase === 'idle' ? (
        <SetupSheet sf="lungs.fill" title={t('tools.lungTitle')} benefit={t('tools.lungBenefit')} startLabel={t('tools.lungGo')} onStart={blow} testID="lung-start">
          <CheckGuide pose="lung" how={t('tools.lungHow')} />
          {(['tools.lungPicArm', 'tools.lungPicEdge', 'tools.lungPicOne'] as const).map((k, i) => (
            <View key={k} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: c.onPrimary, fontWeight: '800' }}>{i + 1}</Text>
              </View>
              <Text style={{ flex: 1, color: OnScene.text, fontSize: 17, lineHeight: 23, fontWeight: '600' }}>{t(k)}</Text>
            </View>
          ))}
        </SetupSheet>
      ) : null}

      {phase === 'done' && effort ? <LungResultCard effort={effort} rough={!passed(effort)} past={past} who={who} /> : null}
      {err ? (
        <Text accessibilityLiveRegion="polite" testID="lung-error" style={{ color: c.danger, fontSize: 17, lineHeight: 23 }}>
          {err}
        </Text>
      ) : null}
      {phase === 'done' && effort ? (
        <>
          <SavedToRecord state={rec} about={[V_PEF, V_FEV1, V_FVC]} testID="lung-saved" />
          <Card>
            {!passed(effort) && !rec ? <Button title={t('tools.lungUse')} onPress={() => save(effort)} testID="lung-use" /> : null}
            {blows >= MOST ? (
              <Muted>{t('tools.lungTryAgain')}</Muted>
            ) : rest > 0 ? (
              <Text testID="lung-rest" style={{ color: c.text, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>
                {t('tools.lungRest', { n: rest })}
              </Text>
            ) : (
              <Button title={t('tools.lungMore')} variant="ghost" onPress={blow} testID="lung-more" />
            )}
          </Card>
        </>
      ) : null}

      {!running && past.length ? (
        <Card>
          <H level={3}>{t('tools.lungHistory')}</H>
          {past.slice(0, 5).map((p) => (
            <Text key={p.at} style={{ color: c.text, fontSize: 15 }}>
              {new Date(p.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}: {p.pef} L/min
            </Text>
          ))}
        </Card>
      ) : null}

      {running ? null : (
        <>
          <Card>
            <Text style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '600' }} testID="lung-dizzy">
              {t('tools.lungDizzy')}
            </Text>
            <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{t('tools.lungEstimate')}</Text>
            <Muted>{t('tools.lungAskDoctor')}</Muted>
            <Muted>{t('tools.lungPrivacy')}</Muted>
            <Text style={{ color: c.danger, fontSize: 15, fontWeight: '600' }}>{t('tools.lungSevere')}</Text>
            <Button title={t('safety.call911')} variant="danger" onPress={() => openLink('tel:911')} testID="lung-911" />
          </Card>
          <NextSteps id="lung" />
        </>
      )}
    </Screen>
  );
}

/** Fills while they breathe in, and empties as they blow: what to do, without reading. */
function Lungs({ phase, level }: { phase: 'in' | 'blow'; level: number }) {
  const c = useTheme();
  const [size] = useState(() => new Animated.Value(0.35));
  useEffect(() => {
    Animated.timing(size, { toValue: phase === 'in' ? 1 : 0.35, duration: phase === 'in' ? 2600 : 4500, useNativeDriver: true }).start();
  }, [phase, size]);
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ height: 200, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ width: 190, height: 190, borderRadius: 95, backgroundColor: phase === 'blow' ? c.accent : c.primary, opacity: 0.9, transform: [{ scale: size }] }} />
      {/* How strong the blow is right now. */}
      <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 10, borderRadius: 5, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
        <View style={{ width: `${Math.round(level * 100)}%`, height: '100%', backgroundColor: c.strong }} />
      </View>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const c = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ color: c.textSecondary, fontSize: 15, flex: 1 }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
}

function LungResultCard({ effort: e, rough, past, who }: { effort: Effort; rough: boolean; past: Past[]; who: Who }) {
  const c = useTheme();
  const t = useT();
  const r = bestOf([e])!;
  const before = past.length ? Math.max(...past.map((p) => p.pef)) : 0;
  const best = Math.max(before, r.pef);
  // A rough number says nothing about a zone.
  const zone = !rough && before > 0 ? peakZone(r.pef, best) : null;
  const zoneKey: Record<string, MessageKey> = { green: 'tools.lungZoneGreen', yellow: 'tools.lungZoneYellow', red: 'tools.lungZoneRed' };
  const pred: Predicted | null = predictedLung(who);
  return (
    <Card>
      <H level={3}>{t('tools.lungResult')}</H>
      <Text testID="lung-result" accessibilityLabel={`${t('tools.lungPef')}: ${r.pef} L/min`} style={{ color: c.text, fontSize: 40, fontWeight: '300', fontVariant: ['tabular-nums'] }}>
        {r.pef} <Text style={{ fontSize: 17 }}>L/min</Text>
      </Text>
      <Muted>{t('tools.lungPef')}</Muted>
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>
        {t(QUALITY[e.quality])}
        {rough ? ` ${t('tools.lungRough')}${t('tools.lungLowQuality')}` : ''}
      </Text>
      <Stat label={t('tools.lungFev1')} value={`${r.fev1.toFixed(2)} L`} />
      <Stat label={t('tools.lungFvc')} value={`${r.fvc.toFixed(2)} L`} />
      <Stat label={t('tools.lungRatio')} value={`${Math.round(r.ratio * 100)}%`} />
      {rough ? null : before > 0 ? <Muted>{t('tools.lungBest', { pct: Math.round((r.pef / best) * 100), best })}</Muted> : <Muted>{t('tools.lungFirstBest')}</Muted>}
      {zone ? <Text style={{ color: zone === 'red' ? c.danger : c.text, fontSize: 15, fontWeight: '600' }}>{t(zoneKey[zone])}</Text> : null}
      {zone ? <Muted>{t('tools.lungZoneNote')}</Muted> : null}
      {pred ? <Muted>{`${t('tools.lungTypical', { pef: pred.pef, pct: Math.round((r.pef / pred.pef) * 100) })} ${t('tools.lungTypicalWho')}`}</Muted> : <Muted>{t('tools.lungNoTypical')}</Muted>}
    </Card>
  );
}
