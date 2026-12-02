import { Redirect } from 'expo-router';
import { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { mascotPose } from '@/components/overview-model';
import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Mascot, type MascotAction, type MascotPose } from '@/components/ui/mascot';
import { Card, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { Toggle } from '@/components/ui/toggle';
import { PAGE_X, palettes, radius, space } from '@/constants/theme';
import type { LivePhase } from '@/health/pipeline';
import { useColors } from '@/state/theme';

/**
 * Temporary, development-only visual QA for the mascot. Renders the real Mascot component, art and
 * animations at the Health hero size. Selections live in component state only: nothing is
 * persisted, and nothing here reads health data, syncs, asks for permissions or calls an API.
 */

const POSES: { pose: MascotPose; label: string }[] = [
  { pose: 'main', label: 'Main' },
  { pose: 'calm', label: 'Calm' },
  { pose: 'attentive', label: 'Attentive' },
  { pose: 'working', label: 'Working' },
  { pose: 'pleased', label: 'Pleased' },
  { pose: 'patient', label: 'Patient' },
  { pose: 'apologetic', label: 'Apologetic' },
  { pose: 'resting', label: 'Resting' },
];

/** Every input the real mapping accepts, so the "used for" line comes from mascotPose itself. */
const PHASES: (LivePhase | null)[] = [null, 'idle', 'loading', 'unsupported', 'unavailable', 'permission-required', 'no-data', 'insufficient-history', 'ready', 'error'];
const usedFor = (pose: MascotPose) =>
  PHASES.filter((p) => mascotPose(p) === pose).map((p) => (p === null ? 'demo / sample' : p));

const BACKGROUNDS = [
  { key: 'light', label: 'Light', color: palettes.light.paper },
  { key: 'light-card', label: 'Light card', color: palettes.light.card },
  { key: 'dark', label: 'Dark', color: palettes.dark.paper },
  { key: 'dark-card', label: 'Dark card', color: palettes.dark.card },
  { key: 'accent', label: 'Accent', color: palettes.dark.accent },
] as const;

const SUPPORTED = [
  'Settle: fade and small drop on each pose change',
  'Breathe: slow 1.5% scale from the feet (idle poses)',
  'Blink: drawn eyelids on Calm every few seconds (idle)',
  'Props: fade in a beat after the pose',
  "Nod: Calm's head dips twice (rig)",
  "Shrug: Calm's arms lift and swing out, head sinks (rig)",
  "Wave: Pleased's raised arm swings (rig)",
  "Slump: Apologetic's head drops, body sags (rig)",
  'Point: only as drawn in the Patient pose',
];
const UNAVAILABLE = ['Point with a neutral face (no artwork)'];
/** Each action plays on the pose it is rigged on, so choosing one also shows that pose. */
const ACTIONS: { key: MascotAction | null; label: string; pose?: MascotPose }[] = [
  { key: null, label: 'None' },
  { key: 'nod', label: 'Nod', pose: 'calm' },
  { key: 'shrug', label: 'Shrug', pose: 'calm' },
  { key: 'wave', label: 'Wave', pose: 'pleased' },
  { key: 'slump', label: 'Slump', pose: 'apologetic' },
];

export default function MascotPreview() {
  if (!__DEV__) return <Redirect href="/" />;
  return <Preview />;
}

function Preview() {
  const colors = useColors();
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const size = Math.min(width - PAGE_X * 2, 300) * 0.48; // the same size the Health hero uses
  const [index, setIndex] = useState(0);
  const [replay, setReplay] = useState(0);
  const [breathe, setBreathe] = useState(true);
  const [action, setAction] = useState<MascotAction | null>(null);
  const [showProps, setShowProps] = useState(true);
  const [bg, setBg] = useState<(typeof BACKGROUNDS)[number]['key']>('dark');

  const current = POSES[index];
  const step = (d: number) => setIndex((i) => (i + d + POSES.length) % POSES.length);
  const background = BACKGROUNDS.find((b) => b.key === bg)!.color;
  const usage = usedFor(current.pose);

  return (
    <Screen header={<SubScreenHeader title="Mascot preview" subtitle="Development only. Nothing here is saved." fallback="/settings" />}>
      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.lg }}>
        <View
          style={{
            height: size * 1.35 + space.xxl,
            borderRadius: radius.tile,
            backgroundColor: background,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          {/* A new key remounts the real component, which replays its Settle entrance. */}
          <Mascot pose={current.pose} action={action} replayKey={replay} size={size} breathe={breathe} showProps={showProps} />
        </View>

        <View accessibilityLiveRegion="polite" style={{ gap: 2 }}>
          <AppText variant="title" style={{ fontSize: 22, lineHeight: 28 }}>
            {current.label}
          </AppText>
          <AppText variant="caption" color={colors.muted}>
            Used for: {usage.length ? usage.join(', ') : 'no app state (available, not mapped)'}
          </AppText>
        </View>

        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button tone="quiet" label="Previous" onPress={() => step(-1)} style={{ flex: 1 }} />
          <Button tone="quiet" label="Next" onPress={() => step(1)} style={{ flex: 1 }} />
        </View>
        <Button label="Replay Settle and action" onPress={() => setReplay((n) => n + 1)} />

        <SectionLabel>Action</SectionLabel>
        <View role="radiogroup" aria-label="Action" style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm }}>
          {ACTIONS.map((a) => (
            <Chip key={a.label} label={a.label} selected={a.key === action} onPress={() => {
                setAction(a.key);
                if (a.pose) setIndex(POSES.findIndex((p) => p.pose === a.pose));
                setReplay((n) => n + 1);
              }} />
          ))}
        </View>

        <SectionLabel>Pose</SectionLabel>
        <View role="radiogroup" aria-label="Pose" style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm }}>
          {POSES.map((p, i) => (
            <Chip key={p.pose} label={p.label} selected={i === index} onPress={() => setIndex(i)} />
          ))}
        </View>

        <SectionLabel>Background</SectionLabel>
        <View role="radiogroup" aria-label="Background" style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm }}>
          {BACKGROUNDS.map((b) => (
            <Chip key={b.key} label={b.label} selected={b.key === bg} onPress={() => setBg(b.key)} />
          ))}
        </View>

        <Card style={{ gap: space.md }}>
          <Row label="Idle motion" detail={reduced ? 'Off: the phone has reduced motion on' : breathe ? 'Breathe on; Blink on Calm' : 'Off'}>
            <Toggle label="Idle motion" value={breathe} onValueChange={setBreathe} />
          </Row>
          <Row label="Props layer" detail={current.pose === 'main' ? 'The main illustration has no props' : showProps ? 'Shown' : 'Hidden'}>
            <Toggle label="Props layer" value={showProps} onValueChange={setShowProps} />
          </Row>
        </Card>

        {reduced ? (
          <AppText variant="caption" color={colors.warn}>
            Reduced motion is on: Settle and the props fade jump to their end, Breathe, Blink, Nod and Wave do not run, and Slump shows its end position.
          </AppText>
        ) : null}

        <Card style={{ gap: space.xs }}>
          <AppText variant="captionStrong">Supported animations</AppText>
          {SUPPORTED.map((s) => (
            <AppText key={s} variant="caption" color={colors.muted}>
              ✓ {s}
            </AppText>
          ))}
          <AppText variant="captionStrong" style={{ marginTop: space.sm }}>
            Unavailable (no artwork)
          </AppText>
          <AppText variant="caption" color={colors.muted}>
            {UNAVAILABLE.join(' · ')}
          </AppText>
        </Card>
      </View>
    </Screen>
  );
}

function Row({ label, detail, children }: { label: string; detail: string; children: React.ReactNode }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyStrong">{label}</AppText>
        <AppText variant="caption" color={colors.muted}>
          {detail}
        </AppText>
      </View>
      {children}
    </View>
  );
}
