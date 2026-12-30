import type { Place } from './dogActions';
import { findClient, toArticle } from './dogBrain';
import { toRu } from './lang';

// «Открой раздел товары», «назад», «вниз», «найди артикул…»: driving the site by voice, at once and
// without the AI.

export type Move = { do: 'go'; place: Place; said: string } | { do: 'scroll'; to: 'down' | 'up' | 'top' | 'bottom' } | { do: 'press'; name: string } | { do: 'no'; said: string } | { do: 'close' } | { do: 'rest' } | { do: 'review'; /** the rest, not urgent */ rest?: boolean } | { do: 'offers' } | { do: 'wide'; on: boolean } | { do: 'chats'; memory?: boolean } | { do: 'chat'; fresh: boolean } | { do: 'history' };

/** «Бухгалтер» and «Бухгалтерия» are closed for him: he is not shown there and does not open them. */
const CLOSED = /бухгалт|account/;
export const NO_ENTRY = 'В разделы «Бухгалтер» и «Бухгалтерия» у меня нет доступа. Откройте их сами.';
const SECTIONS: [RegExp, Exclude<Place['section'], 'order'>, string][] = [
  [/настро[а-я]*/, 'settings', 'Открыл настройки.'],
  [/архив[а-я]*/, 'archive', 'Открыл архив.'],
  [/товар[а-я]*|каталог[а-я]*|артикул[а-я]*/, 'products', 'Открыл товары.'],
  [/запрос[а-я]*/, 'requests', 'Открыл запросы.'],
  [/поставщик[а-я]*/, 'suppliers', 'Открыл поставщиков.'],
  [/клиент[а-я]*/, 'clients', 'Открыл клиентов.'],
  [/заказ[а-я]*|смет[а-я]*|проформ[а-я]*|инвойс[а-я]*|счет[а-я]*/, 'orders', 'Открыл заказы.'],
];
const GO = /^(?:открой(?:те)?|открыть|перейд[иё]м?(?:те)?|перейти|зайд[иё]м?(?:те)?|зайти|заход[иь]|иди|пойд[её]м|пошли|переключ[а-я]*|покажи(?:те)?|вернись|давай(?=\s+(?:в|на)\s))(?![а-я])/;
const FIND = /^(?:найди|найти|ищи|поищи|отыщи)(?![а-я])/;
const FILL = /(?:^|\s)(?:мне|нам|пожалуйста|раздел[а-я]*|страниц[а-я]*|вкладк[а-я]*|сайт[а-я]*|меню|там|и|в|во|на|к|ко|по|для|мои|наши|все|список|у|с|код|кодом)(?=\s|$)/g;
export const cleanSaid = (text: string) => text.toLowerCase().replace(/ё/g, 'е').replace(/[«»"!?]|[.,](?!\d)/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:джордж[а-я]*|слушай|ну|а|так|пожалуйста|давай(?!\s+(?:в|на)\s))\s+)+/, '');

export const RESTS = /^(?:(?:все|иди|можешь|ты|ложись|пора|давай|где)\s+)*(?:отдыха[а-я]*|отдохни|отдых|поспи|спи|спать|засыпай|отключ[а-я]*|выключ[а-я]*|на место|свободен)(?:\s+(?:пока|спасибо|джордж[а-я]*))*$/;

/** «Джорджик, проснись»: the only words he hears while he sleeps. */
export const WAKES = /(?:^|\s)(?:проснись|просыпайся|просыпаться|вставай|подъем|подъём|пора вставать|wake up)(?![а-яёa-z])[\s,.!]*/i;

/** What to do on the site, or null when it is a question or a task. codes: for «найди клиента …». */
export function moveOf(text: string, codes: string[] = []): Move | null {
  const t = cleanSaid(text);
  if (!t || t.length > 90) return null;
  if (RESTS.test(t)) return { do: 'rest' };
  if (/^(?:иди |вернись |верни |давай )?(?:назад|обратно)$/.test(t)) return { do: 'go', place: { section: 'back' }, said: 'Вернулся.' };
  if (/^(?:обнови(?:ть)?|перезагрузи(?:ть)?)(?: (?:сайт|страницу|страничку|данные|раздел))?$/.test(t)) return { do: 'go', place: { section: 'refresh' }, said: 'Обновил.' };
  const scroll = t.match(/^(?:(?:прокрути|пролистай|листай|полистай|спустись|поднимись|иди)(?: (?:страницу|дальше|еще))?\s*)?(вниз|ниже|вверх|выше|в (?:самое |самый )?начало|в (?:самый )?конец|в самый низ|в самый верх|наверх)$/);
  if (scroll) return { do: 'scroll', to: /начал|верх$|наверх/.test(scroll[1]) && scroll[1] !== 'вверх' ? 'top' : /конец|самый низ/.test(scroll[1]) ? 'bottom' : /вниз|ниже/.test(scroll[1]) ? 'down' : 'up' };
  if (/^(?:закройся|закрой (?:окно|отчет|чат|себя)|сверни(?:сь)?)$/.test(t)) return { do: 'close' };
  if (/^(?:открой |покажи |зайди в |перейди в )?(?:мне )?(?:все |список )?чат(?:ы|ов)(?: заказов)?$/.test(t)) return { do: 'chats' };
  if (/^(?:открой |покажи )?(?:мне )?(?:истори[а-я]* (?:чат[а-я]*|разговор[а-я]*)|прошлые (?:чат[а-я]*|разговор[а-я]*)|старые (?:чат[а-я]*|разговор[а-я]*))$/.test(t)) return { do: 'history' };
  if (/^(?:открой |создай |начни |давай )?нов(?:ый|ого|ая|ую) (?:чат[а-я]*|разговор[а-я]*|тем[а-я]*)$/.test(t)) return { do: 'chat', fresh: true };
  if (/^(?:открой|покажи|зайди в|перейди в) чат(?: заказа| по заказу)?$/.test(t)) return { do: 'chat', fresh: false };
  if (/^(?:рассказывай|рассказывай по порядку|рассказывай по одному|докладывай|давай по порядку|по порядку|по одному|начинай|что происходит|что нового|какие новости|что у нас(?: нового)?|разбер[а-я]* уведомлени[а-я]*|давай (?:разбер[а-я]*|уведомлени[а-я]*)|продолжай)$/.test(t)) return { do: 'review' };
  if (/^(?:покажи |расскажи |давай |разбер[а-я]* )?(?:(?:все |про )?остальное|мелочи|не ?срочное|остальные замечания|замечания)$/.test(t)) return { do: 'review', rest: true };
  if (/^(?:открой |покажи |сделай |составь |подготовь |дай )?(?:мне )?(?:списк[а-я]*|предложени[а-я]*)(?: предложени[а-я]*)?(?: для| по)? (?:всех |каждого |каждому )?клиент(?:ов|ам|а|у)$/.test(t)) return { do: 'offers' };
  if (/^(?:(?:открой|откройся|покажи|разверни|развернись|сделай) )?(?:все )?на (?:весь|полный) экран$|^развернись$/.test(t)) return { do: 'wide', on: true };
  if (/^(?:обычн[а-я]* (?:размер|окно)|сверни экран|уменьши(?:сь)?(?: окно)?|выйди из полного экрана)$/.test(t)) return { do: 'wide', on: false };
  const press = t.match(/^(?:нажми|кликни|жми)(?:те)?(?: на)?(?: кнопк[уи])? (.+)$/);
  if (CLOSED.test(press?.[1] ?? '')) return { do: 'no', said: NO_ENTRY };
  if (press) return { do: 'press', name: press[1] };
  if (/^(?:открой|покажи) (?:новый заказ|новую смету|форму (?:нового )?заказа)$/.test(t)) return { do: 'go', place: { section: 'new-order' }, said: 'Открыл новый заказ.' };

  const find = FIND.test(t), go = GO.test(t);
  if (!find && !go) return null;
  const said = t.replace(find ? FIND : GO, ' ');
  if (go && CLOSED.test(said)) return { do: 'no', said: NO_ENTRY };
  const hit = SECTIONS.find(([r]) => r.test(said));
  const rest = (hit ? said.replace(hit[0], ' ') : said).replace(FILL, ' ').replace(FILL, ' ').replace(/\s+/g, ' ').trim();
  if (hit && !rest) return find ? null : { do: 'go', place: { section: hit[1] }, said: hit[2] };
  if (hit?.[1] === 'products' || (find && !hit)) {
    const a = toArticle(rest);
    if (a.replace(/\D/g, '').length >= 2 && !/клиент|заказ|запрос/.test(rest)) return { do: 'go', place: { section: 'products', focus: a }, said: `Ищу артикул ${a}.` };
  }
  if (hit?.[1] === 'clients' || ((find || /заказы|сметы/.test(said)) && (!hit || hit[1] === 'orders'))) {
    const c = findClient(rest, codes);
    if (c && !c.rest.trim()) return hit?.[1] === 'orders' ? { do: 'go', place: { section: 'orders', focus: c.code }, said: `Заказы клиента ${c.code}.` } : { do: 'go', place: { section: 'clients', focus: c.code }, said: `Клиент ${c.code}.` };
  }
  return null;
}
/** «Открой заказ хеликс»: one order or request of a client, nothing more is asked. */
export function opensOne(text: string, codes: string[]): boolean {
  const t = cleanSaid(text);
  if (!GO.test(t)) return false;
  const c = findClient(t.replace(GO, ' ').replace(/(?:^|\s)(?:последн[а-я]*|заказ[а-я]*|смет[а-я]*|запрос[а-я]*|клиент[а-я]*)(?=\s|$)/g, ' ').replace(FILL, ' '), codes);
  return /заказ|смет|запрос/.test(t) && !!c && !c.rest.trim();
}
/** Only these need the list of client codes. */
export const needsCodes = (text: string) => { const t = cleanSaid(text); return (FIND.test(t) || GO.test(t)) && t.length <= 90; };

/* ---------- On the page ---------- */
const outside = (e: Element) => !e.closest('[role=dialog][aria-label="Джорджик"]');
export function scrollPage(to: 'down' | 'up' | 'top' | 'bottom') {
  const boxes = [document.scrollingElement, ...document.querySelectorAll('div,main,section')].filter((e): e is HTMLElement => !!e && outside(e) && e.scrollHeight > e.clientHeight + 20 && e.clientHeight > 150 && (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY)));
  const box = boxes.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  if (!box) return false;
  box.scrollTo({ top: to === 'top' ? 0 : to === 'bottom' ? box.scrollHeight : box.scrollTop + (to === 'down' ? 0.8 : -0.8) * box.clientHeight, behavior: 'smooth' });
  return true;
}

// Buttons that change or lose something are never pressed by a word that may be misheard.
const RISKY = /измен|удал|очист|корзин|подтверд|отмен|сохран|оплач|оплат|достав|объедин|разъедин|отказ|выйти|выход|архив|импорт|загруз|сброс|создать|добавить|вернуть|готово|delet|remov|clear|trash|confirm|cancel|undo|save|paid|pay|deliver|merge|split|lost|log out|archiv|import|upload|reset|creat|\badd\b|return|done|chang|edit/i;
export function pressButton(name: string): string {
  const want = cleanSaid(name);
  const all = [...document.querySelectorAll<HTMLElement>('button,a[href],[role=button],[role=tab]')].filter(e => outside(e) && e.offsetParent && !(e as HTMLButtonElement).disabled);
  const label = (e: HTMLElement) => cleanSaid(toRu(e.innerText || e.getAttribute('aria-label') || e.title || ''));
  const hits = all.filter(e => label(e) === want), near = hits.length ? hits : want.length > 3 ? all.filter(e => label(e).startsWith(want)) : [];
  if (near.some(e => CLOSED.test(label(e)))) return NO_ENTRY;
  if (!near.length) return `Не нашёл кнопку «${name}».`;
  if (near.length > 1) return `Кнопок «${name}» несколько, нажмите нужную.`;
  if (RISKY.test(near[0].innerText + near[0].title + (near[0].getAttribute('aria-label') ?? ''))) return `«${name}» нажмите сами: эта кнопка меняет данные.`;
  near[0].click();
  return 'Нажал.';
}
