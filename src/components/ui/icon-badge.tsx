import {
  Activity,
  AlarmClock,
  Footprints,
  HeartPulse,
  Moon,
  Thermometer,
  Timer,
  Wind,
  type LucideIcon,
} from 'lucide-react-native';
import { View } from 'react-native';

import { icon, type Palette } from '@/constants/theme';
import type { MetricKey } from '@/data/sample';
import type { HealthMetricKey } from '@/health/health-data.types';
import { useColors } from '@/state/theme';

type Hue = 'hueSleep' | 'hueHeart' | 'hueBreath' | 'hueTemp' | 'hueSteps';

/**
 * Glyph, identity hue and a short label for every measurement, live (`HealthMetricKey`) and
 * sample (`MetricKey`). Exhaustive by type, so a new metric key cannot ship without an icon. The
 * short label is for tight spaces only; the full name always goes in the accessible label.
 */
export const METRIC_VISUAL: Record<HealthMetricKey | MetricKey, { Icon: LucideIcon; hue: Hue; short: string }> = {
  // live streams
  sleepSession: { Icon: Moon, hue: 'hueSleep', short: 'Sleep' },
  restingHeartRate: { Icon: HeartPulse, hue: 'hueHeart', short: 'Rest HR' },
  heartRate: { Icon: HeartPulse, hue: 'hueHeart', short: 'Heart rate' },
  hrvRmssd: { Icon: Activity, hue: 'hueHeart', short: 'HRV' },
  respiratoryRate: { Icon: Wind, hue: 'hueBreath', short: 'Breathing' },
  skinTemperature: { Icon: Thermometer, hue: 'hueTemp', short: 'Skin temp' },
  steps: { Icon: Footprints, hue: 'hueSteps', short: 'Steps' },
  // sample preview
  sleep: { Icon: Moon, hue: 'hueSleep', short: 'Sleep' },
  consistency: { Icon: AlarmClock, hue: 'hueSleep', short: 'Consistency' },
  rhr: { Icon: HeartPulse, hue: 'hueHeart', short: 'Rest HR' },
  hrv: { Icon: Activity, hue: 'hueHeart', short: 'HRV' },
  respiratory: { Icon: Wind, hue: 'hueBreath', short: 'Breathing' },
  temperature: { Icon: Thermometer, hue: 'hueTemp', short: 'Skin temp' },
  active: { Icon: Timer, hue: 'hueSteps', short: 'Active' },
};

/** The identity hue of a metric in the active palette. */
export function metricHue(colors: Palette, metric: HealthMetricKey | MetricKey): string {
  return colors[METRIC_VISUAL[metric].hue];
}

type Props = { size?: number } & (
  | { metric: HealthMetricKey | MetricKey }
  /** `glyph` defaults to `onHue`, which suits the `hue*` fills; pass it for any other fill. */
  | { Icon: LucideIcon; color: string; glyph?: string }
);

/**
 * A filled circle holding a glyph: a metric's own icon and hue, or any icon and colour (log
 * categories). Decorative: it always sits next to visible text, so it is hidden from assistive tech.
 */
export function IconBadge({ size = icon.badge, ...rest }: Props) {
  const colors = useColors();
  const { Icon, fill, glyph } =
    'metric' in rest
      ? { Icon: METRIC_VISUAL[rest.metric].Icon, fill: colors[METRIC_VISUAL[rest.metric].hue], glyph: colors.onHue }
      : { Icon: rest.Icon, fill: rest.color, glyph: rest.glyph ?? colors.onHue };
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: fill,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Icon size={Math.round(size * 0.52)} color={glyph} strokeWidth={2} />
    </View>
  );
}
