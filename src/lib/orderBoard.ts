import { supabase, type Proforma } from './supabase';
import { offerKey, parseExpenseLabels } from './expenseLabels';
import { cents, orderTotals, plainKey, quotesOf, type PriceLine } from './orderMath';
import type { WatchData } from './watchdog';

// Everything about the prices of one order, counted exactly: whose price is lower, what it all costs
// with each supplier, what can be saved, and advice from it.

export interface Cell { price: number; best: boolean; chosen: boolean }
export interface BoardLine { name: string; brand: string; quantity: number; cells: (Cell | null)[]; sale: number; buy: number; /** sale to purchase */ margin: number | null; profit: number | null }
export interface Advice { text: string; /** what to say to him to have it done */ ask?: string }
export interface Board { currency: string; confirmed: boolean; suppliers: { name: string; lines: number; total: number; cheapest: number }[]; lines: BoardLine[]; totals: ReturnType<typeof orderTotals>; save: number; advice: Advice[] }

export async function loadOrderLines(id: string, owner: string): Promise<{ currency: Proforma['currency']; confirmed: boolean; lines: PriceLine[] }> {
  const [o, items] = await Promise.all([
    supabase.from('proformas').select('currency, confirmed, extra_delivery_label').eq('id', id).eq('owner', owner).maybeSingle(),
    supabase.from('proforma_items').select('article, brand, description, quantity, unit_price, purchase_price, supplier').eq('proforma_id', id).eq('owner', owner).order('sort_order').limit(1000),
  ]);
  if (o.error || items.error || !o.data) throw new Error('Не удалось прочитать заказ');
  const offers = parseExpenseLabels(o.data.extra_delivery_label).offers ?? {};
  return { currency: o.data.currency, confirmed: !!o.data.confirmed, lines: (items.data ?? []).map((i, n) => ({ article: i.article || i.description || '', brand: i.brand ?? '', quantity: Number(i.quantity) || 0, unit_price: i.unit_price ?? 0, purchase_price: i.purchase_price ?? 0, supplier: i.supplier ?? '', offers: offers[offerKey(i.article ?? '', n)] ?? [] })) };
}

const num = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const some = (l: string[]) => `${l.slice(0, 4).join(', ')}${l.length > 4 ? ` и ещё ${l.length - 4}` : ''}`;
/** id: this order; past: all orders, to compare with what was paid before. */
export function boardOf(id: string, o: { currency: Proforma['currency']; confirmed: boolean; lines: PriceLine[] }, past: WatchData | null): Board {
  const { lines, currency } = o, totals = orderTotals(lines), key = (s: string) => s.trim().toLowerCase();
  const suppliers = totals.suppliers.map(s => ({ name: s.supplier, lines: s.lines, total: s.total, cheapest: s.cheapest })).sort((a, b) => b.lines - a.lines || a.total - b.total);
  const table = lines.map((l): BoardLine => {
    const quotes = quotesOf(l), low = quotes[0]?.price;
    return { name: l.article, brand: l.brand, quantity: l.quantity, sale: l.unit_price, buy: l.purchase_price,
      cells: suppliers.map(s => { const q = quotes.filter(x => key(x.supplier) === key(s.name === 'без имени' ? '' : s.name)).sort((a, b) => Number(b.chosen) - Number(a.chosen))[0]; return q ? { price: q.price, best: quotes.length > 1 && q.price === low, chosen: q.chosen } : null; }),
      margin: l.purchase_price > 0 && l.unit_price > 0 ? cents((l.unit_price / l.purchase_price - 1) * 100) : null, profit: l.purchase_price > 0 && l.unit_price > 0 ? cents((l.unit_price - l.purchase_price) * l.quantity) : null };
  });
  const save = cents(lines.reduce((s, l) => s + (l.purchase_price > 0 ? (l.purchase_price - (quotesOf(l)[0]?.price ?? l.purchase_price)) * l.quantity : 0), 0));

  const advice: Advice[] = [], can = !o.confirmed;
  if (save > 0.004) advice.push({ text: `Если взять самые низкие цены, закуп будет меньше на ${num(save)} ${currency}`, ...(can ? { ask: 'Возьми самые низкие цены' } : {}) });
  const one = suppliers.filter(s => s.lines === lines.length && lines.length > 1).sort((a, b) => a.total - b.total)[0];
  if (one && suppliers.length > 1) { const more = cents(one.total - totals.buy_if_cheapest); advice.push({ text: more > 0.004 ? `Всё можно взять у одного: ${one.name}, ${num(one.total)} ${currency}. Это дороже самых низких цен на ${num(more)}` : `${one.name} дешевле всех по всему заказу: ${num(one.total)} ${currency}` }); }
  const below = lines.filter(l => l.unit_price > 0 && l.purchase_price > l.unit_price).map(l => l.article);
  if (below.length) advice.push({ text: `Продажа дешевле закупа: ${some(below)}` });
  const thin = lines.filter(l => l.unit_price > 0 && l.purchase_price > 0 && l.unit_price >= l.purchase_price && l.unit_price < l.purchase_price * 1.05).map(l => l.article);
  if (thin.length) advice.push({ text: `Наценка меньше 5%: ${some(thin)}` });
  if (past) {
    const orders = new Map(past.orders.filter(p => p.id !== id && p.currency === currency).map(p => [p.id, p]));
    const dear: { text: string; over: number }[] = [];
    for (const l of lines) {
      if (!(l.purchase_price > 0) || !plainKey(l.article)) continue;
      const was = past.items.filter(i => i.purchase_price > 0 && orders.has(i.proforma_id) && plainKey(i.article) === plainKey(l.article) && plainKey(i.brand) === plainKey(l.brand)).sort((a, b) => orders.get(b.proforma_id)!.created_at.localeCompare(orders.get(a.proforma_id)!.created_at))[0];
      if (was && l.purchase_price > was.purchase_price * 1.05) dear.push({ over: (l.purchase_price - was.purchase_price) * l.quantity, text: `${l.article}: раньше брали по ${num(was.purchase_price)}${(was.supplier ?? '').trim() ? ` у ${was.supplier.trim()}` : ''}, сейчас ${num(l.purchase_price)}. Попросите скидку` });
    }
    advice.push(...dear.sort((a, b) => b.over - a.over).slice(0, 4).map(x => ({ text: x.text })));
  }
  const none = lines.filter(l => !quotesOf(l).length).map(l => l.article), single = lines.filter(l => quotesOf(l).length === 1).length, unsold = lines.filter(l => !(l.unit_price > 0)).map(l => l.article);
  if (none.length) advice.push({ text: `Нет цены поставщика: ${some(none)}` });
  if (can && single && lines.length > 1) advice.push({ text: `Цена только одного поставщика в строках: ${single}. Спросите ещё у одного` });
  if (unsold.length) advice.push({ text: `Нет цены продажи: ${some(unsold)}` });
  return { currency, confirmed: o.confirmed, suppliers, lines: table, totals, save, advice };
}
