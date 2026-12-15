-- Supplier payment ledger RPCs. DRAFT ONLY.
begin;

create or replace function public.pos_record_supplier_payment(
 p_supplier_id uuid,
 p_amount numeric,
 p_payment_method text,
 p_payment_date date,
 p_reference text,
 p_notes text
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $fn$
declare v_id uuid; v_supplier_name text;
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then
  raise exception 'Manager permission required' using errcode='42501';
 end if;
 if p_supplier_id is null or p_amount is null or p_amount<=0 or p_amount>1000000000 then
  raise exception 'Supplier and a positive payment amount are required';
 end if;
 if p_payment_method is null or p_payment_method not in ('cash','bank_transfer','card','cheque','other') then
  raise exception 'Invalid supplier payment method';
 end if;
 select name into v_supplier_name from public.suppliers where id=p_supplier_id for update;
 if not found then raise exception 'Supplier not found'; end if;
 insert into public.supplier_payment_entries
  (supplier_id,entry_type,payment_date,amount,payment_method,reference,notes,created_by)
 values
  (p_supplier_id,'payment',coalesce(p_payment_date,current_date),round(p_amount,2),
   p_payment_method,nullif(left(btrim(coalesce(p_reference,'')),150),''),
   nullif(left(btrim(coalesce(p_notes,'')),1000),''),(select auth.uid()))
 returning id into v_id;
 return jsonb_build_object('payment_id',v_id,'supplier_id',p_supplier_id,
   'supplier_name',v_supplier_name,'amount',round(p_amount,2),'payment_method',p_payment_method);
end;
$fn$;

create or replace function public.pos_reverse_supplier_payment(p_entry_id uuid,p_reason text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $fn$
declare v_entry public.supplier_payment_entries%rowtype; v_reversal uuid;
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then
  raise exception 'Manager permission required' using errcode='42501';
 end if;
 if p_entry_id is null or nullif(btrim(coalesce(p_reason,'')),'') is null then
  raise exception 'Payment and reversal reason are required';
 end if;
 select * into v_entry from public.supplier_payment_entries where id=p_entry_id for update;
 if not found or v_entry.entry_type<>'payment' then raise exception 'Original supplier payment not found'; end if;
 if exists(select 1 from public.supplier_payment_entries where reverses_entry_id=p_entry_id) then
  raise exception 'Supplier payment is already reversed';
 end if;
 insert into public.supplier_payment_entries
  (supplier_id,entry_type,payment_date,amount,payment_method,reference,notes,reverses_entry_id,created_by)
 values
  (v_entry.supplier_id,'reversal',current_date,v_entry.amount,v_entry.payment_method,
   v_entry.reference,left('Reversal: '||btrim(p_reason),1000),v_entry.id,(select auth.uid()))
 returning id into v_reversal;
 return jsonb_build_object('reversal_id',v_reversal,'reversed_entry_id',v_entry.id,
   'supplier_id',v_entry.supplier_id,'amount',v_entry.amount);
end;
$fn$;

create or replace function public.pos_get_supplier_ledger(p_supplier_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $fn$
declare
 v_supplier public.suppliers%rowtype;
 v_invoice_total numeric(14,2);
 v_payment_total numeric(14,2);
 v_payments jsonb;
 v_invoices jsonb;
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then
  raise exception 'Manager permission required' using errcode='42501';
 end if;
 select * into v_supplier from public.suppliers where id=p_supplier_id;
 if not found then raise exception 'Supplier not found'; end if;
 select coalesce(sum(invoice_total),0) into v_invoice_total
  from public.purchase_invoices where supplier_id=p_supplier_id and status='posted';
 select coalesce(sum(case when entry_type='payment' then amount else -amount end),0)
  into v_payment_total from public.supplier_payment_entries where supplier_id=p_supplier_id;
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',id,'entry_type',entry_type,'payment_date',payment_date,'amount',amount,
   'payment_method',payment_method,'reference',reference,'notes',notes,'created_at',created_at,
   'reverses_entry_id',reverses_entry_id
  ) order by payment_date desc,created_at desc),'[]'::jsonb)
  into v_payments from public.supplier_payment_entries where supplier_id=p_supplier_id;
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',id,'invoice_number',invoice_number,'invoice_date',invoice_date,'posted_at',posted_at,
   'invoice_total',invoice_total,'status',status
  ) order by posted_at desc),'[]'::jsonb)
  into v_invoices from public.purchase_invoices where supplier_id=p_supplier_id and status='posted';
 return jsonb_build_object(
   'supplier',jsonb_build_object('id',v_supplier.id,'name',v_supplier.name,'opening_balance',v_supplier.opening_balance),
   'opening_balance',v_supplier.opening_balance,
   'posted_invoice_total',round(v_invoice_total,2),
   'net_payments',round(v_payment_total,2),
   'outstanding_balance',round(v_supplier.opening_balance+v_invoice_total-v_payment_total,2),
   'payments',v_payments,'invoices',v_invoices
 );
end;
$fn$;

revoke all on function public.pos_record_supplier_payment(uuid,numeric,text,date,text,text) from public,anon;
revoke all on function public.pos_reverse_supplier_payment(uuid,text) from public,anon;
revoke all on function public.pos_get_supplier_ledger(uuid) from public,anon;
grant execute on function public.pos_record_supplier_payment(uuid,numeric,text,date,text,text) to authenticated;
grant execute on function public.pos_reverse_supplier_payment(uuid,text) to authenticated;
grant execute on function public.pos_get_supplier_ledger(uuid) to authenticated;


create or replace function public.pos_supplier_balances()
returns table(
 supplier_id uuid,
 supplier_name text,
 opening_balance numeric,
 posted_purchases numeric,
 net_payments numeric,
 outstanding_balance numeric
)
language plpgsql
stable
security definer
set search_path=''
as $fn$
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then
  raise exception 'Manager permission required' using errcode='42501';
 end if;
 return query
 select s.id,s.name,s.opening_balance,
   coalesce(i.total,0)::numeric,
   coalesce(p.net_paid,0)::numeric,
   (s.opening_balance+coalesce(i.total,0)-coalesce(p.net_paid,0))::numeric
 from public.suppliers s
 left join (
   select pi.supplier_id,sum(pi.invoice_total) total
   from public.purchase_invoices pi where pi.status='posted' group by pi.supplier_id
 ) i on i.supplier_id=s.id
 left join (
   select e.supplier_id,sum(case when e.entry_type='payment' then e.amount else -e.amount end) net_paid
   from public.supplier_payment_entries e group by e.supplier_id
 ) p on p.supplier_id=s.id
 order by s.name;
end;
$fn$;

create or replace function public.pos_supplier_ledger(p_supplier_id uuid)
returns table(
 id uuid,
 entry_type text,
 payment_date date,
 amount numeric,
 payment_method text,
 reference text,
 notes text,
 reverses_entry_id uuid,
 created_at timestamptz
)
language plpgsql
stable
security definer
set search_path=''
as $fn$
begin
 if (select auth.uid()) is null or not private.pos_can_manage() then
  raise exception 'Manager permission required' using errcode='42501';
 end if;
 if not exists(select 1 from public.suppliers where suppliers.id=p_supplier_id) then
  raise exception 'Supplier not found';
 end if;
 return query
 select e.id,e.entry_type,e.payment_date,e.amount,e.payment_method,e.reference,e.notes,e.reverses_entry_id,e.created_at
 from public.supplier_payment_entries e
 where e.supplier_id=p_supplier_id
 order by e.payment_date desc,e.created_at desc;
end;
$fn$;

revoke all on function public.pos_supplier_balances() from public,anon;
revoke all on function public.pos_supplier_ledger(uuid) from public,anon;
grant execute on function public.pos_supplier_balances() to authenticated;
grant execute on function public.pos_supplier_ledger(uuid) to authenticated;

commit;
