import { router, type Href } from 'expo-router';
import { Bell, BookOpen, ChevronRight, CreditCard, Database, Settings, Users, Watch, type LucideIcon } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { ProfileHeader } from '@/components/profile-header';
import { YouSwitch } from '@/components/you-switch';
import { AppText } from '@/components/ui/app-text';
import { IconBadge } from '@/components/ui/icon-badge';
import { PressScale, Reveal } from '@/components/ui/motion';
import { Card, Divider, Screen, SectionTitle } from '@/components/ui/screen';
import { Toggle } from '@/components/ui/toggle';
import { fonts, PAGE_X, space, TOUCH } from '@/constants/theme';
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

      <Reveal index={1} style={{ marginTop: space.xxl }}>
        <SectionTitle title="Account" />
        <Card style={{ marginHorizontal: PAGE_X, paddingVertical: space.xs, gap: 0 }}>
          <LinkRow Icon={Settings} title="Settings" to="/settings" />
          <LinkRow Icon={CreditCard} title="Subscription" detail="Free plan" to="/subscription" />
          <LinkRow
            Icon={Database}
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
            Icon={Bell}
            title="Notifications"
            detail={sample ? `${ALERTS.filter((a) => a.unread).length} unread` : 'None from your data yet'}
            to="/alerts"
          />
          <LinkRow Icon={BookOpen} title="What this is based on" detail="Research and limits" to="/evidence" last />
        </Card>
      </Reveal>

      <Reveal index={2}>
        <FamilyCard sample={sample} />
      </Reveal>
    </Screen>
  );
}

/** One row of the grouped account card: icon, title, a short status, chevron. */
function LinkRow({ Icon, title, detail, to, last }: { Icon: LucideIcon; title: string; detail?: string; to: Href; last?: boolean }) {
  const colors = useColors();
  return (
    <View>
      <Pressable
        role="link"
        aria-label={detail ? `${title}, ${detail}` : title}
        onPress={() => router.navigate(to)}
        style={({ pressed }) => ({
          minHeight: 60,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          opacity: pressed ? 0.6 : 1,
        })}>
        <IconBadge Icon={Icon} color={colors.chipFill} glyph={colors.ink} size={32} />
        {/* Detail sits under the title, not beside it: live statuses such as
            "Health Connect: 7 of 7 record types granted" are long enough to crush a side-by-side title. */}
        <View style={{ flex: 1, gap: 2, paddingVertical: space.sm }}>
          <AppText variant="bodyStrong">{title}</AppText>
          {detail ? (
            <AppText variant="caption" color={colors.muted}>
              {detail}
            </AppText>
          ) : null}
        </View>
        <ChevronRight size={16} color={colors.muted} />
      </Pressable>
      {last ? null : <Divider inset={32 + space.md} />}
    </View>
  );
}

function WatchCard({ sample }: { sample: boolean }) {
  const colors = useColors();
  // The watch is not connected in this build, so no sync or battery claim is made outside sample preview.
  const status = sample ? WATCH.status : 'Watch face preview · not connected';
  return (
    <PressScale
      role="link"
      aria-label={`${WATCH.name}. ${status}. Preview watch faces`}
      onPress={() => router.navigate('/watch')}
      style={{ marginHorizontal: PAGE_X, marginTop: space.xxl }}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg }}>
        <IconBadge Icon={Watch} color={colors.accent} glyph={colors.onIndigo} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
            <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
              {WATCH.name}
            </AppText>
            {/* No watch is connected outside sample preview, so it cannot be "on wrist". */}
            {sample ? <OnWrist /> : null}
          </View>
          <AppText variant="stamp" color={colors.muted}>
            {status}
          </AppText>
        </View>
        <ChevronRight size={18} color={colors.muted} />
      </Card>
    </PressScale>
  );
}

function OnWrist() {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.good }} />
      <AppText variant="label" caps color={colors.good} style={{ fontFamily: fonts.semibold }}>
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
    <Card
      style={{
        marginHorizontal: PAGE_X,
        marginTop: space.xxl,
        flexDirection: 'row',
        alignItems: 'center',
        padding: 0,
        paddingRight: space.lg,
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
          minHeight: TOUCH + 28,
          padding: space.lg,
          opacity: pressed ? 0.6 : 1,
        })}>
        <IconBadge Icon={Users} color={colors.accent} glyph={colors.onIndigo} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
            Family Health Monitoring
          </AppText>
          <AppText variant="stamp" color={colors.muted}>
            Share only what you pick
          </AppText>
        </View>
      </Pressable>
      {sample ? (
        <Toggle label="Family Health Monitoring" value={familyMonitoring} onValueChange={(v) => set('familyMonitoring', v)} />
      ) : (
        <ChevronRight size={18} color={colors.muted} />
      )}
    </Card>
  );
}
