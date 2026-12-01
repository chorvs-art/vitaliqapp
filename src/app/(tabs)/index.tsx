import { Redirect, router } from 'expo-router';
import { Bell, ChevronRight, Users } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { DemoSheet } from '@/components/demo-sheet';
import { HealthMetricList, InterpretationList, LiveStatusCard, SourceBanner } from '@/components/health-ui';
import { PatternCard } from '@/components/pattern-card';
import { SafetyNote } from '@/components/safety-note';
import { AppText } from '@/components/ui/app-text';
import { Avatar } from '@/components/ui/avatar';
import { PixelStudent } from '@/components/ui/pixel-student';
import { Reveal } from '@/components/ui/motion';
import { Divider, Screen, ScreenHeader, SectionLabel } from '@/components/ui/screen';
import { Sparkline } from '@/components/ui/sparkline';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import {
  ALERTS,
  FAMILY,
  METRICS_BY_GROUP,
  metricsFor,
  READINESS,
  TODAY_METRICS,
  WEEK_LABELS,
  type Scenario,
} from '@/data/sample';
import { activeAnalysis, activeInterpretation, type ActiveHealth } from '@/health/pipeline';
import { useAppState } from '@/state/app-state';
import { useAuth } from '@/state/auth';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';
import { listShares } from '@/sync/sharing';

export default function TodayScreen() {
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

  return (
    <>
      <Screen header={<ScreenHeader action={<AlertsButton sample={mode === 'sample-preview'} />} />}>
        <SourceBanner
          mode={mode}
          note={
            mode === 'sample-preview'
              ? `Showing the "${scenario.label}" sample. These readings are made up for showing the design.`
              : mode === 'engine-demo'
                ? 'Synthetic fixtures run through the real analysis. Fixture date: historical demonstration date, not today.'
                : null
          }
          onChange={() => setDemo(true)}
        />
        {mode === 'sample-preview' ? (
          <>
            {/* Existing sample design, unchanged and labelled above. The blocks arrive in
                reading order so the eye is led down the screen once, on first paint. */}
            <Reveal index={0}>
              <ReadinessBlock scenario={scenario} onOpenDemo={() => setDemo(true)} />
            </Reveal>
            <Reveal index={1}>
              <WeekBars week={scenario.week} />
            </Reveal>
            <Reveal index={2}>
              <PatternCard pattern={scenario.pattern} />
            </Reveal>
            <Reveal index={3}>
              <MetricList scenario={scenario} />
            </Reveal>
            <Reveal index={4}>
              <InsightCard />
            </Reveal>
          </>
        ) : (
          <HealthToday active={active} />
        )}
        <Reveal index={5}>
          <FamilyRow sample={mode === 'sample-preview'} />
        </Reveal>
        <Reveal index={6}>
          <SafetyNote />
        </Reveal>
      </Screen>
      <DemoSheet visible={demo} onClose={() => setDemo(false)} />
    </>
  );
}

/**
 * Live and engine-demo modes: real Task 03 / Task 04 results only. No readiness score (the engine
 * does not compute one), no week bars, no sample interpretations.
 */
function HealthToday({ active }: { active: ActiveHealth }) {
  const colors = useColors();
  const analysis = activeAnalysis(active);
  const interpretation = activeInterpretation(active);
  const headline = interpretation
    ? interpretation.items.filter((i) => i.kind === 'co_occurrence' || i.kind === 'deviation' || i.kind === 'no_findings')
    : [];
  return (
    <>
      {active.mode === 'live' ? (
        <Reveal index={0}>
          <LiveStatusCard live={active.live} />
        </Reveal>
      ) : null}
      {active.mode === 'engine-demo' && active.demo ? (
        <AppText variant="caption" color={colors.muted} style={{ marginHorizontal: PAGE_X, marginTop: space.md, lineHeight: 19 }}>
          Historical demonstration fixture date: {active.demo.fixtureDate}. Evaluated days:{' '}
          {active.demo.analysis.evaluationDates.join(', ')}.
        </AppText>
      ) : null}
      {headline.length ? (
        <Reveal index={1}>
          <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
            <SectionLabel>Findings</SectionLabel>
          </View>
          <InterpretationList items={headline} limit={4} />
        </Reveal>
      ) : null}
      {analysis ? (
        <Reveal index={2}>
          <HealthMetricList analysis={analysis} title="Your measurements" />
        </Reveal>
      ) : null}
      {interpretation ? (
        <Pressable
          role="link"
          aria-label="Open coach to ask about these results"
          onPress={() => router.navigate('/insights')}
          style={({ pressed }) => ({ marginHorizontal: PAGE_X, marginTop: space.xl, minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
          <AppText variant="captionStrong" color={colors.link}>
            Ask the coach about these results →
          </AppText>
        </Pressable>
      ) : null}
    </>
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
      <Bell size={21} color={colors.ink} strokeWidth={1.9} />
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

function ReadinessBlock({ scenario, onOpenDemo }: { scenario: Scenario; onOpenDemo: () => void }) {
  const colors = useColors();
  return (
    <View style={{ paddingHorizontal: PAGE_X, paddingTop: space.xl }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}>
        <AppText variant="label" caps color={colors.muted}>
          {READINESS.date}
        </AppText>
        {/* Stands in for the sync that will pull real readings in. */}
        <Pressable
          role="button"
          aria-label={`${READINESS.synced}. Showing the ${scenario.label} sample. Change it`}
          onPress={onOpenDemo}
          hitSlop={10}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            minHeight: 32,
            opacity: pressed ? 0.6 : 1,
          })}>
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: colors.good,
            }}
          />
          <AppText variant="caption" color={colors.muted}>
            {READINESS.synced}
          </AppText>
        </Pressable>
      </View>

      <AppText variant="body" color={colors.muted} style={{ marginTop: space.lg }}>
        Readiness
      </AppText>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
        }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'baseline',
            paddingTop: space.sm,
          }}
          accessible
          accessibilityLabel={`Readiness ${scenario.readiness.score} out of 100`}>
          <AppText variant="display" color={colors.score} style={{ fontSize: 96, lineHeight: 100 }}>
            {scenario.readiness.score}
          </AppText>
          <AppText variant="body" color={colors.muted} style={{ marginLeft: 4 }}>
            /100
          </AppText>
        </View>
        <View style={{ alignItems: 'center', marginBottom: 2 }}>
          <PixelStudent pixel={5} />
        </View>
      </View>
      <View
        style={{
          height: 1,
          backgroundColor: colors.hairline,
          marginLeft: '55%',
        }}
      />

      <AppText variant="body" style={{ marginTop: space.lg, lineHeight: 24 }}>
        {scenario.readiness.summary}
      </AppText>
    </View>
  );
}

function WeekBars({ week }: { week: readonly number[] }) {
  const colors = useColors();
  const max = Math.max(...week);
  const min = 40; // bars start at 40 so a 10-point swing is visible; the number above is the truth
  return (
    <View
      accessible
      accessibilityLabel={`Readiness this week: ${week.join(', ')}. Today is ${week[6]}.`}
      style={{
        paddingHorizontal: PAGE_X,
        marginTop: space.section,
        flexDirection: 'row',
        gap: 10,
      }}>
      {week.map((v, i) => {
        const isToday = i === week.length - 1;
        const h = 22 + ((v - min) / (max - min)) * 32;
        return (
          <View key={i} style={{ flex: 1, alignItems: 'center', gap: 8 }}>
            <View
              style={{
                height: 56,
                justifyContent: 'flex-end',
                alignSelf: 'stretch',
              }}>
              <View
                style={{
                  height: h,
                  borderRadius: radius.bar + 1,
                  backgroundColor: isToday ? colors.accent : colors.bar,
                }}
              />
            </View>
            <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
              {WEEK_LABELS[i]}
            </AppText>
          </View>
        );
      })}
    </View>
  );
}

/**
 * All eight readings, in the three groups they are interpreted in. Grouped rather than
 * flat: a change in resting heart rate means something different next to HRV than it does
 * next to step count.
 */
function MetricList({ scenario }: { scenario: Scenario }) {
  const rows = metricsFor(scenario);
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
      {METRICS_BY_GROUP.map((group, gi) => (
        <View key={group.group} style={{ marginTop: gi === 0 ? 0 : space.xl }}>
          <SectionLabel>{group.label}</SectionLabel>
          <View style={{ marginTop: space.xs }}>
            {group.keys.map((key, i) => {
              const m = rows.find((x) => x.key === key);
              if (!m) return null;
              return (
                <View key={key}>
                  {i > 0 && <Divider />}
                  <MetricRow metric={m} />
                </View>
              );
            })}
            <Divider />
          </View>
        </View>
      ))}
    </View>
  );
}

function MetricRow({ metric }: { metric: (typeof TODAY_METRICS)[number] }) {
  const colors = useColors();
  return (
    <Pressable
      role="link"
      aria-label={`${metric.label} ${metric.value}, ${metric.note}. Open details`}
      onPress={() =>
        router.navigate({
          pathname: '/metrics',
          params: { metric: metric.key },
        })
      }
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 80,
        paddingVertical: space.lg,
        opacity: pressed ? 0.6 : 1,
      })}>
      <View style={{ flex: 1, gap: 4 }}>
        <AppText variant="caption" color={colors.muted}>
          {metric.label}
        </AppText>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'baseline',
            gap: 6,
            flexWrap: 'wrap',
          }}>
          <AppText variant="value">{metric.value}</AppText>
          <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
            {metric.note}
          </AppText>
        </View>
      </View>
      <Sparkline values={metric.trend} />
      <ChevronRight size={18} color={colors.muted} style={{ marginLeft: space.sm }} />
    </Pressable>
  );
}

function InsightCard() {
  const colors = useColors();
  return (
    <View
      style={{
        marginHorizontal: PAGE_X,
        marginTop: space.section,
        paddingHorizontal: space.xl,
        paddingVertical: space.xxl - 4,
        borderRadius: radius.card,
        backgroundColor: colors.indigo,
        gap: space.md,
      }}>
      <AppText variant="label" caps color={colors.accentOnIndigo} style={{ fontFamily: fonts.semibold }}>
        Insight · Sleep
      </AppText>
      <AppText
        variant="heading"
        color={colors.onIndigo}
        style={{ fontFamily: fonts.medium, fontSize: 19, lineHeight: 28 }}>
        Nights after 1am had 31% less deep sleep this fortnight. Timing, not a cause.
      </AppText>
      <Pressable
        role="link"
        aria-label="Open coach"
        onPress={() => router.navigate('/insights')}
        hitSlop={12}
        style={({ pressed }) => ({
          alignSelf: 'flex-start',
          minHeight: 32,
          marginTop: space.xs,
          justifyContent: 'center',
          opacity: pressed ? 0.6 : 1,
        })}>
        <AppText variant="captionStrong" color={colors.onIndigo}>
          Open coach
        </AppText>
      </Pressable>
    </View>
  );
}

/**
 * Family Circle entry on Today. Sample preview shows the labelled sample circle. Every other mode
 * shows only what the account server confirms: live shares in either direction, never invented
 * people, and never "monitoring is on" from a local switch alone.
 */
function FamilyRow({ sample }: { sample: boolean }) {
  const colors = useColors();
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
        minHeight: 56,
        opacity: pressed ? 0.6 : 1,
      })}>
      {sample ? (
        <View style={{ flexDirection: 'row', paddingLeft: 2 }}>
          {FAMILY.map((m, i) => (
            <Avatar
              key={m.initials}
              initials={m.initials}
              size={40}
              background={[colors.lilac, colors.indigoSoft, colors.indigo][i % 3]}
              color={i === 0 ? colors.buttonOnIndigoText : colors.onIndigo}
              style={{ marginLeft: i === 0 ? 0 : -12, borderWidth: 2, borderColor: colors.paper }}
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
        <AppText variant="heading" style={{ fontSize: 16, lineHeight: 20 }}>
          Family Circle
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
          {subtitle}
        </AppText>
      </View>
      <ChevronRight size={20} color={colors.ink} />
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
