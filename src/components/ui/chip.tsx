import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { HAIRLINE, radius, space, TOUCH } from '@/constants/theme';
import { useColors } from '@/state/theme';

type Props = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
};

/**
 * Filter chip. Selected is a wash of the signal behind signal-coloured text, not a solid
 * fill: a row of chips is navigation, so none of them should outweigh the page's one
 * filled button. 44pt hit area around a 34pt pill.
 */
export function Chip({ label, selected = false, onPress }: Props) {
  const colors = useColors();
  return (
    <Pressable
      role="radio"
      aria-checked={selected}
      aria-label={label}
      onPress={onPress}
      style={{ minHeight: TOUCH, justifyContent: 'center' }}>
      {({ pressed }) => (
        <View
          style={{
            height: 34,
            paddingHorizontal: space.lg,
            borderRadius: radius.pill,
            justifyContent: 'center',
            backgroundColor: selected ? colors.accentSoft : 'transparent',
            borderWidth: HAIRLINE,
            borderColor: selected ? colors.accent : colors.outline,
            opacity: pressed ? 0.7 : 1,
          }}>
          <AppText variant="captionStrong" color={selected ? colors.accentText : colors.muted}>
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}
