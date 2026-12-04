-- The public storefront does not call is_admin(). RLS policies and admin RPCs
-- execute it as authenticated users; anonymous callers have no reason to invoke it.
-- Keep authenticated EXECUTE so admin checks in RLS and protected RPCs continue working.
revoke execute on function public.is_admin() from anon;
