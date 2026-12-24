import { supabase } from './supabase';
import type { Target } from './watchdog';
import { askLocal, forgetRows } from './dogLocal';
import { asksForDay } from './dogBrain';

// Tasks given to the dog by voice or text. The AI (supabase/functions/dog, action «ask») only
// proposes them; the site does them here, under the user's own login, after «Сделать».
// Nothing here deletes.

export interface DogAction {
  type: 'create_product' | 'update_price' | 'create_request' | 'set_reminder' | 'create_client' | 'open_order' | 'open_request';
  id: string; article: string; brand: string; description: string; origin: string; uom: 'PCS' | 'CTN' | 'SET';
  price: number; currency: 'AED' | 'USD' | 'TJS';
  client: string; text: string; date: string; name: string; phones: string; country: string; confirmed: boolean;
}
/** Section of the site to show, and what to show in it. */
export interface Place { section: 'products' | 'requests' | 'clients'; focus?: string }
export interface DogReply { reply: string; actions: DogAction[] }
export interface ChatLine { role: 'user' | 'assistant'; text: string }

const PRICE = { AED: 'price_aed', USD: 'price_usd', TJS: 'price_tjs' } as const;
const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

let noAiUntil = 0; // the AI is not connected: do not ask it before every answer
/** The AI answers; without it Джорджик answers with his own head (dogBrain). */
export async function askDog(text: string, history: ChatLine[], owner: string): Promise<DogReply> {
  if (Date.now() < noAiUntil || asksForDay(text)) return askLocal(text, history, owner);
  const { data, error } = await supabase.functions.invoke('dog', { body: { action: 'ask', text, history: history.slice(-6) } });
  if (error) {
    const body = await (error as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null;
    if (/^(no|bad) key/.test(body?.error ?? '')) noAiUntil = Date.now() + 5 * 60000;
    return askLocal(text, history, owner);
  }
  return data as DogReply;
}

/** What will be done, for the card with «Сделать». */
export function describe(a: DogAction): { title: string; text: string; button: string } {
  const price = a.price > 0 ? `${a.price} ${a.currency}` : '';
  const list = (...x: string[]) => x.filter(Boolean).join(' · ');
  switch (a.type) {
    case 'create_product': return { title: `Создать артикул ${a.article}`, text: list(a.brand || 'без бренда', a.description, a.origin, a.uom, price || 'без цены'), button: 'Сделать' };
    case 'update_price': return { title: `Изменить цену ${a.article}`, text: list(a.brand, `новая цена ${price}`), button: 'Сделать' };
    case 'create_request': return { title: `Создать запрос ${a.client}`, text: list(a.text, a.date && `напомнить ${dm(a.date)}`) || 'без комментария', button: 'Сделать' };
    case 'set_reminder': return { title: `Напомнить по запросу ${a.client}`, text: dm(a.date), button: 'Сделать' };
    case 'create_client': return { title: `Создать клиента ${a.client}`, text: list(a.name, a.phones, a.country), button: 'Сделать' };
    case 'open_order': return { title: `Заказ клиента ${a.client}`, text: a.text, button: 'Открыть' };
    case 'open_request': return { title: `Запрос ${a.client}`, text: a.text, button: 'Открыть' };
  }
}
export const targetOf = (a: DogAction): Target => a.type === 'open_order' ? { type: 'order', id: a.id, confirmed: a.confirmed } : a.type === 'open_request' ? { type: 'request', id: a.id } : null;

/** Where the task will be done: Джорджик goes there before asking for «Сделать». */
export function placeOf(a: DogAction): Place | null {
  switch (a.type) {
    case 'create_product': return { section: 'products' };
    case 'update_price': return { section: 'products', focus: a.article };
    case 'create_request': return { section: 'requests' };
    case 'set_reminder': return { section: 'requests', focus: a.id };
    case 'create_client': return { section: 'clients' };
    default: return null;
  }
}

const norm = (s: string) => s.trim().toLowerCase();
const exact = (s: string) => s.trim().replace(/[\\%_]/g, '\\$&'); // ilike without wildcards
function check(error: unknown) { if (error) throw new Error('Не сохранилось. Попробуйте ещё раз'); }

/** Does the task; returns what to say and where the result is. Throws with a text for the user. */
export async function perform(a: DogAction, owner: string): Promise<{ said: string; place: Place | null }> {
  forgetRows();
  if (a.type === 'create_product') {
    const article = a.article.trim(), brand = a.brand.trim();
    if (!article || !brand) throw new Error('Нужны артикул и бренд');
    const same = await supabase.from('products').select('id, brand').ilike('article', exact(article)).limit(50);
    check(same.error);
    if ((same.data ?? []).some(p => norm(p.brand) === norm(brand))) throw new Error('Такой артикул этого бренда уже есть');
    const { error } = await supabase.from('products').insert([{
      article, brand, description: a.description.trim(), origin: a.origin.trim(), uom: a.uom, price: 0, price_aed: 0, price_usd: 0, price_tjs: 0,
      ...(a.price > 0 ? { [PRICE[a.currency]]: a.price } : {}),
    }]);
    check(error);
    return { said: `Готово, артикул ${article} создан`, place: { section: 'products', focus: article } };
  }
  if (a.type === 'update_price') {
    if (!(a.price > 0)) throw new Error('Не понял новую цену');
    // updated_at is the date of the price, as in the product form.
    const { data, error } = await supabase.from('products').update({ [PRICE[a.currency]]: a.price, updated_at: new Date().toISOString() }).eq('id', a.id).select('id');
    check(error);
    if (!data?.length) throw new Error('Товар не найден');
    return { said: 'Готово, цена изменена', place: placeOf(a) };
  }
  if (a.type === 'create_request') {
    const title = a.client.trim();
    if (!title) throw new Error('Не понял, какой клиент');
    const text = a.text.replace(/[⟦⟧]/g, ' ').trim();
    const { data, error } = await supabase.from('requests').insert({
      owner, title, comment: text + (isDay(a.date) ? ` ⟦due:${a.date}⟧` : ''), status: 'recieved', sort_order: 0, archived: false, is_gsn: false,
      proforma_id: null, check_paid: false, check_suppliers_paid: false, check_delivered: false, check_archived: false, color: '#5b8def',
    }).select('id').single();
    check(error);
    return { said: 'Готово, запрос создан', place: { section: 'requests', focus: data?.id as string | undefined } };
  }
  if (a.type === 'set_reminder') {
    if (!isDay(a.date)) throw new Error('Не понял дату');
    const got = await supabase.from('requests').select('comment').eq('id', a.id).maybeSingle();
    check(got.error);
    if (!got.data) throw new Error('Запрос не найден');
    // Hidden mark at the end of the comment, as in RequestsPage.
    const { error } = await supabase.from('requests').update({ comment: `${(got.data.comment ?? '').replace(/ ⟦due:[^⟧]*⟧/g, '')} ⟦due:${a.date}⟧` }).eq('id', a.id);
    check(error);
    return { said: `Готово, напомню ${dm(a.date)}`, place: placeOf(a) };
  }
  if (a.type === 'create_client') {
    const code = a.client.trim(), name = a.name.trim() || code;
    if (!code) throw new Error('Не понял код клиента');
    const { error } = await supabase.from('clients').insert([{ code, name, phones: a.phones.trim(), country: a.country.trim(), owner }]);
    if ((error as { code?: string } | null)?.code === '23505') throw new Error('Такой код клиента уже есть');
    check(error);
    return { said: `Готово, клиент ${code} создан`, place: placeOf(a) };
  }
  return { said: '', place: null };
}
