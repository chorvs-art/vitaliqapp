import { Text, type TextProps, type TextStyle } from 'react-native';

import { fonts } from '@/constants/theme';
import { useColors } from '@/state/theme';

/**
 * The type scale. Hierarchy comes from size and weight, never from colour.
 *
 * One family, Inter, with Inter Tight taking over at display sizes - the reference
 * screenshots are an iOS app set in SF Pro, which tightens its own letterforms as it grows,
 * and Inter Tight is how that is reproduced off Apple's platform. Tracking goes negative as
 * size goes up for the same reason, and stays at zero at reading size.
 *
 * Anything numeric is set with tabular figures so a readout cannot shift sideways as its
 * value changes. That is why `display`, `metric`, `value`, `unit` and `stamp` carry
 * `fontVariant` and the prose variants do not.
 *
 * Sizes are floored at 12 for small print and 15 for body copy, and every variant caps
 * Dynamic Type at 1.3x so a metric row cannot collapse.
 */
const variants = {
  /** The one number a screen is about: a readiness score, a night's total. One per screen. */
  display: {
    fontFamily: fonts.displayBold,
    fontSize: 76,
    lineHeight: 80,
    letterSpacing: -3,
    fontVariant: ['tabular-nums'],
  },
  hero: {
    fontFamily: fonts.displayBold,
    fontSize: 42,
    lineHeight: 46,
    letterSpacing: -1.4,
  },
  /** The title of a tab's root screen ("Health", "Metrics"). Pushed screens keep `title`. */
  screenTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.9,
  },
  title: {
    fontFamily: fonts.displaySemibold,
    fontSize: 26,
    lineHeight: 31,
    letterSpacing: -0.7,
  },
  heading: {
    fontFamily: fonts.semibold,
    fontSize: 17,
    lineHeight: 23,
    letterSpacing: -0.3,
  },
  /** A secondary readout: the number in a metric row or a stat pair. */
  value: {
    fontFamily: fonts.semibold,
    fontSize: 22,
    lineHeight: 27,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  /** A measured number large enough to lead a card. */
  metric: {
    fontFamily: fonts.displayBold,
    fontSize: 34,
    lineHeight: 38,
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 22 },
  caption: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
  captionStrong: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 19 },
  /** Section and category labels. Tracked out and small; pair with `caps`. */
  label: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.8,
  },
  /** A raw value quoted inside a sentence: a stream id, a code, a reading as written. */
  mono: {
    fontFamily: fonts.medium,
    fontSize: 13,
    lineHeight: 19,
    fontVariant: ['tabular-nums'],
  },
  /** The unit or qualifier that trails a number ("bpm", "of 100", "ms"). */
  unit: {
    fontFamily: fonts.medium,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.1,
    fontVariant: ['tabular-nums'],
  },
  /** A timestamp or freshness line. Same figures as the values it dates. */
  stamp: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 17,
    fontVariant: ['tabular-nums'],
  },
} satisfies Record<string, TextStyle>;

export type TextVariant = keyof typeof variants;

type Props = TextProps & {
  variant?: TextVariant;
  color?: string;
  /** Uppercases the text (section labels, category tags). */
  caps?: boolean;
};

export function AppText({ variant = 'body', color, caps, style, children, ...rest }: Props) {
  const colors = useColors();
  return (
    <Text
      maxFontSizeMultiplier={1.3}
      {...rest}
      style={[variants[variant], { color: color ?? colors.ink }, caps && { textTransform: 'uppercase' }, style]}>
      {children}
    </Text>
  );
}
