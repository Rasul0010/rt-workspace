-- RT Workspace: access for the weekly backup on the Mac (read-only «backup» Edge Function).
-- Only the SHA-256 of the Mac's token is stored here; the token itself stays on the Mac.
create table if not exists public.backup_access (hash text primary key, note text, created_at timestamptz not null default now());
alter table public.backup_access enable row level security;
revoke all on public.backup_access from anon, authenticated;
insert into public.backup_access (hash, note) values ('__HASH__', 'Mac weekly backup') on conflict do nothing;

create or replace function public.backup_file_list()
returns table (bucket text, name text, size bigint)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id, o.name, coalesce((o.metadata->>'size')::bigint, 0)
    from storage.objects o where o.bucket_id in ('invoice-photos', 'invoice-videos') order by 1, 2;
$$;
revoke all on function public.backup_file_list() from public, anon, authenticated;
grant execute on function public.backup_file_list() to service_role;
select count(*) as files from public.backup_file_list();
