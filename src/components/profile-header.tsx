import { View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Avatar } from '@/components/ui/avatar';
import { PAGE_X, space } from '@/constants/theme';
import { useAuth } from '@/state/auth';
import { useColors } from '@/state/theme';

/**
 * Who is signed in. The name and initials come from the account, never from sample data: a
 * hardcoded student name reads as the viewer's own and there is no label that fixes that.
 *
 * Signed out is a supported state, not an error — the readings, baselines and findings are all
 * worked out on this phone, so the app is fully usable without an account. The subtitle says what
 * signing in would add rather than pressing for it.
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

  const signedIn = status === 'signed-in' && !!email;
  const name = signedIn ? email : 'Not signed in';
  const detail = signedIn
    ? 'Signed in. Preferences and family invites sync to this account.'
    : status === 'unconfigured'
      ? 'This build has no account server. Everything is worked out on this phone.'
      : 'Your readings stay on this phone. Sign in from Settings for family invites.';

  return (
    <View
      accessible
      accessibilityLabel={`${name}. ${detail}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.lg,
        paddingHorizontal: PAGE_X,
        paddingTop: space.xl,
      }}>
      <Avatar
        initials={signedIn ? initialsFor(email) : '--'}
        size={64}
        background={signedIn ? colors.indigo : colors.chipFill}
        color={signedIn ? colors.onIndigo : colors.muted}
      />
      <View style={{ flex: 1 }}>
        <AppText
          variant="title"
          role="heading"
          aria-level={1}
          numberOfLines={1}
          style={{ fontSize: signedIn ? 18 : 22, lineHeight: 28 }}>
          {name}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
          {detail}
        </AppText>
      </View>
    </View>
  );
}
