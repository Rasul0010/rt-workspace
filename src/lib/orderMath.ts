import type { SupplierOffer } from './supabase';

// Prices of one order, counted exactly: used by the site and by the server for Джорджик, so he
// never has to count by himself. Pure functions.

export interface PriceLine { article: string; brand: string; quantity: number; unit_price: number; purchase_price: number; supplier: string; offers: SupplierOffer[] }
export const cents = (n: number) => Math.round(n * 100) / 100;
export const plainKey = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-zа-я\d]/g, '');
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** All known supplier prices of a line, the cheapest first; chosen = the one in the order. */
export function quotesOf(l: PriceLine): (SupplierOffer & { chosen: boolean })[] {
  const own = l.purchase_price > 0 ? [{ supplier: l.supplier, price: l.purchase_price, chosen: true }] : [];
  return [...own, ...l.offers.filter(o => o.price > 0).map(o => ({ supplier: o.supplier, price: o.price, chosen: false }))].sort((a, b) => a.price - b.price || Number(b.chosen) - Number(a.chosen));
}

/** A new price of a supplier. Nobody chosen yet: he is chosen; else his price is kept beside. */
export function withQuote<T extends PriceLine>(l: T, supplier: string, price: number): T {
  if (!(l.purchase_price > 0) && (!l.supplier.trim() || same(l.supplier, supplier))) return { ...l, supplier, purchase_price: price, offers: l.offers.filter(o => !same(o.supplier, supplier)) };
  if (same(l.supplier, supplier)) return { ...l, purchase_price: price };
  const i = l.offers.findIndex(o => same(o.supplier, supplier));
  return { ...l, offers: i < 0 ? [...l.offers, { supplier, price }] : l.offers.map((o, j) => (j === i ? { ...o, price } : o)) };
}

/** Takes this supplier (or the cheapest one, when none is named) for the line; the one before is kept beside. */
export function withSupplier<T extends PriceLine>(l: T, supplier = ''): T {
  const q = supplier ? quotesOf(l).find(x => same(x.supplier, supplier)) : quotesOf(l)[0];
  if (!q || q.chosen) return l;
  const offers = l.offers.filter(o => !(same(o.supplier, q.supplier) && o.price === q.price));
  if (l.purchase_price > 0 || l.supplier.trim()) offers.push({ supplier: l.supplier, price: l.purchase_price });
  return { ...l, supplier: q.supplier, purchase_price: q.price, offers: offers.filter(o => o.supplier.trim() || o.price > 0) };
}

/** Totals of the order as it stands, and by supplier for the lines he has a price for. */
export function orderTotals(lines: PriceLine[]) {
  const bought = lines.filter(l => l.purchase_price > 0), buy = cents(bought.reduce((s, l) => s + l.quantity * l.purchase_price, 0)), sale = cents(lines.reduce((s, l) => s + l.quantity * l.unit_price, 0));
  const best = cents(lines.reduce((s, l) => s + l.quantity * (quotesOf(l)[0]?.price ?? 0), 0));
  const by = new Map<string, { supplier: string; lines: number; total: number; cheapest: number }>();
  for (const l of lines) for (const q of quotesOf(l)) {
    const k = q.supplier.trim().toLowerCase(), v = by.get(k) ?? { supplier: q.supplier.trim() || 'без имени', lines: 0, total: 0, cheapest: 0 };
    v.lines++; v.total = cents(v.total + l.quantity * q.price); if (q.price === quotesOf(l)[0].price) v.cheapest++;
    by.set(k, v);
  }
  const ready = lines.length > 0 && bought.length === lines.length && lines.every(l => l.unit_price > 0);
  return { lines: lines.length, buy, sale, buy_if_cheapest: best, profit: ready ? cents(sale - buy) : null, margin_percent: ready && buy > 0 ? cents((sale / buy - 1) * 100) : null,
    without_buy: lines.length - bought.length, without_sale: lines.filter(l => !(l.unit_price > 0)).length, suppliers: [...by.values()] };
}
