import { router } from 'expo-router';
import { Check, Minus, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import { AppText } from '@/components/ui/app-text';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { SourceConsentSection } from '@/components/source-consent';
import { VendorConnection } from '@/components/vendor-connection';
import { METRIC_DETAIL, SOURCES, WITHOUT_WEARABLE, type DataSource, type SourceState } from '@/data/sample';
import { liveStatusShort } from '@/health/dashboard';
import { useHealthData } from '@/state/health-data';
import { useWatchLink } from '@/state/watch-link';
import { useColors } from '@/state/theme';

/**
 * Where readings come from. VitaliQ reads whatever device a student already owns rather
 * than asking them to buy one, so this page is a list of sources and exactly which of the
 * eight readings each can supply.
 */
export default function ConnectScreen() {
  const colors = useColors();
  const { active } = useHealthData();
  const watch = useWatchLink();
  const [picked, setStates] = useState<Record<string, SourceState>>(
    Object.fromEntries(SOURCES.map((s) => [s.id, s.state])),
  );
  // The watch row reflects the real pairing, never the sample state.
  const states: Record<string, SourceState> = {
    ...picked,
    [WATCH_ID]: watch.paired ? 'connected' : watch.available ? 'available' : 'unavailable',
  };

  const toggle = (s: DataSource) => {
    // Pairing and unpairing happen on the watch screen, with a code, not with a switch here.
    if (s.id === WATCH_ID) {
      router.navigate('/watch');
      return;
    }
    setStates((prev) => ({
      ...prev,
      [s.id]: prev[s.id] === 'connected' ? 'available' : 'connected',
    }));
  };

  const connected = SOURCES.filter((s) => states[s.id] === 'connected');
  const covered = new Set(connected.flatMap((s) => s.provides));

  return (
    <Screen
      header={
        <SubScreenHeader
          title="Your data sources"
          subtitle="VitaliQ reads the device you already own. Connect one and the readings flow in on their own."
          fallback="/you"
        />
      }>
      {/* The only verified source state: the live Health Connect check. */}
      <View style={{ marginHorizontal: PAGE_X, marginTop: space.xl, gap: 4 }}>
        <AppText variant="bodyStrong">
          {liveStatusShort(active.live)}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          Checked on this phone. Grant or change access from the Today screen or in Health Connect settings.
        </AppText>
      </View>
      <SourceConsentSection />
      {/* The one real vendor connection. It shows "Connected" only after the server has verified
          the account, and reports plainly when this build has no server configured. */}
      <VendorConnection provider="google_health" />
      <View
        accessible
        accessibilityLabel={`${covered.size} of 8 readings covered by ${connected.length} connected sources`}
        style={{
          marginHorizontal: PAGE_X,
          marginTop: space.xxl,
          padding: space.xl,
          borderRadius: radius.tile,
          backgroundColor: colors.card,
          gap: space.md,
        }}>
        <AppText variant="label" caps color={colors.muted}>
          Coverage
        </AppText>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
          <AppText variant="hero" color={colors.ink} style={{ fontSize: 40, lineHeight: 44 }}>
            {covered.size}
          </AppText>
          <AppText variant="body" color={colors.muted}>
            of 8 readings
          </AppText>
        </View>
        <View style={{ flexDirection: 'row', gap: 4, marginTop: 2 }} aria-hidden>
          {(Object.keys(METRIC_DETAIL) as (keyof typeof METRIC_DETAIL)[]).map((k) => (
            <View
              key={k}
              style={{
                flex: 1,
                height: 4,
                borderRadius: 2,
                backgroundColor: covered.has(k) ? colors.accent : colors.track,
              }}
            />
          ))}
        </View>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {covered.size === 8
            ? 'Every reading VitaliQ uses is covered.'
            : 'Readings with no source are left out of your patterns rather than guessed at.'}
        </AppText>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Sources</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          {SOURCES.map((s, i) => (
            <View key={s.id}>
              {i > 0 && <Divider />}
              <SourceRow
                source={s.id === WATCH_ID ? { ...s, detail: watchDetail(watch) } : s}
                state={states[s.id]}
                onToggle={() => toggle(s)}
              />
            </View>
          ))}
        </View>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>With no wearable at all</SectionLabel>
        <AppText variant="body" color={colors.muted} style={{ marginTop: space.md, lineHeight: 22 }}>
          A phone alone cannot read your heart, sleep or temperature. You still get this much:
        </AppText>
        <View style={{ marginTop: space.lg, gap: space.md }}>
          {WITHOUT_WEARABLE.map((row) => (
            <View
              key={row.label}
              accessible
              accessibilityLabel={`${row.label}: ${row.available ? 'available' : 'not available'}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              {row.available ? (
                <Check size={16} color={colors.good} strokeWidth={2.5} />
              ) : (
                <Minus size={16} color={colors.muted} strokeWidth={2.5} />
              )}
              <AppText variant="body" color={row.available ? colors.ink : colors.muted} style={{ flex: 1 }}>
                {row.label}
              </AppText>
            </View>
          ))}
        </View>
      </View>
    </Screen>
  );
}

const WATCH_ID = 'vitaliq-watch';

/** What the paired watch last reported about itself, and when its readings were collected. */
function watchDetail(watch: ReturnType<typeof useWatchLink>): string {
  if (!watch.paired) return 'Not paired.';
  const parts: string[] = [];
  const n = watch.live?.permissions ? Object.values(watch.live.permissions.states).filter((s) => s === 'granted').length : 0;
  if (n) parts.push(`Sending ${n} of 7 record types`);
  if (watch.device) {
    parts.push(`${watch.device.battery}% battery${watch.device.charging ? ', charging' : ''}`);
    if (!watch.device.worn) parts.push('off your wrist');
  }
  if (watch.live?.completedAt && watch.live.phase !== 'loading') {
    parts.push(`last collected ${new Date(watch.live.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  }
  return parts.length ? `${parts.join(' · ')}.` : 'Paired. Waiting for the first readings.';
}

function SourceRow({
  source,
  state,
  onToggle,
}: {
  source: DataSource;
  state: SourceState;
  onToggle: () => void;
}) {
  const colors = useColors();
  const isConnected = state === 'connected';
  const names = source.provides.map((k) => METRIC_DETAIL[k].label).join(', ');

  return (
    <Animated.View
      layout={LinearTransition.duration(duration.base)}
      style={{ paddingVertical: space.lg, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
            {source.name}
          </AppText>
          <AppText variant="caption" color={colors.muted}>
            {source.via}
          </AppText>
        </View>
        <Pressable
          role="button"
          aria-label={`${isConnected ? 'Disconnect' : 'Connect'} ${source.name}`}
          onPress={onToggle}
          style={({ pressed }) => ({
            minHeight: 44,
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              height: 34,
              paddingHorizontal: 14,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: isConnected ? colors.outline : colors.accent,
              backgroundColor: isConnected ? colors.card : colors.accent,
            }}>
            {isConnected ? (
              <Check size={14} color={colors.good} strokeWidth={2.5} />
            ) : (
              <Plus size={14} color={colors.onIndigo} strokeWidth={2.5} />
            )}
            <AppText variant="captionStrong" color={isConnected ? colors.ink : colors.onIndigo}>
              {isConnected ? 'Connected' : 'Connect'}
            </AppText>
          </View>
        </Pressable>
      </View>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {isConnected ? source.detail : `Can supply: ${names}.`}
      </AppText>
    </Animated.View>
  );
}
