import { Text, type TextProps, type TextStyle } from 'react-native';

import { fonts } from '@/constants/theme';
import { useColors } from '@/state/theme';

/**
 * Four sizes plus a display size. Hierarchy comes from size and weight, not color.
 * Sizes follow the mockups, floored at 12 for small print and 15 for body copy.
 */
const variants = {
  display: {
    fontFamily: fonts.medium,
    fontSize: 88,
    lineHeight: 92,
    letterSpacing: -3,
  },
  hero: {
    fontFamily: fonts.regular,
    fontSize: 48,
    lineHeight: 54,
    letterSpacing: -1.5,
  },
  title: {
    fontFamily: fonts.medium,
    fontSize: 26,
    lineHeight: 32,
    letterSpacing: -0.4,
  },
  heading: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 23 },
  value: {
    fontFamily: fonts.medium,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.3,
  },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 22 },
  caption: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  captionStrong: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18 },
  label: {
    fontFamily: fonts.medium,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.9,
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
