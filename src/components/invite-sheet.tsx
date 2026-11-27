import * as Clipboard from 'expo-clipboard';
import { Check, ClipboardPaste, Copy, RefreshCw, Share2, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, Share, TextInput, View } from 'react-native';
import Animated, { FadeIn, LinearTransition, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { Divider } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { useColors } from '@/state/theme';

/** No O/0, I/1 or L: these get read aloud and typed in by hand. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LEN = 8;

function makeCode() {
  let out = '';
  for (let i = 0; i < LEN; i++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return out;
}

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
  const [mode, setMode] = useState<Mode>('invite');
  const [code, setCode] = useState(makeCode);

  // Each opening starts on Invite with a fresh code; a stale code helps no one.
  const [wasOpen, setWasOpen] = useState(visible);
  if (visible !== wasOpen) {
    setWasOpen(visible);
    if (visible) {
      setMode('invite');
      setCode(makeCode());
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable aria-label="Close" onPress={onClose} style={{ flex: 1, backgroundColor: colors.scrim }} />
      <Animated.View
        layout={LinearTransition.duration(200).reduceMotion(ReduceMotion.System)}
        style={{
          backgroundColor: colors.paper,
          borderTopLeftRadius: radius.card,
          borderTopRightRadius: radius.card,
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
              Codes last 24 hours and work once.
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
          <InvitePanel code={code} onRegenerate={() => setCode(makeCode())} onShared={() => onInvited(code)} />
        ) : (
          <JoinPanel onDone={onClose} />
        )}
      </Animated.View>
    </Modal>
  );
}

function InvitePanel({
  code,
  onRegenerate,
  onShared,
}: {
  code: string;
  onRegenerate: () => void;
  onShared: () => void;
}) {
  const colors = useColors();
  const [copied, setCopied] = useState(false);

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
      message: `Join my Vitaliq family circle with this code: ${pretty(code)}. It works once and lasts 24 hours.`,
    })
      .then(onShared)
      .catch(() => {});
  };

  return (
    <Animated.View
      entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
      style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.lg }}>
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
        onPress={onRegenerate}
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

function JoinPanel({ onDone }: { onDone: () => void }) {
  const colors = useColors();
  const [value, setValue] = useState('');
  const [state, setState] = useState<'idle' | 'bad' | 'sent'>('idle');
  const ready = value.length === LEN;

  const paste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      setValue(normalise(text));
      setState('idle');
    } catch {
      // Reading the clipboard can be refused; typing still works.
    }
  };

  const submit = () => {
    if (!ready) return;
    // A real build checks the code on the server. Sample codes starting with Z are the
    // rejected case, so the error state is reachable in a demo.
    if (value.startsWith('Z')) {
      setState('bad');
      return;
    }
    setState('sent');
  };

  if (state === 'sent') {
    return (
      <Animated.View
        entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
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
            backgroundColor: colors.indigo,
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
      entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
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
        <AppText variant="captionStrong" color={colors.accentText} accessibilityLiveRegion="polite">
          That code has expired or has already been used. Ask them for a new one.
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
        disabled={!ready}
        onPress={submit}
        style={({ pressed }) => ({
          marginTop: space.sm,
          height: 54,
          borderRadius: radius.pill,
          backgroundColor: colors.indigo,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: !ready ? 0.4 : pressed ? 0.85 : 1,
        })}>
        <AppText variant="heading" color={colors.onIndigo} style={{ fontFamily: fonts.semibold, fontSize: 15 }}>
          Join circle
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
        backgroundColor: tone === 'primary' ? colors.indigo : 'transparent',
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
