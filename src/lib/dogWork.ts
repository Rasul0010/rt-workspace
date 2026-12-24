import { pushState } from './dogSync';

// What the user asks Джорджик to do and how often: only kinds and numbers, no texts. From it come his ideas.

export const WORK_KEY = 'rt_dog_work';
export interface Work { since: string; n: Record<string, number> }
export const readWork = (): Work => { try { const w = JSON.parse(localStorage.getItem(WORK_KEY) ?? 'null') as Work | null; if (w?.n) return w; } catch { /* broken: from the beginning */ } return { since: new Date().toLocaleDateString('en-CA'), n: {} }; };
export const saveWork = (w: Work) => { try { localStorage.setItem(WORK_KEY, JSON.stringify(w)); } catch { /* storage unavailable */ } };
export function countWork(owner: string, kind: string) { const w = readWork(); w.n[kind] = (w.n[kind] ?? 0) + 1; saveWork(w); pushState(owner, 'work', w); }
/** Two devices: the bigger number of each kind. */
export const joinWork = (a: Work, b: Work): Work => ({ since: a.since < b.since ? a.since : b.since, n: Object.fromEntries([...new Set([...Object.keys(a.n), ...Object.keys(b.n)])].map(k => [k, Math.max(a.n[k] ?? 0, b.n[k] ?? 0)])) });
const TOPICS: [RegExp, string][] = [[/должен|долг|не ?оплат/i, 'вопрос о долгах'], [/цен|стоит|поч[её]м/i, 'вопрос о цене'], [/достав|груз/i, 'вопрос о доставке'], [/отч[её]т|итог|сводк/i, 'отчёт'], [/напомн/i, 'напоминание'], [/сравн|дешевле|выгод|поставщик/i, 'сравнение поставщиков'], [/посчит|сколько/i, 'подсчёт'], [/открой|покажи|найди/i, 'открыть или найти']];
export const topicOf = (t: string) => TOPICS.find(([r]) => r.test(t))?.[1] ?? 'другой вопрос';
