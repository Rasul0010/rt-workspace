import { supabase, productPriceByCurrency, type Product, type Proforma } from './supabase';
import type { DogAction, DogLine, Place } from './dogActions';
import { DELIVERY_ZONES, serializeExpenseLabels } from './expenseLabels';
import { setOrderGroup } from './orderGroup';
import { cents, plainKey, quotesOf, withQuote, withSupplier, type PriceLine } from './orderMath';
import { openOrder } from './openOrder';

// Джорджик fills an order: creates it, writes suppliers' prices and sale prices. Only after the
// user's «да». An existing smeta is changed only in its open form, after «Изменить».

/** A new order starts with the tax on, as in the order form. */
const NEW_TAX = 5;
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
    number, client: client.name, client_code: client.code, currency: a.currency, discount_percent: 0, discount_mode: 'percent', discount_fixed: 0, tax_percent: NEW_TAX, purchase_tax_global: false, notes: '',
    extra_delivery_cost: 0, extra_delivery_label: serializeExpenseLabels({ cost: '', delivery: '', zone: a.zone, orderType: a.order_type }), extra_cost_on_invoice: true, extra_expenses: 0, deposit_amount: 0, delivery_location: '', profit_hidden: false,
    total_amount: totalOf({ discount_mode: 'percent', discount_fixed: 0, discount_percent: 0, tax_percent: NEW_TAX, extra_expenses: 0 }, items), confirmed: false, paid: false, delivered: false, archived: false, trashed: false, owner,
  }]).select('id').maybeSingle();
  check(error);
  const id = (made as { id: string } | null)?.id;
  if (!id) throw new Error('Не сохранилось. Попробуйте ещё раз');
  const trouble: string[] = [];
  if (items.length) { const r = await supabase.from('proforma_items').insert(items.map((i, n) => ({ ...i, sort_order: n, proforma_id: id }))); if (r.error) trouble.push('товары не записались, добавьте их ещё раз'); }
  // The request it came from is linked; without one a new card appears in «Запросы», as in the form.
  const linked = a.id ? await supabase.from('requests').update({ proforma_id: id }).eq('id', a.id).eq('owner', owner).is('proforma_id', null).select('id') : null;
  if (!linked?.data?.length) {
    const r = await supabase.from('requests').insert([{ title: client.code, comment: number, status: 'recieved', sort_order: 0, owner, proforma_id: id, archived: false, check_paid: false, check_suppliers_paid: false, check_delivered: false, check_archived: false, color: '#5b8def' }]);
    if (r.error) trouble.push('запрос не создался');
  }
  if (a.order_type !== 'cash' && await setOrderGroup(owner, { id, number, client_code: client.code }, a.order_type === 'na' ? 'gsn' : 'b2b')) trouble.push('запрос не перенёсся в свою группу');
  return { said: `Готово, заказ ${client.code} создан${items.length ? `, товаров ${items.length}` : ''}${trouble.length ? `. Но ${trouble.join(', ')}` : ''}`, place: { section: 'order', focus: id, confirmed: false } };
}

/** Changes of a smeta: only after the user pressed «Изменить» in it. */
export const EDITS: DogAction['type'][] = ['order_prices', 'choose_supplier', 'markup'];
export const PRESS_EDIT = 'Нажмите в смете «Изменить» и скажите «да», тогда внесу.';
export const canEdit = (id: string) => { const o = openOrder(); return o?.id === id && !!o.apply; };

/** Puts the change into the open form; the user looks at it and saves it. */
export async function fillOrder(a: DogAction): Promise<{ said: string; place: Place | null }> {
  const o = openOrder();
  if (o?.id !== a.id || !o.apply) throw new Error(PRESS_EDIT);
  return { said: await o.apply(a), place: null };
}

export interface FormLine extends PriceLine { key: string }
/** order_prices, choose_supplier, markup on the lines of the form: what to change and what to add. */
export async function workOut(a: DogAction, currency: Proforma['currency'], had: FormLine[], owner: string): Promise<{ said: string; edits: Map<string, PriceLine>; adds: ReturnType<typeof newItem>[] }> {
  if (a.type === 'order_prices' && a.currency !== currency && a.lines.some(l => l.buy > 0 || l.sale > 0)) throw new Error(`Заказ в ${currency}, а цены в ${a.currency}. Скажите курс`);
  const work: FormLine[] = [...had];
  const edits = new Map<string, PriceLine>();
  const find = (l: DogLine) => {
    const list = work.flatMap((w, i) => (plainKey(w.article) && plainKey(w.article) === plainKey(l.article) ? [i] : []));
    const exact = l.brand.trim() ? list.filter(i => plainKey(work[i].brand) === plainKey(l.brand)) : list;
    if (exact.length > 1) throw new Error(`${l.article} в заказе несколько раз. Назовите бренд`);
    return exact[0] ?? (l.brand.trim() && list.length === 1 && !work[list[0]].brand.trim() ? list[0] : -1);
  };
  const fresh: DogLine[] = [];
  let adds: ReturnType<typeof newItem>[] = [];
  let said: string;
  const put = (i: number, w: FormLine) => { if (JSON.stringify(w) !== JSON.stringify(work[i])) edits.set(w.key, w); work[i] = w; };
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
    const goods = await catalogue(fresh);
    adds = fresh.map((l, n) => newItem(l, goods[n], a.supplier, currency, owner));
    said = `Внёс${edits.size ? `, изменил строк: ${edits.size}` : ''}${adds.length ? `, добавил товаров: ${adds.length}` : ''}`;
  } else if (a.type === 'choose_supplier') {
    if (a.lines.length) for (const l of a.lines) { const i = find(l); if (i < 0) throw new Error(`${l.article} нет в заказе`); const s = (l.supplier || a.supplier).trim(); if (s && !quotesOf(work[i]).some(q => plainKey(q.supplier) === plainKey(s))) throw new Error(`У поставщика ${s} нет цены на ${l.article}`); put(i, withSupplier(work[i], s)); }
    else work.forEach((w, i) => { if (!a.supplier || quotesOf(w).some(q => plainKey(q.supplier) === plainKey(a.supplier))) put(i, withSupplier(w, a.supplier)); });
    said = `Поменял поставщика в строках: ${edits.size}`;
  } else {
    if (!(a.percent > 0) || a.percent > 1000) throw new Error('Не понял, сколько процентов добавить');
    const only = new Set(a.lines.map(find));
    let skipped = 0;
    work.forEach((w, i) => { if (a.lines.length && !only.has(i)) return; if (!(w.purchase_price > 0)) { skipped++; return; } put(i, { ...w, unit_price: cents(w.purchase_price * (1 + a.percent / 100)) }); });
    said = `Цены продажи посчитал в строках: ${edits.size}${skipped ? `. Без цены закупа осталось: ${skipped}` : ''}`;
  }
  if (!edits.size && !adds.length) return { said: a.type === 'choose_supplier' ? 'Эти поставщики уже стоят' : 'Всё это уже записано', edits, adds };
  return { said: `${said}. Проверьте и нажмите «Сохранить»`, edits, adds };
}

export interface ChatRow { id: number; chat: number; role: 'user' | 'assistant'; text: string; data: { cards?: unknown[]; files?: string[] } | null; created_at: string }
/** Also the chats of the orders that were merged into this one: they get numbers of their own (1001, 2001…). */
export async function loadChats(order: string): Promise<ChatRow[]> {
  const { data, error } = await supabase.from('dog_messages').select('id, chat, role, text, data, created_at, proforma_id, proformas!inner(id)').or(`id.eq.${order},merged_into.eq.${order}`, { referencedTable: 'proformas' }).order('id', { ascending: false }).limit(300);
  if (error) throw new Error('Чат не загрузился');
  const rows = ((data ?? []) as unknown as (ChatRow & { proforma_id: string })[]).reverse(), from = [...new Set(rows.map(r => r.proforma_id).filter(id => id !== order))].sort();
  return rows.map(r => (r.proforma_id === order ? r : { ...r, chat: r.chat + 1000 * (from.indexOf(r.proforma_id) + 1) }));
}

export interface ChatOrder { id: string; client: string; number: string; confirmed: boolean; archived: boolean; last: string; at: string }
/** All orders that have a chat, the newest talk first. Orders in the trash are left out. */
export async function listChats(owner: string): Promise<ChatOrder[]> {
  const fields = 'id, number, client_code, confirmed, archived, trashed, merged_into';
  type Row = { id: string; number: string | null; client_code: string | null; confirmed: boolean; archived: boolean; trashed: boolean; merged_into: string | null };
  const { data, error } = await supabase.from('proformas').select(`${fields}, dog_messages!inner(text, created_at)`).eq('owner', owner)
    .order('id', { referencedTable: 'dog_messages', ascending: false }).limit(1, { referencedTable: 'dog_messages' }).limit(1000);
  if (error) throw new Error('Чаты не загрузились');
  const rows = (data ?? []) as unknown as (Row & { dog_messages: { text: string; created_at: string }[] })[];
  const orders = new Map<string, Row>(rows.map(r => [r.id, r])), missing = [...new Set(rows.flatMap(r => (r.merged_into && !orders.has(r.merged_into) ? [r.merged_into] : [])))];
  if (missing.length) {
    const more = await supabase.from('proformas').select(fields).in('id', missing);
    if (more.error) throw new Error('Чаты не загрузились');
    for (const r of (more.data ?? []) as Row[]) orders.set(r.id, r);
  }
  const out = new Map<string, ChatOrder>();
  for (const r of rows) {
    const o = r.merged_into ? orders.get(r.merged_into) : r, m = r.dog_messages[0];
    if (!o || o.trashed || !m || (out.get(o.id)?.at ?? '') >= m.created_at) continue;
    out.set(o.id, { id: o.id, client: o.client_code ?? '', number: o.number ?? '', confirmed: o.confirmed, archived: o.confirmed && o.archived, last: m.text.replace(/^(?:## |- )/gm, '').replace(/\s*[|\n]+\s*/g, ' ').trim().slice(0, 90), at: m.created_at });
  }
  return [...out.values()].sort((a, b) => b.at.localeCompare(a.at));
}
export async function saveLine(order: string, chat: number, role: ChatRow['role'], text: string, data: ChatRow['data']): Promise<number | null> {
  const r = await supabase.from('dog_messages').insert({ proforma_id: order, chat, role, text: text.slice(0, 20000), data }).select('id').maybeSingle();
  return r.error ? null : (r.data as { id: number } | null)?.id ?? null;
}
export const saveCards = (id: number, data: ChatRow['data']) => supabase.from('dog_messages').update({ data }).eq('id', id);
