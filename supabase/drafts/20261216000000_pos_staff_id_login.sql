begin;

alter table public.pos_staff
  add column if not exists staff_code text;

create unique index if not exists pos_staff_staff_code_uidx
  on public.pos_staff (staff_code)
  where staff_code is not null;

alter table public.pos_staff
  drop constraint if exists pos_staff_staff_code_format;
alter table public.pos_staff
  add constraint pos_staff_staff_code_format
  check (staff_code is null or staff_code ~ '^[0-9]{4,12}$');

create table if not exists public.pos_staff_admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete restrict,
  staff_user_id uuid references auth.users(id) on delete set null,
  staff_code text not null,
  staff_role text not null check (staff_role in ('manager','cashier')),
  action text not null check (action in ('created','activated','deactivated','password_reset')),
  created_at timestamptz not null default now()
);
alter table public.pos_staff_admin_audit enable row level security;
revoke all on public.pos_staff_admin_audit from public, anon, authenticated;

create or replace function public.pos_list_staff_with_id()
returns table(
  user_id uuid,
  staff_code text,
  display_name text,
  staff_role text,
  active boolean,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if (select auth.uid()) is null or not public.private.pos_can_manage() then
    raise exception 'Admin or manager access required' using errcode='42501';
  end if;
  return query
    select s.user_id,s.staff_code,s.display_name,s.staff_role,s.active,s.created_at,s.updated_at
    from public.pos_staff s
    order by s.created_at desc;
end;
$fn$;

revoke all on function public.pos_list_staff_with_id() from public, anon;
grant execute on function public.pos_list_staff_with_id() to authenticated;

commit;