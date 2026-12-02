import { ChevronDown, Pencil, X } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProfileForm } from '@/components/profile-form';
import { AppText } from '@/components/ui/app-text';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { draftOf, initialsOf, validateProfile, type Profile, type ProfileDraft } from '@/lib/profile';
import { useAuth } from '@/state/auth';
import { useProfile } from '@/state/profile';
import { useColors } from '@/state/theme';

/**
 * Who this is. The name, initials, age, weight and height come from the on-phone profile made in
 * the welcome flow (lib/profile.ts), never from sample data: a hardcoded student name reads as the
 * viewer's own and there is no label that fixes that. Without a profile it falls back to the
 * account address. The pencil opens the same form to edit it.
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
  const { profile } = useProfile();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);

  const signedIn = status === 'signed-in' && !!email;
  const name = profile?.name ?? (signedIn ? email : 'Not signed in');
  const facts = profile ? `${profile.age} yrs · ${profile.weightKg} kg · ${profile.heightCm} cm` : null;
  const known = !!profile || signedIn;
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
          initials={profile ? initialsOf(profile.name) : signedIn ? initialsFor(email) : '--'}
          size={64}
          background={known ? colors.accent : colors.chipFill}
          color={known ? colors.onIndigo : colors.muted}
        />
        <View style={{ flex: 1, gap: space.xs, alignItems: 'flex-start' }}>
          <AppText
            variant="title"
            role="heading"
            aria-level={1}
            numberOfLines={1}
            style={{ fontSize: profile ? 22 : signedIn ? 18 : 22, lineHeight: 28, alignSelf: 'stretch' }}>
            {name}
          </AppText>
          {facts ? (
            <AppText variant="caption" color={colors.muted} aria-label={`${profile?.age} years, ${profile?.weightKg} kilograms, ${profile?.heightCm} centimetres`}>
              {facts}
            </AppText>
          ) : null}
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
        {profile ? (
          <Pressable
            role="button"
            aria-label="Edit your profile"
            onPress={() => setEditing(true)}
            style={({ pressed }) => ({
              width: TOUCH,
              height: TOUCH,
              borderRadius: TOUCH / 2,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.chipFill,
              opacity: pressed ? 0.6 : 1,
            })}>
            <Pencil size={18} color={colors.ink} />
          </Pressable>
        ) : null}
      </View>
      {profile ? <ProfileSheet visible={editing} profile={profile} onClose={() => setEditing(false)} /> : null}
      {open ? (
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {detail}
        </AppText>
      ) : null}
    </View>
  );
}

/** Edit the on-phone profile: the welcome form, on a sheet. */
function ProfileSheet({ visible, profile, onClose }: { visible: boolean; profile: Profile; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { saveProfile } = useProfile();
  const [draft, setDraft] = useState<ProfileDraft>(() => draftOf(profile));
  const [showErrors, setShowErrors] = useState(false);
  const checked = validateProfile(draft);

  // Every opening starts from what is saved, not from an abandoned edit.
  const close = () => {
    setDraft(draftOf(profile));
    setShowErrors(false);
    onClose();
  };
  const save = () => {
    if (!checked.ok) return setShowErrors(true);
    // The creation date belongs to the profile, not to this edit.
    void saveProfile({ ...checked.value, createdAt: profile.createdAt });
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable aria-label="Close" onPress={close} style={{ flex: 1, backgroundColor: colors.scrim }} />
        <View
          style={{
            maxHeight: '90%',
            backgroundColor: colors.card,
            borderTopLeftRadius: radius.sheet,
            borderTopRightRadius: radius.sheet,
          }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: PAGE_X, paddingTop: space.xl }}>
            <AppText variant="title" role="heading" aria-level={1} style={{ flex: 1, fontSize: 20, lineHeight: 26 }}>
              Your profile
            </AppText>
            <Pressable
              role="button"
              aria-label="Close"
              onPress={close}
              style={({ pressed }) => ({
                width: TOUCH,
                height: TOUCH,
                marginRight: -10,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.6 : 1,
              })}>
              <X size={20} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: PAGE_X, paddingTop: space.md, paddingBottom: insets.bottom + space.lg, gap: space.lg }}>
            <AppText variant="caption" color={colors.muted}>
              Kept on this phone only.
            </AppText>
            <ProfileForm draft={draft} onChange={setDraft} errors={checked.ok ? {} : checked.errors} showErrors={showErrors} tone="card" />
            <Button label="Save" onPress={save} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
