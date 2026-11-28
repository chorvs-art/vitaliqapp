import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { palettes, type Palette } from '@/constants/theme';

/** What the student picked, which is not the same as what is on screen. */
export type Appearance = 'light' | 'dark' | 'system';

export const APPEARANCE_OPTIONS: readonly { value: Appearance; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

type ThemeState = {
  appearance: Appearance;
  setAppearance: (next: Appearance) => void;
  /** The theme actually in use once 'system' is resolved. */
  scheme: 'light' | 'dark';
  colors: Palette;
};

const Ctx = createContext<ThemeState | null>(null);

/**
 * Resolves the appearance setting against the phone's own scheme and hands every
 * screen its palette. In memory for now; persist with the other preferences once
 * accounts exist.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [appearance, setAppearance] = useState<Appearance>('system');
  const scheme: 'light' | 'dark' = appearance === 'system' ? (system ?? 'light') : appearance;

  const value = useMemo<ThemeState>(
    () => ({ appearance, setAppearance, scheme, colors: palettes[scheme] }),
    [appearance, scheme],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTheme must be used inside ThemeProvider');
  return v;
}

/** The palette for the current appearance. Shadows the static `colors` import by design. */
export function useColors(): Palette {
  return useTheme().colors;
}
