import { supabase, type OrderRequest } from './supabase';
import { cell, num, row, sums, type Story } from './dayStory';
import { invoiceDue } from './expenseLabels';
import { buildCombinedMonthlyTotals, buildMonthlyTotals, currenciesOf, fetchProfitData, monthNetProfit, onlyCurrency } from './monthlyProfit';
import { monthId, monthStory } from './monthStory';
import { KIND_NAME, kindOfOrder } from './requestFlow';
import { workOfMonth } from './dogWork';
import type { Finding, WatchData } from './watchdog';

// The full report of a month, for the screen: the results (monthStory) and with them the profit, the lost
// orders with their reasons, the kinds of orders, what sold best, the work of Джорджик and what to do.
// The profit is counted exactly as in «Бухгалтерия». It is only shown: not spoken, not sent in a
// notification and never given to the AI (see withoutProfit).

type Lost = { client: string; reason: string };
type MonthRequest = Pick<OrderRequest, 'title' | 'status' | 'comment' | 'created_at' | 'proforma_id'>;
export interface MonthMore { profit: { currency: string; revenue: number; cost: number; expenses: number; net: number; before: number }[] | null; requests: MonthRequest[] | null; work: Record<string, number> }
interface Tip { client: string; text: string }

const PROFIT = '## Прибыль месяца';
/** The same text without the profit, before anything goes to the AI. */
export const withoutProfit = (t: string) => t.replace(/## Прибыль месяца[\s\S]*?(?=\n## |$)/g, '');

const prev = (m: Date) => new Date(m.getFullYear(), m.getMonth() - 1, 1);
export async function loadMonth(owner: string, month: Date): Promise<MonthMore> {
  const [money, requests] = await Promise.all([
    fetchProfitData(owner).catch(() => null),
    supabase.from('requests').select('title, status, comment, created_at, proforma_id').eq('owner', owner).limit(1000), // finished ones too
  ]);
  const key = monthId(month), was = monthId(prev(month));
  const all = money && [...new Set([...currenciesOf(money), ...money.extraProfits.map(e => e.currency)])];
  return {
    profit: money && all!.map(currency => {
      const d = onlyCurrency(money, currency), totals = buildCombinedMonthlyTotals(d.proformas, d.extraProfits, buildMonthlyTotals(d.astProformas)), t = totals[key];
      return { currency, revenue: t?.revenue ?? 0, cost: t?.cost ?? 0, expenses: t?.expenses ?? 0, net: monthNetProfit(t), before: monthNetProfit(totals[was]) };
    }).filter(p => p.revenue || p.cost || p.expenses || p.net),
    requests: requests.error ? null : (requests.data ?? []) as MonthRequest[],
    work: workOfMonth(key),
  };
}

const ADVICE: [RegExp, string][] = [
  [/цен|дорог/i, 'Теряем из-за цены. Просите цены у двух или трёх поставщиков, самую низкую я покажу в чате заказа'],
  [/налич/i, 'Теряем из-за наличия. Предлагайте эти товары как NA и держите ходовые в наличии'],
  [/срок|долг/i, 'Теряем из-за сроков. Называйте срок поставки сразу, вместе с ценой'],
  [/не ответ|молч/i, 'Клиенты не отвечают. Ставьте напоминание сразу, как дали ответ, и пишите через 2–3 дня'],
  [/передум/i, 'Клиенты передумали. Отвечайте быстрее и спрашивайте, что изменилось'],
];
const WORK: Record<string, string> = {
  create_product: 'Создал артикулы', update_price: 'Поменял цены', update_product: 'Исправил товары', create_request: 'Создал запросы', set_reminder: 'Поставил напоминания', clear_reminder: 'Снял напоминания', add_note: 'Дописал заметки',
  set_status: 'Перенёс запросы', close_request: 'Отметил отказы', create_client: 'Добавил клиентов', create_supplier: 'Добавил поставщиков', update_client: 'Исправил клиентов', create_order: 'Создал заказы', confirm_order: 'Подтвердил заказы', order_prices: 'Записал цены поставщиков',
  choose_supplier: 'Выбрал поставщика', markup: 'Поставил наценку', mark_paid: 'Отметил оплаты', mark_delivered: 'Отметил доставки', add_payment: 'Записал частичные оплаты', 'проверка в интернете': 'Проверил в интернете',
};
const OPENS = ['open_order', 'open_request', 'open_client'];

export function fullMonth(d: WatchData, month: Date, more: MonthMore, findings: Finding[] | null, tips: Tip[] = [], now = new Date()): Story {
  const base = monthStory(d, month, now), key = monthId(month), inMonth = (v: string | null | undefined) => !!v && monthId(new Date(v)) === key;
  const out = [base.text], said = [base.said], advice: Tip[] = [];

  if (more.profit?.length) out.push(PROFIT, row('Валюта', 'Оплачено', 'Закуп и расходы', 'Прибыль', 'Месяц назад'),
    ...more.profit.map(p => row(p.currency, num(p.revenue), num(p.cost + p.expenses), num(p.net), num(p.before))), 'Как в «Бухгалтерии»: по заказам, оплаченным в этом месяце.');
  else out.push(PROFIT, more.profit ? 'Оплаченных заказов в этом месяце нет.' : 'Не смог прочитать. Попробуйте ещё раз.');

  const sold = d.orders.filter(o => o.confirmed && inMonth(o.confirmed_at ?? o.created_at));
  const tab = new Map(d.requests.filter(r => r.proforma_id).map(r => [r.proforma_id!, r]));
  const kinds = new Map<string, typeof sold>();
  for (const o of sold) { const k = kindOfOrder(o, tab.get(o.id)), name = k ? KIND_NAME[k] : 'Вид не указан'; kinds.set(name, [...(kinds.get(name) ?? []), o]); }
  if (kinds.size) out.push('## Виды заказов', row('Вид', 'Заказов', 'Сумма'), ...[...kinds].sort((a, b) => b[1].length - a[1].length).map(([k, l]) => row(k, String(l.length), sums(l.map(o => ({ amount: o.total_amount ?? 0, currency: o.currency }))) || '—')));

  const ids = new Set(sold.map(o => o.id)), goods = new Map<string, { name: string; orders: Set<string>; quantity: number }>();
  for (const i of d.items) {
    if (!ids.has(i.proforma_id) || !(i.article ?? '').trim()) continue;
    const k = `${i.article}|${i.brand ?? ''}`.toUpperCase(), g = goods.get(k) ?? { name: `${i.article} ${i.brand ?? ''}`.trim(), orders: new Set<string>(), quantity: 0 };
    g.orders.add(i.proforma_id); g.quantity += Number(i.quantity) || 0; goods.set(k, g);
  }
  const top = [...goods.values()].sort((a, b) => b.orders.size - a.orders.size || b.quantity - a.quantity).slice(0, 5);
  if (top.length) out.push('## Ходовые товары', row('Артикул', 'Заказов', 'Штук'), ...top.map(g => row(cell(g.name), String(g.orders.size), num(g.quantity))));

  if (more.requests) {
    const made = more.requests.filter(r => inMonth(r.created_at)).length;
    const lost: Lost[] = more.requests.flatMap(r => { const m = (r.comment ?? '').match(/⟦lost:(\d{4}-\d{2})[^|⟧]*\|?([^⟧]*)⟧/); return m && m[1] === key ? [{ client: r.title.trim() || 'Без кода', reason: m[2].trim() || 'Без причины' }] : []; });
    const why = new Map<string, string[]>();
    for (const l of lost) why.set(l.reason, [...(why.get(l.reason) ?? []), l.client]);
    const reasons = [...why].sort((a, b) => b[1].length - a[1].length), who = (l: string[]) => { const u = [...new Set(l)]; return `${u.slice(0, 4).join(', ')}${u.length > 4 ? ` и ещё ${u.length - 4}` : ''}`; };
    out.push(`## Потерянные заказы: ${lost.length}`, ...(lost.length ? [row('Причина', 'Сколько', 'Клиенты'), ...reasons.map(([r, l]) => row(cell(r), String(l.length), cell(who(l))))] : ['Потерянных нет.']), `Новых запросов за месяц: ${made}.`);
    if (lost.length) said.push(`Потеряли заказов: ${lost.length}. Главная причина: ${reasons[0][0].toLowerCase()}.`);
    for (const [r, l] of reasons.slice(0, 2)) { const a = ADVICE.find(([x]) => x.test(r)); if (a) advice.push({ client: `Отказов ${l.length}`, text: a[1] }); }
    if (why.has('Без причины')) advice.push({ client: 'Отказы', text: 'Отмечайте причину отказа, тогда видно, что исправить' });
  }

  const work = Object.entries(more.work).filter(([k]) => !OPENS.includes(k)), done = work.filter(([k]) => WORK[k]).sort((a, b) => b[1] - a[1]), asked = work.filter(([k]) => !WORK[k]).reduce((s, [, n]) => s + n, 0);
  if (done.length || asked) out.push('## Что сделал Джорджик', row('Работа', 'Сколько'), ...done.map(([k, n]) => row(WORK[k], String(n))), ...(asked ? [row('Ответил на вопросы', String(asked))] : []));

  if (findings) {
    const names = (rule: string) => { const l = [...new Set(findings.filter(f => f.id.startsWith(`${rule}:`)).map(f => f.client))]; return l.length ? `${l.slice(0, 4).join(', ')}${l.length > 4 ? ` и ещё ${l.length - 4}` : ''}` : ''; };
    const debt = [...new Set(d.orders.filter(o => o.confirmed && !o.archived && invoiceDue(o) > 0.004).map(o => (o.client_code ?? '').trim()))].filter(Boolean);
    if (debt.length) advice.push({ client: `${debt.slice(0, 4).join(', ')}${debt.length > 4 ? ` и ещё ${debt.length - 4}` : ''}`, text: 'Напомните об оплате' });
    for (const [rule, text] of [['smeta-old', 'Спросите, подтверждают ли заказ'], ['idle', 'Напомните о предложении или ответе'], ['quiet', 'Давно не заказывали, отправьте им предложение'], ['missing', 'Дозаполните заказы, чтобы прибыль считалась точно']] as const) { const n = names(rule); if (n) advice.push({ client: n, text }); }
  }
  if ((kinds.get('Вид не указан')?.length ?? 0) > 0) advice.push({ client: 'Заказы', text: `Без вида: ${kinds.get('Вид не указан')!.length}. Указывайте Cash, B2B или NA` });
  advice.push(...tips.slice(0, 4));
  if (advice.length) { out.push('## Рекомендации', ...advice.map(t => `- ${cell(t.client || 'Совет')} | | ${cell(t.text)}`)); said.push(`Рекомендации. ${advice.slice(0, 2).map(t => `${t.text}.`).join(' ')}`); }
  return { text: out.join('\n'), said: said.join('\n'), push: base.push };
}
