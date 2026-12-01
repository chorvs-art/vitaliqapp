import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';

import { SourceBanner } from '@/components/health-ui';
import { AppText } from '@/components/ui/app-text';
import { Chip } from '@/components/ui/chip';
import { Reveal } from '@/components/ui/motion';
import { Screen, ScreenHeader } from '@/components/ui/screen';
import { duration, travel } from '@/constants/motion';
import { fonts, PAGE_X, space, type Palette } from '@/constants/theme';
import { LOG_ENTRIES, LOG_FILTERS, LOG_SUMMARY, type LogCategory, type LogEntry } from '@/data/sample';
import { useColors } from '@/state/theme';

type Filter = (typeof LOG_FILTERS)[number];

/** Category colours, resolved against the active palette rather than fixed at import time. */
const toneFor = (colors: Palette): Record<LogCategory, { dot: string; text: string }> => ({
  sleep: { dot: colors.ink, text: colors.ink },
  movement: { dot: colors.good, text: colors.good },
  study: { dot: colors.muted, text: colors.muted },
  stress: { dot: colors.warn, text: colors.warn },
});

const DOT = 10;
const TIME_W = 52;
const RAIL_W = 28;

export default function LogScreen() {
  const colors = useColors();
  const [filter, setFilter] = useState<Filter>('All');
  const entries = useMemo(
    () => (filter === 'All' ? LOG_ENTRIES : LOG_ENTRIES.filter((e) => e.category === filter.toLowerCase())),
    [filter],
  );

  return (
    <Screen header={<ScreenHeader title="Log" subtitle="A day of entries, shown as the design intends it." />}>
      {/* The log is not built yet: these entries are written by hand in sample.ts and are the
          same for everyone. Labelled on every render, not only in sample preview, because no
          mode of this screen shows a real day. */}
      <SourceBanner
        mode="sample-preview"
        note="The entries and totals below are written for the design. Vitaliq does not record a log from your readings yet."
      />
      <Reveal
        index={0}
        style={{
          flexDirection: 'row',
          paddingHorizontal: PAGE_X,
          marginTop: space.xxl,
          gap: space.xxl,
        }}>
        {LOG_SUMMARY.map((s) => (
          <View key={s.label} accessible accessibilityLabel={`${s.label} ${s.value}`}>
            <AppText variant="value">{s.value}</AppText>
            <AppText variant="label" caps color={colors.muted} style={{ fontSize: 11, marginTop: 4 }}>
              {s.label}
            </AppText>
          </View>
        ))}
      </Reveal>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        role="radiogroup"
        aria-label="Filter log"
        contentContainerStyle={{
          paddingHorizontal: PAGE_X,
          gap: 8,
          marginTop: space.xl,
        }}>
        {LOG_FILTERS.map((f) => (
          <Chip key={f} label={f} selected={f === filter} onPress={() => setFilter(f)} />
        ))}
      </ScrollView>

      <View style={{ marginTop: space.xl, paddingHorizontal: PAGE_X }}>
        {entries.length === 0 ? (
          <AppText variant="body" color={colors.muted} style={{ paddingVertical: space.xl }}>
            Nothing under {filter.toLowerCase()} yet today.
          </AppText>
        ) : (
          entries.map((e, i) => (
            <Reveal key={e.id} index={i} distance={travel.sm}>
              <Row entry={e} first={i === 0} last={i === entries.length - 1} />
            </Reveal>
          ))
        )}
      </View>
    </Screen>
  );
}

function Row({ entry, first, last }: { entry: LogEntry; first: boolean; last: boolean }) {
  const colors = useColors();
  const tone = toneFor(colors)[entry.category];
  return (
    <Animated.View
      layout={LinearTransition.duration(duration.base)}
      exiting={FadeOut.duration(duration.fast)}
      accessible
      accessibilityLabel={`${entry.time}. ${entry.title}. ${entry.detail}. ${entry.category}.`}
      style={{ flexDirection: 'row', minHeight: 92 }}>
      <AppText variant="caption" color={colors.muted} style={{ width: TIME_W, paddingTop: 2 }}>
        {entry.time}
      </AppText>

      <View style={{ width: RAIL_W, alignItems: 'center' }}>
        <View
          style={{
            position: 'absolute',
            top: first ? DOT : 0,
            bottom: last ? undefined : 0,
            height: last ? DOT : undefined,
            width: 1,
            backgroundColor: colors.hairline,
          }}
        />
        <View
          style={{
            marginTop: 5,
            width: DOT,
            height: DOT,
            borderRadius: DOT / 2,
            backgroundColor: tone.dot,
          }}
        />
      </View>

      <View style={{ flex: 1, paddingBottom: space.xl }}>
        <AppText variant="heading" style={{ fontFamily: fonts.medium }}>
          {entry.title}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: 4 }}>
          {entry.detail}
        </AppText>
        <AppText variant="label" caps color={tone.text} style={{ fontSize: 11, marginTop: 6 }}>
          {entry.category}
        </AppText>
      </View>
    </Animated.View>
  );
}
