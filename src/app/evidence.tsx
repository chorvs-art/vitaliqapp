import { useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Disclosure } from '@/components/ui/disclosure';
import { Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { SAFETY } from '@/data/sample';
import { referencesFor, resolveReferenceIds } from '@/health/evidence';
import { INTELLIGENCE_CONFIG } from '@/health/intelligence/config';
import { citation, REFERENCE_IDS, type EvidenceReference } from '@/health/interpretation/references';
import { useColors } from '@/state/theme';

/**
 * What the interpretations rest on. VitaliQ reads several wearable readings together and
 * says what changed, so it owes the student the studies behind that and the limits on them.
 */
export default function EvidenceScreen() {
  const colors = useColors();
  const params = useLocalSearchParams<{ ids?: string }>();
  // IDs from an interpretation card. Unknown IDs are dropped; none means the whole library.
  const requested = resolveReferenceIds(params.ids);
  const curated = referencesFor(requested.length ? requested : REFERENCE_IDS);
  return (
    <Screen
      header={
        <SubScreenHeader
          title="What this is based on"
          subtitle="The published research behind your findings."
          fallback="/insights"
        />
      }>
      <View
        style={{
          marginHorizontal: PAGE_X,
          marginTop: space.xxl,
          padding: space.xl,
          borderRadius: radius.tile,
          backgroundColor: colors.card,
          gap: space.md,
        }}>
        <AppText variant="label" caps color={colors.accentText} style={{ fontFamily: fonts.semibold }}>
          The boundary
        </AppText>
        <AppText variant="body" color={colors.ink} style={{ lineHeight: 24 }}>
          {SAFETY.short}
        </AppText>
        <AppText variant="bodyStrong" color={colors.accentText} style={{ lineHeight: 22 }}>
          {SAFETY.urgent}
        </AppText>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>{requested.length ? 'Research behind this finding' : 'Research library'}</SectionLabel>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: space.sm, lineHeight: 19 }}>
          How these measurements behave in general. Not why yours changed.
        </AppText>
        <View style={{ marginTop: space.lg, gap: space.md }}>
          {curated.map((r) => (
            <CuratedReferenceCard key={r.id} reference={r} />
          ))}
        </View>
      </View>

      <ReadingNotes />
    </Screen>
  );
}

/** How the analysis reads numbers, stated from the actual Task 03 configuration. */
function ReadingNotes() {
  const c = INTELLIGENCE_CONFIG;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
      <SectionLabel>How VitaliQ reads your readings</SectionLabel>
      <View style={{ marginTop: space.md, gap: space.lg }}>
        <Point title="Compared with you">
          {`Your usual comes from your last ${c.baselineDays} days, once ${c.minBaselineDays} have readings.`}
        </Point>
        <Point title="One day is not a pattern">
          {`It counts as repeating on ${c.persistenceMinDays} of the last ${c.evaluationDays} days. Not a medical limit.`}
        </Point>
        <Point title="Devices differ">Accuracy varies by device. Each finding lists its limits.</Point>
        <Point title="Same days, not a cause">Changes on the same days are timing only.</Point>
      </View>
    </View>
  );
}

function CuratedReferenceCard({ reference: r }: { reference: EvidenceReference }) {
  const colors = useColors();
  const open = () => WebBrowser.openBrowserAsync(r.url).catch(() => {});
  return (
    <View style={{ borderRadius: radius.tile, borderWidth: 1, borderColor: colors.hairline, backgroundColor: colors.card, padding: space.lg, gap: space.xs }}>
      <AppText variant="label" caps color={colors.muted}>
        {r.id} · {citation(r.id)}
      </AppText>
      <AppText variant="bodyStrong" style={{ lineHeight: 22 }}>
        {r.title}
      </AppText>
      <AppText variant="caption" color={colors.muted}>
        {r.publisher}
      </AppText>
      <Disclosure label="Details" accessibilityLabel={{ closed: 'Show details', open: 'Hide details' }}>
        <AppText variant="caption" style={{ lineHeight: 19, marginTop: space.xs }}>
          {r.summary}
        </AppText>
        <AppText variant="captionStrong" style={{ marginTop: space.sm }}>
          Supports
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {r.supports.join(' ')}
        </AppText>
        <AppText variant="captionStrong" style={{ marginTop: space.sm }}>
          Does not show
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {r.doesNotEstablish.join(' ')}
        </AppText>
        {r.doi ? (
          <AppText variant="caption" color={colors.muted} style={{ fontSize: 12, marginTop: space.sm }}>
            doi {r.doi}
          </AppText>
        ) : null}
      </Disclosure>
      <Pressable
        role="link"
        aria-label={`Open ${citation(r.id)}`}
        onPress={open}
        style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
        <AppText variant="captionStrong" color={colors.accentText}>
          Read the source
        </AppText>
      </Pressable>
    </View>
  );
}

function Point({ title, children }: { title: string; children: string }) {
  const colors = useColors();
  return (
    <View style={{ gap: 4 }}>
      <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
        {title}
      </AppText>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {children}
      </AppText>
    </View>
  );
}
