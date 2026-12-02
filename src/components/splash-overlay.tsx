import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { VitaliqMark, Wordmark } from '@/components/ui/logo';
import { Mascot } from '@/components/ui/mascot';
import { colors, HAIRLINE } from '@/constants/theme';

const HOLD_MS = 1800; // long enough for the mascot's wave (~1.3s) to finish
const FADE_MS = 350;

/**
 * Branded launch screen: the mark and wordmark on the flat panel colour, with one hairline rule
 * under them. The radial glow this screen used to carry is gone - the system has no glow and no
 * gradient on a surface, and the launch screen is the first thing that has to prove that.
 *
 * The logo settling in is the app's one piece of decorative motion. Everything after it moves
 * only to show a state change.
 */
export function SplashOverlay({ ready }: { ready: boolean }) {
  const [gone, setGone] = useState(false);
  const logo = useSharedValue(0);
  const screen = useSharedValue(1);

  useEffect(() => {
    if (!ready) return;
    logo.value = withTiming(1, {
      duration: 650,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
    screen.value = withDelay(
      HOLD_MS,
      withTiming(0, {
        duration: FADE_MS,
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.System,
      }),
    );
    // Unmount on a JS timer so the overlay can never get stuck if an animation callback is dropped.
    const timer = setTimeout(() => setGone(true), HOLD_MS + FADE_MS + 50);
    return () => clearTimeout(timer);
  }, [ready, logo, screen]);

  const logoStyle = useAnimatedStyle(() => ({
    opacity: logo.value,
    transform: [{ translateY: (1 - logo.value) * 10 }, { scale: 0.96 + logo.value * 0.04 }],
  }));
  const screenStyle = useAnimatedStyle(() => ({ opacity: screen.value }));

  if (gone) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: colors.indigo,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
        },
        screenStyle,
      ]}>
      {/* Hello on every launch; mounted at ready so the wave plays while the splash is up. */}
      {ready ? <Mascot size={130} pose="pleased" action="wave" breathe={false} /> : null}
      <Animated.View style={[{ alignItems: 'center', gap: 18 }, logoStyle]}>
        <VitaliqMark width={120} />
        <Wordmark size={36} />
        <View style={{ width: 132, height: HAIRLINE, backgroundColor: colors.accent }} />
      </Animated.View>
    </Animated.View>
  );
}
