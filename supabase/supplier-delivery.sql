-- RT Workspace: «Поставщики → Доставка» and the bank receipts of the payments.
-- Adds only four tables of its own, changes nothing that exists. Safe to run more than once.
-- `supplier` is the id of the saved supplier, or his name in the orders when he is not saved.
create table if not exists public.supplier_delivery (
  owner text not null default 'admin' check (owner = 'admin'),
  supplier text not null check (length(supplier) between 1 and 300),
  address text not null default '' check (length(address) <= 1000),   -- where he brings the goods
  how text not null default '' check (length(how) <= 5000),           -- the instruction for him
  updated_at timestamptz not null default now(),
  primary key (owner, supplier)
);
create table if not exists public.order_deliveries (
  owner text not null default 'admin' check (owner = 'admin'),
  proforma_id uuid not null references public.proformas (id) on delete cascade,
  supplier text not null check (length(supplier) between 1 and 300),
  day date not null,                                                   -- when he brought them
  address text not null default '' check (length(address) <= 1000),   -- where, as it was then
  at timestamptz not null default now(),
  primary key (owner, proforma_id, supplier)
);
-- Lines that did not come whole: [{id, article, brand, got, bad}]. Empty: everything came.
alter table public.order_deliveries add column if not exists missing jsonb not null default '[]' check (jsonb_typeof(missing) = 'array' and pg_column_size(missing) < 200000);
create table if not exists public.order_delivery_places (                 -- one order goes to another place than the rest
  owner text not null default 'admin' check (owner = 'admin'),
  proforma_id uuid not null references public.proformas (id) on delete cascade,
  supplier text not null check (length(supplier) between 1 and 300),
  address text not null default '' check (length(address) <= 1000),
  how text not null default '' check (length(how) <= 5000),
  updated_at timestamptz not null default now(),
  primary key (owner, proforma_id, supplier)
);
create table if not exists public.payment_receipts (
  id uuid primary key default gen_random_uuid(),
  owner text not null default 'admin' check (owner = 'admin'),
  proforma_id uuid not null references public.proformas (id) on delete cascade,
  supplier text not null check (length(supplier) between 1 and 300),
  name text not null check (length(name) between 1 and 200),
  path text not null unique,                                           -- in the private bucket supplier-files
  size bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists order_deliveries_order on public.order_deliveries (proforma_id);
create index if not exists order_delivery_places_order on public.order_delivery_places (proforma_id);
create index if not exists payment_receipts_order on public.payment_receipts (proforma_id);
alter table public.supplier_delivery enable row level security;
alter table public.order_deliveries enable row level security;
alter table public.payment_receipts enable row level security;
alter table public.order_delivery_places enable row level security;
do $$ declare t text; begin
  foreach t in array array['supplier_delivery', 'order_deliveries', 'order_delivery_places', 'payment_receipts'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'admin only') then
      execute format('create policy "admin only" on public.%I for all to authenticated using ((select public.is_staff() and public.app_role() = ''admin'')) with check ((select public.is_staff() and public.app_role() = ''admin'') and owner = ''admin'')', t);
    end if;
  end loop;
end $$;
revoke all on public.supplier_delivery, public.order_deliveries, public.order_delivery_places, public.payment_receipts from anon;
revoke truncate on public.supplier_delivery, public.order_deliveries, public.order_delivery_places, public.payment_receipts from authenticated;
notify pgrst, 'reload schema';
select 'Supplier delivery ready' as status;
