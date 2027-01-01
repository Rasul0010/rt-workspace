-- RT Workspace: the owner can switch the account of the bookkeeper off and on («Настройки»).
-- Off: he has no role, so he cannot get in and the base gives him nothing. No payout, ID or sum is deleted. Run after payouts.sql; safe to run more than once.
begin;
alter table public.app_users add column if not exists off boolean not null default false;

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.app_users where user_id = auth.uid() and not off
$$;
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('admin', 'assistant') from public.app_users where user_id = auth.uid() and not off), false)
$$;
-- Who am I? The very first sign-in becomes admin. An account that is switched off gets no answer.
create or replace function public.my_account()
returns table (role text, supplier_name text, email text)
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  if not exists (select 1 from public.app_users) then
    insert into public.app_users (user_id, email, role)
    select id, coalesce(u.email, ''), 'admin' from auth.users u where u.id = auth.uid();
  end if;
  return query select a.role, a.supplier_name, a.email from public.app_users a where a.user_id = auth.uid() and not a.off;
end $$;

-- Only the bookkeeper can be switched off, never an owner.
create or replace function public.payer_switch(works boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if public.app_role() is distinct from 'admin' then raise exception 'not allowed'; end if;
  if works is null then raise exception 'on or off'; end if;
  update public.app_users a set off = not works where a.role = 'payer';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'no account'; end if;
  return n;
end $$;
revoke all on function public.payer_switch(boolean) from public, anon;
grant execute on function public.payer_switch(boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
