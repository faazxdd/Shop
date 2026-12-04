-- Explicit deny policy documents the intended no-client-access boundary.
create policy order_tracking_attempts_deny_client_access
on public.order_tracking_attempts
for all
to anon, authenticated
using (false)
with check (false);
