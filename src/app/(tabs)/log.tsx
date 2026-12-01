import { BookOpen, Footprints, Moon, Zap, type LucideIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';

import { SourceBanner } from '@/components/health-ui';
import { AppText } from '@/components/ui/app-text';
import { Chip } from '@/components/ui/chip';
import { IconBadge } from '@/components/ui/icon-badge';
import { Reveal } from '@/components/ui/motion';
import { Card, Screen, ScreenHeader } from '@/components/ui/screen';
import { duration, travel } from '@/constants/motion';
import { fonts, PAGE_X, space, type Palette } from '@/constants/theme';
import { LOG_ENTRIES, LOG_FILTERS, LOG_SUMMARY, type LogCategory, type LogEntry } from '@/data/sample';
import { useColors } from '@/state/theme';

type Filter = (typeof LOG_FILTERS)[number];

/**
 * Category icon and colour, resolved against the active palette rather than fixed at import time.
 * Each category has its own glyph, so it never rests on colour alone.
 */
const toneFor = (colors: Palette): Record<LogCategory, { Icon: LucideIcon; color: string }> => ({
  sleep: { Icon: Moon, color: colors.hueSleep },
  movement: { Icon: Footprints, color: colors.hueSteps },
  study: { Icon: BookOpen, color: colors.hueBreath },
  stress: { Icon: Zap, color: colors.hueTemp },
});

const SUMMARY_TONE: Record<(typeof LOG_SUMMARY)[number]['label'], LogCategory> = {
  Active: 'movement',
  Study: 'study',
  Sleep: 'sleep',
};

const BADGE = 32;
const TIME_W = 48;

export default function LogScreen() {
  const colors = useColors();
  const tones = toneFor(colors);
  const [filter, setFilter] = useState<Filter>('All');
  const entries = useMemo(
    () => (filter === 'All' ? LOG_ENTRIES : LOG_ENTRIES.filter((e) => e.category === filter.toLowerCase())),
    [filter],
  );

  return (
    <Screen header={<ScreenHeader title="Log" />}>
      {/* The log is not built yet: these entries are written by hand in sample.ts and are the
          same for everyone. Labelled on every render, not only in sample preview, because no
          mode of this screen shows a real day. */}
      <SourceBanner
        mode="sample-preview"
        note="The entries and totals below are written for the design. VitaliQ does not record a log from your readings yet."
      />
      <Reveal index={0}>
        <Card style={{ marginHorizontal: PAGE_X, marginTop: space.xl, flexDirection: 'row', padding: space.sm, gap: 0 }}>
          {LOG_SUMMARY.map((s) => {
            const tone = tones[SUMMARY_TONE[s.label]];
            return (
              <View key={s.label} accessible accessibilityLabel={`${s.label} ${s.value}`} style={{ flex: 1, padding: space.sm, gap: space.xs }}>
                <IconBadge Icon={tone.Icon} color={tone.color} size={24} />
                <AppText variant="value" style={{ marginTop: space.xs }}>
                  {s.value}
                </AppText>
                <AppText variant="captionStrong" color={colors.muted}>
                  {s.label}
                </AppText>
              </View>
            );
          })}
        </Card>
      </Reveal>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        role="radiogroup"
        aria-label="Filter log"
        contentContainerStyle={{
          paddingHorizontal: PAGE_X,
          gap: 8,
          marginTop: space.lg,
        }}>
        {LOG_FILTERS.map((f) => (
          <Chip key={f} label={f} selected={f === filter} onPress={() => setFilter(f)} />
        ))}
      </ScrollView>

      <View style={{ marginTop: space.lg, paddingHorizontal: PAGE_X }}>
        {entries.length === 0 ? (
          <AppText variant="body" color={colors.muted} style={{ paddingVertical: space.xl }}>
            Nothing under {filter.toLowerCase()} yet today.
          </AppText>
        ) : (
          entries.map((e, i) => (
            <Reveal key={e.id} index={i} distance={travel.sm}>
              <Row entry={e} last={i === entries.length - 1} />
            </Reveal>
          ))
        )}
      </View>
    </Screen>
  );
}

/** One entry on the day's rail: time, the category badge on the rail, then title and detail. */
function Row({ entry, last }: { entry: LogEntry; last: boolean }) {
  const colors = useColors();
  const tone = toneFor(colors)[entry.category];
  return (
    <Animated.View
      layout={LinearTransition.duration(duration.base)}
      exiting={FadeOut.duration(duration.fast)}
      accessible
      accessibilityLabel={`${entry.time}. ${entry.title}. ${entry.detail}. ${entry.category}.`}
      style={{ flexDirection: 'row', gap: space.md, minHeight: 76 }}>
      <AppText variant="stamp" color={colors.muted} style={{ width: TIME_W, paddingTop: 8 }}>
        {entry.time}
      </AppText>

      <View style={{ width: BADGE, alignItems: 'center' }}>
        {!last ? (
          <View style={{ position: 'absolute', top: BADGE, bottom: 0, width: 1, backgroundColor: colors.hairline }} />
        ) : null}
        <IconBadge Icon={tone.Icon} color={tone.color} size={BADGE} />
      </View>

      <View style={{ flex: 1, paddingTop: 4, paddingBottom: space.lg }}>
        <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
          {entry.title}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: 2 }}>
          {entry.detail}
        </AppText>
      </View>
    </Animated.View>
  );
}
