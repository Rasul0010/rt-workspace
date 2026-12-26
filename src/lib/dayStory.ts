import { invoiceDue, invoicePayment, partialPayments } from './expenseLabels';
import { sayCode } from './clientCodes';
import { statsOf } from './dogStats';
import { dayReport, todoOf } from './dayReport';
import { KIND_NAME, kindOfOrder } from './requestFlow';
import { supplierDues } from './supplierSums';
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
const SHOWN = 12;
const DAY = 86_400_000;
/** A heading with its number, then the table; an empty part says so in one line. */
const part = (title: string, head: string[], rows: string[][], none: string, totals: string[][] = []) => [
  `## ${title}${rows.length ? ` · ${rows.length}` : ''}`,
  ...(rows.length ? [row(...head), ...rows.slice(0, SHOWN).map(r => row(...r)), ...totals.map(r => row(...r))] : [none]), ...(rows.length > SHOWN ? [`И ещё ${rows.length - SHOWN}.`] : []),
];
export const TO_SUPPLIERS = 'Оплата поставщикам';
/** What is still to be paid to the suppliers, as a table. */
export function suppliersPart(d: WatchData, now = new Date()): { text: string[]; said: string } {
  const { due, noPrice } = supplierDues(d), day = (v: string) => String(Math.max(0, Math.round((Date.parse(iso(now)) - Date.parse(v)) / DAY)));
  const text = part(TO_SUPPLIERS, ['Поставщик', 'Дней', 'Осталось'], due.map(x => [x.supplier, day(x.since), `${num(x.left)} ${x.currency}`]), noPrice.length ? 'Сумм пока нет.' : 'Всем поставщикам оплачено.', [...new Set(due.map(x => x.currency))].map(c => ['Итого', '', `${num(cents(due.filter(x => x.currency === c).reduce((s, x) => s + x.left, 0)))} ${c}`]));
  if (noPrice.length) text.push(`Не вошли товары без цены закупа: ${noPrice.slice(0, 4).map(cell).join(', ')}${noPrice.length > 4 ? ` и ещё ${noPrice.length - 4}` : ''}.`);
  return { text, said: due.length ? `Поставщикам осталось заплатить ${sums(due.map(x => ({ amount: x.left, currency: x.currency })))}.` : noPrice.length ? 'У неоплаченных поставщиков не указана цена закупа.' : 'Всем поставщикам оплачено.' };
}
/** «Оплаты поставщикам», «кому мы должны»: only that table of the payments. */
export const onlyAsked = (partText: string, text: string) => { const i = /поставщик|кому (?:мы )?должны|мы должны/.test(low(text)) ? partText.indexOf(`## ${TO_SUPPLIERS}`) : -1; return i < 0 ? partText : partText.slice(i); };
/** «Дай отчёт»: four tables one under another — what is to be paid, to be delivered, what is confirmed, what to remember. */
export interface Advised { client: string; text: string; when?: string }
export function currentStory(d: WatchData, findings: Finding[], now = new Date(), tips: Advised[] = []): { parts: string[]; more: string; said: string[]; /** what to do first */ start: { text: string; said: string } } {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const since = (v: string) => { const x = new Date(v); return Math.max(0, Math.round((midnight - new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()) / DAY)); };
  const at = (o: WatchData['orders'][number]) => o.confirmed_at || o.created_at, name = (o: WatchData['orders'][number]) => (o.client_code ?? '').trim() || 'Без кода';
  const short = (v: string) => { const x = new Date(v); return `${String(x.getDate()).padStart(2, '0')}.${String(x.getMonth() + 1).padStart(2, '0')}`; };
  const orders = d.orders.filter(o => o.confirmed), open = orders.filter(o => !o.archived).sort((a, b) => at(a).localeCompare(at(b)));
  const unpaid = open.filter(o => invoiceDue(o) > 0.004), away = open.filter(o => !o.delivered), fresh = orders.filter(o => o.confirmed_at && since(o.confirmed_at) < 7).sort((a, b) => at(b).localeCompare(at(a)));
  const waiting = d.orders.filter(o => !o.confirmed && !o.archived).sort((a, b) => b.created_at.localeCompare(a.created_at)), asked = waiting.map(o => ({ amount: o.total_amount ?? 0, currency: o.currency }));
  const total = (l: { amount: number; currency: string }[]) => [...new Set(l.map(x => x.currency))].map(c => [`Итого`, '', `${num(cents(l.filter(x => x.currency === c).reduce((s, x) => s + x.amount, 0)))} ${c}`]);
  const dues = unpaid.map(o => ({ amount: invoiceDue(o), currency: o.currency })), sold = fresh.map(o => ({ amount: o.total_amount ?? 0, currency: o.currency }));
  const kind = (o: WatchData['orders'][number]) => { const k = kindOfOrder(o, d.requests.find(r => r.proforma_id === o.id)); return k ? KIND_NAME[k] : '—'; };
  // «Запрос «фильтры»: через 2 дня» → what and when apart. A day asked for in the memory stays two weeks after it has passed.
  const past = findings.filter(f => f.id.startsWith('memory:')), coming = dayReport(d, now).remind.filter(r => !past.some(f => f.id === `memory:${r.id.split(':m')[1]}`));
  const remind = [...past.map(f => [f.client, f.text.replace(/^Вы просили напомнить: /, ''), 'пора']), ...coming.map(r => { const i = r.text.lastIndexOf(': '); return [r.client, r.text.slice(0, i), r.text.slice(i + 2)]; }),
    ...tips.slice(0, 5).map(t => [t.client || 'Совет', t.text, t.when === 'week' ? 'на неделе' : 'сегодня'])];
  const more = todoOf(findings).filter(f => f.level === 'urgent' && !/^(delivered-unpaid|unpaid|undelivered|due|memory):/.test(f.id));
  const toPay = suppliersPart(d, now);
  const parts = [
    [...part('Текущие оплаты', ['Клиент', 'Дней', 'Осталось'], unpaid.map((o, i) => [name(o), String(since(at(o))), `${num(cents(dues[i].amount))} ${o.currency}`]), 'Все заказы оплачены.', total(dues)), ...toPay.text],
    part('Текущие доставки', ['Клиент', 'Дней', 'Вид'], away.map(o => [name(o), String(since(at(o))), kind(o)]), 'Всё доставлено.'),
    [part('Неподтверждённые заказы', ['Клиент', 'Дней', 'Сумма'], waiting.map(o => [name(o), String(since(o.created_at)), `${num(o.total_amount ?? 0)} ${o.currency}`]), 'Все заказы подтверждены.', total(asked)), part('Подтверждённые за 7 дней', ['Клиент', 'Дата', 'Сумма'], fresh.map(o => [name(o), short(at(o)), `${num(o.total_amount ?? 0)} ${o.currency}`]), 'Новых подтверждений нет.', total(sold))].flat(),
    part('Напоминания и предложения', ['Клиент', 'Что', 'Когда'], remind, 'На ближайшие 7 дней ничего нет.'),
  ].map(p => p.join('\n'));
  const said = [
    unpaid.length ? `Ждём оплату по ${unpaid.length % 10 === 1 && unpaid.length % 100 !== 11 ? `${unpaid.length} заказу` : `${unpaid.length} заказам`}, ${sums(dues)}.` : 'Все заказы оплачены.',
    toPay.said,
    away.length ? `Осталось доставить: ${plural(away.length, 'заказ', 'заказа', 'заказов')}.` : 'Всё доставлено.',
    waiting.length ? `Не подтверждены: ${plural(waiting.length, 'заказ', 'заказа', 'заказов')}.` : 'Все заказы подтверждены.',
    fresh.length ? `За неделю подтвердили ${plural(fresh.length, 'заказ', 'заказа', 'заказов')}.` : 'За неделю новых подтверждений нет.',
    remind.length ? `Напоминаний и предложений: ${remind.length}.` : 'Напоминаний нет.',
  ];
  // What to do first: asked reminders, delivered but not paid, paid but not delivered, not paid, then what is not confirmed. In each the longest wait goes first.
  const wait = (n: number) => (n ? plural(n, 'день', 'дня', 'дней') : 'сегодня');
  const steps: { client: string; why: string; todo: string; score: number }[] = [
    ...past.map(f => ({ client: f.client, why: f.text.replace(/^Вы просили напомнить: /, ''), todo: 'Вы просили напомнить', score: 5e4 })),
    ...findings.filter(f => f.id.startsWith('due:')).map(f => ({ client: f.client, why: f.text, todo: f.todo ?? 'Ответьте клиенту', score: 45e3 })),
    ...open.filter(o => invoiceDue(o) > 0.004 || !o.delivered).map(o => {
      const n = since(at(o)), left = invoiceDue(o), owes = left > 0.004, sum = `${num(cents(left))} ${o.currency}`;
      return { client: name(o), why: `${owes ? `не оплачено ${sum}` : 'оплачено'}, ${o.delivered ? 'доставлено' : 'не доставлено'}, ${wait(n)}`, todo: !owes ? 'Организуйте доставку' : o.delivered ? 'Напомните об оплате' : 'Напомните об оплате и уточните доставку', score: (!owes ? 3e4 : o.delivered ? 4e4 : 2e4) + n };
    }),
    ...waiting.map(o => ({ o, n: since(o.created_at) })).filter(x => x.n >= 2 && x.n <= 60).map(({ o, n }) => ({ client: name(o), why: `не подтверждён, ${num(o.total_amount ?? 0)} ${o.currency}, ${wait(n)}`, todo: 'Спросите, подтверждает ли заказ', score: 1e4 + n })),
  ].sort((a, b) => b.score - a.score).filter((x, i, l) => l.findIndex(y => y.client === x.client) === i).slice(0, 5); // one line for a client
  const start = {
    text: ['## С чего начать', ...(steps.length ? [row('Клиент', 'Почему', 'Что сделать'), ...steps.map(x => row(x.client, x.why, x.todo))] : ['Ничего не ждёт.'])].join('\n'),
    said: steps.length ? [`Начните с ${sayCode(steps[0].client)}: ${cell(steps[0].why)}. ${steps[0].todo}.`, ...(steps.length > 1 ? [`Потом ${steps.slice(1, 3).map(x => sayCode(x.client)).join(' и ')}.`] : [])].join('\n') : 'Ничего не ждёт.',
  };
  return { parts, said, start, more: more.length ? `Ещё требуют внимания: ${more.length}. Скажите «по порядку».` : '' };
}

const ASKS = [/^(?:оплат[а-я]*|долги|(?:оплат[а-я]*|долг[а-я]*) (?:перед )?поставщик[а-я]*|поставщик[а-я]* оплат[а-я]*|(?:кому|сколько) (?:мы )?(?:еще )?должны(?: поставщик[а-я]*)?|(?:кому|сколько) мы должны|(?:каким|какому) поставщик[а-я]* (?:мы )?(?:еще )?(?:должны|не (?:оплатили|заплатили|оплачено)))$/, /^доставк[а-я]*$/, /^(?:(?:не ?)?подтвержд[а-я]*(?: заказ[а-я]*)?|заказ(?:ы|ам|ах|ами))$/, /^(?:напоминани[а-я]*|предложени[а-я]*|совет[а-я]*)(?: и предложени[а-я]*)?$/];
export const HEADS = ['Текущие оплаты', 'Текущие доставки', 'Подтверждённые за 7 дней', 'Напоминания и предложения'];
/** After the report: «оплаты», «расскажи про доставки», «дальше» → which part of it; -1 = something else. */
export function partAsked(text: string, history: { role: string; text: string }[]): number {
  const t = low(text).replace(/^(?:(?:джордж\S*|а|и|ну|так|теперь|давай|дай|покажи|расскажи|скажи|открой|мне|что|там|про|по|с|со|о|об|все|текущ\S*|мои|раздел)\s+)+/, '');
  const last = [...history].reverse().find(h => h.role === 'assistant')?.text ?? '', told = HEADS.filter(h => last.includes(`## ${h}`));
  if (told.length && /^(?:дальше|далее|следующ\S*|продолж\S*)$/.test(t)) { const next = told.length > 1 ? 0 : HEADS.indexOf(told[0]) + 1; return next < HEADS.length ? next : -1; }
  // «Заказы» alone is a question only after the report; elsewhere it may be anything.
  const i = ASKS.findIndex(r => r.test(t));
  return i === 2 && /^заказ/.test(t) && !told.length ? -1 : i;
}

/** The whole day: money, orders, what waits, what to do. back: 0 = today, 1 = yesterday. */
export function dayStory(d: WatchData, findings: Finding[], now = new Date(), back = 0, tips: Advised[] = []): Story {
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
  if (back) return { text: out.join('\n'), said: said.join('\n'), push }; // a day that has passed: only what was done in it
  const c = currentStory(d, findings, now, tips), today = some.map(([k, n, s]) => `${k.toLowerCase()} ${n}${s && k === 'Получено оплат' ? ` на ${s}` : ''}`).join(', ');
  return { text: [out[0], today ? `${today[0].toUpperCase()}${today.slice(1)}.` : 'Сегодня пока без изменений.', ...c.parts, c.start.text, c.more].filter(Boolean).join('\n'), said: [...c.said, c.start.said].join('\n'), push };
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
