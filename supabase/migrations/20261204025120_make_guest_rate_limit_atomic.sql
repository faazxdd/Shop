-- Make the per-IP request ceiling atomic under concurrent requests.
-- The previous read-then-upsert sequence allowed parallel requests to pass the
-- threshold check before any of them incremented the counter.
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

  insert into public.order_tracking_attempts as a (client_key, window_start, attempts)
  values (v_client, v_bucket, v_increment)
  on conflict (client_key, window_start)
  do update set attempts = a.attempts + excluded.attempts
  where a.attempts + excluded.attempts <= 60
  returning attempts into v_cur;

  if not found then
    raise exception 'Too many requests. Please try again later.' using errcode = '54000';
  end if;
end
$function$;
