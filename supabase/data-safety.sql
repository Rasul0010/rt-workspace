-- RT Workspace: data safety (runs inside Supabase, 24/7). Safe to run more than once.
--
-- 1) Automatic snapshots: every 6 hours each business table is copied into the private
--    «backup» schema — but only when it changed since its last copy. The last 30 copies of
--    each table are kept. Nothing here is reachable from the website or the public key.
--    Restore one table (example):  select backup.restore('requests', <snapshot id>);
-- 2) Photos / videos: only signed-in staff can list them (direct file links keep working).

create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;

create table if not exists backup.snapshots (
  id bigint generated always as identity primary key,
  tbl text not null,
  taken_at timestamptz not null default now(),
  row_count int not null,
  hash text not null,
  rows jsonb not null
);
create index if not exists snapshots_tbl on backup.snapshots (tbl, taken_at desc);

create or replace function backup.take()
returns int language plpgsql security definer set search_path = '' as $$
declare
  t text; data jsonb; h text; n int; made int := 0;
begin
  foreach t in array array['requests','accountant_entries','accountant_settings','clients','client_transactions',
                           'products','proformas','proforma_items','invoice_photos','invoice_videos',
                           'extra_profits','expenses','app_users','push_subscriptions'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('select coalesce(jsonb_agg(x), ''[]''::jsonb), count(*) from public.%I x', t) into data, n;
    h := md5(data::text);
    if exists (select 1 from backup.snapshots s where s.tbl = t and s.hash = h
                and s.id = (select max(id) from backup.snapshots where tbl = t)) then continue; end if;
    insert into backup.snapshots (tbl, row_count, hash, rows) values (t, n, h, data);
    made := made + 1;
    delete from backup.snapshots where tbl = t and id not in
      (select id from backup.snapshots where tbl = t order by id desc limit 30);
  end loop;
  return made;
end $$;

-- Puts a table back exactly as it was in that snapshot (the current rows are snapshotted first).
create or replace function backup.restore(t text, snap bigint)
returns int language plpgsql security definer set search_path = '' as $$
declare data jsonb; n int;
begin
  select rows into data from backup.snapshots where id = snap and tbl = t;
  if data is null then raise exception 'snapshot % for % not found', snap, t; end if;
  perform backup.take();
  execute format('delete from public.%I', t);
  execute format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1)', t, t) using data;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on all functions in schema backup from public, anon, authenticated;
revoke all on all tables in schema backup from public, anon, authenticated;

select cron.unschedule('rt-backup') where exists (select 1 from cron.job where jobname = 'rt-backup');
select cron.schedule('rt-backup', '15 */6 * * *', 'select backup.take()');

-- Photos / videos: no anonymous listing
drop policy if exists "public read invoice photos" on storage.objects;
drop policy if exists "public read invoice videos" on storage.objects;
drop policy if exists "staff read invoice media" on storage.objects;
create policy "staff read invoice media" on storage.objects for select to authenticated
  using (bucket_id in ('invoice-photos', 'invoice-videos') and public.is_staff());

select backup.take() as tables_copied,
       (select pg_size_pretty(sum(pg_total_relation_size(c.oid))) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r') as data_size;
