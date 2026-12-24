import type { Finding } from './watchdog';

// Джорджик learns from what the user hides: the same kind of remark hidden three times → he asks
// whether to stop telling about it. Used by the site and by the server, so both are silent about the same.

export const HIDDEN_KEY = 'rt_dog_hidden', LEARNED_KEY = 'rt_dog_learned';
export interface Learned { /** kind → how many times hidden */ n: Record<string, number>; /** kind → the count at which the user said «нет» */ no: Record<string, number>; muted: string[] }
export const NOTHING: Learned = { n: {}, no: {}, muted: [] };
const KIND: Record<string, string> = {
  'delivered-unpaid': 'доставлен, но не оплачен', unpaid: 'заказ не оплачен', undelivered: 'заказ не доставлен', 'supplier-unpaid': 'не отмечена оплата поставщикам', 'smeta-old': 'смета долго не подтверждена', missing: 'в заказе не всё заполнено', lists: 'товар есть в прайс-листах',
  'unknown-client': 'кода нет в списке клиентов', 'below-cost': 'продажа дешевле закупа', dearer: 'закуп дороже прошлого раза', cheaper: 'продаём дешевле, чем раньше', 'same-number': 'одинаковые номера заказов', 'no-answer': 'клиент ждёт ответа', idle: 'запрос без движения', step: 'у подтверждённого запроса не хватает отметки', inform: 'клиенту не сообщили о доставке',
  'paid-mismatch': 'оплата отмечена по-разному', 'delivered-mismatch': 'доставка отмечена по-разному', 'client-empty': 'карточка клиента не заполнена', 'same-code': 'один код у двух клиентов', quiet: 'клиент давно не заказывал', 'same-product': 'дубль товара',
}; // reminders the user set himself are never muted, so they are not here
export const kindOf = (id: string) => id.split(':')[0];
export const kindName = (kind: string) => KIND[kind] ?? '';
export const heardHidden = (l: Learned, id: string): Learned => { const k = kindOf(id); return KIND[k] ? { ...l, n: { ...l.n, [k]: (l.n[k] ?? 0) + 1 } } : l; };
/** The kind to ask about now, or null. */
export const toAsk = (l: Learned): string | null => Object.keys(l.n).find(k => KIND[k] && !l.muted.includes(k) && l.n[k] - (l.no[k] ?? 0) >= 3) ?? null;
export const speaks = (hidden: string[], l: Learned) => (f: Pick<Finding, 'id'>) => !hidden.includes(f.id) && !l.muted.includes(kindOf(f.id));
export const asLearned = (v: unknown): Learned => { const l = v as Partial<Learned> | null; return { n: l?.n ?? {}, no: l?.no ?? {}, muted: Array.isArray(l?.muted) ? l.muted : [] }; };
export function joinLearned(a: Learned, b: Learned): Learned {
  const max = (x: Record<string, number>, y: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(x), ...Object.keys(y)])].map(k => [k, Math.max(x[k] ?? 0, y[k] ?? 0)]));
  return { n: max(a.n, b.n), no: max(a.no, b.no), muted: [...new Set([...a.muted, ...b.muted])] };
}
/** On this device now. */
export function speaksHere(): (f: Pick<Finding, 'id'>) => boolean {
  try { return speaks(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[], asLearned(JSON.parse(localStorage.getItem(LEARNED_KEY) ?? 'null'))); } catch { return () => true; }
}
