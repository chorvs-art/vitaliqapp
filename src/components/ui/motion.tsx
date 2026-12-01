import { useMemo, type ReactNode } from 'react';
import { Pressable, type PressableProps, type ViewStyle } from 'react-native';
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { duration, staggerDelay, travel } from '@/constants/motion';

/**
 * The app's motion primitives. Two of them, because the app only does two things with
 * movement: it shows a block arriving, and it answers a touch.
 *
 * Reduced motion is handled for us. Reanimated 4 configures every animation with
 * `ReduceMotion.System` by default, so when the OS setting is on, entering animations jump
 * straight to their end state and `withTiming` returns its target immediately. That is why
 * nothing here calls `.reduceMotion(...)` - passing `System` explicitly would only restate
 * the default, and passing anything else would override the person's accessibility setting.
 */

type RevealProps = {
  children: ReactNode;
  /**
   * Position in a staggered group. Items arrive `stagger.step` apart, capped by
   * `stagger.max`, so a long list finishes arriving instead of trickling.
   */
  index?: number;
  /** How far the block rises. `travel.sm` for a row inside a visible block. */
  distance?: number;
  style?: ViewStyle;
};

/**
 * A block fading up into place as it mounts: the "view in".
 *
 * `FadeInDown` is the rise, not the drop: its own initial value is `translateY: +25`, which
 * it animates to 0, so the block starts below its place and comes up. `FadeInUp` is the one
 * that falls from above. The distance is overridden here through `withInitialValues` with a
 * flat `translateY` - the `transform: [{ translateY }]` tuple form is deprecated as of
 * Reanimated 4.4, and the flat prop is what the builder's resolver reads first.
 *
 * `collapsable={false}` is the documented Android workaround: view flattening otherwise lets
 * a non-animated parent unmount without waiting for its animated children.
 */
export function Reveal({ children, index = 0, distance = travel.md, style }: RevealProps) {
  // Builders are rebuilt only when their inputs change: the docs call out defining them
  // outside the component or memoising them.
  const entering = useMemo(
    () =>
      FadeInDown.duration(duration.base)
        .delay(staggerDelay(index))
        .withInitialValues({ opacity: 0, translateY: distance }),
    [index, distance],
  );

  return (
    <Animated.View collapsable={false} entering={entering} style={style}>
      {children}
    </Animated.View>
  );
}

type PressScaleProps = PressableProps & {
  children: ReactNode;
  /** How far the surface sinks. Cards take the default; a small row should pass 0.98. */
  scaleTo?: number;
  style?: ViewStyle;
  /** Style for the inner Pressable, e.g. `{ flex: 1 }` so a tile fills its grid row. */
  contentStyle?: ViewStyle;
};

/**
 * A surface that sinks slightly under a finger and comes back.
 *
 * This replaces the `opacity: pressed ? 0.6 : 1` pattern on anything card-sized. Opacity
 * alone reads as the element switching off; a scale reads as it being pushed, which is what
 * a touch actually did. Rows of text keep the opacity treatment - scaling type is what makes
 * a list feel rubbery.
 */
export function PressScale({ children, scaleTo = 0.97, style, contentStyle, ...rest }: PressScaleProps) {
  const pressed = useSharedValue(0);
  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - pressed.value * (1 - scaleTo) }],
  }));

  return (
    <Animated.View style={[animated, style]}>
      <Pressable
        {...rest}
        style={contentStyle}
        onPressIn={(e) => {
          pressed.value = withTiming(1, { duration: duration.fast });
          rest.onPressIn?.(e);
        }}
        onPressOut={(e) => {
          pressed.value = withTiming(0, { duration: duration.fast });
          rest.onPressOut?.(e);
        }}>
        {children}
      </Pressable>
    </Animated.View>
  );
}
