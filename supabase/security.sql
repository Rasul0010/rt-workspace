-- RT Workspace: closes the weak places found on 2026-12-31. Safe to run more than once.
-- Put the code of the closed sections instead of __CODE__ by hand: it must never be in this (public) file.

-- 1. The code of «Бухгалтер» and «Бухгалтерия»: only its hash, nobody can read it, 10 wrong tries in 10 minutes and it waits.
create table if not exists public.section_codes (
  section text primary key check (section in ('accountant', 'delivery')),
  hash text not null, wrong int not null default 0, wrong_at timestamptz
);
alter table public.section_codes enable row level security;
revoke all on public.section_codes from anon, authenticated;
insert into public.section_codes (section, hash)
  select s, extensions.crypt('__CODE__', extensions.gen_salt('bf')) from unnest(array['accountant', 'delivery']) s on conflict do nothing;

create or replace function public.section_check(which text, code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare c public.section_codes;
begin
  if public.is_staff() is not true then raise exception 'not allowed'; end if;
  select * into c from public.section_codes where section = which for update;
  if c.section is null or (c.wrong >= 10 and c.wrong_at > now() - interval '10 minutes') then return false; end if;
  if extensions.crypt(coalesce(code, ''), c.hash) = c.hash then update public.section_codes set wrong = 0 where section = which; return true; end if;
  update public.section_codes set wrong = case when wrong_at > now() - interval '10 minutes' then wrong + 1 else 1 end, wrong_at = now() where section = which;
  return false;
end $$;
create or replace function public.section_set(which text, code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.app_role() is distinct from 'admin' or length(coalesce(code, '')) not between 4 and 72 then raise exception 'not allowed'; end if;
  update public.section_codes set hash = extensions.crypt(code, extensions.gen_salt('bf')), wrong = 0 where section = which;
end $$;
revoke all on function public.section_check(text, text), public.section_set(text, text) from public, anon;
grant execute on function public.section_check(text, text), public.section_set(text, text) to authenticated;

-- 2. The hourly and daily jobs show a key; the functions «push» and «dog» do nothing without it.
create table if not exists public.job_key (id int primary key default 1 check (id = 1), key text not null);
alter table public.job_key enable row level security;
revoke all on public.job_key from anon, authenticated;
grant select on public.job_key to service_role;
insert into public.job_key (key) values (encode(extensions.gen_random_bytes(32), 'hex')) on conflict do nothing;
select cron.alter_job(jobid, command := replace(command, 'jsonb_build_object(''Content-Type''', 'jsonb_build_object(''x-job-key'', (select key from public.job_key), ''Content-Type'''))
  from cron.job where jobname in ('rt-push', 'rt-dog', 'rt-dog-again', 'rt-dog-evening') and command not like '%x-job-key%';

-- 3. Without signing in nothing can be written, not only by the rules of the rows but by the rights too. (Reading stays: the rows are hidden, and the keep-alive check needs an answer.)
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke all on function public.admin_set_account(text, text, text), public.admin_remove_account(uuid), public.supplier_portal() from public, anon;
grant execute on function public.admin_set_account(text, text, text), public.admin_remove_account(uuid), public.supplier_portal() to authenticated;
notify pgrst, 'reload schema';
select 'Security ready' as status;

-- 4. LAST, only after the site with src/lib/mediaLinks.ts is published (the old one shows photos by open links):
-- update storage.buckets set public = false where id in ('invoice-photos', 'invoice-videos');
