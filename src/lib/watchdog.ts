import type { Client, OrderRequest, Product, Proforma, ProformaItem } from './supabase';
import { invoiceDue } from './expenseLabels';
import { sayCode, sayCodes } from './clientCodes';
import { articlesIn, variantsOf, type Offers } from './priceLists';
import { keyOf } from './bigTable';
import { KIND_NAME, STAGE_TODO, kindOfOrder, nextStep } from './requestFlow';

// Checks of the watch dog: used by the site (WatchDog.tsx) and by the daily walk on the server
// (supabase/functions/dog). Pure functions: rows in → findings out. Every finding is named by the
// client's code, not by the order number.
// No profit and no «Кто даст» here: those sections have their own password.

export type Target = { type: 'order'; id: string; confirmed: boolean } | { type: 'request'; id: string } | null;
export interface Finding { id: string; level: 'urgent' | 'note'; /** client code */ client: string; text: string; target: Target; /** what to do about it */ todo?: string }
type ShortProduct = Pick<Product, 'id' | 'article' | 'brand'> & { created_at?: string };
export type WatchItem = Pick<ProformaItem, 'id' | 'proforma_id' | 'article' | 'brand' | 'description' | 'supplier' | 'quantity' | 'purchase_price' | 'unit_price' | 'supplier_paid' | 'sort_order' | 'supplier_payment' | 'purchase_tax_enabled' | 'supplier_discount_percent' | 'supplier_discount_fixed' | 'supplier_discount_mode'>;
export interface WatchData {
  orders: Proforma[];
  items: WatchItem[]; // of all orders: older ones are the price history
  requests: OrderRequest[];
  clients: Pick<Client, 'id' | 'code' | 'phones' | 'country' | 'created_at'>[];
  newProducts: ShortProduct[];
  sameArticle: ShortProduct[];
  /** from the price lists of the suppliers */ offers?: Offers;
  /** all the names of a supplier: an order has one of them */ suppliers?: { company: string; nick: string; kinds?: string[] }[];
  /** «запомни…» with a day to remind */ memory?: { id: number; text: string; client: string; remind_on: string }[];
}

const PRODUCTS = 'Товары';
const DAY = 86400000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
export const daysBetween = (iso: string, now: Date) => Math.max(0, Math.round((midnight(now) - midnight(new Date(iso))) / DAY));
export const plural = (n: number, one: string, few: string, many: string) => /^[a-z]/i.test(one) ? `${n} ${n === 1 ? one : many}` : `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;
const daysWord = (n: number) => plural(n, 'день', 'дня', 'дней');
/** How long ago, said in days: «сегодня», «вчера», «4 дня назад». Джорджик never names a past date. */
export const ago = (n: number) => (n <= 0 ? 'сегодня' : n === 1 ? 'вчера' : `${daysWord(n)} назад`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const money = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const isOpen = (p: Proforma) => !(p.confirmed && p.archived);
const dateOf = (p: Proforma) => (p.confirmed && p.confirmed_at) || p.created_at;
export const clientOf = (p: Proforma) => (p.client_code ?? '').trim() || 'Без кода клиента';
const some = (list: string[]) => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ` и ещё ${list.length - 3}` : ''}`;

export interface ClientFacts { code: string; orders: number; lastOrderDays: number | null; usualGapDays: number | null; openOrders: number; openRequests: number }
/** How often each client orders, by code. */
export function clientFacts(d: WatchData, now = new Date()): ClientFacts[] {
  return d.clients.filter(c => norm(c.code)).map(c => {
    const own = d.orders.filter(p => norm(p.client_code) === norm(c.code));
    const days = [...new Set(own.map(p => iso(new Date(p.created_at))))].sort();
    const gaps = days.slice(1).map((x, i) => Math.round((Date.parse(x) - Date.parse(days[i])) / DAY)).sort((a, b) => a - b);
    return {
      code: c.code.trim(), orders: own.length,
      lastOrderDays: days.length ? daysBetween(days[days.length - 1] + 'T12:00:00', now) : null,
      usualGapDays: gaps.length >= 2 ? gaps[Math.floor(gaps.length / 2)] : null,
      openOrders: own.filter(isOpen).length,
      openRequests: d.requests.filter(r => norm(r.title) === norm(c.code) && r.status !== 'confirmed' && !/ ⟦lost:/.test(r.comment ?? '')).length,
    };
  });
}

// What to do about each kind of finding, by the beginning of its id.
const TODO: Record<string, string> = {
  'delivered-unpaid': 'Напомните клиенту об оплате', unpaid: 'Напомните клиенту об оплате', undelivered: 'Организуйте доставку и сообщите клиенту',
  'supplier-unpaid': 'Заплатите поставщикам или отметьте оплату', 'smeta-old': 'Спросите клиента, подтверждает ли он заказ', missing: 'Дозаполните заказ', lists: 'Сравните варианты и добавьте цены',
  'unknown-client': 'Исправьте код или добавьте клиента', 'below-cost': 'Проверьте цены продажи', dearer: 'Проверьте цену закупа', cheaper: 'Проверьте цену для клиента',
  'same-number': 'Исправьте номер', due: 'Свяжитесь с клиентом и поставьте новую дату', 'no-answer': 'Ответьте клиенту', idle: 'Узнайте, что решил клиент, и поставьте напоминание',
  'paid-mismatch': 'Сверьте отметку оплаты', 'delivered-mismatch': 'Сверьте отметку доставки', 'client-empty': 'Дополните карточку клиента', 'same-code': 'Уберите лишний код',
  quiet: 'Напишите клиенту, предложите товар', 'same-product': 'Проверьте дубль',
};

export function inspect(d: WatchData, now = new Date()): Finding[] {
  const out: Finding[] = [];
  const today = iso(now);
  const itemsOf = new Map<string, WatchItem[]>();
  for (const i of d.items) { const l = itemsOf.get(i.proforma_id); if (l) l.push(i); else itemsOf.set(i.proforma_id, [i]); }
  const codes = new Set(d.clients.map(c => norm(c.code)).filter(Boolean));
  const requestOf = new Map(d.requests.filter(r => r.proforma_id).map(r => [r.proforma_id!, r]));
  const byDate = [...d.orders].sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Orders
  for (const p of d.orders.filter(isOpen)) {
    const client = clientOf(p);
    const target: Target = { type: 'order', id: p.id, confirmed: p.confirmed };
    const age = daysBetween(dateOf(p), now);
    const order = `Заказ был ${ago(age)}`;
    const add = (rule: string, level: Finding['level'], text: string, todo?: string) => out.push({ id: `${rule}:${p.id}`, level, client, text, target, todo });
    const items = itemsOf.get(p.id) ?? [];

    if (p.confirmed) {
      const due = invoiceDue(p);
      if (due > 0.004 && p.delivered && daysBetween(p.delivered_at ?? dateOf(p), now) >= 3) add('delivered-unpaid', 'urgent', `${order}, доставлен, но не оплачен: ${money(due)} ${p.currency}`);
      else if (due > 0.004 && age >= 7) add('unpaid', 'urgent', `${order}, не оплачен: ${money(due)} ${p.currency}`);
      // Goods in stock should be on the way; a factory order or a new arrival is waited for.
      const kind = kindOfOrder(p, requestOf.get(p.id));
      if (!p.delivered && age >= 14) {
        if (kind === 'b2b' || kind === 'na') add('undelivered', 'note', `${order}, ${KIND_NAME[kind]}, ждём ${kind === 'b2b' ? 'товар от завода' : 'новое поступление'}`, `Уточните срок у ${kind === 'b2b' ? 'завода' : 'поставщика'} и сообщите клиенту`);
        else add('undelivered', 'urgent', `${order}, ${kind ? 'товар в наличии, ' : ''}не доставлен`);
      }
      if (p.paid) {
        const left = [...new Set(items.filter(i => (i.supplier ?? '').trim() && !i.supplier_paid).map(i => i.supplier.trim()))];
        if (left.length) add('supplier-unpaid', 'note', `${order}, клиент оплатил, поставщикам не отмечено: ${left.join(', ')}`);
      }
    } else if (age >= 14) add('smeta-old', 'note', `${order}, не подтверждён`);

    if (!p.confirmed && d.offers) {
      const v = variantsOf(items.map(i => ({ article: i.article ?? '', brand: i.brand ?? '', quantity: Number(i.quantity) || 0, buy: i.purchase_price ?? 0 })), d.offers, p.currency);
      const useful = v.lines.some(l => l.offers.length && l.offers[0].stock !== 0 && (!(l.buy > 0) || l.offers[0].price < l.buy));
      if (useful) add('lists', 'note', `${order}: в прайс-листах есть ${v.found} из ${plural(v.lines.length, 'товара', 'товаров', 'товаров')}, дешевле всего у ${some(v.cheapest.suppliers)}`);
    }
    // A new smeta is still being filled in: look at it from the 3rd day.
    if (p.confirmed || age >= 3) {
      const miss: string[] = [];
      const count = (f: (i: WatchItem) => boolean, label: string) => { const n = items.filter(f).length; if (n) miss.push(`${label}: ${n}`); };
      count(i => !(i.supplier ?? '').trim(), 'без поставщика');
      count(i => !(i.purchase_price > 0), 'без цены закупа');
      count(i => !(i.unit_price > 0), 'без цены продажи');
      if (!items.length) miss.push('нет ни одного товара');
      if (miss.length) add('missing', 'note', `${order}, не заполнено: ${miss.join(', ')}`);
    }
    if (norm(p.client_code) && codes.size && !codes.has(norm(p.client_code))) add('unknown-client', 'note', `${order}, такого кода нет в списке клиентов`);

    // Articles: compare with the last order that had the same one in the same currency.
    const below: string[] = [], dearer: string[] = [], cheaper: string[] = [];
    const before = byDate.filter(o => o.id !== p.id && o.currency === p.currency && o.created_at < p.created_at).reverse();
    for (const i of items) {
      const name = i.article || i.description;
      if (i.unit_price > 0 && i.purchase_price > i.unit_price) below.push(name);
      if (!norm(i.article)) continue;
      const same = (o: Proforma) => itemsOf.get(o.id)?.find(x => norm(x.article) === norm(i.article) && norm(x.brand) === norm(i.brand));
      const bought = before.map(same).find(x => x && x.purchase_price > 0);
      if (bought && i.purchase_price > bought.purchase_price * 1.1) dearer.push(`${name} +${Math.round((i.purchase_price / bought.purchase_price - 1) * 100)}%`);
      const sold = before.filter(o => norm(o.client_code) === norm(p.client_code)).map(same).find(x => x && x.unit_price > 0);
      if (sold && i.unit_price > 0 && i.unit_price < sold.unit_price * 0.95) cheaper.push(`${name} −${Math.round((1 - i.unit_price / sold.unit_price) * 100)}%`);
    }
    if (below.length) add('below-cost', 'urgent', `${order}, продажа дешевле закупа: ${some(below)}`);
    if (dearer.length) add('dearer', 'note', `${order}, закуп дороже прошлого раза: ${some(dearer)}`);
    if (cheaper.length) add('cheaper', 'note', `${order}, продаём этому клиенту дешевле, чем раньше: ${some(cheaper)}`);
  }

  const byNumber = new Map<string, Proforma[]>();
  for (const p of d.orders) { const n = norm(p.number); if (n) byNumber.set(n, [...(byNumber.get(n) ?? []), p]); }
  for (const list of byNumber.values()) {
    const open = list.find(isOpen);
    if (list.length > 1 && open) out.push({ id: `same-number:${list.map(p => p.id).sort().join()}`, level: 'note', client: clientOf(open), text: `Один и тот же номер у ${plural(list.length, 'заказа', 'заказов', 'заказов')}: ${[...new Set(list.map(clientOf))].join(', ')}`, target: { type: 'order', id: open.id, confirmed: open.confirmed } });
  }

  // Requests
  const orderById = new Map(d.orders.map(p => [p.id, p]));
  for (const r of d.requests) {
    const c = r.comment ?? '';
    if (/ ⟦lost:/.test(c)) continue; // «Отказ / потерян»
    const due = r.status === 'confirmed' && r.check_paid ? undefined : (c.match(/⟦due:(\d{4}-\d{2}-\d{2})⟧/) ?? [])[1]; // as on the card
    // A smeta number at the start of the comment is left out, like the order number.
    const note = c.replace(/ ⟦[^⟧]*⟧/g, '').replace(/^\s*\d{3,}(?:\/\d+)?\s*[-–=:]?\s*/, '').trim();
    const what = `Запрос${note ? ` «${note.slice(0, 40)}»` : ''}`;
    const add = (rule: string, level: Finding['level'], text: string, todo?: string) => out.push({ id: `${rule}:${r.id}${rule === 'due' ? `:${due}` : ''}`, level, client: r.title.trim() || 'Без кода клиента', text, target: { type: 'request', id: r.id }, todo });
    const next = r.status === 'confirmed' ? nextStep(r) : null, todo = STAGE_TODO[r.status] ?? next?.todo;
    const idle = daysBetween(r.updated_at ?? r.created_at, now);
    if (due && due < today) add('due', 'urgent', `${what}: срок напоминания прошёл ${ago(daysBetween(due + 'T12:00:00', now))}`, todo && `${todo} и поставьте новую дату`);
    else if (!due && r.status === 'recieved' && idle >= 3) add('no-answer', 'urgent', `${what}: клиент ждёт ответа ${daysWord(idle)}`);
    else if (!due && ['offered', 'cso', 'responsed'].includes(r.status) && idle >= 7) add('idle', 'note', `${what}: ${r.status === 'responsed' ? 'вы дали ответ' : 'вы предложили'}, клиент молчит ${daysWord(idle)}, напоминание не стоит`, todo);
    if (r.status === 'recieved' && !r.proforma_id && d.offers) {
      const there = articlesIn(note).filter(a => d.offers![keyOf(a)]?.some(o => o.stock !== 0));
      if (there.length) add('lists', 'note', `${what}: в прайс-листах есть ${some(there)}, у ${some([...new Set(there.flatMap(a => d.offers![keyOf(a)].filter(o => o.stock !== 0).map(o => o.supplier)))])}`, 'Сравните цены поставщиков и дайте ответ');
    }
    // The marks on the request must match its order.
    const p = r.proforma_id ? orderById.get(r.proforma_id) : undefined;
    // The four marks of a confirmed request. The first three of a linked order are checked by the order itself.
    if (next && !due && idle >= 3 && (next.id === 'inform' || !p?.confirmed)) add(next.id === 'inform' ? 'inform' : 'step', 'note', next.id === 'inform' ? `${what}: оплата и доставка готовы, клиенту ещё не сообщили` : `${what}: клиент подтвердил, ${next.missing}`, next.todo);
    if (p?.confirmed && !!p.paid !== !!r.check_paid) add('paid-mismatch', 'note', `${what}: оплата в запросе и в заказе отмечена по-разному`);
    if (p?.confirmed && !!p.delivered !== !!r.check_delivered) add('delivered-mismatch', 'note', `${what}: доставка в запросе и в заказе отмечена по-разному`);
  }

  // Clients
  for (const c of d.clients) {
    const miss = [!norm(c.code) && 'код', !norm(c.phones) && 'телефон', !norm(c.country) && 'страна'].filter(Boolean);
    if (miss.length) out.push({ id: `client-empty:${c.id}`, level: 'note', client: c.code?.trim() || 'Без кода клиента', text: `В карточке клиента не заполнено: ${miss.join(', ')}`, target: null });
  }
  for (const code of codes) {
    const n = d.clients.filter(c => norm(c.code) === code).length;
    if (n > 1) out.push({ id: `same-code:${code}`, level: 'note', client: code.toUpperCase(), text: `Один код у ${plural(n, 'клиента', 'клиентов', 'клиентов')}`, target: null });
  }
  for (const f of clientFacts(d, now)) {
    if (f.usualGapDays === null || f.lastOrderDays === null || f.openOrders || f.openRequests) continue;
    if (f.lastOrderDays <= Math.max(30, f.usualGapDays * 2) || f.lastOrderDays > 180) continue;
    out.push({ id: `quiet:${norm(f.code)}:${iso(new Date(now.getTime() - f.lastOrderDays * DAY)).slice(0, 7)}`, level: 'note', client: f.code, text: `Давно не заказывал: ${daysWord(f.lastOrderDays)}, обычно раз в ${daysWord(Math.max(1, f.usualGapDays))}`, target: null });
  }

  // Products
  const key = (p: { article: string; brand: string }) => `${norm(p.article)}|${norm(p.brand)}`;
  const seen = new Set<string>();
  for (const p of d.newProducts) {
    const k = key(p);
    if (!p.article.trim() || seen.has(k)) continue;
    seen.add(k);
    const n = new Set([...d.sameArticle, ...d.newProducts].filter(x => key(x) === k).map(x => x.id)).size;
    if (n > 1) out.push({ id: `same-product:${k}`, level: 'note', client: PRODUCTS, text: `${p.article} ${p.brand}: добавлен ${plural(n, 'раз', 'раза', 'раз')}, есть дубль`, target: null });
  }
  // What he was asked to remember for this day; two weeks are enough to be seen.
  for (const m of d.memory ?? []) if (m.remind_on <= today && daysBetween(`${m.remind_on}T12:00:00`, now) <= 14) out.push({ id: `memory:${m.id}`, level: 'urgent', client: m.client || 'Память', text: `Вы просили напомнить: ${m.text.replace(/\s*\n\s*/g, '. ')}`, target: null });
  return out.map(f => ({ ...f, todo: f.todo ?? TODO[f.id.split(':')[0]] })).sort((a, b) => Number(a.level === 'note') - Number(b.level === 'note'));
}

/** One group per client code; clients with something urgent come first. */
export function byClient(findings: Finding[]): [string, Finding[]][] {
  const m = new Map<string, Finding[]>();
  for (const f of findings) m.set(f.client, [...(m.get(f.client) ?? []), f]);
  return [...m];
}

export interface Week { requests: number; orders: number; confirmed: number; paid: number; delivered: number }
export function weekOf(d: WatchData, now = new Date()): Week {
  const since = midnight(now) - 6 * DAY;
  const inWeek = (v: string | null | undefined) => !!v && new Date(v).getTime() >= since;
  return {
    requests: d.requests.filter(r => inWeek(r.created_at)).length,
    orders: d.orders.filter(p => inWeek(p.created_at)).length,
    confirmed: d.orders.filter(p => p.confirmed && inWeek(p.confirmed_at)).length,
    paid: d.orders.filter(p => p.paid && inWeek(p.paid_at)).length,
    delivered: d.orders.filter(p => p.delivered && inWeek(p.delivered_at)).length,
  };
}

/** Advice of the AI, made once a day on the server (public.dog_reports). */
export interface Advice { client: string; text: string; when: 'today' | 'week'; target: Target }
export interface DailyAdvice { summary: string; push: string; advice: Advice[]; /** once a week: how to make the work simpler */ ideas?: string[] }

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
/** Text for the ear: no amounts (others may hear them), dates in words. */
const spoken = (s: string) => s
  .replace(/: [\d\s.,]+ [A-Z]{3}$/, '')
  .replace(/(\d{2})\.(\d{2})(?![\d%])/g, (_m, d: string, m: string) => `${+d} ${MONTHS[+m - 1] ?? ''}`)
  .replace(/[«»]/g, '');

/** The report as short phrases: urgent things by client, then the advice; the rest is only counted. */
type Said = { id: string; client: string; text: string };
export function speechOf(findings: Finding[], siteProblems: string[], daily: DailyAdvice | null = null, day: { done: Said[]; remind: Said[] } = { done: [], remind: [] }): { text: string; id?: string }[] {
  const urgent = byClient(findings.filter(f => f.level === 'urgent')).flatMap(([, l]) => l);
  const notes = findings.length - urgent.length;
  const tips = (daily?.advice ?? []).slice(0, 5);
  const row = (r: Said) => ({ id: r.id, text: `${sayCode(r.client)}. ${sayCodes(spoken(r.text))}.` });
  if (!findings.length && !siteProblems.length && !tips.length && !day.done.length && !day.remind.length) return [{ text: 'Всё в порядке.' }];
  const out: { text: string; id?: string }[] = [{ text: urgent.length ? `${plural(urgent.length, 'срочное дело', 'срочных дела', 'срочных дел')}.` : 'Срочного нет.' }];
  for (const s of siteProblems) out.push({ text: `Внимание, сайт. ${s}.` });
  let last = '';
  for (const f of urgent.slice(0, 6)) { out.push({ id: f.id, text: `${f.client === last ? '' : `Клиент ${sayCode(f.client)}. `}${spoken(f.text)}.${f.todo ? ` ${f.todo}.` : ''}` }); last = f.client; }
  if (urgent.length > 6) out.push({ text: `И ещё ${plural(urgent.length - 6, 'срочное дело', 'срочных дела', 'срочных дел')} в списке.` });
  if (day.remind.length) out.push({ text: 'Напоминаю.' }, ...day.remind.slice(0, 5).map(row));
  if (day.done.length) out.push({ text: 'Сегодня сделано.' }, ...day.done.slice(0, 5).map(row));
  if (day.done.length > 5) out.push({ text: `И ещё ${day.done.length - 5}, всё в списке.` });
  if (tips.length) out.push({ text: 'Советы.' });
  tips.forEach((a, i) => out.push({ id: `advice:${i}`, text: `${a.client ? `${sayCode(a.client)}. ` : ''}${sayCodes(spoken(a.text))}` }));
  if (notes) out.push({ text: `${urgent.length || tips.length ? 'А также' : 'Есть'} ${plural(notes, 'замечание', 'замечания', 'замечаний')}, посмотрите, когда будет время.` });
  return out;
}
