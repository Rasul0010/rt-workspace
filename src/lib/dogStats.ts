import type { WatchData } from './watchdog';
import { KIND_NAME, kindOfOrder } from './requestFlow';

// Exact figures for an analysis: counted here, so the AI only explains them. Sales only: purchase
// and profit stay in the section with its own password.

const cents = (n: number) => Math.round(n * 100) / 100;
const day = (v: string) => new Date(Date.parse(v) + 4 * 3600000).toISOString().slice(0, 10); // Dubai
interface Sum { orders: number; total: number }
const add = (m: Map<string, Sum>, k: string, v: number) => { const s = m.get(k) ?? { orders: 0, total: 0 }; s.orders++; s.total = cents(s.total + v); m.set(k, s); };

export function statsOf(d: WatchData) {
  const sold = d.orders.filter(o => o.confirmed), byId = new Map(sold.map(o => [o.id, o]));
  const months = new Map<string, Sum>(), clients = new Map<string, Sum>(), kinds = new Map<string, Sum>(), all = new Map<string, Sum>();
  for (const o of sold) {
    const v = o.total_amount ?? 0, month = day(o.confirmed_at ?? o.created_at).slice(0, 7);
    add(months, `${month}|${o.currency}`, v); add(clients, `${(o.client_code ?? '').trim()}|${o.currency}`, v); add(all, o.currency, v);
    const kind = kindOfOrder(o, d.requests.find(r => r.proforma_id === o.id)); add(kinds, `${kind ? KIND_NAME[kind] : 'вид не указан'}|${o.currency}`, v);
  }
  const goods = new Map<string, { article: string; brand: string; currency: string; orders: Set<string>; quantity: number; total: number }>(), brands = new Map<string, { brand: string; currency: string; quantity: number; total: number }>();
  for (const i of d.items) {
    const o = byId.get(i.proforma_id), q = Number(i.quantity) || 0;
    if (!o || !(i.article ?? '').trim()) continue;
    const k = `${i.article.trim().toLowerCase()}|${(i.brand ?? '').trim().toLowerCase()}|${o.currency}`, g = goods.get(k) ?? { article: i.article.trim(), brand: (i.brand ?? '').trim(), currency: o.currency, orders: new Set<string>(), quantity: 0, total: 0 };
    g.orders.add(o.id); g.quantity += q; g.total = cents(g.total + q * i.unit_price); goods.set(k, g);
    const bk = `${(i.brand ?? '').trim().toUpperCase()}|${o.currency}`, b = brands.get(bk) ?? { brand: (i.brand ?? '').trim().toUpperCase(), currency: o.currency, quantity: 0, total: 0 };
    b.quantity += q; b.total = cents(b.total + q * i.unit_price); brands.set(bk, b);
  }
  const split = (m: Map<string, Sum>, name: string) => [...m].map(([k, v]) => { const [a, currency] = k.split('|'); return { [name]: a, currency, orders: v.orders, total: v.total, average: cents(v.total / v.orders), share_percent: cents((v.total / (all.get(currency)!.total || 1)) * 100) }; });
  return {
    all: [...all].map(([currency, v]) => ({ currency, orders: v.orders, total: v.total, average: cents(v.total / v.orders) })),
    months: split(months, 'month').sort((a, b) => String(b.month).localeCompare(String(a.month))).slice(0, 24),
    kinds: split(kinds, 'kind'),
    clients: split(clients, 'client').sort((a, b) => b.total - a.total).slice(0, 40),
    articles: [...goods.values()].sort((a, b) => b.orders.size - a.orders.size || b.total - a.total).slice(0, 30).map(g => ({ ...g, orders: g.orders.size })),
    brands: [...brands.values()].sort((a, b) => b.total - a.total).slice(0, 20),
  };
}
