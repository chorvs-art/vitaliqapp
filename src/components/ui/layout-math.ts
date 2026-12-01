/**
 * Pure layout maths for the tile grid and the baseline gauge. No React, no React Native, so the
 * self-test below runs in Node as well as on the dev screen.
 */
import type { SelfTestResult } from '@/health/intelligence/self-test';

/** Where `value` falls between `min` and `max`, as 0..1, clamped so a marker never leaves its track. */
export function gaugeFraction(value: number, min: number, max: number): number {
  if (!(max > min) || !Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/**
 * Tile columns for a window. One column on narrow phones or with large text, where a two-up tile
 * would truncate its value; three on tablets and landscape.
 */
export function gridColumns(width: number, fontScale: number): 1 | 2 | 3 {
  if (width >= 700) return 3;
  if (width < 340 || fontScale > 1.15) return 1;
  return 2;
}

/** Width of one tile for a full-width grid with the given page margin and gap. */
export function tileWidth(width: number, columns: number, margin: number, gap: number): number {
  return Math.floor((width - margin * 2 - gap * (columns - 1)) / columns);
}

export function runUiSelfTests(): SelfTestResult[] {
  const cases: [string, () => boolean][] = [
    ['gauge: centre of a symmetric range', () => gaugeFraction(0, -5, 5) === 0.5],
    ['gauge: clamps below and above', () => gaugeFraction(-9, -5, 5) === 0 && gaugeFraction(12, -5, 5) === 1],
    ['gauge: degenerate range and NaN stay centred', () => gaugeFraction(3, 2, 2) === 0.5 && gaugeFraction(NaN, 0, 1) === 0.5],
    ['grid: 360dp phone is two columns', () => gridColumns(360, 1) === 2],
    ['grid: large text or narrow phone is one column', () => gridColumns(390, 1.3) === 1 && gridColumns(320, 1) === 1],
    ['grid: tablet is three columns', () => gridColumns(800, 1.3) === 3],
    ['grid: 360dp tiles are 158pt with 16 margins and 12 gap', () => tileWidth(360, 2, 16, 12) === 158],
  ];
  return cases.map(([name, run]) => {
    let passed = false;
    try {
      passed = run();
    } catch {
      passed = false;
    }
    return { name: `ui · ${name}`, passed, detail: passed ? 'ok' : 'unexpected result' };
  });
}
