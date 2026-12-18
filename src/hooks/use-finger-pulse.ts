import { useCallback, useEffect, useRef, useState } from 'react';

import { useMoving } from '@/hooks/use-moving';
import { saveCheckLog, short } from '@/lib/check-log';
import { type Mix } from '@/lib/beat';
import { fingerSure, lensState, pulseCamera, pulseFacts, pulseNow, pulseStatus, startPulse, wave, type PulseLens, type Sample, type Signal } from '@/lib/pulse';
import { afterLook, lookDue, FINGER_MAX, FINGER_WINDOW, newRun, RUN_USUAL, type Look } from '@/lib/pulse-run';
import { clearEnough } from '@/lib/still';
import { useT } from '@/i18n';
import { success } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';

export type FingerWhy = 'finger' | 'signal' | 'picture' | 'phone' | 'car' | 'bright';

/**
 * The fingertip pulse check, start to finish, for every screen that has one (tools/pulse.tsx, the vitals kit):
 * finds the finger, waits for the brightness to settle, looks for a steady rhythm until it has one, says what is
 * wrong when there isn't, and keeps a log that can be sent.
 */
export function useFingerPulse(end: (r: { ok: true; look: Look; samples: Sample[] } | { ok: false; why: FingerWhy }) => void) {
  const [running, setRunning] = useState(false);
  const [lens, setLens] = useState<PulseLens>('none');
  const [rgb, setRgb] = useState<[number, number, number] | null>(null);
  /** The right lens is covered by a finger: the screen turns red and says so. */
  const [sure, setSure] = useState(false);
  const [settling, setSettling] = useState(false);
  const [since, setSince] = useState(0);
  const [frameAge, setFrameAge] = useState<number | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const [signal, setSignal] = useState<Signal>('none');
  const [elapsed, setElapsed] = useState(0);
  const [line, setLine] = useState<number[]>([]);
  const [log, setLog] = useState<string | null>(null);
  const { moving, mark, moved, shaking } = useMoving();
  const t = useT();

  const stopCamera = useRef<(() => void) | null>(null);
  const over = useRef(true);
  const startedAt = useRef(0);
  const lastFrame = useRef(0);
  const fingerSeen = useRef(false);
  /** Every frame of this check (for the log), and the ones that count. */
  const all = useRef<Sample[]>([]);
  const samples = useRef<Sample[]>([]);
  const looks = useRef<Record<string, unknown>[]>([]);
  const endRef = useRef(end);
  useEffect(() => {
    endRef.current = end;
  });

  const finish = useCallback(
    (r: { look: Look } | { why: FingerWhy } | 'stopped') => {
      if (over.current) return;
      over.current = true;
      const camera = pulseCamera();
      stopCamera.current?.();
      stopCamera.current = null;
      setRunning(false);
      // A check the person stopped after a while is worth a look too: that is often the one that isn't working.
      if (r !== 'stopped' || all.current.length > 150)
        setLog(
          saveCheckLog('finger', {
            camera,
            moved: moved(),
            shaking: shaking(),
            looks: looks.current,
            result: r,
            columns: ['t', 'r', 'g', 'b', 'clip', 'set', 'held', 'uneven'],
            frames: all.current.map((s) => [short(s.t - all.current[0].t), short(s.r), short(s.g), short(s.b), short(s.clip ?? -1), s.set ?? -1, s.held == null ? -1 : s.held ? 1 : 0, short(s.uneven ?? -1)]),
          }),
        );
      if (r === 'stopped') return;
      endRef.current('look' in r ? { ok: true, look: r.look, samples: samples.current } : { ok: false, why: r.why });
    },
    [moved, shaking],
  );

  useEffect(
    () => () => {
      over.current = true;
      stopCamera.current?.();
      stopCamera.current = null;
    },
    [],
  );
  // Twice a second, so "no picture" and the tips show up even when the camera sends nothing.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const now = Date.now();
      const s = (now - startedAt.current) / 1000;
      setSince(s);
      setFrameAge(lastFrame.current ? (now - lastFrame.current) / 1000 : null);
      if (pulseStatus('none', s, 0).giveUp) finish({ why: !lastFrame.current ? 'picture' : (moved() ?? (fingerSeen.current ? 'signal' : 'finger')) });
    }, 500);
    return () => clearInterval(id);
  }, [running, finish, moved]);

  /** Throws when the camera can't start. */
  const start = useCallback(() => {
    let run = newRun();
    let onSince: number | null = null;
    let offSince: number | null = null;
    let waitFrom: number | null = null;
    let mix: Mix = 'rg';
    let shownAt = 0;
    let smoothFrom: number | null = null;
    let told = false;
    /** Seconds in when it was last said that the signal is weak, and what to do. */
    let helpedAt = 0;
    let toldAt = -99;
    // Found the right lens: turn red, buzz and say it. Not again for a moment's slip.
    const found = (at: number) => {
      if (told) return;
      told = true;
      setSure(true);
      if (at - toldAt < 5) return;
      toldAt = at;
      success();
      cue(t('vitals.pulseGotSay'));
    };
    all.current = [];
    samples.current = [];
    looks.current = [];
    fingerSeen.current = false;
    lastFrame.current = 0;
    startedAt.current = Date.now();
    over.current = false;
    setLens('none');
    setSure(false);
    setRgb(null);
    setSettling(false);
    setSince(0);
    setFrameAge(null);
    setLog(null);
    const reset = () => {
      run = newRun();
      helpedAt = 0;
      onSince = null;
      samples.current = [];
      setElapsed(0);
      setLive(null);
      setSignal('none');
      setLine([]);
    };
    reset();
    setRunning(true);
    const onBatch = (batch: Sample[]) => {
      if (over.current) return;
      const last = batch.at(-1)!;
      lastFrame.current = Date.now();
      all.current.push(...batch);
      const seen = lensState(last);
      setLens(seen);
      setRgb([last.r, last.g, last.b]);
      if (seen !== 'finger') {
        setSettling(false);
        smoothFrom = null;
        told = false;
        setSure(false);
        // A short slip (under 4 seconds) is ignored; longer, and the count starts again when the finger is back.
        offSince ??= last.t;
        if (onSince != null && last.t - offSince >= 4) reset();
        return;
      }
      fingerSeen.current = true;
      if (!fingerSure(last)) smoothFrom = null;
      else if (last.t - (smoothFrom ??= last.t) >= 0.6) found(last.t);
      offSince = null;
      // The camera sets its brightness for the finger first. Never wait on it for long: the reading can do without.
      waitFrom ??= last.t;
      const waiting = last.held === false && onSince == null && last.t - waitFrom < 4;
      setSettling(waiting);
      if (waiting) return;
      if (onSince == null) {
        onSince = last.t;
        mark();
      }
      samples.current.push(...batch);
      const from = last.t - FINGER_WINDOW;
      // Heart rate variability likes a longer piece than the number does.
      if (samples.current[0].t < last.t - 35) samples.current = samples.current.filter((s) => s.t >= last.t - 30);
      const el = last.t - onSince;
      setElapsed(el);
      // Once a second is enough for the number; the line moves with every batch.
      if (last.t - shownAt >= 1) {
        shownAt = last.t;
        const now = pulseNow(samples.current);
        setLive(now.bpm);
        if (now.bpm != null) found(last.t);
        setSignal(now.signal);
        if (now.signal === 'faint' && el >= 10 && (!helpedAt || el - helpedAt >= 18)) {
          helpedAt = el;
          cue(t('numbers.sigHelp'));
        }
        if (now.mix) mix = now.mix;
      }
      const recent = samples.current.slice(-150);
      setLine(wave(recent, mix).slice(-90));
      if (!lookDue(run, el)) return;
      const facts = pulseFacts(samples.current.filter((s) => s.t >= from));
      const shook = moved();
      const good = facts.find((f) => f.ok && clearEnough(f.quality, shook)) ?? null;
      looks.current.push({ at: short(el, 1), moved: shook, facts });
      const said = afterLook(run, el, good, FINGER_MAX);
      if (said === 'more') return;
      if (said !== 'stop') return finish({ look: { bpm: said.bpm, quality: said.quality } });
      const clip = samples.current.reduce((a, s) => a + (s.clip ?? 0), 0) / samples.current.length;
      finish({ why: shook ?? (clip > 0.1 ? 'bright' : 'signal') });
    };
    try {
      stopCamera.current = startPulse(onBatch);
    } catch (e) {
      over.current = true;
      setRunning(false);
      throw e;
    }
  }, [finish, mark, moved, t]);

  return { running, sure, start, stop: () => finish('stopped'), lens, rgb, settling, since, frameAge, live: moving === 'car' ? null : live, signal, elapsed, left: Math.max(0, Math.ceil(RUN_USUAL - elapsed)), line,
    // A hand that moves a little while the heartbeat is coming through is fine: say nothing.
    moving: moving === 'phone' && signal === 'clear' ? ('still' as const) : moving,
    log,
  };
}
