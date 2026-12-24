import { invoiceDue, invoicePayment, partialPayments } from './expenseLabels';
import { sayCode } from './clientCodes';
import { statsOf } from './dogStats';
import { todoOf } from './dayReport';
import type { Finding, WatchData } from './watchdog';

// Tables Джорджик gives by himself or at once: the report of the day, received payments and sales.
// Counted here to the cent, without the AI. Different currencies are never added together.

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const cents = (n: number) => Math.round(n * 100) / 100;
export const num = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
export const plural = (n: number, a: string, b: string, c: string) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c}`;
export const cell = (s: string) => s.replace(/[|\n]+/g, ' ').trim();
export const row = (...c: string[]) => `| ${c.map(cell).join(' | ')} |`;
const MONTH = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const OF_MONTH = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
type Sums = Map<string, number>;
export const sums = (list: { amount: number; currency: string }[]) => {
  const m: Sums = new Map();
  for (const x of list) m.set(x.currency, cents((m.get(x.currency) ?? 0) + x.amount));
  return [...m].filter(([, n]) => n > 0).map(([c, n]) => `${num(n)} ${c}`).join(' и ');
};

export interface Payment { id: string; client: string; amount: number; currency: string; day: string; left: number }
/** Money received between two days (included): parts by their own dates, the rest by the day of «Оплачено». Deposits have no date and are not here. */
export function paymentsOf(d: WatchData, from: string, to: string): Payment[] {
  const out: Payment[] = [], on = (v: string) => v >= from && v <= to;
  for (const o of d.orders) {
    if (!o.confirmed) continue;
    const base = { id: o.id, client: (o.client_code ?? '').trim() || 'Без кода клиента', currency: o.currency, left: cents(invoiceDue(o)) };
    for (const p of partialPayments(o)) if (on(p.d)) out.push({ ...base, amount: p.a, day: p.d });
    const day = o.paid && o.paid_at ? iso(new Date(o.paid_at)) : '', amount = cents(invoicePayment(o));
    if (day && on(day) && amount > 0) out.push({ ...base, amount, day });
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || b.amount - a.amount);
}
const paidTable = (list: Payment[]) => [row('Клиент', 'Получено', 'Осталось'), ...list.slice(0, 20).map(p => row(p.client, `${num(p.amount)} ${p.currency}`, p.left > 0 ? `${num(p.left)} ${p.currency}` : 'всё оплачено')), ...(list.length > 20 ? [`И ещё ${list.length - 20}.`] : [])];

export interface Story { text: string; /** for the ear: a table cannot be heard */ said: string; push: string }
/** The whole day: money, orders, what waits, what to do. back: 0 = today, 1 = yesterday. */
export function dayStory(d: WatchData, findings: Finding[], now = new Date(), back = 0, tips: { client: string; text: string }[] = []): Story {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back), day = iso(at);
  const on = (v: string | null | undefined) => !!v && iso(new Date(v)) === day;
  const money = (l: WatchData['orders']) => sums(l.map(o => ({ amount: o.total_amount ?? 0, currency: o.currency })));
  const paid = paymentsOf(d, day, day);
  const confirmed = d.orders.filter(o => o.confirmed && on(o.confirmed_at)), created = d.orders.filter(o => on(o.created_at));
  const delivered = d.orders.filter(o => o.delivered && on(o.delivered_at));
  const asked = d.requests.filter(r => on(r.created_at)), lost = d.requests.filter(r => / ⟦lost:/.test(r.comment ?? '') && on(r.updated_at));
  const facts: [string, number, string][] = [
    ['Получено оплат', paid.length, sums(paid)], ['Подтверждено заказов', confirmed.length, money(confirmed)], ['Доставлено', delivered.length, money(delivered)],
    ['Новых заказов', created.length, money(created)], ['Новых запросов', asked.length, ''], ['Отказов', lost.length, ''],
  ];
  const name = ['Сегодня', 'Вчера', 'Позавчера'][back] ?? '', some = facts.filter(f => f[1]);
  const todo = todoOf(findings), wait = todo.filter(f => f.level === 'urgent'), more = todo.length - wait.length; // only the important; the rest is a number
  const out = [`## ${name}, ${at.getDate()} ${OF_MONTH[at.getMonth()]}`, row('Что', 'Сколько', 'Сумма'), ...facts.filter((f, i) => f[1] || i < 4).map(f => row(f[0], String(f[1]), f[2] || '—'))];
  if (paid.length) out.push('## Оплаты', ...paidTable(paid));
  if (wait.length) out.push(`## Важное: ${wait.length}`, row('Клиент', 'Что', 'Что делать'), ...wait.slice(0, 7).map(f => row(f.client, f.text, f.todo ?? '')), ...(wait.length > 7 ? [`И ещё ${wait.length - 7}.`] : []));
  if (more) out.push(`Не срочного: ${more}. Скажите «остальное», и я расскажу.`);
  if (tips.length) out.push('## Мои советы', ...tips.slice(0, 4).map(t => `- ${cell(t.client || 'Совет')} | | ${cell(t.text)}`));

  const SAY: Record<string, (n: number) => string> = {
    'Получено оплат': n => `получили ${plural(n, 'оплату', 'оплаты', 'оплат')}`, 'Подтверждено заказов': n => `подтвердили ${plural(n, 'заказ', 'заказа', 'заказов')}`, 'Доставлено': n => `доставили ${plural(n, 'заказ', 'заказа', 'заказов')}`,
    'Новых заказов': n => `создали ${plural(n, 'заказ', 'заказа', 'заказов')}`, 'Новых запросов': n => `${n % 10 === 1 && n % 100 !== 11 ? 'пришёл' : 'пришло'} ${plural(n, 'запрос', 'запроса', 'запросов')}`, 'Отказов': n => plural(n, 'отказ', 'отказа', 'отказов'),
  };
  const said = [some.length ? `${name} ${some.map(([k, n, s]) => `${SAY[k](n)}${s && k === 'Получено оплат' ? ` на ${s}` : ''}`).join(', ')}.` : `${name} пока ничего не отмечено.`];
  for (const p of paid.slice(0, 3)) said.push(`${sayCode(p.client)} оплатил ${num(p.amount)} ${p.currency}.`);
  if (wait.length) said.push(`Важных дел: ${wait.length}.`, ...wait.slice(0, 3).map(f => `${sayCode(f.client)}. ${f.text}. ${f.todo}.`));
  if (tips[0]) said.push(`Мой совет. ${tips[0].client ? `${sayCode(tips[0].client)}. ` : ''}${tips[0].text}`);
  const urgent = [...new Set(wait.filter(f => f.level === 'urgent').map(f => f.client))];
  const push = [...some.slice(0, 4).map(([k, n, s]) => `${k}: ${n}${s && k === 'Получено оплат' ? `, ${s}` : ''}`), urgent.length ? `Срочно: ${urgent.slice(0, 4).join(', ')}${urgent.length > 4 ? ` и ещё ${urgent.length - 4}` : ''}` : 'Срочного нет'].join('. ');
  return { text: out.join('\n'), said: said.join('\n'), push };
}

export const low = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[?!.,]+(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();

/** Worth reading the rows for: everything else goes on without waiting. */
export const mayBeTable = (text: string) => /оплат|заплат|платеж|деньг|денег|продаж|продал|продае|оборот|выручк|таблиц|статистик|топ|рейтинг|лучш|больше|чаще|сумм|итог|отчет|сводк/.test(low(text));

/** «Какие оплаты получены за неделю», «кто сегодня оплатил». null = something else was asked. */
export function paidAnswer(text: string, d: WatchData, now = new Date()): string | null {
  const t = low(text);
  if (t.split(' ').length > 9 || /не ?(?:опла|запла|получ)|должен|должны|отмет|поставь|запиши|напомн|почему|совет|частичн|поставщик/.test(t)) return null;
  if (!/(?:оплат|платеж|деньг|денег)\S* (?:\S+ )?(?:получ|приш|поступ)|(?:получ|приш|поступ)\S* (?:\S+ ){0,2}(?:оплат|платеж|деньг|денег)|кто (?:\S+ ){0,2}(?:оплатил|заплатил)|^(?:покажи |дай |все )*(?:оплаты|платежи)(?: (?:за )?(?:сегодня|вчера|неделю|месяц|этот месяц|прошлый месяц))?$/.test(t)) return null;
  const ago = (n: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n)), first = (m: number, day = 1) => iso(new Date(now.getFullYear(), now.getMonth() + m, day));
  if (/позавчера|\d|январ|феврал|март|апрел|ма[йея]|июн|июл|август|сентябр|октябр|ноябр|декабр|(?:^| )год/.test(t)) return null; // other days: the AI
  const [name, from, to] = /вчера/.test(t) ? ['вчера', ago(1), ago(1)] : /недел/.test(t) ? ['за 7 дней', ago(6), ago(0)] : /прошл\S* месяц/.test(t) ? ['за прошлый месяц', first(-1), first(0, 0)] : /месяц/.test(t) ? ['за этот месяц', first(0), ago(0)] : ['сегодня', ago(0), ago(0)];
  const list = paymentsOf(d, from, to);
  if (list.length) return [`Получено ${name}: ${sums(list)}, ${plural(list.length, 'оплата', 'оплаты', 'оплат')}.`, ...paidTable(list)].join('\n');
  const week = name === 'сегодня' || name === 'вчера' ? paymentsOf(d, ago(6), ago(0)) : [];
  return week.length ? [`Оплат ${name} не отмечено. За 7 дней получено ${sums(week)}.`, ...paidTable(week)].join('\n') : `Оплат ${name} не отмечено.`;
}

/** Usual tables of sales: by month, client, brand, article. null = something else, the AI answers. */
export function salesTable(text: string, d: WatchData): string | null {
  const t = low(text);
  if (t.split(' ').length > 10 || /\d|почему|совет|рекоменд|прогноз|сравн|если|кроме|закуп|прибыл|маржа|наценк|поставщик|должен|долг|недел|сегодня|вчера|прошл|январ|феврал|март|апрел|июн|июл|август|сентябр|октябр|ноябр|декабр|запрос|достав/.test(t)) return null;
  const topic = /продаж|продал|продае|оборот|выручк|таблиц|статистик|топ|рейтинг|лучш|больше всего|больше всех|чаще всего|сумм/.test(t);
  if (!topic) return null;
  const what = /по месяц|помесячн|лучш\S* месяц/.test(t) ? 'month' : /по клиент|(?:топ|рейтинг|лучш\S*) клиент|кто (?:у нас )?больше всех (?:купил|покупает|берет|заказал|заказывает)/.test(t) ? 'client'
    : /по бренд|(?:топ|рейтинг|лучш\S*|какой) бренд/.test(t) ? 'brand' : /по (?:товар|артикул)|(?:топ|рейтинг|лучш\S*) (?:товар|артикул)|что (?:у нас )?(?:лучше|больше) всего (?:продается|берут|покупают)/.test(t) ? 'article' : null;
  if (!what) return null;
  const s = statsOf(d), sum = (v: { total: number; currency: string }) => `${num(v.total)} ${v.currency}`;
  if (!s.all.length) return 'Подтверждённых заказов пока нет.';
  const main = [...s.all].sort((a, b) => b.orders - a.orders)[0].currency;
  const total = `Всего ${s.all.map(a => `${sum(a)}, ${plural(a.orders, 'заказ', 'заказа', 'заказов')}`).join(' и ')}.`;
  if (what === 'month') {
    const list = s.months as unknown as { month: string; currency: string; orders: number; total: number; average: number; share_percent: number }[], mine = list.filter(m => m.currency === main);
    const title = (m: string) => `${MONTH[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`, best = [...mine].sort((a, b) => b.total - a.total)[0];
    return [`Лучший месяц: ${title(best.month)}, ${sum(best)}.`, row('Месяц', 'Заказов', 'Сумма', 'Средний заказ', 'Доля'), ...[...list].sort((a, b) => a.month.localeCompare(b.month)).map(m => row(title(m.month), String(m.orders), sum(m), num(m.average), `${num(m.share_percent)}%`)), total].join('\n');
  }
  if (what === 'client') {
    const list = s.clients as unknown as { client: string; currency: string; orders: number; total: number; share_percent: number }[], best = list.find(c => c.currency === main) ?? list[0];
    return [`Больше всех купил ${best.client || 'клиент без кода'}: ${sum(best)}.`, row('Клиент', 'Заказов', 'Сумма', 'Доля'), ...list.slice(0, 15).map(c => row(c.client || '—', String(c.orders), sum(c), `${num(c.share_percent)}%`)), total].join('\n');
  }
  if (what === 'brand') {
    const best = s.brands.find(b => b.currency === main && b.brand) ?? s.brands[0];
    if (!best) return null;
    return [`Больше всего продали ${best.brand || 'без бренда'}: ${sum(best)}.`, row('Бренд', 'Штук', 'Сумма'), ...s.brands.slice(0, 15).map(b => row(b.brand || '—', num(b.quantity), sum(b))), 'Суммы по товарам, без скидок и расходов заказа.'].join('\n');
  }
  const best = s.articles[0];
  if (!best) return null;
  return [`Чаще всего берут ${best.article} ${best.brand}: ${plural(best.orders, 'заказ', 'заказа', 'заказов')}.`, row('Артикул', 'Бренд', 'Заказов', 'Штук', 'Сумма'), ...s.articles.slice(0, 15).map(a => row(a.article, a.brand || '—', String(a.orders), num(a.quantity), sum(a))), 'Суммы по товарам, без скидок и расходов заказа.'].join('\n');
}
