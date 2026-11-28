import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { radius } from '@/constants/theme';
import { useColors } from '@/state/theme';

type Props = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
};

/** Filter chip: filled indigo when selected, outlined otherwise. 44pt tall hit area. */
export function Chip({ label, selected = false, onPress }: Props) {
  const colors = useColors();
  return (
    <Pressable
      role="radio"
      aria-checked={selected}
      aria-label={label}
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center' }}>
      {({ pressed }) => (
        <View
          style={{
            height: 36,
            paddingHorizontal: 16,
            borderRadius: radius.pill,
            justifyContent: 'center',
            backgroundColor: selected ? colors.indigo : colors.paper,
            borderWidth: 1,
            borderColor: selected ? colors.indigo : colors.outline,
            opacity: pressed ? 0.75 : 1,
          }}>
          <AppText variant="captionStrong" color={selected ? colors.onIndigo : colors.ink}>
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}
