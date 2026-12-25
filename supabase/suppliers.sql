-- RT Workspace: section «Поставщики». Adds only a new table, changes nothing that exists. Safe to run more than once.
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  owner text not null default 'admin' check (owner = 'admin'),
  company text not null check (length(btrim(company)) between 1 and 200),
  sellers jsonb not null default '[]' check (jsonb_typeof(sellers) = 'array' and pg_column_size(sellers) < 50000), -- [{name, phone, email}]
  places text[] not null default '{}',   -- Dubai-Mainland, Jebel-Ali / Freezone
  address text not null default '',
  brands text[] not null default '{}',
  kinds text[] not null default '{}',    -- dealer, reseller
  service text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.suppliers add column if not exists nick text not null default '' check (length(nick) <= 60); -- what we call them ourselves
create unique index if not exists suppliers_company on public.suppliers (owner, lower(btrim(company)));
alter table public.suppliers enable row level security;
drop policy if exists "admin suppliers" on public.suppliers;
create policy "admin suppliers" on public.suppliers for all to authenticated
  using (public.is_staff() and public.app_role() = 'admin')
  with check (public.is_staff() and public.app_role() = 'admin' and owner = 'admin');
revoke all on public.suppliers from anon;
revoke truncate on public.suppliers from authenticated;

-- Price lists: every file of a supplier is a list of its own, with its rows.
create table if not exists public.supplier_price_lists (
  id uuid primary key default gen_random_uuid(),
  owner text not null default 'admin' check (owner = 'admin'),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  name text not null default '' check (length(name) <= 200),
  currency text not null default 'AED' check (currency in ('AED', 'USD', 'TJS')),
  rows int not null default 0,
  ready boolean not null default false,  -- all rows are in; a half-loaded list is never used
  created_at timestamptz not null default now()
);
create index if not exists supplier_price_lists_supplier on public.supplier_price_lists (supplier_id);
create table if not exists public.supplier_prices (
  id bigint generated always as identity primary key,
  owner text not null default 'admin' check (owner = 'admin'),
  list_id uuid not null references public.supplier_price_lists (id) on delete cascade,
  key text not null check (length(key) between 1 and 120), -- the article without dashes, dots and spaces
  article text not null check (length(article) <= 200),
  brand text not null default '' check (length(brand) <= 120),
  description text not null default '' check (length(description) <= 400),
  price numeric(14, 2) not null default 0,   -- 0 = no price in the file
  stock numeric(14, 2)                        -- null = not said
);
create index if not exists supplier_prices_key on public.supplier_prices (key text_pattern_ops);
create index if not exists supplier_prices_list on public.supplier_prices (list_id);
alter table public.supplier_price_lists enable row level security;
alter table public.supplier_prices enable row level security;
drop policy if exists "admin price lists" on public.supplier_price_lists;
create policy "admin price lists" on public.supplier_price_lists for all to authenticated
  using ((select public.is_staff() and public.app_role() = 'admin'))
  with check ((select public.is_staff() and public.app_role() = 'admin') and owner = 'admin');
drop policy if exists "admin supplier prices" on public.supplier_prices;
create policy "admin supplier prices" on public.supplier_prices for all to authenticated
  using ((select public.is_staff() and public.app_role() = 'admin'))
  with check ((select public.is_staff() and public.app_role() = 'admin') and owner = 'admin');
revoke all on public.supplier_price_lists, public.supplier_prices from anon;
revoke truncate on public.supplier_price_lists, public.supplier_prices from authenticated;

-- Files: brochures, licences, photos. The bucket is private: a file opens only by a short-lived link given to the admin.
create table if not exists public.supplier_files (
  id uuid primary key default gen_random_uuid(),
  owner text not null default 'admin' check (owner = 'admin'),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  kind text not null default 'other' check (kind in ('brochure', 'license', 'photo', 'card', 'other')),
  name text not null check (length(name) between 1 and 200),
  path text not null unique,
  size bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists supplier_files_supplier on public.supplier_files (supplier_id);
alter table public.supplier_files enable row level security;
drop policy if exists "admin supplier files" on public.supplier_files;
create policy "admin supplier files" on public.supplier_files for all to authenticated
  using ((select public.is_staff() and public.app_role() = 'admin'))
  with check ((select public.is_staff() and public.app_role() = 'admin') and owner = 'admin');
revoke all on public.supplier_files from anon;
revoke truncate on public.supplier_files from authenticated;
insert into storage.buckets (id, name, public, file_size_limit) values ('supplier-files', 'supplier-files', false, 52428800) on conflict (id) do update set file_size_limit = excluded.file_size_limit;
drop policy if exists "admin supplier storage" on storage.objects;
create policy "admin supplier storage" on storage.objects for all to authenticated
  using (bucket_id = 'supplier-files' and (select public.is_staff() and public.app_role() = 'admin'))
  with check (bucket_id = 'supplier-files' and (select public.is_staff() and public.app_role() = 'admin'));

notify pgrst, 'reload schema';
select 'Suppliers ready' as status, count(*) as saved from public.suppliers;
