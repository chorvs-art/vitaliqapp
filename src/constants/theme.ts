/**
 * Vitaliq design tokens. Every color, font, radius and spacing value in the app
 * comes from this file. Nothing is hardcoded in components.
 *
 * Brief (anti-slop-design step 1)
 * - Product: a student's health companion. Reads a watch and explains sleep, stress and recovery.
 * - Mood: calm, clinical-warm, precise.
 * - Fonts: Montserrat throughout (the supplied mockups use it). Weight and size carry hierarchy.
 * - Palette: one accent (signal orange) on deep brand indigo and warm paper neutrals.
 *   The indigo is flat, taken from the supplied splash screen; no gradients on UI.
 * - Shape: cards 24, chips and buttons pill, chart bars 4, avatars circle.
 */

const light = {
  // surfaces
  paper: '#FFFFFF',
  nav: '#EDE9E6',
  track: '#E8E7E0',
  bar: '#D0CDC3',
  chipFill: '#E4E5DE',
  hairline: '#E9E7E3',
  outline: '#D9D6D0',

  // brand
  indigo: '#221343',
  indigoSoft: '#4D3871',
  lilac: '#D9C9F5',
  lilacMuted: '#9A8EAB',
  accent: '#ED370E',
  accentText: '#CC2C06',
  accentOnIndigo: '#F68B6C',

  // text
  ink: '#17131F',
  muted: '#6B6772',
  onIndigo: '#FFFFFF',
  onIndigoMuted: '#C2B9DA',
  /** Tappable text on the page (`paper`). `indigo` is a surface colour, never text on paper. */
  link: '#221343',
  /** The white pill button that sits on an indigo card, in either theme. */
  buttonOnIndigo: '#FFFFFF',
  buttonOnIndigoText: '#221343',

  // status
  good: '#2A7D5B',
  goodBright: '#28DB73',
  score: '#86C61F',
  switchOff: '#D0CEC8',
  /** Caveats: a reading that is measured roughly, or a source not connected yet. */
  warn: '#8A5A08',

  // baseline band on metric charts: where this person's readings normally sit
  band: '#F0EEE7',
  bandLine: '#C9C5B8',
  /** Dimmed page behind a sheet. Brand ink, not neutral black. */
  scrim: 'rgba(23, 19, 31, 0.45)',

  // watch faces (OLED: true black, one warm accent)
  watchScreen: '#000000',
  watchBezel: '#1F1F1F',
  watchTrack: '#3A3A3A',
  watchBar: '#6E6E6E',
  watchBarLight: '#D9D6CF',
  watchText: '#FFFFFF',
  watchMuted: '#A3A3A3',
  watchAccent: '#E2582C',
} as const;

export type Palette = { -readonly [K in keyof typeof light]: string };

/**
 * Dark is not an inversion. The page goes to a near-black with the brand's violet bias,
 * the accent lifts so it still reads on it, and the indigo cards lift just enough to
 * separate from the page while staying recognisably the same surface. The watch tokens
 * do not change: a watch face is OLED black in either theme.
 */
const dark: Palette = {
  paper: '#15121C',
  nav: '#1E1A28',
  track: '#2A2535',
  bar: '#3A3346',
  chipFill: '#241F30',
  hairline: '#262131',
  outline: '#393348',

  indigo: '#2A1B4D',
  indigoSoft: '#5B4486',
  lilac: '#BFA8EC',
  lilacMuted: '#8F86A0',
  accent: '#FF6B3D',
  accentText: '#FF8560',
  accentOnIndigo: '#F8A98E',

  ink: '#F2EFF7',
  muted: '#A39DB0',
  onIndigo: '#FFFFFF',
  onIndigoMuted: '#C2B9DA',
  // Dark `indigo` (#2A1B4D) on dark `paper` is about 1.3:1, so links lift to lilac (about 9:1).
  link: '#C9B5F2',
  buttonOnIndigo: '#FFFFFF',
  buttonOnIndigoText: '#221343',

  good: '#4FB98A',
  goodBright: '#28DB73',
  score: '#A3DE3E',
  switchOff: '#433B52',
  warn: '#D9A441',

  band: '#221D2E',
  bandLine: '#3D3650',
  scrim: 'rgba(0, 0, 0, 0.6)',

  watchScreen: '#000000',
  watchBezel: '#1F1F1F',
  watchTrack: '#3A3A3A',
  watchBar: '#6E6E6E',
  watchBarLight: '#D9D6CF',
  watchText: '#FFFFFF',
  watchMuted: '#A3A3A3',
  watchAccent: '#E2582C',
};

export const palettes = { light, dark };

/**
 * The light palette, for module scope and for surfaces that are the same in either theme
 * (watch faces, the splash). Inside a component, prefer `useColors()` so the screen
 * follows the appearance setting.
 */
export const colors: Palette = light;

/** Brand mark gradient, left to right. Used only by the VQ logo. */
export const logoGradient = ['#F2152B', '#E3154B', '#B0177F', '#5A20A2'] as const;

/** Pixel-art student palette (Today screen illustration). */
export const pixelPalette = {
  k: '#2B2B33', // hair, shoes
  s: '#F4D3B8', // skin
  w: '#FFFFFF', // blouse
  r: '#D62F2F', // neckerchief, hair tie
  b: '#2E4A9A', // skirt
  e: '#1B1B1B', // eyes
  p: '#F0A0A0', // cheeks
  m: '#B07A92', // backpack
} as const;

export const fonts = {
  regular: 'Montserrat_400Regular',
  medium: 'Montserrat_500Medium',
  semibold: 'Montserrat_600SemiBold',
  bold: 'Montserrat_700Bold',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  huge: 48,
  /** Gap between unrelated blocks on a screen. Keeps dense data from crowding. */
  section: 40,
} as const;

export const radius = {
  bar: 4,
  tag: 12,
  card: 24,
  pill: 999,
} as const;

/** Horizontal page margin used by every screen. */
export const PAGE_X = 24;
/** Minimum touch target, in points. */
export const TOUCH = 44;
