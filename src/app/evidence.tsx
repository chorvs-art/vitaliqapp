import { useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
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
          subtitle="VitaliQ reads your own history first. Where it leans on published research, here it is."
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
          {SAFETY.long}
        </AppText>
        <AppText variant="bodyStrong" color={colors.accentText} style={{ lineHeight: 22 }}>
          {SAFETY.urgent}
        </AppText>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>{requested.length ? 'Research behind this explanation' : 'Curated research library'}</SectionLabel>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: space.sm, lineHeight: 19 }}>
          Published research about how these measurements behave in general. It does not explain why one
          person&apos;s readings changed, and it is separate from VITALIQ&apos;s own statistical rules.
        </AppText>
        <View style={{ marginTop: space.lg, gap: space.xl }}>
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
      <SectionLabel>How VITALIQ reads your readings</SectionLabel>
      <View style={{ marginTop: space.md, gap: space.lg }}>
        <Point title="Compared with you, not with everyone">
          {`Each reading is compared with your usual, learned from your own last ${c.baselineDays} days. This starts once at least ${c.minBaselineDays} of those days have a reading. We do not use ranges meant for everyone.`}
        </Point>
        <Point title="One day is not a pattern">
          {`A day is flagged when it is far from your usual. It counts as happening again only when it goes the same way on at least ${c.persistenceMinDays} of the last ${c.evaluationDays} days. These rules are for this prototype. They are not medical limits.`}
        </Point>
        <Point title="Readings differ in quality">
          Accuracy differs between devices and between readings, and many consumer devices have little published
          testing. Each explanation lists the limits that apply.
        </Point>
        <Point title="Same days are not a cause">
          When several readings change on the same days, VITALIQ reports the timing only. It cannot tell that
          one change caused another.
        </Point>
      </View>
    </View>
  );
}

function CuratedReferenceCard({ reference: r }: { reference: EvidenceReference }) {
  const colors = useColors();
  const open = () => WebBrowser.openBrowserAsync(r.url).catch(() => {});
  return (
    <View style={{ borderRadius: radius.tile, borderWidth: 1, borderColor: colors.hairline, backgroundColor: colors.card, padding: space.xl, gap: space.sm }}>
      <AppText variant="label" caps color={colors.muted}>
        {r.id} · {citation(r.id)}
      </AppText>
      <AppText variant="heading" style={{ lineHeight: 24 }}>
        {r.title}
      </AppText>
      <AppText variant="caption" color={colors.muted}>
        {r.publisher}
      </AppText>
      <View style={{ marginVertical: space.sm }}>
        <Divider />
      </View>
      <AppText variant="body" color={colors.ink} style={{ lineHeight: 23 }}>
        {r.summary}
      </AppText>
      <AppText variant="captionStrong" style={{ marginTop: space.xs }}>
        Supports
      </AppText>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {r.supports.join(' ')}
      </AppText>
      <AppText variant="captionStrong" style={{ marginTop: space.xs }}>
        Does not establish
      </AppText>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {r.doesNotEstablish.join(' ')}
      </AppText>
      <Pressable
        role="link"
        aria-label={`Open ${citation(r.id)}`}
        onPress={open}
        style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
        <AppText variant="captionStrong" color={colors.accentText}>
          Read the source
        </AppText>
      </Pressable>
      {r.doi ? (
        <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
          doi {r.doi}
        </AppText>
      ) : null}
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
      <AppText variant="body" color={colors.muted} style={{ lineHeight: 22 }}>
        {children}
      </AppText>
    </View>
  );
}
