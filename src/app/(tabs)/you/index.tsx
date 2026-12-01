import { router, type Href } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { ProfileHeader } from '@/components/profile-header';
import { YouSwitch } from '@/components/you-switch';
import { AppText } from '@/components/ui/app-text';
import { VitaliqMark } from '@/components/ui/logo';
import { Reveal } from '@/components/ui/motion';
import { Divider, Screen, SectionLabel } from '@/components/ui/screen';
import { Toggle } from '@/components/ui/toggle';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { ALERTS, SOURCES, WATCH } from '@/data/sample';
import { liveStatusShort } from '@/health/dashboard';
import { useHealthData } from '@/state/health-data';
import { useAppState } from '@/state/app-state';
import { useColors } from '@/state/theme';

export default function YouScreen() {
  const { mode, active } = useHealthData();
  const sample = mode === 'sample-preview';


  return (
    <Screen
      header={
        <>
          <ProfileHeader />
          <YouSwitch active="profile" />
        </>
      }>
      <Reveal index={0}>
        <WatchCard sample={sample} />
      </Reveal>

      <Reveal index={1} style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Your account</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          <LinkRow title="Settings" detail="Appearance, units, preferences" to="/settings" />
          <LinkRow title="Subscription" detail="Free plan" to="/subscription" />
          <LinkRow
            title="Your data sources"
            detail={
              sample
                ? `${SOURCES.filter((s) => s.state === 'connected').length} connected`
                : active.mode === 'live'
                  ? liveStatusShort(active.live)
                  : 'Live data not active'
            }
            to="/connect"
          />
          <LinkRow
            title="Notifications"
            detail={sample ? `${ALERTS.filter((a) => a.unread).length} unread` : 'None from your data yet'}
            to="/alerts"
          />
          <LinkRow title="What this is based on" detail="Research and limits" to="/evidence" />
        </View>
      </Reveal>

      <Reveal index={2}>
        <FamilyCard sample={sample} />
      </Reveal>
    </Screen>
  );
}

function LinkRow({ title, detail, to }: { title: string; detail: string; to: Href }) {
  const colors = useColors();
  return (
    <View>
      <Pressable
        role="link"
        aria-label={`${title}, ${detail}`}
        onPress={() => router.navigate(to)}
        style={({ pressed }) => ({
          minHeight: 64,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: space.md,
          opacity: pressed ? 0.6 : 1,
        })}>
        <AppText variant="bodyStrong">{title}</AppText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <AppText variant="caption" color={colors.muted}>
            {detail}
          </AppText>
          <ChevronRight size={16} color={colors.muted} />
        </View>
      </Pressable>
      <Divider />
    </View>
  );
}


function WatchCard({ sample }: { sample: boolean }) {
  const colors = useColors();
  // The watch is not connected in this build, so no sync or battery claim is made outside sample preview.
  const status = sample ? WATCH.status : 'Watch face preview · not connected';
  return (
    <Pressable
      role="link"
      aria-label={`${WATCH.name}. ${status}. Preview watch faces`}
      onPress={() => router.navigate('/watch')}
      style={({ pressed }) => ({
        opacity: pressed ? 0.85 : 1,
        marginHorizontal: PAGE_X,
        marginTop: space.xxl,
        paddingVertical: space.xl,
        paddingHorizontal: space.xl,
        borderRadius: radius.card,
        backgroundColor: colors.indigo,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
      })}>
      <VitaliqMark width={52} />
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
          <AppText variant="heading" color={colors.onIndigo} style={{ fontFamily: fonts.bold }}>
            {WATCH.name}
          </AppText>
          {/* No watch is connected outside sample preview, so it cannot be "on wrist". */}
          {sample ? <OnWrist /> : null}
        </View>
        <AppText variant="caption" color={colors.onIndigoMuted}>
          {status}
        </AppText>
      </View>
    </Pressable>
  );
}

function OnWrist() {
  const colors = useColors();
  return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: colors.goodBright,
          }}
        />
        <AppText variant="label" caps color={colors.goodBright} style={{ fontSize: 11, fontFamily: fonts.semibold }}>
          On wrist
        </AppText>
      </View>
  );
}

/**
 * The switch is a local preference with no server effect, so it only appears in sample preview.
 * Elsewhere the card links to the Family screen, which shows the account's real sharing.
 */
function FamilyCard({ sample }: { sample: boolean }) {
  const colors = useColors();
  const { familyMonitoring, set } = useAppState();
  return (
    <View
      style={{
        marginHorizontal: PAGE_X,
        marginTop: space.section,
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colors.hairline,
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: space.xl,
      }}>
      <Pressable
        role="link"
        aria-label="Family Health Monitoring. Manage your circle"
        onPress={() => router.push('/you/family')}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          paddingVertical: space.xl,
          paddingLeft: space.xl,
          paddingRight: space.md,
          opacity: pressed ? 0.6 : 1,
        })}>
        <VitaliqMark width={48} />
        <View style={{ flex: 1, gap: 4 }}>
          <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
            Family Health Monitoring
          </AppText>
          <AppText variant="caption" color={colors.muted}>
            Share only what you pick
          </AppText>
        </View>
      </Pressable>
      {sample ? (
        <Toggle
          label="Family Health Monitoring"
          value={familyMonitoring}
          onValueChange={(v) => set('familyMonitoring', v)}
        />
      ) : (
        <ChevronRight size={20} color={colors.ink} />
      )}
    </View>
  );
}
