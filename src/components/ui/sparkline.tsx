import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useColors } from '@/state/theme';

type Props = {
  values: readonly number[];
  width?: number;
  height?: number;
};

/** Seven-point trend line with an accent dot on the latest reading. */
export function Sparkline({ values, width = 76, height = 30 }: Props) {
  const colors = useColors();
  const pad = 4;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => ({
    x: pad + (i * (width - pad * 2)) / (values.length - 1),
    y: pad + (1 - (v - min) / span) * (height - pad * 2),
  }));
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];

  return (
    <View aria-hidden>
      <Svg width={width} height={height}>
        <Path d={d} fill="none" stroke={colors.ink} strokeWidth={1.4} strokeLinejoin="round" strokeLinecap="round" />
        <Circle cx={last.x} cy={last.y} r={2.8} fill={colors.accent} />
      </Svg>
    </View>
  );
}
