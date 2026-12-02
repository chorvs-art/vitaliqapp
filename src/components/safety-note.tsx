import { router } from 'expo-router';
import { BookOpen, ChevronRight } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider } from '@/components/ui/screen';
import { PAGE_X, space } from '@/constants/theme';
import { RELIABILITY_LABEL, SAFETY, type Reliability } from '@/data/sample';
import { useColors } from '@/state/theme';

/**
 * The boundary line. Anywhere VitaliQ interprets a reading rather than just showing it,
 * this says what the app is and is not. Plain text under a rule, not a coloured warning
 * box: a banner that looks like an alert gets tuned out, and this needs to be read.
 */
export function SafetyNote({ variant = 'short' }: { variant?: 'short' | 'long' }) {
  const colors = useColors();
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
      <Divider />
      <AppText
        variant="caption"
        color={colors.muted}
        style={{ marginTop: space.lg, lineHeight: 20 }}>
        {variant === 'long' ? SAFETY.long : SAFETY.short}
      </AppText>
      {variant === 'long' ? (
        <AppText variant="captionStrong" color={colors.ink} style={{ marginTop: space.md, lineHeight: 20 }}>
          {SAFETY.urgent}
        </AppText>
      ) : null}
      <Pressable
        role="link"
        aria-label="Read the research behind these insights"
        onPress={() => router.navigate('/evidence')}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          gap: 6,
          opacity: pressed ? 0.6 : 1,
        })}>
        <BookOpen size={16} color={colors.link} strokeWidth={2} />
        <AppText variant="captionStrong" color={colors.link}>
          What this is based on
        </AppText>
        <ChevronRight size={16} color={colors.link} strokeWidth={2} />
      </Pressable>
    </View>
  );
}

const DOTS: Record<Reliability['level'], number> = { high: 3, medium: 2, low: 1 };

/**
 * How well a wearable measures this particular reading. Heart rate is well validated,
 * sleep duration is overcounted and activity intensity is the weakest of all, so the
 * number is never shown without the size of its error.
 */
export function ReliabilityNote({ reliability, source }: { reliability: Reliability; source: string }) {
  const colors = useColors();
  const filled = DOTS[reliability.level];
  const tint = reliability.level === 'high' ? colors.good : colors.warn;

  return (
    <View
      accessible
      accessibilityLabel={`Data quality: ${RELIABILITY_LABEL[reliability.level]}. ${source}. ${reliability.note}`}
      style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ flexDirection: 'row', gap: 3 }} aria-hidden>
          {[0, 1, 2].map((i) => (
            <View
              key={i}
              style={{
                width: 14,
                height: 4,
                borderRadius: 2,
                backgroundColor: i < filled ? tint : colors.track,
              }}
            />
          ))}
        </View>
        <AppText variant="captionStrong" color={tint}>
          {RELIABILITY_LABEL[reliability.level]}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ flex: 1 }} numberOfLines={1}>
          {source}
        </AppText>
      </View>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {reliability.note}
      </AppText>
    </View>
  );
}
