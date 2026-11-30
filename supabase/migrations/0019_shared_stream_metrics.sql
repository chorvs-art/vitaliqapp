-- VITALIQ 0019 - family sharing of the server's per-stream daily values (FR-16, NFR-12, NFR-14)
--
-- get_shared_stream_metrics() is the viewer's path to a family member's daily values from
-- daily_stream_metrics (0014). Like get_shared_daily_metrics (0003), which stays as it is:
--
-- * the share is re-checked on every call, so a revoke or a narrowed metric list applies at once;
-- * only the metrics granted in the share are returned;
-- * every successful read writes an audit_log entry in the same transaction (NFR-12), which the
--   owner can see; a refused call writes nothing and returns nothing.
--
-- Data minimisation: the viewer gets a per-metric stream number and the stream's provenance
-- ('wearable' / 'unknown'), not the origin app, device maker or model in the stream key. Streams
-- are still never merged. The window is capped at 90 days.

create or replace function public.get_shared_stream_metrics(
  p_owner uuid,
  p_from  date default (current_date - 29),
  p_to    date default current_date
)
returns table (
  metric     public.metric_key,
  basis      text,
  stream_no  integer,
  provenance text,
  day        date,
  value      double precision,
  unit       text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor   uuid := auth.uid();
  v_metrics public.metric_key[];
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 90 then
    raise exception 'window must be 1 to 91 days';
  end if;

  select s.metrics into v_metrics
  from public.shares s
  where s.owner_id = p_owner
    and s.viewer_id = v_actor
    and s.revoked_at is null;

  if v_metrics is null or cardinality(v_metrics) = 0 then
    raise exception 'no active share';
  end if;

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_actor, p_owner, 'shared.stream_metrics.read',
          jsonb_build_object('from', p_from, 'to', p_to, 'metrics', v_metrics));

  return query
    select d.metric,
           d.basis,
           dense_rank() over (partition by d.metric, d.basis order by d.series_id)::integer,
           split_part(d.stream_key, '|', 3),
           d.day,
           d.value,
           d.unit
    from public.daily_stream_metrics d
    where d.user_id = p_owner
      and d.metric = any (v_metrics)
      and d.day between p_from and p_to
    order by d.metric, d.basis, 3, d.day;
end;
$fn$;

revoke all on function public.get_shared_stream_metrics(uuid, date, date) from public, anon;
grant execute on function public.get_shared_stream_metrics(uuid, date, date) to authenticated;
