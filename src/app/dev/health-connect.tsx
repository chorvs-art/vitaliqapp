import { Redirect } from 'expo-router';
import { runProfileSelfTests } from '@/lib/profile';
import { useEffect, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';

import { API_BASE_URL, apiConfigured } from '@/api/config';
import { runApiProbe, type ApiAuthStatus, type ApiProbeResult } from '@/api/probe';
import { AppText } from '@/components/ui/app-text';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import {
  getHealthConnectStatus,
  getPermissionReport,
  readHealthData,
  requestHealthPermissions,
} from '@/health/health-connect';
import { AVAILABILITY_LABEL, errorMessage, type HealthConnectStatus } from '@/health/health-connect.types';
import {
  HEALTH_METRIC_INFO,
  HEALTH_METRICS,
  WINDOW_DAYS,
  type HealthMetricKey,
  type HealthReadReport,
  type MetricReadResult,
  type NormalizedReading,
  type PermissionReport,
  type PermissionState,
} from '@/health/health-data.types';
import { analyzeReadReport, fmt, metricLabel } from '@/health/intelligence/analyze';
import { INTELLIGENCE_CONFIG } from '@/health/intelligence/config';
import { runSelfTests, type SelfTestResult } from '@/health/intelligence/self-test';
import type { DayEvaluation, IntelligenceReport, ObservationStream } from '@/health/intelligence/types';
import { dataContextFromRead, interpret } from '@/health/interpretation/interpret';
import { citation, REFERENCE_IDS, REFERENCES } from '@/health/interpretation/references';
import { runInterpretationSelfTests } from '@/health/interpretation/self-test';
import { runIntegrationSelfTests } from '@/health/integration-self-test';
import { runUiSelfTests } from '@/components/ui/layout-math';
import { runOverviewSelfTests } from '@/components/overview-model';
import type { Interpretation } from '@/health/interpretation/types';
import { DISCLOSURE } from '@/sync/health-sync-policy';
import * as WebBrowser from 'expo-web-browser';
import { useColors } from '@/state/theme';

/**
 * Developer diagnostics for the Health Connect native integration. Release builds never
 * link here and redirect away if the route is opened directly.
 *
 * It reports only what the native calls return. Permissions are requested only when the
 * button is pressed, and records are read only when the read button is pressed. Records stay
 * in this screen's memory: nothing is stored, uploaded or logged.
 */
export default function HealthConnectDiagnostics() {
  if (!__DEV__) return <Redirect href="/" />;
  return <Diagnostics />;
}

function Diagnostics() {
  const colors = useColors();
  const [status, setStatus] = useState<HealthConnectStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  // Bumped by "Check again"; each value runs the native check once.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    // State is only set once the native call settles, never synchronously in the effect.
    getHealthConnectStatus()
      .then((next) => {
        if (alive) setStatus(next);
      })
      .catch((e: unknown) => {
        // getHealthConnectStatus is written not to throw; this catches anything it missed.
        if (alive) setFailure(errorMessage(e));
      })
      .finally(() => {
        if (alive) setChecking(false);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const check = () => {
    setChecking(true);
    setFailure(null);
    setAttempt((n) => n + 1);
  };

  const [permissions, setPermissions] = useState<PermissionReport | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [report, setReport] = useState<HealthReadReport | null>(null);
  const [reading, setReading] = useState(false);

  /**
   * A fresh permission report replaces the old one, and any rows read under a permission that
   * has since been revoked are dropped, so revoked data is not left on screen.
   */
  const applyPermissions = (next: PermissionReport) => {
    setPermissions(next);
    setReport((prev) => (prev ? dropRevoked(prev, next.states) : prev));
  };

  // Check what is already granted once the native client is up. This never requests access.
  const ready = !!status && status.availability === 'available' && status.initialized;
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    getPermissionReport().then((next) => {
      if (alive) applyPermissions(next);
    });
    return () => {
      alive = false;
    };
  }, [ready]);

  // Permissions can be revoked in Health Connect while the app is in the background.
  useEffect(() => {
    if (!ready) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      getPermissionReport().then(applyPermissions);
    });
    return () => sub.remove();
  }, [ready]);

  const request = () => {
    setRequesting(true);
    requestHealthPermissions()
      .then(applyPermissions)
      .finally(() => setRequesting(false));
  };

  const anyGranted = !!permissions && HEALTH_METRICS.some((m) => permissions.states[m] === 'granted');

  const read = () => {
    if (!permissions) return;
    setReading(true);
    // Re-check first, so a permission revoked since the last check is not queried.
    getPermissionReport()
      .then((latest) => {
        applyPermissions(latest);
        return readHealthData(latest.states);
      })
      .then(setReport)
      .catch((e: unknown) => setFailure(errorMessage(e)))
      .finally(() => setReading(false));
  };

  const error = failure ?? status?.error ?? null;
  const ok = !!status && status.availability === 'available' && status.initialized;

  const rows: { label: string; value: string; tone?: 'good' | 'bad' }[] = status
    ? [
        { label: 'Platform', value: status.platform },
        {
          label: 'Availability',
          value: AVAILABILITY_LABEL[status.availability],
          tone: status.availability === 'available' ? 'good' : 'bad',
        },
        {
          label: 'SDK status',
          value: status.sdkStatus === null ? status.sdkStatusLabel : `${status.sdkStatusLabel} (${status.sdkStatus})`,
        },
        { label: 'Initialized', value: status.initialized ? 'Yes' : 'No', tone: status.initialized ? 'good' : 'bad' },
        { label: 'Last checked', value: new Date(status.checkedAt).toLocaleTimeString() },
      ]
    : [];

  return (
    <Screen
      header={
        <SubScreenHeader
          title="Health Connect"
          subtitle="Developer diagnostics. Not shown in release builds. Nothing is requested or read until you press a button."
          fallback="/settings"
        />
      }>
      <View
        accessible
        accessibilityLiveRegion="polite"
        style={{
          marginHorizontal: PAGE_X,
          marginTop: space.xxl,
          padding: space.xl,
          borderRadius: radius.tile,
          backgroundColor: colors.card,
          gap: space.sm,
        }}>
        <AppText variant="label" caps color={colors.muted}>
          Integration
        </AppText>
        <AppText variant="heading" color={colors.ink}>
          {checking ? 'Checking…' : ok ? 'Health Connect is ready' : 'Health Connect is not ready'}
        </AppText>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {checking
            ? 'Asking the native module for the provider status.'
            : ok
              ? 'The provider reported SDK_AVAILABLE and initialize() returned true.'
              : 'See the status and error below.'}
        </AppText>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Status</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          {rows.map((r) => (
            <View key={r.label}>
              <View
                style={{
                  minHeight: 56,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: space.md,
                }}>
                <AppText variant="body" color={colors.muted}>
                  {r.label}
                </AppText>
                <AppText
                  variant="captionStrong"
                  color={r.tone === 'good' ? colors.good : r.tone === 'bad' ? colors.danger : colors.ink}
                  style={{ flexShrink: 1, textAlign: 'right' }}>
                  {r.value}
                </AppText>
              </View>
              <Divider />
            </View>
          ))}
        </View>
      </View>

      {error ? (
        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl, gap: space.sm }}>
          <SectionLabel>Error</SectionLabel>
          <AppText variant="body" color={colors.danger} selectable style={{ lineHeight: 22 }}>
            {error}
          </AppText>
        </View>
      ) : null}

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl }}>
        <Pressable
          role="button"
          aria-label="Check Health Connect again"
          disabled={checking}
          onPress={check}
          style={({ pressed }) => ({
            height: 56,
            borderRadius: radius.pill,
            backgroundColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: checking ? 0.5 : pressed ? 0.85 : 1,
          })}>
          <AppText variant="heading" color={colors.onIndigo} style={{ fontFamily: fonts.semibold }}>
            {checking ? 'Checking…' : 'Check again'}
          </AppText>
        </Pressable>
      </View>

      <ApiConnection />

      <Disclosure />

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Permissions</SectionLabel>
        {!ready ? (
          <AppText variant="caption" color={colors.muted} style={{ marginTop: space.sm, lineHeight: 19 }}>
            Permissions can be checked once Health Connect reports SDK_AVAILABLE and initialises.
          </AppText>
        ) : (
          <View style={{ marginTop: space.sm }}>
            {HEALTH_METRICS.map((m) => (
              <View key={m}>
                <KeyValue
                  label={HEALTH_METRIC_INFO[m].label}
                  value={permissions ? PERMISSION_LABEL[permissions.states[m]] : 'Checking…'}
                  tone={permissions ? permissionTone(permissions.states[m]) : undefined}
                />
                <Divider />
              </View>
            ))}
            {permissions?.error ? (
              <AppText variant="caption" color={colors.danger} selectable style={{ marginTop: space.md }}>
                {permissions.error}
              </AppText>
            ) : null}
            {permissions ? (
              <AppText variant="caption" color={colors.muted} style={{ marginTop: space.md }}>
                Checked {new Date(permissions.checkedAt).toLocaleTimeString()}. Re-checked whenever the app returns
                to the foreground.
              </AppText>
            ) : null}
          </View>
        )}
        <View style={{ marginTop: space.xl }}>
          <ActionButton
            label={requesting ? 'Opening Health Connect…' : 'Request read access'}
            hint="Opens the Health Connect permission screen for the seven read permissions above"
            disabled={!ready || requesting}
            onPress={request}
          />
        </View>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>{`Records, last ${WINDOW_DAYS} days`}</SectionLabel>
        <AppText variant="caption" color={colors.muted} style={{ marginTop: space.sm, lineHeight: 19 }}>
          Only granted record types are queried. Toolbox test data shows as synthetic; data is only marked wearable
          when its metadata says a wearable recorded it.
        </AppText>
        <View style={{ marginTop: space.lg }}>
          <ActionButton
            label={reading ? 'Reading…' : 'Read available records'}
            hint="Reads granted record types from Health Connect on this device"
            disabled={!ready || !anyGranted || reading}
            onPress={read}
          />
        </View>
        {ready && permissions && !anyGranted ? (
          <AppText variant="caption" color={colors.muted} style={{ marginTop: space.md }}>
            No record type is granted yet, so there is nothing to read.
          </AppText>
        ) : null}
      </View>

      {report ? <Results report={report} /> : null}

      <Intelligence report={report} />

      <Interpretations report={report} permissions={permissions} />
    </Screen>
  );
}

const PERMISSION_LABEL: Record<PermissionState, string> = {
  granted: 'Granted',
  'not-granted': 'Not granted',
  unsupported: 'Unsupported on this device',
  error: 'Error',
};

const permissionTone = (s: PermissionState): 'good' | 'bad' | undefined =>
  s === 'granted' ? 'good' : s === 'error' ? 'bad' : undefined;

const STATUS_LABEL: Record<MetricReadResult['status'], string> = {
  ok: 'Data found',
  'no-data': 'No records in this window',
  'not-granted': 'Not granted, not queried',
  unsupported: 'Unsupported on this device',
  error: 'Could not be read',
};

/** Clears rows whose permission is no longer granted. */
function dropRevoked(prev: HealthReadReport, states: Record<HealthMetricKey, PermissionState>): HealthReadReport {
  const metrics = { ...prev.metrics };
  let changed = false;
  for (const m of HEALTH_METRICS) {
    if (states[m] !== 'granted' && metrics[m].status !== 'not-granted' && metrics[m].status !== 'unsupported') {
      metrics[m] = { ...metrics[m], status: 'not-granted', readings: [], recordCount: 0, earliest: null, latest: null, origins: [], provenance: [], error: null };
      changed = true;
    }
  }
  const dailySteps = states.steps === 'granted' ? prev.dailySteps : null;
  if (!changed && dailySteps === prev.dailySteps) return prev;
  return { ...prev, metrics, dailySteps };
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

/** The most recent reading's value, in the representation it was recorded in. */
function latestValue(metric: HealthMetricKey, readings: NormalizedReading[]): string {
  if (!readings.length) return '—';
  const r = readings.reduce((a, b) => (Date.parse(b.start) > Date.parse(a.start) ? b : a));
  if (metric === 'heartRate') {
    const n = r.detail?.samples;
    return typeof n === 'number' ? `${n} samples in latest series` : '—';
  }
  if (r.value === null) return 'No value in record';
  if (metric === 'skinTemperature') {
    return `${r.value > 0 ? '+' : ''}${r.value.toFixed(2)} °C from device baseline`;
  }
  if (metric === 'sleepSession') {
    const asleep = r.detail?.asleepMinutes;
    const stages = r.detail?.stagesPresent ? `${typeof asleep === 'number' ? Math.round(asleep) : '—'} min asleep from stages` : 'no stages';
    return `${Math.round(r.value)} min in session · ${stages}`;
  }
  return `${Number.isInteger(r.value) ? r.value : r.value.toFixed(1)} ${HEALTH_METRIC_INFO[metric].unit}`;
}

function Results({ report }: { report: HealthReadReport }) {
  const colors = useColors();
  const days = report.dailySteps;
  const daysWithData = days ? days.filter((d) => d.count !== null).length : 0;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xl }}>
      <AppText variant="caption" color={colors.muted}>
        Read {new Date(report.readAt).toLocaleTimeString()} · {when(report.window.start)} to {when(report.window.end)}
      </AppText>
      {HEALTH_METRICS.map((m) => {
        const r = report.metrics[m];
        const tone = r.status === 'ok' ? colors.good : r.status === 'error' ? colors.danger : colors.muted;
        return (
          <View
            key={m}
            style={{
              marginTop: space.lg,
              padding: space.lg,
              borderRadius: radius.card,
              borderWidth: 1,
              borderColor: colors.hairline,
              gap: 2,
            }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
              <AppText variant="bodyStrong">{HEALTH_METRIC_INFO[m].label}</AppText>
              <AppText variant="captionStrong" color={tone} style={{ flexShrink: 1, textAlign: 'right' }}>
                {STATUS_LABEL[r.status]}
              </AppText>
            </View>
            {r.status === 'ok' ? (
              <>
                <KeyValue label="Records" value={`${r.recordCount}${r.truncated ? ' (page limit reached)' : ''}`} dense />
                <KeyValue label="Earliest" value={when(r.earliest)} dense />
                <KeyValue label="Most recent" value={when(r.latest)} dense />
                <KeyValue label="Latest value" value={latestValue(m, r.readings)} dense />
                <KeyValue label="Unit" value={r.unit} dense />
                <KeyValue label="Origin" value={r.origins.length ? r.origins.join(', ') : 'Not given'} dense />
                <KeyValue label="Provenance" value={r.provenance.join(', ')} dense />
              </>
            ) : r.status === 'no-data' ? (
              <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                Permission is granted but no app has written this record type in the window. Shown as missing, not as
                zero.
              </AppText>
            ) : r.error ? (
              <AppText variant="caption" color={colors.danger} selectable style={{ lineHeight: 19 }}>
                {r.error}
              </AppText>
            ) : null}
          </View>
        );
      })}

      <View style={{ marginTop: space.xl, gap: space.sm }}>
        <SectionLabel>Daily steps, local days</SectionLabel>
        {report.dailyStepsError ? (
          <AppText variant="caption" color={colors.danger} selectable>
            {report.dailyStepsError}
          </AppText>
        ) : days ? (
          <>
            <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
              {daysWithData} of {days.length} days have steps. Totals come from Health Connect aggregation, which
              removes overlaps between apps. Days with no data are shown as missing.
            </AppText>
            {days.slice(-7).map((d) => (
              <View key={d.dayStart}>
                <KeyValue
                  label={new Date(d.dayStart).toLocaleDateString()}
                  value={d.count === null ? 'No data' : d.count.toLocaleString()}
                  dense
                />
                <Divider />
              </View>
            ))}
          </>
        ) : (
          <AppText variant="caption" color={colors.muted}>
            Steps are not granted, so daily totals were not read.
          </AppText>
        )}
      </View>
    </View>
  );
}

const BASELINE_LABEL: Record<IntelligenceReport['streams'][number]['baseline']['status'], string> = {
  baseline_ready: 'Baseline ready',
  insufficient_data: 'Insufficient data',
  unscorable_baseline: 'Unscorable baseline',
  not_baseline_eligible: 'Descriptive only',
};

const EVAL_LABEL: Record<DayEvaluation['status'], string> = {
  deviation: 'Deviation',
  within_baseline: 'Within baseline',
  missing: 'No observation',
  not_scored: 'Not scored',
};

function sourceOf(s: ObservationStream): string {
  const device = s.device
    ? [s.device.typeLabel, s.device.manufacturer, s.device.model].filter(Boolean).join(' ')
    : 'no device given';
  const where = s.location ? ` · ${s.location}` : '';
  return `${s.provenance} · ${s.origins.length ? s.origins.join(', ') : 'origin not given'} · ${device}${where}`;
}

const EXCLUSION_LABEL: Record<IntelligenceReport['exclusions'][number]['reason'], string> = {
  synthetic: 'Synthetic test data',
  manual_entry: 'Manual entry, not in automatic baselines',
  provenance_not_allowed: 'Provenance not allowed in baselines',
  missing_value: 'Record has no value',
  implausible_value: 'Outside plausible range',
  invalid_timestamp: 'Invalid timestamp',
  synthetic_in_daily_aggregate: 'Day total includes synthetic steps',
};

/**
 * On-device analysis of the records read above. Recomputed from the in-memory read report, so
 * revoked rows drop out with it. Nothing is stored. "Today" is the local date of the read.
 */
function Intelligence({ report }: { report: HealthReadReport | null }) {
  const colors = useColors();
  const analysis = report ? analyzeReadReport(report, new Date(report.readAt)) : null;
  const c = INTELLIGENCE_CONFIG;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section, gap: space.sm }}>
      <SectionLabel>Local Health Intelligence — Prototype</SectionLabel>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        Deterministic statistics on this phone: median and MAD baseline over {c.baselineDays} complete days (at least{' '}
        {c.minBaselineDays} with data), the last {c.evaluationDays} complete days scored with a modified Z-score, flagged
        at |{c.modifiedZThreshold}|. Prototype heuristics, not medical thresholds or a medical assessment. Synthetic and
        manual records are excluded. Nothing here is stored or uploaded.
      </AppText>

      {!analysis ? (
        <AppText variant="caption" color={colors.muted}>
          Read records above to run the analysis on them.
        </AppText>
      ) : (
        <>
          <AppText variant="caption" color={colors.muted}>
            Baseline {analysis.baselineWindow.start} to {analysis.baselineWindow.end} · evaluated{' '}
            {analysis.evaluationDates.join(', ')}
          </AppText>

          <SectionLabel>Metric availability</SectionLabel>
          {analysis.availability.map((a) => (
            <View key={a.metric} style={{ gap: 2 }}>
              <KeyValue
                label={metricLabel(a.metric)}
                value={`${a.readings} read · ${a.streams} stream${a.streams === 1 ? '' : 's'} · ${a.eligibleStreams} baseline-eligible`}
                dense
              />
              {a.notes.map((n) => (
                <AppText key={n} variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
                  {n}
                </AppText>
              ))}
              <Divider />
            </View>
          ))}

          <SectionLabel>Baselines by stream</SectionLabel>
          {analysis.streams.length === 0 ? (
            <AppText variant="caption" color={colors.muted}>
              No eligible real-user readings. Excluded records are listed below.
            </AppText>
          ) : null}
          {analysis.streams.map(({ stream, baseline, evaluation, persistence }) => (
            <View
              key={stream.id}
              style={{ padding: space.lg, borderRadius: radius.card, borderWidth: 1, borderColor: colors.hairline, gap: 2 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
                <AppText variant="bodyStrong" style={{ flexShrink: 1 }}>
                  {stream.label}
                </AppText>
                <AppText
                  variant="captionStrong"
                  color={baseline.status === 'baseline_ready' ? colors.good : colors.muted}
                  style={{ textAlign: 'right' }}>
                  {BASELINE_LABEL[baseline.status]}
                </AppText>
              </View>
              <AppText variant="caption" color={colors.muted} selectable style={{ lineHeight: 18 }}>
                {sourceOf(stream)}
              </AppText>
              <KeyValue label="Days with data (all)" value={String(stream.days.length)} dense />
              <KeyValue label="Valid baseline days" value={`${baseline.validDays} of ${baseline.requiredDays} needed`} dense />
              {baseline.observedRange ? (
                <KeyValue label="Observed" value={`${baseline.observedRange.first} to ${baseline.observedRange.last}`} dense />
              ) : null}
              {baseline.median !== null ? (
                <KeyValue label="Median · MAD" value={`${fmt(baseline.median)} · ${fmt(baseline.mad ?? 0)} ${stream.unit}`} dense />
              ) : null}
              {baseline.reason ? (
                <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
                  {baseline.reason}
                </AppText>
              ) : null}
              {stream.baselineEligible
                ? evaluation.map((e) => (
                    <KeyValue
                      key={e.date}
                      label={e.date}
                      value={
                        e.observed === null
                          ? EVAL_LABEL[e.status]
                          : `${fmt(e.observed)} ${stream.unit} · ${EVAL_LABEL[e.status]}${e.modifiedZ === null ? '' : ` · z ${e.modifiedZ.toFixed(2)}`}`
                      }
                      tone={e.status === 'deviation' ? 'bad' : undefined}
                      dense
                    />
                  ))
                : stream.days.slice(-3).map((d) => (
                    <KeyValue key={d.date} label={d.date} value={`${d.detail?.series ?? 0} series · ${d.detail?.samples ?? 0} samples`} dense />
                  ))}
              <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
                Persistence: {persistence.classification.replace(/_/g, ' ')}. {persistence.explanation}
              </AppText>
            </View>
          ))}

          <SectionLabel>Statistical deviations</SectionLabel>
          {analysis.deviations.length === 0 ? (
            <AppText variant="caption" color={colors.muted}>
              None. Streams without a ready baseline are never scored.
            </AppText>
          ) : (
            analysis.deviations.map((d) => (
              <AppText key={`${d.streamId}${d.date}`} variant="caption" selectable style={{ lineHeight: 19 }}>
                {d.explanation} Source: {d.provenance}, {d.origins.join(', ') || 'origin not given'}.
              </AppText>
            ))
          )}

          <SectionLabel>Multi-metric co-occurrences</SectionLabel>
          {analysis.coOccurrences.length === 0 ? (
            <AppText variant="caption" color={colors.muted}>
              None. Needs at least {c.coOccurrenceMinMetrics} distinct metrics deviating on the same date.
            </AppText>
          ) : (
            analysis.coOccurrences.map((co) => (
              <View key={`${co.kind}${co.dates.join()}${co.metrics.join()}`} style={{ gap: 2 }}>
                <AppText variant="captionStrong">{co.kind === 'repeated' ? 'Repeated' : 'Single day'}</AppText>
                <AppText variant="caption" selectable style={{ lineHeight: 19 }}>
                  {co.explanation}
                </AppText>
                {co.members.map((m) => (
                  <AppText key={`${m.streamId}${m.date}`} variant="caption" color={colors.muted}>
                    {m.date} · {m.label}: {fmt(m.observed)} vs median {fmt(m.baselineMedian)} {m.unit} · z {m.modifiedZ.toFixed(2)}
                  </AppText>
                ))}
              </View>
            ))
          )}

          <SectionLabel>Excluded from analysis</SectionLabel>
          {analysis.exclusions.length === 0 ? (
            <AppText variant="caption" color={colors.muted}>
              Nothing excluded.
            </AppText>
          ) : (
            analysis.exclusions.map((e) => (
              <KeyValue
                key={`${e.metric}${e.reason}`}
                label={`${metricLabel(e.metric)}: ${EXCLUSION_LABEL[e.reason]}`}
                value={`${e.count}${e.origins.length ? ` · ${e.origins.join(', ')}` : ''}`}
                dense
              />
            ))
          )}
        </>
      )}

      <SelfTests />
    </View>
  );
}

/** Runs the deterministic algorithm tests on built-in synthetic fixtures, never on Health Connect data. */
function SelfTests() {
  const colors = useColors();
  const [results, setResults] = useState<SelfTestResult[] | null>(null);
  const passed = results ? results.filter((r) => r.passed).length : 0;
  return (
    <View style={{ marginTop: space.xl, gap: space.sm }}>
      <SectionLabel>Algorithm self-tests</SectionLabel>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        Uses built-in synthetic fixtures only. They never enter the real-user analysis above.
      </AppText>
      <ActionButton
        label="Run algorithm self-tests"
        hint="Runs deterministic tests of the analysis engine and the interpretation layer"
        disabled={false}
        onPress={() => {
          const sync = [...runSelfTests(), ...runInterpretationSelfTests(), ...runUiSelfTests(), ...runOverviewSelfTests(), ...runProfileSelfTests()];
          setResults(sync);
          runIntegrationSelfTests().then((integration) => setResults([...sync, ...integration]));
        }}
      />
      {results ? (
        <>
          <AppText variant="captionStrong" color={passed === results.length ? colors.good : colors.danger}>
            {passed} of {results.length} passed
          </AppText>
          {results.map((r) => (
            <View key={r.name} style={{ gap: 2 }}>
              <AppText variant="captionStrong" color={r.passed ? colors.good : colors.danger}>
                {r.passed ? 'PASS' : 'FAIL'} · {r.name}
              </AppText>
              <AppText variant="caption" color={colors.muted} selectable style={{ lineHeight: 18 }}>
                {r.detail}
              </AppText>
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}

const KIND_LABEL: Record<Interpretation['kind'], string> = {
  co_occurrence: 'Co-occurrence',
  deviation: 'Deviation',
  baseline_status: 'Baseline status',
  descriptive: 'Descriptive only',
  no_findings: 'No findings',
};

const openReference = (url: string) => {
  WebBrowser.openBrowserAsync(url).catch(() => undefined);
};

/**
 * Deterministic, template-based explanations of the Task 03 results above. Each card separates
 * what was observed, what the statistics calculated, what published research says in general,
 * and what remains uncertain.
 */
function Interpretations({ report, permissions }: { report: HealthReadReport | null; permissions: PermissionReport | null }) {
  const colors = useColors();
  const result = report
    ? interpret(analyzeReadReport(report, new Date(report.readAt)), dataContextFromRead(report, permissions))
    : null;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section, gap: space.sm }}>
      <SectionLabel>Evidence-Grounded Interpretation — Prototype</SectionLabel>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        Deterministic templates over the statistical results above. No language model, no network. Research context
        describes measurement in general and is kept separate from your observations.
      </AppText>
      {result?.generalNotes.map((n) => (
        <AppText key={n} variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {n}
        </AppText>
      ))}

      {!result ? (
        <AppText variant="caption" color={colors.muted}>
          Read records above to generate interpretations.
        </AppText>
      ) : (
        <>
          <AppText variant="caption" color={result.safety.violations.length ? colors.danger : colors.good}>
            Wording safety check: {result.safety.checked} interpretations checked, {result.safety.violations.length}{' '}
            violations{result.safety.violations.length ? ' (affected items withheld)' : ''}.
          </AppText>
          {result.items.map((i) => (
            <InterpretationCard key={i.id} item={i} />
          ))}
          {result.dataQuality.length ? (
            <>
              <SectionLabel>Data quality and exclusions</SectionLabel>
              {result.dataQuality.map((w) => (
                <AppText key={`${w.code}${w.metric}${w.message}`} variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
                  • {w.message}
                </AppText>
              ))}
            </>
          ) : null}
        </>
      )}

      <SectionLabel>Sources</SectionLabel>
      {REFERENCE_IDS.map((id) => {
        const r = REFERENCES[id];
        return (
          <Pressable
            key={id}
            role="link"
            aria-label={`Open ${citation(id)}: ${r.title}`}
            onPress={() => openReference(r.url)}
            style={({ pressed }) => ({ gap: 2, paddingVertical: space.xs, opacity: pressed ? 0.6 : 1 })}>
            <AppText variant="captionStrong" color={colors.link}>
              {id} · {citation(id)} · {r.title}
            </AppText>
            <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
              {r.publisher}
              {r.doi ? ` · doi:${r.doi}` : ''}
            </AppText>
            <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
              {r.summary}
            </AppText>
            <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
              Does not establish: {r.doesNotEstablish.join(' ')}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function InterpretationCard({ item: i }: { item: Interpretation }) {
  const colors = useColors();
  const [showEvidence, setShowEvidence] = useState(false);
  const block = (heading: string, lines: (string | null)[]) => {
    const body = lines.filter((l): l is string => !!l);
    if (!body.length) return null;
    return (
      <View style={{ gap: 2, marginTop: space.sm }}>
        <AppText variant="captionStrong">{heading}</AppText>
        {body.map((l) => (
          <AppText key={l} variant="caption" color={colors.muted} selectable style={{ lineHeight: 18 }}>
            {l}
          </AppText>
        ))}
      </View>
    );
  };
  return (
    <View style={{ padding: space.lg, borderRadius: radius.card, borderWidth: 1, borderColor: colors.hairline, gap: 2 }}>
      <AppText variant="label" caps color={i.status === 'withheld' ? colors.danger : colors.muted}>
        {i.status === 'withheld' ? 'Explanation unavailable' : KIND_LABEL[i.kind]}
      </AppText>
      <AppText variant="bodyStrong">{i.title}</AppText>
      <AppText variant="caption" style={{ lineHeight: 19 }}>
        {i.summary}
      </AppText>
      {i.withheldReason ? (
        <AppText variant="caption" color={colors.danger}>
          Failed rules: {i.withheldReason}
        </AppText>
      ) : null}
      {block('What VITALIQ observed', [i.whatChanged])}
      {block('What the statistical engine calculated', [i.comparison, i.whyShown, i.persistenceText])}
      {i.sources.length
        ? block(
            'Source',
            i.sources.map((s) => `${s.provenanceLabel} · ${s.origins.join(', ') || 'origin not given'} · ${s.device}${s.location ? ` · ${s.location}` : ''}`),
          )
        : null}
      {block('What remains uncertain', [i.understand, ...i.limitations, ...i.dataQuality.map((w) => `Data quality: ${w.message}`)])}
      {i.scientificContext.length ? (
        <View style={{ marginTop: space.sm, gap: 2 }}>
          <Pressable
            role="button"
            aria-expanded={showEvidence}
            aria-label={showEvidence ? 'Hide published research context' : 'Show published research context'}
            onPress={() => setShowEvidence((v) => !v)}>
            <AppText variant="captionStrong" color={colors.link}>
              {showEvidence ? '▾' : '▸'} What published research supports ({i.referenceIds.join(', ')})
            </AppText>
          </Pressable>
          {showEvidence
            ? i.scientificContext.map((e) => (
                <Pressable key={`${e.referenceId}${e.text}`} role="link" onPress={() => openReference(REFERENCES[e.referenceId].url)}>
                  <AppText variant="caption" color={colors.muted} style={{ lineHeight: 18 }}>
                    {e.text} ({e.referenceId}, {citation(e.referenceId)})
                  </AppText>
                </Pressable>
              ))
            : null}
        </View>
      ) : null}
    </View>
  );
}

const AUTH_STATUS_LABEL: Record<ApiAuthStatus, string> = {
  accepted: 'Accepted',
  rejected: 'Rejected (401)',
  unavailable: 'Not checked or unavailable',
  'signed-out': 'Not signed in',
};

/**
 * Phone-to-backend connectivity check. Sends an empty request with the session token and no
 * health data; only the reachability and the auth outcome are shown.
 */
function ApiConnection() {
  const colors = useColors();
  const [result, setResult] = useState<ApiProbeResult | null>(null);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = () => {
    setRunning(true);
    setFailed(false);
    runApiProbe()
      .then(setResult)
      .catch(() => setFailed(true))
      .finally(() => setRunning(false));
  };

  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section, gap: space.sm }}>
      <SectionLabel>Backend connection</SectionLabel>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        Checks that this phone can reach the VITALIQ API and that it accepts your sign-in. It sends an empty request
        with no health data, so nothing is uploaded or stored.
      </AppText>
      <KeyValue label="API URL" value={API_BASE_URL ?? 'Not configured'} tone={API_BASE_URL ? undefined : 'bad'} dense />
      {result ? (
        <>
          <KeyValue
            label="Backend reachable"
            value={result.reachable ? 'Yes' : 'No'}
            tone={result.reachable ? 'good' : 'bad'}
            dense
          />
          <KeyValue
            label="Authentication"
            value={AUTH_STATUS_LABEL[result.authStatus]}
            tone={result.authStatus === 'accepted' ? 'good' : result.authStatus === 'rejected' ? 'bad' : undefined}
            dense
          />
        </>
      ) : null}
      {failed ? (
        <AppText variant="caption" color={colors.danger}>
          The check could not be completed.
        </AppText>
      ) : null}
      <ActionButton
        label={running ? 'Checking…' : 'Check API connection'}
        hint="Contacts the configured VITALIQ API without sending health data"
        disabled={!apiConfigured || running}
        onPress={run}
      />
    </View>
  );
}

/** What is read and why, shown before anything is requested. A prototype disclosure, not a reviewed policy. */
function Disclosure() {
  const colors = useColors();
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section, gap: space.sm }}>
      <SectionLabel>What VITALIQ reads and why</SectionLabel>
      <AppText variant="body" style={{ lineHeight: 22 }}>
        VITALIQ compares your readings against your own history to notice when several of them change together. To
        do that it asks Health Connect for read access to these records:
      </AppText>
      {HEALTH_METRICS.map((m) => (
        <View key={m} style={{ gap: 2, marginTop: space.xs }}>
          <AppText variant="bodyStrong">{HEALTH_METRIC_INFO[m].label}</AppText>
          <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
            {HEALTH_METRIC_INFO[m].why}
          </AppText>
        </View>
      ))}
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19, marginTop: space.sm }}>
        Read access only. Nothing is shared until you grant it in Health Connect, and you can grant some types and not
        others. You can revoke access at any time in Health Connect settings. {DISCLOSURE.devScreen}
      </AppText>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        Prototype disclosure for development. It has not been reviewed as a production privacy policy.
      </AppText>
    </View>
  );
}

function KeyValue({ label, value, tone, dense }: { label: string; value: string; tone?: 'good' | 'bad'; dense?: boolean }) {
  const colors = useColors();
  return (
    <View
      style={{
        minHeight: dense ? 32 : 56,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: space.md,
      }}>
      <AppText variant={dense ? 'caption' : 'body'} color={colors.muted}>
        {label}
      </AppText>
      <AppText
        variant="captionStrong"
        selectable
        color={tone === 'good' ? colors.good : tone === 'bad' ? colors.danger : colors.ink}
        style={{ flexShrink: 1, textAlign: 'right' }}>
        {value}
      </AppText>
    </View>
  );
}

function ActionButton({
  label,
  hint,
  disabled,
  onPress,
}: {
  label: string;
  hint: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      role="button"
      aria-label={label}
      accessibilityHint={hint}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        height: 56,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colors.link,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}>
      <AppText variant="heading" color={colors.link} style={{ fontFamily: fonts.semibold }}>
        {label}
      </AppText>
    </Pressable>
  );
}
