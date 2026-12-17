import { File } from 'expo-file-system';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { requireOptionalNativeModule } from 'expo';
import * as Device from 'expo-device';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { RunningScene, SetupSheet } from '@/components/session';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { dbAvailable } from '@/lib/db';
import { success } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';
import { analyzeAah, analyzeSentence, concat, meteringEnv, phonationTime, speechRate, toMono, trendOf, type Trend } from '@/lib/voice-math';

/**
 * Voice check: hold "aaah" (longest time, pitch, pitch and loudness steadiness), then read a sentence
 * (speaking rate, pauses). The sound is analysed on the phone and thrown away; only the numbers are
 * saved as vitals in the person's record, and each sits next to their own past results.
 *
 * Raw sound comes from expo-audio's live stream (full app, iOS and Android). Where there is no stream
 * (Expo Go, web), the recorder's loudness metering gives the "aaah" time and a rough speaking rate; the
 * recording file it needs is deleted right after.
 */

/** The names saved in the record (vitals). */
export const VOICE_VITALS = {
  mpt: 'Voice: longest aah',
  jitter: 'Voice: pitch steadiness (jitter)',
  shimmer: 'Voice: loudness steadiness (shimmer)',
  pitch: 'Voice: pitch',
  rate: 'Voice: speaking rate',
} as const;
type Key = keyof typeof VOICE_VITALS;
const UNIT: Record<Key, string> = { mpt: 's', jitter: '%', shimmer: '%', pitch: 'Hz', rate: 'syllables/s' };
const DIGITS: Record<Key, number> = { mpt: 1, jitter: 2, shimmer: 2, pitch: 0, rate: 1 };

// The live stream needs a real microphone: on the iOS Simulator with no input it throws a native
// exception JS can't catch (the app closes), so simulators use the metering path.
const streamOk = (() => {
  try {
    return Device.isDevice && !!(requireOptionalNativeModule('ExpoAudio') as any)?.AudioStream;
  } catch {
    return false;
  }
})();

type Task = 'aah' | 'read';
type Row = { key: Key; value: number; trend: Trend; past: number[] };
type Out = { rows: Row[]; skipped: Key[]; tooShort?: boolean; pauses?: number; rough?: boolean };

const METER_MS = 50;
const QUIET_END_MS: Record<Task, number> = { aah: 1200, read: 2500 };
const MAX_MS: Record<Task, number> = { aah: 60_000, read: 30_000 };

/** This person's past values for each voice vital, oldest first. */
async function pastValues(pid: string): Promise<Record<Key, number[]>> {
  const out: Record<Key, number[]> = { mpt: [], jitter: [], shimmer: [], pitch: [], rate: [] };
  if (!dbAvailable) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const repo = require('@/lib/repo') as typeof import('@/lib/repo');
    const rows = (await repo.vitals.list(pid)).filter((v) => v.name?.startsWith('Voice: '));
    rows.sort((a, b) => (a.measured_at ?? 0) - (b.measured_at ?? 0));
    for (const r of rows) {
      const k = (Object.keys(VOICE_VITALS) as Key[]).find((x) => VOICE_VITALS[x] === r.name);
      const v = parseFloat(String(r.value_text ?? ''));
      if (k && Number.isFinite(v)) out[k].push(v);
    }
  } catch {}
  return out;
}

export default function VoiceScreen() {
  const c = useTheme();
  const t = useT();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const [task, setTask] = useState<Task | null>(null);
  const [secs, setSecs] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [aah, setAah] = useState<Out | null>(null);
  const [read, setRead] = useState<Out | null>(null);
  const [rec, setRec] = useState<RecordState>(null);

  // Everything heard lives only in these refs until the analysis ends, then it is dropped.
  const r = useRef({
    task: null as Task | null,
    stream: null as any,
    sub: null as { remove: () => void } | null,
    poll: null as ReturnType<typeof setInterval> | null,
    tick: null as ReturnType<typeof setInterval> | null,
    chunks: [] as Float32Array[],
    sr: 0,
    levels: [] as number[],
    t0: 0,
    base: [] as number[],
    heard: false,
    early: false,
    lastVoice: 0,
  });

  const fmt = useCallback((k: Key, v: number) => `${v.toFixed(DIGITS[k])} ${k === 'rate' ? t('tools.vcRateUnit') : UNIT[k]}`, [t]);

  const release = useCallback(async () => {
    const s = r.current;
    if (s.poll) clearInterval(s.poll);
    if (s.tick) clearInterval(s.tick);
    s.poll = s.tick = null;
    s.sub?.remove();
    s.sub = null;
    if (s.stream) {
      try {
        s.stream.stop();
        s.stream.release?.();
      } catch {}
      s.stream = null;
    } else {
      try {
        await recorder.stop();
      } catch {}
      // The recording is not kept: only its loudness numbers were used.
      try {
        if (recorder.uri) new File(recorder.uri).delete();
      } catch {}
    }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
  }, [recorder]);

  /** Stops listening, works out the numbers, saves them and drops the sound. */
  const finish = useCallback(async () => {
    const s = r.current;
    const which = s.task;
    if (!which) return;
    s.task = null;
    await release();
    setTask(null);
    setBusy(true);
    await new Promise((res) => setTimeout(res, 30)); // let "Working out…" show
    const chunks = s.chunks;
    const levels = s.levels;
    const sr = s.sr;
    s.chunks = [];
    s.levels = [];
    try {
      const raw = chunks.length && sr ? concat(chunks) : null;
      const pid = activeId();
      const past = await pastValues(pid);
      const rows: Row[] = [];
      const add = (k: Key, v: number | null | undefined) => {
        if (v === null || v === undefined || !Number.isFinite(v)) return;
        rows.push({ key: k, value: v, trend: trendOf(v, past[k]), past: past[k].slice(-5) });
      };
      let out: Out;
      if (which === 'aah') {
        const a = raw ? analyzeAah(raw, sr) : { mpt: Math.round(phonationTime(meteringEnv(levels), METER_MS / 1000).seconds * 10) / 10, pitch: null, jitter: null, shimmer: null, cycles: 0 };
        if (a.mpt < 0.5) {
          setBusy(false);
          return setErr(t('tools.vcNoVoice'));
        }
        add('mpt', a.mpt);
        add('pitch', a.pitch);
        add('jitter', a.jitter);
        add('shimmer', a.shimmer);
        out = { rows, skipped: raw ? [] : ['pitch', 'jitter', 'shimmer'], tooShort: !!raw && a.jitter === null };
      } else {
        const sp = raw ? analyzeSentence(raw, sr) : speechRate(meteringEnv(levels), METER_MS / 1000);
        if (sp.syllables < 3) {
          setBusy(false);
          return setErr(t('tools.vcNoVoice'));
        }
        add('rate', Math.round(sp.rate * 10) / 10);
        out = { rows, skipped: [], pauses: Math.round(sp.pauseRatio * 100), rough: !raw };
      }
      // Into the person's record (vitals), so the graph, My Care and the AI see them.
      let saved: RecordState = null;
      try {
        for (const row of rows) {
          const how = raw ? 'phone microphone, sound analysed on the phone and not kept' : 'phone microphone loudness only, not kept';
          const context = row.key === 'rate' && out.pauses !== undefined ? `read a sentence; pauses ${out.pauses}% of the time; ${how}` : `${which === 'aah' ? 'sustained aah' : 'read a sentence'}; ${how}`;
          const res = await saveReading(pid, { name: VOICE_VITALS[row.key], value: row.value.toFixed(DIGITS[row.key]), unit: UNIT[row.key], context, tool: 'voice-check' });
          if (res) saved = 'saved';
        }
      } catch {
        saved = 'failed';
      }
      setRec(saved);
      if (which === 'aah') setAah(out);
      else setRead(out);
      success();
    } catch (e: any) {
      setErr(e?.message ?? t('tools.vcMicFail'));
    } finally {
      setBusy(false);
    }
  }, [release, t]);

  const onLevel = useCallback(
    (db: number) => {
      const s = r.current;
      if (!s.task) return;
      const now = Date.now();
      const el = now - s.t0;
      if (el < 300) {
        s.base.push(db);
        return;
      }
      const sorted = [...s.base].sort((a, b) => a - b);
      const first = sorted[Math.floor(sorted.length / 2)] ?? -50;
      // Already loud at the start: they began at once. That level is their voice, not the room, unless
      // something clearly louder comes later.
      if (db > first + 12) s.early = false;
      else if (first > -42 && !s.heard) s.early = s.heard = true;
      const base = s.early ? first - 22 : Math.min(first, -35);
      if (db > base + 12 && db > -60) {
        s.heard = true;
        s.lastVoice = now;
      }
      if ((s.heard && now - s.lastVoice > QUIET_END_MS[s.task]) || (!s.heard && el > 8000) || el > MAX_MS[s.task]) finish();
    },
    [finish],
  );

  const start = async (which: Task) => {
    setErr('');
    setRec(null);
    if (which === 'aah') setAah(null);
    else setRead(null);
    const p = await requestRecordingPermissionsAsync().catch(() => ({ granted: false }));
    if (!p.granted) return setErr(t('tools.vcMic'));
    const s = r.current;
    Object.assign(s, { chunks: [], levels: [], sr: 0, base: [], heard: false, early: false, lastVoice: 0 });
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (streamOk) {
        const M = requireOptionalNativeModule('ExpoAudio') as any;
        s.stream = new M.AudioStream({ sampleRate: 48000, channels: 1, encoding: 'float32' });
        s.sub = s.stream.addListener('audioStreamBuffer', (b: { data: ArrayBuffer; sampleRate: number; channels?: number }) => {
          if (!r.current.task) return;
          const x = toMono(new Float32Array(b.data.slice(0)), b.channels ?? 1);
          r.current.sr = b.sampleRate;
          r.current.chunks.push(x);
          let e = 0;
          for (let i = 0; i < x.length; i++) e += x[i] * x[i];
          const rms = Math.sqrt(e / Math.max(1, x.length));
          onLevel(rms > 1e-5 ? 20 * Math.log10(rms) : -100);
        });
        await s.stream.start();
      } else {
        await recorder.prepareToRecordAsync();
        recorder.record();
        s.poll = setInterval(() => {
          const st = recorder.getStatus();
          if (typeof st.metering === 'number') {
            r.current.levels.push(st.metering);
            onLevel(st.metering);
          } else if (Date.now() - r.current.t0 > 2500 && !r.current.levels.length) {
            // This build gives no loudness readings, so nothing can be measured.
            r.current.task = null;
            release();
            setTask(null);
            setErr(t('tools.vcMicFail'));
          }
        }, METER_MS);
      }
    } catch (e: any) {
      s.task = null;
      await release();
      // Plain words for the person; the technical reason goes to the log.
      console.warn('voice check: microphone did not start', e?.message);
      return setErr(t('tools.vcMicFail'));
    }
    s.t0 = Date.now();
    s.task = which;
    setSecs(0);
    setTask(which);
    s.tick = setInterval(() => setSecs((Date.now() - r.current.t0) / 1000), 250);
  };

  // Leaving the screen mid-check: stop the microphone and drop the sound.
  useEffect(
    () => () => {
      if (r.current.task) {
        r.current.task = null;
        r.current.chunks = [];
        release();
      }
    },
    [release],
  );

  const next: Task = aah && !read ? 'read' : 'aah';

  return (
    <Screen noTopInset>
      <RideNote />
      {task ? (
        <RunningScene
          label={t('tools.vcListening')}
          big={`${secs.toFixed(task === 'aah' ? 1 : 0)} s`}
          line={task === 'aah' ? t('tools.vcAahLive') : t('tools.vcReadLive')}
          extra={
            task === 'read' ? (
              <Text accessibilityRole="text" style={{ color: '#FFFFFF', fontSize: 24, fontWeight: '600', lineHeight: 32 }}>
                {t('tools.vcSentence')}
              </Text>
            ) : undefined
          }
          onStop={finish}
          stopLabel={t('tools.vcStop')}
          testID="voice-stop"
        />
      ) : (
        <SetupSheet
          sf="waveform"
          title={t('tools.n_voicecheck')}
          benefit={t('tools.vcBenefit')}
          options={[
            { label: t('tools.vcStep1'), value: t('tools.vcStep1Val') },
            { label: t('tools.vcStep2'), value: t('tools.vcStep2Val') },
          ]}
          startLabel={busy ? t('tools.vcWorking') : next === 'aah' ? t('tools.vcStartAah') : t('tools.vcStartRead')}
          disabled={busy}
          onStart={() => start(next)}
          testID="voice-start">
          {next === 'aah' ? (
            <Text style={{ color: '#FFFFFF', fontSize: 16, lineHeight: 22 }}>{t('tools.vcAahHow')}</Text>
          ) : (
            <View style={{ gap: 6 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 16, lineHeight: 22 }}>{t('tools.vcReadHow')}</Text>
              <Text style={{ color: '#FFFFFF', fontSize: 22, fontWeight: '600', lineHeight: 30 }}>{t('tools.vcSentence')}</Text>
            </View>
          )}
          <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 14, lineHeight: 20 }}>{t('tools.vcPrivacy')}</Text>
        </SetupSheet>
      )}

      {err ? (
        <Muted style={{ color: c.danger }} testID="voice-error">
          {err}
        </Muted>
      ) : null}
      {!task ? <SavedToRecord state={rec} about={Object.values(VOICE_VITALS)} testID="voice-saved" /> : null}

      {!task && (aah || read) ? (
        <Card>
          <H level={3}>{t('tools.vcResults')}</H>
          {[aah, read].map((o) =>
            o?.rows.map((row) => <ResultRow key={row.key} row={row} label={t(`tools.${({ mpt: 'vcMpt', pitch: 'vcPitch', jitter: 'vcJitter', shimmer: 'vcShimmer', rate: 'vcRate' } as const)[row.key]}`)} fmt={fmt} />),
          )}
          {aah?.rows.some((x) => x.key === 'jitter' || x.key === 'shimmer') ? <Muted style={{ fontSize: 13 }}>{t('tools.vcLowerSteadier')}</Muted> : null}
          {read?.pauses !== undefined ? <Text style={{ color: c.text, fontSize: 15 }}>{t('tools.vcPauses', { pct: read.pauses })}</Text> : null}
          {aah?.skipped.length ? (
            <Muted style={{ fontSize: 13 }}>{t('tools.vcSkipped', { list: [t('tools.vcPitch'), t('tools.vcJitter'), t('tools.vcShimmer')].join(', ') })}</Muted>
          ) : aah?.tooShort ? (
            <Muted style={{ fontSize: 13 }}>{t('tools.vcTooShort')}</Muted>
          ) : null}
          {read?.rough ? <Muted style={{ fontSize: 13 }}>{t('tools.vcRough')}</Muted> : null}
          {aah && read ? <Button title={t('tools.vcRedoAah')} variant="ghost" onPress={() => start('aah')} testID="voice-again" /> : null}
        </Card>
      ) : null}
      {aah && !read && !task ? <Button title={t('tools.vcRedoAah')} variant="ghost" onPress={() => start('aah')} testID="voice-redo" /> : null}

      <Text style={{ color: c.textSecondary, fontSize: 13, lineHeight: 18 }} testID="voice-doctor">
        {t('tools.vcDoctor')}
      </Text>
      <NextSteps id="voicecheck" />
    </Screen>
  );
}

/** One result with its trend against the person's own usual, and small bars of the last few. */
function ResultRow({ row, label, fmt }: { row: Row; label: string; fmt: (k: Key, v: number) => string }) {
  const c = useTheme();
  const t = useT();
  const { trend } = row;
  const usual = fmt(row.key, trend.typical);
  const words =
    trend.kind === 'first'
      ? t('tools.vcFirst')
      : trend.kind === 'same'
        ? t('tools.vcSame', { usual })
        : t(trend.kind === 'up' ? 'tools.vcUp' : 'tools.vcDown', { pct: Math.abs(trend.pct), usual });
  const all = [...row.past, row.value];
  const top = Math.max(...all, 1e-9);
  return (
    <View style={{ gap: 4, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.line }} accessible accessibilityLabel={`${label}: ${fmt(row.key, row.value)}. ${words}${row.past.length ? ` ${t('tools.vcPast', { list: row.past.map((v) => fmt(row.key, v)).join(', ') })}` : ''}`}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.textSecondary, fontSize: 14 }}>{label}</Text>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{fmt(row.key, row.value)}</Text>
        </View>
        {row.past.length ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 32 }} importantForAccessibility="no-hide-descendants">
            {all.map((v, i) => (
              <View key={i} style={{ width: 8, height: Math.max(3, (v / top) * 32), borderRadius: 2, backgroundColor: i === all.length - 1 ? c.accent : c.line }} />
            ))}
          </View>
        ) : null}
      </View>
      <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 19 }}>{words}</Text>
    </View>
  );
}
