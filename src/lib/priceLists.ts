import { keyOf } from './bigTable';
import { cents } from './orderMath';

// Price lists of the suppliers. Looks articles up in all of them and counts the variants for an order: the lowest
// prices, everything from one supplier, another brand. Used by the site and by the server for Джорджик; pure but for
// the reading, and nothing here writes.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
export interface ListOffer { supplier: string; list: string; date: string; article: string; brand: string; description: string; price: number; currency: string; stock: number | null }
export type Offers = Record<string, ListOffer[]>;
interface ListRow { id: string; name: string; currency: string; created_at: string; /** as in the orders: the nickname, without one the company */ supplier: string; company: string }
interface PriceRow { id: number; list_id: string; key: string; article: string; brand: string; description: string; price: number | string; stock: number | string | null }

/** The dirham is fixed to the dollar; other currencies are not compared. */
export const USD_AED = 3.6725;
export function inCurrency(price: number, from: string, to: string): number | null {
  if (from === to) return price;
  if (from === 'USD' && to === 'AED') return cents(price * USD_AED);
  if (from === 'AED' && to === 'USD') return cents(price / USD_AED);
  return null;
}

/** Finished lists with the names of their suppliers. No tables yet → none. */
export async function readyLists(db: Db, owner: string): Promise<ListRow[]> {
  const [lists, companies] = await Promise.all([
    db.from('supplier_price_lists').select('id, supplier_id, name, currency, created_at').eq('owner', owner).eq('ready', true).order('created_at', { ascending: false }).limit(1000),
    db.from('suppliers').select('id, company, nick').eq('owner', owner).limit(1000),
  ]);
  if (lists.error || companies.error) return [];
  const names = new Map(((companies.data ?? []) as { id: string; company: string; nick: string }[]).map(c => [c.id, c]));
  return ((lists.data ?? []) as (ListRow & { supplier_id: string })[]).flatMap(l => { const s = names.get(l.supplier_id); return s ? [{ id: l.id, name: l.name, currency: l.currency, created_at: l.created_at, supplier: (s.nick ?? '').trim() || s.company, company: s.company }] : []; });
}

const COLS = 'id, list_id, key, article, brand, description, price, stock';
function group(rows: PriceRow[], lists: ListRow[]): Offers {
  const by = new Map(lists.map((l, i) => [l.id, { ...l, i }])), out: Offers = {}, seen = new Set<string>();
  // The newest list of a supplier wins for the same article and brand.
  for (const r of rows.filter(x => by.has(x.list_id)).sort((a, b) => by.get(a.list_id)!.i - by.get(b.list_id)!.i || b.id - a.id)) {
    const l = by.get(r.list_id)!, k = `${l.supplier}|${r.key}|${r.brand.trim().toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    (out[r.key] ??= []).push({ supplier: l.supplier, list: l.name, date: l.created_at.slice(0, 10), article: r.article, brand: r.brand, description: r.description, price: Number(r.price) || 0, currency: l.currency, stock: r.stock === null ? null : Number(r.stock) });
  }
  return out;
}

/** Offers for these articles, by keyOf(article). Throws when the base did not answer: «нет в прайсах» is never a guess. */
export async function offersFor(db: Db, owner: string, articles: string[], lists?: ListRow[]): Promise<Offers> {
  const all = lists ?? await readyLists(db, owner), keys = [...new Set(articles.map(keyOf))].filter(k => k.length > 1 && k.length <= 120);
  if (!all.length || !keys.length) return {};
  const parts = Array.from({ length: Math.ceil(keys.length / 100) }, (_, i) => keys.slice(i * 100, i * 100 + 100));
  const rows = (await Promise.all(parts.map(async part => {
    const got: PriceRow[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from('supplier_prices').select(COLS).eq('owner', owner).in('key', part).order('id').range(from, from + 999);
      if (error) throw error;
      got.push(...((data ?? []) as PriceRow[]));
      if ((data ?? []).length < 1000) return got;
    }
  }))).flat();
  return group(rows, all);
}

export interface PriceQuery { articles?: string[]; supplier?: string; brand?: string; in_stock?: boolean; limit?: number }
/** A question to the price lists: by articles (also by the beginning of one), or what a supplier has. */
export async function askLists(db: Db, owner: string, q: PriceQuery) {
  const every = await readyLists(db, owner), name = (q.supplier ?? '').trim().toLowerCase(), lists = every.filter(l => !name || l.supplier.toLowerCase().includes(name) || l.company.toLowerCase().includes(name));
  const about = [...new Map(lists.map(l => [l.id, `${l.supplier}: «${l.name}» от ${l.created_at.slice(0, 10)}, ${l.currency}`])).values()].slice(0, 40);
  if (!lists.length) return { error: every.length ? `у поставщика «${q.supplier}» прайс-листа нет` : 'прайс-листов пока нет', suppliers: [...new Set(every.map(l => l.supplier))] };
  const brand = (q.brand ?? '').trim().toLowerCase(), fits = (o: ListOffer) => (!brand || o.brand.toLowerCase().includes(brand)) && (!q.in_stock || o.stock === null || o.stock > 0);
  const show = (o: ListOffer) => ({ supplier: o.supplier, article: o.article, brand: o.brand || undefined, name: o.description || undefined, price: o.price ? `${o.price} ${o.currency}` : 'нет цены', stock: o.stock ?? 'не указано', list_date: o.date });
  if (q.articles?.length) {
    const asked = q.articles.slice(0, 500), found = await offersFor(db, owner, asked, lists), missing: string[] = [], similar: Record<string, unknown[]> = {};
    const out: Record<string, unknown[]> = {};
    for (const a of asked) { const l = (found[keyOf(a)] ?? []).filter(fits).sort(byPrice); if (l.length) out[a] = l.slice(0, 12).map(show); else missing.push(a); }
    await Promise.all(missing.slice(0, 20).map(async a => {
      const k = keyOf(a);
      if (k.length < 4) return;
      const { data } = await db.from('supplier_prices').select(COLS).eq('owner', owner).like('key', `${k}%`).order('id', { ascending: false }).limit(30);
      const l = Object.values(group((data ?? []) as PriceRow[], lists)).flat().filter(fits).sort(byPrice);
      if (l.length) similar[a] = l.slice(0, 8).map(show);
    }));
    return { lists: about, offers: out, not_found: missing.filter(a => !similar[a]), similar };
  }
  let ask = db.from('supplier_prices').select(COLS, { count: 'exact' }).eq('owner', owner).in('list_id', lists.slice(0, 60).map(l => l.id));
  if (brand) ask = ask.ilike('brand', `%${brand.replace(/[%_\\,()]/g, ' ')}%`);
  if (q.in_stock) ask = ask.gt('stock', 0);
  const { data, count, error } = await ask.order('id').limit(Math.min(200, Math.max(1, q.limit ?? 50)));
  if (error) throw error;
  return { lists: about, rows_in_all: count, shown: Object.values(group((data ?? []) as PriceRow[], lists)).flat().map(show) };
}
const byPrice = (a: ListOffer, b: ListOffer) => Number(!a.price) - Number(!b.price) || (inCurrency(a.price, a.currency, 'AED') ?? a.price) - (inCurrency(b.price, b.currency, 'AED') ?? b.price);

/* ---------- Variants for an order ---------- */
export interface NeedLine { article: string; brand: string; quantity: number; /** what is in the order now */ buy: number }
export interface Pick { supplier: string; price: number; date: string; stock: number | null; brand: string }
export interface VariantLine { article: string; brand: string; quantity: number; buy: number; /** the same goods, the cheapest first */ offers: Pick[]; /** another brand, cheaper than what there is */ other: Pick | null }
export interface Variants {
  lines: VariantLine[]; found: number;
  /** the lowest price of every line that is in the lists */ cheapest: { total: number; suppliers: string[] };
  /** one supplier for all he has, the one with most lines first */ single: { supplier: string; lines: number; total: number }[];
  /** against the purchase prices in the order */ save: number;
  short: string[]; missing: string[];
}
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\d]+/gu, '');
export function variantsOf(need: NeedLine[], offers: Offers, currency: string): Variants {
  const lines = need.filter(l => keyOf(l.article)).map((l): VariantLine => {
    const all = (offers[keyOf(l.article)] ?? []).flatMap((o): Pick[] => { const price = o.price > 0 ? inCurrency(o.price, o.currency, currency) : null; return price === null ? [] : [{ supplier: o.supplier, price, date: o.date, stock: o.stock, brand: o.brand }]; })
      .sort((a, b) => Number(a.stock === 0) - Number(b.stock === 0) || a.price - b.price);
    const same = (p: Pick) => !plain(l.brand) || !plain(p.brand) || plain(l.brand) === plain(p.brand), own = all.filter(same);
    const now = own[0]?.price ?? l.buy, other = all.filter(p => !same(p) && p.stock !== 0).sort((a, b) => a.price - b.price)[0];
    return { ...l, offers: own, other: other && (!(now > 0) || other.price < now) ? other : null };
  });
  const there = lines.filter(l => l.offers.length && l.offers[0].stock !== 0), by = new Map<string, { supplier: string; lines: number; total: number }>();
  for (const l of there) for (const name of new Set(l.offers.filter(o => o.stock !== 0).map(o => o.supplier))) {
    const v = by.get(name) ?? { supplier: name, lines: 0, total: 0 }, p = l.offers.find(o => o.supplier === name && o.stock !== 0)!;
    v.lines++; v.total = cents(v.total + p.price * l.quantity); by.set(name, v);
  }
  return {
    lines, found: there.length,
    cheapest: { total: cents(there.reduce((s, l) => s + l.offers[0].price * l.quantity, 0)), suppliers: [...new Set(there.map(l => l.offers[0].supplier))] },
    single: [...by.values()].sort((a, b) => b.lines - a.lines || a.total - b.total),
    save: cents(there.reduce((s, l) => s + Math.max(0, l.buy > 0 ? l.buy - l.offers[0].price : 0) * l.quantity, 0)),
    short: there.filter(l => l.offers[0].stock !== null && l.offers[0].stock < l.quantity).map(l => l.article),
    missing: lines.filter(l => !there.includes(l)).map(l => l.article),
  };
}
/** Every offer of the lists as a line for «order_prices»: the cheapest first, so it is the one chosen when nobody is. */
export const linesFromLists = (v: Variants) => v.lines.flatMap(l => [...new Map([...l.offers].reverse().map(o => [o.supplier, o])).values()].reverse().filter(o => o.stock !== 0)
  .map(o => ({ article: l.article, brand: l.brand, description: '', quantity: 0, supplier: o.supplier, buy: o.price, sale: 0 })));
/** Pieces of a text that may be articles: with a digit, four signs or more. */
export const articlesIn = (text: string) => [...new Set(text.match(/[\p{L}\d][\p{L}\d./-]*\d[\p{L}\d./-]*/gu) ?? [])].filter(w => keyOf(w).length >= 4).slice(0, 300);
