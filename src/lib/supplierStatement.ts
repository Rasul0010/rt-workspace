import { keeper, keptOf } from './keep';
import { supabase } from './supabase';
import { accountsOf, isCalled, othersOf, type Named, sameName, statementOf, type SupplierAccount, type BoughtLine, type BoughtOrder, type StatementOrder } from './supplierSums';
export type { StatementOrder, SupplierAccount } from './supplierSums';

// What was bought from one supplier: by order, by part and in all. Every sum is counted as in the
// order itself: the supplier's discount first, then his VAT.

export interface StatementGood { key: string; article: string; brand: string; quantity: number; total: number; orders: number; last: number; min: number; max: number }

export const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const showDay = (d: string) => (d ? d.split('-').reverse().join('.') : '');
/** «2 января» on the screen; the year only when the day is more than half a year away. The files keep showDay. */
export const showDate = (d: string) => {
  const at = new Date(`${d.slice(0, 10)}T12:00:00`);
  if (isNaN(at.getTime())) return showDay(d);
  const day = at.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  return Math.abs(at.getTime() - Date.now()) < 183 * 864e5 ? day : `${day} ${at.getFullYear()}`;
};
const cents = (n: number) => Math.round(n * 100) / 100;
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
export async function loadStatement(owner: string, supplier: Named): Promise<StatementOrder[]> {
  const names = [supplier.nick, supplier.company, ...othersOf(supplier)].map(n => n.trim()).filter((n, i, l) => n && l.findIndex(x => sameName(x, n)) === i);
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
    const { data, error } = await supabase.from('proformas').select('id, number, client_code, currency, confirmed, confirmed_at, created_at, archived, delivered, paid, deposit_amount, total_amount, extra_delivery_label').eq('owner', owner).eq('trashed', false).is('merged_into', null).in('id', p);
    if (error) throw new Error('Не получилось загрузить заказы');
    return (data ?? []) as BoughtOrder[];
  }))).flat();
  return statementOf(orders, items);
}

type Raw = { items: BoughtLine[]; orders: BoughtOrder[] };
let going: { owner: string; at: number; fresh: () => boolean; raw: Promise<Raw> } | null = null;
/** The orders and what was bought. Asked for twice at once, they are read once; after any change they are read anew. */
export function readBought(owner: string): Promise<Raw> {
  if (going && going.owner === owner && Date.now() - going.at < 3000 && going.fresh()) return going.raw;
  const key = `bought|${owner}`, k = keeper(key, ['proforma_items', 'proformas']);
  const mine = { owner, at: Date.now(), fresh: k.fresh, raw: bought(owner) };
  going = mine;
  mine.raw.then(r => k.put(r), () => { if (going === mine) going = null; });
  return mine.raw;
}
/** All suppliers at once: what was bought, paid and is still owed. */
export async function loadAccounts(owner: string, saved: Named[]): Promise<SupplierAccount[]> {
  const { orders, items } = await readBought(owner);
  return accountsOf(orders, items, saved);
}
/** The same as it was seen last, if nothing has changed here since. */
export function seenAccounts(owner: string, saved: Named[] | null): SupplierAccount[] | null {
  const r = saved && keptOf<Raw>(`bought|${owner}`);
  return r ? accountsOf(r.orders, r.items, saved) : null;
}
async function bought(owner: string): Promise<Raw> {
  const all = async <T,>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, failed: string) => {
    const out: T[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await page(from, from + 999);
      if (error) throw new Error(failed);
      out.push(...((data ?? []) as T[]));
      if (((data ?? []) as T[]).length < 1000) return out;
    }
  };
  const [items, orders] = await Promise.all([
    all<BoughtLine>((a, b) => supabase.from('proforma_items').select(ITEM).eq('owner', owner).not('supplier', 'is', null).order('id').range(a, b), 'Не получилось загрузить закупки'),
    all<BoughtOrder>((a, b) => supabase.from('proformas').select('id, number, client_code, currency, confirmed, confirmed_at, created_at, archived, delivered, paid, deposit_amount, total_amount, extra_delivery_label').eq('owner', owner).eq('confirmed', true).eq('trashed', false).is('merged_into', null).order('id').range(a, b), 'Не получилось загрузить заказы'),
  ]);
  return { items, orders };
}
