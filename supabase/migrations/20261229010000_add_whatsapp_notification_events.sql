-- WhatsApp delivery deduplication state. Contains no customer PII.
create table if not exists public.whatsapp_notification_events (
  event_key text primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  event_type text not null check (event_type in ('order_placed','shipped','delivered')),
  status text not null default 'pending' check (status in ('pending','sent','failed')),
  provider_message_id text,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.whatsapp_notification_events enable row level security;
revoke all on table public.whatsapp_notification_events from public, anon, authenticated;
grant all on table public.whatsapp_notification_events to service_role;
create index if not exists whatsapp_notification_events_order_id_idx
  on public.whatsapp_notification_events(order_id, created_at desc);
