import { router, type Href } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { type ReactNode } from 'react';
import { Pressable, ScrollView, View, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { VitaliqMark } from '@/components/ui/logo';
import { PAGE_X, space, TOUCH } from '@/constants/theme';
import { useColors } from '@/state/theme';

/** Logo mark, optional screen title, optional one-line subtitle and an optional trailing action. */
export function ScreenHeader({
  title,
  subtitle,
  action,
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={{ paddingHorizontal: PAGE_X, paddingTop: space.md, gap: space.sm }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          marginLeft: -6,
        }}>
        <VitaliqMark width={title ? 44 : 38} />
        {title ? (
          <AppText variant="title" role="heading" aria-level={1}>
            {title}
          </AppText>
        ) : null}
        {action ? <View style={{ flex: 1, alignItems: 'flex-end' }}>{action}</View> : null}
      </View>
      {subtitle ? (
        <AppText variant="body" color={colors.muted}>
          {subtitle}
        </AppText>
      ) : null}
    </View>
  );
}

/** Header for a pushed page: back control, title and an optional one-line subtitle. */
export function SubScreenHeader({
  title,
  subtitle,
  fallback = '/',
}: {
  title: string;
  subtitle?: string;
  fallback?: Href;
}) {
  const colors = useColors();
  return (
    <View style={{ paddingHorizontal: PAGE_X - 10, paddingTop: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable
          role="button"
          aria-label="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
          style={({ pressed }) => ({
            width: TOUCH,
            height: TOUCH,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}>
          <ChevronLeft size={24} color={colors.ink} />
        </Pressable>
        <AppText variant="title" role="heading" aria-level={1} style={{ fontSize: 22, lineHeight: 28, flex: 1 }}>
          {title}
        </AppText>
      </View>
      {subtitle ? (
        <AppText variant="body" color={colors.muted} style={{ paddingHorizontal: 10, marginTop: space.sm }}>
          {subtitle}
        </AppText>
      ) : null}
    </View>
  );
}

type ScreenProps = ScrollViewProps & {
  header?: ReactNode;
  children: ReactNode;
};

/** Scrolling page under the status bar. The tab bar sits in the layout, so no bottom inset is needed. */
export function Screen({ header, children, contentContainerStyle, ...rest }: ScreenProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.paper, paddingTop: insets.top }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[{ paddingBottom: space.huge }, contentContainerStyle]}
        {...rest}>
        {header}
        {children}
      </ScrollView>
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  const colors = useColors();
  return (
    <AppText variant="label" caps color={colors.muted} role="heading" aria-level={2}>
      {children}
    </AppText>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const colors = useColors();
  return <View style={{ height: 1, backgroundColor: colors.hairline, marginLeft: inset }} />;
}
