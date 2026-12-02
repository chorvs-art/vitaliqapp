import { View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { radius, space } from '@/constants/theme';
import type { DayEvaluation } from '@/health/intelligence/types';
import { useColors } from '@/state/theme';

/** An engine evaluation status, plus `descriptive` for streams that never form a baseline. */
export type StatusKind = DayEvaluation['status'] | 'descriptive';

/** One short word per status. Neutral on purpose: a deviation is a change, never a grade. */
export const STATUS_WORD: Record<StatusKind, string> = {
  deviation: 'Changed',
  within_baseline: 'Usual',
  missing: 'No reading',
  not_scored: 'Not compared',
  descriptive: 'For information',
};

/**
 * The status glyph. Shape and colour both change, so status never rests on colour alone:
 * a diamond for a change, a filled dot for usual, a ring for nothing to score, a square for
 * descriptive-only streams. Always paired with a word or an accessible label by the caller.
 */
export function StatusMark({ status, size = 10 }: { status: StatusKind; size?: number }) {
  const colors = useColors();
  if (status === 'deviation') {
    const side = Math.round(size * 0.78);
    return (
      <View aria-hidden style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: side, height: side, backgroundColor: colors.accentText, transform: [{ rotate: '45deg' }] }} />
      </View>
    );
  }
  if (status === 'within_baseline') {
    return <View aria-hidden style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.good }} />;
  }
  if (status === 'descriptive') {
    const side = Math.round(size * 0.7);
    return (
      <View aria-hidden style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: side, height: side, backgroundColor: colors.muted }} />
      </View>
    );
  }
  return (
    <View
      aria-hidden
      style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: colors.muted }}
    />
  );
}

/** A count or status in a neutral pill: "2 changed", "5 usual". Not interactive on its own. */
export function StatusPill({ label, status }: { label: string; status?: StatusKind }) {
  const colors = useColors();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        minHeight: 32,
        paddingHorizontal: space.md,
        borderRadius: radius.pill,
        backgroundColor: colors.chipFill,
      }}>
      {status ? <StatusMark status={status} /> : null}
      <AppText variant="captionStrong">{label}</AppText>
    </View>
  );
}
