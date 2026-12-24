// The order that is open on the page now. Джорджик uses it: «добавь цену поставщика» is about this
// order, and its chat opens from the button «Чат».
export interface OpenOrder { id: string; client: string; confirmed: boolean; /** has unsaved changes */ dirty: boolean }

let current: OpenOrder | null = null;
export const openOrder = () => current;
/** Called by the order page while it shows an order; the result takes it off again. */
export function setOpenOrder(o: OpenOrder): () => void {
  current = o;
  return () => { if (current === o) current = null; };
}

const EVENT = 'rt-order-chat';
export const openOrderChat = (o: Omit<OpenOrder, 'dirty'>) => window.dispatchEvent(new CustomEvent(EVENT, { detail: o }));
export function onOrderChat(f: (o: Omit<OpenOrder, 'dirty'>) => void): () => void {
  const h = (e: Event) => f((e as CustomEvent).detail);
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}
