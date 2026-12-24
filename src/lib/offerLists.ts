import type { WatchData } from './watchdog';
import { plainKey } from './orderMath';

// Lists to offer to the clients at the end of the month: articles each of them takes, the most wanted
// first, then what other clients take most often. Only articles: no prices and no quantities.

export interface OfferRow { article: string; brand: string; description: string }
export interface Offer { client: string; rows: OfferRow[]; /** how many of them the client took before; the rest is popular with others */ own: number }
const HALF_YEAR = 183 * 86400000;

export function offerLists(d: WatchData, now = new Date()): Offer[] {
  const orders = new Map(d.orders.filter(o => o.confirmed).map(o => [o.id, o]));
  type Good = OfferRow & { orders: Set<string>; clients: Set<string>; last: string };
  const all = new Map<string, Good>(), mine = new Map<string, Map<string, { orders: Set<string>; last: string }>>();
  for (const i of d.items) {
    const o = orders.get(i.proforma_id), article = (i.article ?? '').trim(), client = (o?.client_code ?? '').trim().toUpperCase();
    if (!o || !plainKey(article)) continue;
    const at = o.confirmed_at ?? o.created_at, k = `${plainKey(article)}|${plainKey(i.brand)}`;
    const g = all.get(k) ?? { article, brand: (i.brand ?? '').trim(), description: '', orders: new Set<string>(), clients: new Set<string>(), last: '' };
    if ((i.description ?? '').trim() && (!g.description || at > g.last)) g.description = i.description.trim();
    if (at > g.last) g.last = at;
    if (now.getTime() - Date.parse(at) < HALF_YEAR) { g.orders.add(o.id); if (client) g.clients.add(client); }
    all.set(k, g);
    if (!client) continue;
    const m = mine.get(client) ?? new Map<string, { orders: Set<string>; last: string }>(), x = m.get(k) ?? { orders: new Set<string>(), last: '' };
    x.orders.add(o.id); if (at > x.last) x.last = at; m.set(k, x); mine.set(client, m);
  }
  const popular = [...all].filter(([, g]) => g.clients.size > 1).sort((a, b) => b[1].clients.size - a[1].clients.size || b[1].orders.size - a[1].orders.size || b[1].last.localeCompare(a[1].last));
  const plain = (k: string): OfferRow => { const { article, brand, description } = all.get(k)!; return { article, brand, description }; };
  return [...mine].map(([client, m]) => {
    const own = [...m].sort((a, b) => b[1].orders.size - a[1].orders.size || b[1].last.localeCompare(a[1].last)).slice(0, 100).map(([k]) => k);
    return { client, own: own.length, rows: [...own, ...popular.filter(([k]) => !m.has(k)).slice(0, 15).map(([k]) => k)].map(plain) };
  }).sort((a, b) => a.client.localeCompare(b.client));
}
/** Every article of all lists once: to ask the suppliers for prices. */
export function forSuppliers(list: Offer[]): OfferRow[] {
  const m = new Map<string, OfferRow>();
  for (const r of list.flatMap(o => o.rows)) m.set(`${plainKey(r.article)}|${plainKey(r.brand)}`, r);
  return [...m.values()].sort((a, b) => a.brand.localeCompare(b.brand) || a.article.localeCompare(b.article, 'en', { numeric: true }));
}
/** From the evening of the last day of a month until the 7th. */
export const offersDue = (now = new Date()) => now.getDate() <= 7 || (new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getDate() === 1 && now.getHours() >= 19);
