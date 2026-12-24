import { supabase, productPriceByCurrency, type Product, type Proforma, type ProformaItem } from './supabase';
import type { DogAction, DogLine, Place } from './dogActions';
import { DELIVERY_ZONES, offerKey, parseExpenseLabels, serializeExpenseLabels } from './expenseLabels';
import { setOrderGroup } from './orderGroup';
import { cents, plainKey, quotesOf, withQuote, withSupplier, type PriceLine } from './orderMath';
import { openOrder } from './openOrder';

// Джорджик fills an order: creates it, writes suppliers' prices and sale prices. Only after the
// user's «да», only while the order is not confirmed. Same rows as the order form (ProformaForm).

type Work = PriceLine & { row: ProformaItem | null; line?: DogLine };
const blankItem = { uom: 'PCS', supplier_payment: 0, purchase_tax_enabled: false, supplier_paid: false, supplier_discount_percent: 0, supplier_discount_fixed: 0, supplier_discount_mode: 'percent' as const };
function check(error: unknown) { if (error) throw new Error('Не сохранилось. Попробуйте ещё раз'); }

export function totalOf(o: Pick<Proforma, 'discount_mode' | 'discount_fixed' | 'discount_percent' | 'tax_percent' | 'extra_expenses'>, lines: { quantity: number; unit_price: number }[]): number {
  const sub = lines.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  const after = sub - (o.discount_mode === 'fixed' ? o.discount_fixed ?? 0 : sub * (o.discount_percent ?? 0) / 100);
  return after + after * (o.tax_percent ?? 0) / 100 + (o.extra_expenses ?? 0);
}

/** The order must not be open with unsaved changes: saving the form would undo what he wrote. */
export function guardOpen(id: string) {
  const o = openOrder();
  if (o?.id === id && o.dirty) throw new Error('Заказ открыт и в нём есть несохранённое. Сначала сохраните его');
}

/** Catalogue rows for the lines: the same article, and the same brand when it is named. */
async function catalogue(lines: DogLine[]): Promise<(Product | null)[]> {
  const names = [...new Set(lines.map(l => l.article.trim()).filter(Boolean).flatMap(a => [a, a.toUpperCase(), a.toLowerCase()]))];
  const rows: Product[] = [];
  for (let i = 0; i < names.length; i += 100) {
    const { data, error } = await supabase.from('products').select('*').in('article', names.slice(i, i + 100)).limit(1000);
    check(error);
    rows.push(...(data ?? []) as Product[]);
  }
  return lines.map(l => {
    const list = rows.filter(p => plainKey(p.article) === plainKey(l.article));
    return l.brand.trim() ? list.find(p => plainKey(p.brand) === plainKey(l.brand)) ?? null : list.length === 1 ? list[0] : null;
  });
}
const newItem = (l: DogLine, p: Product | null, supplier: string, currency: Proforma['currency'], owner: string) => ({
  ...blankItem, owner, product_id: p?.id ?? null, article: p?.article ?? l.article.trim(), brand: p?.brand ?? l.brand.trim(), description: p?.description || l.description.trim(), origin: p?.origin ?? '', uom: p?.uom ?? 'PCS',
  quantity: l.quantity > 0 ? l.quantity : 1, unit_price: l.sale > 0 ? l.sale : p ? productPriceByCurrency(p, currency) || 0 : 0,
  purchase_price: l.buy > 0 ? l.buy : 0, supplier: l.buy > 0 || l.supplier || supplier ? (l.supplier || supplier).trim() : '',
});

/** Two last digits of the client's phone and the next number, as in the order form. */
async function nextNumber(phones: string): Promise<string> {
  const digits = phones.replace(/\D/g, ''), now = new Date();
  const prefix = digits.length >= 2 ? digits.slice(-2) : `PRO-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-`;
  const { data, error } = await supabase.from('proformas').select('number').eq('trashed', false).like('number', `${prefix}%`).limit(1000);
  check(error);
  const short = digits.length >= 2;
  const max = Math.max(0, ...((data ?? []) as { number: string }[]).map(p => p.number).filter(n => (short ? /^\d{4}$/.test(n) : true)).map(n => parseInt(n.slice(prefix.length)) || 0));
  return prefix + String(max + 1).padStart(short ? 2 : 3, '0');
}

export async function createOrder(a: DogAction, owner: string): Promise<{ said: string; place: Place | null }> {
  const code = a.client.trim();
  const { data: found, error: e1 } = await supabase.from('clients').select('code, name, phones').eq('owner', owner).ilike('code', code.replace(/[\\%_]/g, '\\$&')).limit(1);
  check(e1);
  const client = (found ?? [])[0] as { code: string; name: string; phones: string } | undefined;
  if (!client) throw new Error(`Клиента ${code} нет в списке. Сначала создайте его`);
  if (!(DELIVERY_ZONES as readonly string[]).includes(a.zone)) throw new Error('Не понял местоположение: Дубай или Джебель-Али');
  if (!a.order_type) throw new Error('Не понял тип заказа: кэш, B2B или NA');
  const lines = a.lines.filter(l => l.article.trim() || l.description.trim());
  const [goods, number] = await Promise.all([catalogue(lines), nextNumber(client.phones ?? '')]);
  const items = lines.map((l, i) => newItem(l, goods[i], a.supplier, a.currency, owner));
  const { data: made, error } = await supabase.from('proformas').insert([{
    number, client: client.name, client_code: client.code, currency: a.currency, discount_percent: 0, discount_mode: 'percent', discount_fixed: 0, tax_percent: 0, purchase_tax_global: false, notes: '',
    extra_delivery_cost: 0, extra_delivery_label: serializeExpenseLabels({ cost: '', delivery: '', zone: a.zone, orderType: a.order_type }), extra_cost_on_invoice: true, extra_expenses: 0, deposit_amount: 0, delivery_location: '', profit_hidden: false,
    total_amount: items.reduce((s, i) => s + i.quantity * i.unit_price, 0), confirmed: false, paid: false, delivered: false, archived: false, trashed: false, owner,
  }]).select('id').maybeSingle();
  check(error);
  const id = (made as { id: string } | null)?.id;
  if (!id) throw new Error('Не сохранилось. Попробуйте ещё раз');
  const trouble: string[] = [];
  if (items.length) { const r = await supabase.from('proforma_items').insert(items.map((i, n) => ({ ...i, sort_order: n, proforma_id: id }))); if (r.error) trouble.push('товары не записались, добавьте их ещё раз'); }
  // The request it came from is linked; without one a new card appears in «Запросы», as in the form.
  const linked = a.id ? await supabase.from('requests').update({ proforma_id: id }).eq('id', a.id).eq('owner', owner).is('proforma_id', null).select('id') : null;
  if (!linked?.data?.length) {
    const r = await supabase.from('requests').insert([{ title: client.code, comment: number, status: 'recieved', sort_order: 0, owner, proforma_id: id, archived: false, check_paid: false, check_suppliers_paid: false, check_delivered: false, check_archived: false, color: '#f4b942' }]);
    if (r.error) trouble.push('запрос не создался');
  }
  if (a.order_type !== 'cash' && await setOrderGroup(owner, { id, number, client_code: client.code }, a.order_type === 'na' ? 'gsn' : 'b2b')) trouble.push('запрос не перенёсся в свою группу');
  return { said: `Готово, заказ ${client.code} создан${items.length ? `, товаров ${items.length}` : ''}${trouble.length ? `. Но ${trouble.join(', ')}` : ''}`, place: { section: 'order', focus: id, confirmed: false } };
}

/** order_prices, choose_supplier, markup: one way in and one way out for the lines of an order. */
export async function fillOrder(a: DogAction, owner: string): Promise<{ said: string; place: Place | null }> {
  guardOpen(a.id);
  const [got, had] = await Promise.all([
    supabase.from('proformas').select('*').eq('id', a.id).eq('owner', owner).eq('trashed', false).is('merged_into', null).maybeSingle(),
    supabase.from('proforma_items').select('*').eq('proforma_id', a.id).eq('owner', owner).order('sort_order').limit(1000),
  ]);
  check(got.error); check(had.error);
  const o = got.data as Proforma | null;
  if (!o) throw new Error('Заказ не найден');
  if (o.confirmed) throw new Error('Заказ уже подтверждён. Цены в нём меняйте сами через «Изменить»');
  if (a.type === 'order_prices' && a.currency !== o.currency && a.lines.some(l => l.buy > 0 || l.sale > 0)) throw new Error(`Заказ в ${o.currency}, а цены в ${a.currency}. Скажите курс`);
  const labels = parseExpenseLabels(o.extra_delivery_label);
  const rows = (had.data ?? []) as ProformaItem[];
  let work: Work[] = rows.map((r, i) => ({ row: r, article: r.article ?? '', brand: r.brand ?? '', quantity: Number(r.quantity) || 0, unit_price: r.unit_price ?? 0, purchase_price: r.purchase_price ?? 0, supplier: r.supplier ?? '', offers: labels.offers?.[offerKey(r.article ?? '', i)] ?? [] }));
  const find = (l: DogLine) => {
    const list = work.flatMap((w, i) => (plainKey(w.article) && plainKey(w.article) === plainKey(l.article) ? [i] : []));
    const exact = l.brand.trim() ? list.filter(i => plainKey(work[i].brand) === plainKey(l.brand)) : list;
    if (exact.length > 1) throw new Error(`${l.article} в заказе несколько раз. Назовите бренд`);
    return exact[0] ?? (l.brand.trim() && list.length === 1 && !work[list[0]].brand.trim() ? list[0] : -1);
  };
  const fresh: DogLine[] = [];
  let goods: (Product | null)[] = [];
  let changed = 0, said: string;
  const put = (i: number, w: Work) => { if (JSON.stringify(w) !== JSON.stringify(work[i])) changed++; work[i] = w; };
  if (a.type === 'order_prices') {
    for (const l of a.lines) {
      if (!l.article.trim() && !l.description.trim()) continue;
      const i = l.article.trim() ? find(l) : -1;
      if (i < 0) { fresh.push(l); continue; }
      let w = work[i];
      if (l.buy > 0) w = withQuote(w, (l.supplier || a.supplier).trim(), l.buy);
      if (l.sale > 0) w = { ...w, unit_price: l.sale };
      if (l.quantity > 0) w = { ...w, quantity: l.quantity };
      put(i, w);
    }
    goods = await catalogue(fresh);
    work = [...work, ...fresh.map((l, n) => ({ row: null, line: { ...l, article: goods[n]?.article ?? l.article }, ...(({ article, brand, quantity, unit_price, purchase_price, supplier }) => ({ article, brand, quantity, unit_price, purchase_price, supplier }))(newItem(l, goods[n], a.supplier, o.currency, owner)), offers: [] }))];
    said = `Готово${changed ? `, изменил строк: ${changed}` : ''}${fresh.length ? `, добавил товаров: ${fresh.length}` : ''}`;
  } else if (a.type === 'choose_supplier') {
    if (a.lines.length) for (const l of a.lines) { const i = find(l); if (i < 0) throw new Error(`${l.article} нет в заказе`); const s = (l.supplier || a.supplier).trim(); if (s && !quotesOf(work[i]).some(q => plainKey(q.supplier) === plainKey(s))) throw new Error(`У поставщика ${s} нет цены на ${l.article}`); put(i, withSupplier(work[i], s)); }
    else work.forEach((w, i) => { if (!a.supplier || quotesOf(w).some(q => plainKey(q.supplier) === plainKey(a.supplier))) put(i, withSupplier(w, a.supplier)); });
    said = changed ? `Готово, поменял поставщика в строках: ${changed}` : 'Эти поставщики уже стоят';
  } else {
    if (!(a.percent > 0) || a.percent > 1000) throw new Error('Не понял, сколько процентов добавить');
    const only = new Set(a.lines.map(find));
    let skipped = 0;
    work.forEach((w, i) => { if (a.lines.length && !only.has(i)) return; if (!(w.purchase_price > 0)) { skipped++; return; } put(i, { ...w, unit_price: cents(w.purchase_price * (1 + a.percent / 100)) }); });
    said = `Готово, цены продажи посчитал в строках: ${changed}${skipped ? `. Без цены закупа осталось: ${skipped}` : ''}`;
  }
  if (!changed && !fresh.length) return { said: a.type === 'choose_supplier' ? said : 'Всё это уже записано', place: { section: 'order', focus: o.id, confirmed: false } };

  const offers = Object.fromEntries(work.flatMap((w, i) => (w.offers.length ? [[offerKey(w.article, i), w.offers]] : [])));
  // First the order itself, only if nobody changed it meanwhile; then its lines.
  const lock = await supabase.from('proformas').update({ extra_delivery_label: serializeExpenseLabels({ ...labels, offers }), total_amount: totalOf(o, work), updated_at: new Date().toISOString() }).eq('id', o.id).eq('owner', owner).eq('updated_at', o.updated_at).select('id');
  check(lock.error);
  if (!lock.data?.length) throw new Error('Заказ только что изменили. Попробуйте ещё раз');
  const was = new Map(rows.map(r => [r.id, r]));
  const edits = work.flatMap(w => {
    const r = w.row && was.get(w.row.id);
    if (!r || (r.unit_price === w.unit_price && r.purchase_price === w.purchase_price && (r.supplier ?? '') === w.supplier && Number(r.quantity) === w.quantity)) return [];
    return [supabase.from('proforma_items').update({ unit_price: w.unit_price, purchase_price: w.purchase_price, supplier: w.supplier, quantity: w.quantity }).eq('id', r.id).eq('owner', owner).select('id')];
  });
  const adds = fresh.length ? [supabase.from('proforma_items').insert(fresh.map((l, n) => ({ ...newItem(l, goods[n], a.supplier, o.currency, owner), proforma_id: o.id, sort_order: rows.length + n }))).select('id')] : [];
  const bad = (await Promise.all([...edits, ...adds])).filter(r => r.error || !r.data?.length).length;
  if (bad) throw new Error('Часть строк не записалась. Проверьте заказ и повторите');
  return { said, place: { section: 'order', focus: o.id, confirmed: false } };
}

/* ---------- Chats of an order ---------- */
export interface ChatRow { id: number; chat: number; role: 'user' | 'assistant'; text: string; data: { cards?: unknown[]; files?: string[] } | null; created_at: string }
export async function loadChats(order: string): Promise<ChatRow[]> {
  const { data, error } = await supabase.from('dog_messages').select('id, chat, role, text, data, created_at').eq('proforma_id', order).order('id', { ascending: false }).limit(300);
  if (error) throw new Error('Чат не загрузился');
  return ((data ?? []) as ChatRow[]).reverse();
}
export async function saveLine(order: string, chat: number, role: ChatRow['role'], text: string, data: ChatRow['data']): Promise<number | null> {
  const r = await supabase.from('dog_messages').insert({ proforma_id: order, chat, role, text: text.slice(0, 20000), data }).select('id').maybeSingle();
  return r.error ? null : (r.data as { id: number } | null)?.id ?? null;
}
export const saveCards = (id: number, data: ChatRow['data']) => supabase.from('dog_messages').update({ data }).eq('id', id);
