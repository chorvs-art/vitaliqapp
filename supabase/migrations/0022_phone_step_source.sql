-- VITALIQ 0022 - the phone's own step counter as a steps-only source
--
-- Why: Health Connect counts steps from the phone's own step sensor and writes them under a
-- system DataOrigin (the legacy platform package `android`, or from the June 2026 update a
-- device-specific synthetic package name). The System Map accepts the phone pedometer as a
-- steps source. Until now such readings could only be stored as `unknown`.
--
-- What: one new provenance value, `phone`.
--   * The phone app labels a reading `phone` only after an exact origin match with the value the
--     system reports for this device (HealthConnectManager.getCurrentDeviceDataSource), or the
--     legacy `android` origin. The API (app/domain/readings.py, supports_phone_claim) refuses a
--     `phone` claim on any metric but steps and any origin that cannot be a phone source.
--   * This migration makes the same rule hold in the table: `phone` rows must be steps. It is
--     the last line of defence; nothing here re-labels existing rows.
--   * `phone` is never `wearable`; the wearable rules are unchanged.
--
-- Safety: forward-only, no data changes. Existing rows are only `wearable`, `manual` or
-- `unknown`, so the rebuilt checks validate. The constraints live on the partitioned parent and
-- therefore apply to every monthly partition, present and future.

-- 1. Allowed provenance values (0002 inline check, named by PostgreSQL).
alter table public.readings drop constraint readings_provenance_check;
alter table public.readings
  add constraint readings_provenance_check
  check (provenance in ('wearable', 'manual', 'unknown', 'phone'));

-- 2. Phone-origin rows are steps only.
alter table public.readings
  add constraint readings_phone_steps_only
  check (provenance <> 'phone' or metric = 'steps');

-- 3. API-written rows (0007): `phone` joins the provenance values automatic ingestion may store.
alter table public.readings drop constraint readings_ingest_complete;
alter table public.readings
  add constraint readings_ingest_complete check (
    ingest_schema is null
    or (
      stream_key is not null
      and fingerprint is not null and octet_length(fingerprint) = 32
      and batch_id is not null
      and detail is not null
      and provenance in ('wearable', 'unknown', 'phone')
      and quality = 'unassessed'
    )
  );
