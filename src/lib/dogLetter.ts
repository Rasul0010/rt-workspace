import { invoiceDue } from './expenseLabels';
import { nextStep } from './requestFlow';
import type { Finding, WatchData } from './watchdog';

// Ready messages to clients. Written here from the rows, without the AI; the user copies and sends them.

export interface Letter { kind: 'pay' | 'delivery' | 'confirm' | 'answer' | 'offer' | 'decide' | 'inform' | 'quiet' | 'free'; /** own words of the user */ text?: string; /** day of the order, dd.mm */ day?: string; sum?: string; /** several orders */ orders?: number }
export const LETTER_NAME: Record<Letter['kind'], string> = { pay: 'про оплату', delivery: 'про доставку', confirm: 'про подтверждение заказа', answer: 'про запрос', offer: 'о нашем предложении', decide: 'про решение', inform: 'о доставке', quiet: 'о новом заказе', free: 'сообщение' };

export function letterText(l: Letter, lang: 'ru' | 'en'): string {
  const ru = lang === 'ru', of = l.day ? (ru ? ` от ${l.day}` : ` of ${l.day}`) : '';
  switch (l.kind) {
    case 'pay': return ru
      ? `Здравствуйте! Напоминаем об оплате ${l.orders ? `по ${l.orders} заказам` : `заказа${of}`}. Осталось оплатить ${l.sum}. Подскажите, пожалуйста, когда сможете оплатить? Спасибо!`
      : `Hello! A kind reminder about the payment for ${l.orders ? `your ${l.orders} orders` : `your order${of}`}. The amount due is ${l.sum}. Could you please let us know when you can pay? Thank you!`;
    case 'delivery': return ru ? `Здравствуйте! По вашему заказу${of}: уточняем доставку и скоро сообщим вам срок. Спасибо за ожидание!` : `Hello! Regarding your order${of}: we are checking the delivery and will let you know the date soon. Thank you for waiting!`;
    case 'confirm': return ru ? `Здравствуйте! Мы подготовили для вас предложение${of}. Подскажите, пожалуйста, подтверждаете заказ или нужно что-то изменить?` : `Hello! We prepared an offer${of} for you. Could you please tell us if you confirm the order or would like to change something?`;
    case 'answer': return ru ? 'Здравствуйте! Ваш запрос получили, готовим ответ. Спасибо за ожидание!' : 'Hello! We have received your request and are preparing our answer. Thank you for waiting!';
    case 'offer': return ru ? 'Здравствуйте! Напоминаем о нашем предложении. Подскажите, пожалуйста, интересно ли оно вам? Если готовы заказать, мы всё оформим.' : 'Hello! A kind reminder about our offer. Could you please tell us if you are interested? If you are ready to order, we will arrange everything.';
    case 'inform': return ru ? 'Здравствуйте! Доставку по вашему заказу мы организовали. Если есть вопросы, напишите нам. Спасибо!' : 'Hello! We have arranged the delivery of your order. If you have any questions, please write to us. Thank you!';
    case 'decide': return ru ? 'Здравствуйте! Подскажите, пожалуйста, что вы решили по вашему запросу? Если нужно, уточним цены и сроки.' : 'Hello! Could you please tell us what you decided about your request? We can check the prices and delivery time again if needed.';
    case 'free': return l.text ?? '';
    case 'quiet': return ru ? 'Здравствуйте! Давно не было от вас заказов. Нужны ли сейчас запчасти? Пришлите артикулы, и мы подготовим цены.' : 'Hello! We have not had an order from you for a while. Do you need any spare parts now? Send us the part numbers and we will prepare the prices.';
  }
}
export const money = (n: number, currency: string) => `${n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${currency}`;
export const dayOf = (v: string) => { const d = new Date(v); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`; };

/** The message for a remark of the check, or undefined when there is nothing to write to the client. */
export function letterOf(f: Finding, d: WatchData): Letter | undefined {
  const o = f.target?.type === 'order' ? d.orders.find(x => x.id === f.target!.id) : undefined, day = o && dayOf(o.confirmed_at ?? o.created_at);
  switch (f.id.split(':')[0]) {
    case 'unpaid': case 'delivered-unpaid': return o && { kind: 'pay', day, sum: money(Math.round(invoiceDue(o) * 100) / 100, o.currency) };
    case 'undelivered': return { kind: 'delivery', day };
    case 'smeta-old': return { kind: 'confirm', day };
    case 'no-answer': return { kind: 'answer' };
    case 'inform': return { kind: 'inform' };
    case 'due': case 'idle': {
      const r = d.requests.find(x => x.id === f.target?.id);
      if (r?.status === 'confirmed') return nextStep(r)?.id === 'inform' ? { kind: 'inform' } : undefined;
      return { kind: r?.status === 'recieved' ? 'answer' : r?.status === 'responsed' ? 'decide' : 'offer' };
    }
    case 'quiet': return { kind: 'quiet' };
  }
}
const WANTS = /^(?:(?:джордж\S*|ну|а|давай|пожалуйста)[\s,]+)*(?:напиши(?:те)?(?![а-яё])(?=.*(?:сообщени|письм|клиент|(?:^|\s)(?:про|об|о|насч[её]т)\s))|(?:составь|подготовь|сделай)(?:те)?(?![а-яё])(?=.*(?:сообщени|письм)))/i;
/** «Напиши хеликс про оплату». null: something else, the AI answers. client: found in the words. */
export const wantsLetter = (t: string) => WANTS.test(t) && !/поставщик|запрос|заметк|запомни|таблиц|отч[её]т|итог/i.test(t) && /сообщени|письм|оплат|долг|достав|подтвер|смет|клиент/i.test(t);
/** WhatsApp as it is said and heard: «ватсап», «вотс апп», «вацап». */
const WA = /(?:^|[^а-яёa-z])((?:в|во|на|по|через)\s+)?(whats?\s?app?|wats?app?|(?:в[ао]|уо|уа)т?[сц]\s?[аэ]пп?[а-яё]{0,2})(?![а-яёa-z])/i;
export const saysWhatsApp = (t: string) => WA.test(t);
const VERB = /^(?:(?:джордж\S*|ну|а|давай|пожалуйста|можешь|хочу|надо|нужно)[\s,]+)*(?:напиши|написать|отправь|отправить|пошли|послать|скинь|скинуть|сообщи|сообщить|передай|передать|открой|открыть|зайди|зайти)(?:те)?(?![а-яё])/i;
export const opensWith = (t: string) => VERB.test(t);
/** «Напиши TJ-10, что груз приехал»: the words themselves go to the client. rest: the task without the client. '' when nothing was said. */
export function ownWords(task: string, rest: string): string {
  const said = task.match(/(?:[\s,]что(?:бы)?\s+|:\s*)(.+)$/is)?.[1] ?? rest.replace(WA, ' ').replace(VERB, ' ').replace(/^[\s,.]*(?:(?:клиент[а-яё]*|сообщени[а-яё]*|письм[а-яё]*|ему|ей|им|чат|с|к|в|от меня|пожалуйста)(?![а-яё])[\s,.]*)+/i, '');
  const s = said.replace(WA, ' ').replace(/\s+/g, ' ').replace(/^[\s,.!?]+|[\s,]+$/g, '');
  return s && s[0].toUpperCase() + s.slice(1);
}
/** «Напиши TJ-10, что …» without the word WhatsApp: a client and then his message. */
export const tellsClient = (t: string) => VERB.test(t) && /[\s,]что\s+\S/i.test(t) && !/поставщик|запрос|заметк|запомни|таблиц|отч[её]т|итог|напомни/i.test(t);
export function letterFor(text: string, client: string, d: WatchData): Letter | string | null {
  const mine = d.orders.filter(o => (o.client_code ?? '').trim().toLowerCase() === client.trim().toLowerCase());
  const debts = mine.filter(o => o.confirmed && invoiceDue(o) > 0.004), wait = mine.filter(o => o.confirmed && !o.delivered), smetas = mine.filter(o => !o.confirmed);
  const date = (o: WatchData['orders'][number]) => dayOf(o.confirmed_at ?? o.created_at), last = (l: WatchData['orders']) => [...l].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const pay = (): Letter => {
    const sums = new Map<string, number>();
    for (const o of debts) sums.set(o.currency, (sums.get(o.currency) ?? 0) + invoiceDue(o));
    return { kind: 'pay', sum: [...sums].map(([c, n]) => money(Math.round(n * 100) / 100, c)).join(' + '), ...(debts.length > 1 ? { orders: debts.length } : { day: date(debts[0]) }) };
  };
  if (/оплат|долг/i.test(text)) return debts.length ? pay() : `${client} ничего не должен.`;
  if (/достав/i.test(text)) return wait.length ? { kind: 'delivery', day: date(last(wait)) } : `У ${client} всё доставлено.`;
  if (/подтвер|смет/i.test(text)) return smetas.length ? { kind: 'confirm', day: date(last(smetas)) } : `У ${client} нет неподтверждённых заказов.`;
  // Only «напиши сообщение клиенту X»: about what waits; with other words the AI writes it.
  if (text.split(/\s+/).length > 6) return null;
  return debts.length ? pay() : smetas.length ? { kind: 'confirm', day: date(last(smetas)) } : { kind: 'quiet' };
}
