import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { LayoutChangeEvent, Pressable, ScrollView, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { ReliabilityNote, SafetyNote } from '@/components/safety-note';
import { AppText } from '@/components/ui/app-text';
import { Chip } from '@/components/ui/chip';
import { Divider, Screen, ScreenHeader, SectionLabel } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import {
  GROUP_LABEL,
  METRIC_DETAIL,
  METRIC_ORDER,
  type MetricDetail,
  type MetricKey,
  type Range,
} from '@/data/sample';
import { useColors } from '@/state/theme';

const RANGES: Range[] = ['7D', '30D', '90D'];
const CHART_H = 220;
const GUTTER = 56;

export default function MetricsScreen() {
  const colors = useColors();
  const params = useLocalSearchParams<{ metric?: string }>();
  const fromLink = (p?: string): MetricKey | null => (p && p in METRIC_DETAIL ? (p as MetricKey) : null);
  const [metric, setMetric] = useState<MetricKey>(fromLink(params.metric) ?? 'sleep');
  const [range, setRange] = useState<Range>('7D');

  // Today's metric rows deep-link here with ?metric=hrv etc. Follow a new link during render.
  const [linked, setLinked] = useState(params.metric);
  if (params.metric !== linked) {
    setLinked(params.metric);
    const next = fromLink(params.metric);
    if (next) setMetric(next);
  }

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
    <Screen header={<ScreenHeader title="Metrics" />}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        role="radiogroup"
        aria-label="Metric"
        contentContainerStyle={{
          paddingHorizontal: PAGE_X,
          gap: 8,
          paddingTop: space.xl,
        }}>
        {METRIC_ORDER.map((key) => (
          <Chip key={key} label={METRIC_DETAIL[key].label} selected={key === metric} onPress={() => setMetric(key)} />
        ))}
      </ScrollView>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl }}>
        <AppText variant="label" caps color={colors.muted}>
          {GROUP_LABEL[detail.group]}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: 6 }}>
          {detail.caption}
        </AppText>
        <AppText variant="hero" accessibilityRole="header" style={{ marginTop: 4 }}>
          {detail.hero}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: 6 }}>
          Your normal is {detail.format(detail.baseline.value)}, learned from {detail.baseline.learnedFrom}.
        </AppText>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl }}>
        <RangeSwitch value={range} onChange={setRange} />
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl }}>
        <BarChart key={`${metric}-${range}`} detail={detail} series={series} range={range} average={stats.average} />
      </View>

      <StatStrip stats={stats} />

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl }}>
        <ReliabilityNote reliability={detail.reliability} source={detail.source} />
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>What moves it</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          {detail.factors.map((f) => (
            <View key={f.label}>
              <View
                style={{
                  minHeight: 64,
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
        </View>
      </View>

      <SafetyNote />
    </Screen>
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
              backgroundColor: colors.paper,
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

function Bar({ target, index, isLast }: { target: number; index: number; isLast: boolean }) {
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
          backgroundColor: isLast ? colors.accent : colors.bar,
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
            <Bar key={i} target={scale(v)} index={i} isLast={i === series.length - 1} />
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
            backgroundColor: colors.paper,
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

function StatStrip({ stats }: { stats: { average: string; low: string; high: string } }) {
  const colors = useColors();
  const items = [
    { label: 'Average', value: stats.average },
    { label: 'Low', value: stats.low },
    { label: 'High', value: stats.high },
  ];
  return (
    <View
      style={{
        flexDirection: 'row',
        marginHorizontal: PAGE_X,
        marginTop: space.xl,
        backgroundColor: colors.indigo,
        borderRadius: radius.tag / 2,
        overflow: 'hidden',
      }}>
      {items.map((s, i) => (
        <View
          key={s.label}
          style={{
            flex: 1,
            paddingVertical: space.md,
            paddingHorizontal: space.md,
            borderLeftWidth: i === 0 ? 0 : 1,
            borderLeftColor: colors.indigoSoft,
          }}>
          <AppText variant="label" caps color={colors.onIndigoMuted} style={{ fontSize: 11, letterSpacing: 0.8 }}>
            {s.label}
          </AppText>
          <AppText variant="heading" color={colors.onIndigo} style={{ fontFamily: fonts.medium, marginTop: 2 }}>
            {s.value}
          </AppText>
        </View>
      ))}
    </View>
  );
}
