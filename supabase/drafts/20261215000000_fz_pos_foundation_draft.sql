-- FZ POS foundation migration (DRAFT ONLY — DO NOT APPLY YET)
-- Target: existing FZ Cart Supabase project.
-- Additive design: existing products.quantity/reserved_quantity remain the stock source of truth.
-- Requires full backup + explicit production approval + review/test before execution.

begin;

-- POS availability is independent of storefront publication/archive status.
alter table public.products
  add column if not exists barcode text,
  add column if not exists pos_enabled boolean not null default true;

create unique index if not exists products_barcode_unique
  on public.products (barcode) where barcode is not null and btrim(barcode) <> '';

alter table public.suppliers
  add column if not exists company_name text,
  add column if not exists contact_person text,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists address text,
  add column if not exists vat_trn text,
  add column if not exists opening_balance numeric(12,2) not null default 0
    check (opening_balance >= 0);

create table if not exists public.pos_staff (
  user_id uuid primary key references auth.users(id) on delete restrict,
  staff_role text not null check (staff_role in ('manager','cashier')),
  active boolean not null default true,
  display_name text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.purchase_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  invoice_number text not null,
  invoice_date date not null,
  received_date date,
  currency text not null default 'AED' check (currency='AED'),
  subtotal numeric(12,2) not null default 0 check (subtotal>=0),
  vat_total numeric(12,2) not null default 0 check (vat_total>=0),
  invoice_total numeric(12,2) not null default 0 check (invoice_total>=0),
  status text not null default 'draft' check (status in ('draft','received','verified','posted','cancelled')),
  verification_status text not null default 'pending' check (verification_status in ('pending','matched','variance','approved','rejected')),
  verification_notes text,
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  posted_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (supplier_id, invoice_number)
);

create table if not exists public.purchase_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.purchase_invoices(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  barcode_snapshot text,
  product_name_snapshot text not null,
  quantity_ordered integer not null check (quantity_ordered > 0),
  quantity_received integer not null default 0 check (quantity_received >= 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  vat_rate numeric(5,2) not null default 0 check (vat_rate between 0 and 100),
  line_subtotal numeric(12,2) not null check (line_subtotal >= 0),
  line_vat numeric(12,2) not null default 0 check (line_vat >= 0),
  created_at timestamptz not null default now(),
  check (quantity_received <= quantity_ordered)
);

-- Each posted receipt creates a cost/age layer. FIFO is used for ageing and COGS allocation.
create table if not exists public.inventory_batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  purchase_invoice_id uuid not null references public.purchase_invoices(id) on delete restrict,
  purchase_invoice_line_id uuid not null references public.purchase_invoice_lines(id) on delete restrict,
  grn_posted_at timestamptz not null default now(),
  received_quantity integer not null check (received_quantity > 0),
  remaining_quantity integer not null check (remaining_quantity >= 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  created_at timestamptz not null default now(),
  check (remaining_quantity <= received_quantity)
);

create index if not exists inventory_batches_fifo_idx
  on public.inventory_batches(product_id, grn_posted_at, id)
  where remaining_quantity > 0;

create table if not exists public.pos_stock_outs (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  reason text not null check (reason in ('damaged','expired','missing','internal_use','supplier_return','other')),
  notes text,
  status text not null default 'posted' check (status='posted'),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.pos_sales (
  id uuid primary key default gen_random_uuid(),
  receipt_number bigint generated always as identity unique,
  cashier_id uuid not null references auth.users(id) on delete restrict,
  customer_name text,
  customer_phone text,
  subtotal numeric(12,2) not null check (subtotal>=0),
  discount_total numeric(12,2) not null default 0 check (discount_total>=0),
  vat_total numeric(12,2) not null default 0 check (vat_total>=0),
  grand_total numeric(12,2) not null check (grand_total>=0),
  status text not null default 'completed' check (status in ('completed','voided','partially_returned','returned')),
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  voided_by uuid references auth.users(id) on delete set null,
  voided_at timestamptz,
  void_reason text
);

create table if not exists public.pos_sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pos_sales(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  product_name_snapshot text not null,
  barcode_snapshot text,
  quantity integer not null check (quantity>0),
  unit_price numeric(12,2) not null check (unit_price>=0),
  unit_cost_snapshot numeric(12,2) not null check (unit_cost_snapshot>=0),
  discount_amount numeric(12,2) not null default 0 check (discount_amount>=0),
  vat_amount numeric(12,2) not null default 0 check (vat_amount>=0),
  line_total numeric(12,2) not null check (line_total>=0)
);

create table if not exists public.pos_payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pos_sales(id) on delete restrict,
  payment_method text not null check (payment_method in ('cash','card','other')),
  amount numeric(12,2) not null check (amount>0),
  reference text,
  created_at timestamptz not null default now()
);

create table if not exists public.pos_register_sessions (
  id uuid primary key default gen_random_uuid(),
  cashier_id uuid not null references auth.users(id) on delete restrict,
  opening_cash numeric(12,2) not null check (opening_cash>=0),
  closing_cash numeric(12,2),
  expected_cash numeric(12,2),
  cash_difference numeric(12,2),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  status text not null default 'open' check (status in ('open','closed'))
);

-- Extend the existing append-only movement ledger's accepted movement types.
alter table public.inventory_movements
  drop constraint if exists inventory_movements_movement_type_check;
alter table public.inventory_movements
  add constraint inventory_movements_movement_type_check
  check (movement_type in ('in','out','adjust','reserve','release','sale','purchase','pos_sale','stock_out','return','reversal'));

-- Staff access is private to the authenticated user and administrators.
alter table public.pos_staff enable row level security;
alter table public.purchase_invoices enable row level security;
alter table public.purchase_invoice_lines enable row level security;
alter table public.inventory_batches enable row level security;
alter table public.pos_stock_outs enable row level security;
alter table public.pos_sales enable row level security;
alter table public.pos_sale_items enable row level security;
alter table public.pos_payments enable row level security;
alter table public.pos_register_sessions enable row level security;

drop policy if exists pos_staff_self_or_admin_read on public.pos_staff;
create policy pos_staff_self_or_admin_read on public.pos_staff
for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

-- No direct client writes: all operational writes are intended through reviewed SECURITY DEFINER RPCs.
-- Admin read access for records; staff-specific read policies can be added after role model review.
do $$
declare t text;
begin
  foreach t in array array['purchase_invoices','purchase_invoice_lines','inventory_batches','pos_stock_outs'] loop
    execute format('drop policy if exists %I on public.%I', t||'_admin_read', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select public.is_admin()) or exists (select 1 from public.pos_staff s where s.user_id = (select auth.uid()) and s.active and s.staff_role = ''manager''))',
      t||'_admin_read', t
    );
  end loop;
end $$;

-- POS managers may read the catalogue and supplier master for purchasing.
-- Writes remain restricted to admin-controlled product/supplier workflows and RPCs.
-- Consolidate admin + manager read access into one SELECT policy, while keeping
-- admin-only write policies separate. This avoids permissive-policy overlap.
drop policy if exists products_admin_all on public.products;
drop policy if exists products_pos_manager_read on public.products;
drop policy if exists products_admin_manager_read on public.products;
create policy products_admin_manager_read on public.products
for select to authenticated
using (
  (select public.is_admin())
  or exists (select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
);
create policy products_admin_insert on public.products for insert to authenticated
with check ((select public.is_admin()));
create policy products_admin_update on public.products for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));
create policy products_admin_delete on public.products for delete to authenticated
using ((select public.is_admin()));

drop policy if exists suppliers_admin_all on public.suppliers;
drop policy if exists suppliers_pos_manager_read on public.suppliers;
drop policy if exists suppliers_admin_manager_read on public.suppliers;
create policy suppliers_admin_manager_read on public.suppliers
for select to authenticated
using (
  (select public.is_admin())
  or exists (select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
);
create policy suppliers_admin_insert on public.suppliers for insert to authenticated
with check ((select public.is_admin()));
create policy suppliers_admin_update on public.suppliers for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));
create policy suppliers_admin_delete on public.suppliers for delete to authenticated
using ((select public.is_admin()));

-- One read policy for admins and managers on the append-only stock movement ledger.
drop policy if exists movements_admin_read on public.inventory_movements;
drop policy if exists inventory_movements_pos_manager_read on public.inventory_movements;
drop policy if exists inventory_movements_admin_manager_read on public.inventory_movements;
create policy inventory_movements_admin_manager_read on public.inventory_movements
for select to authenticated
using (
  (select public.is_admin())
  or exists (select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
);

-- Explicitly no INSERT/UPDATE/DELETE policies for client roles on financial/inventory tables.
-- RPCs for GRN posting, stock out, POS sale, returns, and shift close are a separate reviewed phase.

commit;
