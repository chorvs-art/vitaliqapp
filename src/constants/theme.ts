/**
 * VitaliQ design tokens. Every color, font, radius and spacing value in the app
 * comes from this file. Nothing is hardcoded in components.
 *
 * Brief (anti-slop-design step 1)
 * - Product: a student's health companion. Reads a watch and explains sleep, stress and recovery.
 *   The one primary action is: understand what last night did to you today.
 * - Mood: instrument-grade, nocturnal, exact. The app reads like a readout, not a feed.
 * - Fonts: one family, Inter, after the reference screenshots. Those are an iOS app set in
 *   SF Pro, which is Apple-licensed and iOS-only; Inter was drawn as a stand-in for exactly
 *   that face, so it is what gets us the same look on both platforms. Inter Tight takes over
 *   at display sizes because SF Pro tightens its own letterforms as it grows and plain Inter
 *   does not. Every number is set with tabular figures so a column cannot dance as it updates.
 * - Palette: one flat signal, iris `#6650FF`, grown out of the old brand indigo rather than
 *   replacing it. Mint marks "inside your baseline", amber marks a caveat, red marks an error.
 *   No gradients on UI surfaces, no glow, no glass. Each measurement family also has an identity
 *   hue (`hue*`), used only to fill its icon badge and mini-chart, never for text or status.
 * - Shape: cards 16, sheets 28, chips and buttons pill, chart bars 2, avatars circle.
 * - Depth: a hairline edge, never a shadow. The two are never combined.
 * - Dark is the primary scheme: it is what the companion watch shows, so the phone and the
 *   wrist are the same instrument. Light is a cool graphite inverse, never cream.
 */

const light = {
  // surfaces
  paper: '#F7F7FA',
  /** A card or row sitting on `paper`. One step up, defined by its hairline, not a shadow. */
  elevated: '#FFFFFF',
  nav: '#FFFFFF',
  track: '#E7E7EE',
  bar: '#C6C5D4',
  chipFill: '#EDEDF3',
  hairline: '#E4E4EC',
  outline: '#D5D4E0',
  /** Instrument rules behind charts and metric grids. Sits below `hairline` in weight. */
  gridline: '#ECECF3',
  /** A tile or card. Light keeps a hairline on it; dark separates by fill alone. */
  card: '#FFFFFF',

  // brand
  /** The deep panel surface. Named `indigo` since the first build; it is the iris at full depth. */
  indigo: '#141225',
  indigoSoft: '#3B3270',
  lilac: '#CFC7FF',
  lilacMuted: '#8E88A8',
  /** The signal. Flat fill only - this color is never a gradient. */
  accent: '#5A43F5',
  /** The signal as text on `paper`. Darker than `accent` so body-size type clears 4.5:1. */
  accentText: '#4B35D6',
  /** A 7% wash of the signal, for a selected chip or an active row. */
  accentSoft: '#E8E5FD',
  accentOnIndigo: '#A99BFF',

  // text
  ink: '#0D0D14',
  muted: '#5E5E6C',
  onIndigo: '#FFFFFF',
  onIndigoMuted: '#B9B2E0',
  /** Tappable text on the page (`paper`). `indigo` is a surface colour, never text on paper. */
  link: '#4B35D6',
  /** The white pill button that sits on an indigo card, in either theme. */
  buttonOnIndigo: '#FFFFFF',
  buttonOnIndigoText: '#141225',
  /** Keyboard / accessibility focus ring. */
  focus: '#5A43F5',

  // status
  good: '#0E7A57',
  goodBright: '#14B37D',
  score: '#4B35D6',
  switchOff: '#C9C8D4',
  /** Caveats: a reading that is measured roughly, or a source not connected yet. */
  warn: '#8A5A08',
  /** Something failed or is about to be destroyed. Never the signal colour. */
  danger: '#BE2C1E',

  // measurement identity: icon badge and mini-chart fills only. Each clears 3:1 against `card`
  // and against `onHue`. Heart is magenta-leaning so it never reads as `danger`.
  hueSleep: '#6A55F0',
  hueHeart: '#C2387F',
  hueBreath: '#0E7F91',
  hueTemp: '#C2580A',
  hueSteps: '#2F64E0',
  /** The glyph drawn on a `hue*` badge. */
  onHue: '#FFFFFF',

  // baseline band on metric charts: where this person's readings normally sit
  band: '#EFEEF7',
  bandLine: '#CFCDE0',
  /** Dimmed page behind a sheet. Brand ink, not neutral black. */
  scrim: 'rgba(13, 13, 20, 0.5)',

  // watch faces - identical in both schemes, and identical to xiaomi-watch-app/src/common/theme.js
  watchScreen: '#000000',
  watchBezel: '#141418',
  watchTrack: '#2B2B36',
  watchBar: '#6A6A7C',
  watchBarLight: '#D8D6E6',
  watchText: '#FFFFFF',
  watchMuted: '#9A9AAA',
  watchAccent: '#7A6BFF',
} as const;

export type Palette = { -readonly [K in keyof typeof light]: string };

/**
 * Dark is not an inversion, and it is the scheme the product was drawn for. The page is a
 * near-black with an iris bias so it reads as the same material as the watch's OLED, the
 * signal lifts until it clears 4.5:1 on that page, and the panel surface lifts just enough
 * to separate without becoming a second background. The watch tokens do not change: a watch
 * face is OLED black in either theme.
 */
const dark: Palette = {
  paper: '#0A0A0F',
  elevated: '#121219',
  nav: '#0E0E15',
  track: '#1C1C26',
  bar: '#3A3A4C',
  chipFill: '#16161F',
  hairline: '#1E1E28',
  outline: '#2B2B38',
  gridline: '#191921',
  card: '#17171F',

  indigo: '#1A1733',
  indigoSoft: '#4D3F8C',
  lilac: '#B5ABFF',
  lilacMuted: '#8A83A0',
  accent: '#6650FF',
  // #6650FF on #0A0A0F is only about 3.2:1, so text-weight signal lifts to this.
  accentText: '#A79BFF',
  accentSoft: '#1B1836',
  accentOnIndigo: '#A99BFF',

  ink: '#F2F2F7',
  muted: '#9A9AAA',
  onIndigo: '#FFFFFF',
  onIndigoMuted: '#B9B2E0',
  link: '#A79BFF',
  buttonOnIndigo: '#FFFFFF',
  buttonOnIndigoText: '#141225',
  focus: '#A79BFF',

  good: '#3FE0A8',
  goodBright: '#3FE0A8',
  score: '#A79BFF',
  switchOff: '#343444',
  warn: '#E8B13C',
  danger: '#FF7A6B',

  hueSleep: '#9686FF',
  hueHeart: '#F0679E',
  hueBreath: '#2CC8D8',
  hueTemp: '#F59342',
  hueSteps: '#6A97FF',
  onHue: '#0D0D14',

  band: '#15151F',
  bandLine: '#2E2E3E',
  scrim: 'rgba(0, 0, 0, 0.66)',

  watchScreen: '#000000',
  watchBezel: '#141418',
  watchTrack: '#2B2B36',
  watchBar: '#6A6A7C',
  watchBarLight: '#D8D6E6',
  watchText: '#FFFFFF',
  watchMuted: '#9A9AAA',
  watchAccent: '#7A6BFF',
};

export const palettes = { light, dark };

/**
 * The light palette, for module scope and for surfaces that are the same in either theme
 * (watch faces, the splash). Inside a component, prefer `useColors()` so the screen
 * follows the appearance setting.
 */
export const colors: Palette = light;

/**
 * Brand mark ramp, left to right. Used only by the VQ logo, which is a mark and not UI
 * chrome - no heading, button or surface in the app is ever a gradient.
 */
export const logoGradient = ['#C3BBFF', '#8E7BFF', '#6650FF', '#3A23C9'] as const;

/**
 * The VITALIQ mascot: an original purple dinosaur. Identical in both schemes, like the watch
 * tokens, because a character does not change colour with the theme. The green is a leaf green,
 * deliberately apart from the `good` status mint, so the mascot never reads as a status.
 */
export const mascotPalette = {
  body: '#6E5BFF',
  shade: '#5141D6',
  belly: '#BDB2FF',
  muzzle: '#CFC7FF',
  plate: '#8FD14F',
  eye: '#FFFFFF',
  pupil: '#1B1838',
  mouth: '#2A1F66',
  watchFace: '#A99BFF',
} as const;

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

/**
 * One family. `display*` is Inter Tight, which is the same design drawn narrower and is used
 * only where type is large enough that plain Inter would read loose; everything at reading
 * size and below is Inter. Numbers are set tabular at the variant level, not here.
 */
export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  displaySemibold: 'InterTight_600SemiBold',
  displayBold: 'InterTight_700Bold',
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
  /** Chart bars and the baseline band. Near-square, so a bar reads as a measurement. */
  bar: 2,
  tag: 8,
  card: 16,
  /** Tiles and top-level cards in the redesigned screens. `card` stays for inner blocks. */
  tile: 24,
  /** Bottom sheets and the splash panel, where the corner is the whole silhouette. */
  sheet: 28,
  pill: 999,
} as const;

/** Hairline weight. One edge defines a surface; there are no shadows in this system. */
export const HAIRLINE = 1;
/** Horizontal page margin used by every screen. */
export const PAGE_X = 24;
/** Page margin on screens with a two-column tile grid: 24 leaves tiles too narrow on a 360dp phone. */
export const PAGE_X_GRID = 16;
/** Gap between tiles in a grid, both directions. */
export const GRID_GAP = 12;

/** Icon sizes. `badge` is the diameter of the filled circle behind a metric glyph. */
export const icon = {
  sm: 16,
  md: 20,
  lg: 24,
  badge: 38,
} as const;
/** Minimum touch target, in points. */
export const TOUCH = 44;
/** State-change duration, in ms. Short and ease-out; nothing in the app bounces. */
export const MOTION = 180;
