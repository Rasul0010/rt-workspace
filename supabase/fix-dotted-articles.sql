-- 2026-12-20: articles like "M135A0.50" / "31028-0.25" → "M135A-050" / "31028-025".
-- Same item already without the dot, or the same dotted item twice ("CB-1001GP0.25" + "CB-1001GP-0.25"):
-- one copy stays (one with a price first), missing prices are copied onto it, the others are deleted.
-- Every touched row is saved first in backup.products_dots_20261220.
begin;
create table if not exists backup.products_dots_20261220 as select * from public.products where false;
insert into backup.products_dots_20261220 select * from public.products where trim(article) ~ '\d\.\d\d$';

create temp table t on commit drop as
select id, article, price_aed, price_usd, price_tjs, created_at,
       regexp_replace(trim(article), '^(.*?)-?(\d)\.(\d\d)$', '\1-\2\3') as new_article,
       upper(regexp_replace(trim(article), '[.\-\s]', '', 'g')) as k
from public.products where trim(article) ~ '\d\.\d\d$';

-- the copy that stays for each item: an existing article without a dot, else the best dotted one
create temp table keep on commit drop as
select distinct on (k) id, k, from_plain from (
  select id, upper(regexp_replace(trim(article), '[.\-\s]', '', 'g')) as k, true as from_plain,
         (coalesce(price_aed,0) > 0 or coalesce(price_usd,0) > 0 or coalesce(price_tjs,0) > 0) as priced, false as dashed, created_at
  from public.products where article !~ '\.'
  union all
  select id, k, false, (coalesce(price_aed,0) > 0 or coalesce(price_usd,0) > 0 or coalesce(price_tjs,0) > 0),
         article ~ '-\d\.\d\d\s*$', created_at from t
) c where k in (select k from t)
order by k, from_plain desc, priced desc, dashed desc, created_at;

create temp table drop_rows on commit drop as
select t.* from t join keep using (k) where t.id <> keep.id;

-- copy a missing price onto the copy that stays (from the first dropped copy that has one)
update public.products p set
  price_aed = case when coalesce(p.price_aed,0) <= 0 then coalesce((select max(price_aed) from drop_rows d where d.k = keep.k), p.price_aed) else p.price_aed end,
  price_usd = case when coalesce(p.price_usd,0) <= 0 then coalesce((select max(price_usd) from drop_rows d where d.k = keep.k), p.price_usd) else p.price_usd end,
  price_tjs = case when coalesce(p.price_tjs,0) <= 0 then coalesce((select max(price_tjs) from drop_rows d where d.k = keep.k), p.price_tjs) else p.price_tjs end
from keep where p.id = keep.id and exists (select 1 from drop_rows d where d.k = keep.k);

delete from public.products p using drop_rows d where p.id = d.id;

update public.products p set article = t.new_article, updated_at = now()
from t join keep on keep.id = t.id where p.id = t.id and not keep.from_plain;

select (select count(*) from backup.products_dots_20261220) as saved,
       (select count(*) from drop_rows) as deleted,
       (select count(*) from keep where not from_plain) as renamed,
       (select count(*) from public.products where trim(article) ~ '\d\.\d\d$') as still_dotted,
       (select string_agg(article || ' [' || coalesce(brand,'') || ']', ' | ') from public.products where article in ('M135A-050','20520-025','R9408A-100','PB-1411J-025','31028-025','R410H-025','CB-1001GP-025','28017-050')) as check_examples,
       (select count(*) from public.products) as total;
commit;
