-- RT Workspace: speed. Access rules call public.is_staff() once per query instead of once per row,
-- so searches can use the trigram indexes (article / brand / description). Same access as before.
do $$
declare p record;
begin
  for p in select tablename, policyname, cmd from pg_policies
            where schemaname = 'public' and policyname = 'staff_all' loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
    execute format('create policy staff_all on public.%I for all to authenticated using ((select public.is_staff())) with check ((select public.is_staff()))', p.tablename);
  end loop;
end $$;

drop policy if exists "staff read own section" on public.push_log;
create policy "staff read own section" on public.push_log for select to authenticated
  using ((select public.is_staff()) and owner = (select public.app_role()));

drop policy if exists "own devices" on public.push_subscriptions;
create policy "own devices" on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Lookups used when opening orders / last prices
create index if not exists proforma_items_proforma_id_idx on public.proforma_items (proforma_id);
create index if not exists proforma_items_article_idx on public.proforma_items (article);
create index if not exists proformas_owner_client_idx on public.proformas (owner, client_code);
create index if not exists requests_owner_idx on public.requests (owner, archived);
create index if not exists accountant_entries_owner_idx on public.accountant_entries (owner);
analyze public.products;

select tablename, count(*) as policies from pg_policies where schemaname = 'public' and policyname = 'staff_all' group by 1 order by 1;
