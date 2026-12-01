import { View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { gaugeFraction } from '@/components/ui/layout-math';
import { radius, space } from '@/constants/theme';
import { useColors } from '@/state/theme';

const TRACK = 6;
const MARKER = 12;

type Props = {
  /** The reading's position, in the same units as `range`. Null draws an empty track. */
  value: number | null;
  /** The ends of the track. */
  range: readonly [number, number];
  /** The person's usual zone, drawn as a band on the track. */
  band: readonly [number, number];
  /** Optional tick, e.g. the baseline median (modified Z = 0). */
  center?: number;
  /** Marker fill: the metric's identity hue. */
  color: string;
  startLabel: string;
  endLabel: string;
};

/**
 * Where a reading sits against this person's usual zone: a track, the zone as a band, and a
 * marker. Live data passes the modified Z with the engine's own threshold as the band, so the
 * picture is exactly the statistic the engine scored. Words at the ends describe position
 * ("Below" / "Above"), never quality.
 *
 * Decorative to assistive tech: the tile or detail that holds it carries the full reading in
 * its accessible label.
 */
export function BaselineGauge({ value, range, band, center, color, startLabel, endLabel }: Props) {
  const colors = useColors();
  const [min, max] = range;
  const bandStart = gaugeFraction(band[0], min, max);
  const bandEnd = gaugeFraction(band[1], min, max);
  return (
    <View aria-hidden style={{ gap: space.xs }}>
      <View style={{ height: MARKER, justifyContent: 'center' }}>
        <View style={{ height: TRACK, borderRadius: radius.pill, backgroundColor: colors.track }} />
        <View
          style={{
            position: 'absolute',
            left: `${bandStart * 100}%`,
            width: `${(bandEnd - bandStart) * 100}%`,
            height: TRACK,
            backgroundColor: colors.bar,
          }}
        />
        {center !== undefined ? (
          <View
            style={{
              position: 'absolute',
              left: `${gaugeFraction(center, min, max) * 100}%`,
              width: 1,
              height: MARKER,
              marginLeft: -0.5,
              backgroundColor: colors.muted,
            }}
          />
        ) : null}
        {value !== null ? (
          <View
            style={{
              position: 'absolute',
              left: `${gaugeFraction(value, min, max) * 100}%`,
              width: MARKER,
              height: MARKER,
              marginLeft: -MARKER / 2,
              borderRadius: MARKER / 2,
              backgroundColor: color,
              borderWidth: 2,
              borderColor: colors.card,
            }}
          />
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <AppText variant="stamp" color={colors.muted}>
          {startLabel}
        </AppText>
        <AppText variant="stamp" color={colors.muted}>
          {endLabel}
        </AppText>
      </View>
    </View>
  );
}
