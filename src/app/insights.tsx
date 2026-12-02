import { ArrowUp } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { InterpretationList, LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { SafetyNote } from '@/components/safety-note';
import { AppText } from '@/components/ui/app-text';
import { Mascot } from '@/components/ui/mascot';
import { SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { answerQuestion, COACH_SUGGESTIONS } from '@/health/coach';
import { activeInterpretation } from '@/health/pipeline';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

type Message = { id: number; from: 'me' | 'coach'; text: string };


/**
 * All findings plus the Ask VitaliQ coach. A pushed screen opened from Health, not a tab.
 *
 * The thread is keyed by experience mode, so switching mode starts a fresh thread and no answer
 * from one mode stays visible in another.
 */
export default function InsightsScreen() {
  const { mode } = useHealthData();
  return <Coach key={mode} />;
}

function Coach() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const nextId = useRef(2);
  const { mode, active } = useHealthData();
  // Every answer is worked out from the Task 04 interpretation report, on this phone. There is
  // no lookup table behind it, so a question the report cannot answer is told so plainly.
  const interpretation = activeInterpretation(active);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  /** The last answer was one the coach could not give: the mascot shrugs once. */
  const [cantHelp, setCantHelp] = useState(false);

  const replyFor = (question: string) =>
    answerQuestion(question, {
      mode: active.mode,
      phase: active.live?.phase ?? 'loading',
      interpretation,
      statusMessage: active.live?.error ?? null,
    });

  // The answer is worked out when the question is asked; the delay only paces its display.
  const answer = useCallback((text: string, unsupported: boolean) => {
    const timer = setTimeout(() => {
      setMessages((m) => [...m, { id: nextId.current++, from: 'coach', text }]);
      setCantHelp(unsupported);
      setThinking(false);
    }, 700);
    return () => clearTimeout(timer);
  }, []);

  const ask = (text: string) => {
    const q = text.trim();
    if (!q || thinking) return;
    setMessages((m) => [...m, { id: nextId.current++, from: 'me', text: q }]);
    setDraft('');
    setThinking(true);
    const reply = replyFor(q);
    answer(reply.text, reply.category === 'unsupported');
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: colors.paper, paddingTop: insets.top }}>
      <ScrollView
        ref={scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => messages.length > 1 && scroll.current?.scrollToEnd({ animated: true })}
        contentContainerStyle={{ paddingBottom: space.lg }}>
        <SubScreenHeader
          title="Insights"
          subtitle="Explanations of your analysed results, worked out on this phone."
        />
        <SourceBanner mode={mode} />

        {!interpretation ? <LiveStatusCard live={active.live} /> : null}
        {interpretation ? <InterpretationList items={interpretation.items} /> : null}

        <View
          style={{
            paddingHorizontal: PAGE_X,
            marginTop: space.section,
            gap: space.sm,
          }}>
          {/* Working while an answer is prepared, then Calm. No idle Breathe or Blink: this screen
              also lists findings, which are never animated. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Mascot
              size={56}
              pose={thinking ? 'working' : 'calm'}
              action={!thinking && cantHelp ? 'shrug' : null}
              replayKey={messages.length}
              breathe={false}
            />
            <View style={{ flex: 1 }}>
              <SectionLabel>Ask VitaliQ</SectionLabel>
            </View>
          </View>
          <View style={{ alignItems: 'flex-start', marginTop: space.xs }}>
            {COACH_SUGGESTIONS.map((q) => (
              <Pressable
                key={q}
                role="button"
                onPress={() => ask(q)}
                style={({ pressed }) => ({
                  minHeight: 44,
                  justifyContent: 'center',
                  opacity: pressed ? 0.6 : 1,
                })}>
                <View
                  style={{
                    paddingHorizontal: 14,
                    height: 36,
                    justifyContent: 'center',
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: colors.outline,
                  }}>
                  <AppText variant="captionStrong">{q}</AppText>
                </View>
              </Pressable>
            ))}
          </View>

          <View style={{ gap: space.md, marginTop: space.lg }}>
            {messages.map((m) => (
              <Animated.View
                key={m.id}
                entering={FadeInDown.duration(duration.base)}
                style={{
                  alignSelf: m.from === 'me' ? 'flex-end' : 'flex-start',
                  maxWidth: '86%',
                }}>
                {m.from === 'me' ? (
                  <View
                    style={{
                      backgroundColor: colors.accent,
                      borderRadius: radius.pill,
                      borderBottomRightRadius: 6,
                      paddingHorizontal: 18,
                      paddingVertical: 12,
                    }}>
                    <AppText variant="captionStrong" color={colors.onIndigo}>
                      {m.text}
                    </AppText>
                  </View>
                ) : (
                  <View
                    style={{
                      backgroundColor: colors.card,
                      borderRadius: 18,
                      borderBottomLeftRadius: 6,
                      paddingHorizontal: 18,
                      paddingVertical: 14,
                    }}>
                    <AppText variant="body" style={{ lineHeight: 24 }}>
                      {m.text}
                    </AppText>
                  </View>
                )}
              </Animated.View>
            ))}
            {thinking && (
              <AppText variant="caption" color={colors.muted} accessibilityLiveRegion="polite">
                Checking your interpretation results
              </AppText>
            )}
          </View>
        </View>

        <SafetyNote variant="long" />
      </ScrollView>

      {/* A pushed screen has no tab bar under it, so the composer clears the home indicator itself. */}
      <View
        style={{
          paddingHorizontal: PAGE_X,
          paddingTop: space.md,
          paddingBottom: Math.max(insets.bottom, space.lg),
          backgroundColor: colors.paper,
        }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            height: 52,
            borderRadius: radius.pill,
            borderWidth: 1,
            borderColor: colors.outline,
            paddingLeft: 18,
            paddingRight: 8,
          }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={() => ask(draft)}
            placeholder="Ask what changed, your baseline or the limits"
            placeholderTextColor={colors.muted}
            returnKeyType="send"
            aria-label="Ask VitaliQ"
            style={{
              flex: 1,
              fontFamily: fonts.regular,
              fontSize: 15,
              color: colors.ink,
              paddingVertical: 0,
            }}
          />
          <Pressable
            role="button"
            aria-label="Send question"
            disabled={!draft.trim() || thinking}
            onPress={() => ask(draft)}
            hitSlop={4}
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: draft.trim() && !thinking ? 1 : 0.4,
            }}>
            <ArrowUp size={18} color={colors.onIndigo} strokeWidth={2.25} />
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
