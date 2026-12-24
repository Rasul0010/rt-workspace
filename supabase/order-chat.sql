-- RT Workspace: chats of Джорджик inside an order, and his evening summary. Adds only new things,
-- changes nothing that exists. Safe to run more than once. Run watch-dog.sql before it.

create table if not exists public.dog_messages (
  id bigint generated always as identity primary key,
  proforma_id uuid not null references public.proformas(id) on delete cascade,
  chat int not null default 1,           -- several chats in one order, e.g. one per supplier
  role text not null check (role in ('user', 'assistant')),
  text text not null default '',
  data jsonb,                            -- {cards: proposed actions with their state, files: names}
  created_at timestamptz not null default now()
);
create index if not exists dog_messages_order on public.dog_messages (proforma_id, id);
alter table public.dog_messages enable row level security;
drop policy if exists "admin order chats" on public.dog_messages;
create policy "admin order chats" on public.dog_messages for all to authenticated
  using (public.is_staff() and public.app_role() = 'admin')
  with check (public.is_staff() and public.app_role() = 'admin' and exists (select 1 from public.proformas p where p.id = proforma_id and p.owner = 'admin'));
revoke all on public.dog_messages from anon;
revoke truncate on public.dog_messages from authenticated;

-- One evening summary a day, never before 18:55 Dubai, so nobody can send it again and again.
create table if not exists public.dog_evenings (day date primary key, sent_at timestamptz not null default now());
alter table public.dog_evenings enable row level security;
revoke all on public.dog_evenings from anon, authenticated;
create or replace function public.dog_evening_claim() returns date
language sql security definer set search_path = '' as $$
  insert into public.dog_evenings (day)
  select (now() at time zone 'Asia/Dubai')::date where (now() at time zone 'Asia/Dubai')::time >= '18:55'
  on conflict (day) do nothing returning day;
$$;
revoke all on function public.dog_evening_claim() from public, anon, authenticated;
grant execute on function public.dog_evening_claim() to service_role;

-- 19:00 Dubai (15:00 UTC); the public key is taken from the job «rt-push».
select cron.schedule('rt-dog-evening', '0 15 * * *', replace($job$
  select net.http_post(url := 'https://oehpxwvwqahdyejztkna.supabase.co/functions/v1/dog',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer __ANON_KEY__'), body := '{"action":"evening"}'::jsonb)
$job$, '__ANON_KEY__', (select substring(command from 'Bearer ([^'']+)') from cron.job where jobname = 'rt-push')));

select 'Order chat ready' as status, (select count(*) from cron.job where jobname = 'rt-dog-evening' and command like '%Bearer ey%') as evening_job;
