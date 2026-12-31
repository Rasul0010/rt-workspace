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
-- Without a supplier: the owner asks to give money to somebody, or to take money from somebody ('in').
alter table public.payouts alter column proforma_id drop not null, alter column supplier drop not null;
alter table public.payouts add column if not exists kind text not null default 'out' check (kind in ('out', 'in')), add column if not exists name text not null default '' check (length(name) <= 200), add column if not exists note text not null default '' check (length(note) <= 1000);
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
returns table (id uuid, sum numeric, phone text, photos text[], sent_at timestamptz, place text, ready_at timestamptz, done_at timestamptz, proof text[], kind text, name text, note text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.sum, p.phone, p.photos, p.sent_at, p.place, p.ready_at, p.done_at, p.proof, p.kind, p.name, p.note from public.payouts p
   where public.app_role() = 'payer' and p.off_at is null and (p.done_at is null or p.done_at > now() - interval '90 days')
   order by p.sent_at;
$$;
create or replace function public.payer_ready(ids uuid[], place text) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if public.app_role() is distinct from 'payer' then raise exception 'not allowed'; end if;
  update public.payouts p set place = left(trim(payer_ready.place), 1000), ready_at = now()
   where p.id = any(ids) and p.off_at is null and p.done_at is null;
  get diagnostics n = row_count; return n;
end $$;
create or replace function public.payer_done(ids uuid[], done boolean, photos text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if public.app_role() is distinct from 'payer' then raise exception 'not allowed'; end if;
  -- money taken from somebody needs no photo; a file outside proof/ is never accepted, or he could open any ID by it
  if done and (coalesce(cardinality(payer_done.photos), 0) > 4 or exists (select 1 from unnest(payer_done.photos) f where f is null or f not like 'proof/%')
    or (coalesce(cardinality(payer_done.photos), 0) = 0 and exists (select 1 from public.payouts p where p.id = any(ids) and p.kind = 'out'))) then raise exception 'no photo'; end if;
  if done then update public.payouts p set done_at = now(), proof = coalesce(payer_done.photos, '{}') where p.id = any(ids) and p.off_at is null and p.done_at is null;
  else update public.payouts p set done_at = null, proof = '{}' where p.id = any(ids) and p.off_at is null and p.done_at > now() - interval '1 hour'; end if; -- pressed by mistake
  get diagnostics n = row_count; return n;
end $$;
create or replace function public.payer_may_see(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.app_role() = 'payer' and exists (select 1 from public.payouts p where (path = any(p.photos) or path = any(p.proof)) and p.off_at is null and (p.done_at is null or p.done_at > now() - interval '90 days'));
$$;
revoke all on function public.payer_list(), public.payer_ready(uuid[], text), public.payer_done(uuid[], boolean, text[]), public.payer_may_see(text) from public, anon;
grant execute on function public.payer_list(), public.payer_ready(uuid[], text), public.payer_done(uuid[], boolean, text[]), public.payer_may_see(text) to authenticated;

-- 90 days after the money was given (or the payout taken back) the ID, the number and the photo go away; the sum and the day stay for the owner.
-- An ID kept at a supplier goes when nobody was paid by it for 90 days. Returns the files nobody needs any more: the «push» function deletes them.
create or replace function public.payout_cleanup() returns setof text
language plpgsql security definer set search_path = '' as $$
declare old timestamptz := now() - interval '90 days';
begin
  update public.payouts p set photos = '{}', proof = '{}', phone = '' where coalesce(p.done_at, p.off_at) < old and (p.photos <> '{}' or p.proof <> '{}' or p.phone <> '');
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
