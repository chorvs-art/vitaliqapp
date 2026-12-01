import { View, type ViewStyle } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { fonts } from '@/constants/theme';
import { useColors } from '@/state/theme';

type Props = {
  initials: string;
  size?: number;
  background?: string;
  color?: string;
  style?: ViewStyle;
};

export function Avatar({ initials, size = 44, background, color, style }: Props) {
  const colors = useColors();
  return (
    <View
      aria-hidden
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: background ?? colors.accentSoft,
        },
        { alignItems: 'center', justifyContent: 'center' },
        style,
      ]}>
      <AppText
        color={color ?? colors.accentText}
        style={{
          fontFamily: fonts.semibold,
          letterSpacing: -0.4,
          fontSize: size * 0.34,
          lineHeight: size * 0.44,
        }}>
        {initials}
      </AppText>
    </View>
  );
}
