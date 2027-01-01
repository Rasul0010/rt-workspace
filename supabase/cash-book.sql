-- RT Workspace: «Бухгалтер» and the account of the bookkeeper show the same cash (src/lib/cashBook.ts).
-- Adds one column to payouts and one function, and changes how payout_balance() counts. No row is changed or deleted here. Run after payouts.sql; safe to run more than once.
begin;
-- '' = the table does not know this payout, 'line' = it is linked to its line, 'done' = the money is already taken out of the table (or put into it).
alter table public.payouts add column if not exists book text not null default '' check (book in ('', 'line', 'done'));

-- Writes the lines and the marks together, or nothing. If the table was changed meanwhile on another device, it refuses and the site tries again with the new one.
create or replace function public.cash_book(changes jsonb, books jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare c jsonb; r jsonb; b jsonb; now_lines jsonb; now_sum numeric; n int := 0;
begin
  if public.app_role() is distinct from 'admin' or not public.is_staff() then raise exception 'not allowed'; end if;
  if jsonb_array_length(changes) > 20 or jsonb_array_length(books) > 1000 then raise exception 'too much'; end if;
  perform pg_advisory_xact_lock(hashtext('cash_book'));
  for c in select * from jsonb_array_elements(changes) loop
    r := c->'row';
    if jsonb_typeof(r->'merged_children') is distinct from 'array' then raise exception 'wrong row'; end if;
    if jsonb_typeof(c->'was') = 'object' then
      select coalesce(e.merged_children, 'null'::jsonb), e.sum_amount into now_lines, now_sum from public.accountant_entries e where e.id = (r->>'id')::uuid and e.owner = 'admin' for update;
      if not found or now_lines is distinct from (c->'was'->'lines') or now_sum is distinct from (c->'was'->>'sum')::numeric then raise exception 'changed meanwhile'; end if;
      update public.accountant_entries e set merged_children = r->'merged_children', sum_amount = (r->>'sum_amount')::numeric, should_be_amount = (r->>'should_be_amount')::numeric,
             must_give_amount = (r->>'must_give_amount')::numeric, restore_amount = (r->>'restore_amount')::numeric where e.id = (r->>'id')::uuid;
    else
      insert into public.accountant_entries (id, owner, month, sum_amount, description, restore_amount, should_be_amount, must_give_amount, notes, position, is_pinned, row_color, merged_title, merged_children)
      values ((r->>'id')::uuid, 'admin', r->>'month', (r->>'sum_amount')::numeric, r->>'description', (r->>'restore_amount')::numeric, (r->>'should_be_amount')::numeric, (r->>'must_give_amount')::numeric, '', (r->>'position')::int, false, r->>'row_color', r->>'merged_title', r->'merged_children');
    end if;
    n := n + 1;
  end loop;
  for b in select * from jsonb_array_elements(books) loop
    -- done means: done. If the bookkeeper took it back in this very moment, nothing is written.
    update public.payouts p set book = b->>'book' where p.id = (b->>'id')::uuid and p.owner = 'admin' and ((b->>'book' = 'done') = (p.done_at is not null and p.off_at is null));
    if not found then raise exception 'changed meanwhile'; end if;
  end loop;
  return n;
end $$;
revoke all on function public.cash_book(jsonb, jsonb) from public, anon;
grant execute on function public.cash_book(jsonb, jsonb) to authenticated;

-- The cash of the bookkeeper: «Сумма в наличии» of the table, without the cards, and what he has done since the owner opened it last. He gets only this one number.
create or replace function public.payout_balance() returns numeric
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.app_role(), '') not in ('admin', 'payer') then raise exception 'not allowed'; end if;
  return (select coalesce(sum(e.sum_amount), 0) from public.accountant_entries e where e.owner = 'admin' and e.merged_title is distinct from '⟦Оплачено поставщикам⟧')
       + (select coalesce(sum((case when p.kind in ('in', 'card') then p.sum else -p.sum end) * ((p.done_at is not null and p.off_at is null)::int - (p.book = 'done')::int)), 0) from public.payouts p where p.owner = 'admin');
end $$;
revoke all on function public.payout_balance() from public, anon;
grant execute on function public.payout_balance() to authenticated;
notify pgrst, 'reload schema';
commit;
