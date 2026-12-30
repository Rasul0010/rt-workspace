import { pushState } from './dogSync';
import { column } from './dogText';

// What the user asks Джорджик to do and how often: only kinds and numbers, no texts. From it come his ideas.

export const WORK_KEY = 'rt_dog_work';
export interface Work { since: string; n: Record<string, number>; /** the same by months, «2026-12» */ m?: Record<string, Record<string, number>>; /** what the AI cost by months, USD by kinds, and how many paid answers */ c?: Record<string, Record<string, number>>; /** the language of the site and when it was chosen: the morning advice is written in it */ l?: [string, number] }
const monthNow = () => new Date().toLocaleDateString('en-CA').slice(0, 7);
const plus = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, Math.max(a[k] ?? 0, b[k] ?? 0)]));
/** What he did in a month; before the months were kept apart, all of it when it began in that month. */
export const workOfMonth = (month: string, w = readWork()): Record<string, number> => w.m?.[month] ?? (w.since.slice(0, 7) === month ? w.n : {});
export const readWork = (): Work => { try { const w = JSON.parse(localStorage.getItem(WORK_KEY) ?? 'null') as Work | null; if (w?.n) return w; } catch { /* broken: from the beginning */ } return { since: new Date().toLocaleDateString('en-CA'), n: {} }; };
export const saveWork = (w: Work) => { try { localStorage.setItem(WORK_KEY, JSON.stringify(w)); } catch { /* storage unavailable */ } };
export function countWork(owner: string, kind: string) { const w = readWork(), now = monthNow(), of = { ...workOfMonth(now, w) }; of[kind] = (of[kind] ?? 0) + 1; w.m = Object.fromEntries(Object.entries({ ...w.m, [now]: of }).sort().slice(-13)); w.n[kind] = (w.n[kind] ?? 0) + 1; saveWork(w); pushState(owner, 'work', w); }
/** Two devices: the bigger number of each kind. */
export const joinWork = (a: Work, b: Work): Work => ({ ...(a.l || b.l ? { l: (a.l?.[1] ?? 0) >= (b.l?.[1] ?? 0) ? a.l : b.l } : {}), since: a.since < b.since ? a.since : b.since, n: plus(a.n, b.n), ...(a.m || b.m ? { m: Object.fromEntries([...new Set([...Object.keys(a.m ?? {}), ...Object.keys(b.m ?? {})])].map(k => [k, plus(a.m?.[k] ?? {}, b.m?.[k] ?? {})])) } : {}), ...(a.c || b.c ? { c: Object.fromEntries([...new Set([...Object.keys(a.c ?? {}), ...Object.keys(b.c ?? {})])].map(k => [k, plus(a.c?.[k] ?? {}, b.c?.[k] ?? {})])) } : {}) });
export function tellLang(owner: string, lang: string) { const w = readWork(); w.l = [lang, Date.now()]; saveWork(w); pushState(owner, 'work', w); }
const PAID = 'ответов';
export function addSpend(owner: string, kind: string, usd: number) {
  const w = readWork(), now = monthNow(), of = { ...w.c?.[now] };
  of[kind] = Math.round(((of[kind] ?? 0) + usd) * 1e4) / 1e4; of[PAID] = (of[PAID] ?? 0) + 1;
  w.c = Object.fromEntries(Object.entries({ ...w.c, [now]: of }).sort().slice(-13)); saveWork(w); pushState(owner, 'work', w);
}
/** «Сколько ты тратишь», «твои расходы»: about himself, not about an order. */
export const asksSpend = (t: string) => t.length < 90 && /расход|трат[аиу]|тратиш|потрат|баланс/i.test(t) && /джордж|(?:^|\s)(?:ты|тебя|тебе|твой|твои|твоих|ии)(?=[\s,.!?]|$)/i.test(t);
const usd = (n: number) => `${n.toFixed(2).replace('.', ',')} $`;
export function spendReport(w = readWork()): string {
  const months = Object.entries(w.c ?? {}).sort().reverse(), sum = (m: Record<string, number>) => Object.entries(m).reduce((s, [k, n]) => (k === PAID ? s : s + n), 0);
  if (!months.length) return 'Пока записей нет: расход считается с 25 декабря 2026 года. Задайте мне любой вопрос, и он появится.';
  const [, m] = months[0], n = m[PAID] ?? 0, all = sum(m);
  return [column('Мой расход за месяц', [['Всего', usd(all), `платных ответов: ${n}`], ...(n ? [['Один ответ в среднем', usd(all / n)]] as [string, string][] : []), ...Object.entries(m).filter(([k]) => k !== PAID).sort((a, b) => b[1] - a[1]).map(([k, v]): [string, string] => [k[0].toUpperCase() + k.slice(1), usd(v)])]),
    ...(months.length > 1 ? [column('Раньше', months.slice(1).map(([k, v]): [string, string] => [`${k.slice(5)}.${k.slice(0, 4)}`, usd(sum(v))]))] : []),
    'Утренний совет сюда не входит. Точная сумма — в Claude Console, раздел Usage.'].join('\n');
}
const TOPICS: [RegExp, string][] = [[/должен|долг|не ?оплат/i, 'вопрос о долгах'], [/цен|стоит|поч[её]м/i, 'вопрос о цене'], [/достав|груз/i, 'вопрос о доставке'], [/отч[её]т|итог|сводк/i, 'отчёт'], [/напомн/i, 'напоминание'], [/сравн|дешевле|выгод|поставщик/i, 'сравнение поставщиков'], [/посчит|сколько/i, 'подсчёт'], [/открой|покажи|найди/i, 'открыть или найти']];
export const topicOf = (t: string) => TOPICS.find(([r]) => r.test(t))?.[1] ?? 'другой вопрос';
