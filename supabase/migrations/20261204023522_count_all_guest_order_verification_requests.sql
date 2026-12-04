create schema if not exists private;

-- Count every guest-facing order verification request, not only failed lookups.
-- This closes the success-path bypass in the order tracking/review RPCs.
create or replace function private.rl_check_and_bump(p_misses integer)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_headers json;
  v_client text;
  v_bucket timestamptz;
  v_cur int;
  v_increment int := greatest(coalesce(p_misses, 0), 1);
begin
  begin
    v_headers := nullif(pg_catalog.current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;

  v_client := left(coalesce(
    v_headers ->> 'cf-connecting-ip',
    v_headers ->> 'x-real-ip',
    btrim(split_part(v_headers ->> 'x-forwarded-for', ',', 1)),
    'unknown'
  ), 100);
  if v_client = '' then v_client := 'unknown'; end if;

  v_bucket := to_timestamp(floor(extract(epoch from now()) / 600) * 600);

  select a.attempts into v_cur
  from public.order_tracking_attempts a
  where a.client_key = v_client and a.window_start = v_bucket;

  if coalesce(v_cur, 0) >= 60 then
    raise exception 'Too many requests. Please try again later.' using errcode = '54000';
  end if;

  insert into public.order_tracking_attempts as a (client_key, window_start, attempts)
  values (v_client, v_bucket, v_increment)
  on conflict (client_key, window_start)
  do update set attempts = a.attempts + v_increment;
end
$function$;

-- Apply the same per-IP limit to the main tracking RPC, including successful matches.
create or replace function public.track_orders(p_lookups jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_n int;
  v_result jsonb;
  v_distinct int;
  v_matched int;
  v_unmatched int;
begin
  if p_lookups is null or jsonb_typeof(p_lookups) <> 'array' then
    return '[]'::jsonb;
  end if;

  v_n := jsonb_array_length(p_lookups);
  if v_n = 0 then return '[]'::jsonb; end if;
  if v_n > 20 then raise exception 'Too many lookups' using errcode = '54000'; end if;

  perform private.rl_check_and_bump(1);

  v_result := (
    select coalesce(jsonb_agg(x.j order by x.created_at desc), '[]'::jsonb)
    from (
      select o.created_at,
             jsonb_build_object(
               'order_number', o.order_number,
               'created_at', o.created_at,
               'total', o.total,
               'status', o.status,
               'step', o.fulfillment_step,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object('name', i.product_name, 'qty', i.quantity) order by i.product_name)
                 from public.order_items i where i.order_id = o.id
               ), '[]'::jsonb)
             ) as j
      from (
        select distinct
               case when (l.value ->> 'n') ~ '^[0-9]{1,18}$' then (l.value ->> 'n')::bigint end as n,
               right(regexp_replace(coalesce(l.value ->> 'p', ''), '\\D', '', 'g'), 9) as p9,
               length(regexp_replace(coalesce(l.value ->> 'p', ''), '\\D', '', 'g')) as plen
        from jsonb_array_elements(p_lookups) l
      ) q
      join public.orders o
        on o.order_number = q.n
       and q.plen >= 7
       and right(regexp_replace(coalesce(o.customer_phone, ''), '\\D', '', 'g'), 9) = q.p9
      limit 20
    ) x
  );

  v_matched := jsonb_array_length(v_result);
  select count(*) into v_distinct
  from (
    select distinct l.value ->> 'n' as n,
           right(regexp_replace(coalesce(l.value ->> 'p', ''), '\\D', '', 'g'), 9) as p9
    from jsonb_array_elements(p_lookups) l
  ) d;
  v_unmatched := greatest(v_distinct - v_matched, 0);

  -- Failed attempts receive an additional increment; successful requests are counted above.
  if v_unmatched > 0 then
    insert into public.order_tracking_attempts as a (client_key, window_start, attempts)
    values (
      left(coalesce(
        nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip',
        nullif(current_setting('request.headers', true), '')::json ->> 'x-real-ip',
        btrim(split_part(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ',', 1)),
        'unknown'
      ), 100),
      to_timestamp(floor(extract(epoch from now()) / 600) * 600),
      v_unmatched
    )
    on conflict (client_key, window_start)
    do update set attempts = a.attempts + v_unmatched;
  end if;

  if random() < 0.02 then
    delete from public.order_tracking_attempts
    where window_start < now() - interval '1 day';
  end if;

  return v_result;
end
$function$;

-- This table is internal rate-limit state; clients must never read or write it directly.
revoke all on table public.order_tracking_attempts from anon, authenticated;
