-- FZ POS purchase invoice + multi-GRN schema extension
-- DRAFT ONLY. Apply to staging after reviewing the foundation migration.

begin;

create table if not exists public.purchase_grns (
  id uuid primary key default gen_random_uuid(),
  purchase_invoice_id uuid not null references public.purchase_invoices(id) on delete restrict,
  grn_number bigint generated always as identity unique,
  received_date date not null default current_date,
  is_final_delivery boolean not null default false,
  supplier_delivery_reference text,
  status text not null default 'draft' check (status in ('draft','verified','posted','cancelled')),
  verification_status text not null default 'pending' check (verification_status in ('pending','matched','variance','approved','rejected')),
  verification_notes text,
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  posted_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.purchase_grns drop constraint if exists purchase_grns_status_check;
alter table public.purchase_grns add constraint purchase_grns_status_check check(status in ('draft','verified','posted','cancelled','reversed'));

alter table public.inventory_batches add column if not exists purchase_grn_id uuid references public.purchase_grns(id) on delete restrict;
create index if not exists inventory_batches_grn_idx on public.inventory_batches(purchase_grn_id) where purchase_grn_id is not null;

create table if not exists public.purchase_grn_lines (
  id uuid primary key default gen_random_uuid(),
  grn_id uuid not null references public.purchase_grns(id) on delete restrict,
  purchase_invoice_line_id uuid not null references public.purchase_invoice_lines(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity_received integer not null check (quantity_received > 0 and quantity_received <= 1000000),
  unit_cost_received numeric(12,2) not null check (unit_cost_received >= 0),
  vat_rate_received numeric(5,2) not null check (vat_rate_received between 0 and 100),
  created_at timestamptz not null default now(),
  unique (grn_id,purchase_invoice_line_id)
);

create table if not exists public.purchase_invoice_events (
  id uuid primary key default gen_random_uuid(),
  purchase_invoice_id uuid not null references public.purchase_invoices(id) on delete restrict,
  event_type text not null check (event_type in ('created','edited','grn_created','grn_verified','grn_posted','cancelled','grn_reversed')),
  event_data jsonb not null default '{}'::jsonb,
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Case/whitespace-insensitive duplicate protection also closes concurrent insert races.
create unique index if not exists purchase_invoices_supplier_normalized_number_uidx
  on public.purchase_invoices(
    supplier_id,
    lower(regexp_replace(btrim(invoice_number),'[[:space:]]+','','g'))
  )
  where status <> 'cancelled';

alter table public.purchase_invoice_events drop constraint if exists purchase_invoice_events_event_type_check;
alter table public.purchase_invoice_events add constraint purchase_invoice_events_event_type_check
  check (event_type in ('created','edited','grn_created','grn_verified','grn_posted','cancelled','grn_reversed'));

create index if not exists purchase_grns_invoice_idx
  on public.purchase_grns(purchase_invoice_id,created_at);
create index if not exists purchase_grn_lines_invoice_line_idx
  on public.purchase_grn_lines(purchase_invoice_line_id);
create index if not exists purchase_invoice_events_invoice_idx
  on public.purchase_invoice_events(purchase_invoice_id,created_at desc);

alter table public.purchase_grns enable row level security;
alter table public.purchase_grn_lines enable row level security;
alter table public.purchase_invoice_events enable row level security;

drop policy if exists purchase_grns_admin_read on public.purchase_grns;
create policy purchase_grns_admin_read on public.purchase_grns
for select to authenticated
using (
  (select public.is_admin())
  or exists (select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
);

drop policy if exists purchase_grn_lines_admin_read on public.purchase_grn_lines;
create policy purchase_grn_lines_admin_read on public.purchase_grn_lines
for select to authenticated
using (
  (select public.is_admin())
  or exists (select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
);

drop policy if exists purchase_invoice_events_admin_read on public.purchase_invoice_events;
create policy purchase_invoice_events_admin_read on public.purchase_invoice_events
for select to authenticated
using (
  (select public.is_admin())
  or exists (select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
);

-- Append-only audit history. Operational changes happen only through RPCs.
create or replace function private.pos_block_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'POS audit history is append-only' using errcode='42501';
end;
$$;

drop trigger if exists purchase_invoice_events_append_only on public.purchase_invoice_events;
create trigger purchase_invoice_events_append_only
before update or delete on public.purchase_invoice_events
for each row execute function private.pos_block_audit_mutation();

commit;
