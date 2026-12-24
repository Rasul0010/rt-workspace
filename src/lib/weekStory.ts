import { sayCode } from './clientCodes';
import { cell, low, num, paymentsOf, plural, row, sums, type Story } from './dayStory';
import { todoOf } from './dayReport';
import { invoiceDue } from './expenseLabels';
import type { Finding, WatchData } from './watchdog';

// Report of the week, given on Saturday evening: what was sold and received, against the week before,
// who owes, what to do and advice. Counted here to the cent, without the AI.

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const OF = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
type Order = WatchData['orders'][number];
type Tip = { client: string; text: string };

/** The seven days that end on `to`. */
export function weekStory(d: WatchData, findings: Finding[], to = new Date(), tips: Tip[] = []): Story {
  const back = (n: number) => new Date(to.getFullYear(), to.getMonth(), to.getDate() - n), from = iso(back(6)), end = iso(to);
  const on = (v: string | null | undefined, a = from, b = end) => { const x = v ? iso(new Date(v)) : ''; return !!x && x >= a && x <= b; };
  const money = (l: Order[]) => sums(l.map(o => ({ amount: o.total_amount ?? 0, currency: o.currency }))), code = (o: Order) => (o.client_code ?? '').trim().toUpperCase() || 'Без кода';
  const sold = d.orders.filter(o => o.confirmed && on(o.confirmed_at ?? o.created_at)), before = d.orders.filter(o => o.confirmed && on(o.confirmed_at ?? o.created_at, iso(back(13)), iso(back(7))));
  const paid = paymentsOf(d, from, end), delivered = d.orders.filter(o => o.delivered && on(o.delivered_at)), made = d.orders.filter(o => on(o.created_at)), asked = d.requests.filter(r => on(r.created_at));
  const facts: [string, number, string][] = [['Продажи', sold.length, money(sold)], ['Получено оплат', paid.length, sums(paid)], ['Доставлено', delivered.length, money(delivered)], ['Новых заказов', made.length, money(made)], ['Новых запросов', asked.length, '']];

  const main = [...new Set(sold.map(o => o.currency))].sort((a, b) => sold.filter(o => o.currency === b).length - sold.filter(o => o.currency === a).length)[0];
  const total = (l: Order[]) => l.reduce((s, o) => s + (o.currency === main ? o.total_amount ?? 0 : 0), 0), was = total(before), change = was > 0 ? Math.round((total(sold) / was - 1) * 100) : null;
  const compared = change === null ? '' : change === 0 ? 'Продажи почти как на прошлой неделе.' : `Продажи на ${Math.abs(change)}% ${change > 0 ? 'больше' : 'меньше'}, чем неделей раньше.`;

  const group = (l: Order[], amount: (o: Order) => number) => {
    const g = new Map<string, { client: string; currency: string; amount: number; orders: number }>();
    for (const o of l) { const v = amount(o); if (!(v > 0.004)) continue; const k = `${code(o)}|${o.currency}`, x = g.get(k) ?? { client: code(o), currency: o.currency, amount: 0, orders: 0 }; x.amount = Math.round((x.amount + v) * 100) / 100; x.orders++; g.set(k, x); }
    return [...g.values()].sort((a, b) => Number(b.currency === main) - Number(a.currency === main) || b.amount - a.amount);
  };
  const best = group(sold, o => o.total_amount ?? 0), owe = group(d.orders.filter(o => o.confirmed), invoiceDue);
  const todo = todoOf(findings), urgent = todo.filter(f => f.level === 'urgent');
  const first = back(6), title = first.getMonth() === to.getMonth() ? `${first.getDate()}–${to.getDate()} ${OF[to.getMonth()]}` : `${first.getDate()} ${OF[first.getMonth()]} – ${to.getDate()} ${OF[to.getMonth()]}`;

  const out = [`## Итоги недели, ${title}`, row('Что', 'Сколько', 'Сумма'), ...facts.map(f => row(f[0], String(f[1]), f[2] || '—'))];
  if (compared) out.push(compared);
  if (best.length) out.push('## Кто купил', row('Клиент', 'Заказов', 'Сумма'), ...best.slice(0, 7).map(b => row(b.client, String(b.orders), `${num(b.amount)} ${b.currency}`)));
  if (paid.length) out.push('## Оплаты', row('Клиент', 'Получено'), ...paid.slice(0, 10).map(p => row(p.client, `${num(p.amount)} ${p.currency}`)));
  if (owe.length) out.push(`## Кто должен: ${sums(owe)}`, row('Клиент', 'Долг'), ...owe.slice(0, 7).map(b => row(b.client, `${num(b.amount)} ${b.currency}`)));
  if (urgent.length) out.push(`## Срочно: ${urgent.length}`, row('Клиент', 'Что', 'Что делать'), ...urgent.slice(0, 8).map(f => row(f.client, f.text, f.todo ?? '')));
  // Advice: what the rules see for the next week, then what the AI wrote in its last walk.
  const rules: Tip[] = [];
  const quiet = todo.filter(f => f.id.startsWith('quiet:')).map(f => f.client), smeta = todo.filter(f => f.id.startsWith('smeta-old:')).map(f => f.client), idle = todo.filter(f => f.id.startsWith('idle:')).map(f => f.client);
  const names = (l: string[]) => { const u = [...new Set(l)]; return `${u.slice(0, 5).join(', ')}${u.length > 5 ? ` и ещё ${u.length - 5}` : ''}`; };
  if (owe[0]) rules.push({ client: owe[0].client, text: `Больше всех должен: ${num(owe[0].amount)} ${owe[0].currency}. Начните неделю с него` });
  if (smeta.length) rules.push({ client: names(smeta), text: 'Спросите, подтверждают ли заказ' });
  if (idle.length) rules.push({ client: names(idle), text: 'Узнайте, что решили по запросу' });
  if (quiet.length) rules.push({ client: names(quiet), text: 'Давно не заказывали, предложите товар' });
  const advice = [...rules, ...tips.slice(0, 5)];
  if (advice.length) out.push('## Рекомендации', ...advice.map(t => `- ${cell(t.client || 'Совет')} | | ${cell(t.text)}`));

  const said = ['Итоги недели.', sold.length ? `Продали на ${money(sold) || '0'}, ${plural(sold.length, 'заказ', 'заказа', 'заказов')}.` : 'Подтверждённых заказов не было.'];
  if (compared) said.push(compared);
  if (paid.length) said.push(`Получили оплат на ${sums(paid)}.`);
  if (owe.length) said.push(`Нам должны ${sums(owe)}.`);
  if (urgent.length) said.push(`Срочных дел: ${urgent.length}.`);
  for (const t of advice.slice(0, 3)) said.push(`${t.client ? `${t.client.split(', ').map(sayCode).join(', ')}. ` : ''}${t.text}.`);
  const push = [sold.length ? `Продажи: ${money(sold)}` : 'Продаж не было', paid.length ? `Оплаты: ${sums(paid)}` : '', owe.length ? `Долги: ${sums(owe)}` : '', urgent.length ? `Срочных дел: ${urgent.length}` : ''].filter(Boolean).join('. ');
  return { text: out.join('\n'), said: said.join('\n'), push };
}

/** The week whose report he gives by himself: from Saturday 19:00 until the end of Sunday. */
export function weekDue(now = new Date()): Date | null {
  if (now.getDay() === 6 && now.getHours() >= 19) return now;
  return now.getDay() === 0 ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59) : null;
}
export const weekId = (d: Date) => iso(d);

/** «Отчёт за неделю», «итоги прошлой недели». null = something else was asked. */
export function weekAnswer(text: string, d: WatchData, findings: Finding[], now = new Date()): string | null {
  const t = low(text);
  if (t.split(' ').length > 8 || !/недел/.test(t) || !/итог|отчет|сводк|недельн/.test(t) || /оплат|запомни|напомн|закуп|прибыл|поставщик|склад|\d/.test(t)) return null;
  if (!/прошл|предыдущ/.test(t)) return weekStory(d, findings, now).text;
  return weekStory(d, findings, new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() || 7)), []).text; // until last Sunday
}
