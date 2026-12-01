import { View, useWindowDimensions } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { STATUS_WORD, StatusMark, type StatusKind } from '@/components/ui/status-mark';
import { radius, space } from '@/constants/theme';
import { useColors } from '@/state/theme';

export type DayCell = {
  key: string;
  /** The day as shown: short, e.g. "30 Nov". */
  label: string;
  /** The full date for assistive tech, e.g. "2026-11-30". Defaults to `label`. */
  spoken?: string;
  /** The observed value as text, or null when there was none. */
  value: string | null;
  status: StatusKind;
};

/** "2026-11-30" as "30 Nov" in the phone's locale. Falls back to the key if it does not parse. */
export function shortDay(dateKey: string): string {
  const d = new Date(`${dateKey}T12:00:00`);
  return Number.isNaN(d.getTime()) ? dateKey : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/**
 * The last completed days at a glance: one cell per day with its status glyph and word, the
 * value, and the date. The full table (modified Z and all) stays in the caller's Details fold.
 * Cells sit side by side, and stack when text is large or the screen narrow so nothing breaks
 * mid-word.
 */
export function DayStrip({ days }: { days: readonly DayCell[] }) {
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.15 || width < 360;
  return (
    <View style={{ flexDirection: stacked ? 'column' : 'row', gap: space.sm }}>
      {days.map((d) => (
        <View
          key={d.key}
          accessible
          accessibilityLabel={`${d.spoken ?? d.label}: ${d.value ? `${d.value}, ` : ''}${STATUS_WORD[d.status]}`}
          style={{
            flex: stacked ? undefined : 1,
            padding: space.md,
            borderRadius: radius.card,
            backgroundColor: colors.chipFill,
            gap: space.xs,
          }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <StatusMark status={d.status} />
            <AppText variant="captionStrong" style={{ flexShrink: 1 }}>
              {STATUS_WORD[d.status]}
            </AppText>
          </View>
          <AppText variant="stamp">{d.value ?? '—'}</AppText>
          <AppText variant="stamp" color={colors.muted}>
            {d.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}
