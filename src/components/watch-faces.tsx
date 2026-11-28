import { type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Path, Polyline } from 'react-native-svg';

import { AppText } from '@/components/ui/app-text';
import { colors, fonts, radius } from '@/constants/theme';
import { METRIC_DETAIL, PATTERN, READINESS, type Scenario } from '@/data/sample';

/**
 * Faces take the active sample set so the preview never disagrees with the phone
 * screen behind it. Without a scenario they fall back to the default readings.
 */
export type FaceProps = { size: number; scenario?: Scenario };

/** Number of faces on the paired watch. Must match the Vela app's page count. */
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

/** Watch body: square (Apple Watch style) or round (Wear OS). */
export function WatchFrame({
  size,
  shape,
  title,
  page,
  children,
}: {
  size: number;
  shape: 'square' | 'round';
  title: string;
  page: number;
  children: ReactNode;
}) {
  const bezel = Math.round(size * 0.055);
  const inner = size - bezel * 2;
  const round = shape === 'round';
  const pad = round ? inner * 0.16 : inner * 0.08;

  return (
    <View
      style={{
        width: size,
        height: size,
        padding: bezel,
        borderRadius: round ? size / 2 : size * 0.24,
        backgroundColor: colors.watchBezel,
      }}>
      <View
        style={{
          flex: 1,
          borderRadius: round ? inner / 2 : inner * 0.2,
          backgroundColor: colors.watchScreen,
          paddingHorizontal: pad,
          paddingTop: round ? inner * 0.1 : inner * 0.07,
          paddingBottom: inner * 0.06,
          overflow: 'hidden',
        }}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: round ? 'center' : 'space-between',
            gap: 8,
          }}>
          <AppText color={colors.watchAccent} style={t(inner * 0.052)}>
            {title}
          </AppText>
          <AppText color={colors.watchText} style={t(inner * 0.052)}>
            10:09
          </AppText>
        </View>
        <View style={{ flex: 1 }}>{children}</View>
        <PageDots active={page} unit={inner * 0.018} />
      </View>
    </View>
  );
}

function PageDots({ active, unit }: { active: number; unit: number }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'center',
        gap: unit * 1.6,
      }}>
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

export function ReadinessFace({ size, scenario }: FaceProps) {
  const g = size * 0.5;
  const stroke = g * 0.075;
  const r = g / 2 - stroke;
  const from = -140;
  const to = 140;
  const score = scenario ? scenario.readiness.score : READINESS.score;
  const split = from + ((to - from) * score) / 100;
  return (
    <WatchFrame size={size} shape="square" title="Readiness" page={0}>
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          gap: size * 0.04,
        }}>
        <View
          style={{
            width: g,
            height: g,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Svg width={g} height={g} style={{ position: 'absolute' }}>
            <Path
              d={arc(g / 2, g / 2, r, split, to)}
              stroke={colors.watchTrack}
              strokeWidth={stroke}
              fill="none"
              strokeLinecap="round"
            />
            <Path
              d={arc(g / 2, g / 2, r, from, split)}
              stroke={colors.watchAccent}
              strokeWidth={stroke}
              fill="none"
              strokeLinecap="round"
            />
          </Svg>
          <AppText color={colors.watchText} style={t(g * 0.36, 'bold')}>
            {score}
          </AppText>
          <AppText color={colors.watchMuted} style={t(g * 0.08, 'medium')}>
            of 100
          </AppText>
        </View>
        <AppText color={colors.watchText} style={[t(size * 0.042, 'medium'), { textAlign: 'center' }]}>
          Recovered well. Fine for a hard session.
        </AppText>
        <AppText color={colors.watchMuted} style={[t(size * 0.032, 'medium'), { textAlign: 'center' }]}>
          Not a medical reading
        </AppText>
      </View>
    </WatchFrame>
  );
}

/** Sleep stages through the night: d = deep, r = REM, l = light, a = awake. */
const STAGES = 'dlardlldaldla'.split('');
const STAGE_STYLE: Record<string, { color: string; h: number }> = {
  d: { color: colors.watchAccent, h: 1 },
  r: { color: colors.watchBarLight, h: 0.85 },
  l: { color: colors.watchBar, h: 0.55 },
  a: { color: colors.watchBar, h: 0.3 },
};

export function SleepFace({ size, scenario }: FaceProps) {
  const chartH = size * 0.13;
  return (
    <WatchFrame size={size} shape="square" title="Sleep" page={1}>
      <View style={{ flex: 1, justifyContent: 'center', gap: size * 0.025 }}>
        <AppText color={colors.watchText} style={t(size * 0.12, 'bold')}>
          {METRIC_DETAIL.sleep.hero}
        </AppText>
        <AppText color={colors.watchMuted} style={t(size * 0.04, 'medium')}>
          00:36 – 07:48 · +38m vs avg
        </AppText>
        <View
          style={{
            height: chartH,
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: size * 0.008,
            marginTop: size * 0.02,
          }}>
          {STAGES.map((s, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                height: chartH * STAGE_STYLE[s].h,
                backgroundColor: STAGE_STYLE[s].color,
              }}
            />
          ))}
        </View>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            marginTop: size * 0.015,
          }}>
          <AppText color={colors.watchText} style={t(size * 0.038, 'medium')}>
            <AppText color={colors.watchAccent} style={t(size * 0.038)}>
              ●{' '}
            </AppText>
            Deep 1h 34m
          </AppText>
          <AppText color={colors.watchText} style={t(size * 0.038, 'medium')}>
            REM 1h 48m
          </AppText>
        </View>
      </View>
    </WatchFrame>
  );
}

/**
 * The multi-metric alert on the wrist. Several readings drifting together is the finding
 * worth surfacing; one high heart rate is not, so the face names the count first.
 */
export function PatternFace({ size, scenario, onBreathe }: FaceProps & { onBreathe?: () => void }) {
  const pattern = scenario ? scenario.pattern : PATTERN;
  const btnH = size * 0.105;

  if (!pattern) {
    return (
      <WatchFrame size={size} shape="square" title="Pattern" page={5}>
        <View style={{ flex: 1, justifyContent: 'center', gap: size * 0.025 }}>
          <AppText color={colors.watchMuted} style={t(size * 0.034, 'bold')}>
            NOTHING UNUSUAL
          </AppText>
          <AppText color={colors.watchText} style={t(size * 0.055, 'semibold')}>
            All readings sit inside your normal range.
          </AppText>
          <AppText color={colors.watchMuted} style={t(size * 0.036, 'medium')}>
            You will feel a buzz if that changes.
          </AppText>
        </View>
      </WatchFrame>
    );
  }
  const btn = (label: string, bg: string, onPress?: () => void) => (
    <Pressable
      role="button"
      aria-label={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height: btnH,
        borderRadius: radius.pill,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.75 : 1,
      })}>
      <AppText color={colors.watchText} style={t(size * 0.042, 'semibold')}>
        {label}
      </AppText>
    </Pressable>
  );

  return (
    <WatchFrame size={size} shape="square" title="Pattern" page={5}>
      <View style={{ flex: 1, justifyContent: 'center', gap: size * 0.018 }}>
        <AppText color={colors.watchAccent} style={t(size * 0.034, 'bold')}>
          {pattern.window.toUpperCase()}
        </AppText>
        <AppText color={colors.watchText} style={t(size * 0.055, 'semibold')}>
          {pattern.title}
        </AppText>

        <View style={{ gap: size * 0.012, marginTop: size * 0.015 }}>
          {pattern.changes.slice(0, 3).map((c) => (
            <View key={c.key} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 6 }}>
              <AppText color={colors.watchMuted} style={t(size * 0.036, 'medium')} numberOfLines={1}>
                {c.label}
              </AppText>
              <AppText color={colors.watchAccent} style={t(size * 0.036, 'bold')}>
                {c.change}
              </AppText>
            </View>
          ))}
          <AppText color={colors.watchMuted} style={t(size * 0.032, 'medium')}>
            {`and ${pattern.changes.length - 3} more · see the app`}
          </AppText>
        </View>

        <View
          style={{
            flexDirection: 'row',
            gap: size * 0.03,
            marginTop: size * 0.022,
          }}>
          {btn('Breathe', colors.watchAccent, onBreathe)}
          {btn('Later', colors.watchTrack)}
        </View>
      </View>
    </WatchFrame>
  );
}

/** Respiratory rate and skin temperature: the two overnight readings the old faces left out. */
export function BodyFace({ size, scenario }: FaceProps) {
  const rows = [
    {
      label: 'RESPIRATORY',
      value: METRIC_DETAIL.respiratory.hero,
      note: 'Normal for you',
    },
    {
      label: 'SKIN TEMP',
      value: METRIC_DETAIL.temperature.hero,
      note: 'From your normal',
    },
  ];

  return (
    <WatchFrame size={size} shape="round" title="Body" page={3}>
      <View style={{ flex: 1, justifyContent: 'center', gap: size * 0.045 }}>
        {rows.map((r) => (
          <View key={r.label} style={{ gap: 2 }}>
            <AppText color={colors.watchMuted} style={[t(size * 0.03, 'medium'), { letterSpacing: 0.8 }]}>
              {r.label}
            </AppText>
            <AppText color={colors.watchText} style={t(size * 0.085, 'bold')}>
              {r.value}
            </AppText>
            <AppText color={colors.watchMuted} style={t(size * 0.032, 'medium')}>
              {r.note}
            </AppText>
          </View>
        ))}
      </View>
    </WatchFrame>
  );
}

const HR_TRACE = [6, 7, 5, 8, 6, 9, 5, 7, 6, 8, 4, 10, 6, 8, 7, 9, 7, 8];

export function HeartFace({ size, scenario }: FaceProps) {
  const w = size * 0.62;
  const h = size * 0.09;
  const step = w / (HR_TRACE.length - 1);
  const points = HR_TRACE.map((v, i) => `${i * step},${h - (v / 10) * h}`).join(' ');
  return (
    <WatchFrame size={size} shape="round" title="Heart" page={2}>
      <View style={{ flex: 1, justifyContent: 'center', gap: size * 0.035 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <AppText color={colors.watchText} style={t(size * 0.14, 'bold')}>
            72
          </AppText>
          <AppText color={colors.watchMuted} style={t(size * 0.042, 'medium')}>
            bpm now
          </AppText>
        </View>
        <Svg width={w} height={h + 2}>
          <Polyline points={points} fill="none" stroke={colors.watchAccent} strokeWidth={1.75} strokeLinejoin="round" />
        </Svg>
        <View style={{ flexDirection: 'row', gap: size * 0.12 }}>
          {[
            ['HRV', METRIC_DETAIL.hrv.hero],
            ['RESTING', METRIC_DETAIL.rhr.hero],
          ].map(([label, value]) => (
            <View key={label}>
              <AppText color={colors.watchMuted} style={[t(size * 0.03, 'medium'), { letterSpacing: 0.8 }]}>
                {label}
              </AppText>
              <AppText color={colors.watchText} style={t(size * 0.055, 'bold')}>
                {value}
              </AppText>
            </View>
          ))}
        </View>
      </View>
    </WatchFrame>
  );
}

export function ActivityFace({ size, scenario }: FaceProps) {
  const g = size * 0.4;
  const stroke = g * 0.07;
  const r = g / 2 - stroke;
  const pct = 6420 / 8000;
  return (
    <WatchFrame size={size} shape="round" title="Activity" page={4}>
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          gap: size * 0.04,
        }}>
        <View
          style={{
            width: g,
            height: g,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Svg width={g} height={g} style={{ position: 'absolute' }}>
            <Circle cx={g / 2} cy={g / 2} r={r} stroke={colors.watchTrack} strokeWidth={stroke} fill="none" />
            <Path
              d={arc(g / 2, g / 2, r, 0, 360 * pct)}
              stroke={colors.watchText}
              strokeWidth={stroke}
              fill="none"
              strokeLinecap="round"
            />
          </Svg>
          <AppText color={colors.watchText} style={t(g * 0.22, 'bold')}>
            {METRIC_DETAIL.steps.hero}
          </AppText>
          <AppText color={colors.watchMuted} style={t(g * 0.075, 'medium')}>
            of 8,000 steps
          </AppText>
        </View>
        <AppText color={colors.watchText} style={t(size * 0.042, 'medium')}>
          {`${METRIC_DETAIL.active.hero} active today`}
        </AppText>
      </View>
    </WatchFrame>
  );
}
