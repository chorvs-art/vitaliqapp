import * as WebBrowser from 'expo-web-browser';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { REFERENCES, SAFETY, type Reference } from '@/data/sample';
import { useColors } from '@/state/theme';

/**
 * What the interpretations rest on. Vitaliq reads several wearable readings together and
 * says what changed, so it owes the student the studies behind that and the limits on them.
 */
export default function EvidenceScreen() {
  const colors = useColors();
  return (
    <Screen
      header={
        <SubScreenHeader
          title="What this is based on"
          subtitle="Vitaliq reads your own history first. Where it leans on published research, here it is."
          fallback="/insights"
        />
      }>
      <View
        style={{
          marginHorizontal: PAGE_X,
          marginTop: space.xxl,
          padding: space.xl,
          borderRadius: radius.card,
          backgroundColor: colors.indigo,
          gap: space.md,
        }}>
        <AppText variant="label" caps color={colors.accentOnIndigo} style={{ fontFamily: fonts.semibold }}>
          The boundary
        </AppText>
        <AppText variant="body" color={colors.onIndigo} style={{ lineHeight: 24 }}>
          {SAFETY.long}
        </AppText>
        <AppText variant="bodyStrong" color={colors.accentOnIndigo} style={{ lineHeight: 22 }}>
          {SAFETY.urgent}
        </AppText>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Research</SectionLabel>
        <View style={{ marginTop: space.lg, gap: space.xl }}>
          {REFERENCES.map((r) => (
            <ReferenceCard key={r.id} reference={r} />
          ))}
        </View>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>How to read your numbers</SectionLabel>
        <View style={{ marginTop: space.md, gap: space.lg }}>
          <Point title="Your normal, not a chart's normal">
            Every reading is judged against the band Vitaliq learned from your own last six weeks.
            A healthy resting heart rate for you is not the same as for anyone else.
          </Point>
          <Point title="One reading proves nothing">
            Vitaliq only calls a pattern when several readings move together and hold for days.
            A single odd morning is almost always the sensor or the night, not you.
          </Point>
          <Point title="Some readings are rougher than others">
            Heart rate is measured well on a wrist. Sleep duration is overcounted. Activity
            intensity is the weakest of all. Each metric page says which it is.
          </Point>
          <Point title="Association is not cause">
            Research can show that short sleep and higher stress turn up together in students.
            It cannot show that one caused the other, and neither can Vitaliq.
          </Point>
        </View>
      </View>
    </Screen>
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
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colors.hairline,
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
