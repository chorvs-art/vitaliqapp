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
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { VitaliqMark, Wordmark } from '@/components/ui/logo';
import { colors } from '@/constants/theme';

const HOLD_MS = 1500;
const FADE_MS = 350;

/**
 * Branded launch screen from the supplied mockup: logo and wordmark over the brand indigo with a
 * warm glow behind them. The logo settles in once, holds, then the whole screen fades out.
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
        },
        screenStyle,
      ]}>
      <View
        style={{
          position: 'absolute',
          width: '90%',
          maxWidth: 420,
          aspectRatio: 1,
        }}>
        <Svg width="100%" height="100%" viewBox="0 0 100 100">
          <Defs>
            <RadialGradient id="glow" cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={colors.accent} stopOpacity={0.6} />
              <Stop offset="1" stopColor={colors.accent} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width={100} height={100} fill="url(#glow)" />
        </Svg>
      </View>
      <Animated.View style={[{ alignItems: 'center', gap: 14 }, logoStyle]}>
        <VitaliqMark width={170} />
        <Wordmark size={36} />
      </Animated.View>
    </Animated.View>
  );
}
