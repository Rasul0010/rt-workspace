-- RT Workspace: app push notifications (phone / laptop). Runs inside Supabase, 24/7.
-- Every hour the job asks the «push» Edge Function to send what is due:
--  • «Напомнить» date on a request (from 9:00 Dubai that day, once a day until moved/removed;
--    text by column; Confirmed stops once «Оплата от клиента» is ticked)
--  • «Бухгалтер» → «Кто даст» with a «Срок» (from 9:00 that day, once a day until «Оплатил»)
-- Safe to run more than once. After it run supplier-reminders.sql again: it adds «Поставщики → Оплата» to the functions here.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Devices that switched notifications on («Включить уведомления»)
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  p256dh text not null,
  auth text not null,
  device text,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists "own devices" on public.push_subscriptions;
create policy "own devices" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.push_subscriptions from anon;

-- Server-only: signing keys (made by the function itself) and what was sent today
create table if not exists public.push_keys (id int primary key check (id = 1), public_key text not null, private_key text not null);
create table if not exists public.push_sent (k text primary key, day date not null);
alter table public.push_keys enable row level security;
alter table public.push_sent enable row level security;
revoke all on public.push_keys, public.push_sent from anon, authenticated;

create or replace function public.push_try_jsonb(t text)
returns jsonb language plpgsql immutable set search_path = '' as $$
begin return t::jsonb; exception when others then return null; end $$;

-- History of what was sent (bell in the app). Staff see their own section's items.
create table if not exists public.push_log (
  id bigint generated always as identity primary key,
  k text not null,
  kind text not null,            -- 'request' | 'debt' | 'test'
  target text,                   -- request id, or accountant entry id[:child index]
  owner text not null default 'admin',
  title text not null,
  body text not null default '',
  devices int not null default 0,
  sent_at timestamptz not null default now()
);
create index if not exists push_log_sent_at on public.push_log (sent_at desc);
alter table public.push_log enable row level security;
drop policy if exists "staff read own section" on public.push_log;
create policy "staff read own section" on public.push_log for select to authenticated
  using (public.is_staff() and owner = public.app_role());
revoke insert, update, delete on public.push_log from anon, authenticated;

-- Every pending reminder (any date). One place for the texts.
drop function if exists public.push_due_items();
create or replace function public.push_items()
returns table (k text, kind text, target text, owner text, title text, body text, due date)
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Dubai')::date;
begin
  return query
  with req as (
    select q.id, q.owner, q.is_gsn, q.title, q.comment, q.status,
           substring(q.comment from '⟦due:(\d{4}-\d{2}-\d{2})⟧')::date as due
      from public.requests q
     where not coalesce(q.archived, false)
       and q.comment ~ '⟦due:\d{4}-\d{2}-\d{2}⟧'
       and q.comment not like '%⟦lost:%'
       and not (q.status = 'confirmed' and coalesce(q.check_paid, false))
  ), lines as (
    select e.id, e.owner, null::bigint as idx, e.currency, coalesce(nullif(trim(e.description), ''), e.merged_title, '') as line,
           public.push_try_jsonb(substring(e.notes from position(E'\n⟦кто даст⟧' in e.notes) + length(E'\n⟦кто даст⟧'))) as list
      from public.accountant_entries e
     where position(E'\n⟦кто даст⟧' in coalesce(e.notes, '')) > 0
    union all
    select e.id, e.owner, ch.n - 1, e.currency, coalesce(nullif(trim(ch.c->>'description'), ''), e.merged_title, ''), ch.c->'debtors'
      from public.accountant_entries e, jsonb_array_elements(coalesce(e.merged_children, '[]'::jsonb)) with ordinality ch(c, n)
     where jsonb_typeof(ch.c->'debtors') = 'array'
  ), debt as (
    select l.id, l.owner, l.idx, l.currency, l.line, d->>'who' as who, (d->>'amount')::numeric as amount, (d->>'due')::date as due
      from lines l, jsonb_array_elements(case when jsonb_typeof(l.list) = 'array' then l.list else '[]'::jsonb end) d
     where coalesce((d->>'paid')::boolean, false) = false
       and coalesce(d->>'due', '') ~ '^\d{4}-\d{2}-\d{2}$'
  )
  select 'r|' || r.id || '|' || r.due, 'request'::text, r.id::text, r.owner,
         case when r.status = 'confirmed' then '💰 ' else '⏰ ' end
           || case when coalesce(r.is_gsn, false) then 'NA: ' else '' end || coalesce(r.title, '')
           || ' · ' || case r.status when 'recieved' then 'Received' when 'offered' then 'Offered' when 'cso' then 'CSO'
                                     when 'responsed' then 'Responsed' when 'confirmed' then 'Confirmed' else r.status end,
         case r.status
           when 'recieved'  then 'Дай обратную связь клиенту'
           when 'offered'   then 'Возьми обратную связь у клиента'
           when 'cso'       then 'Напомни клиенту оформить заказ'
           when 'responsed' then 'Возьми обратную связь у клиента'
           when 'confirmed' then 'Подтверди оплату от клиента'
           else 'Проверь запрос' end
           || coalesce(' — ' || nullif(trim(regexp_replace(coalesce(r.comment, ''), ' ?⟦[^⟧]*⟧', '', 'g')), ''), '')
           || case when r.due < today then ' (срок был ' || to_char(r.due, 'DD.MM') || ')' else '' end,
         r.due
    from req r
  union all
  select 'd|' || d.id || '|' || coalesce(d.idx::text, '') || '|' || coalesce(d.who, '') || '|' || d.due, 'debt', d.id::text || coalesce(':' || d.idx, ''), d.owner,
         '💸 ' || coalesce(nullif(d.who, ''), '?') || ' должен дать '
           || rtrim(to_char(d.amount, 'FM999G999G990D99'), '.') || ' ' || coalesce(d.currency, ''),
         'Бухгалтер · Кто даст' || case when d.line <> '' then ' · ' || d.line else '' end
           || case when d.due < today then ' · срок был ' || to_char(d.due, 'DD.MM') else ' · срок ' || to_char(d.due, 'DD.MM') end,
         d.due
    from debt d;
end $$;

-- «Просмотрено» in the bell: hidden there and not sent again. The key contains the date,
-- so moving the reminder to a new date makes it notify again. seen_at null = «Вернуть».
create table if not exists public.push_seen (
  owner text not null,
  k text not null,
  seen_at timestamptz default now(),
  primary key (owner, k)
);
alter table public.push_seen enable row level security;
revoke all on public.push_seen from anon, authenticated;

create or replace function public.push_set_seen(keys text[], seen boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.is_staff() is not true then raise exception 'not allowed'; end if;
  insert into public.push_seen (owner, k, seen_at)
  select distinct public.app_role(), x, case when seen then now() end from unnest(keys) x where x is not null
  on conflict (owner, k) do update set seen_at = excluded.seen_at;
end $$;

create or replace function public.push_seen_list()
returns table (k text, seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select v.k, v.seen_at from public.push_seen v
   where public.is_staff() and v.owner = public.app_role() and v.seen_at is not null
   order by v.seen_at desc limit 1000;
$$;
revoke all on function public.push_set_seen(text[], boolean), public.push_seen_list() from public, anon;
grant execute on function public.push_set_seen(text[], boolean), public.push_seen_list() to authenticated;

-- What the hourly job sends now: due today or overdue, from 9:00 Dubai. A request once, «Кто даст» once a day.
create or replace function public.push_due_items()
returns table (k text, kind text, target text, owner text, title text, body text)
language sql stable security definer set search_path = '' as $$
  select i.k, i.kind, i.target, i.owner, i.title, i.body
    from public.push_items() i
   where extract(hour from now() at time zone 'Asia/Dubai') >= 9
     and i.due <= (now() at time zone 'Asia/Dubai')::date
     and not exists (select 1 from public.push_sent s where s.k = i.k and (i.kind = 'request' or s.day >= (now() at time zone 'Asia/Dubai')::date))
     and not exists (select 1 from public.push_seen v where v.owner = i.owner and v.k = i.k and v.seen_at is not null);
$$;

-- For the bell: everything pending in my section, with whether today's one already went out.
create or replace function public.push_bell()
returns table (k text, kind text, target text, title text, body text, due date, sent_today boolean)
language sql stable security definer set search_path = '' as $$
  select i.k, i.kind, i.target, i.title, i.body, i.due,
         exists (select 1 from public.push_sent s where s.k = i.k and s.day >= (now() at time zone 'Asia/Dubai')::date)
    from public.push_items() i
   where public.is_staff() and i.owner = public.app_role()
     and not exists (select 1 from public.push_seen v where v.owner = i.owner and v.k = i.k and v.seen_at is not null)
   order by i.due, i.title;
$$;

create or replace function public.push_mark_sent(keys text[])
returns void language sql security definer set search_path = '' as $$
  insert into public.push_sent (k, day)
  select unnest(keys), (now() at time zone 'Asia/Dubai')::date
  on conflict (k) do update set day = excluded.day;
$$;

revoke all on function public.push_try_jsonb(text), public.push_items(), public.push_due_items(), public.push_bell(), public.push_mark_sent(text[]) from public, anon, authenticated;
grant execute on function public.push_try_jsonb(text), public.push_items(), public.push_due_items(), public.push_mark_sent(text[]) to service_role;
grant execute on function public.push_bell() to authenticated;

-- Every hour on the hour (9:00 Dubai = 05:00 UTC is the first send of the day)
select cron.unschedule('rt-push') where exists (select 1 from cron.job where jobname = 'rt-push');
select cron.schedule('rt-push', '0 * * * *', $job$
  select net.http_post(
    url := 'https://oehpxwvwqahdyejztkna.supabase.co/functions/v1/push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer __ANON_KEY__'),
    body := '{"action":"run"}'::jsonb
  )
$job$);

select 'Push notifications ready' as status;
