import { Image } from 'expo-image';
import { memo, useEffect, useMemo } from 'react';
import { PixelRatio, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Ellipse, Path } from 'react-native-svg';

import { duration, travel } from '@/constants/motion';

/**
 * The VitaliQ mascot, drawn from the approved artwork in `assets/mascot/transparent/` (see its
 * manifest.json). The seven labelled poses plus `main`, the welcome illustration. Poses follow
 * data state only, never what the readings say (see `mascotPose` / `mascotAction`). The one
 * exception is the watch faces, where each face reacts to its own numbers (`faceMascot`).
 *
 * Motion, all built on the existing art:
 * - Settle: every pose change fades in with a small drop; props follow a beat later.
 * - Breathe + Blink: idle motion. A slow 1.5% scale from the feet, and on Calm an eyelid drawn over
 *   the eyes every few seconds. On by default for the idle poses (Calm, Resting), off elsewhere.
 * - Actions, played once on a puppet rig cut from the art (assets/mascot/parts): Nod (Calm's head
 *   dips twice), Shrug (Calm's arms lift and swing out while the head sinks), Wave (Pleased's raised
 *   arm swings) and Slump (Apologetic's head drops and the body sags, and stays). Point is only the
 *   pointing drawn in the Patient pose.
 * Reduced motion turns all of it off; Slump then shows its end position directly.
 */
export type MascotPose = 'main' | 'calm' | 'attentive' | 'working' | 'pleased' | 'patient' | 'apologetic' | 'resting';
export type MascotAction = 'nod' | 'shrug' | 'slump' | 'wave';

type Art = { source: number; props?: number; w: number; h: number };

// Metro needs static requires. Sizes are the PNGs' pixel sizes, from manifest.json.
const ART: Record<MascotPose, Art> = {
  main: { source: require('../../../assets/mascot/transparent/mascot-main.png'), w: 1257, h: 1388 },
  calm: {
    source: require('../../../assets/mascot/transparent/mascot-calm.png'),
    props: require('../../../assets/mascot/transparent/props/mascot-calm-props.png'),
    w: 648,
    h: 631,
  },
  attentive: {
    source: require('../../../assets/mascot/transparent/mascot-attentive.png'),
    props: require('../../../assets/mascot/transparent/props/mascot-attentive-props.png'),
    w: 648,
    h: 631,
  },
  working: {
    source: require('../../../assets/mascot/transparent/mascot-working.png'),
    props: require('../../../assets/mascot/transparent/props/mascot-working-props.png'),
    w: 648,
    h: 631,
  },
  pleased: {
    source: require('../../../assets/mascot/transparent/mascot-pleased.png'),
    props: require('../../../assets/mascot/transparent/props/mascot-pleased-props.png'),
    w: 648,
    h: 631,
  },
  patient: {
    source: require('../../../assets/mascot/transparent/mascot-patient.png'),
    props: require('../../../assets/mascot/transparent/props/mascot-patient-props.png'),
    w: 648,
    h: 631,
  },
  apologetic: {
    source: require('../../../assets/mascot/transparent/mascot-apologetic.png'),
    props: require('../../../assets/mascot/transparent/props/mascot-apologetic-props.png'),
    w: 648,
    h: 631,
  },
  resting: {
    source: require('../../../assets/mascot/transparent/mascot-resting.png'),
    props: require('../../../assets/mascot/transparent/props/mascot-resting-props.png'),
    w: 648,
    h: 631,
  },
};

/**
 * The puppet rig: each action's pose cut into parts on the same 648x631 canvas as the pose, so the
 * parts stack back into the original exactly. `base` is everything that does not move, with the
 * areas a moving part covered refilled in the body's own colour. Pivots are in canvas pixels.
 */
const RIG = {
  calm: {
    base: require('../../../assets/mascot/parts/calm-base.png'),
    head: { src: require('../../../assets/mascot/parts/calm-head.png'), pivot: [325, 352] },
    armL: { src: require('../../../assets/mascot/parts/calm-armL.png'), pivot: [200, 365] },
    armR: { src: require('../../../assets/mascot/parts/calm-armR.png'), pivot: [452, 365] },
  },
  pleased: {
    base: require('../../../assets/mascot/parts/pleased-base.png'),
    arm: { src: require('../../../assets/mascot/parts/pleased-arm.png'), pivot: [505, 330] },
  },
  apologetic: {
    base: require('../../../assets/mascot/parts/apologetic-base.png'),
    head: { src: require('../../../assets/mascot/parts/apologetic-head.png'), pivot: [300, 316] },
  },
} as const;

/** The pose each action is rigged on. An action asked of any other pose does not play. */
const RIGGED: Record<MascotAction, MascotPose> = { nod: 'calm', shrug: 'calm', wave: 'pleased', slump: 'apologetic' };

/**
 * Never draw the art past 2x its pixel size, or it turns visibly soft. With the 4x masters (poses
 * 648 px, main 1257 px) this cap no longer bites at any size the app uses; it stays as a guard.
 */
const MAX_UPSCALE = 2;

/** The box keeps the main illustration's proportions so the layout never moves between poses. */
const BOX_ASPECT = ART.main.h / ART.main.w;

/** Idle poses breathe (and Calm blinks) unless told otherwise. */
const IDLE = new Set<MascotPose>(['calm', 'resting']);

const BREATHE_MS = 2400;
const BLINK_EVERY_MS = 4200;

/**
 * Calm's eyes in the 648x631 canvas, measured from mascot-calm.png. The blink draws a lid of the
 * surrounding skin colour over each eye with a closed-eye line, the same way the closed-eye poses
 * (Working, Resting) draw them.
 * shortcut: lid colour is one flat sample of the head; if the art is ever recoloured, re-sample it.
 */
const CALM_EYES = [
  { cx: 248, cy: 215, rx: 54, ry: 48 },
  { cx: 405, cy: 215, rx: 55, ry: 48 },
];
const LID = '#7464FD';
const LASH = '#1E1A4D';

type Props = {
  size: number;
  pose?: MascotPose;
  /** One-shot action played when this pose appears. */
  action?: MascotAction | null;
  /** Idle motion (Breathe, and Blink on Calm). Defaults to on for idle poses only. */
  breathe?: boolean;
  showProps?: boolean;
  /** Change it to replay Settle and the action without changing the pose. */
  replayKey?: string | number;
};

/** Decorative: whatever hosts it announces the state in words. */
function MascotBase({ size, pose = 'calm', action = null, breathe, showProps = true, replayKey }: Props) {
  const art = ART[pose];
  const w = Math.min(size, (art.w * MAX_UPSCALE) / PixelRatio.get());
  const h = (w * art.h) / art.w;
  const reduced = useReducedMotion();
  const idle = (breathe ?? IDLE.has(pose)) && !reduced;

  const settle = useMemo(() => FadeInDown.duration(duration.base).withInitialValues({ opacity: 0, translateY: -travel.sm }), []);
  const propsIn = useMemo(() => FadeIn.duration(duration.base).delay(duration.fast), []);

  return (
    <View aria-hidden style={{ width: size, height: size * BOX_ASPECT, alignItems: 'center', justifyContent: 'flex-end' }}>
      {/* One transform owner per view, so no animation overwrites another: the outer view owns
          Settle (a layout animation) and remounts per pose and action; Breathe owns the next one;
          each rig part owns its own. */}
      <Animated.View key={`${pose}-${action ?? ''}-${replayKey ?? ''}`} entering={settle} style={{ width: w, height: h }}>
        <BreatheLayer on={idle} w={w} h={h}>
          {action && RIGGED[action] === pose ? (
            <Rig action={action} reduced={reduced} blink={pose === 'calm' && idle} w={w} h={h} />
          ) : (
            <>
              <Image source={art.source} style={{ width: w, height: h }} contentFit="contain" accessible={false} />
              {pose === 'calm' ? <Blink on={idle} w={w} h={h} /> : null}
            </>
          )}
          {art.props && showProps ? (
            // Opacity only, so it never competes with a transform; props move with the body.
            <Animated.View entering={propsIn} style={{ position: 'absolute', left: 0, top: 0 }}>
              <Image source={art.props} style={{ width: w, height: h }} contentFit="contain" accessible={false} />
            </Animated.View>
          ) : null}
        </BreatheLayer>
      </Animated.View>
    </View>
  );
}

function BreatheLayer({ on, w, h, children }: { on: boolean; w: number; h: number; children: React.ReactNode }) {
  const breath = useSharedValue(1);
  useEffect(() => {
    if (!on) {
      breath.value = 1;
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    breath.value = withRepeat(
      withSequence(withTiming(1.015, { duration: BREATHE_MS, easing: ease }), withTiming(1, { duration: BREATHE_MS, easing: ease })),
      -1,
    );
  }, [on, breath]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: breath.value }] }));
  return <Animated.View style={[{ width: w, height: h, transformOrigin: 'bottom' }, style]}>{children}</Animated.View>;
}

/**
 * Plays one action on the rig, once, on mount. Nod, Shrug and Wave return to rest; Slump stays down.
 * Values are in canvas pixels and scaled to the rendered size.
 */
function Rig({ action, reduced, blink, w, h }: { action: MascotAction; reduced: boolean; blink: boolean; w: number; h: number }) {
  const k = w / ART.calm.w; // every rigged pose shares the 648 px canvas
  const headY = useSharedValue(0);
  const headSquash = useSharedValue(1);
  const lift = useSharedValue(0);
  const swing = useSharedValue(0); // degrees
  const sag = useSharedValue(1);
  useEffect(() => {
    const ease = Easing.inOut(Easing.quad);
    const go = (to: number, ms = 180) => withTiming(to, { duration: ms, easing: ease });
    const start = duration.base; // let Settle land first
    if (action === 'slump') {
      if (reduced) {
        headY.value = 14;
        sag.value = 0.97;
        return;
      }
      const drop = { duration: 560, easing: Easing.out(Easing.cubic) };
      headY.value = withDelay(start, withTiming(14, drop));
      sag.value = withDelay(start, withTiming(0.97, drop));
      return;
    }
    if (reduced) return;
    if (action === 'nod') {
      headY.value = withDelay(start, withSequence(go(16), go(0), go(16), go(0)));
      headSquash.value = withDelay(start, withSequence(go(0.95), go(1), go(0.95), go(1)));
    } else if (action === 'shrug') {
      const up = (to: number) => withDelay(start, withSequence(go(to, 220), withDelay(320, go(0, 260))));
      lift.value = up(-10);
      swing.value = up(7);
      headY.value = up(8);
    } else {
      swing.value = withDelay(start, withSequence(go(10), go(-10), go(10), go(-10), go(6), go(0)));
    }
  }, [action, reduced, headY, headSquash, lift, swing, sag]);

  const headStyle = useAnimatedStyle(() => ({ transform: [{ translateY: headY.value * k }, { scaleY: headSquash.value }] }));
  const armLStyle = useAnimatedStyle(() => ({ transform: [{ translateY: lift.value * k }, { rotate: `${swing.value}deg` }] }));
  const armRStyle = useAnimatedStyle(() => ({ transform: [{ translateY: lift.value * k }, { rotate: `${-swing.value}deg` }] }));
  const waveStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${swing.value}deg` }] }));
  const sagStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: sag.value }] }));

  const part = (src: number, style?: object, pivot?: readonly number[], extra?: React.ReactNode) => (
    <Animated.View
      style={[
        { position: 'absolute', left: 0, top: 0, width: w, height: h },
        pivot ? { transformOrigin: [pivot[0] * k, pivot[1] * k, 0] } : null,
        style,
      ]}>
      <Image source={src} style={{ width: w, height: h }} contentFit="contain" accessible={false} />
      {extra}
    </Animated.View>
  );

  if (action === 'wave') {
    return (
      <View style={{ width: w, height: h }}>
        {part(RIG.pleased.base)}
        {part(RIG.pleased.arm.src, waveStyle, RIG.pleased.arm.pivot)}
      </View>
    );
  }
  if (action === 'slump') {
    return (
      <Animated.View style={[{ width: w, height: h, transformOrigin: 'bottom' }, sagStyle]}>
        {part(RIG.apologetic.base)}
        {part(RIG.apologetic.head.src, headStyle, RIG.apologetic.head.pivot)}
      </Animated.View>
    );
  }
  return (
    <View style={{ width: w, height: h }}>
      {part(RIG.calm.base)}
      {part(RIG.calm.head.src, headStyle, RIG.calm.head.pivot, <Blink on={blink} w={w} h={h} />)}
      {part(RIG.calm.armL.src, armLStyle, RIG.calm.armL.pivot)}
      {part(RIG.calm.armR.src, armRStyle, RIG.calm.armR.pivot)}
    </View>
  );
}

/** Calm's blink: lids fade in for a moment every few seconds. Opacity only, on its own view. */
function Blink({ on, w, h }: { on: boolean; w: number; h: number }) {
  const shut = useSharedValue(0);
  useEffect(() => {
    if (!on) {
      shut.value = 0;
      return;
    }
    shut.value = withRepeat(
      withSequence(withDelay(BLINK_EVERY_MS, withTiming(1, { duration: 70 })), withTiming(1, { duration: 60 }), withTiming(0, { duration: 110 })),
      -1,
    );
  }, [on, shut]);
  const style = useAnimatedStyle(() => ({ opacity: shut.value }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: w, height: h }, style]}>
      <Svg width={w} height={h} viewBox={`0 0 ${ART.calm.w} ${ART.calm.h}`}>
        {CALM_EYES.map((e) => (
          <Ellipse key={e.cx} cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} fill={LID} />
        ))}
        {CALM_EYES.map((e) => (
          <Path
            key={`l${e.cx}`}
            d={`M${e.cx - e.rx * 0.78} ${e.cy + e.ry * 0.1} Q${e.cx} ${e.cy + e.ry * 0.7} ${e.cx + e.rx * 0.78} ${e.cy + e.ry * 0.1}`}
            stroke={LASH}
            strokeWidth={11}
            strokeLinecap="round"
            fill="none"
          />
        ))}
      </Svg>
    </Animated.View>
  );
}

export const Mascot = memo(MascotBase);
