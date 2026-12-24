import type { DogAction } from './dogActions';

// The order that is open on the page now. Джорджик uses it: «добавь цену поставщика» is about this
// order, and its chat opens from the button «Чат».
export interface OpenOrder { id: string; client: string; number: string; confirmed: boolean; archived: boolean; /** has unsaved changes */ dirty: boolean;
  /** «Изменить» is pressed in a smeta: puts his changes into the open form, not saved yet */ apply?: (a: DogAction) => Promise<string> }
/** What its chat needs. */
export type OrderRef = Omit<OpenOrder, 'dirty' | 'apply'>;

/** Name of its chat: «TJ-10 · № 9103». */
export const chatTitle = (o: { client: string; number: string }) => `${o.client.trim() || 'Без кода'}${o.number.trim() ? ` · № ${o.number.trim()}` : ''}`;

let current: OpenOrder | null = null;
export const openOrder = () => current;
/** Called by the order page while it shows an order; the result takes it off again. */
export function setOpenOrder(o: OpenOrder): () => void {
  current = o;
  return () => { if (current === o) current = null; };
}

const EVENT = 'rt-order-chat';
export const openOrderChat = (o: OrderRef) => window.dispatchEvent(new CustomEvent(EVENT, { detail: o }));
export function onOrderChat(f: (o: OrderRef) => void): () => void {
  const h = (e: Event) => f((e as CustomEvent).detail);
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}
