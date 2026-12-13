/**
 * The device coach (tools/technique.tsx): inhalers, insulin pens, eye drops, nasal sprays and
 * auto-injectors, step by step. This file holds the steps (as i18n keys in src/i18n/coach.ts), the
 * timers, the drawings each step shows and the "common mistakes" lists, plus `deviceFromText`, which
 * tells from a medicine's name or form whether the coach applies (for the links on the label and
 * medicine screens).
 *
 * Pure (no React Native), so scripts/voice-coach-selftest.ts checks it with bun.
 * NEEDS CLINICIAN REVIEW: every step, timer and mistake should be signed off by a pharmacist or
 * respiratory/diabetes educator before release. Device makers' own leaflets always win.
 */

export type DeviceId = 'mdi' | 'mdiSpacer' | 'dpi' | 'insulinPen' | 'eyeDrops' | 'nasalSpray' | 'autoInjector';

/** What the drawing for a step shows: the device, plus one action sign. */
export type Art =
  | 'hands'
  | 'shake'
  | 'cap'
  | 'breatheOut'
  | 'seal'
  | 'press'
  | 'inhale'
  | 'hold'
  | 'wait'
  | 'rinse'
  | 'load'
  | 'check'
  | 'needle'
  | 'prime'
  | 'dial'
  | 'site'
  | 'inject'
  | 'sharps'
  | 'tilt'
  | 'drop'
  | 'duct'
  | 'nose'
  | 'call';

export type Step = {
  /** i18n key in the coach area: `coach.<key>`. */
  key: string;
  art: Art;
  /** A countdown, in seconds. */
  timer?: number;
  /** What the countdown is for (its spoken start line): `coach.t_<timerKind>`. */
  timerKind?: 'hold' | 'needle' | 'duct' | 'wait' | 'between' | 'shake' | 'autoHold';
  /** Offer the microphone breath check on this step (metered-dose inhalers only). */
  breath?: boolean;
};

export type Device = { id: DeviceId; icon: string; steps: Step[]; mistakes: string[] };

const s = (key: string, art: Art, more: Partial<Step> = {}): Step => ({ key, art, ...more });

export const DEVICES: Record<DeviceId, Device> = {
  mdi: {
    id: 'mdi',
    icon: '🫁',
    steps: [
      s('mdi0', 'prime'),
      s('mdi1', 'shake', { timer: 5, timerKind: 'shake' }),
      s('mdi2', 'cap'),
      s('mdi3', 'breatheOut'),
      s('mdi4', 'seal'),
      s('mdi5', 'press'),
      s('mdi6', 'inhale', { breath: true }),
      s('mdi7', 'hold', { timer: 10, timerKind: 'hold' }),
      s('mdi8', 'wait', { timer: 60, timerKind: 'between' }),
      s('mdi9', 'rinse'),
    ],
    mistakes: ['mmPrime', 'mmShake', 'mmBreatheOut', 'mmTooFast', 'mmNoHold', 'mmTwoPuffs', 'mmEmpty', 'mmRinse'],
  },
  mdiSpacer: {
    id: 'mdiSpacer',
    icon: '🫁',
    steps: [
      s('sp0', 'prime'),
      s('sp1', 'shake', { timer: 5, timerKind: 'shake' }),
      s('sp2', 'cap'),
      s('sp3', 'breatheOut'),
      s('sp4', 'seal'),
      s('sp5', 'press'),
      s('sp6', 'inhale', { breath: true }),
      s('sp7', 'hold', { timer: 10, timerKind: 'hold' }),
      s('sp8', 'wait', { timer: 60, timerKind: 'between' }),
      s('sp9', 'rinse'),
    ],
    mistakes: ['mmPrime', 'mmShake', 'mmSpacerWhistle', 'mmSpacerTwo', 'mmSpacerWait', 'mmNoHold', 'mmSpacerClean', 'mmRinse'],
  },
  dpi: {
    id: 'dpi',
    icon: '🌀',
    steps: [
      s('dp1', 'load'),
      s('dp2', 'breatheOut'),
      s('dp3', 'seal'),
      s('dp4', 'inhale'),
      s('dp5', 'hold', { timer: 10, timerKind: 'hold' }),
      s('dp6', 'cap'),
      s('dp7', 'rinse'),
    ],
    mistakes: ['mmDpiShake', 'mmDpiBlow', 'mmDpiSlow', 'mmDpiWet', 'mmNoHold', 'mmRinse'],
  },
  insulinPen: {
    id: 'insulinPen',
    icon: '💉',
    steps: [
      s('ip1', 'hands'),
      s('ip2', 'check'),
      s('ip3', 'needle'),
      s('ip4', 'prime'),
      s('ip5', 'dial'),
      s('ip6', 'site'),
      s('ip7', 'inject'),
      s('ip8', 'hold', { timer: 10, timerKind: 'needle' }),
      s('ip9', 'sharps'),
    ],
    mistakes: ['mmPenPrime', 'mmPenHold', 'mmPenSameSpot', 'mmPenReuse', 'mmPenMix', 'mmPenShare', 'mmPenHeat'],
  },
  eyeDrops: {
    id: 'eyeDrops',
    icon: '💧',
    steps: [
      s('ed1', 'hands'),
      s('ed2', 'tilt'),
      s('ed3', 'drop'),
      s('ed4', 'duct', { timer: 60, timerKind: 'duct' }),
      s('ed5', 'wait', { timer: 300, timerKind: 'wait' }),
      s('ed6', 'cap'),
    ],
    mistakes: ['mmEyeTouch', 'mmEyeBlink', 'mmEyeTwo', 'mmEyeWait', 'mmEyeContacts', 'mmEyeOld'],
  },
  nasalSpray: {
    id: 'nasalSpray',
    icon: '👃',
    steps: [
      s('ns1', 'nose'),
      s('ns2', 'shake'),
      s('ns3', 'prime'),
      s('ns4', 'tilt'),
      s('ns5', 'press'),
      s('ns6', 'inhale'),
      s('ns7', 'cap'),
    ],
    mistakes: ['mmNasalMiddle', 'mmNasalSniff', 'mmNasalBack', 'mmNasalPrime', 'mmNasalShare'],
  },
  autoInjector: {
    id: 'autoInjector',
    icon: '🩹',
    steps: [
      s('ai1', 'call'),
      s('ai2', 'cap'),
      s('ai3', 'site'),
      s('ai4', 'inject'),
      s('ai5', 'hold', { timer: 10, timerKind: 'autoHold' }),
      s('ai6', 'call'),
    ],
    mistakes: ['mmAiThumb', 'mmAiWait', 'mmAiSite', 'mmAiTrainer', 'mmAiExpired', 'mmAiTwo'],
  },
};

export const DEVICE_ORDER: DeviceId[] = ['mdi', 'mdiSpacer', 'dpi', 'insulinPen', 'eyeDrops', 'nasalSpray', 'autoInjector'];

export const isDevice = (x: unknown): x is DeviceId => typeof x === 'string' && (DEVICE_ORDER as string[]).includes(x);

// Name and form words. Lowercase, checked in this order (an auto-injector before "pen", insulin before inhaler).
// The auto-injector coach is for epinephrine only: "auto-injector" alone (Humira, sumatriptan…) is not enough.
const AUTO = /\b(epi[ -]?pen|auvi[ -]?q|adrenaclick|symjepi|epinephrine|epinefrina|epinefrin|adrenalina|adrenalin)/;
// GLP-1 pens are not insulin: their steps differ (no insulin coach for them).
const GLP1 = /\b(semaglutide|tirzepatide|liraglutide|dulaglutide|exenatide|ozempic|wegovy|mounjaro|zepbound|victoza|saxenda|trulicity|byetta|bydureon)\b/;
const INSULIN = /\b(insulin|insulina|ensilin|lantus|humalog|novolog|basaglar|levemir|tresiba|toujeo|admelog|apidra|fiasp|lyumjev|semglee|rezvoglar|humulin|novolin|kwikpen|flexpen|flextouch|solostar)\b/;
const EYE = /(\beye ?drops?\b|\bophthalmic\b|\bophth\b|gotas (para (los )?)?ojos|gout (pou )?je|\blatanoprost\b|\bxalatan\b|\blumigan\b|\bbimatoprost\b|\btravatan\b|\btravoprost\b|\bdorzolamide\b|\bcosopt\b|\bbrimonidine\b|\balphagan\b|\bcombigan\b|\brestasis\b|\bxiidra\b|\bartificial tears\b|\blagrimas artificiales\b|\bsystane\b)/;
const NASAL_NOT = /\b(narcan|naloxone|kloxxado)\b/;
const NASAL = /(\bnasal\b|\bnose spray\b|\bspray nasal\b|\bespray nasal\b|\bflonase\b|\bnasacort\b|\brhinocort\b|\bnasonex\b|\bazelastine\b|\bastelin\b|\bastepro\b|\bafrin\b|\boxymetazoline\b|\bmometasone nasal\b|\bdymista\b|\bryaltris\b|\bsprè nen\b|\bspre nen\b)/;
const DPI = /\b(diskus|ellipta|flexhaler|respiclick|handihaler|twisthaler|pressair|inhalation powder|inhub|digihaler|breo|trelegy|anoro|incruse|arnuity|asmanex|pulmicort flexhaler|wixela|tudorza|spiriva handihaler)\b/;
const MDI = /\b(inhaler|inhalers|inhalador|inhaladores|enalate|enalatè|pòmp|pomp pou souf|hfa|inhalation aerosol|aerosol|metered|albuterol|salbutamol|ventolin|proair|proventil|levalbuterol|xopenex|symbicort|breyna|advair hfa|flovent|qvar|dulera|alvesco|atrovent|combivent|bevespi|airsupra|breztri|spacer|aerochamber|camara espaciadora)\b/;

/**
 * Which coach fits a medicine, from its name and (if known) its form ("inhalation aerosol",
 * "ophthalmic solution", "pen injector"). null when none does.
 */
export function deviceFromText(name: string, form = ''): DeviceId | null {
  const t = `${name} ${form}`.toLowerCase().normalize('NFC');
  if (!t.trim()) return null;
  if (AUTO.test(t)) return 'autoInjector';
  if (GLP1.test(t)) return null;
  if (INSULIN.test(t)) return 'insulinPen';
  if (EYE.test(t)) return 'eyeDrops';
  if (!NASAL_NOT.test(t) && NASAL.test(t)) return 'nasalSpray';
  if (DPI.test(t)) return 'dpi';
  if (/\bspacer\b|aerochamber|espaciadora/.test(t)) return 'mdiSpacer';
  if (MDI.test(t)) return 'mdi';
  return null;
}

/** Total seconds of timers in a device's steps (for "about N minutes"). */
export const timerSeconds = (d: DeviceId) => DEVICES[d].steps.reduce((n, st) => n + (st.timer ?? 0), 0);
