-- FZ POS staff management RPCs. Draft only; depends on foundation + private.pos_can_manage.
begin;

grant execute on function private.pos_can_manage() to authenticated;

drop policy if exists pos_staff_manager_read on public.pos_staff;
create policy pos_staff_manager_read on public.pos_staff
for select to authenticated
using (
  (select public.is_admin())
  or (select private.pos_can_manage())
);

create or replace function public.pos_list_staff()
returns table(
  user_id uuid,
  email text,
  display_name text,
  staff_role text,
  active boolean,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $fn$
begin
  if (select auth.uid()) is null or not private.pos_can_manage() then
    raise exception 'Manager permission required' using errcode='42501';
  end if;
  return query
  select s.user_id,u.email::text,s.display_name,s.staff_role,s.active,s.created_at,s.updated_at
    from public.pos_staff s
    join auth.users u on u.id=s.user_id
   order by s.created_at desc;
end;
$fn$;

create or replace function public.pos_assign_staff(
  p_email text,
  p_staff_role text,
  p_display_name text,
  p_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_user_id uuid;
  v_profile_role text;
begin
  if (select auth.uid()) is null or not (select public.is_admin()) then
    raise exception 'Admin permission required' using errcode='42501';
  end if;
  if nullif(btrim(coalesce(p_email,'')),'') is null or length(p_email)>254 then
    raise exception 'A valid account email is required';
  end if;
  if p_staff_role is null or p_staff_role not in ('manager','cashier') or p_active is null then
    raise exception 'Staff role and active state are required';
  end if;
  select id into v_user_id from auth.users where lower(email)=lower(btrim(p_email)) limit 1;
  if not found then raise exception 'No Supabase Auth user found for this email. Invite/create the account first.'; end if;
  select role into v_profile_role from public.profiles where id=v_user_id;
  if v_profile_role='admin' then raise exception 'Admin accounts cannot be assigned as cashier or manager'; end if;

  insert into public.pos_staff(user_id,staff_role,active,display_name,created_by)
  values(v_user_id,p_staff_role,p_active,nullif(left(btrim(coalesce(p_display_name,'')),120),''),(select auth.uid()))
  on conflict(user_id) do update
    set staff_role=excluded.staff_role,
        active=excluded.active,
        display_name=excluded.display_name,
        updated_at=now();

  return jsonb_build_object('user_id',v_user_id,'email',lower(btrim(p_email)),
    'staff_role',p_staff_role,'active',p_active);
end;
$fn$;

revoke all on function public.pos_list_staff() from public,anon;
revoke all on function public.pos_assign_staff(text,text,text,boolean) from public,anon;
grant execute on function public.pos_list_staff() to authenticated;
grant execute on function public.pos_assign_staff(text,text,text,boolean) to authenticated;

commit;
