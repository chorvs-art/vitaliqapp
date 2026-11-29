/**
 * The app's only button component.
 *
 * It exists because sign-in, account actions and the invite flow all needed one
 * and were about to grow three different inline Pressables. Every value comes
 * from constants/theme.ts - no colour or radius is written here.
 *
 * Labels are verb + value ("Email me a code", not "Continue" or "Submit →").
 * There are no icons and no arrows: the action is the text.
 */
import { ActivityIndicator, Pressable, View, type ViewStyle } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { radius, space, TOUCH } from '@/constants/theme';
import { useColors } from '@/state/theme';

type Tone = 'primary' | 'quiet' | 'danger';

type Props = {
  label: string;
  onPress: () => void;
  tone?: Tone;
  /** Shows a spinner and blocks presses. The label stays, so the button does not resize. */
  busy?: boolean;
  disabled?: boolean;
  /** Accessible name when the label alone is not specific enough. */
  accessibilityLabel?: string;
  style?: ViewStyle;
};

export function Button({
  label,
  onPress,
  tone = 'primary',
  busy = false,
  disabled = false,
  accessibilityLabel,
  style,
}: Props) {
  const colors = useColors();
  const blocked = busy || disabled;

  // Flat fills only. The brand indigo is taken from the splash screen and is
  // deliberately not a gradient.
  const fill =
    tone === 'primary' ? colors.indigo : tone === 'danger' ? 'transparent' : 'transparent';
  const text =
    tone === 'primary' ? colors.onIndigo : tone === 'danger' ? colors.accentText : colors.indigo;
  const border = tone === 'quiet' ? colors.hairline : 'transparent';

  return (
    <Pressable
      role="button"
      aria-label={accessibilityLabel ?? label}
      aria-disabled={blocked}
      disabled={blocked}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: TOUCH + 6,
          borderRadius: radius.pill,
          backgroundColor: fill,
          borderWidth: tone === 'quiet' ? 1 : 0,
          borderColor: border,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: space.xl,
          flexDirection: 'row',
          gap: space.sm,
          // Disabled reads as lower contrast, not as a different colour, so the
          // button never looks like a second variant.
          opacity: blocked ? 0.45 : pressed ? 0.85 : 1,
        },
        style,
      ]}>
      {busy ? <ActivityIndicator size="small" color={text} /> : null}
      <AppText variant="bodyStrong" color={text}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** Groups buttons with the spacing the rest of the app uses between controls. */
export function ButtonRow({ children }: { children: React.ReactNode }) {
  return <View style={{ gap: space.md }}>{children}</View>;
}
