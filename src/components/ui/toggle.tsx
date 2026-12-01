import { useEffect } from 'react';
import { Pressable } from 'react-native';
import Animated, {
  interpolateColor,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { MOTION } from '@/constants/theme';
import { useColors } from '@/state/theme';

const W = 50;
const H = 30;
const KNOB = 24;
const PAD = 3;

type Props = {
  value: boolean;
  onValueChange: (next: boolean) => void;
  label: string;
  onColor?: string;
};

export function Toggle({ value, onValueChange, label, onColor }: Props) {
  const colors = useColors();
  const on = onColor ?? colors.accent;
  const progress = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    progress.value = withTiming(value ? 1 : 0, {
      duration: MOTION,
      reduceMotion: ReduceMotion.System,
    });
  }, [value, progress]);

  const track = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [colors.switchOff, on]),
  }));
  const knob = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * (W - KNOB - PAD * 2) }],
  }));

  return (
    <Pressable
      role="switch"
      aria-checked={value}
      aria-label={label}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      onPress={() => onValueChange(!value)}>
      <Animated.View
        style={[
          {
            width: W,
            height: H,
            borderRadius: H / 2,
            padding: PAD,
            justifyContent: 'center',
          },
          track,
        ]}>
        <Animated.View
          style={[
            {
              width: KNOB,
              height: KNOB,
              borderRadius: KNOB / 2,
              backgroundColor: colors.onIndigo,
            },
            knob,
          ]}
        />
      </Animated.View>
    </Pressable>
  );
}
