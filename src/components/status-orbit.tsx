import { type ReactNode } from 'react';
import { View } from 'react-native';

import type { OrbitItem } from '@/components/overview-model';
import { IconBadge } from '@/components/ui/icon-badge';
import { STATUS_WORD, StatusMark } from '@/components/ui/status-mark';
import { HAIRLINE } from '@/constants/theme';
import { useTheme } from '@/state/theme';

const BADGE = 34;
const MARK_RING = 16;

/**
 * Every measurement placed around the mascot: its own icon on a ring, with a status mark on the
 * badge's corner. Where the references fill goal rings, VITALIQ shows each reading against its own
 * normal, because that is what the engine measures.
 *
 * One accessible element. Its label lists every measurement and its status, so the picture never
 * carries information a screen reader cannot get.
 */
export function StatusOrbit({ items, size, center }: { items: readonly OrbitItem[]; size: number; center: ReactNode }) {
  const { colors, scheme } = useTheme();
  const r = size / 2 - BADGE / 2 - 2;
  const label = items.length
    ? `${items.length} ${items.length === 1 ? 'measurement' : 'measurements'}, latest day. ${items
        .map((i) => `${i.label}: ${STATUS_WORD[i.status]}`)
        .join('. ')}.`
    : 'No measurements yet.';
  return (
    <View accessible accessibilityLabel={label} style={{ width: size, height: size, alignSelf: 'center' }}>
      {/* the ring the badges sit on */}
      <View
        style={{
          position: 'absolute',
          left: BADGE / 2 + 2,
          top: BADGE / 2 + 2,
          width: r * 2,
          height: r * 2,
          borderRadius: r,
          borderWidth: HAIRLINE,
          borderColor: colors.outline,
        }}
      />
      {/* the stage: a flat, slightly lifted disc behind the mascot. No gradient, no glow. */}
      <View
        style={{
          position: 'absolute',
          left: size * 0.2,
          top: size * 0.2,
          width: size * 0.6,
          height: size * 0.6,
          borderRadius: size * 0.3,
          backgroundColor: colors.card,
          // Light separates the disc from the near-white page with a hairline; dark by fill alone.
          borderWidth: HAIRLINE,
          borderColor: scheme === 'light' ? colors.hairline : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {center}
      </View>
      {items.map((item, i) => {
        // Start at twelve o'clock and go clockwise, spaced evenly.
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / items.length;
        return (
          <View
            key={item.key}
            style={{
              position: 'absolute',
              left: size / 2 + r * Math.cos(angle) - BADGE / 2,
              top: size / 2 + r * Math.sin(angle) - BADGE / 2,
            }}>
            <IconBadge metric={item.metric} size={BADGE} />
            <View
              style={{
                position: 'absolute',
                right: -4,
                bottom: -4,
                width: MARK_RING,
                height: MARK_RING,
                borderRadius: MARK_RING / 2,
                backgroundColor: colors.paper,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <StatusMark status={item.status} size={10} />
            </View>
          </View>
        );
      })}
    </View>
  );
}
