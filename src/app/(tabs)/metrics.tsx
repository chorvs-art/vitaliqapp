import { useLocalSearchParams } from 'expo-router';
import { ChevronUp } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { LayoutChangeEvent, Pressable, View, type ScrollViewInstance } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { AccountHistory } from '@/components/account-results';
import { LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { MetricTile, TileGrid } from '@/components/metric-tile';
import { latestZ, streamStatus } from '@/components/overview-model';
import { SafetyNote } from '@/components/safety-note';
import { AppText } from '@/components/ui/app-text';
import { BaselineGauge } from '@/components/ui/baseline-gauge';
import { DayStrip, shortDay } from '@/components/ui/day-strip';
import { Disclosure } from '@/components/ui/disclosure';
import { IconBadge, metricHue } from '@/components/ui/icon-badge';
import { Reveal } from '@/components/ui/motion';
import { Card, Divider, Screen, ScreenHeader, SectionLabel } from '@/components/ui/screen';
import { Sparkline } from '@/components/ui/sparkline';
import { STATUS_WORD } from '@/components/ui/status-mark';
import { PAGE_X, PAGE_X_GRID, space, TOUCH } from '@/constants/theme';
import { metricRows, type MetricRowModel } from '@/health/dashboard';
import { INTELLIGENCE_CONFIG } from '@/health/intelligence/config';
import type { StreamAnalysis } from '@/health/intelligence/types';
import { activeAnalysis, type ActiveHealth } from '@/health/pipeline';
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
            Most recent day with a reading: {friendlyDate(row.latest.date)}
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
                  <AppText variant="captionStrong" color={e.status === 'deviation' ? colors.accentText : colors.ink} style={{ flexShrink: 1, textAlign: 'right' }}>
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
    </Card>
  );
}

/** Badge, title and the way back up to the grid. */
function DetailHeader({ metric, title, onBack }: { metric: MetricRowModel['metric']; title: string; onBack: () => void }) {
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
