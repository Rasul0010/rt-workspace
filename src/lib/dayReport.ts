import { ago, daysBetween, type Finding, type Target, type WatchData } from './watchdog';

// The full report of one day: what was done and what to be reminded of. What to do is the
// «todo» of the findings (watchdog.ts). Pure, by the marks of time in the rows.

export interface DayRow { id: string; client: string; text: string; target: Target }
export interface DayReport { done: DayRow[]; remind: DayRow[] }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const money = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const STATUS: Record<string, string> = { recieved: 'ждёт вашего ответа', offered: 'предложено клиенту', cso: 'клиент должен заказать', responsed: 'клиент ответил', confirmed: 'подтверждён' };
const shortNote = (c: string | null | undefined) => (c ?? '').replace(/ ⟦[^⟧]*⟧/g, '').replace(/^\s*\d{3,}(?:\/\d+)?\s*[-–=:]?\s*/, '').trim().slice(0, 40);
const name = (c: string | null | undefined) => (c ?? '').trim() || 'Без кода клиента';

/** back: 0 = today, 1 = yesterday. */
export function dayReport(d: WatchData, now = new Date(), back = 0): DayReport {
  const day = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
  const on = (v: string | null | undefined) => !!v && iso(new Date(v)) === day;
  const done: DayRow[] = [], remind: DayRow[] = [];

  for (const p of d.orders) {
    const was = [on(p.created_at) && 'создан', p.confirmed && on(p.confirmed_at) && 'подтверждён', p.paid && on(p.paid_at) && 'оплачен', p.delivered && on(p.delivered_at) && 'доставлен'].filter(Boolean);
    if (was.length) done.push({ id: `done:${p.id}`, client: name(p.client_code), text: `Заказ ${was.join(', ')}${p.total_amount ? `: ${money(p.total_amount)} ${p.currency}` : ''}`, target: { type: 'order', id: p.id, confirmed: p.confirmed } });
  }
  for (const r of d.requests) {
    const c = r.comment ?? '', note = shortNote(c), what = `апрос${note ? ` «${note}»` : ''}`;
    const row = (id: string, text: string): DayRow => ({ id: `${id}:${r.id}`, client: name(r.title), text, target: { type: 'request', id: r.id } });
    if (/ ⟦lost:/.test(c)) { if (on(r.updated_at)) done.push(row('done', `З${what}: отказ`)); continue; }
    if (on(r.created_at)) done.push(row('done', `Новый з${what}, ${STATUS[r.status] ?? r.status}`));
    else if (on(r.updated_at)) done.push(row('done', `З${what} изменён, сейчас: ${STATUS[r.status] ?? r.status}`));
    const due = c.match(/⟦due:(\d{4}-\d{2}-\d{2})⟧/)?.[1];
    if (!due) continue;
    const left = due < iso(now) ? -daysBetween(due + 'T12:00:00', now) : daysBetween(now.toISOString(), new Date(due + 'T12:00:00'));
    if (left > 7) continue;
    const when = left < 0 ? `срок прошёл ${ago(-left)}` : left === 0 ? 'сегодня' : left === 1 ? 'завтра' : `через ${left} ${left < 5 ? 'дня' : 'дней'}`;
    remind.push({ ...row('remind', `З${what}: ${when}`), id: `remind:${String(left + 1000).padStart(5, '0')}:${r.id}` });
  }
  for (const m of d.memory ?? []) {
    const left = m.remind_on < iso(now) ? -1 : daysBetween(now.toISOString(), new Date(`${m.remind_on}T12:00:00`));
    if (left < 0 || left > 7) continue;
    remind.push({ id: `remind:${String(left + 1000).padStart(5, '0')}:m${m.id}`, client: m.client || 'Память', text: `${m.text.slice(0, 120)}: ${left === 0 ? 'сегодня' : left === 1 ? 'завтра' : `через ${left} ${left < 5 ? 'дня' : 'дней'}`}`, target: null });
  }
  for (const c of d.clients) if (on(c.created_at)) done.push({ id: `done:${c.id}`, client: name(c.code), text: 'Новый клиент', target: null });
  const made = d.newProducts.filter(p => on(p.created_at));
  if (made.length) done.push({ id: 'done:products', client: 'Товары', text: `Новых артикулов: ${made.length}${made.length === d.newProducts.length ? ' или больше' : ''}. ${made.slice(0, 4).map(p => p.article).join(', ')}`, target: null });
  remind.sort((a, b) => a.id.localeCompare(b.id));
  return { done, remind };
}

/** «Напомните об оплате» for every finding that has something to do, urgent first. */
export const todoOf = (findings: Finding[]) => [...findings].filter(f => f.todo).sort((a, b) => Number(b.level === 'urgent') - Number(a.level === 'urgent'));
