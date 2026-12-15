-- FZ POS billing/session schema extension. DRAFT ONLY.
-- Depends on 20261215000000_fz_pos_foundation_draft.sql.
begin;

alter table public.pos_sales
  add column if not exists register_session_id uuid references public.pos_register_sessions(id) on delete restrict,
  add column if not exists request_fingerprint text,
  add column if not exists change_given numeric(12,2) not null default 0 check (change_given>=0);

alter table public.pos_sale_items
  add column if not exists vat_rate_snapshot numeric(5,2) not null default 0
    check (vat_rate_snapshot between 0 and 100);

create unique index if not exists pos_register_sessions_one_open_per_cashier_uidx
  on public.pos_register_sessions(cashier_id)
  where status='open';

create table if not exists public.pos_shop_settings (
  id smallint primary key default 1 check (id=1),
  vat_enabled boolean not null default false,
  vat_rate numeric(5,2) check (vat_rate between 0 and 100),
  prices_include_vat boolean not null default false,
  cashier_max_discount_percent numeric(5,2) not null default 0
    check (cashier_max_discount_percent between 0 and 100),
  receipt_footer text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (not vat_enabled or vat_rate is not null)
);

insert into public.pos_shop_settings(id,vat_enabled,vat_rate,prices_include_vat,cashier_max_discount_percent)
values (1,false,null,false,0)
on conflict (id) do nothing;

alter table public.pos_shop_settings enable row level security;

drop policy if exists pos_shop_settings_manager_read on public.pos_shop_settings;
create policy pos_shop_settings_manager_read on public.pos_shop_settings
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role in ('manager','cashier'))
);

-- Replace separate admin and cashier policies with one role-aware read policy per table.
drop policy if exists pos_register_sessions_admin_read on public.pos_register_sessions;
drop policy if exists pos_register_sessions_cashier_self_read on public.pos_register_sessions;
drop policy if exists pos_register_sessions_pos_read on public.pos_register_sessions;
create policy pos_register_sessions_pos_read on public.pos_register_sessions
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff ps where ps.user_id=(select auth.uid()) and ps.active and ps.staff_role='manager')
  or cashier_id=(select auth.uid())
);

drop policy if exists pos_sales_admin_read on public.pos_sales;
drop policy if exists pos_sales_cashier_self_read on public.pos_sales;
drop policy if exists pos_sales_pos_read on public.pos_sales;
create policy pos_sales_pos_read on public.pos_sales
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff ps where ps.user_id=(select auth.uid()) and ps.active and ps.staff_role='manager')
  or cashier_id=(select auth.uid())
);

drop policy if exists pos_sale_items_admin_read on public.pos_sale_items;
drop policy if exists pos_sale_items_cashier_self_read on public.pos_sale_items;
drop policy if exists pos_sale_items_pos_read on public.pos_sale_items;
create policy pos_sale_items_pos_read on public.pos_sale_items
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff ps where ps.user_id=(select auth.uid()) and ps.active and ps.staff_role='manager')
  or exists(select 1 from public.pos_sales s where s.id=sale_id and s.cashier_id=(select auth.uid()))
);

drop policy if exists pos_payments_admin_read on public.pos_payments;
drop policy if exists pos_payments_cashier_self_read on public.pos_payments;
drop policy if exists pos_payments_pos_read on public.pos_payments;
create policy pos_payments_pos_read on public.pos_payments
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff ps where ps.user_id=(select auth.uid()) and ps.active and ps.staff_role='manager')
  or exists(select 1 from public.pos_sales s where s.id=sale_id and s.cashier_id=(select auth.uid()))
);

commit;
