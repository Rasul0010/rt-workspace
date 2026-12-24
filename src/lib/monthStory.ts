import { sayCode } from './clientCodes';
import { cell, low, num, paymentsOf, plural, row, sums, type Story } from './dayStory';
import { invoiceDue } from './expenseLabels';
import { ago, type WatchData } from './watchdog';

// Results of one month: sales, received money, best clients, debts and who did not order.
// Counted here to the cent, without the AI; different currencies are never added together.
// Requests are not here: finished ones are archived and not read, their number would be wrong.

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const cents = (n: number) => Math.round(n * 100) / 100;
const NAME = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const STEM = [/^янв/, /^фев/, /^март/, /^апр/, /^ма[йея]$/, /^июн/, /^июл/, /^авг/, /^сент/, /^окт/, /^ноя/, /^дек/];
const codeOf = (c: string | null | undefined) => (c ?? '').trim().toUpperCase();
const daysAgo = (day: string, now: Date) => Math.round((Date.parse(iso(now)) - Date.parse(day)) / 86400000);

/** month: any day of it. The month that still goes on is called «пока» and is not compared. */
export function monthStory(d: WatchData, month: Date, now = new Date()): Story {
  const y = month.getFullYear(), m = month.getMonth(), from = iso(new Date(y, m, 1)), to = iso(new Date(y, m + 1, 0)), going = to > iso(now) || (to === iso(now) && now.getHours() < 19); // its last evening is the end
  const dayOf = (v: string | null | undefined) => (v ? iso(new Date(v)) : ''), within = (v: string, a = from, b = to) => v >= a && v <= b;
  const soldOn = (o: WatchData['orders'][number]) => dayOf(o.confirmed_at ?? o.created_at);
  const money = (l: WatchData['orders']) => sums(l.map(o => ({ amount: o.total_amount ?? 0, currency: o.currency })));
  const confirmed = d.orders.filter(o => o.confirmed), sold = confirmed.filter(o => within(soldOn(o)));
  const before = confirmed.filter(o => within(soldOn(o), iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))));
  const paid = paymentsOf(d, from, to), delivered = d.orders.filter(o => o.delivered && within(dayOf(o.delivered_at)));
  const fresh = d.clients.filter(c => within(dayOf(c.created_at)));
  const facts: [string, number, string][] = [['Продажи', sold.length, money(sold)], ['Получено оплат', paid.length, sums(paid)], ['Доставлено', delivered.length, money(delivered)], ['Новых клиентов', fresh.length, '']];

  // Against the month before, in the currency with most orders.
  const count = new Map<string, number>();
  for (const o of sold) count.set(o.currency, (count.get(o.currency) ?? 0) + 1);
  const main = [...count].sort((a, b) => b[1] - a[1])[0]?.[0], total = (l: WatchData['orders']) => l.reduce((s, o) => s + (o.currency === main ? o.total_amount ?? 0 : 0), 0);
  const was = total(before), change = was > 0 ? Math.round((total(sold) / was - 1) * 100) : null, prev = IN[(m + 11) % 12];
  const compared = going || change === null ? '' : change === 0 ? `Продажи${count.size > 1 ? ` в ${main}` : ''} почти как в ${prev}.` : `Продажи${count.size > 1 ? ` в ${main}` : ''} на ${Math.abs(change)}% ${change > 0 ? 'больше' : 'меньше'}, чем в ${prev}.`;

  type By = { client: string; currency: string; orders: number; sum: number; oldest: string };
  const group = (l: WatchData['orders'], amount: (o: WatchData['orders'][number]) => number) => {
    const g = new Map<string, By>();
    for (const o of l) {
      const v = amount(o); if (!(v > 0)) continue;
      const k = `${codeOf(o.client_code)}|${o.currency}`, x = g.get(k) ?? { client: codeOf(o.client_code) || 'Без кода', currency: o.currency, orders: 0, sum: 0, oldest: soldOn(o) };
      x.orders++; x.sum = cents(x.sum + v); if (soldOn(o) < x.oldest) x.oldest = soldOn(o); g.set(k, x);
    }
    return [...g.values()].sort((a, b) => Number(b.currency === main) - Number(a.currency === main) || b.sum - a.sum);
  };
  const best = group(sold, o => o.total_amount ?? 0), owe = group(confirmed, invoiceDue);
  const all = new Map<string, number>();
  for (const b of best) all.set(b.currency, (all.get(b.currency) ?? 0) + b.sum);

  // Ordered at least twice, the last time in the half a year before this month, and nothing since.
  const seen = new Map<string, { last: string; orders: number }>();
  for (const o of d.orders) {
    const c = codeOf(o.client_code), day = dayOf(o.created_at); if (!c || !day) continue;
    const s = seen.get(c) ?? { last: day, orders: 0 }; s.orders++; if (day > s.last) s.last = day; seen.set(c, s);
  }
  const half = iso(new Date(y, m - 6, 1)), quiet = [...seen].filter(([, s]) => s.orders > 1 && s.last < from && s.last >= half).sort((a, b) => b[1].orders - a[1].orders || a[1].last.localeCompare(b[1].last));

  const sum = (b: By) => `${num(b.sum)} ${b.currency}`, more = (n: number, max: number) => (n > max ? [`И ещё ${n - max}.`] : []);
  const out = [`## Итоги: ${NAME[m]} ${y}${going ? ', пока' : ''}`, row('Что', 'Сколько', 'Сумма'), ...facts.map(f => row(f[0], String(f[1]), f[2] || '—'))];
  if (compared) out.push(compared);
  if (best.length) out.push('## Лучшие клиенты', row('Клиент', 'Заказов', 'Сумма', 'Доля'), ...best.slice(0, 5).map(b => row(b.client, String(b.orders), sum(b), `${Math.round((b.sum / all.get(b.currency)!) * 100)}%`)));
  if (owe.length) out.push(`## Кто должен сейчас: ${sums(owe.map(o => ({ amount: o.sum, currency: o.currency })))}`, row('Клиент', 'Долг', 'Самый старый заказ'), ...owe.slice(0, 10).map(b => row(b.client, sum(b), ago(daysAgo(b.oldest, now)))), ...more(owe.length, 10));
  if (quiet.length) out.push(`## Не заказывали в ${IN[m]}: ${quiet.length}`, row('Клиент', 'Последний заказ', 'Всего заказов'), ...quiet.slice(0, 10).map(([c, s]) => row(cell(c), ago(daysAgo(s.last, now)), String(s.orders))), ...more(quiet.length, 10));

  const said = [`Итоги за ${NAME[m]}${going ? ', пока' : ''}.`, sold.length ? `Продали на ${money(sold) || '0'}, ${plural(sold.length, 'заказ', 'заказа', 'заказов')}.` : 'Подтверждённых заказов нет.'];
  if (compared) said.push(compared);
  if (paid.length) said.push(`Получили оплат на ${sums(paid)}.`);
  if (best[0]) said.push(`Больше всех купил ${sayCode(best[0].client)}, ${sum(best[0])}.`);
  if (owe.length) said.push(`Сейчас нам должны ${sums(owe.map(o => ({ amount: o.sum, currency: o.currency })))}. Больше всех ${sayCode(owe[0].client)}, ${sum(owe[0])}.`);
  if (quiet.length) said.push(`Не заказывали: ${quiet.slice(0, 3).map(([c]) => sayCode(c)).join(', ')}${quiet.length > 3 ? ` и ещё ${quiet.length - 3}` : ''}.`);
  return { text: out.join('\n'), said: said.join('\n'), push: [sold.length ? `Продажи: ${money(sold)}` : 'Продаж не было', paid.length ? `Оплаты: ${sums(paid)}` : '', owe.length ? `Долги: ${sums(owe.map(o => ({ amount: o.sum, currency: o.currency })))}` : ''].filter(Boolean).join('. ') };
}

/** The evening of the last day of a month, from 19:00. */
export const monthEnds = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getDate() === 1 && now.getHours() >= 19;
/** The month whose results he gives by himself: from its last evening until the 7th of the next one. */
export const monthDue = (now = new Date()) => (monthEnds(now) ? new Date(now.getFullYear(), now.getMonth(), 1) : now.getDate() <= 7 ? new Date(now.getFullYear(), now.getMonth() - 1, 1) : null);
export const monthId = (m: Date) => iso(m).slice(0, 7);

/** «Итоги месяца», «отчёт за ноябрь», «итоги прошлого месяца». null = something else was asked. */
export function monthAsked(text: string, now = new Date()): Date | null {
  const t = low(text), words = t.split(' ');
  if (words.length > 9 || !/(?:^| )(?:итог|отчет|сводк)|месячн\S* (?:итог|отчет)/.test(t) || /недел|сегодня|вчера|(?:^| )д(?:ень|ня|ней)(?: |$)|запомни|напомн|закуп|прибыл|поставщик|достав|склад|сравн/.test(t)) return null;
  const named = STEM.findIndex(s => words.some(w => s.test(w))), year = Number(t.match(/(?:^| )(20\d\d)(?: |$)/)?.[1] ?? 0);
  if (words.some(w => /\d/.test(w) && w !== String(year))) return null; // «отчёт за 5 ноября» is a day
  if (STEM.filter(s => words.some(w => s.test(w))).length > 1) return null;
  if (named < 0 && !/месяц|месячн/.test(t)) return null;
  const y = now.getFullYear(), m = now.getMonth();
  const at = named >= 0 ? new Date(year || (named > m ? y - 1 : y), named, 1) : /прошл|предыдущ/.test(t) ? new Date(y, m - 1, 1) : /эт(?:от|ого)|текущ/.test(t) ? new Date(y, m, 1) : monthDue(now) ?? new Date(y, m, 1);
  return at;
}
