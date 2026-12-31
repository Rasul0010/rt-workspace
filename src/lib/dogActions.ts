import { inEnglish } from './dogEn';
import { withoutProfit } from './monthFull';
import { supabase, type Proforma } from './supabase';
import type { Target } from './watchdog';
import { askLocal, clientCodes, forgetRows, openNow, tableNow } from './dogLocal';
import { partAsked } from './dayStory';
import { asksSuppliers, supplierHint, supplierNow } from './supplierReport';
import { asksForDay, asksForReport, clearQuestion, smallTalk } from './dogBrain';
import { readStream } from './dogStream';
import { moveOf, needsCodes, opensOne, type Move } from './dogNav';
import type { DogFile } from './dogFiles';
import { memoryWish, remember } from './dogMemory';
import { wantsWeb } from './dogWeb';
import { addSpend, asksSpend, spendReport } from './dogWork';
import { fromLists, wantsLists } from './dogPrices';
import { CARS, PARTS } from './carMakes';
import { withoutSites } from './sites';
import { PART, PART_SIZE, joinActions, joinReplies, missed, partTask, partsOfFiles, wholeTask, type PartDone } from './dogParts';
import { sizeOf } from './dogFiles';
import { KINDS, draftSites, keepSupplier, type SupplierDraft } from './suppliers';
import { createOrder, fillOrder, guardOpen, totalOf } from './orderWork';
import { invoiceDue, parseExpenseLabels, serializeExpenseLabels } from './expenseLabels';

// Tasks given to the dog by voice or text. The AI (supabase/functions/dog, action «ask») only
// proposes them; the site does them here, under the user's own login, after «Сделать».
// Nothing here deletes.

export interface DogAction {
  type: 'create_product' | 'update_price' | 'update_product' | 'create_request' | 'set_reminder' | 'clear_reminder' | 'add_note' | 'set_status' | 'close_request' | 'create_client' | 'update_client'
    | 'create_supplier' | 'create_order' | 'order_prices' | 'choose_supplier' | 'markup'
    | 'confirm_order' | 'mark_paid' | 'mark_delivered' | 'add_payment' | 'open_order' | 'open_request';
  id: string; article: string; brand: string; description: string; origin: string; uom: 'PCS' | 'CTN' | 'SET';
  price: number; currency: 'AED' | 'USD' | 'TJS';
  client: string; text: string; date: string; name: string; phones: string; country: string; confirmed: boolean;
  /** set_status */ status: '' | 'recieved' | 'offered' | 'cso' | 'responsed' | 'confirmed';
  /** mark_paid, mark_delivered: false takes the mark off */ on: boolean;
  /** order_prices: whose prices; choose_supplier: whom to take, '' = the cheapest */ supplier: string;
  /** markup: sale = purchase + percent */ percent: number;
  /** create_order */ zone: string; order_type: '' | 'cash' | 'b2b' | 'na';
  lines: DogLine[];
  /** create_supplier: from a visiting card, a brochure or words; known = saved already, only filled in */ card?: SupplierDraft & { known: boolean };
}
/** One article of an order; 0 and '' = not said. */
export interface DogLine { article: string; brand: string; description: string; quantity: number; supplier: string; buy: number; sale: number }
/** Section of the site to show, and what to show in it. */
export type Place = { section: 'products' | 'requests' | 'clients' | 'suppliers' | 'orders' | 'settings' | 'archive' | 'new-order' | 'back' | 'refresh'; focus?: string } | { section: 'order'; focus: string; confirmed: boolean };
export interface DogReply { /** ready message to anyone: a client, a supplier, a friend */ letter?: { to: string; text: string }; reply: string; actions: DogAction[]; /** drive the site, done at once */ move?: Move; /** what the AI took for it, USD */ cost?: number; /** he looked on the web */ web?: boolean }
export interface ChatLine { role: 'user' | 'assistant'; text: string }

const PRICE = { AED: 'price_aed', USD: 'price_usd', TJS: 'price_tjs' } as const;
const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const STATUS = { recieved: 'Запрос получен', offered: 'Предложено клиенту', cso: 'Клиент должен заказать', responsed: 'Ответ дан', confirmed: 'Подтверждено' } as const;
const today = () => new Date().toLocaleDateString('en-CA');
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

let noAiUntil = 0; // the AI is not connected: do not ask it before every answer
/** The AI answers; without it Джорджик answers with his own head (dogBrain). */
let warmed = 0;
/** The chat was opened: wakes the server, so the first answer comes sooner. Nothing goes to the AI. */
export function wakeDog() {
  if (Date.now() - warmed < 60000) return;
  warmed = Date.now();
  void supabase.functions.invoke('dog', { body: { action: 'warm' } }).catch(() => undefined);
}
export async function askDog(text: string, talk: ChatLine[], owner: string, about: About = {}, onText?: (t: string) => void): Promise<DogReply> {
  const history = talk.map(h => ({ ...h, text: withoutProfit(h.text) })); // the profit never goes to the AI
  const files = about.files ?? [], web = !files.length && wantsWeb(text);
  const paid = (r: DogReply) => { if (r.cost) addSpend(owner, files.length ? 'фото и файлы' : web || r.web ? 'проверка в интернете' : about.chat ? 'чаты заказов' : 'вопросы', r.cost); return r; };
  if (!files.length) {
    if (asksSpend(text)) return { reply: spendReport(), actions: [] };
    if (!about.focus) { const chat = smallTalk(text, history[history.length - 1]?.role === 'assistant' ? history[history.length - 1].text : ''); if (chat) return { reply: chat, actions: [] }; }
    const wish = memoryWish(text, history);
    if (wish) {
      const reply = await remember(wish, owner, wish.do === 'save' ? await clientCodes(owner) : [], about.client);
      if (wish.do === 'save') forgetRows();
      return { reply, actions: [], ...(wish.do === 'forget' ? { move: { do: 'chats' as const, memory: true } } : {}) };
    }
    if (about.order && wantsLists(text)) return fromLists(about.order, owner);
    if (!web && asksSuppliers(text)) { const told = await supplierNow(text, owner, () => clientCodes(owner)); if (told) return { reply: told, actions: [] }; }
    if (!about.chat && !web && partAsked(text, history) >= 0) return askLocal(text, history, owner);
    const codes = needsCodes(text) ? await clientCodes(owner) : [];
    const move = moveOf(text, codes);
    if (move) return { reply: move.do === 'go' ? move.said : '', actions: [], move };
    const opens = web ? null : codes.length ? await openNow(text, owner).catch(() => null) : null;
    if (opens) return opens;
    if (!web && codes.length && opensOne(text, codes)) return askLocal(text, history, owner); // «открой заказ хеликс»
    if ((!about.chat || /(?:отч[её]т|итог).*недел/i.test(text)) && !web) { const table = await tableNow(text, owner).catch(() => null); if (table) return { reply: table, actions: [] }; }
    if (!about.chat && !web && asksForReport(text)) return askLocal(text, history, owner);
    if (!about.focus && !web) {
      if (!about.chat && (Date.now() < noAiUntil || asksForDay(text))) return askLocal(text, history, owner);
      // Clear questions are counted here at once; what his own head did not get goes to the AI.
      if (clearQuestion(text)) { const r = await askLocal(text, history, owner).catch(() => null); if (r && !/^(?:Не понял|Какой |Какая |Напишите)|не нашёл/.test(r.reply)) return r; }
    }
  }
  if (files.length > PART || (files.length > 1 && files.reduce((s, f) => s + sizeOf(f), 0) > PART_SIZE)) return askByParts(text, talk, owner, about, files, onText);
  const { data, error } = await supabase.functions.invoke('dog', { body: { action: 'ask', text: inEnglish(about.said ?? text), history: history.slice(-12), order: about.order, chat: about.chat, focus: about.focus, files, stream: !!onText, suppliers: files.length ? undefined : await supplierHint(text, history, owner) } });
  if (!error && data instanceof Response) {
    try { return paid(await readStream<DogReply>(data, onText ?? (() => undefined))); }
    catch { throw new Error(files.length ? 'Не смог разобрать файл. Попробуйте ещё раз или пришлите меньше страниц' : 'Не получилось ответить. Попробуйте ещё раз'); }
  }
  if (error) {
    const body = await (error as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null;
    if (/^(no|bad) key/.test(body?.error ?? '')) noAiUntil = Date.now() + 5 * 60000;
    // His own head knows neither files nor the prices of suppliers: better to say so than to answer wrong.
    if (web) throw new Error('Не получилось проверить в интернете. Попробуйте ещё раз');
    if (files.length || about.chat) throw new Error(noAiUntil > Date.now() ? 'ИИ не подключён, без него не могу' : files.length ? 'Не смог разобрать файл. Попробуйте ещё раз или пришлите меньше страниц' : 'Не получилось ответить. Попробуйте ещё раз');
    return askLocal(text, history, owner);
  }
  return paid(data as DogReply);
}
/** Many files: the first part alone, so the next ones find our data ready, then two at a time. A part that failed is tried once more. */
async function askByParts(text: string, talk: ChatLine[], owner: string, about: About, files: DogFile[], onText?: (t: string) => void): Promise<DogReply> {
  const parts = partsOfFiles(files), done: PartDone[] = [];
  let from = 1, ready = 0, cost = 0, failed: Error | null = null;
  for (const p of parts) { done.push({ from, to: from + p.length - 1, names: p.map(f => f.name), reply: null }); from += p.length; }
  const tell = () => onText?.(`Разбираю файлы: готово ${ready} из ${files.length}…`);
  const one = async (i: number) => {
    for (let n = 0; n < 2 && !done[i].reply && !about.stopped?.() && Date.now() >= noAiUntil; n++) {
      if (n) await new Promise(r => setTimeout(r, 4000));
      try { const r = await askDog(partTask(about.said ?? text, i, parts.length, done[i].from, done[i].to, files.length), talk, owner, { ...about, said: undefined, files: parts[i] }, () => undefined); done[i].reply = r; ready += parts[i].length; cost += r.cost ?? 0; tell(); } catch (e) { failed = e as Error; }
    }
  };
  tell();
  await one(0);
  let next = 1;
  const line = async () => { while (next < parts.length && !about.stopped?.()) await one(next++); };
  await Promise.all([line(), line()]);
  const got = done.filter(d => d.reply);
  if (!got.length) throw failed ?? new Error('Не смог разобрать файлы. Попробуйте ещё раз');
  const actions = joinActions(got.flatMap(d => d.reply!.actions)), lost = missed(done);
  if (actions.length || got.length === 1 || about.stopped?.()) return { reply: [actions.length ? joinReplies(done, actions) : got.map(d => d.reply!.reply).join('\n'), lost].filter(Boolean).join('\n'), actions, cost };
  onText?.('Собираю общий ответ…');
  const said: ChatLine[] = got.map(d => ({ role: 'assistant', text: `Файлы ${d.from}–${d.to}: ${d.reply!.reply}` }));
  try {
    const { data, error } = await supabase.functions.invoke('dog', { body: { action: 'ask', text: inEnglish(wholeTask(about.said ?? text, files.length, parts.length)), history: said.slice(-12), order: about.order, chat: about.chat, files: [] } });
    if (error || !(data as DogReply)?.reply) throw error ?? new Error('empty');
    const r = data as DogReply;
    if (r.cost) addSpend(owner, 'фото и файлы', r.cost);
    return { ...r, reply: [r.reply, lost].filter(Boolean).join('\n'), cost: cost + (r.cost ?? 0) };
  } catch { return { reply: [...got.flatMap(d => [`## Файлы ${d.from}–${d.to}`, d.reply!.reply]), lost].filter(Boolean).join('\n'), actions: [], cost }; } // what was read is not lost
}
/** What the talk is about: the open order, its chat, the notification being discussed, files. */
export interface About { /** the user's own words, when `text` is a known English command in Russian */ said?: string; order?: string; /** of the open order chat */ client?: string; chat?: number; focus?: { client: string; text: string; id: string }; files?: DogFile[]; /** he was stopped: no more parts */ stopped?: () => boolean }

/** What will be done, for the card with «Сделать». */
export function describe(a: DogAction): { title: string; text: string; button: string } {
  const price = a.price > 0 ? `${a.price} ${a.currency}` : '';
  const list = (...x: string[]) => x.filter(Boolean).join(' · ');
  switch (a.type) {
    case 'create_product': return { title: `Создать артикул ${a.article}`, text: list(a.brand || 'без бренда', a.description, a.origin, a.uom, price || 'без цены'), button: 'Сделать' };
    case 'update_price': return { title: `Изменить цену ${a.article}`, text: list(a.brand, `новая цена ${price}`), button: 'Сделать' };
    case 'create_request': return { title: `Создать запрос ${a.client}`, text: list(a.text, a.date && `напомнить ${dm(a.date)}`) || 'без комментария', button: 'Сделать' };
    case 'set_reminder': return { title: `Напомнить по запросу ${a.client}`, text: dm(a.date), button: 'Сделать' };
    case 'update_product': return { title: `Изменить товар ${a.article}`, text: list(a.brand, a.description && `описание: ${a.description}`, a.origin && `страна: ${a.origin}`), button: 'Сделать' };
    case 'clear_reminder': return { title: `Убрать напоминание ${a.client}`, text: a.text, button: 'Сделать' };
    case 'add_note': return { title: `Дописать в запрос ${a.client}`, text: a.text, button: 'Сделать' };
    case 'set_status': return { title: `Запрос ${a.client}`, text: a.status ? `перенести в «${STATUS[a.status]}»` : '', button: 'Сделать' };
    case 'close_request': return { title: `Отказ по запросу ${a.client}`, text: a.text || 'без причины', button: 'Сделать' };
    case 'update_client': return { title: `Изменить клиента ${a.client}`, text: list(a.name && `имя: ${a.name}`, a.phones && `телефон: ${a.phones}`, a.country && `страна: ${a.country}`), button: 'Сделать' };
    case 'create_order': return { title: `Создать заказ ${a.client}`, text: list(a.zone, a.order_type.toUpperCase(), a.currency, 'налог 5%', a.supplier && `поставщик ${a.supplier}`, a.lines.length ? '' : 'пока без товаров'), button: 'Сделать' };
    case 'order_prices': return { title: `Записать в заказ ${a.client}`, text: list(a.supplier && `поставщик ${a.supplier}`, a.currency), button: 'Сделать' };
    case 'choose_supplier': return { title: `Заказ ${a.client}: ${a.supplier ? `взять поставщика ${a.supplier}` : 'взять самые низкие цены'}`, text: a.lines.length ? a.lines.map(l => l.article).join(', ') : 'во всех строках, где он есть', button: 'Сделать' };
    case 'markup': return { title: `Заказ ${a.client}: продажа = закуп + ${a.percent}%`, text: a.lines.length ? a.lines.map(l => l.article).join(', ') : 'во всех строках', button: 'Сделать' };
    case 'confirm_order': return { title: `Подтвердить заказ ${a.client}`, text: a.text, button: 'Сделать' };
    case 'mark_paid': case 'mark_delivered': {
      const what = a.type === 'mark_paid' ? 'оплачен' : 'доставлен';
      return { title: `Заказ ${a.client}: ${a.on ? what : `не ${what}`}`, text: list(a.text, a.on && a.date && isDay(a.date) ? dm(a.date) : ''), button: 'Сделать' };
    }
    case 'add_payment': return { title: `Частичная оплата ${a.client}: ${price}`, text: list(a.text, isDay(a.date) ? dm(a.date) : ''), button: 'Сделать' };
    case 'create_supplier': {
      const c = a.card!;
      return { title: `${c.known ? 'Дополнить поставщика' : 'Создать поставщика'} ${c.company}`, text: list(c.nick ? `никнейм: ${c.nick}` : '', ...c.sellers.map(s => [s.name, s.phone, s.email].filter(Boolean).join(', ')), draftSites(c).length ? `сайт: ${draftSites(c).join(', ')}` : '', c.places.join(' и '), c.address, c.brands.length ? `бренды: ${c.brands.join(', ')}` : '', c.kinds.map(k => [...KINDS, ...PARTS].find(x => x.id === k)?.label ?? '').filter(Boolean).join(', '), c.kinds.some(k => k.startsWith('cars:')) ? `автомобили: ${CARS.filter(x => c.kinds.includes(x.id)).map(x => x.label.toLowerCase()).join(', ')}` : '', c.service, withoutSites(c.note ?? '')), button: 'Сделать' };
    }
    case 'create_client': return { title: `Создать клиента ${a.client}`, text: list(a.name, a.phones, a.country), button: 'Сделать' };
    case 'open_order': return { title: `Заказ клиента ${a.client}`, text: a.text, button: 'Открыть' };
    case 'open_request': return { title: `Запрос ${a.client}`, text: a.text, button: 'Открыть' };
  }
}
/** Lines of an order for the card: what exactly will be written. */
export function linesOf(a: DogAction): string[][] {
  if ((a.type !== 'create_order' && a.type !== 'order_prices') || !a.lines.length) return [];
  const has = { q: a.lines.some(l => l.quantity > 0), s: a.lines.some(l => l.supplier && l.supplier !== a.supplier), b: a.lines.some(l => l.buy > 0), v: a.lines.some(l => l.sale > 0) };
  const row = (n: string, q: string, s: string, b: string, v: string) => [n, ...(has.q ? [q] : []), ...(has.s ? [s] : []), ...(has.b ? [b] : []), ...(has.v ? [v] : [])];
  const n = (x: number) => (x > 0 ? x.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) : '');
  return [row('Артикул', 'Кол-во', 'Поставщик', 'Закуп', 'Продажа'), ...a.lines.map(l => row([l.article || l.description, l.brand].filter(Boolean).join(' '), n(l.quantity), l.supplier, n(l.buy), n(l.sale)))];
}
export const targetOf = (a: DogAction): Target => a.type === 'open_order' ? { type: 'order', id: a.id, confirmed: a.confirmed } : a.type === 'open_request' ? { type: 'request', id: a.id } : null;

/** Reminders and notes on a request he does by himself (the user allowed it): only when the user's own words
 *  ask for it, never because of a file, and never when there is something to choose. */
export function doesItself(asked: string, r: DogReply, files: number): boolean {
  return !files && r.actions.length > 0 && r.actions.every(a => a.type === 'set_reminder' || a.type === 'add_note')
    && new Set(r.actions.map(a => a.type + norm(a.client))).size === r.actions.length
    && !/выберите|на какой|какой (?:из|нужен|запрос)|\bwhich\b|\bchoose\b/i.test(r.reply)
    && r.actions.every(a => (a.type === 'set_reminder' ? /напом|remind/i : /запи[шс]|допи[шс]|замет|отмет|добав|пометь|помет|\bnote|\badd\b|write down/i).test(asked)) && !/\b(?:don'?t|do not)\b/i.test(asked) && !/^\s*не\s|не (?:надо|нужно|напоминай|записывай|ставь)/i.test(asked);
}

/** Where the task will be done: Джорджик goes there before asking for «Сделать». */
export function placeOf(a: DogAction): Place | null {
  switch (a.type) {
    case 'create_product': return { section: 'products' };
    case 'update_price': case 'update_product': return { section: 'products', focus: a.article };
    case 'clear_reminder': case 'add_note': case 'set_status': case 'close_request': return { section: 'requests', focus: a.id };
    case 'update_client': return { section: 'clients' };
    case 'create_order': return { section: 'orders' };
    case 'confirm_order': case 'order_prices': case 'choose_supplier': case 'markup': return { section: 'order', focus: a.id, confirmed: false };
    case 'mark_paid': case 'mark_delivered': case 'add_payment': return { section: 'order', focus: a.id, confirmed: true };
    case 'create_request': return { section: 'requests' };
    case 'set_reminder': return { section: 'requests', focus: a.id };
    case 'create_client': return { section: 'clients' };
    case 'create_supplier': return { section: 'suppliers' };
    default: return null;
  }
}

const norm = (s: string) => s.trim().toLowerCase();
const exact = (s: string) => s.trim().replace(/[\\%_]/g, '\\$&'); // ilike without wildcards
function check(error: unknown) { if (error) throw new Error('Не сохранилось. Попробуйте ещё раз'); }
const clean = (s: string) => s.replace(/[⟦⟧|]/g, ' ').trim();

/** Changes a request; edit gets the visible note and the hidden marks after it (due, files, lost, B2B), as in RequestsPage. */
async function changeRequest(id: string, owner: string, edit: (note: string, marks: string) => Record<string, unknown>) {
  const got = await supabase.from('requests').select('comment').eq('id', id).eq('owner', owner).maybeSingle();
  check(got.error);
  if (!got.data) throw new Error('Запрос не найден');
  const c = (got.data.comment as string | null) ?? '', i = c.indexOf(' ⟦');
  const { data, error } = await supabase.from('requests').update({ ...edit(i < 0 ? c : c.slice(0, i), i < 0 ? '' : c.slice(i)), updated_at: new Date().toISOString() }).eq('id', id).eq('owner', owner).select('id');
  check(error);
  if (!data?.length) throw new Error('Запрос не найден');
}

/** Payment, delivery and confirmation of an order, with everything the order page changes together with them. */
async function changeOrder(a: DogAction, owner: string): Promise<{ said: string; place: Place | null }> {
  guardOpen(a.id);
  const got = await supabase.from('proformas').select('*').eq('id', a.id).eq('owner', owner).eq('trashed', false).is('merged_into', null).maybeSingle();
  check(got.error);
  const o = got.data as Proforma | null;
  if (!o) throw new Error('Заказ не найден');
  const now = new Date().toISOString(), date = isDay(a.date) ? a.date : today();
  if (date > today()) throw new Error('Эта дата ещё не наступила');
  const at = new Date(date + 'T00:00:00').toISOString();
  // Only if nobody changed the order meanwhile.
  const save = async (values: Record<string, unknown>) => {
    const { data, error } = await supabase.from('proformas').update({ ...values, updated_at: now }).eq('id', o.id).eq('owner', owner).eq('updated_at', o.updated_at).select('id');
    check(error);
    if (!data?.length) throw new Error('Заказ только что изменили. Попробуйте ещё раз');
  };
  const place: Place = { section: 'order', focus: o.id, confirmed: true };
  const rest: PromiseLike<{ error: unknown }>[] = [];
  let said: string;
  if (a.type === 'confirm_order') {
    if (o.confirmed) throw new Error('Этот заказ уже подтверждён');
    const lines = await supabase.from('proforma_items').select('quantity, unit_price').eq('proforma_id', o.id).limit(1000);
    check(lines.error);
    const items = (lines.data ?? []) as { quantity: number; unit_price: number }[];
    if (!items.length) throw new Error('В заказе нет товаров, подтверждать нечего');
    if (items.some(i => !(i.unit_price > 0))) throw new Error('Не у всех товаров есть цена продажи. Сначала заполните их');
    const total = totalOf(o, items);
    await save({ confirmed: true, confirmed_at: now, total_amount: total, extra_cost_on_invoice: true });
    if (o.client_code) {
      const c = await supabase.from('clients').select('id').eq('code', o.client_code).eq('owner', owner).maybeSingle();
      if (c.data) rest.push(supabase.from('client_transactions').upsert([{ client_id: c.data.id, proforma_id: o.id, date: today(), amount: total, details: `Счёт ${o.number}`, owner }], { onConflict: 'proforma_id' }));
    }
    rest.push(supabase.from('requests').update({ status: 'confirmed', updated_at: now }).eq('proforma_id', o.id).eq('owner', owner).eq('archived', false));
    said = 'Готово, заказ подтверждён';
  } else {
    if (!o.confirmed) throw new Error('Заказ ещё не подтверждён');
    if (a.type === 'add_payment') {
      const due = invoiceDue(o), sum = Math.round(a.price * 100) / 100;
      if (!(sum > 0)) throw new Error('Не понял сумму');
      if (a.currency !== o.currency) throw new Error(`Этот заказ в ${o.currency}, а сумма в ${a.currency}`);
      if (sum > due - 0.004) throw new Error(due > 0.004 ? `Осталось оплатить ${Math.round(due * 100) / 100} ${o.currency}. Если оплачено всё, скажите: отметь оплату` : 'Этот заказ уже оплачен');
      const labels = parseExpenseLabels(o.extra_delivery_label);
      await save({ extra_delivery_label: serializeExpenseLabels({ ...labels, payments: [...(labels.payments ?? []), { d: date, a: sum }] }) });
      return { said: `Готово, записал ${sum} ${o.currency}. Осталось ${Math.round((due - sum) * 100) / 100}`, place };
    }
    const field = a.type === 'mark_paid' ? 'paid' : 'delivered';
    if (!!o[field] === a.on) throw new Error(a.on ? 'Это уже отмечено' : 'Такой отметки и не было');
    await save({ [field]: a.on, [`${field}_at`]: a.on ? at : null });
    rest.push(supabase.from('requests').update({ [`check_${field}`]: a.on, updated_at: now }).eq('proforma_id', o.id).eq('owner', owner).eq('archived', false));
    if (field === 'paid') rest.push(supabase.from('client_transactions').update({ details: `Счёт ${o.number}${a.on ? ' (оплачен)' : ''}` }).eq('proforma_id', o.id));
    said = a.on ? `Готово, заказ ${field === 'paid' ? 'оплачен' : 'доставлен'}` : 'Готово, отметку убрал';
  }
  const failed = (await Promise.all(rest)).some(r => r.error);
  return { said: failed ? `${said}. Но запрос или счёт клиента не обновился, проверьте их` : said, place };
}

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
    if (a.date < today()) throw new Error('Эта дата уже прошла');
    const got = await supabase.from('requests').select('comment').eq('id', a.id).maybeSingle();
    check(got.error);
    if (!got.data) throw new Error('Запрос не найден');
    // Hidden mark at the end of the comment, as in RequestsPage.
    const { error } = await supabase.from('requests').update({ comment: `${(got.data.comment ?? '').replace(/ ⟦due:[^⟧]*⟧/g, '')} ⟦due:${a.date}⟧` }).eq('id', a.id);
    check(error);
    return { said: `Готово, напомню ${dm(a.date)}`, place: placeOf(a) };
  }
  if (a.type === 'create_supplier') {
    if (!a.card?.company.trim()) throw new Error('Не понял название компании');
    const { supplier, added } = await keepSupplier(owner, a.card);
    return { said: `Готово, поставщик ${supplier.company} ${added ? 'создан' : 'дополнен'}`, place: { section: 'suppliers', focus: supplier.company } };
  }
  if (a.type === 'create_client') {
    const code = a.client.trim(), name = a.name.trim() || code;
    if (!code) throw new Error('Не понял код клиента');
    const { error } = await supabase.from('clients').insert([{ code, name, phones: a.phones.trim(), country: a.country.trim(), owner }]);
    if ((error as { code?: string } | null)?.code === '23505') throw new Error('Такой код клиента уже есть');
    check(error);
    return { said: `Готово, клиент ${code} создан`, place: placeOf(a) };
  }
  if (a.type === 'clear_reminder') {
    await changeRequest(a.id, owner, (note, marks) => ({ comment: note + marks.replace(/ ⟦due:[^⟧]*⟧/g, '') }));
    return { said: 'Готово, напоминание убрал', place: placeOf(a) };
  }
  if (a.type === 'add_note') {
    const text = clean(a.text);
    if (!text) throw new Error('Не понял, что дописать');
    await changeRequest(a.id, owner, (note, marks) => ({ comment: (note.trim() ? `${note.trimEnd()}, ${text}` : text) + marks }));
    return { said: 'Готово, дописал', place: placeOf(a) };
  }
  if (a.type === 'set_status') {
    if (!a.status) throw new Error('Не понял, куда перенести');
    await changeRequest(a.id, owner, () => ({ status: a.status }));
    return { said: `Готово, запрос в «${STATUS[a.status]}»`, place: placeOf(a) };
  }
  if (a.type === 'close_request') {
    await changeRequest(a.id, owner, (note, marks) => ({ comment: `${note}${marks.replace(/ ⟦lost:[^⟧]*⟧/g, '')} ⟦lost:${today()}|${clean(a.text)}⟧` }));
    return { said: 'Готово, отметил отказ', place: placeOf(a) };
  }
  if (a.type === 'update_client') {
    const values = Object.fromEntries((['name', 'phones', 'country'] as const).map(k => [k, a[k].trim()]).filter(([, v]) => v));
    if (!Object.keys(values).length) throw new Error('Не понял, что изменить');
    const { data, error } = await supabase.from('clients').update(values).eq('code', a.client.trim()).eq('owner', owner).select('id');
    check(error);
    if (!data?.length) throw new Error('Клиент не найден');
    return { said: `Готово, клиент ${a.client.trim()} изменён`, place: placeOf(a) };
  }
  if (a.type === 'update_product') {
    const values = Object.fromEntries((['description', 'origin'] as const).map(k => [k, a[k].trim()]).filter(([, v]) => v));
    if (!Object.keys(values).length) throw new Error('Не понял, что изменить');
    const { data, error } = await supabase.from('products').update(values).eq('id', a.id).select('id');
    check(error);
    if (!data?.length) throw new Error('Товар не найден');
    return { said: 'Готово, товар изменён', place: placeOf(a) };
  }
  if (a.type === 'create_order') return createOrder(a, owner);
  if (a.type === 'order_prices' || a.type === 'choose_supplier' || a.type === 'markup') return fillOrder(a);
  if (a.type === 'confirm_order' || a.type === 'mark_paid' || a.type === 'mark_delivered' || a.type === 'add_payment') return changeOrder(a, owner);
  return { said: '', place: null };
}
