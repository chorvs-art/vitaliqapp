import { router, type Href } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { ProfileHeader } from '@/components/profile-header';
import { YouSwitch } from '@/components/you-switch';
import { AppText } from '@/components/ui/app-text';
import { VitaliqMark } from '@/components/ui/logo';
import { Divider, Screen, SectionLabel } from '@/components/ui/screen';
import { Toggle } from '@/components/ui/toggle';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { ALERTS, SOURCES, WATCH } from '@/data/sample';
import { useAppState } from '@/state/app-state';
import { useColors } from '@/state/theme';

export default function YouScreen() {


  return (
    <Screen
      header={
        <>
          <ProfileHeader />
          <YouSwitch active="profile" />
        </>
      }>
      <WatchCard />

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Your account</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          <LinkRow title="Settings" detail="Appearance, units, preferences" to="/settings" />
          <LinkRow title="Subscription" detail="Free plan" to="/subscription" />
          <LinkRow
            title="Your data sources"
            detail={`${SOURCES.filter((s) => s.state === 'connected').length} connected`}
            to="/connect"
          />
          <LinkRow title="Notifications" detail={`${ALERTS.filter((a) => a.unread).length} unread`} to="/alerts" />
          <LinkRow title="What this is based on" detail="Research and limits" to="/evidence" />
        </View>
      </View>

      <FamilyCard />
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


function WatchCard() {
  const colors = useColors();
  return (
    <Pressable
      role="link"
      aria-label={`${WATCH.name}. On wrist. ${WATCH.status}. Preview watch faces`}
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
          <OnWrist />
        </View>
        <AppText variant="caption" color={colors.onIndigoMuted}>
          {WATCH.status}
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
        <AppText variant="label" caps color={colors.goodBright} style={{ fontSize: 11, fontFamily: fonts.bold }}>
          On wrist
        </AppText>
      </View>
  );
}

function FamilyCard() {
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
      <Toggle
        label="Family Health Monitoring"
        value={familyMonitoring}
        onValueChange={(v) => set('familyMonitoring', v)}
      />
    </View>
  );
}
