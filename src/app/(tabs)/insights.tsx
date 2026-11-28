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
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SafetyNote } from '@/components/safety-note';
import { AppText } from '@/components/ui/app-text';
import { Divider, ScreenHeader, SectionLabel } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import {
  ASK_FALLBACK,
  ASK_REPLIES,
  ASK_SUGGESTIONS,
  INSIGHTS,
  METRIC_DETAIL,
  type Insight,
} from '@/data/sample';
import { useColors } from '@/state/theme';

type Message = { id: number; from: 'me' | 'coach'; text: string };

const SEED_QUESTION = 'How is exam week affecting me?';

export default function InsightsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const nextId = useRef(2);
  const [draft, setDraft] = useState('');
  // Starts true: the seeded question below is being answered.
  const [thinking, setThinking] = useState(true);
  const [messages, setMessages] = useState<Message[]>([{ id: 1, from: 'me', text: SEED_QUESTION }]);

  const answer = useCallback((question: string) => {
    const timer = setTimeout(() => {
      setMessages((m) => [
        ...m,
        {
          id: nextId.current++,
          from: 'coach',
          text: ASK_REPLIES[question] ?? ASK_FALLBACK,
        },
      ]);
      setThinking(false);
    }, 700);
    return () => clearTimeout(timer);
  }, []);

  // The mockup opens with a question already asked. Answer it so the thread is not left hanging.
  useEffect(() => answer(SEED_QUESTION), [answer]);

  const ask = (text: string) => {
    const q = text.trim();
    if (!q || thinking) return;
    setMessages((m) => [...m, { id: nextId.current++, from: 'me', text: q }]);
    setDraft('');
    setThinking(true);
    answer(q);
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
        <ScreenHeader title="Ai Insights" subtitle="Patterns from your last 30 days." />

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

        <View
          style={{
            paddingHorizontal: PAGE_X,
            marginTop: space.section,
            gap: space.sm,
          }}>
          <SectionLabel>Ask Vitaliq</SectionLabel>
          <View style={{ alignItems: 'flex-start', marginTop: space.xs }}>
            {ASK_SUGGESTIONS.map((q) => (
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
                entering={FadeInDown.duration(220).reduceMotion(ReduceMotion.System)}
                style={{
                  alignSelf: m.from === 'me' ? 'flex-end' : 'flex-start',
                  maxWidth: '86%',
                }}>
                {m.from === 'me' ? (
                  <View
                    style={{
                      backgroundColor: colors.indigo,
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
                      backgroundColor: colors.nav,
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
                Vitaliq is reading your last 30 days
              </AppText>
            )}
          </View>
        </View>

        <SafetyNote variant="long" />
      </ScrollView>

      <View
        style={{
          paddingHorizontal: PAGE_X,
          paddingTop: space.md,
          paddingBottom: space.lg,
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
            placeholder="Ask about sleep, stress, training"
            placeholderTextColor={colors.muted}
            returnKeyType="send"
            aria-label="Ask Vitaliq"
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
              width: 38,
              height: 38,
              borderRadius: 19,
              backgroundColor: colors.indigo,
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
    <View
      accessible
      accessibilityLabel={`${insight.category}. ${insight.confidence}. ${insight.title}. ${insight.body}${insight.tryThis ? ` Try: ${insight.tryThis}` : ''}`}
      style={{
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: colors.paper,
        padding: space.xl,
        gap: space.md,
      }}>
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
    </View>
  );
}
