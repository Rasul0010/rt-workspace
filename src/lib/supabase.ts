import { createClient } from '@supabase/supabase-js';
import { watchedFetch } from './keep';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: watchedFetch } });
/** A client with a session of its own that is never kept: to check a password without touching the present sign-in. */
export const apartClient = () => createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'rt-apart' } });

export interface Client {
  id: string;
  name: string;
  code: string;
  phones: string;
  country: string;
  created_at: string;
}

export interface Product {
  id: string;
  brand: string;
  article: string;
  description: string;
  origin: string;
  uom: 'PCS' | 'CTN' | 'SET';
  price: number;
  price_aed: number;
  price_usd: number;
  price_tjs: number;
  owner: string;
  created_at: string;
  updated_at: string;
}

export type NewProduct = Omit<Product, 'id' | 'created_at' | 'updated_at'>;

export type Currency = 'AED' | 'USD' | 'TJS';

export interface Proforma {
  id: string;
  number: string;
  client: string;
  client_code: string;
  currency: Currency;
  discount_percent: number;
  discount_mode: 'percent' | 'fixed';
  discount_fixed: number;
  tax_percent: number;
  purchase_tax_global: boolean;
  total_amount: number;
  notes: string;
  confirmed: boolean;
  confirmed_at: string | null;
  delivery_date: string;
  delivery_location: string;
  delivery_type: string;
  delivery_qty: string;
  deliverer: string;
  profit_hidden: boolean;
  paid: boolean;
  delivered: boolean;
  archived: boolean;
  trashed: boolean;
  extra_delivery_cost: number;
  extra_delivery_label: string | null;
  extra_cost_on_invoice: boolean;
  extra_expenses: number;
  deposit_amount: number;
  sort_order: number;
  paid_at: string | null;
  delivered_at: string | null;
  merged_from: string[] | null;
  merged_into: string | null;
  owner: string;
  created_at: string;
  updated_at: string;
  items?: ProformaItem[];
}

export interface ProformaItem {
  id: string;
  proforma_id: string;
  product_id: string | null;
  article: string;
  brand: string;
  description: string;
  origin: string;
  uom: string;
  quantity: number;
  unit_price: number;
  sort_order: number;
  purchase_price: number;
  supplier: string;
  supplier_payment: number;
  purchase_tax: number;
  purchase_tax_enabled: boolean;
  supplier_paid: boolean;
  supplier_discount_percent: number;
  supplier_discount_fixed: number;
  supplier_discount_mode: 'percent' | 'fixed';
  /** Other suppliers' prices for this line; the chosen one is supplier/purchase_price. */
  supplier_offers?: SupplierOffer[] | null;
  created_at: string;
}

export interface SupplierOffer {
  supplier: string;
  price: number;
}

export type DraftItem = Omit<ProformaItem, 'id' | 'proforma_id' | 'created_at'> & {
  _key: string;
};

// 'cso' = «Customer should order»: a kind of OFFERED request, shown in the OFFERED column.
export type RequestStatus = 'offered' | 'cso' | 'recieved' | 'responsed' | 'confirmed';

export interface OrderRequest {
  id: string;
  title: string;
  status: RequestStatus;
  sort_order: number;
  owner: string;
  archived: boolean;
  proforma_id: string | null;
  check_paid: boolean;
  check_suppliers_paid: boolean;
  check_delivered: boolean;
  check_archived: boolean;
  /** «Отмечено» (Подтверждено column). Added by migration 20261108120000; absent until it is applied. */
  check_marked?: boolean;
  comment: string;
  color: string;
  is_gsn: boolean;
  /** Page-only: a B2B request (stored as is_gsn + a hidden mark in the comment, see RequestsPage). */
  b2b?: boolean;
  /** Page-only: «Срок ответа» (YYYY-MM-DD), stored as a hidden mark in the comment. */
  due?: string | null;
  /** Page-only: «Отказ / потерян» with its reason, stored as a hidden mark in the comment. */
  lost?: { at: string; reason: string } | null;
  /** Page-only: number of attached files, stored as a hidden mark in the comment. */
  files?: number;
  created_at: string;
  updated_at: string;
}

export function productPriceByCurrency(p: Product, currency: Currency): number {
  if (currency === 'AED') return p.price_aed;
  if (currency === 'USD') return p.price_usd;
  return p.price_tjs;
}


// ── Server-side product queries (the catalogue can hold a million rows) ─────

export interface ProductQuery {
  q?: string;
  brands?: string[];
  origin?: string;
  onlyNoPrice?: boolean;
  sort?: 'new' | 'article' | 'brand';
}

/** Value for a PostgREST filter inside or(): quoted so commas/brackets are safe. */
function orValue(s: string) {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

// The supabase builder types are too deep for a generic helper.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FilterBuilder = any;

function applyProductFilters(query: FilterBuilder, f: ProductQuery): FilterBuilder {
  let qb = query;
  const words = (f.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5);
  // Every word must appear in the article, brand or description.
  for (const w of words) {
    const v = orValue(`*${w}*`);
    qb = qb.or(`article.ilike.${v},brand.ilike.${v},description.ilike.${v}`);
  }
  if (f.brands && f.brands.length) qb = qb.in('brand', f.brands);
  if (f.origin) qb = qb.in('origin', [f.origin, f.origin + ' ', ' ' + f.origin]); // stored values may carry stray spaces
  if (f.onlyNoPrice) qb = qb.lte('price_aed', 0).lte('price_usd', 0).lte('price_tjs', 0);
  return qb;
}

/** One page of products plus the number of rows matching the filters
 *  (withCount=false skips counting — a second pass over the table — when the total is not shown). */
export async function searchProducts(f: ProductQuery, from: number, to: number, withCount = true): Promise<{ rows: Product[]; total: number } | null> {
  let qb = applyProductFilters(supabase.from('products').select('*', withCount ? { count: 'exact' } : undefined), f);
  if (f.sort === 'article') qb = qb.order('article').order('id');
  else if (f.sort === 'brand') qb = qb.order('brand').order('article').order('id');
  else qb = qb.order('created_at', { ascending: false }).order('id');
  const { data, error, count } = (await qb.range(from, to)) as { data: Product[] | null; error: unknown; count: number | null };
  if (error) return null;
  return { rows: (data ?? []) as Product[], total: count ?? 0 };
}

/** Brands of the products matching a search, most frequent first (looks at up to 1000 matches). */
export async function productBrandsFor(q: string): Promise<{ brand: string; count: number }[]> {
  const qb = applyProductFilters(supabase.from('products').select('brand'), { q }).limit(1000);
  const { data } = (await qb) as { data: { brand: string }[] | null };
  const counts = new Map<string, number>();
  (data ?? []).forEach(r => { const b = (r.brand ?? '').trim(); if (b) counts.set(b, (counts.get(b) ?? 0) + 1); });
  return [...counts].map(([brand, count]) => ({ brand, count })).sort((a, b) => b.count - a.count || a.brand.localeCompare(b.brand));
}

/** Number of products matching the filters (no rows transferred). */
export async function countProducts(f: ProductQuery & { createdSince?: string } = {}): Promise<number> {
  let qb = applyProductFilters(supabase.from('products').select('id', { count: 'exact', head: true }), f);
  if (f.createdSince) qb = qb.gte('created_at', f.createdSince);
  const { count } = (await qb) as { count: number | null };
  return count ?? 0;
}

/** Exact (case-insensitive) article match, or null. */
export async function findProductByArticle(article: string): Promise<Product | null> {
  const a = article.trim();
  if (!a) return null;
  const { data } = await supabase.from('products').select('*').ilike('article', a.replace(/[%_\\]/g, m => '\\' + m)).limit(1);
  return ((data ?? [])[0] as Product) ?? null;
}

export async function fetchProductsByIds(ids: string[]): Promise<Product[]> {
  const uniq = [...new Set(ids.filter(Boolean))];
  const out: Product[] = [];
  for (let i = 0; i < uniq.length; i += 100) {
    const { data } = await supabase.from('products').select('*').in('id', uniq.slice(i, i + 100));
    out.push(...((data ?? []) as Product[]));
  }
  return out;
}

export interface ProductFacets { brands: { brand: string; count: number }[]; origins: string[] }

/** Distinct values of a column without loading every row: one indexed lookup per value. */
async function distinctValues(col: 'brand' | 'origin', cap = 2000): Promise<string[]> {
  const out: string[] = [];
  let last: string | null = null;
  while (out.length < cap) {
    let qb = supabase.from('products').select(col).order(col).limit(1);
    if (last !== null) qb = qb.gt(col, last);
    const { data, error } = await qb;
    if (error || !data || !data.length) break;
    last = (data[0] as Record<string, string>)[col];
    out.push(last);
  }
  return out;
}

/** Brands with product counts and the list of countries. Uses the product_facets() SQL function when installed. */
export async function productFacets(): Promise<ProductFacets> {
  const { data, error } = await supabase.rpc('product_facets');
  if (!error && data) {
    const d = data as { brands?: { brand: string; count: number }[]; origins?: string[] };
    return { brands: d.brands ?? [], origins: d.origins ?? [] };
  }
  const total = await countProducts();
  const uniqOrigins = (list: string[]) => list.map(o => o.trim()).filter((o, i, a) => o && a.indexOf(o) === i);
  if (total <= 50000) {
    // Small catalogue: read just the two short columns, in parallel pages.
    const PAGE = 1000;
    const pages = await Promise.all(Array.from({ length: Math.ceil(total / PAGE) }, (_, i) =>
      supabase.from('products').select('brand,origin').order('id').range(i * PAGE, i * PAGE + PAGE - 1)
        .then(r => (r.data ?? []) as { brand: string; origin: string }[])));
    const counts = new Map<string, number>();
    const origins: string[] = [];
    pages.flat().forEach(r => {
      if (r.brand?.trim()) counts.set(r.brand, (counts.get(r.brand) ?? 0) + 1);
      if (r.origin) origins.push(r.origin);
    });
    return {
      brands: [...counts].map(([brand, count]) => ({ brand, count })),
      origins: uniqOrigins(origins),
    };
  }
  // Large catalogue without product_facets(): walk the distinct values.
  const [brandList, originList] = await Promise.all([distinctValues('brand'), distinctValues('origin')]);
  const counts = await Promise.all(brandList.map(b =>
    supabase.from('products').select('id', { count: 'exact', head: true }).eq('brand', b).then(r => r.count ?? 0)));
  return {
    brands: brandList.map((brand, i) => ({ brand, count: counts[i] })).filter(b => b.brand.trim()),
    origins: uniqOrigins(originList),
  };
}
