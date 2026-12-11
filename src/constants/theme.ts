/**
 * Brand palette from behmn.com (the site is dark-only; this is a light adaptation).
 * Raw brand tokens are kept in `Brand`; `Colors` maps them to light/dark UI roles.
 *
 * Light theme rules:
 * - behmn "void" (#0D1117) becomes the ink colour on white.
 * - Cyan (#61D8FE) is only a fill (buttons, chips, highlights) with dark #04121B text,
 *   never text on white, because it is too light to read there.
 * - Indigo (#544AE9) carries links and accent text (about 6:1 contrast on white).
 * - "Human" pink (#FF5CAD) is the warm accent; #C0268A is used when pink must be text.
 */

import { Platform } from 'react-native';

export const Brand = {
  void: '#0D1117',
  night: '#161B22',
  night2: '#1C2330',
  plum: '#1A184C',
  plum2: '#2B2477',
  purple: '#36205C',
  lavender: '#7360A8',
  indigo: '#544AE9',
  indigo2: '#7D75F2',
  cyan: '#61D8FE',
  cyan2: '#A5E9FF',
  mint: '#A3E7E6',
  human: '#FF5CAD',
  human2: '#FF74BC',
  humanDeep: '#C0268A',
  magenta: '#E8458B',
  onCyan: '#04121B',
  onHuman: '#2A0A1C',
  text: '#E6EDF3',
  text2: '#C3CBD4',
  text3: '#9FA8B3',
} as const;

const light = {
  text: Brand.void,
  textSecondary: '#57606A',
  background: '#F6F8FA',
  surface: '#FFFFFF',
  backgroundElement: '#EEF1F5',
  backgroundSelected: '#E2E7EE',
  line: '#D8DEE4',
  primary: Brand.cyan,
  onPrimary: Brand.onCyan,
  primarySoft: '#E3F7FF',
  link: Brand.indigo,
  accent: Brand.indigo,
  accentSoft: '#ECEBFD',
  human: Brand.human,
  humanText: Brand.humanDeep,
  humanSoft: '#FFE8F3',
  hero: Brand.plum,
  heroEnd: Brand.plum2,
  onHero: '#FFFFFF',
  danger: '#B42318',
  dangerSoft: '#FDECEA',
  onDanger: '#FFFFFF',
  // Evidence ratings (kept semantic, tuned to sit beside the brand colours)
  strong: '#1A7F4B',
  strongBg: '#DDF4E7',
  good: Brand.indigo,
  goodBg: '#ECEBFD',
  modest: '#8A5A00',
  modestBg: '#FBEFD2',
  weak: '#6B5B7A',
  weakBg: '#EEE8F3',
  skip: '#B42318',
  skipBg: '#FDECEA',
};

const dark: Record<keyof typeof light, string> = {
  text: Brand.text,
  textSecondary: Brand.text3,
  background: Brand.void,
  surface: Brand.night,
  backgroundElement: Brand.night2,
  backgroundSelected: '#262F3D',
  line: '#30363D',
  primary: Brand.cyan,
  onPrimary: Brand.onCyan,
  primarySoft: '#10303D',
  link: Brand.cyan,
  accent: Brand.indigo2,
  accentSoft: '#23204F',
  human: Brand.human,
  humanText: Brand.human2,
  humanSoft: '#3A1428',
  hero: Brand.plum,
  heroEnd: Brand.plum2,
  onHero: '#FFFFFF',
  danger: '#FF7B72',
  dangerSoft: '#3D1A1A',
  onDanger: '#1A0B0A',
  strong: '#7EE2A8',
  strongBg: '#173A25',
  good: Brand.indigo2,
  goodBg: '#23204F',
  modest: '#F0CD7C',
  modestBg: '#40310C',
  weak: '#C9B8DC',
  weakBg: '#332A3F',
  skip: '#FF7B72',
  skipBg: '#47201C',
};

export const Colors = { light, dark } as const;

export type ThemeColor = keyof typeof light;

export const Fonts = Platform.select({
  ios: { sans: 'system-ui', serif: 'ui-serif', rounded: 'ui-rounded', mono: 'ui-monospace' },
  default: { sans: 'normal', serif: 'serif', rounded: 'normal', mono: 'monospace' },
  web: {
    sans: '"Mona Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
    serif: 'ui-serif, Georgia, serif',
    rounded: 'ui-rounded, system-ui, sans-serif',
    mono: 'ui-monospace, Menlo, monospace',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
