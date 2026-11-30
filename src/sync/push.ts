/**
 * DEPRECATED - UNAVAILABLE pending the FastAPI ingestion API.
 *
 * This direct phone-to-Supabase health upload is not the system map's architecture (wearable
 * sources -> FastAPI ingestion -> PostgreSQL + pgvector -> server worker -> phone). It is
 * disabled by src/sync/health-sync-policy.ts: pushHealthData returns before touching the
 * database, and nothing in the app calls it. Known defects, kept for reference until the
 * server contract replaces this file: non-wearable provenance was uploaded as 'unknown',
 * every reading was labelled quality 'ok', daily_metrics collapsed separate streams per
 * metric/day, and explanations upserted into a table granted insert only.
 * Do not re-enable it or build a replacement direct uploader.
 *
 * Original description: pushes on-device engine output into Supabase.
 *
 * Architecture rule this file must not break: the engine is the computer of
 * record. Nothing here recalculates a median, a deviation or an explanation.
 * It maps already-computed objects onto rows and writes them. If a field is not
 * in the IntelligenceReport, it does not get invented here.
 *
 * Failure policy: a sync failure is never allowed to affect what the student
 * sees. The screens read from the in-memory engine result, so every function
 * here resolves with a report of what happened instead of throwing into the UI
 * (NFR-25: losing one source degrades, never blocks).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/lib/database.types';
import type { HealthReadReport, NormalizedReading } from '@/health/health-data.types';
import type { IntelligenceReport } from '@/health/intelligence/types';
import type { InterpretationReport } from '@/health/interpretation/types';
import { HEALTH_SYNC_DISABLED_REASON, HEALTH_SYNC_ENABLED } from './health-sync-policy';

type Client = SupabaseClient<Database>;

export type PushOutcome = {
  readings: number;
  dailyMetrics: number;
  baselines: number;
  findings: number;
  explanations: number;
  /** Non-fatal problems, one line each. Empty means everything landed. */
  problems: string[];
};

const empty = (): PushOutcome => ({
  readings: 0,
  dailyMetrics: 0,
  baselines: 0,
  findings: 0,
  explanations: 0,
  problems: [],
});

/**
 * Postgres rejects an entire statement if one row is bad, and a 30-day read can
 * be tens of thousands of readings. Chunking keeps one bad batch from losing
 * everything and keeps each request inside the API's body limit.
 */
const CHUNK = 500;

function chunks<T>(rows: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

const problem = (what: string, e: unknown) =>
  `${what}: ${e instanceof Error ? e.message : String(e)}`;

/**
 * Raw readings. `onConflict` matches the readings_dedup_idx in 0002, which is
 * what makes a backfill idempotent: re-reading the same 30-day window every
 * launch must not create duplicates (FR-22).
 */
async function pushReadings(
  db: Client,
  userId: string,
  readings: NormalizedReading[],
): Promise<{ count: number; problems: string[] }> {
  const rows = readings
    // A reading with no end timestamp cannot be placed in a partition or deduped.
    .filter((r) => Boolean(r.end))
    .map((r) => ({
      user_id: userId,
      metric: r.metric,
      value: r.value,
      unit: r.unit,
      // `end` is the instant the reading is dated by; `start` differs only for
      // spans such as a sleep session, and is kept so the duration survives.
      measured_at: r.end,
      started_at: r.start,
      source: r.origin ?? 'unknown',
      device: r.device?.model ?? null,
      provenance: r.provenance === 'wearable' ? ('wearable' as const) : ('unknown' as const),
      quality: 'ok' as const,
    }));

  let count = 0;
  const problems: string[] = [];
  for (const batch of chunks(rows)) {
    const { error } = await db
      .from('readings')
      .upsert(batch, { onConflict: 'user_id,metric,source,measured_at', ignoreDuplicates: true });
    if (error) problems.push(problem('readings', error));
    else count += batch.length;
  }
  return { count, problems };
}

/**
 * Daily rollups. Every chart reads this table, never `readings`.
 * A day the engine reports as null stays null: a gap is a fact (FR-4).
 */
async function pushDailyMetrics(
  db: Client,
  userId: string,
  analysis: IntelligenceReport,
): Promise<{ count: number; problems: string[] }> {
  // One metric can have several streams. The eligible stream wins for the
  // chart value; a descriptive-only stream never overwrites a scored one.
  const best = new Map<string, { value: number | null; unit: string; n: number; eligible: boolean }>();

  for (const s of analysis.streams) {
    for (const d of s.stream.days) {
      const key = `${s.stream.metric}|${d.date}`;
      const prior = best.get(key);
      const eligible = s.stream.baselineEligible;
      if (!prior || (eligible && !prior.eligible)) {
        best.set(key, { value: d.value, unit: s.stream.unit, n: d.readingCount, eligible });
      }
    }
  }

  const rows = [...best.entries()].map(([key, v]) => {
    const [metric, day] = key.split('|');
    return {
      user_id: userId,
      metric: metric as Database['public']['Tables']['daily_metrics']['Row']['metric'],
      day,
      value: v.value,
      unit: v.unit,
      sample_count: v.n,
      quality: v.eligible ? 'ok' : 'descriptive',
    };
  });

  let count = 0;
  const problems: string[] = [];
  for (const batch of chunks(rows)) {
    const { error } = await db.from('daily_metrics').upsert(batch, { onConflict: 'user_id,metric,day' });
    if (error) problems.push(problem('daily_metrics', error));
    else count += batch.length;
  }
  return { count, problems };
}

async function pushBaselines(
  db: Client,
  userId: string,
  analysis: IntelligenceReport,
): Promise<{ count: number; problems: string[] }> {
  const rows = analysis.streams.map((s) => ({
    user_id: userId,
    stream_id: s.baseline.streamId,
    metric: s.baseline.metric,
    basis: s.baseline.basis,
    unit: s.baseline.unit,
    status: s.baseline.status,
    median: s.baseline.median,
    mad: s.baseline.mad,
    valid_days: s.baseline.validDays,
    required_days: s.baseline.requiredDays,
    window_start: s.baseline.window.start,
    window_end: s.baseline.window.end,
    reason: s.baseline.reason,
  }));

  const { error } = await db.from('baselines').upsert(rows, { onConflict: 'user_id,stream_id' });
  return error
    ? { count: 0, problems: [problem('baselines', error)] }
    : { count: rows.length, problems: [] };
}

/**
 * Findings. The engine item is kept verbatim in `payload` so its derivedFrom
 * links survive the round trip and nothing has to be recomputed to show it.
 */
async function pushFindings(
  db: Client,
  userId: string,
  analysis: IntelligenceReport,
): Promise<{ count: number; problems: string[] }> {
  type Insert = Database['public']['Tables']['findings']['Insert'];
  const rows: Insert[] = [];

  // Deviations live on the report, not on each stream.
  for (const d of analysis.deviations) {
    rows.push({
      user_id: userId,
      kind: 'deviation',
      metrics: [d.metric],
      direction: d.direction,
      magnitude: d.modifiedZ,
      first_seen: d.date,
      last_seen: d.date,
      payload: d as unknown as Record<string, unknown>,
    });
  }

  for (const s of analysis.streams) {
    if (s.persistence && s.persistence.dates.length > 0) {
      const dates = [...s.persistence.dates].sort();
      rows.push({
        user_id: userId,
        kind: 'persistence',
        metrics: [s.persistence.metric],
        direction: s.persistence.direction,
        first_seen: dates[0],
        last_seen: dates[dates.length - 1],
        persistence: s.persistence.classification,
        payload: s.persistence as unknown as Record<string, unknown>,
      });
    }
  }

  for (const c of analysis.coOccurrences) {
    const dates = [...c.dates].sort();
    if (dates.length === 0) continue;
    rows.push({
      user_id: userId,
      kind: 'co_occurrence',
      metrics: c.metrics,
      direction: 'mixed',
      first_seen: dates[0],
      last_seen: dates[dates.length - 1],
      persistence: c.kind,
      payload: c as unknown as Record<string, unknown>,
    });
  }

  if (rows.length === 0) return { count: 0, problems: [] };

  let count = 0;
  const problems: string[] = [];
  for (const batch of chunks(rows)) {
    // The unique key is (user_id, kind, metrics, first_seen): the same finding
    // re-detected on the next launch updates rather than piling up.
    const { error } = await db.from('findings').upsert(batch, { onConflict: 'user_id,kind,metrics,first_seen' });
    if (error) problems.push(problem('findings', error));
    else count += batch.length;
  }
  return { count, problems };
}

/**
 * Cached interpretations: "cache the explanation, not the prompt". Only items
 * that passed the safety gate are stored as passed; a withheld item is stored
 * with its verdict so the gate's decision is auditable (FR-10, NFR-20).
 *
 * Explanations key on finding_id, so this runs after findings and re-reads the
 * ids the server assigned rather than guessing them.
 */
async function pushExplanations(
  db: Client,
  userId: string,
  interpretation: InterpretationReport,
  engineVersion: string,
): Promise<{ count: number; problems: string[] }> {
  const items = interpretation.items.filter((i) => i.kind !== 'no_findings');
  if (items.length === 0) return { count: 0, problems: [] };

  // Match interpretations to stored findings by the dates and metrics they
  // describe. An interpretation with no matching finding row is skipped rather
  // than attached to the wrong one.
  const { data: stored, error: readError } = await db
    .from('findings')
    .select('id, kind, metrics, first_seen')
    .eq('user_id', userId);

  if (readError) return { count: 0, problems: [problem('explanations/lookup', readError)] };

  const index = new Map<string, string>();
  for (const f of stored ?? []) {
    index.set(`${f.kind}|${[...f.metrics].sort().join(',')}|${f.first_seen}`, f.id);
  }

  type Insert = Database['public']['Tables']['explanations']['Insert'];
  const rows: Insert[] = [];
  const unmatched: string[] = [];

  /**
   * Matched through `derivedFrom`, which holds the actual engine objects this
   * interpretation explains. Rebuilding a key from the interpretation's own
   * prose fields would guess; derivedFrom is the link the engine already made.
   */
  const keyFor = (item: (typeof items)[number]): string | null => {
    const from = item.derivedFrom;
    if (from.coOccurrence && from.coOccurrence.dates.length) {
      const dates = [...from.coOccurrence.dates].sort();
      return `co_occurrence|${[...from.coOccurrence.metrics].sort().join(',')}|${dates[0]}`;
    }
    if (from.deviations.length) {
      // Earliest deviation, so the key matches the row written as first_seen.
      const d = [...from.deviations].sort((a, b) => a.date.localeCompare(b.date))[0];
      return `deviation|${d.metric}|${d.date}`;
    }
    if (from.persistence && from.persistence.dates.length) {
      const dates = [...from.persistence.dates].sort();
      return `persistence|${from.persistence.metric}|${dates[0]}`;
    }
    return null;
  };

  for (const item of items) {
    const key = keyFor(item);
    const id = key ? index.get(key) : undefined;
    if (!id) {
      // An interpretation with no stored finding is skipped, never attached to
      // the wrong one. Cases like insufficient_baseline legitimately have no
      // finding row at all.
      unmatched.push(item.id);
      continue;
    }
    rows.push({
      finding_id: id,
      user_id: userId,
      // The interpretation's own fields, verbatim. Nothing is rephrased here.
      text: item.whatChanged ?? item.understand,
      engine: 'deterministic',
      engine_version: engineVersion,
      gate_verdict: item.status === 'withheld' ? 'withheld' : 'passed',
      reference_ids: item.referenceIds,
    });
  }

  const problems = unmatched.length
    ? [`explanations: ${unmatched.length} interpretation(s) had no matching finding row`]
    : [];

  if (rows.length === 0) return { count: 0, problems };

  const { error } = await db.from('explanations').upsert(rows, { onConflict: 'finding_id' });
  if (error) problems.push(problem('explanations', error));
  return { count: error ? 0 : rows.length, problems };
}

/**
 * The one entry point. Call it after a successful live read, with the engine
 * results exactly as the pipeline produced them.
 *
 * It returns a report rather than throwing: the caller logs or shows it, and
 * the screens carry on from the in-memory result either way.
 */
export async function pushHealthData(args: {
  db: Client;
  userId: string;
  read: HealthReadReport;
  analysis: IntelligenceReport;
  interpretation: InterpretationReport | null;
  engineVersion?: string;
}): Promise<PushOutcome> {
  // Disabled: return before any database call, whatever the caller passes.
  if (!HEALTH_SYNC_ENABLED) return { ...empty(), problems: [HEALTH_SYNC_DISABLED_REASON] };
  const { db, userId, read, analysis, interpretation, engineVersion = '1' } = args;
  const out = empty();

  const readings: NormalizedReading[] = Object.values(read.metrics).flatMap((m) => m.readings ?? []);

  const r = await pushReadings(db, userId, readings);
  out.readings = r.count;
  out.problems.push(...r.problems);

  const d = await pushDailyMetrics(db, userId, analysis);
  out.dailyMetrics = d.count;
  out.problems.push(...d.problems);

  const b = await pushBaselines(db, userId, analysis);
  out.baselines = b.count;
  out.problems.push(...b.problems);

  const f = await pushFindings(db, userId, analysis);
  out.findings = f.count;
  out.problems.push(...f.problems);

  if (interpretation) {
    const e = await pushExplanations(db, userId, interpretation, engineVersion);
    out.explanations = e.count;
    out.problems.push(...e.problems);
  }

  // FR-23: record when this source last synced, so the UI can say so honestly.
  const { error } = await db.from('connections').upsert(
    {
      user_id: userId,
      provider: 'health_connect',
      status: 'connected',
      last_sync_at: new Date().toISOString(),
      last_error: out.problems.length ? out.problems[0].slice(0, 500) : null,
    },
    { onConflict: 'user_id,provider' },
  );
  if (error) out.problems.push(problem('connections', error));

  return out;
}
