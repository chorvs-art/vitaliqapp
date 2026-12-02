import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';

import { LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { SourceSheet } from '@/components/source-sheet';
import { AppText } from '@/components/ui/app-text';
import { Chip } from '@/components/ui/chip';
import { shortDay } from '@/components/ui/day-strip';
import { IconBadge } from '@/components/ui/icon-badge';
import { Reveal } from '@/components/ui/motion';
import { Card, Screen, ScreenHeader } from '@/components/ui/screen';
import { STATUS_WORD, StatusMark } from '@/components/ui/status-mark';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, space } from '@/constants/theme';
import { dayLog, filterLog, LOG_FILTERS, logDates, type LogEntry, type LogFilter } from '@/health/day-log';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

/** Today and the three completed days the engine evaluates (INTELLIGENCE_CONFIG.evaluationDays). */
const DAYS_SHOWN = 4;
const BADGE = 32;
const TIME_W = 48;

/**
 * Log: one day of what the chosen source recorded, in time order. Rebuilt from the live result
 * on every read, so a new sync (or a simulator scenario change) changes it like every other tab.
 */
export default function LogScreen() {
  const colors = useColors();
  const { mode, active } = useHealthData();
  const [filter, setFilter] = useState<LogFilter>('All');
  const [picked, setPicked] = useState<string | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);

  // Today plus the completed days the engine compares with your normal. Today itself is never
  // scored (the day is not over), so changes show up on the days before it.
  const days = useMemo(() => logDates(active.live).slice(0, DAYS_SHOWN), [active.live]);
  const today = active.live?.analysis?.today ?? null;
  // A pick from another source or an older read falls back to the default day.
  const date = picked && days.includes(picked) ? picked : undefined;
  const log = useMemo(() => dayLog(active.live, date), [active.live, date]);
  const entries = useMemo(() => (log ? filterLog(log.entries, filter) : []), [log, filter]);
  const subtitle = log ? (log.isToday ? `Today · ${shortDay(log.date)}` : shortDay(log.date)) : undefined;

  return (
    <View style={{ flex: 1 }}>
      <Screen header={<ScreenHeader title="Log" subtitle={subtitle} />}>
        <SourceBanner mode={mode} onChange={() => setSourceOpen(true)} />

        {!log || !log.entries.length ? (
          <Reveal index={0}>
            <LiveStatusCard live={active.live} />
          </Reveal>
        ) : (
          <>
            {days.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                role="radiogroup"
                aria-label="Day"
                contentContainerStyle={{ paddingHorizontal: PAGE_X, gap: 8, marginTop: space.lg }}>
                {days.map((d) => (
                  <Chip key={d} label={d === today ? 'Today' : shortDay(d)} selected={d === log.date} onPress={() => setPicked(d)} />
                ))}
              </ScrollView>
            ) : null}

            <Reveal index={0}>
              <Card style={{ marginHorizontal: PAGE_X, marginTop: space.lg, flexDirection: 'row', padding: space.sm, gap: 0 }}>
                {log.summary.map((s) => (
                  <View
                    key={s.label}
                    accessible
                    accessibilityLabel={`${s.label} ${s.value ?? 'no reading'}`}
                    style={{ flex: 1, padding: space.sm, gap: space.xs }}>
                    <IconBadge metric={s.metric} size={24} />
                    <AppText variant="value" color={s.value ? colors.ink : colors.muted} style={{ marginTop: space.xs }}>
                      {s.value ?? '—'}
                    </AppText>
                    <AppText variant="captionStrong" color={colors.muted}>
                      {s.label}
                    </AppText>
                  </View>
                ))}
              </Card>
            </Reveal>
            {log.isToday ? (
              <AppText variant="stamp" color={colors.muted} style={{ marginHorizontal: PAGE_X, marginTop: space.sm }}>
                Today is compared with your normal once the day is over.
              </AppText>
            ) : null}

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              role="radiogroup"
              aria-label="Filter log"
              contentContainerStyle={{ paddingHorizontal: PAGE_X, gap: 8, marginTop: space.lg }}>
              {LOG_FILTERS.map((f) => (
                <Chip
                  key={f}
                  label={f === 'Changes' && log.changes ? `Changes ${log.changes}` : f}
                  selected={f === filter}
                  onPress={() => setFilter(f)}
                />
              ))}
            </ScrollView>

            <View style={{ marginTop: space.lg, paddingHorizontal: PAGE_X }}>
              {entries.length === 0 ? (
                <AppText variant="body" color={colors.muted} style={{ paddingVertical: space.xl }}>
                  {filter === 'Changes'
                    ? 'Nothing moved away from your normal on this day.'
                    : `No ${filter.toLowerCase()} readings on this day.`}
                </AppText>
              ) : (
                entries.map((e, i) => (
                  <Reveal key={e.id} index={i}>
                    <Row entry={e} last={i === entries.length - 1} />
                  </Reveal>
                ))
              )}
            </View>
          </>
        )}
      </Screen>
      <SourceSheet visible={sourceOpen} onClose={() => setSourceOpen(false)} />
    </View>
  );
}

/** One reading on the day's rail: time, the metric badge on the rail, then title, value and status. */
function Row({ entry, last }: { entry: LogEntry; last: boolean }) {
  const colors = useColors();
  const statusWord = entry.status ? STATUS_WORD[entry.status] : null;
  return (
    <Animated.View
      layout={LinearTransition.duration(duration.base)}
      exiting={FadeOut.duration(duration.fast)}
      accessible
      accessibilityLabel={[entry.time, entry.title, entry.detail, entry.change ?? statusWord].filter(Boolean).join('. ')}
      style={{ flexDirection: 'row', gap: space.md, minHeight: 76 }}>
      <AppText variant="stamp" color={colors.muted} style={{ width: TIME_W, paddingTop: 8 }}>
        {entry.time}
      </AppText>

      <View style={{ width: BADGE, alignItems: 'center' }}>
        {!last ? <View style={{ position: 'absolute', top: BADGE, bottom: 0, width: 1, backgroundColor: colors.hairline }} /> : null}
        <IconBadge metric={entry.metric} size={BADGE} />
      </View>

      <View style={{ flex: 1, paddingTop: 4, paddingBottom: space.lg }}>
        <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
          {entry.title}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: 2 }}>
          {entry.detail}
        </AppText>
        {entry.status && entry.status !== 'descriptive' && entry.status !== 'not_scored' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.xs }}>
            <StatusMark status={entry.status} />
            <AppText variant="captionStrong" color={entry.change ? colors.accentText : colors.muted} style={{ flexShrink: 1 }}>
              {entry.change ?? statusWord}
            </AppText>
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}
