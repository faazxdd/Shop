-- FZ POS supplier payment ledger. DRAFT ONLY; apply after foundation + GRN schema.
begin;
create table if not exists public.supplier_payment_entries (
 id uuid primary key default gen_random_uuid(),
 supplier_id uuid not null references public.suppliers(id) on delete restrict,
 entry_type text not null check(entry_type in ('payment','reversal')),
 payment_date date not null default current_date,
 amount numeric(12,2) not null check(amount>0),
 payment_method text not null check(payment_method in ('cash','bank_transfer','card','cheque','other')),
 reference text,
 notes text,
 reverses_entry_id uuid unique references public.supplier_payment_entries(id) on delete restrict,
 created_by uuid not null references auth.users(id) on delete restrict,
 created_at timestamptz not null default now(),
 check((entry_type='payment' and reverses_entry_id is null) or (entry_type='reversal' and reverses_entry_id is not null))
);
drop trigger if exists supplier_payment_entries_append_only on public.supplier_payment_entries;
create trigger supplier_payment_entries_append_only before update or delete on public.supplier_payment_entries
for each row execute function private.pos_block_audit_mutation();

create index if not exists supplier_payment_entries_supplier_date_idx on public.supplier_payment_entries(supplier_id,payment_date desc,created_at desc);
alter table public.supplier_payment_entries enable row level security;
drop policy if exists supplier_payment_entries_manager_read on public.supplier_payment_entries;
create policy supplier_payment_entries_manager_read on public.supplier_payment_entries for select to authenticated
using ((select public.is_admin()) or exists(select 1 from public.pos_staff s where s.user_id=(select auth.uid()) and s.active and s.staff_role='manager'));
commit;
