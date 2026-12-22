/**
 * Padayon design tokens, lifted from Padayon.dc.html.
 *
 * Both palettes are load-bearing: app.json sets `userInterfaceStyle: "automatic"`.
 * `flare` is reserved for deadline, missed and failure. Never decoration.
 */

import '@/global.css';

import { Platform } from 'react-native';

export const Colors = {
  light: {
    paper: '#F4F1EA',
    card: '#FFFDF9',
    text: '#1A1E1C',
    dim: '#6B7370',
    line: 'rgba(26, 30, 28, 0.10)',
    ink: '#0E7C6B',
    fold: '#0A5648',
    flare: '#D9634A',
    soft: 'rgba(14, 124, 107, 0.10)',
    flareSoft: 'rgba(217, 99, 74, 0.12)',
    onInk: '#FFFFFF',

    // Template aliases, still referenced by the Expo scaffolding.
    background: '#F4F1EA',
    backgroundElement: '#FFFDF9',
    backgroundSelected: '#0E7C6B',
    textSecondary: '#6B7370',
  },
  dark: {
    paper: '#0C1211',
    card: '#17201E',
    text: '#EAF1EE',
    dim: '#7E8C87',
    line: 'rgba(234, 241, 238, 0.12)',
    ink: '#35B79F',
    fold: '#12866A',
    flare: '#D9634A',
    soft: 'rgba(53, 183, 159, 0.14)',
    flareSoft: 'rgba(217, 99, 74, 0.16)',
    onInk: '#0C1211',

    background: '#0C1211',
    backgroundElement: '#17201E',
    backgroundSelected: '#35B79F',
    textSecondary: '#7E8C87',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

/**
 * The ink gradient, as stops for expo-linear-gradient. The design uses a CSS
 * `linear-gradient(150deg, ...)`, which is roughly top-left to bottom-right.
 */
export const InkGradient = {
  light: ['#12907C', '#0E7C6B', '#0A6154'] as const,
  dark: ['#1AA98F', '#12907C', '#0B6B5C'] as const,
  locations: [0, 0.45, 1] as const,
  start: { x: 0, y: 0 },
  end: { x: 0.55, y: 1 },
};

/** Session type colours are fixed by the design, not by theme role. */
export const SessionTypeColor = {
  Learn: 'ink',
  Practice: 'text',
  Review: 'dim',
} as const satisfies Record<string, ThemeColor>;

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

/**
 * Family names as exported by the @expo-google-fonts packages, so these strings
 * match whatever `useFonts` was given in the root layout.
 */
export const Type = {
  display: 'Sora_600SemiBold',
  displayBold: 'Sora_700Bold',
  body: 'Figtree_400Regular',
  bodyMedium: 'Figtree_500Medium',
  bodySemi: 'Figtree_600SemiBold',
  mono: 'DMMono_400Regular',
  monoMedium: 'DMMono_500Medium',
} as const;

/** Kept for the Expo scaffolding that still imports it; prefer `Type` above. */
export const Fonts = {
  sans: Type.body,
  serif: Type.display,
  rounded: Type.display,
  mono: Type.mono,
} as const;

export const Radius = {
  sm: 22,
  md: 24,
  lg: 26,
  xl: 28,
  xxl: 34,
  pill: 999,
} as const;

/** One soft shadow per level; `primary` is the jade-tinted button shadow. */
export const Elevation = {
  low: {
    shadowColor: '#1A1E1C',
    shadowOpacity: 0.05,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 7 },
    elevation: 2,
  },
  primary: {
    shadowColor: '#0E7C6B',
    shadowOpacity: 0.4,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 9 },
    elevation: 8,
  },
} as const;

/** The entire motion system: a single 10px rise on entry. Nothing else. */
export const Motion = { rise: 10, duration: 400 } as const;

export const MinutesPerNight = { min: 10, max: 120, step: 5 } as const;
export const ReviewMultiplier = 1.25;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
