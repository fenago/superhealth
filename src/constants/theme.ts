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

/**
 * Calm light: soft paper tones, solid surfaces, no video. Every text token is 4.5:1+ on the paper
 * (#F5F2EC), on white cards and on the pale time-of-day washes in scene.tsx.
 */
const light = {
  text: Brand.void,
  textSecondary: '#4A525C', // 7.1:1 on paper
  background: '#F5F2EC',
  surface: '#FFFFFF',
  backgroundElement: '#EDE9E1',
  backgroundSelected: '#E2DDD3',
  line: '#D9D3C7',
  primary: Brand.cyan,
  onPrimary: Brand.onCyan,
  primarySoft: '#E3F7FF',
  link: Brand.indigo,
  accent: Brand.indigo,
  accentSoft: '#ECEBFD',
  human: Brand.human,
  humanText: '#A81F78', // 6.0:1 on paper
  humanSoft: '#FFE8F3',
  hero: Brand.plum,
  heroEnd: Brand.plum2,
  onHero: '#FFFFFF',
  danger: '#B42318',
  dangerSoft: '#FDECEA',
  onDanger: '#FFFFFF',
  // Evidence ratings (kept semantic, tuned to sit beside the brand colours)
  strong: '#17683F',
  strongBg: '#DDF4E7',
  good: Brand.indigo,
  goodBg: '#ECEBFD',
  modest: '#8A5A00',
  modestBg: '#FBEFD2',
  weak: '#6B5B7A',
  weakBg: '#EEE8F3',
  skip: '#B42318',
  skipBg: '#FDECEA',
  // The three promises (see src/lib/promises.ts). Text-safe: each is 5:1+ on white, on the paper,
  // on every scene wash and on any of the three soft fills.
  doctor: '#0E6B64', // teal, 5.7:1 on paper
  doctorSoft: '#DDF3F0',
  medicine: '#166534', // green, 6.4:1 on paper
  medicineSoft: '#DCF5E3',
  labs: '#6D28D9', // violet, 6.4:1 on paper
  labsSoft: '#EEE7FD',
  // Glass (fallback surfaces and tints; native Liquid Glass draws its own material)
  glassFill: 'rgba(255,255,255,0.88)',
  glassFillOpaque: '#FFFFFF',
  glassStroke: 'rgba(27,32,51,0.12)',
  glassHighlight: 'rgba(255,255,255,0.95)',
  glassTintPrimary: 'rgba(97,216,254,0.22)',
  glassTintAccent: 'rgba(84,74,233,0.14)',
  glassTintHuman: 'rgba(255,92,173,0.14)',
  glassTintDanger: 'rgba(180,35,24,0.12)',
  textOnGlass: Brand.void,
  textOnGlassSecondary: '#4A525C',
  // Background (paper, kept pale so text on clear glass stays above 4.5:1)
  meshBase: '#F5F2EC',
  meshA: '#BFEFFF',
  meshB: '#E4E0FF',
  meshC: '#FFD3EA',
  shadow: 'rgba(60,48,30,0.08)',
  skeleton: '#E8E3DA',
  skeletonHi: '#F2EEE7',
};

/**
 * Scene palette: white text and frosted glass on the calm scenery. The scene adds a scrim so white
 * text stays 4.5:1+ even when the sun is behind it (see scene.tsx).
 */
const dark: Record<keyof typeof light, string> = {
  text: '#FFFFFF',
  textSecondary: 'rgba(255,255,255,0.88)',
  background: '#2A2229',
  surface: 'rgba(14,16,26,0.5)',
  backgroundElement: 'rgba(255,255,255,0.14)',
  backgroundSelected: 'rgba(255,255,255,0.22)',
  line: 'rgba(255,255,255,0.20)',
  primary: Brand.cyan,
  onPrimary: Brand.onCyan,
  primarySoft: 'rgba(97,216,254,0.20)',
  link: Brand.cyan2,
  accent: Brand.cyan2,
  accentSoft: 'rgba(125,117,242,0.25)',
  human: Brand.human,
  humanText: '#FFB3D9',
  humanSoft: 'rgba(255,92,173,0.22)',
  hero: Brand.plum,
  heroEnd: Brand.plum2,
  onHero: '#FFFFFF',
  danger: '#FFB4AE',
  dangerSoft: 'rgba(255,123,114,0.22)',
  onDanger: '#3A0B08',
  strong: '#9DF0BE',
  strongBg: 'rgba(126,226,168,0.20)',
  good: '#C9C5FF',
  goodBg: 'rgba(125,117,242,0.26)',
  modest: '#F7D98E',
  modestBg: 'rgba(240,205,124,0.20)',
  weak: '#E2D6EE',
  weakBg: 'rgba(201,184,220,0.20)',
  skip: '#FFB4AE',
  skipBg: 'rgba(255,123,114,0.22)',
  // Promise accents on the dark scene: light tints so text and icons stay above 4.5:1 on dark glass.
  doctor: '#5EEAD4',
  doctorSoft: 'rgba(94,234,212,0.20)',
  medicine: '#86EFAC',
  medicineSoft: 'rgba(134,239,172,0.20)',
  labs: '#C4B5FD',
  labsSoft: 'rgba(196,181,253,0.22)',
  glassFill: 'rgba(14,16,26,0.48)',
  glassFillOpaque: '#2B2733',
  glassStroke: 'rgba(255,255,255,0.16)',
  glassHighlight: 'rgba(255,255,255,0.22)',
  glassTintPrimary: 'rgba(97,216,254,0.18)',
  glassTintAccent: 'rgba(125,117,242,0.22)',
  glassTintHuman: 'rgba(255,92,173,0.18)',
  glassTintDanger: 'rgba(255,123,114,0.22)',
  textOnGlass: '#FFFFFF',
  textOnGlassSecondary: 'rgba(255,255,255,0.88)',
  meshBase: '#2A2229',
  meshA: Brand.indigo,
  meshB: Brand.plum,
  meshC: Brand.lavender,
  shadow: 'rgba(0,0,0,0.18)',
  skeleton: 'rgba(255,255,255,0.10)',
  skeletonHi: 'rgba(255,255,255,0.18)',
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

export const Radius = { sm: 10, md: 14, lg: 18, control: 16, tile: 24, card: 28, sheet: 32, pill: 999 } as const;

/** Typography mapped to iOS text styles (Large size). Pair with <Text dynamicTypeRamp="..."> so Dynamic Type scales each on Apple's curve. */
export const Type = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700' },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: '600' },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400' },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: '400' },
  subheadline: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  caption1: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  caption2: { fontSize: 11, lineHeight: 13, fontWeight: '600' },
} as const satisfies Record<string, { fontSize: number; lineHeight: number; fontWeight: '400' | '500' | '600' | '700' }>;
export type TypeRamp = keyof typeof Type;

/** Motion: one press spring, one settle spring, one entrance. Everything else derives from these. */
export const Motion = {
  pressScale: 0.97,
  pressSpring: { damping: 18, stiffness: 420, mass: 0.6 },
  settleSpring: { damping: 20, stiffness: 220, mass: 1 },
  enter: { duration: 320, stagger: 40, maxItems: 6, offsetY: 12 },
  fast: 160,
  base: 240,
  slow: 420,
} as const;

/** Fallback card elevation; native Liquid Glass draws its own depth, so this is only used off-glass. */
export const Elevation = {
  card: (shadow: string) => `0px 8px 24px ${shadow}`,
  raised: (shadow: string) => `0px 14px 36px ${shadow}`,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
