import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, TextInput, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/button';
import { Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { supabaseConfigured } from '@/lib/supabase';
import { useAuth } from '@/state/auth';
import { useColors } from '@/state/theme';

/**
 * Sign in with an emailed code.
 *
 * Email OTP rather than a magic link on purpose: a link that signs someone in
 * on tap needs deep-link validation to be safe (security checklist D5), and a
 * six-digit code typed into the app avoids that whole surface.
 *
 * The screen states, in order: ask for the address, ask for the code, done.
 * An account is optional everywhere in VITALIQ, so the copy says what signing
 * in actually buys rather than implying the app needs it.
 */
export default function SignInScreen() {
  const colors = useColors();
  const { status, email: signedInAs, error, busy, signInWithEmail, verifyCode, signOut, clearError } = useAuth();
  const [stage, setStage] = useState<'email' | 'code'>('email');
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');

  const onSendCode = async () => {
    const sent = await signInWithEmail(address);
    if (sent) {
      setCode('');
      setStage('code');
    }
  };

  const onVerify = async () => {
    const ok = await verifyCode(address, code);
    if (ok) router.back();
  };

  if (!supabaseConfigured) {
    return (
      <Screen header={<SubScreenHeader title="Account" fallback="/settings" />}>
        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl, gap: space.md }}>
          <AppText variant="heading">This build has no account server</AppText>
          <AppText variant="body" color={colors.muted}>
            Your readings, baselines and findings are all worked out on this phone, so the app
            works without one. Signing in only adds history that survives a new phone, and
            sharing with family.
          </AppText>
        </View>
      </Screen>
    );
  }

  if (status === 'signed-in') {
    return (
      <Screen header={<SubScreenHeader title="Account" fallback="/settings" />}>
        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl, gap: space.lg }}>
          <View>
            <SectionLabel>Signed in as</SectionLabel>
            <AppText variant="value" style={{ marginTop: space.sm }}>
              {signedInAs ?? 'this device'}
            </AppText>
          </View>
          <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
            Your readings sync after each read. Signing out stops the sync and leaves the data on
            this phone; it does not delete anything.
          </AppText>
          <Button
            label="Sign out"
            tone="quiet"
            busy={busy}
            onPress={() => {
              void signOut();
            }}
          />
        </View>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <Screen
        header={
          <SubScreenHeader
            title={stage === 'email' ? 'Sign in' : 'Check your email'}
            subtitle={
              stage === 'email'
                ? 'Keeps your history when you change phone, and lets you share with family.'
                : `We sent a six-digit code to ${address}.`
            }
            fallback="/settings"
          />
        }>
        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl, gap: space.lg }}>
          {stage === 'email' ? (
            <>
              <Field
                label="Email address"
                value={address}
                onChange={(v) => {
                  clearError();
                  setAddress(v);
                }}
                placeholder="you@university.edu.ph"
                keyboardType="email-address"
                autoComplete="email"
              />
              {error ? <ErrorNote message={error} /> : null}
              <Button label="Email me a code" busy={busy} onPress={() => void onSendCode()} />
              <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                There is no password. Each sign-in uses a fresh code, and the code expires.
              </AppText>
            </>
          ) : (
            <>
              <Field
                label="Six-digit code"
                value={code}
                onChange={(v) => {
                  clearError();
                  // Digits only: the server expects six, and stripping here stops
                  // a pasted "123 456" from failing for a reason nobody can see.
                  setCode(v.replace(/\D/g, '').slice(0, 6));
                }}
                placeholder="000000"
                keyboardType="number-pad"
                autoComplete="one-time-code"
                mono
              />
              {error ? <ErrorNote message={error} /> : null}
              <Button
                label="Confirm code"
                busy={busy}
                disabled={code.length < 6}
                onPress={() => void onVerify()}
              />
              <Button
                label="Use a different address"
                tone="quiet"
                onPress={() => {
                  clearError();
                  setStage('email');
                }}
              />
            </>
          )}
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

/** Labels are visible, never placeholder-only. */
function Field({
  label,
  value,
  onChange,
  placeholder,
  keyboardType,
  autoComplete,
  mono = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  keyboardType: 'email-address' | 'number-pad';
  autoComplete: 'email' | 'one-time-code';
  mono?: boolean;
}) {
  const colors = useColors();
  return (
    <View style={{ gap: space.sm }}>
      <SectionLabel>{label}</SectionLabel>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={keyboardType}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={label}
        style={{
          minHeight: TOUCH + 6,
          borderWidth: 1,
          borderColor: colors.hairline,
          borderRadius: radius.tag,
          paddingHorizontal: space.lg,
          color: colors.ink,
          fontFamily: mono ? fonts.medium : fonts.regular,
          fontSize: mono ? 22 : 15,
          letterSpacing: mono ? 6 : 0,
        }}
      />
    </View>
  );
}

function ErrorNote({ message }: { message: string }) {
  const colors = useColors();
  return (
    <AppText variant="caption" color={colors.accentText} accessibilityLiveRegion="polite">
      {message}
    </AppText>
  );
}
