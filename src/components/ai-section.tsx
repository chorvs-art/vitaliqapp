import { ActivityIndicator, View } from 'react-native';

import type { AiSections } from '@/ai/use-ai';
import { AppText } from '@/components/ui/app-text';
import { Divider, SectionLabel, SectionTitle } from '@/components/ui/screen';
import { PAGE_X, space } from '@/constants/theme';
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
 * Home: up to three short options, above the findings. Shows nothing while loading or when
 * the model has nothing usable, so the screen never holds a gap or an error for an extra.
 */
export function AiSuggestions({ sections }: { sections: AiSections }) {
  const colors = useColors();
  if (sections.phase !== 'ready' || sections.suggestions.length === 0) return null;
  return (
    <View style={{ marginTop: space.xxl }}>
      <SectionTitle title="Options to try" />
      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xs }}>
        {sections.suggestions.map((item, k) => (
          <View key={`${item.title}-${k}`}>
            {k > 0 ? <Divider /> : null}
            <View style={{ paddingVertical: space.md, gap: 2 }}>
              <AppText variant="bodyStrong">{item.title}</AppText>
              <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                {item.body}
              </AppText>
            </View>
          </View>
        ))}
        <Divider />
        <AppText variant="stamp" color={colors.muted} style={{ marginTop: space.sm }}>
          Written by Gemini from demo data. Not medical advice.
        </AppText>
      </View>
    </View>
  );
}
