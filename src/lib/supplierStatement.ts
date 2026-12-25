import { supabase, type Proforma, type ProformaItem } from './supabase';
import { parseExpenseLabels } from './expenseLabels';
import { isCalled, sameName, type Supplier } from './suppliers';

// What was bought from one supplier: by order, by part and in all. Every sum is counted as in the
// order itself: the supplier's discount first, then his VAT.

export type BoughtLine = Pick<ProformaItem, 'id' | 'proforma_id' | 'sort_order' | 'article' | 'brand' | 'description' | 'quantity' | 'purchase_price' | 'supplier' | 'supplier_payment' | 'supplier_paid' | 'purchase_tax_enabled' | 'supplier_discount_percent' | 'supplier_discount_fixed' | 'supplier_discount_mode'>;
export type BoughtOrder = Pick<Proforma, 'id' | 'number' | 'currency' | 'confirmed' | 'confirmed_at' | 'created_at' | 'extra_delivery_label'>;
export interface StatementLine { id: string; article: string; brand: string; description: string; quantity: number; price: number; /** quantity × price */ sum: number; /** with discount and VAT */ total: number }
export interface StatementOrder {
  id: string; number: string; currency: string; confirmed: boolean; date: string;
  lines: StatementLine[]; goods: number; discount: number; vat: number; total: number; paid: number; left: number; paidOn: string;
  /** lines without a purchase price: the total is not whole yet */ noPrice: number;
}
export interface StatementGood { key: string; article: string; brand: string; quantity: number; total: number; orders: number; last: number; min: number; max: number }

export const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const showDay = (d: string) => (d ? d.split('-').reverse().join('.') : '');
const cents = (n: number) => Math.round(n * 100) / 100;
const localDay = (v: string | null | undefined) => { if (!v) return ''; const d = new Date(v); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** The orders of the supplier, newest first. `items` are his lines only, under any of his names. */
export function statementOf(orders: BoughtOrder[], items: BoughtLine[]): StatementOrder[] {
  const by = new Map<string, BoughtLine[]>();
  for (const i of [...items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))) by.set(i.proforma_id, [...(by.get(i.proforma_id) ?? []), i]);
  return orders.flatMap(o => {
    const mine = by.get(o.id);
    if (!mine) return [];
    let goods = 0, net = 0, vat = 0, paid = 0;
    const seen = new Set<string>(); // a fixed discount is taken once per name, as in the order
    const lines = mine.map((i): StatementLine => {
      const name = (i.supplier ?? '').trim(), price = Number(i.purchase_price) || 0, quantity = Number(i.quantity) || 0, sum = quantity * price;
      const after = (i.supplier_discount_mode ?? 'percent') === 'percent' ? sum * (1 - (i.supplier_discount_percent ?? 0) / 100) : Math.max(0, sum - (seen.has(name) ? 0 : i.supplier_discount_fixed ?? 0));
      seen.add(name);
      const tax = i.purchase_tax_enabled ? after * 0.05 : 0, total = after + tax;
      goods += sum; net += after; vat += tax; paid += i.supplier_paid ? total : Math.min(Number(i.supplier_payment) || 0, total);
      return { id: i.id, article: i.article ?? '', brand: i.brand ?? '', description: i.description ?? '', quantity, price, sum: cents(sum), total: cents(total) };
    });
    const total = cents(net + vat), all = mine.every(i => i.supplier_paid), dates = parseExpenseLabels(o.extra_delivery_label).supPaid ?? {};
    const paidOn = all ? Object.entries(dates).filter(([n]) => mine.some(i => sameName(i.supplier ?? '', n))).map(([, d]) => d).sort().reverse()[0] ?? '' : '';
    return [{ id: o.id, number: o.number, currency: o.currency || 'AED', confirmed: !!o.confirmed, date: localDay(o.confirmed ? o.confirmed_at || o.created_at : o.created_at), lines,
      goods: cents(goods), discount: cents(goods - net), vat: cents(vat), total, paid: all ? total : cents(paid), left: all ? 0 : cents(total - paid), paidOn, noPrice: lines.filter(l => !(l.price > 0)).length }];
  }).sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, 'en', { numeric: true }));
}

export function totalsOf(list: StatementOrder[]) {
  const sum = (f: (o: StatementOrder) => number) => cents(list.reduce((s, o) => s + f(o), 0));
  return { orders: list.length, goods: sum(o => o.goods), discount: sum(o => o.discount), vat: sum(o => o.vat), total: sum(o => o.total), paid: sum(o => o.paid), left: sum(o => o.left), noPrice: list.reduce((s, o) => s + o.noPrice, 0) };
}

/** The same part in several orders is one row, the largest sum first. `list` is newest first. */
export function goodsOf(list: StatementOrder[]): StatementGood[] {
  const by = new Map<string, StatementGood & { in: Set<string> }>();
  for (const o of list) for (const l of o.lines) {
    const key = `${l.article}|${l.brand}`.toLowerCase().replace(/[^a-zа-я\d|]/g, ''), v = by.get(key) ?? { key, article: l.article, brand: l.brand, quantity: 0, total: 0, orders: 0, last: 0, min: 0, max: 0, in: new Set<string>() };
    v.quantity += l.quantity; v.total = cents(v.total + l.total); v.in.add(o.id); v.orders = v.in.size;
    if (l.price > 0) { v.last ||= l.price; v.min = v.min ? Math.min(v.min, l.price) : l.price; v.max = Math.max(v.max, l.price); }
    by.set(key, v);
  }
  return [...by.values()].sort((a, b) => b.total - a.total || a.article.localeCompare(b.article));
}

const ITEM = 'id, proforma_id, sort_order, article, brand, description, quantity, purchase_price, supplier, supplier_payment, supplier_paid, purchase_tax_enabled, supplier_discount_percent, supplier_discount_fixed, supplier_discount_mode';
/** A failed query stops the statement: never a sum without some of the orders. */
export async function loadStatement(owner: string, supplier: Pick<Supplier, 'company' | 'nick'>): Promise<StatementOrder[]> {
  const names = [supplier.nick, supplier.company].map(n => n.trim()).filter((n, i, l) => n && l.findIndex(x => sameName(x, n)) === i);
  const found = new Map<string, BoughtLine>();
  await Promise.all(names.map(async n => {
    const like = `%${n.replace(/[\\%_]/g, '\\$&').replace(/\s+/g, '%')}%`;
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('proforma_items').select(ITEM).eq('owner', owner).ilike('supplier', like).order('id').range(from, from + 999);
      if (error) throw new Error('Не получилось загрузить закупки');
      for (const i of (data ?? []) as BoughtLine[]) if (isCalled(supplier, i.supplier ?? '')) found.set(i.id, i);
      if ((data ?? []).length < 1000) return;
    }
  }));
  const items = [...found.values()], ids = [...new Set(items.map(i => i.proforma_id))], parts: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100));
  const orders = (await Promise.all(parts.map(async p => {
    const { data, error } = await supabase.from('proformas').select('id, number, currency, confirmed, confirmed_at, created_at, extra_delivery_label').eq('owner', owner).eq('trashed', false).is('merged_into', null).in('id', p);
    if (error) throw new Error('Не получилось загрузить заказы');
    return (data ?? []) as BoughtOrder[];
  }))).flat();
  return statementOf(orders, items);
}
