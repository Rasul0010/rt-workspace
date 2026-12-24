import type { OrderRequest, Product, Proforma, ProformaItem } from './supabase';
import { invoiceDue } from './expenseLabels';

// Checks of the watch dog (see WatchDog.tsx). Pure functions: rows in → list of findings out.
// Only reads. No profit and no «Кто даст» here: those sections have their own password.

export type Target = { type: 'order'; id: string; confirmed: boolean } | { type: 'request'; id: string } | null;
export interface Finding { id: string; level: 'urgent' | 'note'; title: string; text: string; target: Target }
export interface WatchData {
  orders: Proforma[];
  items: ProformaItem[];
  requests: OrderRequest[];
  newProducts: Pick<Product, 'id' | 'article' | 'brand'>[];
  sameArticle: Pick<Product, 'id' | 'article' | 'brand'>[];
}

const DAY = 86400000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
export const daysBetween = (iso: string, now: Date) => Math.max(0, Math.round((midnight(now) - midnight(new Date(iso))) / DAY));
const daysWord = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'день' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'дня' : 'дней'}`;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const money = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

export function inspect(d: WatchData, now = new Date()): Finding[] {
  const out: Finding[] = [];
  const today = iso(now);
  const itemsOf = new Map<string, ProformaItem[]>();
  for (const i of d.items) itemsOf.set(i.proforma_id, [...(itemsOf.get(i.proforma_id) ?? []), i]);

  for (const p of d.orders.filter(o => !(o.confirmed && o.archived))) {
    const name = `Заказ ${p.number}${(p.client_code || p.client || '').trim() ? ` · ${(p.client_code || p.client).trim()}` : ''}`;
    const target: Target = { type: 'order', id: p.id, confirmed: p.confirmed };
    const add = (rule: string, level: Finding['level'], text: string) => out.push({ id: `${rule}:${p.id}`, level, title: name, text, target });
    const items = itemsOf.get(p.id) ?? [];
    const age = daysBetween((p.confirmed && p.confirmed_at) || p.created_at, now);

    if (p.confirmed) {
      const due = invoiceDue(p);
      if (due > 0.004 && p.delivered && daysBetween(p.delivered_at ?? p.confirmed_at ?? p.created_at, now) >= 3) add('delivered-unpaid', 'urgent', `Доставлен, но не оплачен: ${money(due)} ${p.currency}`);
      else if (due > 0.004 && age >= 7) add('unpaid', 'urgent', `Не оплачен ${daysWord(age)}: ${money(due)} ${p.currency}`);
      if (!p.delivered && age >= 14) add('undelivered', 'urgent', `Не доставлен ${daysWord(age)}`);
      if (p.paid) {
        const left = [...new Set(items.filter(i => (i.supplier ?? '').trim() && !i.supplier_paid).map(i => i.supplier.trim()))];
        if (left.length) add('supplier-unpaid', 'note', `Клиент оплатил, поставщикам не отмечено: ${left.join(', ')}`);
      }
    } else if (age >= 14) add('smeta-old', 'note', `Не подтверждён ${daysWord(age)}`);

    // A new smeta is still being filled in: look at it from the 3rd day.
    if (p.confirmed || age >= 3) {
      const miss: string[] = [];
      const count = (f: (i: ProformaItem) => boolean, label: string) => { const n = items.filter(f).length; if (n) miss.push(`${label}: ${n}`); };
      count(i => !(i.supplier ?? '').trim(), 'без поставщика');
      count(i => !(i.purchase_price > 0), 'без цены закупа');
      count(i => !(i.unit_price > 0), 'без цены продажи');
      if (!items.length) miss.push('нет ни одного товара');
      if (miss.length) add('missing', 'note', `Не заполнено — ${miss.join(', ')}`);
    }
    const below = items.filter(i => i.unit_price > 0 && i.purchase_price > i.unit_price);
    if (below.length) add('below-cost', 'urgent', `Продажа дешевле закупа: ${below.slice(0, 3).map(i => i.article || i.description).join(', ')}${below.length > 3 ? ` и ещё ${below.length - 3}` : ''}`);
  }

  const byNumber = new Map<string, Proforma[]>();
  for (const p of d.orders) { const n = (p.number ?? '').trim(); if (n) byNumber.set(n, [...(byNumber.get(n) ?? []), p]); }
  for (const [n, list] of byNumber) {
    const open = list.find(p => !(p.confirmed && p.archived));
    if (list.length > 1 && open) out.push({ id: `same-number:${list.map(p => p.id).sort().join()}`, level: 'note', title: `Номер ${n}`, text: `Один номер у ${list.length} заказов`, target: { type: 'order', id: open.id, confirmed: open.confirmed } });
  }

  for (const r of d.requests) {
    const c = r.comment ?? '';
    if (/ ⟦lost:/.test(c)) continue; // «Отказ / потерян»
    const due = (c.match(/⟦due:(\d{4}-\d{2}-\d{2})⟧/) ?? [])[1];
    const note = c.replace(/ ⟦[^⟧]*⟧/g, '').trim();
    const title = `Запрос ${r.title}${note ? ` · ${note.slice(0, 40)}` : ''}`;
    const target: Target = { type: 'request', id: r.id };
    const idle = daysBetween(r.updated_at ?? r.created_at, now);
    if (due && due < today) out.push({ id: `due:${r.id}:${due}`, level: 'urgent', title, text: `Срок напоминания прошёл ${dm(due)}`, target });
    else if (!due && r.status === 'recieved' && idle >= 3) out.push({ id: `no-answer:${r.id}`, level: 'urgent', title, text: `Клиент ждёт ответа ${daysWord(idle)}`, target });
    else if (!due && ['offered', 'cso', 'responsed'].includes(r.status) && idle >= 7) out.push({ id: `idle:${r.id}`, level: 'note', title, text: `Нет движения ${daysWord(idle)}, напоминание не стоит`, target });
  }

  const key = (p: { article: string; brand: string }) => `${p.article.trim().toLowerCase()}|${(p.brand ?? '').trim().toLowerCase()}`;
  const seen = new Set<string>();
  for (const p of d.newProducts) {
    const k = key(p);
    if (!p.article.trim() || seen.has(k)) continue;
    seen.add(k);
    const n = new Set([...d.sameArticle, ...d.newProducts].filter(x => key(x) === k).map(x => x.id)).size;
    if (n > 1) out.push({ id: `same-product:${k}`, level: 'note', title: `Товар ${p.article} · ${p.brand}`, text: `Добавлен ${n} раза, есть дубль`.replace(/(\d+) раза/, (_m, x) => `${x} ${+x % 10 >= 2 && +x % 10 <= 4 && (+x < 10 || +x > 20) ? 'раза' : 'раз'}`), target: null });
  }
  return out.sort((a, b) => Number(a.level === 'note') - Number(b.level === 'note'));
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

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const plural = (n: number, one: string, few: string, many: string) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;
/** Text for the ear: no amounts (others may hear them), dates in words. */
const spoken = (s: string) => s
  .replace(/: [\d\s.,]+ [A-Z]{3}$/, '')
  .replace(/(\d{2})\.(\d{2})(?!\d)/g, (_m, d: string, m: string) => `${+d} ${MONTHS[+m - 1] ?? ''}`)
  .replace(/ · /g, ', ');

/** The report as short phrases: urgent ones are read one by one, the rest is only counted. */
export function speechOf(findings: Finding[], siteProblems: string[]): { text: string; id?: string }[] {
  const urgent = findings.filter(f => f.level === 'urgent');
  const notes = findings.length - urgent.length;
  if (!findings.length && !siteProblems.length) return [{ text: 'Гав! Я всё проверила. Всё в порядке!' }];
  const out: { text: string; id?: string }[] = [{ text: urgent.length ? `Гав! Я всё проверила. Нашла ${plural(urgent.length, 'срочное дело', 'срочных дела', 'срочных дел')}.` : 'Гав! Я всё проверила. Срочного ничего нет.' }];
  for (const s of siteProblems) out.push({ text: `Внимание, сайт. ${s}.` });
  for (const f of urgent.slice(0, 6)) out.push({ id: f.id, text: `${spoken(f.title)}. ${spoken(f.text)}.` });
  if (urgent.length > 6) out.push({ text: `И ещё ${plural(urgent.length - 6, 'срочное дело', 'срочных дела', 'срочных дел')} в списке.` });
  if (notes) out.push({ text: `${urgent.length ? 'А также' : 'Есть'} ${plural(notes, 'замечание', 'замечания', 'замечаний')}, посмотрите, когда будет время.` });
  return out;
}
