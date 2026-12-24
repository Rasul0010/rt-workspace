-- RT Workspace: one Джорджик on all devices (what was discussed, hidden and learned).
-- Adds a new table and a job for important notifications, changes nothing that exists. Safe to run more than once.
create table if not exists public.dog_state (
  owner text not null default 'admin' check (owner = 'admin'),
  key text not null check (key in ('told', 'hidden', 'learned', 'story', 'month', 'week', 'work', 'sent')),
  value jsonb not null check (pg_column_size(value) < 200000),
  updated_at timestamptz not null default now(),
  primary key (owner, key)
);
alter table public.dog_state enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'dog_state') then
    create policy "admin state" on public.dog_state for all to authenticated
      using (public.is_staff() and public.app_role() = 'admin')
      with check (public.is_staff() and public.app_role() = 'admin' and owner = 'admin');
  end if;
end $$;
revoke all on public.dog_state from anon;
revoke truncate on public.dog_state from authenticated;
-- «Important now»: between 08:00 and 22:00 Dubai he looks twice an hour, and what is new and urgent comes as a
-- notification. The claim lets it run at most once in 20 minutes, so nobody can call it again and again.
insert into public.dog_state (owner, key, value, updated_at) values ('admin', 'sent', '{}', '2000-01-01') on conflict (owner, key) do nothing;
create or replace function public.dog_watch_claim() returns jsonb
language sql security definer set search_path = '' as $$
  update public.dog_state set updated_at = now()
  where owner = 'admin' and key = 'sent' and updated_at < now() - interval '20 minutes'
    and (now() at time zone 'Asia/Dubai')::time between '08:00' and '22:00'
  returning value;
$$;
revoke all on function public.dog_watch_claim() from public, anon, authenticated;
grant execute on function public.dog_watch_claim() to service_role;

-- 08:10 … 21:40 Dubai; the public key is taken from the job «rt-push».
select cron.schedule('rt-dog-watch', '10,40 4-17 * * *', replace($job$
  select net.http_post(url := 'https://oehpxwvwqahdyejztkna.supabase.co/functions/v1/dog',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer __ANON_KEY__'), body := '{"action":"watch"}'::jsonb)
$job$, '__ANON_KEY__', (select substring(command from 'Bearer ([^'']+)') from cron.job where jobname = 'rt-push')));

select 'State ready' as status, count(*) as kept, (select count(*) from cron.job where jobname = 'rt-dog-watch' and command like '%Bearer ey%') as watch_job from public.dog_state;
