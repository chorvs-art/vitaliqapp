/**
 * Types for the Supabase schema in supabase/migrations/.
 *
 * Hand-written on purpose: `supabase gen types typescript` needs a live project
 * or a local Docker stack, and this machine has neither yet. Once the project
 * exists, regenerate with
 *
 *   npx supabase gen types typescript --project-id <ref> > src/lib/database.types.ts
 *
 * and delete this notice. Until then, treat this file as the contract the
 * migrations promise - if you change a migration, change this too.
 */
import type { HealthMetricKey } from '@/health/health-data.types';
// Taken from the engine so the schema and the engine can never drift apart.
import type { BaselineStatus as EngineBaselineStatus } from '@/health/intelligence/types';

/** Mirrors the public.metric_key domain, which uses the app's own metric keys. */
export type MetricKey = HealthMetricKey;

export type { EngineBaselineStatus as BaselineStatus };
export type FindingKind = 'deviation' | 'co_occurrence' | 'persistence' | 'no_findings';
export type NotificationKind = 'health_change' | 'morning_summary' | 'family' | 'system';
export type Provider =
  | 'health_connect'
  | 'healthkit'
  | 'fitbit'
  | 'garmin'
  | 'oura'
  | 'vitaliq_watch'
  | 'pedometer'
  | 'google_health';

type Timestamptz = string;
type DateOnly = string;

export type Database = {
  public: {
    Tables: {
      profiles: {
        Relationships: [];
        Row: {
          id: string;
          email: string | null;
          timezone: string;
          locale: string;
          units: 'metric' | 'imperial';
          created_at: Timestamptz;
          updated_at: Timestamptz;
        };
        Insert: never;
        Update: Partial<Pick<Database['public']['Tables']['profiles']['Row'], 'timezone' | 'locale' | 'units' | 'email'>>;
      };
      preferences: {
        Relationships: [];
        Row: {
          user_id: string;
          appearance: 'light' | 'dark' | 'system';
          language: string;
          onboarded: boolean;
          exam_mode: boolean;
          morning_summary: boolean;
          research: boolean;
          family_monitoring: boolean;
          updated_at: Timestamptz;
        };
        Insert: { user_id: string } & Partial<Omit<Database['public']['Tables']['preferences']['Row'], 'user_id' | 'updated_at'>>;
        Update: Partial<Omit<Database['public']['Tables']['preferences']['Row'], 'user_id' | 'updated_at'>>;
      };
      connections: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          provider: Provider;
          scopes: string[];
          status: 'connected' | 'revoked' | 'error';
          last_sync_at: Timestamptz | null;
          last_error: string | null;
          created_at: Timestamptz;
          updated_at: Timestamptz;
        };
        Insert: {
          user_id: string;
          provider: Provider;
          scopes?: string[];
          status?: 'connected' | 'revoked' | 'error';
          last_sync_at?: Timestamptz | null;
          last_error?: string | null;
        };
        Update: Partial<{
          scopes: string[];
          status: 'connected' | 'revoked' | 'error';
          last_sync_at: Timestamptz | null;
          last_error: string | null;
        }>;
      };
      readings: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          metric: MetricKey;
          value: number | null;
          unit: string;
          measured_at: Timestamptz;
          started_at: Timestamptz | null;
          source: string;
          device: string | null;
          provenance: 'wearable' | 'manual' | 'unknown' | 'phone';
          quality: 'ok' | 'implausible' | 'synthetic' | 'manual' | 'off_wrist';
          external_id: string | null;
          created_at: Timestamptz;
        };
        Insert: {
          user_id: string;
          metric: MetricKey;
          value: number | null;
          unit: string;
          measured_at: Timestamptz;
          started_at?: Timestamptz | null;
          source: string;
          device?: string | null;
          provenance?: 'wearable' | 'manual' | 'unknown' | 'phone';
          quality?: 'ok' | 'implausible' | 'synthetic' | 'manual' | 'off_wrist';
          external_id?: string | null;
        };
        // No update path: a measurement is a fact (see 0002_health_data.sql).
        Update: never;
      };
      daily_metrics: {
        Relationships: [];
        Row: {
          user_id: string;
          metric: MetricKey;
          day: DateOnly;
          value: number | null;
          unit: string;
          sample_count: number;
          quality: string;
          updated_at: Timestamptz;
        };
        Insert: {
          user_id: string;
          metric: MetricKey;
          day: DateOnly;
          value: number | null;
          unit: string;
          sample_count?: number;
          quality?: string;
        };
        Update: Partial<{ value: number | null; sample_count: number; quality: string }>;
      };
      baselines: {
        Relationships: [];
        Row: {
          user_id: string;
          stream_id: string;
          metric: MetricKey;
          basis: string;
          unit: string;
          status: EngineBaselineStatus;
          median: number | null;
          mad: number | null;
          valid_days: number;
          required_days: number;
          window_start: DateOnly | null;
          window_end: DateOnly | null;
          reason: string | null;
          computed_at: Timestamptz;
        };
        Insert: {
          user_id: string;
          stream_id: string;
          metric: MetricKey;
          basis: string;
          unit: string;
          status: EngineBaselineStatus;
          median?: number | null;
          mad?: number | null;
          valid_days?: number;
          required_days: number;
          window_start?: DateOnly | null;
          window_end?: DateOnly | null;
          reason?: string | null;
          computed_at?: Timestamptz;
        };
        Update: Partial<Omit<Database['public']['Tables']['baselines']['Insert'], 'user_id' | 'stream_id'>>;
      };
      findings: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          kind: FindingKind;
          metrics: MetricKey[];
          direction: 'above' | 'below' | 'mixed' | null;
          magnitude: number | null;
          first_seen: DateOnly;
          last_seen: DateOnly;
          persistence: string | null;
          payload: Record<string, unknown>;
          created_at: Timestamptz;
          /** 0014: which engine wrote it ('mobile_median_mad' or 'server_mean_sd_42d'). */
          engine: string;
        };
        Insert: {
          user_id: string;
          kind: FindingKind;
          metrics?: MetricKey[];
          direction?: 'above' | 'below' | 'mixed' | null;
          magnitude?: number | null;
          first_seen: DateOnly;
          last_seen: DateOnly;
          persistence?: string | null;
          payload?: Record<string, unknown>;
        };
        Update: Partial<{ last_seen: DateOnly; magnitude: number | null; persistence: string | null; payload: Record<string, unknown> }>;
      };
      explanations: {
        Relationships: [];
        Row: {
          finding_id: string;
          user_id: string;
          text: string;
          engine: string;
          engine_version: string;
          prompt_version: string | null;
          gate_verdict: 'passed' | 'withheld';
          reference_ids: string[];
          created_at: Timestamptz;
        };
        Insert: {
          finding_id: string;
          user_id: string;
          text: string;
          engine?: string;
          engine_version: string;
          prompt_version?: string | null;
          gate_verdict: 'passed' | 'withheld';
          reference_ids?: string[];
        };
        Update: never;
      };
      shares: {
        Relationships: [];
        Row: {
          id: string;
          owner_id: string;
          viewer_id: string;
          metrics: MetricKey[];
          granted_at: Timestamptz;
          revoked_at: Timestamptz | null;
        };
        // Created only by redeem_invite(); see 0003_sharing.sql.
        Insert: never;
        Update: Partial<{ metrics: MetricKey[]; revoked_at: Timestamptz | null }>;
      };
      invites: {
        Relationships: [];
        Row: {
          code: string;
          owner_id: string;
          metrics: MetricKey[];
          label: string | null;
          created_at: Timestamptz;
          expires_at: Timestamptz;
          used_at: Timestamptz | null;
          used_by: string | null;
          revoked_at: Timestamptz | null;
        };
        Insert: never;
        Update: never;
      };
      audit_log: {
        Relationships: [];
        Row: {
          id: number;
          actor_id: string | null;
          subject_id: string | null;
          action: string;
          detail: Record<string, unknown>;
          at: Timestamptz;
        };
        Insert: never;
        Update: never;
      };
      notifications: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          finding_id: string | null;
          kind: NotificationKind;
          title: string;
          body: string;
          created_at: Timestamptz;
          sent_at: Timestamptz | null;
          read_at: Timestamptz | null;
          delivery: 'pending' | 'sent' | 'failed' | 'skipped';
          delivery_error: string | null;
        };
        Insert: never;
        Update: { read_at?: Timestamptz | null };
      };
      /** 0017: one row per consent grant. Clients insert and set withdrawn_at only. */
      source_consents: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          provider: 'health_connect' | 'healthkit' | 'fitbit' | 'garmin' | 'oura' | 'google_health';
          metrics: MetricKey[];
          purpose_version: string;
          granted_at: Timestamptz;
          withdrawn_at: Timestamptz | null;
        };
        Insert: {
          user_id: string;
          provider: 'health_connect' | 'healthkit' | 'fitbit' | 'garmin' | 'oura' | 'google_health';
          metrics: MetricKey[];
          purpose_version: string;
        };
        Update: { withdrawn_at: Timestamptz };
      };
      /** 0014: per-stream daily values written by the server worker. Read-only for clients. */
      daily_stream_metrics: {
        Relationships: [];
        Row: {
          user_id: string;
          series_id: string;
          stream_key: string;
          metric: MetricKey;
          basis: string;
          day: DateOnly;
          value: number;
          unit: string;
          sample_count: number;
          computed_at: Timestamptz;
        };
        Insert: never;
        Update: never;
      };
      /** 0014: one row per nightly run. Read-only for clients. */
      processing_runs: {
        Relationships: [];
        Row: {
          user_id: string;
          run_day: DateOnly;
          status: 'succeeded' | 'failed';
          engine_version: string;
          findings_count: number;
          gaps_count: number;
          error_code: string | null;
          started_at: Timestamptz;
          finished_at: Timestamptz;
        };
        Insert: never;
        Update: never;
      };
      push_tokens: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          token: string;
          platform: 'ios' | 'android' | 'web';
          created_at: Timestamptz;
          last_seen: Timestamptz;
        };
        Insert: { user_id: string; token: string; platform: 'ios' | 'android' | 'web'; last_seen?: Timestamptz };
        Update: Partial<{ last_seen: Timestamptz }>;
      };
      subscriptions: {
        Relationships: [];
        Row: {
          user_id: string;
          plan: 'free' | 'plus' | 'institutional';
          period: 'monthly' | 'yearly' | null;
          status: 'active' | 'past_due' | 'cancelled' | 'trialing';
          renews_at: Timestamptz | null;
          updated_at: Timestamptz;
        };
        Insert: never;
        Update: never;
      };
      deletion_requests: {
        Relationships: [];
        Row: {
          user_id: string;
          requested_at: Timestamptz;
          purge_after: Timestamptz;
          cancelled_at: Timestamptz | null;
        };
        Insert: never;
        Update: never;
      };
      kb_chunks: {
        Relationships: [];
        Row: {
          id: string;
          source_ref: string;
          title: string;
          text: string;
          url: string | null;
          created_at: Timestamptz;
        };
        Insert: never;
        Update: never;
      };
    };
    Functions: {
      issue_invite: {
        Args: { p_metrics: MetricKey[]; p_label?: string | null; p_ttl?: string };
        Returns: { code: string; expires_at: Timestamptz }[];
      };
      // 0013: expected failures are a status, not an error, so failed attempts persist.
      redeem_invite: {
        Args: { p_code: string };
        Returns: {
          status: 'redeemed' | 'invalid' | 'rate_limited';
          owner_id: string | null;
          metrics: MetricKey[] | null;
        }[];
      };
      revoke_invite: { Args: { p_code: string }; Returns: undefined };
      revoke_share: { Args: { p_share_id: string }; Returns: undefined };
      /** 0019: a family member's per-stream daily values; audited, granted metrics only. */
      get_shared_stream_metrics: {
        Args: { p_owner: string; p_from?: DateOnly; p_to?: DateOnly };
        Returns: {
          metric: MetricKey;
          basis: string;
          stream_no: number;
          provenance: string;
          day: DateOnly;
          value: number;
          unit: string;
        }[];
      };
      get_shared_daily_metrics: {
        Args: { p_owner: string; p_from?: DateOnly; p_to?: DateOnly };
        Returns: { metric: MetricKey; day: DateOnly; value: number | null; unit: string }[];
      };
      enqueue_notification: {
        Args: { p_kind: NotificationKind; p_title: string; p_body: string; p_finding_id?: string | null };
        Returns: string;
      };
      request_account_deletion: { Args: Record<string, never>; Returns: Timestamptz };
      cancel_account_deletion: { Args: Record<string, never>; Returns: undefined };
    };
    Views: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
