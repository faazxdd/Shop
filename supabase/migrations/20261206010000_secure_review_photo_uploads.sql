begin;

-- Anonymous clients must not be able to write directly to the public review bucket.
-- The review-photo Edge Function performs order/product verification and uses a
-- server-only Storage key for uploads. Existing product-image policies are untouched.
drop policy if exists "review photos upload" on storage.objects;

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
      '^' || v_order.order_number::text || '/' || p_product_id::text ||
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
