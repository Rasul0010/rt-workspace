-- Talks with Джорджик: every topic is one row, with its lines inside. Only the owner sees them.
create table if not exists public.dog_talks (
  id uuid primary key,
  owner text not null default 'admin' check (owner = 'admin'),
  title text not null default '' check (length(title) <= 120),
  lines jsonb not null default '[]' check (jsonb_typeof(lines) = 'array' and pg_column_size(lines) < 1000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dog_talks_time on public.dog_talks (owner, updated_at desc);
alter table public.dog_talks enable row level security;
drop policy if exists "admin talks" on public.dog_talks;
create policy "admin talks" on public.dog_talks for all to authenticated
  using (public.is_staff() and public.app_role() = 'admin')
  with check (public.is_staff() and public.app_role() = 'admin' and owner = 'admin');
revoke all on public.dog_talks from anon;
revoke truncate on public.dog_talks from authenticated;
notify pgrst, 'reload schema';
