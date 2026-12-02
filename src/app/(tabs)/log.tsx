import { CalendarDays } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';

import { LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { LogDateSheet } from '@/components/log-date-sheet';
import { SourceSheet } from '@/components/source-sheet';
import { AppText } from '@/components/ui/app-text';
import { Chip } from '@/components/ui/chip';
import { shortDay } from '@/components/ui/day-strip';
import { IconBadge } from '@/components/ui/icon-badge';
import { Reveal } from '@/components/ui/motion';
import { Screen, ScreenHeader } from '@/components/ui/screen';
import { STATUS_WORD, StatusMark } from '@/components/ui/status-mark';
import { duration } from '@/constants/motion';
import { fonts, HAIRLINE, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { dayLog, logDates, rangeLog, rangeStart, type LogEntry, type RangeAverage } from '@/health/day-log';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

const BADGE = 32;
const TIME_W = 48;

/** What the Log shows: one day's timeline, or the average over a span of days. */
type View_ =
  | { kind: 'today' }
  | { kind: 'last'; days: 7 | 30 }
  | { kind: 'day'; date: string }
  | { kind: 'range'; from: string; to: string };

const PRESETS: { label: string; view: View_ }[] = [
  { label: 'Today', view: { kind: 'today' } },
  { label: 'Last 7 days', view: { kind: 'last', days: 7 } },
  { label: 'Last month', view: { kind: 'last', days: 30 } },
];

const same = (a: View_, b: View_) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Log: what the chosen source recorded. A single day reads as a timeline; a span of days reads
 * as the average of each reading. Rebuilt from the live result on every read, so a new sync or a
 * simulator scenario change shows up here like on every other tab.
 */
export default function LogScreen() {
  const colors = useColors();
  const { mode, active } = useHealthData();
  const [view, setView] = useState<View_>({ kind: 'today' });
  const [sourceOpen, setSourceOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const today = active.live?.analysis?.today ?? null;
  const dates = useMemo(() => logDates(active.live), [active.live]);
  const withData = useMemo(() => new Set(dates), [dates]);
  const first = dates.length ? dates[dates.length - 1] : today;

  const day = view.kind === 'today' ? today : view.kind === 'day' ? view.date : null;
  const span =
    view.kind === 'last' && today
      ? { from: rangeStart(today, view.days), to: today }
      : view.kind === 'range'
        ? { from: view.from, to: view.to }
        : null;

  const log = useMemo(() => (day ? dayLog(active.live, day) : null), [active.live, day]);
  const from = span?.from ?? null;
  const to = span?.to ?? null;
  const avg = useMemo(() => (from && to ? rangeLog(active.live, from, to) : null), [active.live, from, to]);

  const custom = view.kind === 'day' || view.kind === 'range';
  const customLabel =
    view.kind === 'day' ? shortDay(view.date) : view.kind === 'range' ? `${shortDay(view.from)} – ${shortDay(view.to)}` : 'Pick dates';

  const greeting =
    view.kind === 'today'
      ? "Hi! Here's your log for today."
      : view.kind === 'last'
        ? `Hi! Here's your average for the last ${view.days === 7 ? '7 days' : 'month'}.`
        : view.kind === 'day'
          ? `Hi! Here's your log for ${shortDay(view.date)}.`
          : `Hi! Here's your average from ${shortDay(view.from)} to ${shortDay(view.to)}.`;

  const ready = !!active.live?.read && !!active.live.analysis;

  return (
    <View style={{ flex: 1 }}>
      <Screen header={<ScreenHeader title="Log" />}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          role="radiogroup"
          aria-label="Range"
          contentContainerStyle={{ paddingHorizontal: PAGE_X, gap: 8, marginTop: space.sm }}>
          {PRESETS.map((p) => (
            <Chip key={p.label} label={p.label} selected={same(view, p.view)} onPress={() => setView(p.view)} />
          ))}
          <Pressable
            role="radio"
            aria-checked={custom}
            aria-label={custom ? `Dates: ${customLabel}. Change` : 'Pick a date or a range'}
            disabled={!ready}
            onPress={() => setPickerOpen(true)}
            style={{ minHeight: TOUCH, justifyContent: 'center' }}>
            {({ pressed }) => (
              <View
                style={{
                  height: 34,
                  paddingHorizontal: space.md,
                  borderRadius: radius.pill,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: custom ? colors.accentSoft : 'transparent',
                  borderWidth: HAIRLINE,
                  borderColor: custom ? colors.accent : colors.outline,
                  opacity: !ready ? 0.4 : pressed ? 0.7 : 1,
                }}>
                <CalendarDays size={16} color={custom ? colors.accentText : colors.muted} />
                <AppText variant="captionStrong" color={custom ? colors.accentText : colors.muted}>
                  {customLabel}
                </AppText>
              </View>
            )}
          </Pressable>
        </ScrollView>

        <AppText variant="title" style={{ marginHorizontal: PAGE_X, marginTop: space.lg }}>
          {greeting}
        </AppText>

        <SourceBanner mode={mode} onChange={() => setSourceOpen(true)} />

        {!ready ? (
          <Reveal index={0}>
            <LiveStatusCard live={active.live} />
          </Reveal>
        ) : span ? (
          <View style={{ marginTop: space.lg, paddingHorizontal: PAGE_X }}>
            {avg && avg.averages.length ? (
              <>
                <AppText variant="captionStrong" color={colors.muted} style={{ marginBottom: space.md }}>
                  {`${avg.daysWithData} ${avg.daysWithData === 1 ? 'day' : 'days'} with readings`}
                  {avg.changes ? ` · ${avg.changes} away from your normal` : ''}
                </AppText>
                {avg.averages.map((a, i) => (
                  <Reveal key={a.id} index={i}>
                    <AverageRow item={a} last={i === avg.averages.length - 1} />
                  </Reveal>
                ))}
              </>
            ) : (
              <Empty text="No readings in these days." />
            )}
          </View>
        ) : (
          <View style={{ marginTop: space.lg, paddingHorizontal: PAGE_X }}>
            {log && log.entries.length ? (
              <>
                {log.isToday ? (
                  <AppText variant="stamp" color={colors.muted} style={{ marginBottom: space.md }}>
                    Today is compared with your normal once the day is over.
                  </AppText>
                ) : null}
                {log.entries.map((e, i) => (
                  <Reveal key={e.id} index={i}>
                    <Row entry={e} last={i === log.entries.length - 1} />
                  </Reveal>
                ))}
              </>
            ) : (
              <Empty text={view.kind === 'today' ? 'Nothing recorded yet today.' : 'No readings on this day.'} />
            )}
          </View>
        )}
      </Screen>
      <SourceSheet visible={sourceOpen} onClose={() => setSourceOpen(false)} />
      {today && first ? (
        <LogDateSheet
          visible={pickerOpen}
          onClose={() => setPickerOpen(false)}
          first={first}
          today={today}
          withData={withData}
          onPickDay={(date) => setView(date === today ? { kind: 'today' } : { kind: 'day', date })}
          onPickRange={(from, to) => setView(from === to ? { kind: 'day', date: from } : { kind: 'range', from, to })}
        />
      ) : null}
    </View>
  );
}

function Empty({ text }: { text: string }) {
  const colors = useColors();
  return (
    <AppText variant="body" color={colors.muted} style={{ paddingVertical: space.xl }}>
      {text}
    </AppText>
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

/** One averaged reading: badge, name, the average, its range and how many days it covers. */
function AverageRow({ item, last }: { item: RangeAverage; last: boolean }) {
  const colors = useColors();
  const span = item.low === item.high ? item.low : `${item.low} – ${item.high}`;
  const changes = item.changes ? `${item.changes} ${item.changes === 1 ? 'day' : 'days'} away from your normal` : null;
  return (
    <View
      accessible
      accessibilityLabel={[item.title, `average ${item.value}`, `range ${span}`, `${item.days} days`, changes].filter(Boolean).join('. ')}
      style={{ flexDirection: 'row', gap: space.md, minHeight: 76 }}>
      <View style={{ width: BADGE, alignItems: 'center' }}>
        {!last ? <View style={{ position: 'absolute', top: BADGE, bottom: 0, width: 1, backgroundColor: colors.hairline }} /> : null}
        <IconBadge metric={item.metric} size={BADGE} />
      </View>
      <View style={{ flex: 1, paddingTop: 4, paddingBottom: space.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm }}>
          <AppText variant="bodyStrong" style={{ flex: 1, fontFamily: fonts.semibold }}>
            {item.title}
          </AppText>
          <AppText variant="bodyStrong">{item.value}</AppText>
        </View>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: 2 }}>
          {`Average of ${item.days} ${item.days === 1 ? 'day' : 'days'} · ${span}`}
        </AppText>
        {changes ? (
          <AppText variant="captionStrong" color={colors.accentText} style={{ marginTop: space.xs }}>
            {changes}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}
