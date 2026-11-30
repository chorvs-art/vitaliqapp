-- VITALIQ 0011 - make sure no stream-merging unique key survives on readings
--
-- Forward-only. Drops at most plain indexes that exactly reproduce the old
-- 0002 key; drops no table, constraint or row.
--
-- 0007 removes the old key with `drop index if exists public.readings_dedup_idx`.
-- If the hosted project carries the same key under another name (created by
-- hand, renamed, or added as a UNIQUE constraint), that statement succeeds and
-- the old key keeps enforcing one row per (user, metric, source, instant),
-- which merges devices, apps and skin locations. 0007 may already have been
-- applied somewhere, so it is not edited; this migration closes the gap.
--
-- It inspects the catalog, not names. A "merging key" is any UNIQUE index on
-- public.readings or on one of its partitions whose key columns are all drawn
-- from (user_id, metric, source, measured_at): such a key ignores device,
-- origin and stream, whatever it is called.
--
--   * Exactly those four columns (any order), plain index, no predicate, no
--     expression, not backing a constraint: the index is dropped. This is what
--     0007 intended; dropping an index loses no data. A partition index that is
--     attached to a parent index is left to the parent's drop.
--   * Anything else - a UNIQUE/PRIMARY KEY constraint, a partial or expression
--     index, or a key on fewer of those columns: the migration raises and
--     changes nothing. Those need a human decision (a constraint may be
--     referenced by foreign keys; a partial key may be deliberate).
--
-- Finally it verifies the 0007 replacement: a valid, non-partial UNIQUE index on
-- public.readings with key exactly (user_id, fingerprint, measured_at).

do $chk$
declare
  v_old  text[] := array['measured_at', 'metric', 'source', 'user_id'];
  r      record;
  v_drop text[] := '{}';
  v_bad  text[] := '{}';
  v_ok   int;
  v_name text;
begin
  if to_regclass('public.readings') is null then
    raise exception '0011: public.readings does not exist';
  end if;

  for r in
    select
      i.indexrelid,
      i.indexrelid::regclass::text as index_name,
      i.indrelid::regclass::text   as table_name,
      i.indrelid = 'public.readings'::regclass as on_parent,
      i.indpred is not null       as partial,
      i.indexprs is not null      as has_expressions,
      con.contype                 as constraint_type,
      exists (select 1 from pg_inherits h where h.inhrelid = i.indexrelid) as attached,
      array(
        select a.attname::text
        from unnest(i.indkey) with ordinality as k(attnum, ord)
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
        where k.ord <= i.indnkeyatts and k.attnum <> 0
        order by a.attname
      ) as key_columns
    from pg_index i
    left join pg_constraint con on con.conindid = i.indexrelid and con.contype in ('p', 'u', 'x')
    where i.indisunique
      and (
        i.indrelid = 'public.readings'::regclass
        or i.indrelid in (select inhrelid from pg_inherits where inhparent = 'public.readings'::regclass)
      )
  loop
    -- Not a merging key unless every plain key column comes from the old key.
    -- An expression-only key (no plain columns) cannot be judged and counts as
    -- needing review below.
    continue when not (r.key_columns <@ v_old);

    if r.key_columns = v_old
       and not r.partial and not r.has_expressions and r.constraint_type is null then
      if r.on_parent or not r.attached then
        v_drop := v_drop || r.index_name;
      end if;
    else
      v_bad := v_bad || format('%s on %s (key %s%s%s%s)', r.index_name, r.table_name, r.key_columns,
        case when r.partial then ', partial' else '' end,
        case when r.has_expressions then ', expressions' else '' end,
        case when r.constraint_type is not null then ', backs constraint type ' || r.constraint_type::text else '' end);
    end if;
  end loop;

  if cardinality(v_bad) > 0 then
    raise exception '0011: unique key(s) on readings would merge streams and need manual review: %', v_bad
      using hint = 'Nothing was changed. Inspect them with: select indexrelid::regclass, pg_get_indexdef(indexrelid) from pg_index where indrelid = ''public.readings''::regclass;';
  end if;

  foreach v_name in array v_drop loop
    raise notice '0011: dropping stream-merging unique index %', v_name;
    execute format('drop index %s', v_name);
  end loop;

  -- The replacement key from 0007 must exist exactly as intended.
  select count(*) into v_ok
  from pg_index i
  where i.indrelid = 'public.readings'::regclass
    and i.indisunique and i.indisvalid
    and i.indpred is null and i.indexprs is null
    and i.indnkeyatts = 3
    and array(
      select a.attname::text
      from unnest(i.indkey) with ordinality as k(attnum, ord)
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
      where k.ord <= i.indnkeyatts
      order by k.ord
    ) = array['user_id', 'fingerprint', 'measured_at'];

  if v_ok <> 1 then
    raise exception '0011: expected exactly one valid unique index on readings (user_id, fingerprint, measured_at), found %', v_ok
      using hint = 'Apply 0007 first. The API''s ON CONFLICT clause depends on this index.';
  end if;
end;
$chk$;
