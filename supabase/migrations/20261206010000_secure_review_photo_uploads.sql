begin;

-- Anonymous clients must not be able to write directly to the public review bucket.
-- The review-photo Edge Function performs order/product verification and uses a
-- server-only Storage key for uploads. Existing product-image policies are untouched.
drop policy if exists "review photos upload" on storage.objects;

-- Track guest uploads by order/product so one verified purchase cannot be used
-- to flood the public bucket. Only the security-definer RPC can touch this table.
create table if not exists private.review_photo_upload_limits (
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid not null,
  window_start timestamptz not null,
  attempts integer not null check (attempts between 1 and 3),
  primary key (order_id, product_id)
);
alter table private.review_photo_upload_limits enable row level security;
revoke all on table private.review_photo_upload_limits from public, anon, authenticated;

create or replace function public.authorize_review_photo_upload(
  p_order_number bigint,
  p_phone text,
  p_product_id uuid
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_order public.orders%rowtype;
  v_digits text;
  v_bucket timestamptz;
  v_attempts integer;
begin
  perform private.rl_check_and_bump(0);
  if p_order_number is null or p_product_id is null then return null; end if;
  v_digits := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(v_digits) < 7 then return null; end if;

  select * into v_order
  from public.orders o
  where o.order_number = p_order_number
    and right(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
  for share;

  if not found or v_order.status <> 'completed' then return null; end if;
  if not exists (
    select 1 from public.order_items i
    where i.order_id = v_order.id and i.product_id = p_product_id
  ) then return null; end if;
  if exists (
    select 1 from public.reviews r
    where r.order_id = v_order.id and r.product_id = p_product_id
  ) then return null; end if;

  v_bucket := to_timestamp(floor(extract(epoch from now()) / 600) * 600);
  insert into private.review_photo_upload_limits as a
    (order_id, product_id, window_start, attempts)
  values (v_order.id, p_product_id, v_bucket, 1)
  on conflict (order_id, product_id)
  do update set
    window_start = excluded.window_start,
    attempts = case
      when a.window_start = excluded.window_start then a.attempts + 1
      else 1
    end
  where a.window_start <> excluded.window_start or a.attempts < 3
  returning attempts into v_attempts;

  if not found then return null; end if;
  return v_order.id;
end
$function$;

revoke execute on function public.authorize_review_photo_upload(bigint,text,uuid) from public, authenticated;
grant execute on function public.authorize_review_photo_upload(bigint,text,uuid) to anon;

create or replace function public.submit_review(
  p_order_number bigint,
  p_phone text,
  p_product_id uuid,
  p_rating integer,
  p_comment text,
  p_photos text[] default '{}'::text[]
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_order public.orders%rowtype;
  v_digits text;
  v_comment text;
  v_name text;
  v_photos text[];
  v_p text;
begin
  perform private.rl_check_and_bump(0);
  v_digits := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_comment := btrim(coalesce(p_comment, ''));
  v_photos := coalesce(p_photos, '{}');

  if length(v_digits) < 7 then
    return jsonb_build_object('ok', false, 'error', 'invalid_phone');
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    return jsonb_build_object('ok', false, 'error', 'invalid_rating');
  end if;
  if length(v_comment) < 3 or length(v_comment) > 500 then
    return jsonb_build_object('ok', false, 'error', 'invalid_comment');
  end if;
  if cardinality(v_photos) > 3 then
    return jsonb_build_object('ok', false, 'error', 'too_many_photos');
  end if;

  select * into v_order
  from public.orders o
  where o.order_number = p_order_number
    and right(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9);

  if not found then
    perform private.rl_check_and_bump(1);
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;
  if v_order.status <> 'completed' then
    return jsonb_build_object('ok', false, 'error', 'order_not_completed');
  end if;

  select i.product_name into v_name
  from public.order_items i
  where i.order_id = v_order.id and i.product_id = p_product_id
  limit 1;
  if v_name is null then
    return jsonb_build_object('ok', false, 'error', 'product_not_in_order');
  end if;

  -- Every attached image must have been uploaded under this exact order/product
  -- namespace by the server endpoint, and the Storage object must exist.
  foreach v_p in array v_photos loop
    if v_p !~ (
      '^' || v_order.id::text || '/' || p_product_id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    ) then
      return jsonb_build_object('ok', false, 'error', 'invalid_photo');
    end if;
    if not exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'review-photos'
        and o.name = v_p
        and o.metadata ->> 'mimetype' = 'image/jpeg'
    ) then
      return jsonb_build_object('ok', false, 'error', 'invalid_photo');
    end if;
  end loop;

  begin
    insert into public.reviews (
      order_id, product_id, product_name, display_name, rating, comment, photos
    )
    values (
      v_order.id, p_product_id, v_name,
      split_part(btrim(v_order.customer_name), ' ', 1),
      p_rating, v_comment, v_photos
    );
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'already_reviewed');
  end;

  return jsonb_build_object('ok', true);
end
$function$;

-- The RPC is intentionally public for legacy guest orders, but only the
-- verified server-uploaded object paths above can be attached to a review.
revoke execute on function public.submit_review(bigint,text,uuid,integer,text,text[]) from public, authenticated;
grant execute on function public.submit_review(bigint,text,uuid,integer,text,text[]) to anon;

commit;
