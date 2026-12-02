import { router } from 'expo-router';
import { ChevronDown, Info, RotateCw } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { FindingDetailsSheet } from '@/components/finding-details-sheet';
import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { Card, Divider, SectionLabel } from '@/components/ui/screen';
import { Sparkline } from '@/components/ui/sparkline';
import { fonts, HAIRLINE, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { experienceLabel, livePhaseMessage, metricRows, type MetricRowModel } from '@/health/dashboard';
import { evidenceHref } from '@/health/evidence';
import { readingFreshness } from '@/health/freshness';
import type { HealthReadReport } from '@/health/health-data.types';
import type { IntelligenceReport } from '@/health/intelligence/types';
import { citation } from '@/health/interpretation/references';
import type { Interpretation } from '@/health/interpretation/types';
import type { ExperienceMode, LiveResult } from '@/health/pipeline';
import { useHealthData } from '@/state/health-data';
import { useColors, useTheme } from '@/state/theme';

/**
 * Shared pieces for screens that show health results. Everything here renders fields of the
 * Task 03 / Task 04 reports produced from the chosen source.
 */

/**
 * Which source the readings on this screen came from, as one quiet line.
 *
 * It is not a warning and is not styled as one: both sources are real, and the person
 * switching between them needs to know which they are looking at for the same reason a
 * camera shows which lens is active. The line and the Change button are separate accessible
 * elements, so the button stays reachable.
 */
export function SourceBanner({ mode, note, onChange }: { mode: ExperienceMode; note?: string | null; onChange?: () => void }) {
  const { colors, scheme } = useTheme();
  return (
    <View style={{ marginHorizontal: PAGE_X, marginTop: space.lg, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <View accessible accessibilityLabel={`Source: ${experienceLabel(mode)}${note ? `. ${note}` : ''}`} style={{ flex: 1, gap: space.xs }}>
        <View
          style={{
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            minHeight: 28,
            paddingHorizontal: space.md,
            paddingVertical: 4,
            borderRadius: radius.pill,
            borderWidth: HAIRLINE,
            borderColor: scheme === 'light' ? colors.hairline : 'transparent',
            backgroundColor: colors.card,
          }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.good }} />
          <AppText variant="caption" color={colors.muted} style={{ fontFamily: fonts.medium, flexShrink: 1 }}>
            {experienceLabel(mode)}
          </AppText>
        </View>
        {note ? (
          <AppText variant="stamp" color={colors.muted} style={{ paddingHorizontal: space.xs }}>
            {note}
          </AppText>
        ) : null}
      </View>
      {onChange ? (
        <Pressable
          role="button"
          aria-label="Change reading source"
          onPress={onChange}
          hitSlop={6}
          style={({ pressed }) => ({
            minHeight: 32,
            paddingHorizontal: space.md,
            borderRadius: radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}>
          <AppText variant="captionStrong" color={colors.link}>
            Change
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** FR-23 / NFR-4 / NFR-25: how current the readings are, and which source went quiet. */
function FreshnessLine({ read }: { read: HealthReadReport }) {
  const colors = useColors();
  const f = readingFreshness(read, new Date());
  return (
    <AppText
      variant="stamp"
      color={f.stale ? colors.warn : colors.muted}
      style={{ lineHeight: 19 }}
      accessibilityRole={f.stale ? 'alert' : undefined}>
      {f.text}
    </AppText>
  );
}

/**
 * Live status with the only action that may request permissions: a button press.
 *
 * `compactWhenReady` folds the card into one line ("Read … · Read again") once the phase is
 * `ready`, for Health where the readings themselves are on screen. Every other phase keeps the
 * full card, and the freshness line (with its stale alert) always shows.
 */
export function LiveStatusCard({ live, compactWhenReady = false }: { live: LiveResult | null; compactWhenReady?: boolean }) {
  const colors = useColors();
  const { requestAccess, refresh, busy } = useHealthData();
  const msg = livePhaseMessage(live);
  const phase = live?.phase ?? 'loading';
  if (compactWhenReady && phase === 'ready' && live?.read) {
    return (
      <View style={{ marginHorizontal: PAGE_X, marginTop: space.lg, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <AppText variant="stamp" color={colors.muted} style={{ flex: 1 }}>
            Read {new Date(live.read.readAt).toLocaleString()} · last 30 days
          </AppText>
          <Pressable
            role="button"
            aria-label="Read again"
            aria-disabled={busy}
            disabled={busy}
            onPress={refresh}
            style={({ pressed }) => ({
              width: TOUCH,
              height: TOUCH,
              marginRight: -10,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: busy ? 0.45 : pressed ? 0.6 : 1,
            })}>
            {busy ? <ActivityIndicator size="small" color={colors.muted} /> : <RotateCw size={18} color={colors.link} strokeWidth={2} />}
          </Pressable>
        </View>
        <FreshnessLine read={live.read} />
      </View>
    );
  }
  const action =
    phase === 'permission-required'
      ? { label: 'Grant read access', run: requestAccess }
      : phase === 'error' || phase === 'unavailable' || phase === 'no-data' || phase === 'insufficient-history' || phase === 'ready'
        ? { label: 'Read again', run: refresh }
        : null;
  return (
    <Card
      accessible={!action}
      accessibilityLiveRegion="polite"
      style={{ marginHorizontal: PAGE_X, marginTop: space.lg, padding: space.xl, gap: space.sm }}>
      <AppText variant="heading">{msg.title}</AppText>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {msg.body}
      </AppText>
      {live?.read ? (
        <AppText variant="stamp" color={colors.muted}>
          Read {new Date(live.read.readAt).toLocaleString()} · last 30 days
        </AppText>
      ) : null}
      {live?.read ? <FreshnessLine read={live.read} /> : null}
      {action ? (
        <Button
          label={busy ? 'Working…' : action.label}
          accessibilityLabel={action.label}
          busy={busy}
          onPress={action.run}
          style={{ marginTop: space.sm }}
        />
      ) : null}
    </Card>
  );
}

const KIND: Record<Interpretation['kind'], string> = {
  co_occurrence: 'Changed together',
  deviation: 'Different from usual',
  baseline_status: 'Your usual range',
  descriptive: 'For information',
  no_findings: 'No changes found',
};

/**
 * One Task 04 interpretation. Withheld items show only that they are unavailable.
 *
 * `compact` shows just the kind and title, and the rest opens from that header: the Health screen
 * lists findings at a glance and the reader opens the one they care about. Every field is still
 * there one tap down, and the explanation and limitations one tap further.
 */
export function InterpretationCard({ item: i, compact = false }: { item: Interpretation; compact?: boolean }) {
  const colors = useColors();
  const [expanded, setExpanded] = useState(!compact);
  const [detailsOpen, setDetailsOpen] = useState(false);
  if (i.status === 'withheld') {
    return (
      <Card style={{ gap: 2 }}>
        <AppText variant="label" caps color={colors.accentText}>
          Explanation unavailable
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {i.summary}
        </AppText>
      </Card>
    );
  }
  const finding = i.kind === 'deviation' || i.kind === 'co_occurrence';
  const heading = (
    <>
      <AppText variant="label" caps color={finding ? colors.accentText : colors.muted} style={{ fontFamily: fonts.semibold }}>
        {KIND[i.kind]}
      </AppText>
      <AppText variant="bodyStrong" style={{ marginTop: 2 }}>
        {i.title}
      </AppText>
    </>
  );
  // The baseline comparison and the persistence result are numbers-heavy. They live behind an
  // info button that opens a sheet, so the card stays a few short lines.
  const hasDetails = Boolean(i.comparison || i.persistenceText);
  const infoButton = hasDetails ? (
    <Pressable
      role="button"
      aria-label={`Numbers behind: ${i.title}`}
      aria-haspopup="dialog"
      onPress={() => setDetailsOpen(true)}
      style={({ pressed }) => ({
        width: TOUCH,
        height: TOUCH,
        marginRight: -10,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}>
      <Info size={18} color={colors.link} strokeWidth={2} />
    </Pressable>
  ) : null;
  return (
    <Card style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {compact ? (
          <Pressable
            role="button"
            aria-expanded={expanded}
            aria-label={`${KIND[i.kind]}. ${i.title}. ${expanded ? 'Hide summary' : 'Show summary'}`}
            onPress={() => setExpanded((v) => !v)}
            style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44, opacity: pressed ? 0.6 : 1 })}>
            <View style={{ flex: 1, gap: 2 }}>{heading}</View>
            <ChevronDown size={18} color={colors.muted} style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }} />
          </Pressable>
        ) : (
          <View style={{ flex: 1 }}>{heading}</View>
        )}
        {infoButton}
      </View>
      <FindingDetailsSheet
        visible={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        title={i.title}
        comparison={i.comparison}
        persistence={i.persistenceText}
      />
      {expanded ? (
        <>
          <AppText variant="caption" style={{ lineHeight: 19, marginTop: compact ? space.xs : 0 }}>
            {i.summary}
          </AppText>
          <Disclosure
            label="What this means"
            accessibilityLabel={{ closed: 'Show what this means', open: 'Hide what this means' }}>
            {i.whatChanged && i.whatChanged !== i.summary ? <Field label="What changed" text={i.whatChanged} /> : null}
            <Field label="In short" text={i.understand} />
            {i.limitations.length ? <Field label="What we cannot tell" text={i.limitations.join(' ')} /> : null}
            {i.dataQuality.length ? <Field label="About the data" text={i.dataQuality.map((w) => w.message).join(' ')} /> : null}
            {i.sources.length ? (
              <Field label="Where it came from" text={[...new Set(i.sources.map((s) => `${s.provenanceLabel}${s.origins.length ? ` (${s.origins.join(', ')})` : ''}`))].join('; ')} />
            ) : null}
          </Disclosure>
          {i.referenceIds.length ? (
            <Pressable
              role="link"
              aria-label={`Open the research behind this: ${i.referenceIds.map(citation).join(', ')}`}
              onPress={() => router.navigate(evidenceHref(i.referenceIds))}
              style={{ minHeight: 44, justifyContent: 'center' }}>
              <AppText variant="captionStrong" color={colors.link}>
                Read the research: {i.referenceIds.map(citation).join(', ')}
              </AppText>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function Field({ label, text }: { label: string; text: string }) {
  const colors = useColors();
  return (
    <View style={{ marginTop: space.xs, gap: 2 }}>
      <AppText variant="captionStrong">{label}</AppText>
      <AppText variant="caption" color={colors.muted} selectable style={{ lineHeight: 19 }}>
        {text}
      </AppText>
    </View>
  );
}

/** Interpretations in Task 04 order: co-occurrences, deviations, no findings, baseline states. */
export function InterpretationList({ items, limit, compact }: { items: Interpretation[]; limit?: number; compact?: boolean }) {
  const shown = typeof limit === 'number' ? items.slice(0, limit) : items;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.lg, gap: space.md }}>
      {shown.map((i) => (
        <InterpretationCard key={i.id} item={i} compact={compact} />
      ))}
    </View>
  );
}

/** One row per Task 03 stream, with its own unit and baseline state. Measures are never merged. */
export function HealthMetricList({ analysis, title }: { analysis: IntelligenceReport; title: string }) {
  const rows = metricRows(analysis);
  const colors = useColors();
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
      <SectionLabel>{title}</SectionLabel>
      {rows.length === 0 ? (
        <AppText variant="caption" color={colors.muted} style={{ marginTop: space.sm, lineHeight: 19 }}>
          No eligible measurements. Nothing is shown in their place.
        </AppText>
      ) : (
        <View style={{ marginTop: space.xs }}>
          {rows.map((r, k) => (
            <View key={r.streamId}>
              {k > 0 ? <Divider /> : null}
              <MetricRowView row={r} />
            </View>
          ))}
          <Divider />
        </View>
      )}
    </View>
  );
}

function MetricRowView({ row }: { row: MetricRowModel }) {
  const colors = useColors();
  return (
    <View
      accessible
      accessibilityLabel={`${row.label}: ${row.latest ? `${row.latest.text} on ${row.latest.date}` : 'no value'}. ${row.baselineText}. ${row.sourceText}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md }}>
      <View style={{ flex: 1, gap: 3 }}>
        <AppText variant="label" caps color={colors.muted}>
          {row.label}
        </AppText>
        <AppText variant="value">{row.latest ? row.latest.text : 'No value'}</AppText>
        <AppText variant="stamp" color={colors.muted}>
          {row.latest ? `${row.latest.date} · ` : ''}
          {row.baselineText}
        </AppText>
        <AppText variant="stamp" color={colors.muted}>
          {row.sourceText}
        </AppText>
      </View>
      {row.trend.length >= 2 ? <Sparkline values={row.trend} /> : null}
    </View>
  );
}
