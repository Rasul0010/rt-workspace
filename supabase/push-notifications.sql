-- RT Workspace: app push notifications (phone / laptop). Runs inside Supabase, 24/7.
-- Every hour the job asks the «push» Edge Function to send what is due:
--  • «Напомнить» date on a request (from 9:00 Dubai that day, once a day until moved/removed;
--    text by column; Confirmed stops once «Оплата от клиента» is ticked)
--  • «Бухгалтер» → «Кто даст» with a «Срок» (from 9:00 that day, once a day until «Оплатил»)
-- Safe to run more than once.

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

create or replace function public.push_due_items()
returns table (k text, title text, body text)
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Dubai')::date;
begin
  if extract(hour from now() at time zone 'Asia/Dubai') < 9 then return; end if;
  return query
  with req as (
    select q.id, q.is_gsn, q.title, q.comment, q.status,
           substring(q.comment from '⟦due:(\d{4}-\d{2}-\d{2})⟧')::date as due
      from public.requests q
     where not coalesce(q.archived, false)
       and q.comment ~ '⟦due:\d{4}-\d{2}-\d{2}⟧'
       and q.comment not like '%⟦lost:%'
       and not (q.status = 'confirmed' and coalesce(q.check_paid, false))
  ), lines as (
    select e.id, e.currency, coalesce(nullif(trim(e.description), ''), e.merged_title, '') as line,
           public.push_try_jsonb(substring(e.notes from position(E'\n⟦кто даст⟧' in e.notes) + length(E'\n⟦кто даст⟧'))) as list
      from public.accountant_entries e
     where position(E'\n⟦кто даст⟧' in coalesce(e.notes, '')) > 0
    union all
    select e.id, e.currency, coalesce(nullif(trim(ch->>'description'), ''), e.merged_title, ''), ch->'debtors'
      from public.accountant_entries e, jsonb_array_elements(coalesce(e.merged_children, '[]'::jsonb)) ch
     where jsonb_typeof(ch->'debtors') = 'array'
  ), debt as (
    select l.id, l.currency, l.line, d->>'who' as who, (d->>'amount')::numeric as amount, (d->>'due')::date as due
      from lines l, jsonb_array_elements(case when jsonb_typeof(l.list) = 'array' then l.list else '[]'::jsonb end) d
     where coalesce((d->>'paid')::boolean, false) = false
       and coalesce(d->>'due', '') ~ '^\d{4}-\d{2}-\d{2}$'
  ), items as (
    select 'r|' || r.id || '|' || r.due as k,
           case when r.status = 'confirmed' then '💰 ' else '⏰ ' end
             || case when coalesce(r.is_gsn, false) then 'NA: ' else '' end || coalesce(r.title, '') as title,
           case r.status
             when 'recieved'  then 'Дай обратную связь клиенту'
             when 'offered'   then 'Возьми обратную связь у клиента'
             when 'cso'       then 'Напомни клиенту оформить заказ'
             when 'responsed' then 'Возьми обратную связь у клиента'
             when 'confirmed' then 'Подтверди оплату от клиента'
             else 'Проверь запрос' end
             || coalesce(' — ' || nullif(trim(regexp_replace(coalesce(r.comment, ''), ' ?⟦[^⟧]*⟧', '', 'g')), ''), '')
             || case when r.due < today then ' (срок был ' || to_char(r.due, 'DD.MM') || ')' else '' end as body
      from req r where r.due <= today
    union all
    select 'd|' || d.id || '|' || coalesce(d.who, '') || '|' || d.due,
           '💸 ' || coalesce(nullif(d.who, ''), '?') || ' должен дать '
             || rtrim(to_char(d.amount, 'FM999G999G990D99'), '.') || ' ' || coalesce(d.currency, ''),
           case when d.line <> '' then d.line || ' · ' else '' end
             || case when d.due < today then 'срок был ' || to_char(d.due, 'DD.MM') else 'срок сегодня' end
      from debt d where d.due <= today
  )
  select i.k, i.title, i.body from items i
   where not exists (select 1 from public.push_sent s where s.k = i.k and s.day >= today);
end $$;

create or replace function public.push_mark_sent(keys text[])
returns void language sql security definer set search_path = '' as $$
  insert into public.push_sent (k, day)
  select unnest(keys), (now() at time zone 'Asia/Dubai')::date
  on conflict (k) do update set day = excluded.day;
$$;

revoke all on function public.push_try_jsonb(text), public.push_due_items(), public.push_mark_sent(text[]) from public, anon, authenticated;
grant execute on function public.push_try_jsonb(text), public.push_due_items(), public.push_mark_sent(text[]) to service_role;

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
