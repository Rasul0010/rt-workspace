-- RT Workspace: the cash for suppliers is given out by the bookkeeper («payer»).
-- He signs in with his own account and gets only: the ID of the receiver, his number, the sum. No supplier, no order.
-- He has no access to any table: everything he sees comes from payer_list(). Adds two tables, one private bucket and the role. Safe to run more than once.
alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users add constraint app_users_role_check check (role in ('admin', 'assistant', 'supplier', 'payer'));

create table if not exists public.supplier_receivers (        -- who comes for the money of a supplier
  owner text not null default 'admin' check (owner = 'admin'),
  supplier text not null check (length(supplier) between 1 and 300),   -- the id of the saved supplier, or his name in the orders
  phone text not null default '' check (length(phone) <= 60),
  photos text[] not null default '{}' check (cardinality(photos) <= 4),
  updated_at timestamptz not null default now(),
  primary key (owner, supplier)
);
create table if not exists public.payouts (
  id uuid primary key default gen_random_uuid(),
  owner text not null default 'admin' check (owner = 'admin'),
  proforma_id uuid not null references public.proformas (id) on delete cascade,
  supplier text not null check (length(supplier) between 1 and 300),
  sum numeric not null check (sum > 0),
  phone text not null default '' check (length(phone) <= 60),
  photos text[] not null check (cardinality(photos) <= 4),  -- as they were when it was sent; empty after 90 days
  sent_at timestamptz not null default now(),
  place text not null default '' check (length(place) <= 1000),        -- where and when to come, written by the bookkeeper
  ready_at timestamptz,
  done_at timestamptz,                                                  -- the money is given out
  off_at timestamptz                                                    -- taken back
);
alter table public.payouts add column if not exists proof text[] not null default '{}' check (cardinality(proof) <= 4); -- the photo the bookkeeper took when he gave the money
-- Without a supplier: the owner asks to give money to somebody, to take money from somebody ('in'), or gives the money to the bookkeeper himself ('own').
alter table public.payouts alter column proforma_id drop not null, alter column supplier drop not null;
alter table public.payouts add column if not exists kind text not null default 'out', add column if not exists name text not null default '' check (length(name) <= 200), add column if not exists note text not null default '' check (length(note) <= 1000);
-- 'new': cancelled by the owner, the bookkeeper is told about it for 3 days, or until the owner deletes it. Empty: replaced by another sum for the same order, nothing to tell.
alter table public.payouts add column if not exists off_state text not null default '' check (off_state in ('', 'new'));
-- The goods this money pays for, as they were when it was sent: when it is given out they are marked as paid. Empty: only a part of the debt was sent, the order is not marked.
alter table public.payouts add column if not exists items uuid[] not null default '{}', add column if not exists names text[] not null default '{}', add column if not exists settled jsonb;
-- The bookkeeper could not give the money: 'absent', 'id', 'cash', or his own words. The payout still waits.
alter table public.payouts add column if not exists failed text not null default '' check (length(failed) <= 200), add column if not exists failed_at timestamptz;
alter table public.payouts drop constraint if exists payouts_kind_check;
alter table public.payouts add constraint payouts_kind_check check (kind in ('out', 'in', 'own', 'card', 'note'));
-- 'card': the bookkeeper withdraws the cash from a card, it is added to what he has. 'note': only a message, without a sum; «done» means that he has read it.
alter table public.payouts drop constraint if exists payouts_sum_check;
alter table public.payouts add constraint payouts_sum_check check (case when kind = 'note' then sum = 0 and length(btrim(note)) > 0 else sum > 0 end);
alter table public.payouts drop constraint if exists payouts_photos_check;
alter table public.payouts add constraint payouts_photos_check check (cardinality(photos) <= 4 and (cardinality(photos) > 0 or proforma_id is null or done_at is not null or off_at is not null));
create unique index if not exists payouts_one_open on public.payouts (owner, proforma_id, supplier) where done_at is null and off_at is null;
create index if not exists payouts_order on public.payouts (proforma_id);
alter table public.supplier_receivers enable row level security;
alter table public.payouts enable row level security;
do $$ declare t text; begin
  foreach t in array array['supplier_receivers', 'payouts'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'admin only') then
      execute format('create policy "admin only" on public.%I for all to authenticated using ((select public.is_staff() and public.app_role() = ''admin'')) with check ((select public.is_staff() and public.app_role() = ''admin'') and owner = ''admin'')', t);
    end if;
  end loop;
end $$;
revoke all on public.supplier_receivers, public.payouts from anon;
revoke truncate on public.supplier_receivers, public.payouts from authenticated;

-- What the bookkeeper sees: to pay, and what he has paid in the last 90 days.
drop function if exists public.payer_list(), public.payer_done(uuid[], boolean); -- made before the photo
create or replace function public.payer_list()
returns table (id uuid, sum numeric, phone text, photos text[], sent_at timestamptz, place text, ready_at timestamptz, done_at timestamptz, proof text[], kind text, name text, note text, failed text, failed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.sum, p.phone, p.photos, p.sent_at, p.place, p.ready_at, p.done_at, p.proof, p.kind, p.name, p.note, p.failed, p.failed_at from public.payouts p
   where public.app_role() = 'payer' and p.off_at is null and (p.done_at is null or p.done_at > now() - interval '90 days')
   order by p.sent_at;
$$;
create or replace function public.payer_cancelled()
returns table (id uuid, sum numeric, kind text, name text, phone text, off_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.sum, p.kind, p.name, p.phone, p.off_at from public.payouts p
   where public.app_role() = 'payer' and p.off_state = 'new' and p.done_at is null and p.off_at > now() - interval '3 days' order by p.off_at desc;
$$;
revoke all on function public.payer_cancelled() from public, anon;
grant execute on function public.payer_cancelled() to authenticated;
create or replace function public.payer_ready(ids uuid[], place text) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if public.app_role() is distinct from 'payer' then raise exception 'not allowed'; end if;
  update public.payouts p set place = left(trim(payer_ready.place), 1000), ready_at = now()
   where p.id = any(ids) and p.off_at is null and p.done_at is null;
  get diagnostics n = row_count; return n;
end $$;
-- «Оплатил, Cash» by itself: the same as paySupplier() in src/lib/paySupplier.ts. What it changed is kept in «settled», for «Отменить».
create or replace function public.payout_settle(pid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.payouts; its uuid[]; ns text[]; raw text; l jsonb; dates jsonb; hows jsonb; undo jsonb; day text := (now() at time zone 'Asia/Dubai')::date::text; n int := 0;
begin
  select * into p from public.payouts where id = pid;
  if p.id is null or p.kind <> 'out' or p.proforma_id is null or cardinality(p.items) = 0 or p.settled is not null then return; end if;
  select extra_delivery_label into raw from public.proformas where id = p.proforma_id and owner = p.owner for update;
  select array_agg(i.id), array_agg(distinct btrim(i.supplier)) into its, ns from public.proforma_items i
   where i.proforma_id = p.proforma_id and i.owner = p.owner and i.id = any(p.items) and btrim(i.supplier) = any(p.names) and not coalesce(i.supplier_paid, false);
  if its is null then return; end if;
  begin l := raw::jsonb; exception when others then l := null; end;
  if jsonb_typeof(l) is distinct from 'object' then l := jsonb_build_object('cost', coalesce(raw, ''), 'delivery', ''); end if;
  dates := case when jsonb_typeof(l->'supPaid') = 'object' then l->'supPaid' else '{}'::jsonb end;
  hows := case when jsonb_typeof(l->'supHow') = 'object' then l->'supHow' else '{}'::jsonb end;
  undo := jsonb_build_object('items', its, 'names', ns, 'dates', (select coalesce(jsonb_object_agg(k, dates->k), '{}') from unnest(ns) k where dates ? k), 'hows', (select coalesce(jsonb_object_agg(k, hows->k), '{}') from unnest(ns) k where hows ? k));
  l := l || jsonb_build_object('supPaid', dates || (select jsonb_object_agg(k, day) from unnest(ns) k), 'supHow', hows || (select jsonb_object_agg(k, 'cash') from unnest(ns) k));
  update public.proformas set extra_delivery_label = l::text, updated_at = now() where id = p.proforma_id and owner = p.owner;
  update public.proforma_items set supplier_paid = true where id = any(its) and owner = p.owner;
  if not exists (select 1 from public.proforma_items i where i.proforma_id = p.proforma_id and i.owner = p.owner and btrim(coalesce(i.supplier, '')) <> '' and not coalesce(i.supplier_paid, false)) then
    update public.requests set check_suppliers_paid = true, updated_at = now() where proforma_id = p.proforma_id and owner = p.owner and not archived and not check_suppliers_paid;
    get diagnostics n = row_count;
  end if;
  update public.payouts set settled = undo || jsonb_build_object('request', n > 0) where id = pid;
end $$;
create or replace function public.payout_unsettle(pid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.payouts; s jsonb; l jsonb; raw text; ns text[];
begin
  select * into p from public.payouts where id = pid; s := p.settled;
  if s is null then return; end if;
  select extra_delivery_label into raw from public.proformas where id = p.proforma_id and owner = p.owner for update;
  begin l := raw::jsonb; exception when others then l := null; end;
  ns := array(select jsonb_array_elements_text(s->'names'));
  if jsonb_typeof(l) = 'object' then
    l := l || jsonb_build_object('supPaid', (case when jsonb_typeof(l->'supPaid') = 'object' then l->'supPaid' else '{}'::jsonb end) - ns || (s->'dates'), 'supHow', (case when jsonb_typeof(l->'supHow') = 'object' then l->'supHow' else '{}'::jsonb end) - ns || (s->'hows'));
    update public.proformas set extra_delivery_label = l::text, updated_at = now() where id = p.proforma_id and owner = p.owner;
  end if;
  update public.proforma_items set supplier_paid = false where owner = p.owner and proforma_id = p.proforma_id and id in (select x::uuid from jsonb_array_elements_text(s->'items') x);
  if (s->>'request')::boolean then update public.requests set check_suppliers_paid = false, updated_at = now() where proforma_id = p.proforma_id and owner = p.owner and not archived; end if;
  update public.payouts set settled = null where id = pid;
end $$;
revoke all on function public.payout_settle(uuid), public.payout_unsettle(uuid) from public, anon, authenticated;

-- How much cash the bookkeeper has: what he took or withdrew from a card, less what he gave out and what was for himself.
create or replace function public.payout_balance() returns numeric
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.app_role(), '') not in ('admin', 'payer') then raise exception 'not allowed'; end if;
  return (select coalesce(sum(case when p.kind in ('in', 'card') then p.sum else -p.sum end), 0) from public.payouts p where p.owner = 'admin' and p.done_at is not null and p.off_at is null);
end $$;
revoke all on function public.payout_balance() from public, anon;
grant execute on function public.payout_balance() to authenticated;

create or replace function public.payer_fail(ids uuid[], why text) returns int
language plpgsql security definer set search_path = '' as $$
declare n int; t text := left(btrim(coalesce(why, '')), 200);
begin
  if public.app_role() is distinct from 'payer' then raise exception 'not allowed'; end if;
  update public.payouts p set failed = t, failed_at = case when t = '' then null else now() end
   where p.id = any(ids) and p.kind = 'out' and p.off_at is null and p.done_at is null;
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.payer_fail(uuid[], text) from public, anon;
grant execute on function public.payer_fail(uuid[], text) to authenticated;

create or replace function public.payer_done(ids uuid[], done boolean, photos text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare one uuid; mine uuid[];
begin
  if public.app_role() is distinct from 'payer' then raise exception 'not allowed'; end if;
  -- the photo is not a must; a file outside proof/ is never accepted, or he could open any ID by it
  if done and (coalesce(cardinality(payer_done.photos), 0) > 4 or exists (select 1 from unnest(payer_done.photos) f where f is null or f not like 'proof/%')) then raise exception 'wrong photo'; end if;
  if done then
    with u as (update public.payouts p set done_at = now(), proof = coalesce(payer_done.photos, '{}'), failed = '', failed_at = null where p.id = any(ids) and p.off_at is null and p.done_at is null returning p.id) select array_agg(u.id) into mine from u;
    -- the money is given in any case: a mark that failed leaves «Оплатил» to the owner
    foreach one in array coalesce(mine, '{}') loop begin perform public.payout_settle(one); exception when others then raise warning 'payout % is not marked: %', one, sqlerrm; end; end loop;
  else -- pressed by mistake
    select array_agg(p.id) into mine from public.payouts p where p.id = any(ids) and p.off_at is null and p.done_at > now() - interval '1 hour';
    foreach one in array coalesce(mine, '{}') loop perform public.payout_unsettle(one); end loop;
    update public.payouts p set done_at = null, proof = '{}' where p.id = any(mine);
  end if;
  return coalesce(cardinality(mine), 0);
end $$;
create or replace function public.payer_may_see(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.app_role() = 'payer' and exists (select 1 from public.payouts p where (path = any(p.photos) or path = any(p.proof)) and p.off_at is null and (p.done_at is null or p.done_at > now() - interval '90 days'));
$$;
revoke all on function public.payer_list(), public.payer_ready(uuid[], text), public.payer_done(uuid[], boolean, text[]), public.payer_may_see(text) from public, anon;
grant execute on function public.payer_list(), public.payer_ready(uuid[], text), public.payer_done(uuid[], boolean, text[]), public.payer_may_see(text) to authenticated;

-- A cancelled payout is deleted after 3 days. 90 days after the money was given the ID, the number and the photo go away; the sum and the day stay for the owner.
-- An ID kept at a supplier goes when nobody was paid by it for 90 days. Returns the files nobody needs any more: the «push» function deletes them.
create or replace function public.payout_cleanup() returns setof text
language plpgsql security definer set search_path = '' as $$
declare old timestamptz := now() - interval '90 days';
begin
  delete from public.payouts p where p.off_at < now() - interval '3 days' and p.done_at is null;
  update public.payouts p set photos = '{}', proof = '{}', phone = '' where p.done_at < old and (p.photos <> '{}' or p.proof <> '{}' or p.phone <> '');
  delete from public.supplier_receivers r where r.updated_at < old and not exists (select 1 from public.payouts p where p.photos && r.photos);
  return query select o.name from storage.objects o where o.bucket_id = 'payout-ids' and greatest(o.created_at, o.updated_at) < old
    and not exists (select 1 from public.payouts p where o.name = any(p.photos) or o.name = any(p.proof))
    and not exists (select 1 from public.supplier_receivers r where o.name = any(r.photos)) limit 500;
end $$;
revoke all on function public.payout_cleanup() from public, anon, authenticated;
grant execute on function public.payout_cleanup() to service_role;

-- The IDs: a private bucket, a photo opens only by a link that works for a short time.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('payout-ids', 'payout-ids', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'admin payout ids') then
    create policy "admin payout ids" on storage.objects for all to authenticated
      using (bucket_id = 'payout-ids' and (select public.is_staff() and public.app_role() = 'admin'))
      with check (bucket_id = 'payout-ids' and (select public.is_staff() and public.app_role() = 'admin'));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'payer sees sent ids') then
    create policy "payer sees sent ids" on storage.objects for select to authenticated using (bucket_id = 'payout-ids' and public.payer_may_see(name));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'payer adds proof') then
    create policy "payer adds proof" on storage.objects for insert to authenticated with check (bucket_id = 'payout-ids' and name like 'proof/%' and (select public.app_role()) = 'payer');
  end if;
end $$;
notify pgrst, 'reload schema';
select 'Payouts ready' as status, (select count(*) from public.payouts) as payouts;
