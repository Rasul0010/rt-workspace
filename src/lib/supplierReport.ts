import { findClient } from './dogBrain';
import { low, num, plural, row } from './dayStory';
import { askedHere, askedKey, pullAsked, type AskedMap } from './paymentRequests';
import { loadAccounts } from './supplierStatement';
import { nextPayDay, othersOf, whoIs, type Named, type StatementOrder, type SupplierAccount } from './supplierSums';
import { readBrought, refsOf, stillShort, type Brought } from './supplierDelivery';
import { supabase } from './supabase';
import type { Supplier } from './suppliers';

// «Дай отчёт по поставщикам», «отчёт по BGT»: the same figures as in the section «Поставщики», counted here without
// the AI. Orders are named by the client's code; nothing here is from «Бухгалтерия».

export interface SupplierFacts { accounts: SupplierAccount[]; saved: Supplier[]; asked: AskedMap; /** null: could not be read */ brought: Record<string, Brought> | null }
const DAY = 86_400_000, SHOWN = 8;
const MONTHS: [RegExp, string][] = [[/январ/, 'январь'], [/феврал/, 'февраль'], [/март/, 'март'], [/апрел/, 'апрель'], [/(?:^| )ма[йяе](?: |$)/, 'май'], [/июн/, 'июнь'], [/июл/, 'июль'], [/август/, 'август'], [/сентябр/, 'сентябрь'], [/октябр/, 'октябрь'], [/ноябр/, 'ноябрь'], [/декабр/, 'декабрь']];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nameOf = (a: SupplierAccount) => a.nick.trim() || a.company;
const aed = (n: number) => `${num(Math.round(n * 100) / 100)} AED`;

const TASK = /(?:^| )(?:запомни|напиши|добавь|создай|поставь|отметь|отправь|измени|удали|найди|открой|напомни|сравни|почему|совет\S*|рекоменд\S*)(?: |$)/;
const REPORT = /(?:^| )(?:отчет\S*|сводк\S*|итог\S*|доложи|обзор\S*|статистик\S*)(?: |$)/;
/** 'all': about the suppliers; 'one': a report about somebody, it may be a supplier; null: something else. */
export function asksSuppliers(text: string): 'all' | 'one' | null {
  const t = low(text), n = t.split(' ').length;
  if (n > 14 || TASK.test(t)) return null;
  const about = /поставщик|(?:^| )закуп/.test(t);
  if (about && (REPORT.test(t) || /(?:расскаж\S*|что (?:там |у нас |нового )*(?:по|с|со|у)|как (?:там |у нас |обстоят |идут )*дела|как там|ситуаци\S*)(?: |$)/.test(t))) return 'all';
  return n <= 7 && /(?:отчет\S*|сводк\S*|обзор\S*) (?:по|о|об|про|на) \S/.test(t) && !/клиент|заказ|оплат|достав|запрос|товар|напомин|продаж|прибыл/.test(t) ? 'one' : null;
}

/** The period of «куплено»: named in the words, else this month. */
export function periodOf(text: string, now = new Date()): { from: string; to: string; name: string; said: boolean } {
  const t = low(text), y = now.getFullYear(), m = now.getMonth(), whole = (yy: number, mm: number, name: string) => ({ from: iso(new Date(yy, mm, 1)), to: iso(new Date(yy, mm + 1, 0)), name, said: true });
  const at = MONTHS.findIndex(([r]) => r.test(t)), year = Number(t.match(/(?:^| )(20\d\d)(?: |$)/)?.[1] ?? 0);
  if (at >= 0) { const yy = year || (at > m ? y - 1 : y); return whole(yy, at, `за ${MONTHS[at][1]}${yy === y ? '' : ` ${yy}`}`); }
  if (year || /за (?:весь |этот )?год/.test(t)) return { from: `${year || y}-01-01`, to: `${year || y}-12-31`, name: `за ${year || y} год`, said: true };
  if (/за (?:все|всё) время/.test(t)) return { from: '', to: '9999', name: 'за всё время', said: true };
  if (/прошл\S* месяц/.test(t)) return whole(y, m - 1, 'за прошлый месяц');
  if (/недел/.test(t)) return { from: iso(new Date(y, m, now.getDate() - 6)), to: iso(now), name: 'за 7 дней', said: true };
  if (/сегодня/.test(t)) return { from: iso(now), to: iso(now), name: 'сегодня', said: true };
  return { ...whole(y, m, 'за этот месяц'), said: /месяц/.test(t) };
}

type Got = { a: SupplierAccount; orders: StatementOrder[]; sum: number };
/** key: one supplier; else all of them. */
export function supplierStory(f: SupplierFacts, text = '', key = '', now = new Date()): string {
  const mine = key ? f.accounts.filter(a => a.key === key) : f.accounts;
  if (!mine.length) return 'Подтверждённых заказов с поставщиками пока нет.';
  const refs = (a: SupplierAccount) => refsOf(whoIs(f.saved, a.company), a.key), clients = (l: StatementOrder[]) => { const c = [...new Set(l.map(o => o.client || 'Без кода'))]; return c.slice(0, 3).join(', ') + (c.length > 3 ? ` и ещё ${c.length - 3}` : ''); };
  const mark = (a: SupplierAccount, o: StatementOrder) => { const m = f.asked[askedKey(o.id, a.key)]; return m?.asked ? m : null; };
  const pick = (fits: (a: SupplierAccount, o: StatementOrder) => boolean, sum: (a: SupplierAccount, o: StatementOrder) => number): Got[] => mine.map(a => { const orders = a.orders.filter(o => fits(a, o)); return { a, orders, sum: orders.reduce((n, o) => n + sum(a, o), 0) }; }).filter(p => p.orders.length).sort((x, y) => y.sum - x.sum);
  const open = (o: StatementOrder) => o.left > 0.004, left = (_: SupplierAccount, o: StatementOrder) => o.left;
  const total = (l: Got[]) => l.reduce((n, p) => n + p.sum, 0);
  const pay = pick((a, o) => open(o) && !!mark(a, o), (a, o) => { const m = mark(a, o)!; return m.sum > 0 ? Math.min(m.sum, o.left) : o.left; });
  const ask = pick((a, o) => open(o) && !mark(a, o) && o.clientPaid === 'yes', left), wait = pick((a, o) => open(o) && !mark(a, o) && o.clientPaid !== 'yes', left);
  const blind = pick((_, o) => o.unknown > 0, (_, o) => o.unknown);
  const out: string[] = [];
  const table = (title: string, l: Got[]) => {
    if (!l.length) return;
    out.push(`## ${title} · ${l.length}`, row('Поставщик', 'Клиенты', 'Сумма'), ...l.slice(0, SHOWN).map(p => row(nameOf(p.a), clients(p.orders), aed(p.sum))), ...(l.length > 1 ? [row('Итого', '', aed(total(l)))] : []), ...(l.length > SHOWN ? [`И ещё ${l.length - SHOWN}.`] : []));
  };
  const day = nextPayDay(now), owe = mine.reduce((n, a) => n + a.left, 0), who = key ? `${nameOf(mine[0])}: ` : '';
  out.push(owe > 0.004 ? `${who}осталось заплатить ${aed(owe)}${total(pay) > 0.004 ? `, из них запрошено ${aed(total(pay))}` : ''}.` : `${who}всё оплачено.`);
  if (!who) out[0] = owe > 0.004 ? `Поставщикам ${out[0]}` : 'Всем поставщикам оплачено.';
  table(`Заплатить в ${day.name}`, pay);
  table('Можно запрашивать, клиент оплатил', ask);
  table('Пока не платить, клиент не оплатил', wait);
  const midnight = Date.parse(iso(now)), days = (d: string) => Math.max(0, Math.round((midnight - Date.parse(d)) / DAY));
  if (f.brought) {
    const came = f.brought, coming = mine.flatMap(a => a.orders.filter(o => !o.over).flatMap(o => {
      const b = refs(a).map(r => came[`${o.id}|${r}`]).find(Boolean), short = stillShort(b, o.lines);
      return b && !short.length ? [] : [{ a, o, short: short.reduce((n, s) => n + s.left, 0) }];
    })).sort((x, y) => x.o.date.localeCompare(y.o.date)), lacks = coming.some(c => c.short > 0);
    if (coming.length) out.push(`## Ждём доставку · ${coming.length}`, row('Поставщик', 'Клиент', ...(lacks ? ['Не хватает'] : []), 'Дней'), ...coming.slice(0, SHOWN).map(c => row(nameOf(c.a), c.o.client || 'Без кода', ...(lacks ? [c.short ? `${c.short} шт.` : '—'] : []), String(days(c.o.date)))), ...(coming.length > SHOWN ? [`И ещё ${coming.length - SHOWN}.`] : []));
    else out.push('Все товары привезли.');
  }
  const p = periodOf(text, now), bought = pick((_, o) => o.date >= p.from && o.date <= p.to, (_, o) => o.total);
  if (bought.length) {
    const paid = (l: Got) => l.orders.reduce((n, o) => n + o.paid, 0);
    out.push(`## Куплено ${p.name} · ${bought.length}`, row('Поставщик', 'Заказов', 'Оплачено', 'Куплено'), ...bought.slice(0, SHOWN).map(b => row(nameOf(b.a), String(b.orders.length), aed(paid(b)), aed(b.sum))), ...(bought.length > 1 ? [row('Итого', String(new Set(bought.flatMap(b => b.orders.map(o => o.id))).size), aed(bought.reduce((n, b) => n + paid(b), 0)), aed(total(bought)))] : []), ...(bought.length > SHOWN ? [`И ещё ${bought.length - SHOWN}.`] : []));
  } else if (p.said) out.push(`Покупок ${p.name} нет.`);
  if (key) {
    const last = mine.flatMap(a => a.orders).slice(0, 5);
    out.push(`## Последние заказы · ${last.length}`, row('Клиент', 'Дней', 'Сумма', 'Осталось'), ...last.map(o => row(o.client || 'Без кода', String(days(o.date)), aed(o.total), open(o) ? aed(o.left) : '—')));
  }
  if (blind.length) out.push(`Нет цены закупа: ${blind.slice(0, 5).map(b => `${nameOf(b.a)} (${plural(b.sum, 'товар', 'товара', 'товаров')})`).join(', ')}${blind.length > 5 ? ` и ещё ${blind.length - 5}` : ''}. В суммы не входят.`);
  return out.join('\n');
}

export async function supplierFacts(owner: string): Promise<SupplierFacts> {
  const { data, error } = await supabase.from('suppliers').select('*').eq('owner', owner).order('company').limit(1000);
  if (error) throw new Error('Не удалось прочитать данные. Проверьте интернет');
  const saved = (data ?? []) as Supplier[];
  const [accounts, asked, brought] = await Promise.all([loadAccounts(owner, saved), pullAsked(owner).catch(() => null), readBrought(owner).catch(() => null)]);
  return { accounts, saved, asked: asked ?? askedHere(), brought };
}
/** The supplier named in the text; his other names count too. */
export function supplierIn(text: string, f: Pick<SupplierFacts, 'accounts' | 'saved'>): string {
  const by = new Map<string, string>();
  for (const a of f.accounts) { const s: Named | undefined = whoIs(f.saved, a.company); for (const n of [a.company, a.nick, ...(s ? othersOf(s) : [])]) if (n.trim()) by.set(n.trim(), a.key); }
  const hit = findClient(low(text).replace(/поставщик\S*|закуп\S*|отчет\S*/g, ' '), [...by.keys()]);
  return hit ? by.get(hit.code)! : '';
}
/** The answer, or null when the words are about something else. codes: a client of the same name goes first. */
export async function supplierNow(text: string, owner: string, codes: () => Promise<string[]>): Promise<string | null> {
  const about = asksSuppliers(text);
  if (!about || (about === 'one' && findClient(low(text), await codes()))) return null;
  const f = await supplierFacts(owner), key = supplierIn(text, f);
  return about === 'one' && !key ? null : supplierStory(f, text, key);
}
/** For the AI: the same report as a hint, only when the talk is about the suppliers. */
export async function supplierHint(text: string, history: { text: string }[], owner: string): Promise<string | undefined> {
  if (!/поставщик|закуп|supplier|purchas/i.test([text, ...history.slice(-4).map(h => h.text.slice(0, 1500))].join(' '))) return undefined;
  const late = new Promise<undefined>(ok => setTimeout(ok, 2500)); // he does not wait long for it
  return Promise.race([supplierFacts(owner).then(f => { const key = supplierIn(text, f); return (key ? `${supplierStory(f, text, key)}\n\n` : '').concat(supplierStory(f, text)).slice(0, 6000); }).catch(() => undefined), late]);
}
