import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { ChartNoAxesColumn, List, Sparkle, Target, UserRound, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Keyboard, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { fonts, HAIRLINE } from '@/constants/theme';
import { useColors } from '@/state/theme';

const TABS: { name: string; label: string; Icon: LucideIcon }[] = [
  { name: 'index', label: 'Today', Icon: Target },
  { name: 'metrics', label: 'Metrics', Icon: ChartNoAxesColumn },
  { name: 'insights', label: 'Insights', Icon: Sparkle },
  { name: 'log', label: 'Log', Icon: List },
  { name: 'you', label: 'You', Icon: UserRound },
];

function TabItem({
  label,
  Icon,
  focused,
  onPress,
}: {
  label: string;
  Icon: LucideIcon;
  focused: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  // Active state is a short rule on the bar's own top edge plus the signal colour. No pill,
  // no fill: the bar is a rule of five, and the rule marks which one you are reading.
  const tint = focused ? colors.accentText : colors.muted;
  return (
    <Pressable
      role="tab"
      aria-selected={focused}
      aria-label={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 56,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        opacity: pressed ? 0.6 : 1,
      })}>
      <View
        aria-hidden
        style={{
          position: 'absolute',
          top: -10,
          width: 22,
          height: 2,
          backgroundColor: focused ? colors.accent : 'transparent',
        }}
      />
      <Icon size={22} strokeWidth={focused ? 2.2 : 1.6} color={tint} />
      <AppText
        color={tint}
        style={{
          fontFamily: focused ? fonts.semibold : fonts.regular,
          fontSize: 11,
          lineHeight: 15,
          letterSpacing: 0.1,
        }}>
        {label}
      </AppText>
    </Pressable>
  );
}

export function TabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [keyboardUp, setKeyboardUp] = useState(false);

  // Hide the bar while typing so the Ask Vitaliq input is not squeezed.
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () =>
      setKeyboardUp(true),
    );
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setKeyboardUp(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  if (keyboardUp) return null;

  const active = state.routes[state.index].name;

  return (
    <View
      role="tablist"
      style={{
        flexDirection: 'row',
        backgroundColor: colors.nav,
        borderTopWidth: HAIRLINE,
        borderTopColor: colors.hairline,
        paddingTop: 10,
        paddingBottom: Math.max(insets.bottom, 10),
        paddingHorizontal: 8,
      }}>
      {TABS.map(({ name, label, Icon }) => {
        const route = state.routes.find((r) => r.name === name);
        if (!route) return null;
        return (
          <TabItem
            key={name}
            label={label}
            Icon={Icon}
            focused={active === name}
            onPress={() => {
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              // Re-pressing the active tab is left to the nested stack (You pops back from Family).
              if (!event.defaultPrevented && active !== name) navigateToTab(route.key);
            }}
          />
        );
      })}
    </View>
  );
}
