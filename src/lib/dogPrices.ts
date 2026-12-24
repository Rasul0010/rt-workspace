import { supabase } from './supabase';
import { loadOrderLines } from './orderBoard';
import { linesFromLists, offersFor, variantsOf } from './priceLists';
import { BLANK } from './dogBlank';
import type { DogReply } from './dogActions';

export const ADD_FROM_LISTS = 'Добавь цены из прайс-листов';
export const wantsLists = (t: string) => /^\s*(?:джорджик[,\s]+)?(?:добавь|внеси|запиши|поставь)[^.]{0,25}цен[ыу]\s+из\s+прайс[а-я-]*(?:\s*лист[а-я]*)?\s*[.!]?\s*$/i.test(t);

/** Prices of every supplier from the lists for the open order. Counted here, so it is exact, quick and works without the AI. */
export async function fromLists(order: string, owner: string): Promise<DogReply> {
  const o = await loadOrderLines(order, owner);
  if (o.confirmed) return { reply: 'Заказ уже подтверждён, цены в нём я не меняю.', actions: [] };
  const v = variantsOf(o.lines.map(l => ({ article: l.article, brand: l.brand, quantity: l.quantity, buy: l.purchase_price })), await offersFor(supabase, owner, o.lines.map(l => l.article)), o.currency), lines = linesFromLists(v);
  if (!lines.length) return { reply: 'В прайс-листах этих товаров нет.', actions: [] };
  const { data } = await supabase.from('proformas').select('client_code').eq('id', order).eq('owner', owner).maybeSingle();
  return { reply: `Нашёл цены на ${v.found} из ${v.lines.length} товаров. Добавлю каждого поставщика отдельно. Сделать?`, actions: [{ ...BLANK, type: 'order_prices', id: order, client: (data?.client_code as string | null) ?? '', currency: o.currency, lines }] };
}
