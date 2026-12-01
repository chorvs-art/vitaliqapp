import { Children, type ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { IconBadge } from '@/components/ui/icon-badge';
import { gridColumns, tileWidth } from '@/components/ui/layout-math';
import { PressScale } from '@/components/ui/motion';
import { STATUS_WORD, StatusMark, type StatusKind } from '@/components/ui/status-mark';
import { GRID_GAP, HAIRLINE, PAGE_X_GRID, radius, space } from '@/constants/theme';
import type { MetricKey } from '@/data/sample';
import type { HealthMetricKey } from '@/health/health-data.types';
import { useTheme } from '@/state/theme';

type TileProps = {
  metric: HealthMetricKey | MetricKey;
  name: string;
  /** The reading as already formatted by the data layer. Null renders the empty ("ghost") tile. */
  value: string | null;
  /** Date of the reading, as the data layer formats it. */
  date?: string | null;
  status?: StatusKind | null;
  /** The mini-visual pinned to the bottom of the tile: a gauge, a sparkline, or an empty track. */
  visual?: ReactNode;
  /**
   * Set when the tile is one choice in a selector (the Metrics grid). The tile is then a radio;
   * without it the tile is a link.
   */
  selected?: boolean;
  onPress?: () => void;
  /** The full reading in words. Required: the tile's visible text is deliberately short. */
  accessibilityLabel: string;
};

/**
 * One measurement as an object: badge, name, value, a date-and-status line, and a mini-visual.
 * The anatomy is fixed, empty or not, so a grid of these scans in one pass. Names wrap rather
 * than truncate, and every value arrives pre-formatted: the tile never computes a reading.
 */
export function MetricTile({
  metric,
  name,
  value,
  date,
  status,
  visual,
  selected,
  onPress,
  accessibilityLabel,
}: TileProps) {
  const { colors, scheme } = useTheme();
  const selector = selected !== undefined;
  const qualifier = [date, status ? STATUS_WORD[status] : null].filter(Boolean).join(' · ');
  return (
    <PressScale
      role={selector ? 'radio' : 'link'}
      aria-checked={selector ? selected : undefined}
      aria-label={accessibilityLabel}
      onPress={onPress}
      disabled={!onPress}
      style={{ flex: 1 }}
      contentStyle={{ flex: 1 }}>
      <View
        style={{
          flex: 1,
          minHeight: 168,
          padding: space.lg,
          borderRadius: radius.tile,
          backgroundColor: colors.card,
          borderWidth: HAIRLINE,
          borderColor: selected ? colors.accent : scheme === 'light' ? colors.hairline : 'transparent',
          gap: space.xs,
        }}>
        <IconBadge metric={metric} />
        <AppText variant="bodyStrong" style={{ marginTop: space.sm }}>
          {name}
        </AppText>
        <AppText variant="value" color={value === null ? colors.muted : colors.ink}>
          {value ?? 'No value'}
        </AppText>
        {qualifier ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {status ? <StatusMark status={status} size={8} /> : null}
            <AppText variant="stamp" color={colors.muted} style={{ flexShrink: 1 }}>
              {qualifier}
            </AppText>
          </View>
        ) : null}
        {visual ? <View style={{ marginTop: 'auto', paddingTop: space.md }}>{visual}</View> : null}
      </View>
    </PressScale>
  );
}

/**
 * Lays `MetricTile`s out in equal columns across the page: two on phones, one on narrow phones
 * or with large text, three on tablets. Tiles in a row share a height, so their visuals align.
 * Pass `label` when the tiles are a selector, so their radios are announced as one group.
 */
export function TileGrid({ children, label }: { children: ReactNode; label?: string }) {
  const { width, fontScale } = useWindowDimensions();
  const columns = gridColumns(width, fontScale);
  const each = tileWidth(width, columns, PAGE_X_GRID, GRID_GAP);
  return (
    <View
      // A labelled grid of selectable tiles is a radio group; without a label it is a plain layout.
      role={label ? 'radiogroup' : undefined}
      aria-label={label}
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP, paddingHorizontal: PAGE_X_GRID }}>
      {Children.map(children, (child) => (
        <View style={{ width: each, flexDirection: 'row' }}>{child}</View>
      ))}
    </View>
  );
}
