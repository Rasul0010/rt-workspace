import { pushState } from './dogSync';

// What the user asks Джорджик to do and how often: only kinds and numbers, no texts. From it come his ideas.

export const WORK_KEY = 'rt_dog_work';
export interface Work { since: string; n: Record<string, number>; /** the same by months, «2026-12» */ m?: Record<string, Record<string, number>> }
const monthNow = () => new Date().toLocaleDateString('en-CA').slice(0, 7);
const plus = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, Math.max(a[k] ?? 0, b[k] ?? 0)]));
/** What he did in a month; before the months were kept apart, all of it when it began in that month. */
export const workOfMonth = (month: string, w = readWork()): Record<string, number> => w.m?.[month] ?? (w.since.slice(0, 7) === month ? w.n : {});
export const readWork = (): Work => { try { const w = JSON.parse(localStorage.getItem(WORK_KEY) ?? 'null') as Work | null; if (w?.n) return w; } catch { /* broken: from the beginning */ } return { since: new Date().toLocaleDateString('en-CA'), n: {} }; };
export const saveWork = (w: Work) => { try { localStorage.setItem(WORK_KEY, JSON.stringify(w)); } catch { /* storage unavailable */ } };
export function countWork(owner: string, kind: string) { const w = readWork(), now = monthNow(), of = { ...workOfMonth(now, w) }; of[kind] = (of[kind] ?? 0) + 1; w.m = Object.fromEntries(Object.entries({ ...w.m, [now]: of }).sort().slice(-13)); w.n[kind] = (w.n[kind] ?? 0) + 1; saveWork(w); pushState(owner, 'work', w); }
/** Two devices: the bigger number of each kind. */
export const joinWork = (a: Work, b: Work): Work => ({ since: a.since < b.since ? a.since : b.since, n: plus(a.n, b.n), ...(a.m || b.m ? { m: Object.fromEntries([...new Set([...Object.keys(a.m ?? {}), ...Object.keys(b.m ?? {})])].map(k => [k, plus(a.m?.[k] ?? {}, b.m?.[k] ?? {})])) } : {}) });
const TOPICS: [RegExp, string][] = [[/должен|долг|не ?оплат/i, 'вопрос о долгах'], [/цен|стоит|поч[её]м/i, 'вопрос о цене'], [/достав|груз/i, 'вопрос о доставке'], [/отч[её]т|итог|сводк/i, 'отчёт'], [/напомн/i, 'напоминание'], [/сравн|дешевле|выгод|поставщик/i, 'сравнение поставщиков'], [/посчит|сколько/i, 'подсчёт'], [/открой|покажи|найди/i, 'открыть или найти']];
export const topicOf = (t: string) => TOPICS.find(([r]) => r.test(t))?.[1] ?? 'другой вопрос';
