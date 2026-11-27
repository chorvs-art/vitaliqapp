import { View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Avatar } from '@/components/ui/avatar';
import { PAGE_X, space } from '@/constants/theme';
import { PROFILE } from '@/data/sample';
import { useColors } from '@/state/theme';

export function ProfileHeader() {
  const colors = useColors();
  return (
    <View
      accessible
      accessibilityLabel={`${PROFILE.name}. ${PROFILE.program}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.lg,
        paddingHorizontal: PAGE_X,
        paddingTop: space.xl,
      }}>
      <Avatar initials={PROFILE.initials} size={64} background={colors.indigo} color={colors.onIndigo} />
      <View style={{ flex: 1 }}>
        <AppText variant="title" role="heading" aria-level={1} style={{ fontSize: 22, lineHeight: 28 }}>
          {PROFILE.name}
        </AppText>
        <AppText variant="caption" color={colors.muted}>
          {PROFILE.program}
        </AppText>
      </View>
    </View>
  );
}
