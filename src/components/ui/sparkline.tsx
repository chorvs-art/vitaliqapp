import { View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import { useColors } from '@/state/theme';

type Props = {
  values: readonly number[];
  width?: number;
  height?: number;
};

/**
 * Seven-point trend line against the midpoint of its own range, with the signal marking the
 * latest reading. The baseline rule is what makes it a readout rather than a decoration:
 * without it a rising and a falling week look the same at this size.
 */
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
  const mid = pad + (height - pad * 2) / 2;

  return (
    <View aria-hidden>
      <Svg width={width} height={height}>
        <Line x1={0} y1={mid} x2={width} y2={mid} stroke={colors.bandLine} strokeWidth={1} />
        <Path
          d={d}
          fill="none"
          stroke={colors.ink}
          strokeWidth={1.5}
          strokeLinejoin="miter"
          strokeLinecap="butt"
        />
        <Circle cx={last.x} cy={last.y} r={3} fill={colors.accent} />
      </Svg>
    </View>
  );
}
