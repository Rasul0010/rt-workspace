import type { Proforma, ProformaItem } from './supabase';
import { parseExpenseLabels, partialPaid, type PaidHow } from './expenseLabels';
import type { WatchData } from './watchdog';

// What is bought from a supplier and what is still to be paid. Pure: the reports of the server use it too.
// Every sum is counted as in the order itself: the supplier's discount first, then his VAT.

export const sameName = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');
/** A saved supplier. Other names of his in the orders are kept among his kinds as «aka:ARC», so the base needs no new column. */
export interface Named { company: string; nick: string; kinds?: string[] }
const AKA = 'aka:';
export const othersOf = (s: Pick<Named, 'kinds'>) => (s.kinds ?? []).filter(k => k.startsWith(AKA)).map(k => k.slice(AKA.length));
export const withOther = (kinds: string[], name: string) => (othersOf({ kinds }).some(o => sameName(o, name)) ? kinds : [...kinds, AKA + name.trim()]);
export const withoutOther = (kinds: string[], name: string) => kinds.filter(k => !(k.startsWith(AKA) && sameName(k.slice(AKA.length), name)));
/** The supplier is written in an order by the company, by the nickname or by a name joined to him. */
export const isCalled = (s: Named, name: string) => !!name.trim() && (sameName(s.company, name) || sameName(s.nick, name) || othersOf(s).some(o => sameName(o, name)));
/** Whose name it is. His own name goes before a joined one. */
export const whoIs = <T extends Named>(saved: T[], name: string): T | undefined => saved.find(s => isCalled({ company: s.company, nick: s.nick }, name)) ?? saved.find(s => isCalled(s, name));

export type BoughtLine = Pick<ProformaItem, 'id' | 'proforma_id' | 'sort_order' | 'article' | 'brand' | 'description' | 'quantity' | 'purchase_price' | 'supplier' | 'supplier_payment' | 'supplier_paid' | 'purchase_tax_enabled' | 'supplier_discount_percent' | 'supplier_discount_fixed' | 'supplier_discount_mode'>;
export type BoughtOrder = Pick<Proforma, 'id' | 'number' | 'currency' | 'confirmed' | 'confirmed_at' | 'created_at' | 'extra_delivery_label'> & { client_code?: string | null; /** in the archive: everything is settled, also when nobody marked the payment */ archived?: boolean | null; delivered?: boolean | null; paid?: boolean | null; deposit_amount?: number | null; total_amount?: number | null };
export interface StatementLine { id: string; article: string; brand: string; description: string; quantity: number; price: number; /** quantity × price */ sum: number; /** with discount and VAT */ total: number }
/** One payment to the supplier: a part of it, or the rest of his name in the order. Old parts have no date. */
export interface SupplierPayment { on: string; how: PaidHow | ''; sum: number; /** never marked: counted as paid because the order is in the archive */ archive?: boolean }
export interface StatementOrder {
  id: string; number: string; /** for the screen only: the files for the supplier never name the client */ client: string; /** whether the client has paid us for the order */ clientPaid: 'yes' | 'part' | 'no'; currency: string; confirmed: boolean; date: string; /** in the archive or already with the client: nothing more is brought for it */ over: boolean;
  lines: StatementLine[]; goods: number; discount: number; vat: number; total: number; paid: number; left: number; paidOn: string; payments: SupplierPayment[];
  /** lines without a purchase price: the total is not whole yet */ noPrice: number; /** of them not marked as paid */ unknown: number;
}

/** The suppliers are paid in dirhams only, also when the client pays the order in another currency. */
export const SUPPLIER_CURRENCY = 'AED';
const cents = (n: number) => Math.round(n * 100) / 100;
const localDay = (v: string | null | undefined) => { if (!v) return ''; const d = new Date(v); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** A deposit and every part received count; all of it received is paid, also when nobody pressed «Оплачено». */
function clientPaid(o: BoughtOrder): 'yes' | 'part' | 'no' {
  const got = (Number(o.deposit_amount) || 0) + partialPaid(o), total = Number(o.total_amount) || 0;
  return o.paid || (total > 0 && got > total - 0.005) ? 'yes' : got > 0 ? 'part' : 'no';
}
/** Every line with the discount of the supplier, then his VAT. In the order of the lines: a fixed discount is taken once per name, as in the order. */
function priced<T extends BoughtLine>(lines: T[]) {
  const seen = new Set<string>();
  return lines.map(i => {
    const name = (i.supplier ?? '').trim(), price = Number(i.purchase_price) || 0, quantity = Number(i.quantity) || 0, sum = quantity * price;
    const after = (i.supplier_discount_mode ?? 'percent') === 'percent' ? sum * (1 - (i.supplier_discount_percent ?? 0) / 100) : Math.max(0, sum - (seen.has(name) ? 0 : i.supplier_discount_fixed ?? 0));
    seen.add(name);
    const tax = i.purchase_tax_enabled ? after * 0.05 : 0;
    return { i, name, price, quantity, sum, after, tax, total: after + tax };
  });
}
/** A part of the money, laid on the lines that are not paid yet: how much each of them has got in all. `of`: the lines of one order. */
export function spread(of: BoughtLine[], mine: (i: BoughtLine) => boolean, sum: number): { id: string; name: string; was: number; now: number }[] {
  let rest = sum;
  return priced([...of].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))).filter(l => l.name && !l.i.supplier_paid && mine(l.i)).map(l => {
    const was = Math.min(Number(l.i.supplier_payment) || 0, l.total), add = Math.min(Math.max(0, rest), l.total - was); rest -= add;
    return { id: l.i.id, name: l.name, was, now: Math.round((was + add) * 1e4) / 1e4 };
  });
}
/** Still to be paid for these lines. */
export const unpaidOf = (of: BoughtLine[], mine: (i: BoughtLine) => boolean) => cents(priced([...of].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))).filter(l => !l.i.supplier_paid && mine(l.i)).reduce((n, l) => n + l.total - Math.min(Number(l.i.supplier_payment) || 0, l.total), 0));
/** The orders of the supplier, newest first. `items` are his lines only, under any of his names. */
export function statementOf(orders: BoughtOrder[], items: BoughtLine[]): StatementOrder[] {
  const by = new Map<string, BoughtLine[]>();
  for (const i of [...items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))) by.set(i.proforma_id, [...(by.get(i.proforma_id) ?? []), i]);
  return orders.flatMap(o => {
    const mine = by.get(o.id);
    if (!mine) return [];
    let goods = 0, net = 0, vat = 0, paid = 0;
    const paidBy = new Map<string, { sum: number; /** some of his lines are marked as paid */ whole: boolean }>();
    const lines = priced(mine).map(({ i, name, price, quantity, sum, after, tax, total }): StatementLine => {
      const given = i.supplier_paid ? total : Math.min(Number(i.supplier_payment) || 0, total), was = paidBy.get(name) ?? { sum: 0, whole: false };
      goods += sum; net += after; vat += tax; paid += given;
      paidBy.set(name, { sum: was.sum + given, whole: was.whole || !!i.supplier_paid });
      return { id: i.id, article: i.article ?? '', brand: i.brand ?? '', description: i.description ?? '', quantity, price, sum: cents(sum), total: cents(total) };
    });
    const total = cents(net + vat), all = !!o.archived || mine.every(i => i.supplier_paid), labels = parseExpenseLabels(o.extra_delivery_label), dates = labels.supPaid ?? {}, hows = labels.supHow ?? {}, given = labels.supParts ?? {};
    const at = <T,>(of: Record<string, T>, name: string) => of[name] ?? Object.entries(of).find(([n]) => sameName(n, name))?.[1];
    // The parts first, each with its day; what is left of the sum was given with «Оплатил».
    const payments = [...paidBy].flatMap(([n, p]): SupplierPayment[] => {
      let rest = cents(p.sum);
      const parts = (at(given, n) ?? []).flatMap((x): SupplierPayment[] => { const sum = cents(Math.min(x.a, rest)); rest = cents(rest - sum); return sum > 0.004 ? [{ on: x.d, how: x.h, sum }] : []; });
      return rest > 0.004 ? [...parts, { on: p.whole ? at(dates, n) ?? '' : '', how: p.whole ? at(hows, n) ?? '' : '', sum: rest }] : parts;
    });
    if (o.archived && net + vat - paid > 0.004) payments.push({ on: '', how: '', sum: cents(net + vat - paid), archive: true });
    const paidOn = all ? Object.entries(dates).filter(([n]) => mine.some(i => sameName(i.supplier ?? '', n))).map(([, d]) => d).sort().reverse()[0] ?? '' : '';
    return [{ id: o.id, number: o.number, client: (o.client_code ?? '').trim(), clientPaid: clientPaid(o), currency: SUPPLIER_CURRENCY, confirmed: !!o.confirmed, over: !!(o.archived || o.delivered), date: localDay(o.confirmed ? o.confirmed_at || o.created_at : o.created_at), lines,
      goods: cents(goods), discount: cents(goods - net), vat: cents(vat), total, paid: all ? total : cents(paid), left: all ? 0 : cents(total - paid), paidOn, payments, noPrice: lines.filter(l => !(l.price > 0)).length, unknown: o.archived ? 0 : mine.filter(i => !i.supplier_paid && !(Number(i.purchase_price) > 0)).length }];
  }).sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, 'en', { numeric: true }));
}

/** Everything about one supplier in one currency, for the statement of all. Confirmed orders only. */
export interface SupplierAccount { key: string; company: string; nick: string; currency: string; orders: StatementOrder[]; total: number; paid: number; left: number; noPrice: number; /** the oldest order not paid */ since: string; waiting: number }
/** One key for all the names of a saved supplier. */
export const supplierKey = (written: string, saved: Named[]) => (whoIs(saved, written)?.company ?? written).trim().toLowerCase().replace(/\s+/g, ' ');
/** All suppliers written in the orders; all the names of a saved one are together. */
export function accountsOf(orders: BoughtOrder[], items: BoughtLine[], saved: Named[]): SupplierAccount[] {
  const by = new Map<string, { company: string; nick: string; items: BoughtLine[] }>();
  for (const i of items) {
    const written = (i.supplier ?? '').trim();
    if (!written) continue;
    const s = whoIs(saved, written), key = supplierKey(written, saved);
    const of = by.get(key) ?? { company: s?.company ?? written, nick: s?.nick ?? '', items: [] };
    of.items.push(i); by.set(key, of);
  }
  const bought = orders.filter(o => o.confirmed);
  return [...by].flatMap(([key, s]) => {
    const all = statementOf(bought, s.items);
    return [...new Set(all.map(o => o.currency))].map((currency): SupplierAccount => {
      const l = all.filter(o => o.currency === currency), sum = (f: (o: StatementOrder) => number) => cents(l.reduce((n, o) => n + f(o), 0)), open = l.filter(o => o.left > 0.004);
      return { key, company: s.company, nick: s.nick, currency, orders: l, total: sum(o => o.total), paid: sum(o => o.paid), left: sum(o => o.left), noPrice: l.reduce((n, o) => n + o.noPrice, 0), since: open.map(o => o.date).sort()[0] ?? '', waiting: open.length };
    });
  }).sort((a, b) => b.left - a.left || a.company.localeCompare(b.company, 'ru'));
}

export interface SupplierDue { supplier: string; currency: string; /** the oldest order that waits */ since: string; left: number }
/** Still to be paid to the suppliers for confirmed orders in work, the longest wait first. noPrice: not paid and without a purchase price, so not in the sums. */
export function supplierDues(d: Pick<WatchData, 'orders' | 'items' | 'suppliers'>): { due: SupplierDue[]; noPrice: string[] } {
  const open = new Map(d.orders.filter(o => o.confirmed && !o.archived).map(o => [o.id, o])), by = new Map<string, { name: string; items: WatchData['items'] }>(), noPrice = new Map<string, string>();
  for (const i of d.items) {
    const written = (i.supplier ?? '').trim();
    if (!written || !open.has(i.proforma_id)) continue;
    const known = whoIs(d.suppliers ?? [], written), name = known ? known.nick.trim() || known.company.trim() : written, key = name.toLowerCase().replace(/\s+/g, ' ');
    const of = by.get(key) ?? { name, items: [] };
    of.items.push(i); by.set(key, of);
    if (!i.supplier_paid && !((i.purchase_price ?? 0) > 0)) noPrice.set(key, of.name);
  }
  const due = new Map<string, SupplierDue>();
  for (const [key, s] of by) for (const o of statementOf([...open.values()], s.items)) {
    if (!(o.left > 0.004)) continue;
    const k = `${key}|${o.currency}`, x = due.get(k) ?? { supplier: s.name, currency: o.currency, since: o.date, left: 0 };
    x.left = cents(x.left + o.left); if (o.date < x.since) x.since = o.date; due.set(k, x);
  }
  return { due: [...due.values()].sort((a, b) => a.since.localeCompare(b.since) || b.left - a.left), noPrice: [...noPrice.values()] };
}
/** The money is given out on Wednesday and Saturday. Today counts too; the day is the one in Dubai, as in the notification. */
export function nextPayDay(now = new Date()) {
  const today = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Dubai' });
  for (let i = 0; ; i++) {
    const d = new Date(Date.parse(`${today}T12:00:00Z`) + i * 864e5), w = d.getUTCDay();
    if (w === 3 || w === 6) return { day: d.toISOString().slice(0, 10), name: w === 3 ? 'среду' : 'субботу', when: i === 0 ? 'сегодня' : i === 1 ? 'завтра' : '' };
  }
}
