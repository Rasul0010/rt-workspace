-- RT Workspace: what Джорджик was asked to remember («запомни, что…»). Adds only a new table,
-- changes nothing that exists. Safe to run more than once.
create table if not exists public.dog_memory (
  id bigint generated always as identity primary key,
  owner text not null default 'admin' check (owner = 'admin'),
  text text not null check (length(text) between 1 and 600),
  client text not null default '',       -- client code, when it is about a client
  remind_on date,                        -- remind on this day
  created_at timestamptz not null default now()
);
alter table public.dog_memory enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'dog_memory') then
    create policy "admin memory" on public.dog_memory for all to authenticated
      using (public.is_staff() and public.app_role() = 'admin')
      with check (public.is_staff() and public.app_role() = 'admin' and owner = 'admin');
  end if;
end $$;
revoke all on public.dog_memory from anon;
revoke truncate on public.dog_memory from authenticated;
select 'Memory ready' as status, count(*) as remembered from public.dog_memory;
