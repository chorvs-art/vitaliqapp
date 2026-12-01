import { router } from 'expo-router';
import { ChevronDown } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider, SectionLabel } from '@/components/ui/screen';
import { Sparkline } from '@/components/ui/sparkline';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { experienceLabel, livePhaseMessage, metricRows, type MetricRowModel } from '@/health/dashboard';
import { evidenceHref } from '@/health/evidence';
import { readingFreshness } from '@/health/freshness';
import type { HealthReadReport } from '@/health/health-data.types';
import type { IntelligenceReport } from '@/health/intelligence/types';
import { citation } from '@/health/interpretation/references';
import type { Interpretation } from '@/health/interpretation/types';
import type { ExperienceMode, LiveResult } from '@/health/pipeline';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

/**
 * Shared pieces for screens that show health results. Everything here renders fields of the
 * real Task 03 / Task 04 reports, never sample data.
 */

/** Which data the screen is showing. Always visible, so no mode can be mistaken for another. */
export function SourceBanner({ mode, note, onChange }: { mode: ExperienceMode; note?: string | null; onChange?: () => void }) {
  const colors = useColors();
  const demo = mode !== 'live';
  return (
    <View
      accessible
      accessibilityLabel={`${experienceLabel(mode)}${note ? `. ${note}` : ''}`}
      style={{
        marginHorizontal: PAGE_X,
        marginTop: space.lg,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: demo ? colors.accent : colors.outline,
        backgroundColor: demo ? colors.band : colors.paper,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
      }}>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="label" caps color={demo ? colors.accentText : colors.good} style={{ fontFamily: fonts.semibold }}>
          {experienceLabel(mode)}
        </AppText>
        {note ? (
          <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
            {note}
          </AppText>
        ) : null}
      </View>
      {onChange ? (
        <Pressable
          role="button"
          aria-label="Change data source"
          onPress={onChange}
          hitSlop={6}
          style={({ pressed }) => ({
            minHeight: 32,
            paddingHorizontal: space.md,
            borderRadius: radius.pill,
            borderWidth: 1,
            borderColor: colors.link,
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
      variant="captionStrong"
      color={f.stale ? colors.accentOnIndigo : colors.onIndigoMuted}
      style={{ lineHeight: 19 }}
      accessibilityRole={f.stale ? 'alert' : undefined}>
      {f.text}
    </AppText>
  );
}

/** Live status with the only action that may request permissions: a button press. */
export function LiveStatusCard({ live }: { live: LiveResult | null }) {
  const colors = useColors();
  const { requestAccess, refresh, busy } = useHealthData();
  const msg = livePhaseMessage(live);
  const phase = live?.phase ?? 'loading';
  const action =
    phase === 'permission-required'
      ? { label: 'Grant read access', run: requestAccess }
      : phase === 'error' || phase === 'unavailable' || phase === 'no-data' || phase === 'insufficient-history' || phase === 'ready'
        ? { label: 'Read again', run: refresh }
        : null;
  return (
    <View
      accessible={!action}
      accessibilityLiveRegion="polite"
      style={{ marginHorizontal: PAGE_X, marginTop: space.lg, padding: space.xl, borderRadius: radius.card, backgroundColor: colors.indigo, gap: space.sm }}>
      <AppText variant="heading" color={colors.onIndigo}>
        {msg.title}
      </AppText>
      <AppText variant="caption" color={colors.onIndigoMuted} style={{ lineHeight: 19 }}>
        {msg.body}
      </AppText>
      {live?.read ? (
        <AppText variant="caption" color={colors.onIndigoMuted}>
          Read {new Date(live.read.readAt).toLocaleString()} · last 30 days
        </AppText>
      ) : null}
      {live?.read ? <FreshnessLine read={live.read} /> : null}
      {action ? (
        <Pressable
          role="button"
          aria-label={action.label}
          disabled={busy}
          onPress={action.run}
          style={({ pressed }) => ({
            marginTop: space.sm,
            height: 48,
            borderRadius: radius.pill,
            backgroundColor: colors.buttonOnIndigo,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: busy ? 0.5 : pressed ? 0.85 : 1,
          })}>
          <AppText variant="bodyStrong" color={colors.buttonOnIndigoText}>
            {busy ? 'Working…' : action.label}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const KIND: Record<Interpretation['kind'], string> = {
  co_occurrence: 'Same-day change',
  deviation: 'Change from baseline',
  baseline_status: 'Baseline status',
  descriptive: 'Descriptive only',
  no_findings: 'No findings',
};

/** One Task 04 interpretation. Withheld items show only that they are unavailable. */
export function InterpretationCard({ item: i }: { item: Interpretation }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  if (i.status === 'withheld') {
    return (
      <Card>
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
  return (
    <Card>
      <AppText variant="label" caps color={finding ? colors.accentText : colors.muted} style={{ fontFamily: fonts.semibold }}>
        {KIND[i.kind]}
      </AppText>
      <AppText variant="bodyStrong" style={{ marginTop: 2 }}>
        {i.title}
      </AppText>
      <AppText variant="caption" style={{ lineHeight: 19 }}>
        {i.summary}
      </AppText>
      {i.comparison ? <Field label="Compared with your baseline" text={i.comparison} /> : null}
      {i.persistenceText ? <Field label="Persistence" text={i.persistenceText} /> : null}
      <Pressable
        role="button"
        aria-expanded={open}
        aria-label={open ? 'Hide explanation and limitations' : 'Show explanation and limitations'}
        onPress={() => setOpen((v) => !v)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: space.sm, minHeight: 32 }}>
        <AppText variant="captionStrong" color={colors.link}>
          {open ? 'Hide' : 'What this means and its limits'}
        </AppText>
        <ChevronDown size={14} color={colors.link} style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
      </Pressable>
      {open ? (
        <View style={{ gap: space.xs }}>
          {i.whatChanged && i.whatChanged !== i.summary ? <Field label="What changed" text={i.whatChanged} /> : null}
          <Field label="What you should understand" text={i.understand} />
          {i.limitations.length ? <Field label="Limitations" text={i.limitations.join(' ')} /> : null}
          {i.dataQuality.length ? <Field label="Data quality" text={i.dataQuality.map((w) => w.message).join(' ')} /> : null}
          {i.sources.length ? (
            <Field label="Source" text={[...new Set(i.sources.map((s) => `${s.provenanceLabel}${s.origins.length ? ` (${s.origins.join(', ')})` : ''}`))].join('; ')} />
          ) : null}
        </View>
      ) : null}
      {i.referenceIds.length ? (
        <Pressable
          role="link"
          aria-label={`Open the research behind this: ${i.referenceIds.map(citation).join(', ')}`}
          onPress={() => router.navigate(evidenceHref(i.referenceIds))}
          style={{ marginTop: space.sm, minHeight: 32, justifyContent: 'center' }}>
          <AppText variant="captionStrong" color={colors.link}>
            Research context: {i.referenceIds.map(citation).join(', ')} →
          </AppText>
        </Pressable>
      ) : null}
    </Card>
  );
}

function Card({ children }: { children: ReactNode }) {
  const colors = useColors();
  return (
    <View style={{ padding: space.lg, borderRadius: radius.card, borderWidth: 1, borderColor: colors.outline, backgroundColor: colors.paper, gap: 2 }}>
      {children}
    </View>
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
export function InterpretationList({ items, limit }: { items: Interpretation[]; limit?: number }) {
  const shown = typeof limit === 'number' ? items.slice(0, limit) : items;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.lg, gap: space.md }}>
      {shown.map((i) => (
        <InterpretationCard key={i.id} item={i} />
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
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="caption" color={colors.muted}>
          {row.label}
        </AppText>
        <AppText variant="bodyStrong">{row.latest ? row.latest.text : 'No value'}</AppText>
        <AppText variant="caption" color={colors.muted} style={{ fontSize: 12, lineHeight: 17 }}>
          {row.latest ? `${row.latest.date} · ` : ''}
          {row.baselineText}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ fontSize: 12, lineHeight: 17 }}>
          {row.sourceText}
        </AppText>
      </View>
      {row.trend.length >= 2 ? <Sparkline values={row.trend} /> : null}
    </View>
  );
}
