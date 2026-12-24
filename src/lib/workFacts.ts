import type { WatchData } from './watchdog';
import { parseExpenseLabels } from './expenseLabels';
import { kindOfOrder, nextStep } from './requestFlow';

// How the work goes, in numbers: from these Джорджик sees what takes time and gives ideas. Pure.

const DAY = 86400000;
const middle = (l: number[]) => (l.length ? Math.round([...l].sort((a, b) => a - b)[Math.floor(l.length / 2)] * 10) / 10 : null);
const days = (a: string | null | undefined, b: string | null | undefined) => (a && b && Date.parse(b) >= Date.parse(a) ? [(Date.parse(b) - Date.parse(a)) / DAY] : []);

export function workFacts(d: WatchData, now = new Date()) {
  const recent = (v: string | null | undefined, n = 60) => !!v && now.getTime() - Date.parse(v) < n * DAY;
  const orders = d.orders.filter(o => recent(o.created_at)), ids = new Set(orders.map(o => o.id)), items = d.items.filter(i => ids.has(i.proforma_id));
  const quotes = orders.map(o => Object.values(parseExpenseLabels(o.extra_delivery_label).offers ?? {}).filter(l => l.length).length);
  const seen = new Map<string, Set<string>>();
  for (const i of items) if ((i.article ?? '').trim()) { const k = i.article.trim().toUpperCase(); seen.set(k, (seen.get(k) ?? new Set()).add(i.proforma_id)); }
  const live = d.requests.filter(r => !/⟦lost:/.test(r.comment ?? ''));
  const tally = (l: string[]) => l.reduce<Record<string, number>>((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {});
  return {
    for_days: 60, orders: orders.length, lines: items.length, lines_per_order: orders.length ? Math.round(items.length / orders.length * 10) / 10 : 0,
    middle_days: { created_to_confirmed: middle(orders.flatMap(o => days(o.created_at, o.confirmed ? o.confirmed_at : null))), confirmed_to_paid: middle(orders.flatMap(o => days(o.confirmed_at, o.paid ? o.paid_at : null))), confirmed_to_delivered: middle(orders.flatMap(o => days(o.confirmed_at, o.delivered ? o.delivered_at : null))) },
    orders_with_prices_of_several_suppliers: quotes.filter(Boolean).length,
    lines_without_supplier: items.filter(i => !(i.supplier ?? '').trim()).length, lines_without_buy_price: items.filter(i => !(i.purchase_price > 0)).length,
    repeated_articles: [...seen].filter(([, s]) => s.size > 2).sort((a, b) => b[1].size - a[1].size).slice(0, 10).map(([article, s]) => ({ article, orders: s.size })),
    order_kinds: tally(orders.map(o => kindOfOrder(o, d.requests.find(r => r.proforma_id === o.id)) || 'not_set')),
    requests_by_status: tally(live.map(r => r.status)), confirmed_waiting_for: tally(live.flatMap(r => (r.status === 'confirmed' ? [nextStep(r)?.id ?? 'all_done'] : []))),
    open_requests: d.requests.length, requests_without_reminder: d.requests.filter(r => !/⟦(?:due|lost):/.test(r.comment ?? '') && r.status !== 'confirmed').length,
  };
}
