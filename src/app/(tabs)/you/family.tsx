import { Plus, Users } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';

import { AccountSharing } from '@/components/account-sharing';
import { SourceBanner } from '@/components/health-ui';
import { InviteSheet } from '@/components/invite-sheet';
import { ProfileHeader } from '@/components/profile-header';
import { YouSwitch } from '@/components/you-switch';
import { AppText } from '@/components/ui/app-text';
import { Avatar } from '@/components/ui/avatar';
import { Chip } from '@/components/ui/chip';
import { IconBadge } from '@/components/ui/icon-badge';
import { Card, Divider, Screen } from '@/components/ui/screen';
import { Toggle } from '@/components/ui/toggle';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { FAMILY, SHARE_OPTIONS, type FamilyMember } from '@/data/sample';
import { useAppState } from '@/state/app-state';
import { useAuth } from '@/state/auth';
import { useColors } from '@/state/theme';

type Option = (typeof SHARE_OPTIONS)[number];

const INITIAL_SHARING: Record<string, Option[]> = {
  mama: ['Readiness', 'Sleep', 'Alerts'],
  papa: ['Readiness', 'Alerts'],
  bea: ['Sleep'],
};

const describe = (list: Option[]) =>
  list.length ? `Sees ${list.map((o) => o.toLowerCase()).join(', ')}` : 'Sees nothing yet';

export default function FamilyScreen() {
  const colors = useColors();
  const { familyMonitoring, set } = useAppState();
  const [sharing, setSharing] = useState(INITIAL_SHARING);
  const [editing, setEditing] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  /** Codes handed out but not yet used. They see nothing until they join and you pick. */
  const [pending, setPending] = useState<string[]>([]);
  /** Bumped on each new invite so the account section reloads its code list. */
  const [inviteCount, setInviteCount] = useState(0);
  const { status } = useAuth();

  const toggleOption = (id: string, option: Option) =>
    setSharing((s) => ({
      ...s,
      [id]: s[id].includes(option) ? s[id].filter((o) => o !== option) : [...s[id], option],
    }));

  return (
    <Screen
      header={
        <>
          <ProfileHeader />
          <YouSwitch active="family" />
        </>
      }>
      <AccountSharing refreshKey={inviteCount} />
      {/* The circle below is the design preview; the section above is the real account data. */}
      <SourceBanner mode="sample-preview" note="The circle below is made up for showing the design. Real sharing is listed above." />
      <Card
        style={{
          marginHorizontal: PAGE_X,
          marginTop: space.lg,
          padding: space.lg,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
        }}>
        <IconBadge Icon={Users} color={colors.accent} glyph={colors.onIndigo} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
            Family Health Monitoring
          </AppText>
          <AppText variant="stamp" color={colors.muted}>
            Share only what you pick
          </AppText>
        </View>
        <Toggle
          label="Family Health Monitoring"
          value={familyMonitoring}
          onValueChange={(v) => set('familyMonitoring', v)}
          onColor={colors.goodBright}
        />
      </Card>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl, gap: space.sm }}>
        <AppText variant="heading" role="heading" aria-level={2}>
          Your circle
        </AppText>
        <Card style={{ paddingVertical: 0, opacity: familyMonitoring ? 1 : 0.5 }}>
          {FAMILY.map((m) => (
            <MemberRow
              key={m.id}
              member={m}
              sees={describe(sharing[m.id])}
              selected={sharing[m.id]}
              editing={editing === m.id}
              disabled={!familyMonitoring}
              onEdit={() => setEditing(editing === m.id ? null : m.id)}
              onToggle={(o) => toggleOption(m.id, o)}
              last={m === FAMILY[FAMILY.length - 1]}
            />
          ))}
        </Card>

        {/* Signed in, codes are listed from the account above; this local list is the preview. */}
        {(status === 'signed-in' ? [] : pending).map((code) => (
          <View
            key={code}
            accessible
            accessibilityLabel={`Invite ${code.slice(0, 4)} ${code.slice(4)} sent, waiting for them to join`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.md,
              minHeight: 68,
              paddingVertical: space.md,
            }}>
            <View
              aria-hidden
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                borderWidth: 1,
                borderStyle: 'dashed',
                borderColor: colors.outline,
              }}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="bodyStrong" style={{ fontFamily: fonts.medium, letterSpacing: 1 }}>
                {`${code.slice(0, 4)} ${code.slice(4)}`}
              </AppText>
              <AppText variant="caption" color={colors.muted}>
                Invite sent · sees nothing yet
              </AppText>
            </View>
            <Pressable
              role="button"
              aria-label={`Cancel the invite ${code}`}
              onPress={() => setPending((p) => p.filter((c) => c !== code))}
              hitSlop={8}
              style={{ minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' }}>
              <AppText variant="captionStrong" color={colors.muted}>
                Cancel
              </AppText>
            </Pressable>
          </View>
        ))}

        <Pressable
          role="button"
          aria-label="Invite a family member, or join with a code"
          onPress={() => setInviting(true)}
          style={({ pressed }) => ({
            marginTop: space.lg,
            height: 56,
            borderRadius: radius.pill,
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: colors.outline,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            opacity: pressed ? 0.6 : 1,
          })}>
          <Plus size={16} color={colors.ink} strokeWidth={2.2} />
          <AppText variant="captionStrong">Invite or join with a code</AppText>
        </Pressable>
      </View>

      <InviteSheet
        visible={inviting}
        onClose={() => setInviting(false)}
        onInvited={(code) => {
          setPending((p) => (p.includes(code) ? p : [...p, code]));
          setInviteCount((n) => n + 1);
        }}
      />
    </Screen>
  );
}

function MemberRow({
  member,
  sees,
  selected,
  editing,
  disabled,
  onEdit,
  onToggle,
  last,
}: {
  member: FamilyMember;
  sees: string;
  selected: Option[];
  editing: boolean;
  disabled: boolean;
  onEdit: () => void;
  onToggle: (o: Option) => void;
  last: boolean;
}) {
  const colors = useColors();
  return (
    <Animated.View layout={LinearTransition.duration(duration.base)}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          minHeight: 84,
          paddingVertical: space.lg,
        }}>
        <Avatar initials={member.initials} size={44} />
        <View style={{ flex: 1, gap: 4 }}>
          <AppText variant="bodyStrong" style={{ fontFamily: fonts.medium }}>
            <AppText variant="bodyStrong" style={{ fontFamily: fonts.bold }}>
              {member.nickname}
            </AppText>
            <AppText variant="bodyStrong" color={colors.muted} style={{ fontFamily: fonts.regular }}>
              {' · '}
              {member.name}
            </AppText>
          </AppText>
          <AppText variant="caption" color={colors.muted}>
            {sees}
          </AppText>
        </View>
        <Pressable
          role="button"
          disabled={disabled}
          aria-label={`${editing ? 'Done editing' : 'Edit'} what ${member.nickname} sees`}
          aria-expanded={editing}
          onPress={onEdit}
          hitSlop={8}
          style={{
            minHeight: 44,
            minWidth: 44,
            alignItems: 'flex-end',
            justifyContent: 'center',
          }}>
          <AppText variant="captionStrong" color={colors.muted}>
            {editing ? 'Done' : 'Edit'}
          </AppText>
        </Pressable>
      </View>

      {member.shared && !editing ? (
        <View
          style={{
            marginLeft: 44 + space.md,
            marginBottom: space.lg,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: space.md,
            paddingVertical: space.md,
            paddingHorizontal: space.lg,
            borderRadius: radius.tag,
            backgroundColor: colors.chipFill,
          }}>
          <AppText variant="caption" color={colors.muted} style={{ flex: 1 }}>
            {member.shared.note}
          </AppText>
          <AppText variant="captionStrong" style={{ flexShrink: 1, textAlign: 'right' }}>
            {member.shared.reading}
          </AppText>
        </View>
      ) : null}

      {editing ? (
        <Animated.View
          entering={FadeIn.duration(duration.base)}
          exiting={FadeOut.duration(duration.fast)}
          role="group"
          aria-label={`What ${member.nickname} can see`}
          style={{
            marginLeft: 44 + space.md,
            marginBottom: space.md,
            flexDirection: 'row',
            flexWrap: 'wrap',
            columnGap: 8,
            rowGap: 4,
          }}>
          {SHARE_OPTIONS.map((o) => (
            <Chip key={o} label={o} selected={selected.includes(o)} onPress={() => onToggle(o)} />
          ))}
        </Animated.View>
      ) : null}
      {last ? null : <Divider />}
    </Animated.View>
  );
}
