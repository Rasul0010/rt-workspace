-- RT Workspace: «Запрошено» in «Поставщики → Оплата»: which supplier was sent the payment instructions for which order.
-- Adds only a new table, changes nothing that exists. Safe to run more than once.
create table if not exists public.payment_requests (
  owner text not null default 'admin' check (owner = 'admin'),
  proforma_id uuid not null references public.proformas (id) on delete cascade,
  supplier text not null check (length(supplier) between 1 and 300),
  asked boolean not null default true,   -- false: the mark was taken off
  sum numeric not null default 0,        -- how much was asked for then
  at timestamptz not null default now(),
  primary key (owner, proforma_id, supplier)
);
alter table public.payment_requests enable row level security;
drop policy if exists "admin payment requests" on public.payment_requests;
create policy "admin payment requests" on public.payment_requests for all to authenticated
  using ((select public.is_staff() and public.app_role() = 'admin'))
  with check ((select public.is_staff() and public.app_role() = 'admin') and owner = 'admin');
revoke all on public.payment_requests from anon;
revoke truncate on public.payment_requests from authenticated;
notify pgrst, 'reload schema';
select 'Payment requests ready' as status, count(*) as saved from public.payment_requests;
