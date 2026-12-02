import { type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Polyline } from 'react-native-svg';

import { AppText } from '@/components/ui/app-text';
import { Mascot } from '@/components/ui/mascot';
import { colors, fonts } from '@/constants/theme';
import type { HealthMetricKey } from '@/health/health-data.types';
import type { LivePhase } from '@/health/pipeline';
import { faceMascot, STEP_GOAL, type FaceMascot } from '@/watch/face-mascot';
import type { FaceModel } from '@/watch/face-model';

/**
 * The six faces of the paired VITALIQ Band, drawn from the readings it sent.
 *
 * These are a rendering of the device, not a second place where health is worked out: every
 * number comes from the FaceModel, which comes from the same analysis the rest of the app
 * shows. A metric the watch did not send renders as a dash, never as a zero or a guess.
 */
export type FaceProps = { size: number; model: FaceModel; phase?: LivePhase | null };

/** Faces on the band. Must match the page count of the watch's own firmware. */
export const FACE_COUNT = 6;

/** Point on a circle; degrees run clockwise from 12 o'clock. */
function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return { x: cx + r * Math.sin(a), y: cy - r * Math.cos(a) };
}

function arc(cx: number, cy: number, r: number, from: number, to: number) {
  const s = polar(cx, cy, r, from);
  const e = polar(cx, cy, r, to);
  const large = to - from > 180 ? 1 : 0;
  return `M ${s.x} ${s.y} A ${r} ${r} 0 ${large} 1 ${e.x} ${e.y}`;
}

const t = (size: number, weight: keyof typeof fonts = 'semibold') => ({
  fontFamily: fonts[weight],
  fontSize: size,
  lineHeight: Math.round(size * 1.2),
});

const SHORT: Record<string, string> = {
  restingHeartRate: 'Resting',
  hrvRmssd: 'HRV',
  respiratoryRate: 'Respiratory',
  skinTemperature: 'Skin temp',
  sleepSession: 'Sleep',
  steps: 'Steps',
};

/** A value, or an em dash. Never a zero standing in for a missing measurement. */
const show = (v: number | undefined, digits = 0): string =>
  v === undefined ? '—' : digits === 0 ? String(Math.round(v)) : v.toFixed(digits);

const signed = (v: number, digits = 0) =>
  `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`;

/** Minutes as the watch writes them. */
const hhmm = (minutes: number | undefined) =>
  minutes === undefined ? '—' : `${Math.floor(minutes / 60)}h ${String(Math.round(minutes) % 60).padStart(2, '0')}m`;

const deltaDigits = (metric: HealthMetricKey) =>
  metric === 'skinTemperature' ? 2 : metric === 'respiratoryRate' ? 1 : 0;

/**
 * The body of the band: one round screen, the same shape on every face, because the device is
 * one device. The inner square is the circle's inscribed box, so no face can overflow the glass.
 *
 * The mascot sits in the arc of glass above that box. Each face picks its own from what it is
 * showing (faceMascot), and it settles in again whenever that data changes.
 */
export function WatchFrame({
  size,
  title,
  page,
  mascot,
  children,
}: {
  size: number;
  title: string;
  page: number;
  mascot: FaceMascot;
  children: ReactNode;
}) {
  const bezel = Math.round(size * 0.055);
  const inner = size - bezel * 2;

  return (
    <View
      style={{
        width: size,
        height: size,
        padding: bezel,
        borderRadius: size / 2,
        backgroundColor: colors.watchBezel,
      }}>
      <View
        style={{
          flex: 1,
          borderRadius: inner / 2,
          backgroundColor: colors.watchScreen,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}>
        {/* The arc above the inscribed box is about a third of the diameter wide at this height,
            so a mascot 12% of the glass across fits inside the curve. */}
        <View style={{ position: 'absolute', top: inner * 0.02, left: 0, right: 0, alignItems: 'center' }}>
          <Mascot size={inner * 0.12} pose={mascot.pose} action={mascot.action} replayKey={mascot.key} breathe={false} />
        </View>
        <View style={{ width: inner * 0.7, height: inner * 0.7, justifyContent: 'space-between' }}>
          <AppText color={colors.watchAccent} style={[t(inner * 0.05), { textAlign: 'center' }]}>
            {title}
          </AppText>
          <View style={{ flex: 1, justifyContent: 'center' }}>{children}</View>
          <PageDots active={page} unit={inner * 0.016} />
        </View>
      </View>
    </View>
  );
}

function PageDots({ active, unit }: { active: number; unit: number }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', gap: unit * 1.6 }} aria-hidden>
      {Array.from({ length: FACE_COUNT }, (_, i) => i).map((i) => (
        <View
          key={i}
          style={{
            width: i === active ? unit * 5 : unit,
            height: unit,
            borderRadius: unit,
            backgroundColor: i === active ? colors.watchText : colors.watchTrack,
          }}
        />
      ))}
    </View>
  );
}

/** Shown on every face when the band is off a wrist: it is not measuring, so it shows nothing. */
function Idle({ size }: { size: number }) {
  return (
    <View style={{ gap: size * 0.02 }}>
      <AppText color={colors.watchText} style={[t(size * 0.045, 'semibold'), { textAlign: 'center' }]}>
        Not on a wrist
      </AppText>
      <AppText color={colors.watchMuted} style={[t(size * 0.032, 'medium'), { textAlign: 'center' }]}>
        Put the band on to start measuring again.
      </AppText>
    </View>
  );
}

function Hero({ size, value, unit }: { size: number; value: string; unit: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <AppText color={colors.watchText} style={t(size * 0.13, 'bold')}>
        {value}
      </AppText>
      <AppText color={colors.watchMuted} style={t(size * 0.04, 'medium')}>
        {unit}
      </AppText>
    </View>
  );
}

function Pair({ size, label, value }: { size: number; label: string; value: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <AppText color={colors.watchMuted} style={[t(size * 0.028, 'medium'), { letterSpacing: 0.8 }]}>
        {label}
      </AppText>
      <AppText color={colors.watchText} style={t(size * 0.055, 'bold')}>
        {value}
      </AppText>
    </View>
  );
}

/** How many readings left this person's own range today. The band's at-a-glance face. */
export function TodayFace({ size, model, phase }: FaceProps) {
  const n = model.moved.length;
  return (
    <WatchFrame size={size} title="Today" page={0} mascot={faceMascot('today', model, phase ?? null)}>
      {model.idle ? (
        <Idle size={size} />
      ) : (
        <View style={{ gap: size * 0.02 }}>
          <Hero size={size} value={String(n)} unit={n === 1 ? 'reading moved' : 'readings moved'} />
          <AppText color={colors.watchText} style={[t(size * 0.036, 'medium'), { textAlign: 'center' }]}>
            {n === 0 ? 'Everything sits inside your range.' : 'Open VitaliQ to see what moved.'}
          </AppText>
          <AppText color={colors.watchMuted} style={[t(size * 0.028, 'medium'), { textAlign: 'center' }]}>
            Against your own 21-day normal
          </AppText>
        </View>
      )}
    </WatchFrame>
  );
}

export function SleepFace({ size, model, phase }: FaceProps) {
  const minutes = model.latest.sleepSession;
  const median = model.median.sleepSession;
  return (
    <WatchFrame size={size} title="Sleep" page={1} mascot={faceMascot('sleep', model, phase ?? null)}>
      {model.idle ? (
        <Idle size={size} />
      ) : (
        <View style={{ gap: size * 0.025 }}>
          <Hero size={size} value={hhmm(minutes)} unit="asleep" />
          <AppText color={colors.watchMuted} style={[t(size * 0.032, 'medium'), { textAlign: 'center' }]}>
            {minutes !== undefined && median !== undefined
              ? `${signed(minutes - median)} min against your usual ${hhmm(median)}`
              : 'Your usual sleep is not set yet'}
          </AppText>
        </View>
      )}
    </WatchFrame>
  );
}

export function HeartFace({ size, model, phase }: FaceProps) {
  const w = size * 0.6;
  const h = size * 0.08;
  const bpm = model.heart.lastBpm;
  // The trace is shaped by the last sample, so it moves with the reading rather than looping.
  const seed = bpm ?? 60;
  const points = Array.from({ length: 20 }, (_, i) => {
    const y = h / 2 - Math.sin((i + seed) / 1.7) * (h * 0.32) - Math.sin((i + seed) / 4.1) * (h * 0.14);
    return `${(i / 19) * w},${y.toFixed(2)}`;
  }).join(' ');

  return (
    <WatchFrame size={size} title="Heart" page={2} mascot={faceMascot('heart', model, phase ?? null)}>
      {model.idle ? (
        <Idle size={size} />
      ) : (
        <View style={{ gap: size * 0.025, alignItems: 'center' }}>
          <Hero size={size} value={bpm === null ? '—' : String(bpm)} unit="bpm last sample" />
          <Svg width={w} height={h + 2}>
            <Polyline points={points} fill="none" stroke={colors.watchAccent} strokeWidth={1.75} strokeLinejoin="round" />
          </Svg>
          <View style={{ flexDirection: 'row', gap: size * 0.1 }}>
            <Pair size={size} label="HRV" value={`${show(model.latest.hrvRmssd)} ms`} />
            <Pair size={size} label="RESTING" value={show(model.latest.restingHeartRate)} />
          </View>
        </View>
      )}
    </WatchFrame>
  );
}

/** The two overnight readings a phone cannot take. */
export function BodyFace({ size, model, phase }: FaceProps) {
  const rows: { label: string; value: string }[] = [
    { label: 'RESPIRATORY', value: `${show(model.latest.respiratoryRate, 1)} br/min` },
    {
      label: 'SKIN TEMP',
      value:
        model.latest.skinTemperature === undefined ? '—' : `${signed(model.latest.skinTemperature, 2)} °C`,
    },
  ];
  return (
    <WatchFrame size={size} title="Body" page={3} mascot={faceMascot('body', model, phase ?? null)}>
      {model.idle ? (
        <Idle size={size} />
      ) : (
        <View style={{ gap: size * 0.035 }}>
          {rows.map((r) => (
            <View key={r.label} style={{ gap: 2 }}>
              <AppText color={colors.watchMuted} style={[t(size * 0.028, 'medium'), { letterSpacing: 0.8 }]}>
                {r.label}
              </AppText>
              <AppText color={colors.watchText} style={t(size * 0.075, 'bold')}>
                {r.value}
              </AppText>
            </View>
          ))}
          <AppText color={colors.watchMuted} style={t(size * 0.026, 'medium')}>
            Skin temperature is a change from your normal, not a body temperature.
          </AppText>
        </View>
      )}
    </WatchFrame>
  );
}

export function ActivityFace({ size, model, phase }: FaceProps) {
  const g = size * 0.32;
  const stroke = g * 0.09;
  const r = g / 2 - stroke;
  const steps = model.latest.steps;
  const pct = steps === undefined ? 0 : Math.min(1, steps / STEP_GOAL);
  return (
    <WatchFrame size={size} title="Activity" page={4} mascot={faceMascot('activity', model, phase ?? null)}>
      {model.idle ? (
        <Idle size={size} />
      ) : (
        <View style={{ alignItems: 'center', gap: size * 0.03 }}>
          <View style={{ width: g, height: g, alignItems: 'center', justifyContent: 'center' }}>
            <Svg width={g} height={g} style={{ position: 'absolute' }}>
              <Circle cx={g / 2} cy={g / 2} r={r} stroke={colors.watchTrack} strokeWidth={stroke} fill="none" />
              {pct > 0 ? (
                <Path
                  d={arc(g / 2, g / 2, r, 0, 360 * pct)}
                  stroke={colors.watchAccent}
                  strokeWidth={stroke}
                  fill="none"
                  strokeLinecap="round"
                />
              ) : null}
            </Svg>
            <AppText color={colors.watchText} style={t(g * 0.2, 'bold')}>
              {steps === undefined ? '—' : steps.toLocaleString('en-US')}
            </AppText>
          </View>
          <AppText color={colors.watchMuted} style={t(size * 0.032, 'medium')}>
            of {STEP_GOAL.toLocaleString('en-US')} steps
          </AppText>
        </View>
      )}
    </WatchFrame>
  );
}

/**
 * Several readings drifting together is the finding worth a buzz on the wrist; one high heart
 * rate is not. The face names the count first, and never a cause.
 */
export function PatternFace({ size, model, phase }: FaceProps) {
  const moved = model.moved;
  return (
    <WatchFrame size={size} title="Pattern" page={5} mascot={faceMascot('pattern', model, phase ?? null)}>
      {model.idle ? (
        <Idle size={size} />
      ) : !moved.length ? (
        <View style={{ gap: size * 0.02 }}>
          <AppText color={colors.watchText} style={[t(size * 0.045, 'semibold'), { textAlign: 'center' }]}>
            Nothing unusual.
          </AppText>
          <AppText color={colors.watchMuted} style={[t(size * 0.03, 'medium'), { textAlign: 'center' }]}>
            You will feel a buzz if several readings start moving together.
          </AppText>
        </View>
      ) : (
        <View style={{ gap: size * 0.022 }}>
          <AppText color={colors.watchText} style={[t(size * 0.04, 'semibold'), { textAlign: 'center' }]}>
            {moved.length === 1 ? 'One reading left your range.' : `${moved.length} readings moved together.`}
          </AppText>
          {moved.slice(0, 3).map((m) => (
            <View key={m.metric} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 6 }}>
              <AppText color={colors.watchMuted} style={t(size * 0.032, 'medium')} numberOfLines={1}>
                {SHORT[m.metric] ?? m.metric}
              </AppText>
              <AppText color={colors.watchAccent} style={t(size * 0.032, 'bold')}>
                {signed(m.delta, deltaDigits(m.metric))}
              </AppText>
            </View>
          ))}
          <AppText color={colors.watchMuted} style={[t(size * 0.026, 'medium'), { textAlign: 'center' }]}>
            {moved.length > 3 ? `What moved and ${moved.length - 3} more, not why.` : 'What moved, not why.'}
          </AppText>
        </View>
      )}
    </WatchFrame>
  );
}
