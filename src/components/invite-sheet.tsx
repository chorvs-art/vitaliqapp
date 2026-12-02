import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { Check, ClipboardPaste, Copy, RefreshCw, Share2, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, Share, TextInput, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/button';
import { Divider } from '@/components/ui/screen';
import { Mascot } from '@/components/ui/mascot';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import type { MetricKey } from '@/lib/database.types';
import { supabaseConfigured } from '@/lib/supabase';
import { DISCLOSURE } from '@/sync/health-sync-policy';
import { issueInvite, redeemInvite } from '@/sync/sharing';
import { useAuth } from '@/state/auth';
import { useColors } from '@/state/theme';

/**
 * Mirrors the server's alphabet in supabase/migrations/0003_sharing.sql: no
 * O/0, I/1 or L, because these codes get read aloud and typed in by hand.
 * It is used ONLY to tidy up what the student types - the app never generates a
 * code. Issuing and checking both happen server-side (NFR-27).
 */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LEN = 8;

/**
 * What a new invite grants before the owner narrows it. The server rejects an
 * invite that grants nothing, and per-viewer narrowing happens on the Family
 * screen once the code has been redeemed.
 */
const DEFAULT_SHARE_METRICS: MetricKey[] = ['restingHeartRate', 'hrvRmssd', 'sleepSession', 'steps'];

const pretty = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;
const normalise = (raw: string) =>
  raw
    .toUpperCase()
    .split('')
    .filter((ch) => ALPHABET.includes(ch))
    .join('')
    .slice(0, LEN);

type Mode = 'invite' | 'join';

/**
 * Two directions through one sheet: hand out a code so someone can join your circle,
 * or type theirs to ask to join yours. A code never carries access on its own — whoever
 * owns the readings still picks what the other person sees.
 */
export function InviteSheet({
  visible,
  onClose,
  onInvited,
}: {
  visible: boolean;
  onClose: () => void;
  onInvited: (code: string) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { status } = useAuth();
  const [mode, setMode] = useState<Mode>('invite');
  const [code, setCode] = useState<string | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);

  // Sharing needs an account: a code has to exist somewhere both phones can
  // check it. Without one the sheet says so rather than showing a code that
  // would do nothing.
  const canShare = supabaseConfigured && status === 'signed-in';

  const requestCode = async () => {
    setIssuing(true);
    setIssueError(null);
    const result = await issueInvite(DEFAULT_SHARE_METRICS);
    setIssuing(false);
    if (result.ok) setCode(result.value.code);
    else setIssueError(result.error);
  };

  // Each opening starts on Invite with no code; one is requested on demand so
  // simply opening the sheet does not burn an invite from the server's cap.
  const [wasOpen, setWasOpen] = useState(visible);
  if (visible !== wasOpen) {
    setWasOpen(visible);
    if (visible) {
      setMode('invite');
      setCode(null);
      setIssueError(null);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable aria-label="Close" onPress={onClose} style={{ flex: 1, backgroundColor: colors.scrim }} />
      <Animated.View
        layout={LinearTransition.duration(duration.base)}
        style={{
          backgroundColor: colors.card,
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          paddingBottom: insets.bottom + space.lg,
        }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            paddingHorizontal: PAGE_X,
            paddingTop: space.xl,
            gap: space.md,
          }}>
          <View style={{ flex: 1, gap: 4 }}>
            <AppText variant="title" role="heading" aria-level={1} style={{ fontSize: 20, lineHeight: 26 }}>
              Family circle
            </AppText>
            <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
              Codes expire after 7 days and work once.
            </AppText>
          </View>
          <Pressable
            role="button"
            aria-label="Close"
            onPress={onClose}
            style={({ pressed }) => ({
              width: TOUCH,
              height: TOUCH,
              marginTop: -6,
              marginRight: -10,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.6 : 1,
            })}>
            <X size={20} color={colors.ink} />
          </Pressable>
        </View>

        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.lg }}>
          <View
            role="tablist"
            aria-label="Invite or join"
            style={{
              flexDirection: 'row',
              height: 44,
              padding: 4,
              borderRadius: radius.pill,
              backgroundColor: colors.track,
            }}>
            {(['invite', 'join'] as const).map((m) => {
              const on = m === mode;
              return (
                <Pressable
                  key={m}
                  role="tab"
                  aria-selected={on}
                  aria-label={m === 'invite' ? 'Invite someone' : 'Join with a code'}
                  onPress={() => setMode(m)}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: radius.pill,
                    backgroundColor: on ? colors.paper : 'transparent',
                    borderWidth: on ? 1 : 0,
                    borderColor: colors.outline,
                  }}>
                  <AppText
                    variant="captionStrong"
                    color={on ? colors.ink : colors.muted}
                    style={{ fontFamily: on ? fonts.semibold : fonts.medium }}>
                    {m === 'invite' ? 'Invite' : 'Join'}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>

        {mode === 'invite' ? (
          <InvitePanel
            code={code}
            canShare={canShare}
            issuing={issuing}
            error={issueError}
            onRequest={() => void requestCode()}
            onShared={() => code && onInvited(code)}
          />
        ) : (
          <JoinPanel onDone={onClose} canShare={canShare} />
        )}
      </Animated.View>
    </Modal>
  );
}

function InvitePanel({
  code,
  canShare,
  issuing,
  error,
  onRequest,
  onShared,
}: {
  code: string | null;
  canShare: boolean;
  issuing: boolean;
  error: string | null;
  onRequest: () => void;
  onShared: () => void;
}) {
  const colors = useColors();
  const [copied, setCopied] = useState(false);

  if (!canShare) {
    return (
      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.md }}>
        <AppText variant="heading">Sharing needs an account</AppText>
        <AppText variant="body" color={colors.muted} style={{ lineHeight: 22 }}>
          A code has to live somewhere both phones can check it, so family sharing is the one
          part of VitaliQ that cannot work on this phone alone. Your readings stay local either
          way.
        </AppText>
        <Button
          label="Go to sign in"
          onPress={() => {
            router.navigate('/sign-in');
          }}
          style={{ marginTop: space.sm }}
        />
      </View>
    );
  }

  if (!code) {
    return (
      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.md }}>
        <AppText variant="body" color={colors.muted} style={{ lineHeight: 22 }}>
          A new code grants resting heart rate, HRV, sleep and steps. You can narrow it per person
          once they have joined, and revoke it at any time.
          {' '}{DISCLOSURE.inviteNoData}
        </AppText>
        {error ? (
          <AppText variant="caption" color={colors.danger} accessibilityLiveRegion="polite">
            {error}
          </AppText>
        ) : null}
        <Button label="Create an invite code" busy={issuing} onPress={onRequest} />
      </View>
    );
  }

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard can be refused; the code is on screen to read out either way.
    }
  };

  const share = () => {
    Share.share({
      message: `Join my VitaliQ family circle with this code: ${pretty(code)}. It works once and lasts 24 hours.`,
    })
      .then(onShared)
      .catch(() => {});
  };

  return (
    <Animated.View
      entering={FadeIn.duration(duration.fast)}
      style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.lg }}>
      {/* Invite made: the mascot nods once. */}
      <View style={{ alignItems: 'center', marginBottom: -space.sm }}>
        <Mascot size={88} pose="calm" action="nod" breathe={false} />
      </View>
      <View
        accessible
        accessibilityLabel={`Your invite code is ${code.split('').join(' ')}`}
        style={{
          borderRadius: radius.card,
          borderWidth: 1,
          borderStyle: 'dashed',
          borderColor: colors.outline,
          backgroundColor: colors.chipFill,
          paddingVertical: space.xl,
          alignItems: 'center',
          gap: 6,
        }}>
        <AppText
          variant="hero"
          style={{ fontSize: 34, lineHeight: 40, letterSpacing: 4, fontFamily: fonts.semibold }}>
          {pretty(code)}
        </AppText>
        <AppText variant="caption" color={colors.muted}>
          Expires in 24 hours · one use
        </AppText>
      </View>

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <SheetButton
          label={copied ? 'Copied' : 'Copy code'}
          Icon={copied ? Check : Copy}
          onPress={copy}
          tone={copied ? 'good' : 'plain'}
        />
        <SheetButton label="Share" Icon={Share2} onPress={share} tone="primary" />
      </View>

      <Pressable
        role="button"
        aria-label="Generate a new code"
        onPress={onRequest}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          minHeight: TOUCH,
          opacity: pressed ? 0.6 : 1,
        })}>
        <RefreshCw size={14} color={colors.muted} strokeWidth={2} />
        <AppText variant="captionStrong" color={colors.muted}>
          New code
        </AppText>
      </Pressable>

      <Divider />
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        They join seeing nothing. You choose what each person sees afterwards, and you can take it
        back at any time.
      </AppText>
    </Animated.View>
  );
}

function JoinPanel({ onDone, canShare }: { onDone: () => void; canShare: boolean }) {
  const colors = useColors();
  const [value, setValue] = useState('');
  const [state, setState] = useState<'idle' | 'bad' | 'sent' | 'busy'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const ready = value.length === LEN;

  const paste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      setValue(normalise(text));
      setState('idle');
      setMessage(null);
    } catch {
      // Reading the clipboard can be refused; typing still works.
    }
  };

  if (!canShare) {
    return (
      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.md }}>
        <AppText variant="heading">Joining needs an account</AppText>
        <AppText variant="body" color={colors.muted} style={{ lineHeight: 22 }}>
          The code is checked on the server, so you need to be signed in before you can join
          another person&apos;s circle.
        </AppText>
        <Button
          label="Go to sign in"
          onPress={() => {
            router.navigate('/sign-in');
          }}
          style={{ marginTop: space.sm }}
        />
      </View>
    );
  }

  /**
   * The code is checked by redeem_invite() on the server, which also applies
   * the rate limit and creates the share. Its error text is deliberately the
   * same for every failure reason, so it is shown as-is rather than being
   * turned into a more specific message here.
   */
  const submit = async () => {
    if (!ready || state === 'busy') return;
    setState('busy');
    setMessage(null);
    const result = await redeemInvite(value);
    if (result.ok) {
      setState('sent');
    } else {
      setState('bad');
      setMessage(result.error);
    }
  };

  if (state === 'sent') {
    return (
      <Animated.View
        entering={FadeIn.duration(duration.fast)}
        style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.lg, alignItems: 'center' }}>
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: colors.chipFill,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Check size={26} color={colors.good} strokeWidth={2.4} />
        </View>
        <AppText variant="heading" style={{ textAlign: 'center' }}>
          Request sent
        </AppText>
        <AppText variant="body" color={colors.muted} style={{ textAlign: 'center', lineHeight: 22 }}>
          You will appear in their circle. You see nothing of theirs until they pick what to share,
          and they may pick nothing.
        </AppText>
        <Pressable
          role="button"
          aria-label="Done"
          onPress={onDone}
          style={({ pressed }) => ({
            marginTop: space.sm,
            alignSelf: 'stretch',
            height: 54,
            borderRadius: radius.pill,
            backgroundColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.85 : 1,
          })}>
          <AppText variant="heading" color={colors.onIndigo} style={{ fontFamily: fonts.semibold, fontSize: 15 }}>
            Done
          </AppText>
        </Pressable>
      </Animated.View>
    );
  }

  return (
    <Animated.View
      entering={FadeIn.duration(duration.fast)}
      style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.md }}>
      <AppText variant="caption" color={colors.muted}>
        Enter the code they sent you
      </AppText>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          height: 64,
          borderRadius: radius.tag,
          borderWidth: state === 'bad' ? 2 : 1,
          borderColor: state === 'bad' ? colors.accent : colors.outline,
          paddingLeft: space.lg,
          paddingRight: space.sm,
        }}>
        <TextInput
          value={value.length > 4 ? pretty(value) : value}
          onChangeText={(t) => {
            setValue(normalise(t));
            setState('idle');
          }}
          onSubmitEditing={submit}
          placeholder="ABCD 2345"
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="go"
          maxLength={LEN + 1}
          aria-label="Invite code"
          style={{
            flex: 1,
            fontFamily: fonts.semibold,
            fontSize: 24,
            letterSpacing: 3,
            color: colors.ink,
            paddingVertical: 0,
          }}
        />
        <Pressable
          role="button"
          aria-label="Paste from clipboard"
          onPress={paste}
          style={({ pressed }) => ({
            width: TOUCH,
            height: TOUCH,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}>
          <ClipboardPaste size={18} color={colors.muted} strokeWidth={1.9} />
        </Pressable>
      </View>

      {state === 'bad' ? (
        <AppText variant="captionStrong" color={colors.danger} accessibilityLiveRegion="polite">
          {/* The server answers the same way for expired, used, unknown and
              your-own codes, on purpose: a specific reason would let someone
              work out which codes exist. */}
          {message ?? 'That code is not valid. Ask them for a new one.'}
        </AppText>
      ) : (
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          Joining does not give you their readings. It puts you in their circle, and they decide
          what you can see.
        </AppText>
      )}

      <Pressable
        role="button"
        aria-label="Join this circle"
        disabled={!ready || state === 'busy'}
        onPress={() => void submit()}
        style={({ pressed }) => ({
          marginTop: space.sm,
          height: 54,
          borderRadius: radius.pill,
          backgroundColor: colors.accent,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: !ready || state === 'busy' ? 0.4 : pressed ? 0.85 : 1,
        })}>
        <AppText variant="heading" color={colors.onIndigo} style={{ fontFamily: fonts.semibold, fontSize: 15 }}>
          {state === 'busy' ? 'Checking the code' : 'Join circle'}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

function SheetButton({
  label,
  Icon,
  onPress,
  tone,
}: {
  label: string;
  Icon: typeof Copy;
  onPress: () => void;
  tone: 'plain' | 'primary' | 'good';
}) {
  const colors = useColors();
  const fg = tone === 'primary' ? colors.onIndigo : tone === 'good' ? colors.good : colors.ink;
  return (
    <Pressable
      role="button"
      aria-label={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height: 52,
        borderRadius: radius.pill,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.sm,
        backgroundColor: tone === 'primary' ? colors.accent : 'transparent',
        borderWidth: tone === 'primary' ? 0 : 1,
        borderColor: tone === 'good' ? colors.good : colors.outline,
        opacity: pressed ? 0.75 : 1,
      })}>
      <Icon size={16} color={fg} strokeWidth={2} />
      <AppText variant="captionStrong" color={fg} style={{ fontFamily: fonts.semibold }}>
        {label}
      </AppText>
    </Pressable>
  );
}
