import { supabase } from './supabase';
import { parseExpenseLabels, serializeExpenseLabels, type PaidHow } from './expenseLabels';
import { supplierKey } from './supplierSums';

// «Оплатил» in «Поставщики → Оплата»: the same as «Paid» at the supplier inside the order,
// without opening it. Everything is read fresh, so what was changed in the order meanwhile stays.

type Saved = Parameters<typeof supplierKey>[1];
/** What to put back with «Отменить». */
export interface PaidUndo { order: string; ids: string[]; names: string[]; dates: Record<string, string>; hows: Record<string, PaidHow>; request: boolean }
interface Line { id: string; supplier: string | null; supplier_paid: boolean | null }
const fail = () => new Error('Не получилось сохранить оплату. Проверьте интернет и попробуйте ещё раз');

async function readOrder(owner: string, id: string) {
  const [o, l] = await Promise.all([
    supabase.from('proformas').select('id, extra_delivery_label').eq('id', id).eq('owner', owner).single(),
    supabase.from('proforma_items').select('id, supplier, supplier_paid').eq('proforma_id', id).eq('owner', owner).limit(1000),
  ]);
  if (o.error || l.error || !o.data) throw fail();
  return { labels: parseExpenseLabels(o.data.extra_delivery_label as string | null), lines: (l.data ?? []) as Line[] };
}
async function write(owner: string, id: string, labels: ReturnType<typeof parseExpenseLabels>, ids: string[], paid: boolean) {
  // The day and the way first: without the mark on the goods they are not shown, so a break between the two does no harm.
  const a = await supabase.from('proformas').update({ extra_delivery_label: serializeExpenseLabels(labels), updated_at: new Date().toISOString() }).eq('id', id).eq('owner', owner).select('id');
  if (a.error || !a.data?.length) throw fail();
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100), b = await supabase.from('proforma_items').update({ supplier_paid: paid }).in('id', part).eq('owner', owner).select('id');
    if (b.error || b.data?.length !== part.length) throw fail();
  }
}
/** The mark «suppliers paid» of the request: as «Сохранить» in the order does it. */
const sync = (owner: string, id: string, value: boolean) => supabase.from('requests').update({ check_suppliers_paid: value, updated_at: new Date().toISOString() }).eq('proforma_id', id).eq('owner', owner).eq('archived', false);
const everyPaid = (l: Line[]) => { const w = l.filter(i => (i.supplier ?? '').trim()); return w.length > 0 && w.every(i => i.supplier_paid); };

export async function paySupplier(owner: string, order: string, key: string, saved: Saved, how: PaidHow): Promise<PaidUndo> {
  const { labels, lines } = await readOrder(owner, order);
  const mine = lines.filter(i => (i.supplier ?? '').trim() && !i.supplier_paid && supplierKey(i.supplier!, saved) === key), ids = mine.map(i => i.id);
  if (!ids.length) throw new Error('Здесь уже нечего оплачивать. Обновите страницу');
  const names = [...new Set(mine.map(i => i.supplier!.trim()))], day = new Date().toLocaleDateString('sv-SE');
  const dates = { ...labels.supPaid }, hows = { ...labels.supHow };
  const undo: PaidUndo = { order, ids, names, dates: Object.fromEntries(names.filter(n => dates[n]).map(n => [n, dates[n]])), hows: Object.fromEntries(names.filter(n => hows[n]).map(n => [n, hows[n]])), request: false };
  for (const n of names) { dates[n] = day; hows[n] = how; }
  await write(owner, order, { ...labels, supPaid: dates, supHow: hows }, ids, true);
  if (everyPaid(lines.map(i => (ids.includes(i.id) ? { ...i, supplier_paid: true } : i)))) { undo.request = true; await sync(owner, order, true); }
  return undo;
}
/** The goods of one supplier in the order that are not paid yet: they are marked when the bookkeeper gives the money. */
export interface Cover { items: string[]; names: string[] }
export async function coverOf(owner: string, order: string, key: string, saved: Saved): Promise<Cover> {
  const mine = (await readOrder(owner, order)).lines.filter(i => (i.supplier ?? '').trim() && !i.supplier_paid && supplierKey(i.supplier!, saved) === key);
  return { items: mine.map(i => i.id), names: [...new Set(mine.map(i => i.supplier!.trim()))] };
}
export async function undoPaid(owner: string, u: PaidUndo): Promise<void> {
  const { labels } = await readOrder(owner, u.order), dates = { ...labels.supPaid }, hows = { ...labels.supHow };
  for (const n of u.names) { delete dates[n]; delete hows[n]; }
  await write(owner, u.order, { ...labels, supPaid: { ...dates, ...u.dates }, supHow: { ...hows, ...u.hows } }, u.ids, false);
  if (u.request) await sync(owner, u.order, false);
}
