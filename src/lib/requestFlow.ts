import type { OrderRequest, Proforma } from './supabase';
import { proformaOrderType, type OrderType } from './expenseLabels';

// How the work goes, in the words of the owner: the columns of «Запросы», the four marks of a confirmed
// request and the three kinds of orders. One place for the checks, the answers and the AI. Pure.

/** What a request in each column means. */
export const STAGE: Record<string, string> = {
  offered: 'вы предложили, ждём ответа клиента', cso: 'вы предложили, клиент должен заказать', recieved: 'клиент прислал запрос, ждёт вашего ответа',
  responsed: 'вы дали ответ, ждём решения клиента', confirmed: 'клиент подтвердил',
};
/** What to do when a request stands still or its reminder has come. */
export const STAGE_TODO: Record<string, string> = {
  offered: 'Напомните клиенту о предложении', cso: 'Напомните клиенту оформить заказ', recieved: 'Дайте ответ клиенту', responsed: 'Узнайте, что решил клиент',
};

type Marks = Pick<OrderRequest, 'check_paid' | 'check_suppliers_paid' | 'check_delivered' | 'check_marked'>;
export type Step = 'paid' | 'suppliers' | 'delivery' | 'inform';
/** The icons of a confirmed request, from left to right. */
export const STEPS: { id: Step; key: keyof Marks; done: string; missing: string; todo: string }[] = [
  { id: 'paid', key: 'check_paid', done: 'оплата от клиента получена', missing: 'нет оплаты от клиента', todo: 'Напомните клиенту об оплате' },
  { id: 'suppliers', key: 'check_suppliers_paid', done: 'поставщикам оплачено', missing: 'не оплачено поставщикам', todo: 'Оплатите поставщикам' },
  { id: 'delivery', key: 'check_delivered', done: 'доставка организована', missing: 'доставка не организована', todo: 'Организуйте доставку' },
  { id: 'inform', key: 'check_marked', done: 'на сайте отмечено, клиент знает', missing: 'клиенту не сообщили', todo: 'Отметьте на сайте и сообщите клиенту' },
];
/** The first mark that is still missing; null when all four are there. */
export const nextStep = (r: Marks) => STEPS.find(s => !r[s.key]) ?? null;
/** «клиент подтвердил, дальше: нет оплаты от клиента» */
export const stageOf = (r: Marks & { status: string }) => {
  if (r.status !== 'confirmed') return STAGE[r.status] ?? r.status;
  const next = nextStep(r);
  return `${STAGE.confirmed}, ${next ? next.missing : 'всё сделано'}`;
};

export const KIND_NAME: Record<OrderType, string> = { cash: 'Cash Sales', b2b: 'B2B', na: 'NA' };
/** Kind of a request by its tab: NA and B2B have their own, the rest is «Все». */
export const kindOfRequest = (r: Pick<OrderRequest, 'is_gsn' | 'comment'>): OrderType | '' => (!r.is_gsn ? '' : (r.comment ?? '').includes('⟦B2B⟧') ? 'b2b' : 'na');
/** Kind of an order: chosen on it, else the tab of its request. */
export const kindOfOrder = (p: Pick<Proforma, 'extra_delivery_label'>, r?: Pick<OrderRequest, 'is_gsn' | 'comment'>): OrderType | '' => proformaOrderType(p) || (r ? kindOfRequest(r) : '');

/** For the AI: the same rules in one text. */
export const FLOW = `Как идёт работа.
Запросы (status): offered — мы сами предложили товар клиенту, ждём его ответа, иногда надо напомнить; cso — тоже предложили, клиент должен оформить заказ; recieved — запрос пришёл от клиента, ответ за нами; responsed — мы дали клиенту ответ (цены, сроки), теперь решает он; confirmed — клиент подтвердил.
У подтверждённого запроса четыре отметки по порядку: 1) paid — получили оплату от клиента; 2) suppliers_paid — мы оплатили поставщикам; 3) delivery — организовали доставку; 4) informed — отметили на сайте и сообщили клиенту. next — чего не хватает первым: это и есть следующий шаг.
Виды заказов (kind): cash — Cash Sales, товар есть в наличии, продаём сразу; b2b — под заказ завода, товар сначала делают; na — New Arrival, клиент заказал, а товар будет только с новым поступлением. Поэтому долгая доставка у cash — повод торопиться, а у b2b и na это обычно ожидание: советуй уточнить срок у завода или поставщика и сообщить его клиенту. Вслух их называют «кэш», «кэш сейлс», «би ту би», «эн эй», «нью эррайвал».`;
