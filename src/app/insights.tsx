import { ArrowUp } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { Card, Divider, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { duration } from '@/constants/motion';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import {
  ASK_FALLBACK,
  ASK_REPLIES,
  ASK_SUGGESTIONS,
  INSIGHTS,
  METRIC_DETAIL,
  type Insight,
} from '@/data/sample';
import { answerQuestion, COACH_SUGGESTIONS } from '@/health/coach';
import { activeInterpretation } from '@/health/pipeline';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

type Message = { id: number; from: 'me' | 'coach'; text: string };

const SEED_QUESTION = 'How is exam week affecting me?';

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
  // Sample preview keeps the original lookup replies. Live and engine-demo answer only from the
  // Task 04 interpretation report, through answerQuestion, and never fall back to sample replies.
  const sample = mode === 'sample-preview';
  const interpretation = activeInterpretation(active);
  const [draft, setDraft] = useState('');
  // In sample preview it starts true: the seeded question below is being answered.
  const [thinking, setThinking] = useState(sample);
  const [messages, setMessages] = useState<Message[]>(sample ? [{ id: 1, from: 'me', text: SEED_QUESTION }] : []);

  const replyFor = (question: string): string => {
    if (sample) return ASK_REPLIES[question] ?? ASK_FALLBACK;
    return answerQuestion(question, {
      mode: active.mode === 'engine-demo' ? 'engine-demo' : 'live',
      phase: active.mode === 'live' ? (active.live?.phase ?? 'loading') : null,
      interpretation,
      statusMessage: active.mode === 'live' ? (active.live?.error ?? null) : null,
    }).text;
  };

  // The answer is worked out when the question is asked; the delay only paces its display.
  const answer = useCallback((text: string) => {
    const timer = setTimeout(() => {
      setMessages((m) => [...m, { id: nextId.current++, from: 'coach', text }]);
      setThinking(false);
    }, 700);
    return () => clearTimeout(timer);
  }, []);

  // The sample mockup opens with a question already asked. Answer it so the thread is not left hanging.
  useEffect(() => {
    if (!sample) return;
    return answer(ASK_REPLIES[SEED_QUESTION] ?? ASK_FALLBACK);
  }, [answer, sample]);

  const ask = (text: string) => {
    const q = text.trim();
    if (!q || thinking) return;
    setMessages((m) => [...m, { id: nextId.current++, from: 'me', text: q }]);
    setDraft('');
    setThinking(true);
    answer(replyFor(q));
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
          subtitle={sample ? 'Patterns from your last 30 days.' : 'Explanations of your analysed results. Deterministic, on this phone.'}
        />
        <SourceBanner mode={mode} />

        {sample ? (
          <View
            style={{
              paddingHorizontal: PAGE_X,
              marginTop: space.xxl,
              gap: space.lg,
            }}>
            {INSIGHTS.map((i) => (
              <InsightCard key={i.id} insight={i} />
            ))}
          </View>
        ) : (
          <>
            {active.mode === 'live' && !interpretation ? <LiveStatusCard live={active.live} /> : null}
            {interpretation ? <InterpretationList items={interpretation.items} /> : null}
          </>
        )}

        <View
          style={{
            paddingHorizontal: PAGE_X,
            marginTop: space.section,
            gap: space.sm,
          }}>
          <SectionLabel>Ask VitaliQ</SectionLabel>
          <View style={{ alignItems: 'flex-start', marginTop: space.xs }}>
            {(sample ? ASK_SUGGESTIONS : COACH_SUGGESTIONS).map((q) => (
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
                {sample ? 'VitaliQ is reading your last 30 days' : 'Checking your interpretation results'}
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
            placeholder={sample ? 'Ask about sleep, stress, training' : 'Ask what changed, your baseline or the limits'}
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

function InsightCard({ insight }: { insight: Insight }) {
  const colors = useColors();
  return (
    <Card
      accessible
      accessibilityLabel={`${insight.category}. ${insight.confidence}. ${insight.title}. ${insight.body}${insight.tryThis ? ` Try: ${insight.tryThis}` : ''}`}
      style={{ padding: space.xl, gap: space.md }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}>
        <AppText variant="label" caps color={colors.accentText}>
          {insight.category}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
          {insight.confidence}
        </AppText>
      </View>
      <AppText variant="heading">{insight.title}</AppText>
      <AppText variant="body" color={colors.muted} style={{ lineHeight: 24 }}>
        {insight.body}
      </AppText>
      <AppText variant="caption" color={colors.muted} style={{ fontSize: 12, lineHeight: 18 }}>
        Read from your {insight.basedOn.map((k) => METRIC_DETAIL[k].label.toLowerCase()).join(', ')}
        {insight.evidence ? ` · ${insight.evidence}` : ''}
      </AppText>
      {insight.tryThis ? (
        <>
          <View style={{ marginTop: space.sm }}>
            <Divider />
          </View>
          <AppText variant="label" caps color={colors.muted} style={{ marginTop: space.sm }}>
            Try
          </AppText>
          <AppText variant="body" style={{ lineHeight: 24 }}>
            {insight.tryThis}
          </AppText>
        </>
      ) : null}
    </Card>
  );
}
