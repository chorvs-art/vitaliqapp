import { router } from 'expo-router';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { VitaliqMark } from '@/components/ui/logo';
import { Mascot } from '@/components/ui/mascot';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { SOURCES, WELCOME_STEPS } from '@/data/sample';
import { useAppState } from '@/state/app-state';
import { useColors } from '@/state/theme';

/**
 * First run. Three things a student has to know before the numbers mean anything:
 * that nothing needs logging, that their own history is the yardstick, and where
 * the app stops. The fourth screen connects a source, because a reading has to come
 * from somewhere.
 */
export default function WelcomeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { finishOnboarding } = useAppState();
  const [step, setStep] = useState(0);
  const total = WELCOME_STEPS.length + 1;
  const onSource = step === WELCOME_STEPS.length;

  const done = () => {
    finishOnboarding();
    router.replace('/');
  };

  return (
    <View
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
        <Pressable
          role="button"
          aria-label="Skip the introduction"
          onPress={done}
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
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_X, paddingBottom: space.xl }}>
        {onSource ? <SourceStep /> : <TextStep index={step} />}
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
          aria-label={onSource ? 'Start using VitaliQ' : 'Next'}
          onPress={() => (onSource ? done() : setStep((s) => s + 1))}
          style={({ pressed }) => ({
            height: 56,
            borderRadius: radius.pill,
            backgroundColor: colors.buttonOnIndigo,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.85 : 1,
          })}>
          <AppText variant="heading" color={colors.buttonOnIndigoText} style={{ fontFamily: fonts.semibold }}>
            {onSource ? 'Start using VitaliQ' : 'Next'}
          </AppText>
        </Pressable>
      </View>
    </View>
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
