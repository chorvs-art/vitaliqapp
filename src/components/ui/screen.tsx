import { router, type Href } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { type ReactNode, type RefObject } from 'react';
import {
  Pressable,
  ScrollView,
  View,
  type ScrollViewInstance,
  type ScrollViewProps,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { HAIRLINE, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { useColors, useTheme } from '@/state/theme';

/**
 * Header for a tab's root screen: the title, an optional one-line subtitle and an optional
 * trailing action. No logo mark here: on the tab roots the screen's own anchor (the mascot on
 * Health, the grid on Metrics) carries the identity. Pushed screens use `SubScreenHeader`.
 */
export function ScreenHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={{ paddingHorizontal: PAGE_X, paddingTop: space.lg, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: TOUCH }}>
        <AppText variant="screenTitle" role="heading" aria-level={1} style={{ flex: 1 }}>
          {title}
        </AppText>
        {action}
      </View>
      {subtitle ? (
        <AppText variant="body" color={colors.muted} style={{ maxWidth: 520 }}>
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
          <ChevronLeft size={24} color={colors.ink} strokeWidth={2} />
        </Pressable>
        <AppText
          variant="title"
          role="heading"
          aria-level={1}
          style={{ fontSize: 22, lineHeight: 28, flex: 1 }}>
          {title}
        </AppText>
      </View>
      {subtitle ? (
        <AppText
          variant="body"
          color={colors.muted}
          style={{ paddingHorizontal: 10, marginTop: space.sm, maxWidth: 520 }}>
          {subtitle}
        </AppText>
      ) : null}
    </View>
  );
}

type ScreenProps = ScrollViewProps & {
  header?: ReactNode;
  children: ReactNode;
  /** For screens that scroll to a block on demand (Metrics scrolls to the selected detail). */
  scrollRef?: RefObject<ScrollViewInstance | null>;
};

/** Scrolling page under the status bar. The tab bar sits in the layout, so no bottom inset is needed. */
export function Screen({ header, children, contentContainerStyle, scrollRef, ...rest }: ScreenProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.paper, paddingTop: insets.top }}>
      <ScrollView
        ref={scrollRef}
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

/**
 * A tile-radius surface one step above the page, never nested inside another Card. Dark
 * separates it by fill alone; light adds a hairline because white on near-white is too faint.
 * No shadow in either. The border width is constant so a selected state can recolour the edge
 * without shifting layout.
 */
export function Card({ children, style, ...rest }: ViewProps & { children: ReactNode; style?: ViewStyle }) {
  const { colors, scheme } = useTheme();
  return (
    <View
      {...rest}
      style={[
        {
          padding: space.lg,
          borderRadius: radius.tile,
          backgroundColor: colors.card,
          borderWidth: HAIRLINE,
          borderColor: scheme === 'light' ? colors.hairline : 'transparent',
          gap: space.xs,
        },
        style,
      ]}>
      {children}
    </View>
  );
}

/**
 * A section heading inside a page. Monospaced and tracked out, with a rule running to the
 * edge so it reads as the start of a block of readings rather than decoration above a card.
 */
export function SectionLabel({ children }: { children: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <AppText variant="label" caps color={colors.muted} role="heading" aria-level={2}>
        {children}
      </AppText>
      <View aria-hidden style={{ flex: 1, height: HAIRLINE, backgroundColor: colors.gridline }} />
    </View>
  );
}

/**
 * A block title on a redesigned screen, with an optional trailing link ("All"). Used sparingly:
 * only where the block is not obvious from its contents.
 */
export function SectionTitle({
  title,
  link,
}: {
  title: string;
  link?: { label: string; accessibilityLabel: string; onPress: () => void };
}) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: TOUCH, paddingHorizontal: PAGE_X }}>
      <AppText variant="heading" role="heading" aria-level={2} style={{ flex: 1 }}>
        {title}
      </AppText>
      {link ? (
        <Pressable
          role="link"
          aria-label={link.accessibilityLabel}
          onPress={link.onPress}
          style={({ pressed }) => ({
            minHeight: TOUCH,
            minWidth: TOUCH,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 2,
            opacity: pressed ? 0.6 : 1,
          })}>
          <AppText variant="captionStrong" color={colors.link}>
            {link.label}
          </AppText>
          <ChevronRight size={16} color={colors.link} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const colors = useColors();
  return (
    <View
      aria-hidden
      style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: inset }}
    />
  );
}
