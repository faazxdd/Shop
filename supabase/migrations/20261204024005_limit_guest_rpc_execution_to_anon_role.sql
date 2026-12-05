-- These guest-facing browser RPCs use the public key explicitly.
-- Authenticated customers use the anon-key REST calls for these features; they do not
-- need a second execution path through the authenticated database role.
do $$
declare
  v_signature text;
begin
  foreach v_signature in array array[
    'public.order_review_items(bigint,text)',
    'public.order_shipments(bigint,text)',
    'public.product_sold_counts(uuid[])',
    'public.product_stats(uuid[])',
    'public.public_reviews(uuid)',
    'public.submit_review(bigint,text,uuid,integer,text[])'
  ] loop
    if to_regprocedure(v_signature) is not null then
      execute format('revoke execute on function %s from authenticated', v_signature);
    end if;
  end loop;
end
$$;
