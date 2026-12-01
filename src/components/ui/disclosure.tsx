import { ChevronDown } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { space } from '@/constants/theme';
import { useColors } from '@/state/theme';

type Props = {
  /** Visible text while closed. */
  label: string;
  /** Visible text while open. */
  openLabel?: string;
  /** Accessible names, when the visible text alone is not specific enough. */
  accessibilityLabel?: { closed: string; open: string };
  children: ReactNode;
};

/**
 * Folds detail away behind one link-coloured line with a chevron. The single pattern for
 * "show more" in the app, so every fold announces `aria-expanded` and opens the same way.
 * Folded content stays in the tree only while open; nothing is lost, it is one tap deeper.
 */
export function Disclosure({ label, openLabel = 'Hide', accessibilityLabel, children }: Props) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        role="button"
        aria-expanded={open}
        aria-label={accessibilityLabel ? (open ? accessibilityLabel.open : accessibilityLabel.closed) : undefined}
        onPress={() => setOpen((v) => !v)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          minHeight: 44,
          opacity: pressed ? 0.6 : 1,
        })}>
        <AppText variant="captionStrong" color={colors.link}>
          {open ? openLabel : label}
        </AppText>
        <ChevronDown size={14} color={colors.link} style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
      </Pressable>
      {open ? <View style={{ gap: space.xs }}>{children}</View> : null}
    </View>
  );
}
