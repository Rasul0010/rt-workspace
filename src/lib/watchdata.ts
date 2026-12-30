import type { OrderRequest, Proforma } from './supabase';
import type { WatchData, WatchItem } from './watchdog';
import { articlesIn, offersFor } from './priceLists';

// Loads what the watch dog checks. Used by the site and by the server (supabase/functions/dog),
// so both look at the same rows. Reads only. A failed query stops the check:
// never «всё в порядке» on missing data.

// The supabase builder types are too deep for a generic helper.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
const PAGE = 1000;

async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export async function loadWatchData(db: Db, owner: string): Promise<WatchData> {
  const [orders, items, requests, clients, newest, memory, suppliers] = await Promise.all([
    all<Proforma>((a, b) => db.from('proformas').select('*').eq('owner', owner).eq('trashed', false).is('merged_into', null).order('id').range(a, b)),
    all<WatchItem>((a, b) => db.from('proforma_items').select('id, proforma_id, article, brand, description, supplier, quantity, purchase_price, unit_price, supplier_paid, sort_order, supplier_payment, purchase_tax_enabled, supplier_discount_percent, supplier_discount_fixed, supplier_discount_mode').eq('owner', owner).order('id').range(a, b)),
    all<OrderRequest>((a, b) => db.from('requests').select('*').eq('owner', owner).eq('archived', false).order('id').range(a, b)),
    all<WatchData['clients'][number]>((a, b) => db.from('clients').select('id, code, phones, country, created_at').eq('owner', owner).order('id').range(a, b)),
    db.from('products').select('id, article, brand, created_at').order('created_at', { ascending: false }).limit(60) as PromiseLike<{ data: unknown; error: unknown }>,
    db.from('dog_memory').select('id, text, client, remind_on').eq('owner', owner).not('remind_on', 'is', null).limit(300) as PromiseLike<{ data: unknown; error: unknown }>,
    db.from('suppliers').select('company, nick, kinds').eq('owner', owner).limit(1000) as PromiseLike<{ data: unknown; error: unknown }>,
  ]);
  if (newest.error) throw newest.error;
  const newProducts = (newest.data ?? []) as WatchData['newProducts'];
  const articles = [...new Set(newProducts.map(p => p.article))].filter(Boolean);
  const sameArticle = articles.length
    ? await all<WatchData['sameArticle'][number]>((a, b) => db.from('products').select('id, article, brand').in('article', articles).order('id').range(a, b))
    : [];
  // Prices of the suppliers for what is not decided yet. The check goes on without them.
  const undecided = new Set(orders.filter(o => !o.confirmed && !o.archived).map(o => o.id));
  const wanted = [...items.filter(i => undecided.has(i.proforma_id)).map(i => i.article ?? ''), ...requests.filter(r => r.status === 'recieved').flatMap(r => articlesIn((r.comment ?? '').replace(/ ⟦[^⟧]*⟧/g, '')))].filter(Boolean);
  const offers = await offersFor(db, owner, wanted).catch(() => ({}));
  return { offers, orders, items, requests, clients, newProducts, sameArticle, memory: (memory.data ?? []) as WatchData['memory'], suppliers: (suppliers.data ?? []) as WatchData['suppliers'] }; // the check of the orders does not stop for the memory
}
