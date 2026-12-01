import { memo } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';

import { mascotPalette as P } from '@/constants/theme';

/**
 * Data state only, never a mood about the readings: a sad face on a statistical change would be
 * a health judgement the engine refuses to make.
 * - resting: nothing read yet (loading)
 * - attentive: looking down at the button below (read access needed)
 * - neutral: readings in, or a demo/sample
 * - puzzled: the source could not be read (error, unavailable, unsupported)
 */
export type MascotPose = 'neutral' | 'resting' | 'attentive' | 'puzzled';

const VIEW_W = 200;
const VIEW_H = 215;

/** A rounded back plate: base on the body, point `h` above it. */
function plate(cx: number, base: number, h: number, w: number) {
  return `M${cx - w} ${base} Q${cx - w * 0.25} ${base - h * 1.08} ${cx} ${base - h} Q${cx + w * 0.25} ${base - h * 1.08} ${cx + w} ${base} Z`;
}

/** Crest plates rise and fall like a pulse line: small, small, tall, small, small. */
const CREST: readonly [number, number, number, number][] = [
  [60, 62, 9, 8],
  [79, 50, 15, 9],
  [100, 45, 27, 10],
  [121, 50, 15, 9],
  [140, 62, 9, 8],
];

const GAZE: Record<Exclude<MascotPose, 'resting'>, [number, number]> = {
  neutral: [1, 2],
  attentive: [0, 6],
  puzzled: [-3, -3],
};

const MOUTH: Record<MascotPose, string> = {
  neutral: 'M92 112 Q100 118 108 112',
  attentive: 'M93 112 Q100 117 107 112',
  resting: 'M94 112 Q100 116 106 112',
  puzzled: 'M93 113 Q96.5 110 100 113 Q103.5 116 107 113',
};

/**
 * The VITALIQ mascot: an original purple dinosaur drawn for this app. Violet body, leaf-green back
 * plates in a pulse rhythm, a lilac belly and muzzle, big eyes, a small closed smile, and the
 * companion watch on its left wrist. Mood reference only came from `docs/ui-inspo/mascot-inspo.jpg`;
 * the face, silhouette and colour placement are its own (see docs/ui-inspo-analysis.md, B2.1).
 *
 * Decorative to assistive tech: the status orbit around it announces the state.
 */
function MascotBase({ size, pose = 'neutral' }: { size: number; pose?: MascotPose }) {
  return (
    <View aria-hidden>
      <Svg width={size} height={(size * VIEW_H) / VIEW_W} viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}>
        {/* tail, low and curling up behind the leg on the viewer's right */}
        <Path
          d="M136 182 C160 194 188 186 194 164 C197 152 189 145 183 151 C179 155 183 163 176 169 C166 177 152 176 140 170 Z"
          fill={P.shade}
        />
        <Path d={plate(188, 150, 9, 5.5)} fill={P.plate} />
        <Path d={plate(171, 168, 8, 5)} fill={P.plate} />
        {CREST.map(([cx, base, h, w]) => (
          <Path key={cx} d={plate(cx, base, h, w)} fill={P.plate} />
        ))}

        {/* legs, body, belly */}
        <Ellipse cx={78} cy={198} rx={19} ry={13} fill={P.shade} />
        <Ellipse cx={122} cy={198} rx={19} ry={13} fill={P.shade} />
        <Ellipse cx={100} cy={150} rx={54} ry={50} fill={P.body} />
        <Ellipse cx={100} cy={160} rx={33} ry={34} fill={P.belly} />

        {/* arms, and the watch on the character's left wrist */}
        <Ellipse cx={50} cy={146} rx={12} ry={20} rotation={22} origin="50, 146" fill={P.body} />
        <Ellipse cx={150} cy={146} rx={12} ry={20} rotation={-22} origin="150, 146" fill={P.body} />
        <Rect x={141} y={150} width={20} height={8} rx={3} rotation={-22} origin="151, 154" fill={P.pupil} />
        <Circle cx={152} cy={154} r={6.5} fill={P.watchFace} stroke={P.pupil} strokeWidth={2} />
        <Path
          d="M147.5 154.5 L150 154.5 L151.5 151.5 L153 157 L154.5 154.5 L156.5 154.5"
          fill="none"
          stroke={P.pupil}
          strokeWidth={1.2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* head, muzzle, nostrils, cheek marks */}
        <Ellipse cx={100} cy={86} rx={51} ry={44} fill={P.body} />
        <Ellipse cx={100} cy={106} rx={27} ry={16} fill={P.muzzle} />
        <Circle cx={92} cy={99} r={2.2} fill={P.shade} />
        <Circle cx={108} cy={99} r={2.2} fill={P.shade} />
        <Ellipse cx={59} cy={102} rx={7} ry={4} fill={P.plate} />
        <Ellipse cx={141} cy={102} rx={7} ry={4} fill={P.plate} />

        {/* eyes */}
        {pose === 'resting'
          ? [76, 124].map((cx) => (
              <Path
                key={cx}
                d={`M${cx - 12} 81 Q${cx} 90 ${cx + 12} 81`}
                fill="none"
                stroke={P.pupil}
                strokeWidth={3.2}
                strokeLinecap="round"
              />
            ))
          : [76, 124].map((cx) => {
              const [dx, dy] = GAZE[pose];
              return (
                <Eye key={cx} cx={cx} px={cx + dx} py={80 + dy} />
              );
            })}
        {pose === 'puzzled' ? <Path d="M113 60 L135 55" stroke={P.pupil} strokeWidth={3} strokeLinecap="round" /> : null}

        <Path d={MOUTH[pose]} fill="none" stroke={P.mouth} strokeWidth={3} strokeLinecap="round" />
      </Svg>
    </View>
  );
}

function Eye({ cx, px, py }: { cx: number; px: number; py: number }) {
  return (
    <>
      <Circle cx={cx} cy={80} r={14.5} fill={P.eye} />
      <Circle cx={px} cy={py} r={8.5} fill={P.pupil} />
      <Circle cx={px + 3} cy={py - 3.5} r={3} fill={P.eye} />
      <Circle cx={px - 3} cy={py + 3.5} r={1.4} fill={P.eye} />
    </>
  );
}

export const Mascot = memo(MascotBase);
