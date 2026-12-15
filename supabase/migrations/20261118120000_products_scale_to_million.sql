/*
  # Products: fast search and filters for a catalogue of up to ~1,000,000 rows

  The «Товары» section and the smeta product search now ask the server for
  one page at a time. These indexes keep those queries fast at large sizes,
  and product_facets() returns the brand list with counts in one call.

  Safe to run more than once.
*/

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Substring search (ILIKE '%…%') on article, brand and description
CREATE INDEX IF NOT EXISTS products_article_trgm_idx     ON products USING gin (article gin_trgm_ops);
CREATE INDEX IF NOT EXISTS products_brand_trgm_idx       ON products USING gin (brand gin_trgm_ops);
CREATE INDEX IF NOT EXISTS products_description_trgm_idx ON products USING gin (description gin_trgm_ops);

-- Sorting, paging and filters
CREATE INDEX IF NOT EXISTS products_created_at_id_idx    ON products (created_at DESC, id);
CREATE INDEX IF NOT EXISTS products_article_id_idx       ON products (article, id);
CREATE INDEX IF NOT EXISTS products_brand_article_id_idx ON products (brand, article, id);
CREATE INDEX IF NOT EXISTS products_origin_idx           ON products (origin);
CREATE INDEX IF NOT EXISTS products_lower_article_idx    ON products (lower(article));

-- Brands with counts and the list of countries, in one round trip
CREATE OR REPLACE FUNCTION public.product_facets()
RETURNS json
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT json_build_object(
    'brands',  COALESCE((SELECT json_agg(json_build_object('brand', brand, 'count', n) ORDER BY brand)
                         FROM (SELECT brand, count(*) AS n FROM products WHERE brand <> '' GROUP BY brand) b), '[]'::json),
    'origins', COALESCE((SELECT json_agg(o ORDER BY o)
                         FROM (SELECT DISTINCT btrim(origin) AS o FROM products WHERE btrim(origin) <> '') x), '[]'::json)
  );
$$;

GRANT EXECUTE ON FUNCTION public.product_facets() TO anon, authenticated;

ANALYZE products;
