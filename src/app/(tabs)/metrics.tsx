import { useLocalSearchParams } from 'expo-router';
import { X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountHistory } from '@/components/account-results';
import { LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { BandLine, DayBars, DivergingBars, StageBar, TodaySeries } from '@/components/metric-charts';
import { MetricTile, TileGrid } from '@/components/metric-tile';
import { latestZ, streamStatus } from '@/components/overview-model';
import { SafetyNote } from '@/components/safety-note';
import { AppText } from '@/components/ui/app-text';
import { BaselineGauge } from '@/components/ui/baseline-gauge';
import { DayStrip, shortDay } from '@/components/ui/day-strip';
import { Disclosure } from '@/components/ui/disclosure';
import { IconBadge, metricHue } from '@/components/ui/icon-badge';
import { Reveal } from '@/components/ui/motion';
import { Divider, Screen, ScreenHeader, SectionLabel } from '@/components/ui/screen';
import { Sparkline } from '@/components/ui/sparkline';
import { STATUS_WORD } from '@/components/ui/status-mark';
import { PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { metricRows, type MetricRowModel } from '@/health/dashboard';
import { duration } from '@/health/day-log';
import { INTELLIGENCE_CONFIG } from '@/health/intelligence/config';
import type { MeasurementBasis, StreamAnalysis } from '@/health/intelligence/types';
import { chartKind, dayPoints, hasToday, lastNightStages, recordToday, todaySeries, usualBand } from '@/health/metric-analytics';
import { activeAnalysis, type ActiveHealth, type LiveResult } from '@/health/pipeline';
import { friendlyDate, persistenceText, valueText } from '@/health/interpretation/interpret';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

/** The engine's own outlier threshold, drawn as the "usual" band on every live gauge. */
const Z_BAND = INTELLIGENCE_CONFIG.modifiedZThreshold;
/** Gauge ends: a little past the threshold, so the band and anything beyond it are both visible. */
const Z_RANGE = [-(Z_BAND + 1.5), Z_BAND + 1.5] as const;

/** The Task 03 streams of whichever source is selected, keyed so a source change remounts. */
export default function MetricsScreen() {
  const { mode, active } = useHealthData();
  return <HealthMetrics key={mode} active={active} />;
}

const EVAL_LABEL = { deviation: 'Different from usual', within_baseline: 'Close to usual', missing: 'No reading', not_scored: 'Not compared' } as const;

function HealthMetrics({ active }: { active: ActiveHealth }) {
  const colors = useColors();
  const params = useLocalSearchParams<{ metric?: string }>();
  const [picked, setPicked] = useState<string | null>(params.metric ?? null);
  // Health and the sample pattern card link here with ?metric=...: a new link opens that metric.
  const [followed, setFollowed] = useState(params.metric);
  if (params.metric !== followed) {
    setFollowed(params.metric);
    if (params.metric) setPicked(params.metric);
  }
  const analysis = activeAnalysis(active);
  const rows = analysis ? metricRows(analysis) : [];
  const streamOf = (id: string) => analysis?.streams.find((x) => x.stream.id === id) ?? null;
  const a = picked ? streamOf(picked) : null;
  const row = rows.find((r) => r.streamId === picked) ?? null;

  // Keep today's running values as they arrive, so the Today chart can draw the day's curve.
  useEffect(() => {
    for (const s of analysis?.streams ?? []) recordToday(active.live, s);
  }, [active.live, analysis]);

  return (
    <Screen header={<ScreenHeader title="Metrics" />}>
      <SourceBanner mode={active.mode} />
      {!analysis || active.live?.phase !== 'ready' ? <LiveStatusCard live={active.live} /> : null}
      {rows.length ? (
        <Reveal index={0} style={{ marginTop: space.xl }}>
          <TileGrid label="Measurements">
            {rows.map((r) => {
              const s = streamOf(r.streamId);
              const status = s ? streamStatus(s) : null;
              return (
                <MetricTile
                  key={r.streamId}
                  metric={r.metric}
                  name={r.label}
                  value={r.latest?.text ?? null}
                  date={r.latest?.date}
                  status={status}
                  visual={s ? <StreamVisual a={s} row={r} /> : null}
                  selected={r.streamId === picked}
                  onPress={() => setPicked(r.streamId)}
                  accessibilityLabel={`${r.label}: ${r.latest ? `${r.latest.text} on ${r.latest.date}` : 'no value'}.${status ? ` ${STATUS_WORD[status]}.` : ''} ${r.baselineText}.`}
                />
              );
            })}
          </TileGrid>
        </Reveal>
      ) : analysis ? (
        <AppText variant="caption" color={colors.muted} style={{ marginHorizontal: PAGE_X, marginTop: space.xl, lineHeight: 19 }}>
          No eligible measurements. Nothing is shown in their place.
        </AppText>
      ) : null}
      <StreamSheet a={a} row={row} live={active.live} onClose={() => setPicked(null)} />
      {active.mode === 'phone' ? (
        <Reveal index={2}>
          <AccountHistory />
        </Reveal>
      ) : null}
      <SafetyNote />
    </Screen>
  );
}

/** A tile's mini-visual: the baseline gauge when the latest day was scored, else the trend, else an empty track. */
function StreamVisual({ a, row, wide = false }: { a: StreamAnalysis; row: MetricRowModel; wide?: boolean }) {
  const colors = useColors();
  const hue = metricHue(colors, row.metric);
  const z = latestZ(a);
  if (z !== null) {
    return <BaselineGauge value={z} range={Z_RANGE} band={[-Z_BAND, Z_BAND]} center={0} color={hue} startLabel="Below" endLabel="Above" />;
  }
  if (row.trend.length >= 2) return <Sparkline values={row.trend} color={hue} height={wide ? 40 : 30} fill />;
  return <BaselineGauge value={null} range={[0, 1]} band={[0, 0]} color={hue} startLabel=" " endLabel=" " />;
}

/** Values in each chart's own words: hours of sleep, whole steps, the unit everywhere else. */
function fmtFor(basis: MeasurementBasis): (v: number) => string {
  if (basis === 'sleep_session_min' || basis === 'sleep_asleep_min') return duration;
  if (basis === 'daily_steps') return (v) => Math.round(v).toLocaleString();
  if (basis === 'hr_series') return (v) => `${Math.round(v)}`;
  return (v) => valueText(basis, v, true);
}

/** A tapped tile opens here: value and gauge first, then today, then the charts for its type, every statistic one tap down. */
function StreamSheet({
  a,
  row,
  live,
  onClose,
}: {
  a: StreamAnalysis | null;
  row: MetricRowModel | null;
  live: LiveResult | null;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!(a && row)} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable aria-label="Close" onPress={onClose} style={{ flex: 1, minHeight: 48, backgroundColor: colors.scrim }} />
      {a && row ? (
        <View
          style={{
            maxHeight: '92%',
            backgroundColor: colors.card,
            borderTopLeftRadius: radius.sheet,
            borderTopRightRadius: radius.sheet,
          }}>
          <View style={{ paddingHorizontal: PAGE_X, paddingTop: space.xl }}>
            <SheetHeader metric={row.metric} title={row.label} onClose={onClose} />
          </View>
          <ScrollView
            contentContainerStyle={{ paddingHorizontal: PAGE_X, paddingTop: space.md, paddingBottom: insets.bottom + space.xl, gap: space.md }}>
            <StreamBody a={a} row={row} live={live} />
          </ScrollView>
        </View>
      ) : null}
    </Modal>
  );
}

function StreamBody({ a, row, live }: { a: StreamAnalysis; row: MetricRowModel; live: LiveResult | null }) {
  const colors = useColors();
  const hue = metricHue(colors, row.metric);
  const basis = a.stream.basis;
  const fmt = fmtFor(basis);
  const points = dayPoints(a);
  const today = hasToday(basis) ? todaySeries(live, a) : null;
  const night = lastNightStages(live, a);
  const kind = chartKind(basis);
  const usual = basis === 'hr_series' ? null : a.baseline.median;
  return (
    <>
      <AppText variant="stamp" color={colors.muted}>
        {row.sourceText}
      </AppText>
      <View style={{ gap: 2 }}>
        <AppText variant="metric">{row.latest ? row.latest.text : 'No value'}</AppText>
        {row.latest ? (
          <AppText variant="stamp" color={colors.muted}>
            Most recent day with a reading: {friendlyDate(row.latest.date)}
          </AppText>
        ) : null}
      </View>
      <StreamVisual a={a} row={row} wide />
      <AppText variant="body">{row.baselineText}</AppText>

      {today ? (
        <View style={{ gap: space.sm, marginTop: space.md }}>
          <SectionLabel>Today</SectionLabel>
          {today.length ? (
            <TodaySeries
              points={today}
              color={hue}
              cumulative={basis === 'daily_steps'}
              fmt={basis === 'hr_series' ? (v) => `${Math.round(v)} bpm` : fmt}
              unit={basis === 'hr_series' ? 'Heart rate' : 'Steps'}
            />
          ) : (
            <AppText variant="caption" color={colors.muted}>
              No readings yet today.
            </AppText>
          )}
        </View>
      ) : null}

      {night ? (
        <View style={{ gap: space.sm, marginTop: space.md }}>
          <SectionLabel>{`Night of ${friendlyDate(night.date)}`}</SectionLabel>
          <StageBar stages={night.stages} fmt={duration} color={hue} />
        </View>
      ) : null}

      {points.some((p) => p.value !== null) ? (
        <View style={{ gap: space.sm, marginTop: space.md }}>
          <SectionLabel>{basis === 'hr_series' ? 'Samples per day' : `Last ${points.length} days`}</SectionLabel>
          {kind === 'band-line' ? (
            <BandLine points={points} band={usualBand(a)} color={hue} fmt={fmt} unit={row.label} />
          ) : kind === 'diverging' ? (
            <DivergingBars points={points} color={hue} fmt={fmt} />
          ) : (
            <DayBars
              points={points}
              usual={usual}
              color={hue}
              fmt={fmt}
              today={live?.analysis?.today}
              unit={basis === 'hr_series' ? 'Heart rate samples' : row.label}
            />
          )}
        </View>
      ) : null}

      {a.stream.baselineEligible && a.evaluation.length ? (
        <View style={{ gap: space.sm, marginTop: space.md }}>
          <SectionLabel>Compared with your usual</SectionLabel>
          <DayStrip
            days={a.evaluation.map((e) => ({
              key: e.date,
              label: shortDay(e.date),
              spoken: e.date,
              value: e.observed === null ? null : valueText(a.stream.basis, e.observed),
              status: e.status,
            }))}
          />
        </View>
      ) : null}
      <Disclosure label="Details" accessibilityLabel={{ closed: 'Show your usual and day-by-day details', open: 'Hide details' }}>
        <View style={{ gap: 4 }}>
          <SectionLabel>Your usual</SectionLabel>
          <AppText variant="body" style={{ lineHeight: 22 }}>
            {row.baselineText}
          </AppText>
          {a.baseline.mad !== null && a.baseline.status === 'baseline_ready' ? (
            <AppText variant="caption" color={colors.muted}>
              Usual day-to-day swing: {valueText(a.stream.basis, a.baseline.mad, true)}
            </AppText>
          ) : null}
          <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
            Based on {friendlyDate(a.baseline.window.start)} to {friendlyDate(a.baseline.window.end)}
            {a.baseline.reason ? `. ${a.baseline.reason}` : ''}
          </AppText>
        </View>
        {a.stream.baselineEligible ? (
          <View style={{ marginTop: space.md }}>
            <SectionLabel>The last few days</SectionLabel>
            {a.evaluation.map((e) => (
              <View key={e.date}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md, minHeight: 44, alignItems: 'center' }}>
                  <AppText variant="caption" color={colors.muted}>
                    {friendlyDate(e.date)}
                  </AppText>
                  <AppText
                    variant="captionStrong"
                    color={e.status === 'deviation' ? colors.accentText : colors.ink}
                    style={{ flexShrink: 1, textAlign: 'right' }}>
                    {e.observed === null ? EVAL_LABEL[e.status] : `${valueText(a.stream.basis, e.observed)} · ${EVAL_LABEL[e.status]}`}
                  </AppText>
                </View>
                <Divider />
              </View>
            ))}
            <AppText variant="caption" color={colors.muted} style={{ marginTop: space.md, lineHeight: 19 }}>
              {persistenceText(a.persistence)}
            </AppText>
          </View>
        ) : null}
        <AppText variant="caption" color={colors.muted} style={{ marginTop: space.md, lineHeight: 19 }}>
          {a.stream.days.length} days with records in the window. Days without records are left out, never filled in.
        </AppText>
      </Disclosure>
    </>
  );
}

/** Badge, title and the close control. */
function SheetHeader({ metric, title, onClose }: { metric: MetricRowModel['metric']; title: string; onClose: () => void }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <IconBadge metric={metric} />
      <AppText variant="title" role="heading" aria-level={1} style={{ flex: 1, fontSize: 22, lineHeight: 28 }}>
        {title}
      </AppText>
      <Pressable
        role="button"
        aria-label="Close"
        onPress={onClose}
        style={({ pressed }) => ({
          width: TOUCH,
          height: TOUCH,
          marginRight: -10,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.6 : 1,
        })}>
        <X size={20} color={colors.ink} />
      </Pressable>
    </View>
  );
}
