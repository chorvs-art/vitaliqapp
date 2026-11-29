/**
 * Structured interpretation results. They point at the Task 03 objects they explain (Baseline,
 * Deviation, Persistence, CoOccurrence) instead of copying their numbers, so every
 * interpretation can be traced to a genuine engine output.
 */
import type { HealthMetricKey } from '../health-data.types';
import type {
  Baseline,
  CoOccurrence,
  DateKey,
  Deviation,
  Direction,
  MeasurementBasis,
  Persistence,
  StreamProvenance,
} from '../intelligence/types';
import type { EvidenceStatement } from './metric-context';
import type { ReferenceId } from './references';

export type InterpretationKind = 'deviation' | 'co_occurrence' | 'baseline_status' | 'descriptive' | 'no_findings';

export type DataQualityCode =
  | 'unknown_provenance'
  | 'unknown_device'
  | 'aggregate_source'
  | 'synthetic_excluded'
  | 'manual_excluded'
  | 'records_excluded'
  | 'permission_unavailable'
  | 'missing_observations'
  | 'timezone_fallback'
  | 'incomplete_history'
  | 'truncated_read'
  | 'no_eligible_data';

export type DataQualityWarning = { code: DataQualityCode; metric: HealthMetricKey | null; message: string };

export type SourceContext = {
  provenance: StreamProvenance;
  /** Readable provenance. Unknown stays "unknown"; it is never shown as a confirmed wearable. */
  provenanceLabel: string;
  origins: string[];
  device: string;
  location: string | null;
};

export type Interpretation = {
  id: string;
  kind: InterpretationKind;
  /** ok, or withheld when the safety check rejected the generated text. */
  status: 'ok' | 'withheld';
  withheldReason: string | null;
  title: string;
  summary: string;
  metrics: HealthMetricKey[];
  basis: MeasurementBasis | null;
  /** What VITALIQ observed, in the recorded measurement. */
  whatChanged: string | null;
  /** What the statistical engine calculated: values, baseline, score. */
  comparison: string | null;
  /** Why it is shown (or why no score exists). */
  whyShown: string | null;
  /** What can and cannot be concluded. */
  understand: string;
  direction: Direction | null;
  persistenceText: string | null;
  dates: DateKey[];
  sources: SourceContext[];
  /** External literature, each statement tied to a reference. */
  scientificContext: EvidenceStatement[];
  /** VITALIQ's own limitations, separate from literature. */
  limitations: string[];
  dataQuality: DataQualityWarning[];
  referenceIds: ReferenceId[];
  /** The Task 03 outputs this interpretation explains. */
  derivedFrom: {
    streamIds: string[];
    baseline: Baseline | null;
    deviations: Deviation[];
    persistence: Persistence | null;
    coOccurrence: CoOccurrence | null;
  };
};

export type SafetyViolation = { interpretationId: string; ruleId: string; excerpt: string };

export type InterpretationReport = {
  today: DateKey;
  items: Interpretation[];
  /** Warnings that are not tied to one stream: exclusions, permissions, missing metrics. */
  dataQuality: DataQualityWarning[];
  generalNotes: readonly string[];
  /** Every violation found; affected interpretations are withheld. */
  safety: { checked: number; violations: SafetyViolation[] };
};
