import { router } from 'expo-router';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProfileForm } from '@/components/profile-form';
import { AppText } from '@/components/ui/app-text';
import { VitaliqMark } from '@/components/ui/logo';
import { Mascot } from '@/components/ui/mascot';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { SOURCES, WELCOME_STEPS } from '@/data/sample';
import { draftOf, validateProfile, type ProfileDraft } from '@/lib/profile';
import { useAppState } from '@/state/app-state';
import { useProfile } from '@/state/profile';
import { useColors } from '@/state/theme';

/**
 * First run. Three things a student has to know before the numbers mean anything:
 * that nothing needs logging, that their own history is the yardstick, and where
 * the app stops. Then the profile (name, age, weight, height), which stands in for an
 * account and is kept on this phone. The last screen connects a source, because a
 * reading has to come from somewhere.
 *
 * The intro can be skipped; the profile cannot. Someone who finished the intro before
 * profiles existed lands straight on the profile step.
 */
export default function WelcomeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { finishOnboarding, onboarded } = useAppState();
  const { profile, saveProfile } = useProfile();
  const PROFILE_STEP = WELCOME_STEPS.length;
  const [step, setStep] = useState(onboarded ? PROFILE_STEP : 0);
  const total = WELCOME_STEPS.length + 2;
  const onProfile = step === PROFILE_STEP;
  const onSource = step === PROFILE_STEP + 1;
  const [draft, setDraft] = useState<ProfileDraft>(() => draftOf(profile));
  const [showErrors, setShowErrors] = useState(false);
  const checked = validateProfile(draft);

  const done = () => {
    finishOnboarding();
    router.replace('/');
  };
  // Skip leaves the intro, never the profile.
  const skip = () => (profile ? done() : setStep(PROFILE_STEP));
  const next = () => {
    if (onSource) return done();
    if (onProfile) {
      if (!checked.ok) return setShowErrors(true);
      void saveProfile(checked.value);
    }
    setStep((s) => s + 1);
  };
  const cta = onSource ? 'Start using VitaliQ' : onProfile ? 'Save and continue' : 'Next';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{
        flex: 1,
        backgroundColor: colors.indigo,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
      }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: PAGE_X,
          paddingTop: space.md,
        }}>
        <VitaliqMark width={44} />
        {onProfile || onSource ? (
          <View style={{ minHeight: TOUCH }} />
        ) : (
        <Pressable
          role="button"
          aria-label="Skip the introduction"
          onPress={skip}
          style={({ pressed }) => ({
            minHeight: TOUCH,
            justifyContent: 'center',
            paddingHorizontal: 4,
            opacity: pressed ? 0.6 : 1,
          })}>
          <AppText variant="captionStrong" color={colors.onIndigoMuted}>
            Skip
          </AppText>
        </Pressable>
        )}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: PAGE_X, paddingBottom: space.xl }}>
        {onSource ? (
          <SourceStep />
        ) : onProfile ? (
          <ProfileStep
            draft={draft}
            onChange={setDraft}
            errors={checked.ok ? {} : checked.errors}
            showErrors={showErrors}
          />
        ) : (
          <TextStep index={step} />
        )}
      </ScrollView>

      <View style={{ paddingHorizontal: PAGE_X, paddingBottom: space.lg, gap: space.lg }}>
        <View style={{ flexDirection: 'row', gap: 6 }} aria-hidden>
          {Array.from({ length: total }, (_, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                height: 3,
                borderRadius: 2,
                backgroundColor: i <= step ? colors.accentOnIndigo : colors.indigoSoft,
              }}
            />
          ))}
        </View>

        <Pressable
          role="button"
          aria-label={cta}
          onPress={next}
          style={({ pressed }) => ({
            height: 56,
            borderRadius: radius.pill,
            backgroundColor: colors.buttonOnIndigo,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.85 : 1,
          })}>
          <AppText variant="heading" color={colors.buttonOnIndigoText} style={{ fontFamily: fonts.semibold }}>
            {cta}
          </AppText>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

/** The profile instead of an account: four fields, stored on this phone only. */
function ProfileStep(props: Omit<Parameters<typeof ProfileForm>[0], 'tone'>) {
  const colors = useColors();
  return (
    <Animated.View entering={FadeIn.duration(duration.base)} style={{ paddingTop: space.huge, gap: space.lg }}>
      <AppText variant="title" role="heading" aria-level={1} color={colors.onIndigo} style={{ fontSize: 32, lineHeight: 40 }}>
        Tell us about you.
      </AppText>
      <AppText variant="body" color={colors.onIndigoMuted} style={{ lineHeight: 25 }}>
        No account needed. This stays on your phone, and you can change it any time from You.
      </AppText>
      <View style={{ marginTop: space.sm }}>
        <ProfileForm {...props} tone="indigo" />
      </View>
    </Animated.View>
  );
}

function TextStep({ index }: { index: number }) {
  const colors = useColors();
  const s = WELCOME_STEPS[index];
  return (
    <Animated.View
      key={s.id}
      entering={FadeIn.duration(duration.base)}
      style={{ paddingTop: space.huge, gap: space.lg }}>
      {/* The mascot greets once, on the first step only. */}
      {index === 0 ? (
        <View style={{ alignItems: 'center', marginBottom: space.sm }}>
          <Mascot size={150} pose="pleased" action="wave" breathe={false} />
        </View>
      ) : null}
      <AppText
        variant="title"
        role="heading"
        aria-level={1}
        color={colors.onIndigo}
        style={{ fontSize: 32, lineHeight: 40 }}>
        {s.title}
      </AppText>
      <AppText variant="body" color={colors.onIndigoMuted} style={{ lineHeight: 25 }}>
        {s.body}
      </AppText>

      <View style={{ marginTop: space.md, gap: space.md }}>
        {s.points.map((p) => (
          <View key={p} style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start' }}>
            <View style={{ paddingTop: 4 }}>
              <Check size={16} color={colors.accentOnIndigo} strokeWidth={2.5} />
            </View>
            <AppText variant="body" color={colors.onIndigo} style={{ flex: 1, lineHeight: 23 }}>
              {p}
            </AppText>
          </View>
        ))}
      </View>
    </Animated.View>
  );
}

/** Pick where readings come from. Nothing here asks the student to buy anything. */
function SourceStep() {
  const colors = useColors();
  const [picked, setPicked] = useState<string[]>(
    SOURCES.filter((s) => s.state === 'connected').map((s) => s.id),
  );

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Animated.View
      entering={FadeIn.duration(duration.base)}
      style={{ paddingTop: space.huge, gap: space.lg }}>
      <AppText
        variant="title"
        role="heading"
        aria-level={1}
        color={colors.onIndigo}
        style={{ fontSize: 32, lineHeight: 40 }}>
        Your readings come from the device you already own.
      </AppText>
      <AppText variant="body" color={colors.onIndigoMuted} style={{ lineHeight: 25 }}>
        One source is enough to start. You can add or remove any of these later, and VitaliQ
        works with what you give it rather than filling in the gaps.
      </AppText>

      <View style={{ marginTop: space.sm, gap: space.sm }}>
        {SOURCES.map((s) => {
          const on = picked.includes(s.id);
          return (
            <Pressable
              key={s.id}
              role="checkbox"
              aria-checked={on}
              aria-label={`${s.name}, ${s.via}`}
              onPress={() => toggle(s.id)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                minHeight: 60,
                paddingHorizontal: space.lg,
                borderRadius: radius.tag,
                borderWidth: 1,
                borderColor: on ? colors.accentOnIndigo : colors.indigoSoft,
                backgroundColor: on ? colors.indigoSoft : 'transparent',
                opacity: pressed ? 0.75 : 1,
              })}>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="bodyStrong" color={colors.onIndigo}>
                  {s.name}
                </AppText>
                <AppText variant="caption" color={colors.onIndigoMuted}>
                  {s.via}
                </AppText>
              </View>
              {on ? <Check size={18} color={colors.accentOnIndigo} strokeWidth={2.5} /> : null}
            </Pressable>
          );
        })}
      </View>

      <AppText variant="caption" color={colors.onIndigoMuted} style={{ lineHeight: 20 }}>
        No wearable? VitaliQ still counts steps and keeps your log. It will say plainly which
        readings it cannot see.
      </AppText>
    </Animated.View>
  );
}
