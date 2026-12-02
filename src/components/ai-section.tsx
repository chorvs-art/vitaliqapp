import { Sparkles } from 'lucide-react-native';
import { ActivityIndicator, ScrollView, View } from 'react-native';

import type { AiSections } from '@/ai/use-ai';
import { AppText } from '@/components/ui/app-text';
import { IconBadge, METRIC_VISUAL } from '@/components/ui/icon-badge';
import { SectionLabel, SectionTitle } from '@/components/ui/screen';
import { PAGE_X, radius, space } from '@/constants/theme';
import { useColors } from '@/state/theme';

/**
 * Insights: one short summary of every finding, under the findings. Nothing else from the model
 * is shown here, so the screen reads as findings first and a single paragraph after.
 * Renders nothing when the AI is off, so a build or mode without it looks unchanged.
 */
export function AiSummary({ sections }: { sections: AiSections }) {
  const colors = useColors();
  if (sections.phase === 'off') return null;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
      <SectionLabel>Summary</SectionLabel>
      {sections.phase === 'loading' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.md, minHeight: 44 }} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={colors.muted} />
          <AppText variant="caption" color={colors.muted}>
            Writing a short summary
          </AppText>
        </View>
      ) : null}
      {sections.phase === 'failed' || (sections.phase === 'ready' && !sections.summary) ? (
        <AppText variant="caption" color={colors.muted} style={{ marginTop: space.sm, lineHeight: 19 }} accessibilityLiveRegion="polite">
          No summary right now. The findings above are unchanged.
        </AppText>
      ) : null}
      {sections.phase === 'ready' && sections.summary ? (
        <>
          <AppText variant="body" style={{ marginTop: space.sm, lineHeight: 25 }}>
            {sections.summary}
          </AppText>
          <AppText variant="stamp" color={colors.muted} style={{ marginTop: space.sm }}>
            Written by Gemini from demo data. Not medical advice.
          </AppText>
        </>
      ) : null}
    </View>
  );
}

/**
 * Home and Insights: up to three short options, as a row of swipeable cards rather than a
 * checklist. Each card wears the icon of the first measurement it relates to, or a sparkle.
 * Shows nothing while loading or when the model has nothing usable.
 */
export function AiSuggestions({ sections }: { sections: AiSections }) {
  const colors = useColors();
  if (sections.phase !== 'ready' || sections.suggestions.length === 0) return null;
  return (
    <View style={{ marginTop: space.xxl }}>
      <SectionTitle title="Options to try" />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_X, gap: space.md, paddingTop: space.xs }}>
        {sections.suggestions.map((item, k) => {
          const metric = item.metrics.find((m): m is keyof typeof METRIC_VISUAL => m in METRIC_VISUAL);
          return (
            <View
              key={`${item.title}-${k}`}
              accessible
              accessibilityLabel={`${item.title}. ${item.body}`}
              style={{ width: 220, padding: space.lg, gap: space.sm, borderRadius: radius.tile, backgroundColor: colors.accentSoft }}>
              {metric ? (
                <IconBadge metric={metric} size={36} />
              ) : (
                <IconBadge Icon={Sparkles} color={colors.accent} size={36} />
              )}
              <AppText variant="bodyStrong">{item.title}</AppText>
              <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                {item.body}
              </AppText>
            </View>
          );
        })}
      </ScrollView>
      <AppText variant="stamp" color={colors.muted} style={{ marginTop: space.sm, paddingHorizontal: PAGE_X }}>
        Written by Gemini from demo data. Not medical advice.
      </AppText>
    </View>
  );
}
