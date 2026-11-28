import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { useColors } from '@/state/theme';

type Section = 'profile' | 'family';

const ITEMS: { key: Section; label: string; href: '/you' | '/you/family' }[] = [
  { key: 'profile', label: 'Profile', href: '/you' },
  { key: 'family', label: 'Family', href: '/you/family' },
];

/** Profile | Family switch under the profile header. Both screens live in the You tab. */
export function YouSwitch({ active }: { active: Section }) {
  const colors = useColors();
  return (
    <View
      role="tablist"
      aria-label="You"
      style={{
        marginHorizontal: PAGE_X,
        marginTop: space.xl,
        height: 44,
        padding: 4,
        borderRadius: radius.pill,
        backgroundColor: colors.track,
        flexDirection: 'row',
      }}>
      {ITEMS.map((item) => {
        const on = item.key === active;
        return (
          <Pressable
            key={item.key}
            role="tab"
            aria-selected={on}
            // navigate (not push) returns to the screen already in the stack instead of stacking a copy.
            onPress={() => !on && router.navigate(item.href)}
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: radius.pill,
              backgroundColor: on ? colors.paper : 'transparent',
              borderWidth: on ? 1 : 0,
              borderColor: colors.outline,
            }}>
            <AppText
              color={on ? colors.ink : colors.muted}
              style={{ fontFamily: on ? fonts.semibold : fonts.medium, fontSize: 14, lineHeight: 18 }}>
              {item.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
