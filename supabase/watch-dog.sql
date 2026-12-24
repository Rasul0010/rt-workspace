-- RT Workspace: daily walk of the watch dog (Edge Function «dog»). Adds only new things,
-- changes nothing that exists. Safe to run more than once. Deploy the function first, and run
-- push-notifications.sql before it.

create table if not exists public.dog_reports (
  day date primary key,                 -- Dubai day
  findings int,
  ai jsonb,                             -- {summary, push, advice[]} or null
  error text,
  tries int not null default 1,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  notified_at timestamptz
);
alter table public.dog_reports enable row level security;
drop policy if exists "admin reads dog reports" on public.dog_reports;
create policy "admin reads dog reports" on public.dog_reports for select to authenticated
  using (public.is_staff() and public.app_role() = 'admin');
revoke all on public.dog_reports from anon;
revoke insert, update, delete, truncate on public.dog_reports from authenticated;

-- One walk a day. Up to 3 tries while there is no advice yet, so nobody can run up the AI bill.
create or replace function public.dog_claim()
returns table (day date, notified boolean)
language sql security definer set search_path = '' as $$
  insert into public.dog_reports as r (day)
  select (now() at time zone 'Asia/Dubai')::date where (now() at time zone 'Asia/Dubai')::time >= '08:40' -- never at night
  on conflict (day) do update set tries = r.tries + 1, started_at = now()
    where r.ai is null and r.tries < 3 and r.started_at < now() - interval '3 minutes'
  returning r.day, r.notified_at is not null;
$$;
revoke all on function public.dog_claim() from public, anon, authenticated;
grant execute on function public.dog_claim() to service_role;

-- Every day at 8:45 Dubai (04:45 UTC), and once more at 9:15 if the first try gave no advice.
-- The public key of the site is taken from the job «rt-push» (push-notifications.sql).
select cron.schedule(j.name, j.at, replace($job$
  select net.http_post(url := 'https://oehpxwvwqahdyejztkna.supabase.co/functions/v1/dog',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer __ANON_KEY__'), body := '{"action":"run"}'::jsonb)
$job$, '__ANON_KEY__', (select substring(command from 'Bearer ([^'']+)') from cron.job where jobname = 'rt-push')))
from (values ('rt-dog', '45 4 * * *'), ('rt-dog-again', '15 5 * * *')) j(name, at);

select 'Watch dog ready' as status;
