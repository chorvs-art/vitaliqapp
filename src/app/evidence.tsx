import { useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { SourceBanner } from '@/components/health-ui';
import { REFERENCES, SAFETY, type Reference } from '@/data/sample';
import { referencesFor, resolveReferenceIds } from '@/health/evidence';
import { INTELLIGENCE_CONFIG } from '@/health/intelligence/config';
import { citation, REFERENCE_IDS, type EvidenceReference } from '@/health/interpretation/references';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

/**
 * What the interpretations rest on. VitaliQ reads several wearable readings together and
 * says what changed, so it owes the student the studies behind that and the limits on them.
 */
export default function EvidenceScreen() {
  const colors = useColors();
  const { mode } = useHealthData();
  const params = useLocalSearchParams<{ ids?: string }>();
  // IDs from an interpretation card. Unknown IDs are dropped; none means the whole library.
  const requested = resolveReferenceIds(params.ids);
  const curated = referencesFor(requested.length ? requested : REFERENCE_IDS);
  const sample = mode === 'sample-preview' && !requested.length;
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

      {sample ? <SourceBanner mode={mode} note="These are the sample screens' reading list, not the curated library behind the analysis." /> : null}

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>{sample ? 'Research' : requested.length ? 'Research behind this explanation' : 'Curated research library'}</SectionLabel>
        {!sample ? (
          <AppText variant="caption" color={colors.muted} style={{ marginTop: space.sm, lineHeight: 19 }}>
            Published research about how these measurements behave in general. It does not explain why one
            person&apos;s readings changed, and it is separate from VITALIQ&apos;s own statistical rules.
          </AppText>
        ) : null}
        <View style={{ marginTop: space.lg, gap: space.xl }}>
          {sample
            ? REFERENCES.map((r) => <ReferenceCard key={r.id} reference={r} />)
            : curated.map((r) => <CuratedReferenceCard key={r.id} reference={r} />)}
        </View>
      </View>

      {sample ? <SampleReadingNotes /> : <ReadingNotes />}
    </Screen>
  );
}

/** How the analysis reads numbers, stated from the actual Task 03 configuration. */
function ReadingNotes() {
  const c = INTELLIGENCE_CONFIG;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
      <SectionLabel>How VITALIQ reads your numbers</SectionLabel>
      <View style={{ marginTop: space.md, gap: space.lg }}>
        <Point title="Your own history, not a population range">
          {`Each measurement is compared with a median and spread learned from the ${c.baselineDays} completed days before the last ${c.evaluationDays} days, and only once at least ${c.minBaselineDays} of them have valid observations. No population normal range is used.`}
        </Point>
        <Point title="One day is not a repeated change">
          {`A day is flagged when its modified Z-score reaches ${c.modifiedZThreshold} or more. It is called repeated only when that happens in the same direction on at least ${c.persistenceMinDays} of the last ${c.evaluationDays} completed days. These are prototype statistics, not medical thresholds.`}
        </Point>
        <Point title="Measurements differ in quality">
          Accuracy differs between devices and between measurements, and many consumer devices have little published
          validation. Each explanation lists the limits that apply.
        </Point>
        <Point title="Same dates are not a cause">
          When several measurements change on the same dates, VITALIQ reports the timing only. It cannot establish that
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

/** The original sample notes, shown only in sample preview. */
function SampleReadingNotes() {
  return (
      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>How to read your numbers</SectionLabel>
        <View style={{ marginTop: space.md, gap: space.lg }}>
          <Point title="Your normal, not a chart's normal">
            Every reading is judged against the band VitaliQ learned from your own last six weeks.
            A healthy resting heart rate for you is not the same as for anyone else.
          </Point>
          <Point title="One reading proves nothing">
            VitaliQ only calls a pattern when several readings move together and hold for days.
            A single odd morning is almost always the sensor or the night, not you.
          </Point>
          <Point title="Some readings are rougher than others">
            Heart rate is measured well on a wrist. Sleep duration is overcounted. Activity
            intensity is the weakest of all. Each metric page says which it is.
          </Point>
          <Point title="Association is not cause">
            Research can show that short sleep and higher stress turn up together in students.
            It cannot show that one caused the other, and neither can VitaliQ.
          </Point>
        </View>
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

function ReferenceCard({ reference }: { reference: Reference }) {
  const colors = useColors();
  const open = () => WebBrowser.openBrowserAsync(reference.url).catch(() => {});

  return (
    <View
      style={{
        borderRadius: radius.tile,
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: colors.card,
        padding: space.xl,
        gap: space.sm,
      }}>
      <AppText variant="label" caps color={colors.muted}>
        {reference.authors} {reference.year}
      </AppText>
      <AppText variant="heading" style={{ lineHeight: 24 }}>
        {reference.title}
      </AppText>
      <AppText variant="caption" color={colors.muted}>
        {reference.journal}
      </AppText>
      <View style={{ marginVertical: space.sm }}>
        <Divider />
      </View>
      <AppText variant="body" color={colors.ink} style={{ lineHeight: 23 }}>
        {reference.supports}
      </AppText>
      <Pressable
        role="link"
        aria-label={`Open the ${reference.authors} ${reference.year} study`}
        onPress={open}
        style={({ pressed }) => ({
          minHeight: 44,
          justifyContent: 'center',
          opacity: pressed ? 0.6 : 1,
        })}>
        <AppText variant="captionStrong" color={colors.accentText}>
          Read the study
        </AppText>
      </Pressable>
      <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
        doi {reference.doi}
      </AppText>
    </View>
  );
}
