import { ArrowUp } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { buildAiContext } from '@/ai/ai-context';
import { askAi, useAiEnabled, useAiSections } from '@/ai/use-ai';
import { AiSuggestions, AiSummary } from '@/components/ai-section';
import { InterpretationList, LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { heroMascot } from '@/components/overview-model';
import { SafetyNote } from '@/components/safety-note';
import { AppText } from '@/components/ui/app-text';
import { Mascot } from '@/components/ui/mascot';
import { SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { askCoachAI } from '@/api/coach';
import { answerQuestion, suggestionsFor } from '@/health/coach';
import { checkText } from '@/health/interpretation/safety';
import { activeInterpretation } from '@/health/pipeline';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';
import { useWatchLink } from '@/state/watch-link';

/** `ai`: written by Gemini from the finding summaries, and labelled as such. */
type Message = { id: number; from: 'me' | 'coach'; text: string; ai?: boolean };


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
  // The paired band's demonstration data can use the AI route in the simulator rig (no account
  // needed). It sits in front of the backend route below and falls back to it on any failure.
  const { ai: askRig } = useWatchLink();
  const rigAiEnabled = useAiEnabled(mode);
  const aiSections = useAiSections(interpretation, rigAiEnabled);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  /** The last answer was one the coach could not give: the mascot shrugs once. */
  const [cantHelp, setCantHelp] = useState(false);
  // Same mood as the Health hero, so the character does not reset when the screen opens.
  const mood = heroMascot(active);

  const replyFor = (question: string) =>
    answerQuestion(question, {
      mode: active.mode,
      phase: active.live?.phase ?? 'loading',
      interpretation,
      statusMessage: active.live?.error ?? null,
    });

  // A rule-based answer is ready at once; the short delay only paces its display.
  const answer = useCallback((text: string, unsupported: boolean, ai: boolean) => {
    const timer = setTimeout(
      () => {
        setMessages((m) => [...m, { id: nextId.current++, from: 'coach', text, ai }]);
        setCantHelp(unsupported);
        setThinking(false);
      },
      ai ? 0 : 700,
    );
    return () => clearTimeout(timer);
  }, []);

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || thinking) return;
    setMessages((m) => [...m, { id: nextId.current++, from: 'me', text: q }]);
    setDraft('');
    setThinking(true);
    const rule = replyFor(q);
    if (rigAiEnabled && interpretation) {
      const generated = await askAi(askRig, buildAiContext(interpretation), q);
      if (generated) return answer(generated, false, true);
    }
    // Only the finding summaries the person can already read leave the phone; never raw readings.
    const findings = interpretation
      ? interpretation.items.filter((i) => i.status !== 'withheld').map((i) => `${i.title}. ${i.summary}`)
      : [];
    const ai = await askCoachAI(q, findings);
    // Gemini's text goes through the same safety rules as VitaliQ's own sentences. Anything they
    // flag, and any failure (no account, offline, not configured), falls back to the rule-based answer.
    if (ai.ok && checkText(ai.value.answer).length === 0) answer(ai.value.answer, false, true);
    else answer(rule.text, rule.category === 'unsupported', false);
  };

  return (
    // Android is edge-to-edge, so the window no longer resizes: both platforms need padding.
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, backgroundColor: colors.paper, paddingTop: insets.top }}>
      <ScrollView
        ref={scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => messages.length > 1 && scroll.current?.scrollToEnd({ animated: true })}
        contentContainerStyle={{ paddingBottom: space.lg }}>
        <SubScreenHeader
          title="Insights"
          subtitle={
            rigAiEnabled
              ? 'Findings worked out on this phone. Summary and options written by Gemini.'
              : 'Explanations of your analysed results, worked out on this phone.'
          }
        />
        <SourceBanner mode={mode} />

        {!interpretation ? <LiveStatusCard live={active.live} /> : null}
        {interpretation ? (
          <View style={{ marginTop: space.section }}>
            <View style={{ paddingHorizontal: PAGE_X }}>
              <SectionLabel>Findings</SectionLabel>
            </View>
            <InterpretationList items={interpretation.items} compact />
          </View>
        ) : null}
        {/* The findings first, then the summary of them and what to try. */}
        <AiSummary sections={aiSections} />
        <AiSuggestions sections={aiSections} />

        <View
          style={{
            paddingHorizontal: PAGE_X,
            marginTop: space.section,
            gap: space.sm,
          }}>
          {/* Working while an answer is prepared, otherwise the Health mood. No idle Breathe or
              Blink: this screen also lists findings, which are never animated. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Mascot
              size={56}
              pose={thinking ? 'working' : mood.pose}
              action={thinking ? null : cantHelp ? 'shrug' : mood.action}
              replayKey={`${mood.replayKey ?? ''}:${messages.length}`}
              breathe={false}
            />
            <View style={{ flex: 1 }}>
              <SectionLabel>Ask VitaliQ</SectionLabel>
            </View>
          </View>
          <View style={{ alignItems: 'flex-start', marginTop: space.xs }}>
            {suggestionsFor(interpretation).map((q) => (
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
                    {m.ai ? (
                      <AppText variant="stamp" color={colors.muted} style={{ marginTop: space.sm }}>
                        AI-generated from your findings · not medical advice
                      </AppText>
                    ) : null}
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
            placeholder="Ask what changed or what it means"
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
