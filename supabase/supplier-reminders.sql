-- RT Workspace: four notifications for «Поставщики», sent by the same «push» function as the others.
--  1. The client has paid and a supplier of the order was not asked yet: at once, once per order.
--  2. A supplier was asked for the payment and is not paid after 2 days: once per request, from 9:00 Dubai.
--  3. The day before Wednesday and Saturday, when the money is given out: whom to pay, one list, from 9:00.
--  4. A supplier has not brought the goods for 3 days after the order was confirmed: once per order and supplier, from 9:00. Opens «Доставка».
-- Nothing is sent to suppliers or clients. No table is changed. Run after push-notifications.sql and supplier-delivery.sql; safe to run more than once.
begin;

/* A name as the site compares it: src/lib/supplierSums.ts */
create or replace function public.push_name(t text) returns text
language sql immutable set search_path = '' as $$ select lower(regexp_replace(btrim(coalesce(t, ''), E' \t\r\n'), '\s+', ' ', 'g')) $$;

/* Paid, or the deposit and the parts received make the whole sum. */
create or replace function public.push_client_paid(paid boolean, deposit numeric, total numeric, label text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(paid, false) or (coalesce(total, 0) > 0 and coalesce(deposit, 0) + coalesce((
    select sum((x->>'a')::numeric) from jsonb_array_elements(case when jsonb_typeof(public.push_try_jsonb(label)->'payments') = 'array' then public.push_try_jsonb(label)->'payments' else '[]'::jsonb end) x
     where jsonb_typeof(x->'a') = 'number' and (x->>'a')::numeric > 0), 0) > total - 0.005)
$$;

create or replace function public.push_supplier_items()
returns table (k text, kind text, target text, owner text, title text, body text, due date)
language sql stable security definer set search_path = '' as $$
  with o as (
    select p.id, coalesce(nullif(btrim(p.client_code), ''), nullif(btrim(p.number), ''), 'Заказ') as code,
           public.push_client_paid(p.paid, p.deposit_amount, p.total_amount, p.extra_delivery_label) as client_paid,
           coalesce(p.delivered, false) as delivered, (coalesce(p.confirmed_at, p.created_at) at time zone 'Asia/Dubai')::date as since
      from public.proformas p
     where p.owner = 'admin' and p.confirmed and not coalesce(p.archived, false) and not coalesce(p.trashed, false) and p.merged_into is null
  ), line as (
    -- a fixed discount is taken once per name, then the VAT: as in the order
    select i.proforma_id, btrim(i.supplier) as written, coalesce(i.supplier_paid, false) as paid, coalesce(i.supplier_payment, 0) as given,
           (case when coalesce(i.supplier_discount_mode, 'percent') = 'percent' then i.quantity * coalesce(i.purchase_price, 0) * (1 - coalesce(i.supplier_discount_percent, 0) / 100)
                 else greatest(0, i.quantity * coalesce(i.purchase_price, 0) - case when row_number() over (partition by i.proforma_id, btrim(i.supplier) order by i.sort_order, i.id) = 1 then coalesce(i.supplier_discount_fixed, 0) else 0 end) end)
           * (case when i.purchase_tax_enabled then 1.05 else 1 end) as total
      from public.proforma_items i join o on o.id = i.proforma_id
     where i.owner = 'admin' and btrim(coalesce(i.supplier, '')) <> ''
  ), named as (
    -- the company, the nickname or a name joined to the supplier («aka:…»)
    select l.*, public.push_name(coalesce(s.company, l.written)) as key, coalesce(nullif(btrim(s.nick), ''), s.company, l.written) as name,
           -- under what his delivery may be kept: refsOf in src/lib/supplierDelivery.ts
           array[s.id::text, public.push_name(s.company), public.push_name(s.nick), public.push_name(l.written)] || coalesce((select array_agg(public.push_name(substr(x, 5))) from unnest(s.kinds) x where left(x, 4) = 'aka:'), '{}') as refs
      from line l left join lateral (
        select c.id, c.company, c.nick, c.kinds from public.suppliers c
         where c.owner = 'admin' and (public.push_name(l.written) in (public.push_name(c.company), public.push_name(c.nick))
            or exists (select 1 from unnest(c.kinds) x where left(x, 4) = 'aka:' and public.push_name(substr(x, 5)) = public.push_name(l.written)))
         order by (public.push_name(l.written) in (public.push_name(c.company), public.push_name(c.nick))) desc, c.company, c.id limit 1) s on true
  ), owed as (
    select n.proforma_id as id, n.key, min(n.name) as name, round(sum(case when n.paid then 0 else n.total - least(n.given, n.total) end), 2) as left_sum
      from named n group by n.proforma_id, n.key
    having round(sum(case when n.paid then 0 else n.total - least(n.given, n.total) end), 2) > 0.004
  ), wait as (
    select w.*, o.code, o.client_paid, r.at, case when coalesce(r.sum, 0) > 0 then least(r.sum, w.left_sum) else w.left_sum end as asked_sum
      from owed w join o on o.id = w.id
      left join public.payment_requests r on r.owner = 'admin' and r.proforma_id = w.id and r.supplier = w.key and r.asked
  )
  select 'p|' || w.id, 'pay'::text, w.id::text, 'admin'::text,
         '💳 ' || w.code || ' оплатил: запросите у ' || case when count(*) > 1 then 'поставщиков' else 'поставщика' end,
         string_agg(w.name || ' ' || replace(to_char(w.left_sum, 'FM999G999G990D00'), '.00', '') || ' AED', ' · ' order by w.left_sum desc, w.name),
         (now() at time zone 'Asia/Dubai')::date
    from wait w where w.client_paid and w.at is null group by w.id, w.code
  union all
  select 'w|' || w.id || '|' || w.key || '|' || (w.at at time zone 'Asia/Dubai')::date, 'pay', w.id::text, 'admin',
         '⏳ ' || w.name || ': запрошено, но не оплачено',
         w.code || ' · ' || replace(to_char(w.asked_sum, 'FM999G999G990D00'), '.00', '') || ' AED · запрошено ' || to_char(w.at at time zone 'Asia/Dubai', 'DD.MM'),
         (w.at at time zone 'Asia/Dubai')::date + 2
    from wait w where w.at is not null
  union all
  -- «ждём N дней» in src/components/DeliveryView.tsx; a part that was brought counts as brought
  select 'd|' || n.proforma_id || '|' || n.key, 'pay', 'delivery', 'admin',
         '🚚 ' || min(n.name) || ' ещё не привёз товар',
         min(o.code) || ' · ждём ' || ((now() at time zone 'Asia/Dubai')::date - min(o.since)) || ' дн.',
         min(o.since) + 3
    from named n join o on o.id = n.proforma_id
   where not o.delivered and o.since + 3 <= (now() at time zone 'Asia/Dubai')::date
     and not exists (select 1 from public.order_deliveries d where d.owner = 'admin' and d.proforma_id = n.proforma_id and (d.supplier = n.key or d.supplier = any(n.refs)))
   group by n.proforma_id, n.key
  union all
  -- the same list as src/components/PayList.tsx: the client has paid us, or the payment is already asked for
  select 'l|' || d.day, 'pay', 'list', 'admin',
         '📋 Кому платить в ' || case extract(isodow from d.day) when 3 then 'среду' else 'субботу' end || ', ' || to_char(d.day, 'DD.MM') || ': ' || replace(to_char(sum(x.s), 'FM999G999G990D00'), '.00', '') || ' AED',
         string_agg(x.name || ' ' || replace(to_char(x.s, 'FM999G999G990D00'), '.00', '') || ' (' || x.codes || ')', E'\n' order by x.s desc, x.name),
         d.day - 1
    from (select w.key, min(w.name) as name, sum(w.asked_sum) as s, string_agg(w.code, ', ' order by w.code) as codes from wait w where w.client_paid or w.at is not null group by w.key) x
   cross join (select min(g)::date as day from generate_series((now() at time zone 'Asia/Dubai')::date::timestamp, (now() at time zone 'Asia/Dubai')::date::timestamp + interval '6 days', interval '1 day') g where extract(isodow from g) in (3, 6)) d
   group by d.day;
$$;

/* As before, with the two new ones. Those go out once; «клиент оплатил» does not wait for 9:00. */
create or replace function public.push_due_items()
returns table (k text, kind text, target text, owner text, title text, body text)
language sql stable security definer set search_path = '' as $$
  select i.k, i.kind, i.target, i.owner, i.title, i.body
    from (select * from public.push_items() union all select * from public.push_supplier_items()) i
   where (extract(hour from now() at time zone 'Asia/Dubai') >= 9 or i.k like 'p|%')
     and i.due <= (now() at time zone 'Asia/Dubai')::date
     and not exists (select 1 from public.push_sent s where s.k = i.k and (i.kind in ('request', 'pay') or s.day >= (now() at time zone 'Asia/Dubai')::date))
     and not exists (select 1 from public.push_seen v where v.owner = i.owner and v.k = i.k and v.seen_at is not null);
$$;
create or replace function public.push_bell()
returns table (k text, kind text, target text, title text, body text, due date, sent_today boolean)
language sql stable security definer set search_path = '' as $$
  select i.k, i.kind, i.target, i.title, i.body, i.due,
         exists (select 1 from public.push_sent s where s.k = i.k and s.day >= (now() at time zone 'Asia/Dubai')::date)
    from (select * from public.push_items() union all select * from public.push_supplier_items()) i
   where public.is_staff() and i.owner = public.app_role()
     and not (i.kind = 'pay' and (i.k like 'p|%' or exists (select 1 from public.push_sent s where s.k = i.k)))
     and not exists (select 1 from public.push_seen v where v.owner = i.owner and v.k = i.k and v.seen_at is not null)
   order by i.due, i.title;
$$;

/* «At once»: the hourly job is run the moment the client's payment is saved. A failure never stops the saving of the order. */
create or replace function public.push_on_client_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
declare job text;
begin
  if new.owner = 'admin' and new.confirmed and public.push_client_paid(new.paid, new.deposit_amount, new.total_amount, new.extra_delivery_label)
     and not (coalesce(old.confirmed, false) and public.push_client_paid(old.paid, old.deposit_amount, old.total_amount, old.extra_delivery_label)) then
    select j.command into job from cron.job j where j.jobname = 'rt-push';
    if job is not null then execute job; end if;
  end if;
  return null;
exception when others then return null;
end $$;
create or replace trigger push_client_paid after update of paid, deposit_amount, total_amount, extra_delivery_label, confirmed on public.proformas
  for each row execute function public.push_on_client_paid();

revoke all on function public.push_name(text), public.push_client_paid(boolean, numeric, numeric, text), public.push_supplier_items(), public.push_due_items(), public.push_bell(), public.push_on_client_paid() from public, anon, authenticated;
grant execute on function public.push_name(text), public.push_client_paid(boolean, numeric, numeric, text), public.push_supplier_items(), public.push_due_items() to service_role;
grant execute on function public.push_bell() to authenticated;

-- Orders paid by the client before today are seen in the section; they do not come all at once as notifications.
insert into public.push_sent (k, day)
select i.k, (now() at time zone 'Asia/Dubai')::date from public.push_supplier_items() i
 where i.k like 'p|%' and not exists (select 1 from public.push_sent s where s.k like 'p|%')
on conflict (k) do nothing;
-- The same for the goods that are already late today.
insert into public.push_sent (k, day)
select i.k, (now() at time zone 'Asia/Dubai')::date from public.push_supplier_items() i
 where i.k like 'd|%' and not exists (select 1 from public.push_sent s where s.k like 'd|%')
on conflict (k) do nothing;

commit;
select i.k, i.title, i.body, i.due, exists (select 1 from public.push_sent s where s.k = i.k) as quiet from public.push_supplier_items() i order by i.due, i.title;
