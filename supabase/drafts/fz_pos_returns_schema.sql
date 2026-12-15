-- POS full-sale void/refund provenance schema. DRAFT ONLY.
begin;

create table if not exists public.pos_sale_item_batches (
  id uuid primary key default gen_random_uuid(),
  sale_item_id uuid not null references public.pos_sale_items(id) on delete restrict,
  batch_id uuid references public.inventory_batches(id) on delete restrict,
  quantity integer not null check (quantity>0),
  unit_cost numeric(12,2) not null check (unit_cost>=0),
  source text not null check (source in ('fifo','legacy')),
  created_at timestamptz not null default now(),
  check ((source='fifo' and batch_id is not null) or (source='legacy' and batch_id is null))
);

create index if not exists pos_sale_item_batches_item_idx
  on public.pos_sale_item_batches(sale_item_id);

create table if not exists public.pos_refunds (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pos_sales(id) on delete restrict,
  refund_method text not null check (refund_method in ('cash','card','other')),
  amount numeric(12,2) not null check (amount>0),
  reference text,
  reason text not null,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

alter table public.pos_sale_item_batches enable row level security;
alter table public.pos_refunds enable row level security;

drop policy if exists pos_sale_item_batches_manager_read on public.pos_sale_item_batches;
create policy pos_sale_item_batches_manager_read on public.pos_sale_item_batches
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
  or exists(select 1 from public.pos_sale_items i join public.pos_sales s on s.id=i.sale_id
             where i.id=sale_item_id and s.cashier_id=(select auth.uid()))
);

drop policy if exists pos_refunds_manager_read on public.pos_refunds;
create policy pos_refunds_manager_read on public.pos_refunds
for select to authenticated
using (
  (select public.is_admin())
  or exists(select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager')
  or exists(select 1 from public.pos_sales s where s.id=sale_id and s.cashier_id=(select auth.uid()))
);

commit;
