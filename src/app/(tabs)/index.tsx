import { Redirect, router } from 'expo-router';
import { Bell, ChevronRight, MessageCircle, Users } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';

import { DemoSheet } from '@/components/demo-sheet';
import { InterpretationList, LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { mascotPose, orbitFromAnalysis, sampleStatus, statusCounts, summaryPicks, type OrbitItem } from '@/components/overview-model';
import { PatternCard } from '@/components/pattern-card';
import { SafetyNote } from '@/components/safety-note';
import { StatusOrbit } from '@/components/status-orbit';
import { AppText } from '@/components/ui/app-text';
import { Avatar } from '@/components/ui/avatar';
import { IconBadge, METRIC_VISUAL } from '@/components/ui/icon-badge';
import { Mascot, type MascotPose } from '@/components/ui/mascot';
import { PressScale, Reveal } from '@/components/ui/motion';
import { Card, Divider, Screen, ScreenHeader, SectionTitle } from '@/components/ui/screen';
import { STATUS_WORD, StatusPill } from '@/components/ui/status-mark';
import { fonts, HAIRLINE, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { ALERTS, FAMILY, READINESS, WEEK_LABELS, metricsFor, type MetricKey, type Scenario } from '@/data/sample';
import { metricRows } from '@/health/dashboard';
import type { HealthMetricKey } from '@/health/health-data.types';
import { activeAnalysis, activeInterpretation, type ActiveHealth } from '@/health/pipeline';
import { useAppState } from '@/state/app-state';
import { useAuth } from '@/state/auth';
import { useHealthData } from '@/state/health-data';
import { useColors, useTheme } from '@/state/theme';
import { listShares } from '@/sync/sharing';

/** Health: the landing tab. The mascot and status orbit, a three-value summary, then findings. */
export default function HealthScreen() {
  const { onboarded, loading, scenario } = useAppState();
  const { mode, active } = useHealthData();
  const [demo, setDemo] = useState(false);

  // Preferences are read from the keystore on launch, and `onboarded` is false
  // until that read lands. Redirecting during it would send a returning student
  // back through the welcome flow on every cold start, so wait for the read.
  // The splash overlay is still up at this point, so this renders nothing.
  if (loading) return null;

  // First run opens the welcome flow instead of a screen full of numbers with no context.
  if (!onboarded) return <Redirect href="/welcome" />;

  const sample = mode === 'sample-preview';

  return (
    <View style={{ flex: 1 }}>
      <Screen
        header={<ScreenHeader title="Health" action={<AlertsButton sample={sample} />} />}
        // Room under the last block so the floating button never covers the safety note.
        contentContainerStyle={{ paddingBottom: FAB_H + space.lg * 2 + space.xl }}>
        <SourceBanner
          mode={mode}
          note={
            sample
              ? `Showing the "${scenario.label}" sample. These readings are made up for showing the design.`
              : mode === 'engine-demo'
                ? 'Synthetic fixtures run through the real analysis. Fixture date: historical demonstration date, not today.'
                : null
          }
          onChange={() => setDemo(true)}
        />
        {sample ? <SampleOverview scenario={scenario} /> : <LiveOverview active={active} />}
        <Reveal index={5}>
          <FamilyRow sample={sample} />
        </Reveal>
        <SafetyNote />
      </Screen>
      <AskButton />
      <DemoSheet visible={demo} onClose={() => setDemo(false)} />
    </View>
  );
}

const FAB_H = 56;

/**
 * Floating entry to Insights: every finding plus the Ask VitaliQ questions. Icon only, so the
 * accessible name carries the words. Rendered after the scroll view, so a screen reader reaches it
 * once the page has been read. Flat accent fill with a page-coloured ring to lift it off whatever
 * scrolls beneath, since the system has no shadows. Not labelled "AI": the answers are
 * deterministic and worked out on this phone.
 */
function AskButton() {
  const colors = useColors();
  return (
    <Reveal index={6} style={{ position: 'absolute', right: PAGE_X, bottom: space.lg }}>
      <PressScale
        role="link"
        aria-label="Ask VitaliQ. Open insights and questions about your results"
        onPress={() => router.navigate('/insights')}>
        <View
          style={{
            width: FAB_H,
            height: FAB_H,
            borderRadius: FAB_H / 2,
            backgroundColor: colors.accent,
            borderWidth: 2,
            borderColor: colors.paper,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <MessageCircle size={24} color={colors.onIndigo} strokeWidth={2.2} />
        </View>
      </PressScale>
    </Reveal>
  );
}

/**
 * Live and engine-demo: real Task 03 / Task 04 results only. No readiness score (the engine does
 * not compute one), no week bars, no sample interpretations.
 */
function LiveOverview({ active }: { active: ActiveHealth }) {
  const colors = useColors();
  const analysis = activeAnalysis(active);
  const interpretation = activeInterpretation(active);
  const headline = interpretation
    ? interpretation.items.filter((i) => i.kind === 'co_occurrence' || i.kind === 'deviation' || i.kind === 'no_findings')
    : [];
  const picks = analysis ? summaryPicks(metricRows(analysis)) : [];
  return (
    <>
      {active.mode === 'engine-demo' && active.demo ? (
        <AppText variant="stamp" color={colors.muted} style={{ marginHorizontal: PAGE_X, marginTop: space.sm }}>
          Historical demonstration fixture date: {active.demo.fixtureDate}. Evaluated days:{' '}
          {active.demo.analysis.evaluationDates.join(', ')}.
        </AppText>
      ) : null}
      <Reveal index={0}>
        <Hero
          items={analysis ? orbitFromAnalysis(analysis) : []}
          pose={mascotPose(active.mode === 'live' ? (active.live?.phase ?? 'loading') : null)}
        />
      </Reveal>
      {active.mode === 'live' ? (
        <Reveal index={1}>
          <LiveStatusCard live={active.live} compactWhenReady />
        </Reveal>
      ) : null}
      {picks.length ? (
        <Reveal index={2}>
          <SummaryStrip
            items={picks.map((r) => ({
              key: r.streamId,
              metric: r.metric,
              name: r.label,
              value: (r.latest as NonNullable<typeof r.latest>).text,
              stamp: (r.latest as NonNullable<typeof r.latest>).date,
              link: r.streamId,
            }))}
          />
        </Reveal>
      ) : null}
      {interpretation ? (
        <Reveal index={3}>
          <Findings>{headline.length ? <InterpretationList items={headline} limit={3} compact /> : null}</Findings>
        </Reveal>
      ) : null}
    </>
  );
}

/** Sample preview: the same layout, fed by the labelled sample scenario. */
function SampleOverview({ scenario }: { scenario: Scenario }) {
  const rows = metricsFor(scenario);
  const orbit: OrbitItem[] = rows.map((m) => ({ key: m.key, metric: m.key, label: m.label, status: sampleStatus(scenario, m.key) }));
  const strip = (['sleep', 'rhr', 'steps'] as const)
    .map((k) => rows.find((m) => m.key === k))
    .filter((m) => m !== undefined)
    .map((m) => ({ key: m.key, metric: m.key, name: m.label, value: m.value, stamp: READINESS.date, link: m.key }));
  return (
    <>
      <Reveal index={0}>
        <Hero items={orbit} pose="neutral" />
      </Reveal>
      <Reveal index={2}>
        <SummaryStrip items={strip} footer={<SampleReadiness scenario={scenario} />} />
      </Reveal>
      <Reveal index={3}>
        <Findings>
          <PatternCard pattern={scenario.pattern} />
          <SampleInsight />
        </Findings>
      </Reveal>
    </>
  );
}

/** The mascot inside the status orbit, and the counts that summarise it. */
function Hero({ items, pose }: { items: readonly OrbitItem[]; pose: MascotPose }) {
  const { width } = useWindowDimensions();
  const size = Math.min(width - PAGE_X * 2, 300);
  const counts = statusCounts(items);
  return (
    <View style={{ marginTop: space.xl, gap: space.lg }}>
      <StatusOrbit items={items} size={size} center={<Mascot size={size * 0.48} pose={pose} />} />
      {counts.length ? (
        <Pressable
          role="link"
          aria-label={`Open Metrics. ${counts.map((c) => `${c.count} ${STATUS_WORD[c.status].toLowerCase()}`).join(', ')}`}
          onPress={() => router.navigate('/metrics')}
          style={({ pressed }) => ({
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: space.sm,
            paddingHorizontal: PAGE_X,
            minHeight: TOUCH,
            alignItems: 'center',
            opacity: pressed ? 0.6 : 1,
          })}>
          {counts.map((c) => (
            <StatusPill key={c.status} status={c.status} label={`${c.count} ${STATUS_WORD[c.status].toLowerCase()}`} />
          ))}
        </Pressable>
      ) : null}
    </View>
  );
}

type StripItem = { key: string; metric: HealthMetricKey | MetricKey; name: string; value: string; stamp: string; link: string };

/**
 * Three readings side by side: badge, short name, value, date. Each opens that metric on the
 * Metrics tab. Stacks into rows when text is large, so a value never truncates.
 */
function SummaryStrip({ items, footer }: { items: readonly StripItem[]; footer?: ReactNode }) {
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.15 || width < 340;
  return (
    <Card style={{ marginHorizontal: PAGE_X, marginTop: space.xl, padding: space.sm, gap: 0 }}>
      <View style={{ flexDirection: stacked ? 'column' : 'row' }}>
        {items.map((item) => (
          <Pressable
            key={item.key}
            role="link"
            aria-label={`${item.name}: ${item.value}, ${item.stamp}. Open in Metrics`}
            onPress={() => router.navigate({ pathname: '/metrics', params: { metric: item.link } })}
            style={({ pressed }) => ({
              flex: stacked ? undefined : 1,
              minHeight: TOUCH,
              padding: space.sm,
              gap: 2,
              borderRadius: radius.card,
              opacity: pressed ? 0.6 : 1,
            })}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <IconBadge metric={item.metric} size={24} />
              <AppText variant="captionStrong" color={colors.muted} numberOfLines={1} style={{ flexShrink: 1 }}>
                {METRIC_VISUAL[item.metric].short}
              </AppText>
            </View>
            <AppText variant="heading" style={{ marginTop: space.xs, fontFamily: fonts.bold }}>
              {item.value}
            </AppText>
            <AppText variant="stamp" color={colors.muted}>
              {item.stamp}
            </AppText>
          </Pressable>
        ))}
      </View>
      {footer ? (
        <>
          <View style={{ paddingHorizontal: space.sm }}>
            <Divider />
          </View>
          {footer}
        </>
      ) : null}
    </Card>
  );
}

/** Findings preview with the way into the full Insights screen and the coach. */
function Findings({ children }: { children: ReactNode }) {
  return (
    <View style={{ marginTop: space.xxl }}>
      <SectionTitle
        title="Findings"
        link={{ label: 'All', accessibilityLabel: 'All findings and Ask VitaliQ', onPress: () => router.navigate('/insights') }}
      />
      {children}
    </View>
  );
}

/** Sample preview only: the scenario's readiness score and its week, as one compact row. */
function SampleReadiness({ scenario }: { scenario: Scenario }) {
  const colors = useColors();
  const week = scenario.week;
  const max = Math.max(...week);
  const min = 40; // bars start at 40 so a 10-point swing is visible; the number beside them is the truth
  return (
    <View
      accessible
      accessibilityLabel={`Sample readiness ${scenario.readiness.score} out of 100. This week: ${week.join(', ')}.`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg, padding: space.sm, paddingTop: space.md }}>
      <View style={{ gap: 2 }}>
        <AppText variant="captionStrong" color={colors.muted}>
          Readiness
        </AppText>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 2 }}>
          <AppText variant="value" color={colors.score}>
            {scenario.readiness.score}
          </AppText>
          <AppText variant="unit" color={colors.muted}>
            /100
          </AppText>
        </View>
      </View>
      <View style={{ flex: 1, flexDirection: 'row', gap: 6 }}>
        {week.map((v, i) => (
          <View key={i} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
            <View style={{ height: 32, justifyContent: 'flex-end', alignSelf: 'stretch' }}>
              <View
                style={{
                  height: 10 + ((v - min) / (max - min)) * 22,
                  borderRadius: radius.bar + 1,
                  backgroundColor: i === week.length - 1 ? colors.accent : colors.bar,
                }}
              />
            </View>
            <AppText variant="stamp" color={colors.muted}>
              {WEEK_LABELS[i]}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Sample preview only: the design's example insight. */
function SampleInsight() {
  const colors = useColors();
  return (
    <Card style={{ marginHorizontal: PAGE_X, marginTop: space.md, padding: space.xl, gap: space.sm }}>
      <AppText variant="label" caps color={colors.accentText} style={{ fontFamily: fonts.semibold }}>
        Insight · Sleep
      </AppText>
      <AppText variant="heading" style={{ fontFamily: fonts.medium }}>
        Nights after 1am had 31% less deep sleep this fortnight. Timing, not a cause.
      </AppText>
    </Card>
  );
}

function AlertsButton({ sample }: { sample: boolean }) {
  const colors = useColors();
  // Alerts are still sample content, so their unread badge only shows in sample preview.
  const unread = sample ? ALERTS.filter((a) => a.unread).length : 0;
  return (
    <Pressable
      role="link"
      aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
      onPress={() => router.navigate('/alerts')}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        marginRight: -10,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}>
      <Bell size={22} color={colors.ink} strokeWidth={1.9} />
      {unread > 0 ? (
        <View
          style={{
            position: 'absolute',
            top: 10,
            right: 10,
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: colors.accent,
            borderWidth: 1.5,
            borderColor: colors.paper,
          }}
        />
      ) : null}
    </Pressable>
  );
}

/**
 * Family Circle entry on Health. Sample preview shows the labelled sample circle. Every other mode
 * shows only what the account server confirms: live shares in either direction, never invented
 * people, and never "monitoring is on" from a local switch alone.
 */
function FamilyRow({ sample }: { sample: boolean }) {
  const { colors, scheme } = useTheme();
  const { familyMonitoring } = useAppState();
  const summary = useFamilySummary(!sample);

  const subtitle = sample
    ? `Sample circle, not real people · Monitoring is ${familyMonitoring ? 'On' : 'Off'}`
    : summary;

  return (
    <Pressable
      role="link"
      aria-label={`Family Circle. ${subtitle}`}
      onPress={() => router.navigate('/you/family')}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        marginHorizontal: PAGE_X,
        marginTop: space.xxl,
        minHeight: 72,
        padding: space.lg,
        borderRadius: radius.tile,
        backgroundColor: colors.card,
        borderWidth: HAIRLINE,
        borderColor: scheme === 'light' ? colors.hairline : 'transparent',
        opacity: pressed ? 0.7 : 1,
      })}>
      {sample ? (
        <View style={{ flexDirection: 'row', paddingLeft: 2 }}>
          {FAMILY.map((m, i) => (
            <Avatar
              key={m.initials}
              initials={m.initials}
              size={36}
              background={[colors.lilac, colors.indigoSoft, colors.indigo][i % 3]}
              color={i === 0 ? colors.buttonOnIndigoText : colors.onIndigo}
              style={{ marginLeft: i === 0 ? 0 : -10, borderWidth: 2, borderColor: colors.card }}
            />
          ))}
        </View>
      ) : (
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: colors.chipFill,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Users size={20} color={colors.muted} strokeWidth={1.9} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold }}>
          Family Circle
        </AppText>
        <AppText variant="stamp" color={colors.muted}>
          {subtitle}
        </AppText>
      </View>
      <ChevronRight size={20} color={colors.muted} />
    </Pressable>
  );
}

/** One line describing real sharing on the account, from the server's live `shares` rows. */
function useFamilySummary(enabled: boolean): string {
  const { status, userId } = useAuth();
  const [counts, setCounts] = useState<{ byMe: number; withMe: number } | 'error' | null>(null);

  useEffect(() => {
    if (!enabled || status !== 'signed-in' || !userId) return;
    let alive = true;
    listShares(userId).then((r) => {
      if (!alive) return;
      setCounts(r.ok ? { byMe: r.value.sharedByMe.length, withMe: r.value.sharedWithMe.length } : 'error');
    });
    return () => {
      alive = false;
    };
  }, [enabled, status, userId]);

  if (status === 'loading') return 'Checking your account…';
  if (status === 'unconfigured') return 'Needs an account. Nothing is shared from this build.';
  if (status === 'signed-out') return 'Sign in to share with family. Nothing is shared.';
  if (counts === null) return 'Checking sharing…';
  if (counts === 'error') return 'Sharing could not be checked. Open to try again.';
  if (counts.byMe === 0 && counts.withMe === 0) return 'No one yet. Invite someone with a code.';
  const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const parts = [
    counts.byMe ? `You share with ${people(counts.byMe)}` : null,
    counts.withMe ? `${people(counts.withMe)} share${counts.withMe === 1 ? 's' : ''} with you` : null,
  ].filter(Boolean);
  return parts.join(' · ');
}
