/**
 * When a camera pulse check may stop, the same for the fingertip and the face (scripts/pulse-run-selftest.ts).
 *
 * It used to run 30 seconds, look once, and give up. Now it looks every 2 seconds once there is enough to read, and
 * stops as soon as two looks in a row agree (three when the signal is faint). A faint signal gets more time instead of a failure. Looks that must
 * agree also keep it honest: looking more often must not mean more made-up numbers.
 */
export const RUN_FIRST = 20;
export const RUN_STEP = 2;
/** The usual length, shown as the countdown. */
export const RUN_USUAL = 30;
export const RUN_MAX = 46;
/** The fingertip keeps trying longer: finding the right spot for the finger can take a minute, and only the newest part counts. */
export const FINGER_MAX = 90;
export const FINGER_WINDOW = 20;
/** The face too: a weak signal gets more time instead of a failure. */
export const FACE_MAX = 70;
/** Only the newest part counts, so a shaky start ages out. */
export const RUN_WINDOW = 30;
/** This clear, two looks are enough; fainter, it takes three. */
export const RUN_CLEAR = 0.6;
/** A slow number is what hand drift and changing light imitate best, so it must hold for the whole usual length. */
export const RUN_SLOW = 60;
const SLOW_LOOKS = 6;
const AGREE = 3; // beats

export type Look = { bpm: number; quality: number };
/** `same`: the looks in a row that agree, newest last. */
export type RunState = { at: number; same: Look[] };
export const newRun = (): RunState => ({ at: 0, same: [] });

/** Is it time to look again? */
export const lookDue = (run: RunState, elapsed: number) => elapsed >= RUN_FIRST && elapsed - run.at >= RUN_STEP;

/** Give it one look (null = no clear rhythm). Returns the result to keep, 'more' to go on, or 'stop' when time is up. */
export function afterLook(run: RunState, elapsed: number, look: Look | null, max = RUN_MAX): Look | 'more' | 'stop' {
  run.at = elapsed;
  run.same = look ? [...run.same.filter((x) => Math.abs(x.bpm - look.bpm) <= AGREE), look] : [];
  const n = run.same.length;
  const need = look && look.bpm < RUN_SLOW ? SLOW_LOOKS : Math.min(...run.same.map((x) => x.quality)) >= RUN_CLEAR ? 2 : 3;
  if (look && n >= need) return look;
  return elapsed >= max ? 'stop' : 'more';
}
