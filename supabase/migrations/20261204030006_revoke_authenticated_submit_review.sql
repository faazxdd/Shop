-- submit_review is invoked from reviews.js with the publishable/anon key,
-- not with the customer's persisted Supabase session. Keep the explicit anon grant.
-- Revoke both PUBLIC inheritance and the direct authenticated grant.
revoke execute on function public.submit_review(bigint,text,uuid,integer,text,text[]) from public, authenticated;
grant execute on function public.submit_review(bigint,text,uuid,integer,text,text[]) to anon;
