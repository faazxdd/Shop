begin;

-- The Edge Function calls this RPC using its server-only Supabase secret.
-- Customers must not be able to call the authorization oracle directly.
revoke execute on function public.authorize_review_photo_upload(bigint,text,uuid)
  from public, anon, authenticated;
grant execute on function public.authorize_review_photo_upload(bigint,text,uuid)
  to service_role;

commit;
