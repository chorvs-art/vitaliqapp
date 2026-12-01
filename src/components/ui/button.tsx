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
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { AppText } from '@/components/ui/app-text';
import { duration } from '@/constants/motion';
import { HAIRLINE, radius, space, TOUCH } from '@/constants/theme';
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

  // The button sinks under the finger instead of only dimming. Reanimated 4 defaults every
  // animation to ReduceMotion.System, so with the OS setting on this jumps to its end value
  // rather than easing - the feedback survives, the movement does not.
  const press = useSharedValue(0);
  const sink = useAnimatedStyle(() => ({ transform: [{ scale: 1 - press.value * 0.03 }] }));

  // Flat fills only, and one edge rather than a shadow. The signal is the single
  // filled button on a screen; everything else is an outline so the hierarchy is
  // readable without reading the labels.
  const fill = tone === 'primary' ? colors.accent : 'transparent';
  const text =
    tone === 'primary' ? colors.onIndigo : tone === 'danger' ? colors.danger : colors.ink;
  const border =
    tone === 'primary' ? 'transparent' : tone === 'danger' ? colors.danger : colors.outline;

  return (
    <Animated.View style={[sink, style]}>
      <Pressable
        role="button"
        aria-label={accessibilityLabel ?? label}
        aria-disabled={blocked}
        disabled={blocked}
        onPress={onPress}
        onPressIn={() => {
          press.value = withTiming(1, { duration: duration.fast });
        }}
        onPressOut={() => {
          press.value = withTiming(0, { duration: duration.fast });
        }}
        style={({ pressed }) => [
          {
            minHeight: TOUCH + 6,
            borderRadius: radius.pill,
            backgroundColor: fill,
            borderWidth: tone === 'primary' ? 0 : HAIRLINE,
            borderColor: border,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: space.xl,
            flexDirection: 'row',
            gap: space.sm,
            // Disabled reads as lower contrast, not as a different colour, so the
            // button never looks like a second variant. The sink carries the press, so
            // the pressed opacity is lighter than it was.
            opacity: blocked ? 0.45 : pressed ? 0.9 : 1,
          },
        ]}>
        {busy ? <ActivityIndicator size="small" color={text} /> : null}
        <AppText variant="bodyStrong" color={text}>
          {label}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

/** Groups buttons with the spacing the rest of the app uses between controls. */
export function ButtonRow({ children }: { children: React.ReactNode }) {
  return <View style={{ gap: space.md }}>{children}</View>;
}
