import { useLocalSearchParams } from 'expo-router';
import { ChevronUp } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LayoutChangeEvent, Pressable, View, type ScrollViewInstance } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { AccountHistory } from '@/components/account-results';
import { LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { MetricTile, TileGrid } from '@/components/metric-tile';
import { latestZ, streamStatus } from '@/components/overview-model';
import { ReliabilityNote, SafetyNote } from '@/components/safety-note';
import { AppText } from '@/components/ui/app-text';
import { BaselineGauge } from '@/components/ui/baseline-gauge';
import { DayStrip, shortDay } from '@/components/ui/day-strip';
import { Disclosure } from '@/components/ui/disclosure';
import { IconBadge, metricHue } from '@/components/ui/icon-badge';
import { Reveal } from '@/components/ui/motion';
import { Card, Divider, Screen, ScreenHeader, SectionLabel } from '@/components/ui/screen';
import { Sparkline } from '@/components/ui/sparkline';
import { STATUS_WORD } from '@/components/ui/status-mark';
import { fonts, PAGE_X, PAGE_X_GRID, radius, space, TOUCH } from '@/constants/theme';
import { METRIC_DETAIL, METRIC_ORDER, type MetricDetail, type MetricKey, type Range } from '@/data/sample';
import { metricRows, type MetricRowModel } from '@/health/dashboard';
import { INTELLIGENCE_CONFIG } from '@/health/intelligence/config';
import type { StreamAnalysis } from '@/health/intelligence/types';
import { activeAnalysis, type ActiveHealth } from '@/health/pipeline';
import { valueText } from '@/health/interpretation/interpret';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

const RANGES: Range[] = ['7D', '30D', '90D'];
const CHART_H = 220;
const GUTTER = 56;
/** The engine's own outlier threshold, drawn as the "usual" band on every live gauge. */
const Z_BAND = INTELLIGENCE_CONFIG.modifiedZThreshold;
/** Gauge ends: a little past the threshold, so the band and anything beyond it are both visible. */
const Z_RANGE = [-(Z_BAND + 1.5), Z_BAND + 1.5] as const;

/** Live and engine-demo show the real Task 03 streams; only sample preview shows the sample design. */
export default function MetricsScreen() {
  const { mode, active } = useHealthData();
  if (mode !== 'sample-preview') return <HealthMetrics key={mode} active={active} />;
  return <SampleMetrics />;
}

const EVAL_LABEL = { deviation: 'Deviation', within_baseline: 'Within baseline', missing: 'No observation', not_scored: 'Not scored' } as const;

/**
 * The grid, and the selected tile's detail below it on the same screen. Tapping a tile (or arriving
 * from a Health link with `?metric=`) scrolls to the detail; the detail's "All metrics" control
 * scrolls back to the grid.
 */
function useGridSelection(linked: string | undefined) {
  const scroll = useRef<ScrollViewInstance>(null);
  const animated = !useReducedMotion();
  const detailY = useRef(0);
  const wantScroll = useRef(false);
  const [picked, setPicked] = useState<string | null>(linked ?? null);

  // Health and the sample pattern card link here with ?metric=… Follow a new link during render.
  const [followed, setFollowed] = useState(linked);
  if (linked !== followed) {
    setFollowed(linked);
    if (linked) setPicked(linked);
  }
  useEffect(() => {
    if (!followed) return;
    wantScroll.current = true;
    if (detailY.current > 0) scroll.current?.scrollTo({ y: detailY.current, animated });
  }, [followed, animated]);

  return {
    scroll,
    picked,
    select: (id: string) => {
      wantScroll.current = true;
      setPicked(id);
    },
    onDetailLayout: (e: LayoutChangeEvent) => {
      detailY.current = Math.max(0, e.nativeEvent.layout.y - space.lg);
      if (wantScroll.current) {
        wantScroll.current = false;
        scroll.current?.scrollTo({ y: detailY.current, animated });
      }
    },
    toGrid: () => scroll.current?.scrollTo({ y: 0, animated }),
  };
}

function HealthMetrics({ active }: { active: ActiveHealth }) {
  const colors = useColors();
  const params = useLocalSearchParams<{ metric?: string }>();
  const { scroll, picked, select, onDetailLayout, toGrid } = useGridSelection(params.metric);
  const analysis = activeAnalysis(active);
  const rows = analysis ? metricRows(analysis) : [];
  const streamId = rows.some((r) => r.streamId === picked) ? picked : (rows[0]?.streamId ?? null);
  const streamOf = (id: string) => analysis?.streams.find((x) => x.stream.id === id) ?? null;
  const a = streamId ? streamOf(streamId) : null;
  const row = rows.find((r) => r.streamId === streamId) ?? null;
  return (
    <Screen scrollRef={scroll} header={<ScreenHeader title="Metrics" />}>
      <SourceBanner mode={active.mode} />
      {active.mode === 'live' && (!analysis || active.live?.phase !== 'ready') ? <LiveStatusCard live={active.live} /> : null}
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
                  selected={r.streamId === streamId}
                  onPress={() => select(r.streamId)}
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
      {a && row ? (
        <View key={row.streamId} onLayout={onDetailLayout}>
          <Reveal index={1}>
            <StreamDetail a={a} row={row} onBack={toGrid} />
          </Reveal>
        </View>
      ) : null}
      {active.mode === 'live' ? (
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

/** The selected stream: value and gauge first, the last days at a glance, every statistic one tap down. */
function StreamDetail({ a, row, onBack }: { a: StreamAnalysis; row: MetricRowModel; onBack: () => void }) {
  const colors = useColors();
  return (
    <Card style={{ marginHorizontal: PAGE_X_GRID, marginTop: space.xl, padding: space.xl, gap: space.md }}>
      <DetailHeader metric={row.metric} title={row.label} onBack={onBack} />
      <AppText variant="stamp" color={colors.muted}>
        {row.sourceText}
      </AppText>
      <View style={{ gap: 2 }}>
        <AppText variant="metric">{row.latest ? row.latest.text : 'No value'}</AppText>
        {row.latest ? (
          <AppText variant="stamp" color={colors.muted}>
            Most recent day with a value: {row.latest.date}
          </AppText>
        ) : null}
      </View>
      <StreamVisual a={a} row={row} wide />
      <AppText variant="body">{row.baselineText}</AppText>
      {a.stream.baselineEligible && a.evaluation.length ? (
        <DayStrip
          days={a.evaluation.map((e) => ({
            key: e.date,
            label: shortDay(e.date),
            spoken: e.date,
            value: e.observed === null ? null : valueText(a.stream.basis, e.observed),
            status: e.status,
          }))}
        />
      ) : null}
      <Disclosure label="Details" accessibilityLabel={{ closed: 'Show baseline and day-by-day details', open: 'Hide details' }}>
        <View style={{ gap: 4 }}>
          <SectionLabel>Personal baseline</SectionLabel>
          <AppText variant="body" style={{ lineHeight: 22 }}>
            {row.baselineText}
          </AppText>
          {a.baseline.mad !== null && a.baseline.status === 'baseline_ready' ? (
            <AppText variant="caption" color={colors.muted}>
              Median absolute deviation {valueText(a.stream.basis, a.baseline.mad)}
            </AppText>
          ) : null}
          <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
            Baseline window {a.baseline.window.start} to {a.baseline.window.end}
            {a.baseline.reason ? `. ${a.baseline.reason}` : ''}
          </AppText>
        </View>
        {a.stream.baselineEligible ? (
          <View style={{ marginTop: space.md }}>
            <SectionLabel>Last completed days</SectionLabel>
            {a.evaluation.map((e) => (
              <View key={e.date}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md, minHeight: 44, alignItems: 'center' }}>
                  <AppText variant="caption" color={colors.muted}>
                    {e.date}
                  </AppText>
                  <AppText variant="captionStrong" color={e.status === 'deviation' ? colors.accentText : colors.ink} style={{ flexShrink: 1, textAlign: 'right' }}>
                    {e.observed === null ? EVAL_LABEL[e.status] : `${valueText(a.stream.basis, e.observed)} · ${EVAL_LABEL[e.status]}`}
                    {e.modifiedZ === null ? '' : ` · modified Z ${e.modifiedZ.toFixed(2)}`}
                  </AppText>
                </View>
                <Divider />
              </View>
            ))}
            <AppText variant="caption" color={colors.muted} style={{ marginTop: space.md, lineHeight: 19 }}>
              {a.persistence.explanation}
            </AppText>
          </View>
        ) : null}
        <AppText variant="caption" color={colors.muted} style={{ marginTop: space.md, lineHeight: 19 }}>
          {a.stream.days.length} days with records in the window. Days without records are left out, never filled in.
        </AppText>
      </Disclosure>
    </Card>
  );
}

/** Badge, title and the way back up to the grid. */
function DetailHeader({ metric, title, onBack }: { metric: MetricRowModel['metric'] | MetricKey; title: string; onBack: () => void }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <IconBadge metric={metric} />
      <AppText variant="title" role="heading" aria-level={2} style={{ flex: 1, fontSize: 22, lineHeight: 28 }}>
        {title}
      </AppText>
      <Pressable
        role="button"
        aria-label="Back to all metrics"
        onPress={onBack}
        style={({ pressed }) => ({
          minWidth: TOUCH,
          minHeight: TOUCH,
          marginRight: -space.sm,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 2,
          opacity: pressed ? 0.6 : 1,
        })}>
        <AppText variant="captionStrong" color={colors.link}>
          All
        </AppText>
        <ChevronUp size={16} color={colors.link} />
      </Pressable>
    </View>
  );
}

function SampleMetrics() {
  const colors = useColors();
  const { mode } = useHealthData();
  const params = useLocalSearchParams<{ metric?: string }>();
  const fromLink = (p?: string): MetricKey | null => (p && p in METRIC_DETAIL ? (p as MetricKey) : null);
  const { scroll, picked, select, onDetailLayout, toGrid } = useGridSelection(fromLink(params.metric) ?? undefined);
  const metric: MetricKey = fromLink(picked ?? undefined) ?? 'sleep';
  const [range, setRange] = useState<Range>('7D');

  const detail = METRIC_DETAIL[metric];
  const series = detail.series[range];
  const stats = useMemo(() => {
    const sum = series.reduce((a, b) => a + b, 0);
    return {
      average: detail.format(sum / series.length),
      low: detail.format(Math.min(...series)),
      high: detail.format(Math.max(...series)),
    };
  }, [series, detail]);

  return (
    <Screen scrollRef={scroll} header={<ScreenHeader title="Metrics" />}>
      <SourceBanner mode={mode} />
      <Reveal index={0} style={{ marginTop: space.xl }}>
        <TileGrid label="Metrics">
          {METRIC_ORDER.map((key) => (
            <SampleTile key={key} detail={METRIC_DETAIL[key]} selected={key === metric} onPress={() => select(key)} />
          ))}
        </TileGrid>
      </Reveal>

      <View key={metric} onLayout={onDetailLayout}>
        <Reveal index={1}>
          <Card style={{ marginHorizontal: PAGE_X_GRID, marginTop: space.xl, padding: space.xl, gap: space.lg }}>
            <DetailHeader metric={metric} title={detail.label} onBack={toGrid} />
            <View style={{ gap: 4 }}>
              <AppText variant="caption" color={colors.muted}>
                {detail.caption}
              </AppText>
              <AppText variant="hero" accessibilityRole="header">
                {detail.hero}
              </AppText>
              <AppText variant="caption" color={colors.muted}>
                Your normal is {detail.format(detail.baseline.value)}, learned from {detail.baseline.learnedFrom}.
              </AppText>
            </View>
            <RangeSwitch value={range} onChange={setRange} />
            <BarChart key={`${metric}-${range}`} detail={detail} series={series} range={range} average={stats.average} />
            <StatStrip stats={stats} />
            <ReliabilityNote reliability={detail.reliability} source={detail.source} />
            <Disclosure label="What moves it" accessibilityLabel={{ closed: 'Show what moves it', open: 'Hide what moves it' }}>
              {detail.factors.map((f) => (
                <View key={f.label}>
                  <View
                    style={{
                      minHeight: 52,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: space.md,
                    }}>
                    <AppText variant="body" color={colors.ink} style={{ flex: 1 }}>
                      {f.label}
                    </AppText>
                    <AppText variant="captionStrong" color={f.tone === 'bad' ? colors.accentText : colors.good}>
                      {f.effect}
                    </AppText>
                  </View>
                  <Divider />
                </View>
              ))}
            </Disclosure>
          </Card>
        </Reveal>
      </View>

      <SafetyNote />
    </Screen>
  );
}

/**
 * One sample metric as a tile. The status is the chart's own test (latest reading inside or
 * outside the band), and the gauge draws that same band.
 */
function SampleTile({ detail, selected, onPress }: { detail: MetricDetail; selected: boolean; onPress: () => void }) {
  const colors = useColors();
  const series = detail.series['7D'];
  const latest = series[series.length - 1];
  const { low, high, value } = detail.baseline;
  const inBand = latest >= low && latest <= high;
  const pad = Math.max(high - low, Math.abs(value) * 0.05, 0.1) * 0.75;
  return (
    <MetricTile
      metric={detail.key}
      name={detail.label}
      value={detail.format(latest)}
      status={inBand ? 'within_baseline' : 'deviation'}
      visual={
        <BaselineGauge
          value={latest}
          range={[Math.min(low, latest) - pad, Math.max(high, latest) + pad]}
          band={[low, high]}
          center={value}
          color={metricHue(colors, detail.key)}
          startLabel="Below"
          endLabel="Above"
        />
      }
      selected={selected}
      onPress={onPress}
      accessibilityLabel={`${detail.label}: ${detail.format(latest)}, ${inBand ? 'inside' : 'outside'} your normal range of ${detail.format(low)} to ${detail.format(high)}. Sample data.`}
    />
  );
}

/** 7D / 30D / 90D control with a sliding thumb. */
function RangeSwitch({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const colors = useColors();
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  const seg = width / RANGES.length;

  useEffect(() => {
    x.value = withTiming(RANGES.indexOf(value) * seg, {
      duration: 220,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [value, seg, x]);

  const thumb = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
  }));

  return (
    <View
      role="radiogroup"
      aria-label="Range"
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width - 8)}
      style={{
        height: 44,
        borderRadius: radius.pill,
        backgroundColor: colors.track,
        padding: 4,
        flexDirection: 'row',
      }}>
      {width > 0 && (
        <Animated.View
          style={[
            {
              position: 'absolute',
              top: 4,
              left: 4,
              width: seg,
              height: 36,
              borderRadius: radius.pill,
              backgroundColor: colors.card,
              borderWidth: 1,
              borderColor: colors.outline,
            },
            thumb,
          ]}
        />
      )}
      {RANGES.map((r) => (
        <Pressable
          key={r}
          role="radio"
          aria-checked={r === value}
          aria-label={r === '7D' ? '7 days' : r === '30D' ? '30 days' : '90 days'}
          onPress={() => onChange(r)}
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <AppText variant="captionStrong" color={r === value ? colors.ink : colors.muted}>
            {r}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

function Bar({ target, index, isLast, color }: { target: number; index: number; isLast: boolean; color: string }) {
  const colors = useColors();
  const h = useSharedValue(0);
  useEffect(() => {
    h.value = withDelay(
      Math.min(index * 18, 260),
      withTiming(target, {
        duration: 420,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [target, index, h]);
  const style = useAnimatedStyle(() => ({ height: h.value }));
  return (
    <Animated.View
      style={[
        {
          flex: 1,
          borderTopLeftRadius: radius.bar,
          borderTopRightRadius: radius.bar,
          backgroundColor: isLast ? color : colors.bar,
        },
        style,
      ]}
    />
  );
}

function BarChart({
  detail,
  series,
  range,
  average,
}: {
  detail: MetricDetail;
  series: readonly number[];
  range: Range;
  average: string;
}) {
  const colors = useColors();
  const { low, high } = detail.baseline;
  const max = Math.max(...series, high);
  const top = detail.floor + (max - detail.floor) * 1.12;
  const scale = (v: number) => ((v - detail.floor) / (top - detail.floor)) * (CHART_H - 8);
  const unit = range === '90D' ? 'weeks' : 'days';
  const latest = series[series.length - 1];
  const inBand = latest >= low && latest <= high;

  return (
    <View
      accessible
      accessibilityLabel={`${detail.label} over ${series.length} ${unit}. Latest ${detail.format(latest)}, ${inBand ? 'inside' : 'outside'} your normal range of ${detail.format(low)} to ${detail.format(high)}. Average ${average}.`}
      style={{ height: CHART_H, flexDirection: 'row' }}>
      <View
        style={{
          width: GUTTER,
          justifyContent: 'space-between',
          paddingBottom: 0,
        }}>
        <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
          {detail.format(max)}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
          {detail.floor === 0 ? '0' : detail.format(detail.floor)}
        </AppText>
      </View>

      <View style={{ flex: 1 }}>
        {/* The band this person's readings normally sit in. Everything is judged against it. */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: scale(low),
            height: Math.max(2, scale(high) - scale(low)),
            backgroundColor: colors.band,
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: colors.bandLine,
          }}
        />

        <View
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: series.length > 20 ? 2 : series.length > 8 ? 5 : 8,
          }}>
          {series.map((v, i) => (
            <Bar key={i} target={scale(v)} index={i} isLast={i === series.length - 1} color={metricHue(colors, detail.key)} />
          ))}
        </View>

        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            right: 0,
            bottom: scale(high) + 3,
            paddingHorizontal: 6,
            paddingVertical: 1,
            backgroundColor: colors.card,
            borderRadius: 2,
          }}>
          <AppText
            variant="caption"
            color={colors.ink}
            style={{ fontSize: 12, fontFamily: fonts.medium, lineHeight: 16 }}>
            Your normal
          </AppText>
        </View>
      </View>
    </View>
  );
}

/** Average, low and high as three small stat tiles. */
function StatStrip({ stats }: { stats: { average: string; low: string; high: string } }) {
  const items = [
    { label: 'Average', value: stats.average },
    { label: 'Low', value: stats.low },
    { label: 'High', value: stats.high },
  ];
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      {items.map((s) => (
        <Stat key={s.label} label={s.label}>
          {s.value}
        </Stat>
      ))}
    </View>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  const colors = useColors();
  return (
    <View
      accessible
      accessibilityLabel={`${label} ${children}`}
      style={{ flex: 1, padding: space.md, borderRadius: radius.card, backgroundColor: colors.chipFill, gap: 2 }}>
      <AppText variant="label" caps color={colors.muted}>
        {label}
      </AppText>
      <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
        {children}
      </AppText>
    </View>
  );
}
