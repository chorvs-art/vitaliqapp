import { router } from 'expo-router';
import { BatteryCharging, ChevronLeft } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  ActivityFace,
  BodyFace,
  HeartFace,
  PatternFace,
  SleepFace,
  TodayFace,
} from '@/components/watch-faces';
import { mascotAction, mascotPose } from '@/components/overview-model';
import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/button';
import { Mascot } from '@/components/ui/mascot';
import { Card } from '@/components/ui/screen';
import { fonts, HAIRLINE, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import type { LivePhase } from '@/health/pipeline';
import { useColors, useTheme } from '@/state/theme';
import { useWatchLink } from '@/state/watch-link';
import { faceModel } from '@/watch/face-model';

/** Same order, and the same six, as the faces on the band itself. */
const FACES = [
  { key: 'today', caption: 'Today', Face: TodayFace },
  { key: 'sleep', caption: 'Sleep', Face: SleepFace },
  { key: 'heart', caption: 'Heart', Face: HeartFace },
  { key: 'body', caption: 'Body', Face: BodyFace },
  { key: 'activity', caption: 'Activity', Face: ActivityFace },
  { key: 'pattern', caption: 'Pattern', Face: PatternFace },
] as const;

/**
 * The paired band: what it is showing right now, and what it last reported about itself.
 *
 * The faces are drawn from this phone's own copy of the readings, so this screen is a check on
 * the collection rather than a mirror of the wrist. When the band is out of range the faces
 * keep showing the last readings it sent, and the line above them says when that was.
 */
export default function WatchScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const watch = useWatchLink();
  const [page, setPage] = useState(0);

  // width is 0 during the web server render, so keep a sane floor.
  const faceSize = Math.max(220, Math.min(width - PAGE_X * 2 - 40, 320));
  const model = faceModel(watch.live);

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.paper,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
      }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: PAGE_X - 10,
          paddingTop: space.sm,
        }}>
        <Pressable
          role="button"
          aria-label="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/you'))}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <ChevronLeft size={24} color={colors.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <AppText variant="title" role="heading" aria-level={1} style={{ fontSize: 22, lineHeight: 28 }}>
            {watch.device?.name ?? watch.found?.name ?? 'VITALIQ Band'}
          </AppText>
          <DeviceLine />
        </View>
      </View>

      {watch.paired ? (
        <>
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={32}
            onScroll={(e) => {
              const next = Math.round(e.nativeEvent.contentOffset.x / width);
              if (next !== page) setPage(next);
            }}
            style={{ flexGrow: 0, marginTop: space.xl }}>
            {FACES.map(({ key, caption, Face }) => (
              <View key={key} style={{ width, alignItems: 'center', gap: space.xl }}>
                <Face size={faceSize} model={model} />
                <AppText variant="heading" color={colors.muted} style={{ fontFamily: fonts.medium }}>
                  {caption}
                </AppText>
              </View>
            ))}
          </ScrollView>

          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: space.xl }} aria-hidden>
            {FACES.map((f, i) => (
              <View
                key={f.key}
                style={{
                  width: i === page ? 18 : 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: i === page ? colors.accent : colors.bar,
                }}
              />
            ))}
          </View>

          <Companion phase={watch.live?.phase ?? null} />

          <View style={{ marginTop: 'auto', paddingHorizontal: PAGE_X, paddingBottom: space.lg }}>
            <Pressable
              role="button"
              aria-label="Unpair this band"
              onPress={() => void watch.unpair()}
              style={({ pressed }) => ({ minHeight: TOUCH, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
              <AppText variant="captionStrong" color={colors.link} style={{ textAlign: 'center' }}>
                Unpair this band
              </AppText>
            </Pressable>
          </View>
        </>
      ) : (
        <PairPanel />
      )}
    </View>
  );
}

/** One honest line about the device: what it reported, or that it did not answer. */
function DeviceLine() {
  const colors = useColors();
  const watch = useWatchLink();

  if (!watch.available) return <AppText variant="caption" color={colors.muted}>No device link in this build</AppText>;
  if (!watch.paired) {
    return (
      <AppText variant="caption" color={colors.muted}>
        {watch.found ? `${watch.found.model} found · firmware ${watch.found.firmware}` : 'Looking for a band…'}
      </AppText>
    );
  }

  const device = watch.device;
  const phase = watch.live?.phase;
  const text =
    phase === 'out-of-range'
      ? 'Out of range · showing the last readings it sent'
      : phase === 'not-worn'
        ? 'Not on your wrist · not recording'
        : device
          ? `${device.worn ? 'On your wrist' : 'Off your wrist'} · ${device.battery}% battery · firmware ${device.firmware}`
          : 'Connecting…';

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {device?.charging ? <BatteryCharging size={13} color={colors.good} strokeWidth={2} /> : null}
      <AppText variant="caption" color={phase === 'out-of-range' ? colors.warn : colors.muted} style={{ flexShrink: 1 }}>
        {text}
      </AppText>
    </View>
  );
}

/**
 * The mascot, reading the same phase the band's own screen reads for its companion (see
 * watch.html's `drawCompanion`), so the wrist and the phone never show two different moods.
 */
function Companion({ phase }: { phase: LivePhase | null }) {
  const colors = useColors();
  const text =
    phase === 'out-of-range'
      ? 'Out of range — showing the last readings it sent.'
      : phase === 'not-worn'
        ? 'Off your wrist — not recording.'
        : phase === 'loading'
          ? 'Connecting…'
          : phase === 'ready'
            ? 'Synced and recording.'
            : phase === 'permission-required'
              ? 'Needs permission to read its readings.'
              : phase === 'insufficient-history'
                ? 'Still learning your normal.'
                : phase === 'no-data' || phase === 'idle'
                  ? 'Nothing recorded yet.'
                  : 'Something went wrong talking to the band.';

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        marginTop: space.xl,
        paddingHorizontal: PAGE_X,
      }}>
      <Mascot
        size={48}
        pose={mascotPose(phase)}
        action={mascotAction(phase)}
        replayKey={phase ?? 'none'}
        breathe={false}
      />
      <AppText variant="caption" color={colors.muted} style={{ flex: 1 }}>
        {text}
      </AppText>
    </View>
  );
}

/**
 * Pairing. The code is shown on the band, typed here, and exchanged once for a token this
 * phone keeps; it is not a password and is never stored. A wrong code says so plainly rather
 * than failing silently, and repeated wrong codes are refused by the band itself.
 */
function PairPanel() {
  const { colors, scheme } = useTheme();
  const watch = useWatchLink();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    const outcome = await watch.pair(code);
    if (outcome.ok) setCode('');
    else setError(outcome.message);
  };

  if (!watch.available) {
    return (
      <AppText variant="body" color={colors.muted} style={{ margin: PAGE_X, lineHeight: 22 }}>
        This build cannot pair with a band. Your readings come from Health Connect on this phone.
      </AppText>
    );
  }

  return (
    <Card style={{ margin: PAGE_X, padding: space.xl, gap: space.md, alignItems: 'center' }}>
      <Mascot size={88} pose="patient" breathe={false} />
      <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold, alignSelf: 'stretch' }}>
        Pair your band
      </AppText>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19, alignSelf: 'stretch' }}>
        Open the band and enter the six-digit code on its screen. Once paired, it sends its readings to this
        phone, where they are analysed. Nothing is uploaded.
      </AppText>

      <TextInput
        value={code}
        onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        placeholder="000000"
        placeholderTextColor={colors.muted}
        aria-label="Pairing code from the band"
        maxLength={6}
        style={{
          alignSelf: 'stretch',
          marginTop: space.sm,
          minHeight: TOUCH,
          paddingHorizontal: space.md,
          borderRadius: radius.card,
          borderWidth: HAIRLINE,
          borderColor: scheme === 'light' ? colors.hairline : colors.bar,
          backgroundColor: colors.paper,
          color: colors.ink,
          fontFamily: fonts.semibold,
          fontSize: 22,
          letterSpacing: 6,
          textAlign: 'center',
        }}
      />

      {error ? (
        <AppText variant="caption" color={colors.warn} accessibilityRole="alert" style={{ lineHeight: 19, alignSelf: 'stretch' }}>
          {error}
        </AppText>
      ) : null}

      <Button
        label={watch.busy ? 'Pairing…' : 'Pair'}
        onPress={() => void submit()}
        disabled={code.length !== 6 || watch.busy}
        style={{ alignSelf: 'stretch' }}
      />

      <AppText variant="stamp" color={colors.muted} style={{ lineHeight: 18, alignSelf: 'stretch' }}>
        {watch.found ? `${watch.found.name} found nearby.` : 'No band has answered yet. Check it is switched on.'}
      </AppText>
    </Card>
  );
}
