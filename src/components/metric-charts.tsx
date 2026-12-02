/**
 * The Metrics sheet's charts. One chart per data type (see metric-analytics.ts), drawn flat with
 * react-native-svg: no gradients, no shadows, the metric's own hue for the data and the accent
 * only for days the engine marked as different from usual. Each chart is one screen-reader stop
 * with a spoken summary, since the shapes themselves cannot be read out.
 */
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { AppText } from '@/components/ui/app-text';
import { shortDay } from '@/components/ui/day-strip';
import { space } from '@/constants/theme';
import type { DayPoint, SleepStages, TimePoint } from '@/health/metric-analytics';
import { useColors } from '@/state/theme';

const H = 140;
const PAD = 6;

type Fmt = (v: number) => string;

/** Measures the parent's width, then draws. */
function Frame({ label, top, bottom, left, right, children }: {
  label: string;
  top: string;
  bottom: string;
  left: string;
  right: string;
  children: (w: number) => ReactNode;
}) {
  const colors = useColors();
  const [w, setW] = useState(0);
  return (
    <View accessible aria-label={label} style={{ gap: 4 }}>
      <AppText variant="stamp" color={colors.muted}>
        {top}
      </AppText>
      <View style={{ height: H }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {w > 0 ? (
          <Svg width={w} height={H}>
            {children(w)}
          </Svg>
        ) : null}
      </View>
      <AppText variant="stamp" color={colors.muted}>
        {bottom}
      </AppText>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <AppText variant="stamp" color={colors.muted}>
          {left}
        </AppText>
        <AppText variant="stamp" color={colors.muted}>
          {right}
        </AppText>
      </View>
    </View>
  );
}

const yOf = (v: number, min: number, max: number) => PAD + (1 - (v - min) / (max - min || 1)) * (H - PAD * 2);
const valued = (p: DayPoint[]) => p.filter((d): d is DayPoint & { value: number } => d.value !== null);
const mean = (v: number[]) => v.reduce((n, x) => n + x, 0) / (v.length || 1);

/** Daily totals as bars from zero, your usual as a dashed line. Today, still counting, is faded. */
export function DayBars({ points, usual, color, fmt, today, unit }: {
  points: DayPoint[];
  usual: number | null;
  color: string;
  fmt: Fmt;
  today?: string;
  unit: string;
}) {
  const colors = useColors();
  const vals = valued(points);
  if (!vals.length) return null;
  const max = Math.max(...vals.map((d) => d.value), usual ?? 0) * 1.08;
  const label = `${unit} per day, ${points.length} days from ${shortDay(points[0].date)} to ${shortDay(points.at(-1)!.date)}. Average ${fmt(mean(vals.map((d) => d.value)))}${usual !== null ? `, your usual ${fmt(usual)}` : ''}.`;
  return (
    <Frame label={label} top={`Up to ${fmt(max / 1.08)}`} bottom={usual !== null ? `- - Your usual ${fmt(usual)}` : ' '} left={shortDay(points[0].date)} right={shortDay(points.at(-1)!.date)}>
      {(w) => {
        const slot = w / points.length;
        const bw = Math.max(2, slot * 0.62);
        return (
          <>
            <Line x1={0} y1={H - PAD} x2={w} y2={H - PAD} stroke={colors.bandLine} strokeWidth={1} />
            {points.map((d, i) => {
              if (d.value === null) return null;
              const y = yOf(d.value, 0, max);
              return (
                <Rect
                  key={d.date}
                  x={i * slot + (slot - bw) / 2}
                  y={y}
                  width={bw}
                  height={Math.max(1, H - PAD - y)}
                  rx={2}
                  fill={d.deviation ? colors.accent : color}
                  opacity={d.date === today ? 0.45 : 1}
                />
              );
            })}
            {usual !== null ? (
              <Line x1={0} y1={yOf(usual, 0, max)} x2={w} y2={yOf(usual, 0, max)} stroke={colors.ink} strokeWidth={1} strokeDasharray="4 4" opacity={0.6} />
            ) : null}
          </>
        );
      }}
    </Frame>
  );
}

/** Daily values as a line inside your usual band. Gaps stay gaps; flagged days get the accent. */
export function BandLine({ points, band, color, fmt, unit }: {
  points: DayPoint[];
  band: { low: number; high: number; median: number } | null;
  color: string;
  fmt: Fmt;
  unit: string;
}) {
  const colors = useColors();
  const vals = valued(points);
  if (!vals.length) return null;
  const all = [...vals.map((d) => d.value), ...(band ? [band.low, band.high] : [])];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const padV = (hi - lo || 1) * 0.12;
  const [min, max] = [lo - padV, hi + padV];
  const flagged = vals.filter((d) => d.deviation).length;
  const label = `${unit} by day, ${points.length} days. Average ${fmt(mean(vals.map((d) => d.value)))}${band ? `, your usual range ${fmt(band.low)} to ${fmt(band.high)}` : ''}${flagged ? `, ${flagged} days different from usual` : ''}.`;
  return (
    <Frame label={label} top={fmt(max)} bottom={band ? `Shaded: your usual range, ${fmt(band.low)} – ${fmt(band.high)}` : fmt(min)} left={shortDay(points[0].date)} right={shortDay(points.at(-1)!.date)}>
      {(w) => {
        const x = (i: number) => PAD + (i * (w - PAD * 2)) / Math.max(1, points.length - 1);
        let d = '';
        let pen = false;
        points.forEach((p, i) => {
          if (p.value === null) {
            pen = false;
            return;
          }
          d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${yOf(p.value, min, max).toFixed(1)} `;
          pen = true;
        });
        return (
          <>
            {band ? (
              <>
                <Rect x={0} y={yOf(band.high, min, max)} width={w} height={yOf(band.low, min, max) - yOf(band.high, min, max)} fill={color} opacity={0.14} />
                <Line x1={0} y1={yOf(band.median, min, max)} x2={w} y2={yOf(band.median, min, max)} stroke={color} strokeWidth={1} strokeDasharray="4 4" opacity={0.7} />
              </>
            ) : null}
            <Path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
            {points.map((p, i) =>
              p.value === null ? null : (
                <Circle key={p.date} cx={x(i)} cy={yOf(p.value, min, max)} r={p.deviation ? 4.5 : 2.5} fill={p.deviation ? colors.accent : color} />
              ),
            )}
          </>
        );
      }}
    </Frame>
  );
}

/** Change from the device's usual, as bars up (warmer) and down (cooler) from zero. */
export function DivergingBars({ points, color, fmt }: { points: DayPoint[]; color: string; fmt: Fmt }) {
  const colors = useColors();
  const vals = valued(points);
  if (!vals.length) return null;
  const m = Math.max(...vals.map((d) => Math.abs(d.value)), 0.1) * 1.15;
  const label = `Skin temperature change from the device's usual, ${points.length} days. Warmest ${fmt(Math.max(...vals.map((d) => d.value)))}, coolest ${fmt(Math.min(...vals.map((d) => d.value)))}.`;
  return (
    <Frame label={label} top={`Warmer · up to ${fmt(m / 1.15)}`} bottom="Cooler" left={shortDay(points[0].date)} right={shortDay(points.at(-1)!.date)}>
      {(w) => {
        const slot = w / points.length;
        const bw = Math.max(2, slot * 0.62);
        const zero = yOf(0, -m, m);
        return (
          <>
            <Line x1={0} y1={zero} x2={w} y2={zero} stroke={colors.bandLine} strokeWidth={1} />
            {points.map((d, i) => {
              if (d.value === null) return null;
              const y = yOf(d.value, -m, m);
              return (
                <Rect
                  key={d.date}
                  x={i * slot + (slot - bw) / 2}
                  y={Math.min(y, zero)}
                  width={bw}
                  height={Math.max(1, Math.abs(zero - y))}
                  rx={2}
                  fill={d.deviation ? colors.accent : color}
                />
              );
            })}
          </>
        );
      }}
    </Frame>
  );
}

const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Today from midnight to the last reading. A running total fills down to zero; readings are a line. */
export function TodaySeries({ points, color, fmt, cumulative, unit }: {
  points: TimePoint[];
  color: string;
  fmt: Fmt;
  cumulative: boolean;
  unit: string;
}) {
  const colors = useColors();
  if (!points.length) return null;
  const midnight = new Date(points[0].at);
  midnight.setHours(0, 0, 0, 0);
  const t0 = midnight.getTime();
  const t1 = Math.max(points.at(-1)!.at, t0 + 60 * 60 * 1000);
  const vals = points.map((p) => p.value);
  const min = cumulative ? 0 : Math.min(...vals) - 3;
  const max = Math.max(...vals) * (cumulative ? 1.08 : 1) + (cumulative ? 0 : 3);
  const last = points.at(-1)!;
  const label = cumulative
    ? `${unit} through today: ${fmt(last.value)} by ${clock(last.at)}, from ${points.length} readings.`
    : `${unit} today: ${points.length} readings, from ${fmt(Math.min(...vals))} to ${fmt(Math.max(...vals))}, last ${fmt(last.value)} at ${clock(last.at)}.`;
  return (
    <Frame label={label} top={fmt(max / (cumulative ? 1.08 : 1) - (cumulative ? 0 : 3))} bottom={`${points.length} ${points.length === 1 ? 'reading' : 'readings'} today · last at ${clock(last.at)}`} left="00:00" right={clock(t1)}>
      {(w) => {
        const x = (t: number) => PAD + ((t - t0) / (t1 - t0)) * (w - PAD * 2);
        const start = cumulative ? `M${x(t0).toFixed(1)} ${yOf(0, min, max).toFixed(1)} ` : '';
        // A running total holds its value until the next reading, so it is drawn as steps.
        const line =
          start +
          points
            .map((p, i) => {
              const px = x(p.at).toFixed(1);
              const py = yOf(p.value, min, max).toFixed(1);
              if (!cumulative) return `${i ? 'L' : 'M'}${px} ${py}`;
              const prev = i ? yOf(points[i - 1].value, min, max).toFixed(1) : yOf(0, min, max).toFixed(1);
              return `L${px} ${prev} L${px} ${py}`;
            })
            .join(' ');
        const area = cumulative ? `${line} L${x(last.at).toFixed(1)} ${(H - PAD).toFixed(1)} L${x(t0).toFixed(1)} ${(H - PAD).toFixed(1)} Z` : null;
        return (
          <>
            <Line x1={0} y1={H - PAD} x2={w} y2={H - PAD} stroke={colors.bandLine} strokeWidth={1} />
            {[6, 12, 18].map((h) => {
              const t = t0 + h * 3600000;
              return t < t1 ? <Line key={h} x1={x(t)} y1={PAD} x2={x(t)} y2={H - PAD} stroke={colors.bandLine} strokeWidth={1} strokeDasharray="2 4" /> : null;
            })}
            {area ? <Path d={area} fill={color} opacity={0.16} /> : null}
            <Path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
            {!cumulative ? points.map((p) => <Circle key={p.at} cx={x(p.at)} cy={yOf(p.value, min, max)} r={2.5} fill={color} />) : null}
            <Circle cx={x(last.at)} cy={yOf(last.value, min, max)} r={4} fill={colors.accent} />
          </>
        );
      }}
    </Frame>
  );
}

/** One night split into stages, as one bar with a legend. */
export function StageBar({ stages, fmt, color }: { stages: SleepStages; fmt: Fmt; color: string }) {
  const colors = useColors();
  const parts: { key: keyof SleepStages; label: string; opacity: number }[] = [
    { key: 'deep', label: 'Deep', opacity: 1 },
    { key: 'rem', label: 'REM', opacity: 0.7 },
    { key: 'light', label: 'Light', opacity: 0.42 },
    { key: 'awake', label: 'Awake', opacity: 0.18 },
  ];
  const total = parts.reduce((n, p) => n + stages[p.key], 0) || 1;
  return (
    <View accessible aria-label={`Sleep stages: ${parts.map((p) => `${p.label} ${fmt(stages[p.key])}`).join(', ')}.`} style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', height: 18, borderRadius: 9, overflow: 'hidden', backgroundColor: colors.hairline }}>
        {parts.map((p) => (
          <View key={p.key} style={{ flex: stages[p.key] / total, backgroundColor: color, opacity: p.opacity }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        {parts.map((p) => (
          <View key={p.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color, opacity: p.opacity }} />
            <AppText variant="caption" color={colors.muted}>
              {`${p.label} ${fmt(stages[p.key])}`}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}
