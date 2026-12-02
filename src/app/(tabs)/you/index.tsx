import { router, type Href } from 'expo-router';
import { Bell, BookOpen, ChevronRight, CreditCard, Database, Settings, Users, Watch, type LucideIcon } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { ProfileHeader } from '@/components/profile-header';
import { YouSwitch } from '@/components/you-switch';
import { AppText } from '@/components/ui/app-text';
import { IconBadge } from '@/components/ui/icon-badge';
import { PressScale, Reveal } from '@/components/ui/motion';
import { Card, Divider, Screen, SectionTitle } from '@/components/ui/screen';
import { fonts, PAGE_X, space, TOUCH } from '@/constants/theme';
import { liveStatusShort } from '@/health/dashboard';
import { activeAnalysis } from '@/health/pipeline';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';
import { useWatchLink } from '@/state/watch-link';

export default function YouScreen() {
  const { active } = useHealthData();
  const analysis = activeAnalysis(active);
  const findings = analysis ? analysis.coOccurrences.length + analysis.deviations.length : 0;

  return (
    <Screen
      header={
        <>
          <ProfileHeader />
          <YouSwitch active="profile" />
        </>
      }>
      <Reveal index={0}>
        <WatchCard />
      </Reveal>

      <Reveal index={1} style={{ marginTop: space.xxl }}>
        <SectionTitle title="Account" />
        <Card style={{ marginHorizontal: PAGE_X, paddingVertical: space.xs, gap: 0 }}>
          <LinkRow Icon={Settings} title="Settings" to="/settings" />
          <LinkRow Icon={CreditCard} title="Subscription" detail="Free plan" to="/subscription" />
          <LinkRow
            Icon={Database}
            title="Your data sources"
            detail={liveStatusShort(active.live)}
            to="/connect"
          />
          <LinkRow
            Icon={Bell}
            title="Notifications"
            detail={findings ? `${findings} from your readings` : 'None from your readings yet'}
            to="/alerts"
          />
          <LinkRow Icon={BookOpen} title="What this is based on" detail="Research and limits" to="/evidence" last />
        </Card>
      </Reveal>

      <Reveal index={2}>
        <FamilyCard />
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

/**
 * The paired device. Every word of the status comes from what the watch last reported, so the
 * row says "out of range" when it is, rather than quietly showing the last good state.
 */
function WatchCard() {
  const colors = useColors();
  const watch = useWatchLink();

  if (!watch.available) return null;

  const device = watch.device;
  const name = device?.name ?? watch.found?.name ?? 'VITALIQ Band';
  const status = !watch.paired
    ? watch.found
      ? `${watch.found.model} found nearby · tap to pair`
      : 'No watch paired'
    : watch.live?.phase === 'out-of-range'
      ? 'Out of range'
      : device
        ? `${device.worn ? 'On your wrist' : 'Not being worn'} · ${device.battery}% battery`
        : 'Connecting…';

  return (
    <PressScale
      role="link"
      aria-label={`${name}. ${status}. Open the watch`}
      onPress={() => router.navigate('/watch')}
      style={{ marginHorizontal: PAGE_X, marginTop: space.xxl }}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg }}>
        <IconBadge Icon={Watch} color={colors.accent} glyph={colors.onIndigo} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
            <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
              {name}
            </AppText>
            {watch.paired && device?.worn && watch.live?.phase !== 'out-of-range' ? <OnWrist /> : null}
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
 * Links to the Family screen, which shows the account's real sharing. There is no switch here:
 * a local toggle that the server never sees would say monitoring is on when nothing is shared.
 */
function FamilyCard() {
  const colors = useColors();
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
      <ChevronRight size={18} color={colors.muted} />
    </Card>
  );
}
