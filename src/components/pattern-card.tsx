import { router } from 'expo-router';
import { ChevronDown } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';

import { AppText } from '@/components/ui/app-text';
import { Divider } from '@/components/ui/screen';
import { duration } from '@/constants/motion';
import { fonts, HAIRLINE, PAGE_X, radius, space } from '@/constants/theme';
import { type Pattern, type PatternChange } from '@/data/sample';
import { useColors, useTheme } from '@/state/theme';

/**
 * Several readings drifting from their personal normal at the same time.
 * One reading moving is noise; five moving together over three days is the thing
 * a single-metric app cannot show, so this sits above the individual numbers.
 *
 * The rail is read from a centre tick: left of it means below normal, right means above.
 */
export function PatternCard({ pattern }: { pattern: Pattern | null }) {
  const { colors, scheme } = useTheme();
  const [open, setOpen] = useState(false);

  if (!pattern) return <NothingUnusual />;

  return (
    <Animated.View
      layout={LinearTransition.duration(duration.base)}
      style={{
        marginHorizontal: PAGE_X,
        marginTop: space.md,
        borderRadius: radius.tile,
        borderWidth: HAIRLINE,
        borderColor: scheme === 'light' ? colors.hairline : 'transparent',
        backgroundColor: colors.card,
        overflow: 'hidden',
      }}>
      <View style={{ padding: space.xl, gap: space.xs }}>
        <AppText variant="label" caps color={colors.accentText} style={{ fontFamily: fonts.semibold }}>
          Pattern found
        </AppText>
        <AppText variant="title" style={{ fontSize: 22, lineHeight: 28, marginTop: 6 }}>
          {pattern.title}
        </AppText>
        <AppText variant="caption" color={colors.muted}>
          {pattern.window}
        </AppText>
      </View>

      <View style={{ paddingHorizontal: space.xl }}>
        {pattern.changes.map((c, i) => (
          <View key={c.key}>
            {i > 0 && <Divider />}
            <ChangeRow change={c} />
          </View>
        ))}
      </View>

      <View style={{ padding: space.xl, paddingTop: space.lg, gap: space.md }}>
        <AppText variant="body" style={{ lineHeight: 24 }}>
          {pattern.reading}
        </AppText>

        <Pressable
          role="button"
          aria-label="What this could mean"
          aria-expanded={open}
          onPress={() => setOpen((v) => !v)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            minHeight: 44,
            opacity: pressed ? 0.6 : 1,
          })}>
          <AppText variant="captionStrong" color={colors.ink}>
            {open ? 'Hide what this could mean' : 'What this could mean'}
          </AppText>
          <ChevronDown
            size={16}
            color={colors.ink}
            style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}
          />
        </Pressable>

        {open ? (
          <Animated.View
            entering={FadeIn.duration(duration.fast)}
            style={{ gap: space.lg }}>
            <View style={{ gap: space.sm }}>
              <AppText variant="label" caps color={colors.muted}>
                Hypothetical factors, not causes
              </AppText>
              {pattern.couldBe.map((reason) => (
                <AppText key={reason} variant="body" color={colors.ink}>
                  {reason}
                </AppText>
              ))}
            </View>

            <View style={{ gap: space.sm }}>
              <AppText variant="label" caps color={colors.muted}>
                Things to note
              </AppText>
              {pattern.suggested.map((step) => (
                <AppText key={step} variant="body" style={{ lineHeight: 22 }}>
                  {step}
                </AppText>
              ))}
            </View>
          </Animated.View>
        ) : null}

        <View style={{ marginTop: space.xs }}>
          <Divider />
        </View>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {pattern.caution}
        </AppText>
      </View>
    </Animated.View>
  );
}

/**
 * The common case, and worth saying out loud: no pattern was found. It is not a claim that
 * every reading is normal or healthy, only that none moved together enough to count.
 */
function NothingUnusual() {
  const { colors, scheme } = useTheme();
  return (
    <View
      style={{
        marginHorizontal: PAGE_X,
        marginTop: space.md,
        padding: space.xl,
        borderRadius: radius.tile,
        borderWidth: HAIRLINE,
        borderColor: scheme === 'light' ? colors.hairline : 'transparent',
        backgroundColor: colors.card,
        gap: space.sm,
      }}>
      <AppText variant="label" caps color={colors.good} style={{ fontFamily: fonts.semibold }}>
        No pattern found
      </AppText>
      <AppText variant="body" style={{ lineHeight: 23 }}>
        No readings moved together enough to count as a pattern. That is not a judgement that
        everything is normal or healthy. VitaliQ speaks up when several readings move together
        and stay there.
      </AppText>
    </View>
  );
}

const RAIL_W = 72;

function ChangeRow({ change }: { change: PatternChange }) {
  const colors = useColors();
  const away = change.direction === 'away';
  const tint = away ? colors.accent : colors.good;
  // Leading sign tells us which way to draw from the centre tick.
  const up = change.change.trimStart().startsWith('+');
  const half = RAIL_W / 2;
  const len = Math.max(3, half * change.magnitude);

  return (
    <Pressable
      role="link"
      aria-label={`${change.label} ${change.change}, ${away ? 'away from' : 'back toward'} your normal. Open details`}
      onPress={() => router.navigate({ pathname: '/metrics', params: { metric: change.key } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        minHeight: 56,
        opacity: pressed ? 0.6 : 1,
      })}>
      <AppText variant="body" style={{ flex: 1 }} numberOfLines={1}>
        {change.label}
      </AppText>

      <View style={{ width: RAIL_W, height: 10, justifyContent: 'center' }} aria-hidden>
        <View style={{ height: 2, backgroundColor: colors.track }} />
        <View
          style={{
            position: 'absolute',
            left: up ? half : half - len,
            width: len,
            height: 6,
            borderRadius: radius.bar,
            backgroundColor: tint,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: half,
            width: 1,
            height: 10,
            backgroundColor: colors.bandLine,
          }}
        />
      </View>

      <AppText
        variant="stamp"
        color={away ? colors.accentText : colors.good}
        style={{ width: 76, textAlign: 'right', fontFamily: fonts.semibold, fontSize: 13 }}>
        {change.change}
      </AppText>
    </Pressable>
  );
}
