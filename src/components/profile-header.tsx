import { ChevronDown } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Avatar } from '@/components/ui/avatar';
import { PAGE_X, radius, space } from '@/constants/theme';
import { useAuth } from '@/state/auth';
import { useColors } from '@/state/theme';

/**
 * Who is signed in. The name and initials come from the account, never from sample data: a
 * hardcoded student name reads as the viewer's own and there is no label that fixes that.
 *
 * Signed out is a supported state, not an error — the readings, baselines and findings are all
 * worked out on this phone, so the app is fully usable without an account. The status chip says
 * which state this is in two or three words; tapping it opens the sentence saying what signing in
 * would add, rather than pressing for it.
 */

/** Up to two letters for the avatar, taken from the address' local part. */
function initialsFor(email: string): string {
  const local = email.split('@')[0] ?? '';
  const parts = local.split(/[._-]+/).filter(Boolean);
  const letters = (parts.length >= 2 ? parts[0][0] + parts[1][0] : local.slice(0, 2)).toUpperCase();
  return /[A-Z]/.test(letters) ? letters : 'V';
}

export function ProfileHeader() {
  const colors = useColors();
  const { status, email } = useAuth();
  const [open, setOpen] = useState(false);

  const signedIn = status === 'signed-in' && !!email;
  const name = signedIn ? email : 'Not signed in';
  const chip = signedIn ? 'Signed in' : status === 'unconfigured' ? 'No account server' : 'On this phone only';
  const detail = signedIn
    ? 'Signed in. Preferences and family invites sync to this account.'
    : status === 'unconfigured'
      ? 'This build has no account server. Everything is worked out on this phone.'
      : 'Your readings stay on this phone. Sign in from Settings for family invites.';

  return (
    <View style={{ paddingHorizontal: PAGE_X, paddingTop: space.xl, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
        <Avatar
          initials={signedIn ? initialsFor(email) : '--'}
          size={64}
          background={signedIn ? colors.accent : colors.chipFill}
          color={signedIn ? colors.onIndigo : colors.muted}
        />
        <View style={{ flex: 1, gap: space.xs, alignItems: 'flex-start' }}>
          <AppText
            variant="title"
            role="heading"
            aria-level={1}
            numberOfLines={1}
            style={{ fontSize: signedIn ? 18 : 22, lineHeight: 28, alignSelf: 'stretch' }}>
            {name}
          </AppText>
          <Pressable
            role="button"
            aria-expanded={open}
            aria-label={`${chip}. ${detail}`}
            onPress={() => setOpen((v) => !v)}
            style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                height: 28,
                paddingHorizontal: space.md,
                borderRadius: radius.pill,
                backgroundColor: colors.chipFill,
              }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: signedIn ? colors.good : colors.muted }} />
              <AppText variant="captionStrong" color={colors.muted}>
                {chip}
              </AppText>
              <ChevronDown size={14} color={colors.muted} style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
            </View>
          </Pressable>
        </View>
      </View>
      {open ? (
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {detail}
        </AppText>
      ) : null}
    </View>
  );
}
