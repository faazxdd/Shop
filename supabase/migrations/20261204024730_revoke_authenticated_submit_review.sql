-- submit_review is invoked from reviews.js with the publishable/anon key,
-- not with the customer's persisted Supabase session. Keep the explicit anon grant
-- and remove the unnecessary authenticated execution path.
revoke execute on function public.submit_review(bigint,text,uuid,integer,text,text[]) from authenticated;
