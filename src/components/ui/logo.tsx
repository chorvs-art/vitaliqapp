import Svg, { Defs, LinearGradient, Path, Stop, Circle } from 'react-native-svg';
import { useId } from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { fonts, logoGradient } from '@/constants/theme';
import { useColors } from '@/state/theme';

/** The VQ pulse mark: a heartbeat line that turns into the Q. Drawn from the supplied logo. */
export function VitaliqMark({ width = 40 }: { width?: number }) {
  const id = useId().replace(/:/g, '');
  const height = (width * 480) / 900;
  return (
    <Svg width={width} height={height} viewBox="0 0 900 480" accessibilityLabel="VitaliQ" role="img">
      <Defs>
        <LinearGradient id={id} gradientUnits="userSpaceOnUse" x1="40" y1="0" x2="860" y2="0">
          <Stop offset="0" stopColor={logoGradient[0]} />
          <Stop offset="0.45" stopColor={logoGradient[1]} />
          <Stop offset="0.7" stopColor={logoGradient[2]} />
          <Stop offset="1" stopColor={logoGradient[3]} />
        </LinearGradient>
      </Defs>
      {/* tapered lead-in */}
      <Path d="M40 289 L225 262 L225 296 Z" fill={`url(#${id})`} />
      {/* pulse */}
      <Path
        d="M222 280 L262 232 C288 192 332 196 352 238 L402 362 C414 408 442 412 456 380 L506 122 C516 78 540 82 548 116 L580 262"
        fill="none"
        stroke={`url(#${id})`}
        strokeWidth={46}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* Q */}
      <Circle cx={694} cy={268} r={106} fill="none" stroke={`url(#${id})`} strokeWidth={42} />
      <Path d="M664 288 L706 292 L858 430 L800 424 Z" fill={`url(#${id})`} />
    </Svg>
  );
}

/** VITALIQ set in the brand colours: iris letters, white Q. Used on the splash screen. */
export function Wordmark({ size = 34 }: { size?: number }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline' }} accessibilityLabel="VitaliQ" accessible>
      <AppText
        color={colors.accentOnIndigo}
        style={{
          fontFamily: fonts.semibold,
          fontSize: size,
          lineHeight: size * 1.25,
          letterSpacing: size * -0.01,
        }}>
        VITALI
      </AppText>
      <AppText
        color={colors.onIndigo}
        style={{
          fontFamily: fonts.semibold,
          fontSize: size,
          lineHeight: size * 1.25,
          letterSpacing: size * -0.01,
        }}>
        Q
      </AppText>
    </View>
  );
}
