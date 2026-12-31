import { stageOf } from './requestFlow';
import type { Product } from './supabase';
import type { ChatLine, DogAction, DogReply } from './dogActions';
import { invoiceDue } from './expenseLabels';
import { sayCode } from './clientCodes';
import { ago, clientFacts, daysBetween, type Finding, type WatchData } from './watchdog';
import { dayReport, todoOf, type DayRow } from './dayReport';
import { column, type Row } from './dogText';
import { BLANK } from './dogBlank';
import { currentStory, dayStory, onlyAsked, partAsked, type Advised } from './dayStory';

// Джорджик's own head: understands ordinary questions and tasks without the AI, free and on the device.
// Pure: the rows come from the caller. When the AI is connected it answers first (see dogActions.askDog).

export type FoundProduct = Pick<Product, 'id' | 'article' | 'brand' | 'description' | 'price_aed' | 'price_usd' | 'price_tjs'>;
export interface BrainData { /** advice of the morning, already paid for */ tips?: Advised[]; data: WatchData; findings: Finding[]; productsTotal: number | null; findProducts: (article: string) => Promise<FoundProduct[]> }

const low = (s: string) => s.toLowerCase().replace(/ё/g, 'е');
const plain = (s: string) => low(s).replace(/[^a-zа-я\d]/g, '');
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dm = (d: string) => { const x = iso(new Date(d)); return `${x.slice(8, 10)}.${x.slice(5, 7)}`; };
const num = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const plural = (n: number, a: string, b: string, c: string) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c}`;
const orders = (n: number) => plural(n, 'заказ', 'заказа', 'заказов');

/* ---------- Numbers said in words ---------- */
const UNITS: Record<string, number> = { ноль: 0, один: 1, одна: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14, пятнадцать: 15, шестнадцать: 16, семнадцать: 17, восемнадцать: 18, девятнадцать: 19 };
const TENS: Record<string, number> = { двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60, семьдесят: 70, восемьдесят: 80, девяносто: 90 };
const HUNDREDS: Record<string, number> = { сто: 100, двести: 200, триста: 300, четыреста: 400, пятьсот: 500, шестьсот: 600, семьсот: 700, восемьсот: 800, девятьсот: 900 };
/** «сто восемьдесят один» → «181». */
export function wordsToNumbers(t: string): string {
  const out: string[] = [];
  let sum = 0, size = 0; // size: the last part added (100, 10, 1); 0 = no number open
  const flush = () => { if (size) out.push(String(sum)); sum = 0; size = 0; };
  for (const w of low(t).split(/\s+/)) {
    const [v, s] = w in HUNDREDS ? [HUNDREDS[w], 100] : w in TENS ? [TENS[w], 10] : w in UNITS ? [UNITS[w], 1] : [0, 0];
    if (!s) { flush(); out.push(w); continue; }
    if (size && s >= size) flush();
    sum += v; size = s;
    if (s === 1) flush();
  }
  flush();
  return out.join(' ');
}

/* ---------- Which client is meant ---------- */
const TJ = ['tj', 'тиджей', 'тиджеи', 'тиджэй', 'тижей', 'тидж', 'тдж', 'тж', 'тиджи', 'диджей', 'тейджей'];
const CYR: Record<string, string> = { a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'дж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', y: 'и', z: 'з' };
/** orbit → орбит: a code nobody has told how to say. */
const cyrillic = (c: string) => c.replace(/sh/g, 'ш').replace(/ch/g, 'ч').replace(/[a-z]/g, x => CYR[x]);
function variants(code: string): string[] {
  const c = plain(code.replace(/С/g, 'C')), out = new Set([c, plain(sayCode(code))]);
  const m = c.match(/^([a-z]+)(\d+)$/);
  if (m?.[1] === 'tj') TJ.forEach(x => out.add(x + m[2]));
  if (m && m[1].length === 1) for (const x of { c: ['с', 'ц', 'це', 'си'], a: ['а'] }[m[1]] ?? []) out.add(x + m[2]);
  if (c === 'psh') ['пиш', 'пише', 'пиша', 'пишэ', 'пеша'].forEach(x => out.add(x));
  if (c === 'nug') ['нюк', 'нук', 'нюг', 'наг', 'nuke'].forEach(x => out.add(x));
  if (c === 'gp') ['жипи', 'гп', 'джипи'].forEach(x => out.add(x));
  if (c === 'kaybek') ['кайбэк', 'кайбак', 'kayback'].forEach(x => out.add(x));
  if (c === 'jako') ['жако', 'яко', 'jaco'].forEach(x => out.add(x));
  if (c === 'lion') ['лион', 'лайн', 'line'].forEach(x => out.add(x));
  if (c === 'yer') ['ер', 'year'].forEach(x => out.add(x));
  if (c === 'tarkis') out.add('таркиз');
  if (c === 'helix') ['хелик', 'геликс', 'хэликс', 'helics'].forEach(x => out.add(x));
  if (/^[a-z]{3,}$/.test(c)) out.add(cyrillic(c));
  return [...out].filter(Boolean);
}
function fits(said: string, v: string): boolean {
  if (said === v) return true;
  if (/\d$/.test(v)) return false; // TJ-10 is not TJ-100
  if (/^[а-я]+$/.test(v) && said.startsWith(v)) return v.length <= 3 ? /^(?:а|у|е|ом|ы)$/.test(said.slice(v.length)) : /^(?:а|у|е|ом|ы|и|ой|ю|я)$/.test(said.slice(v.length));
  return /^[а-я]{5,}а$/.test(v) && said.length === v.length && said.slice(0, -1) === v.slice(0, -1); // омега → омегу
}
const NOT_CODES = new Set(['а', 'дан', 'мап', 'ер', 'нук', 'наг']); // too close to ordinary words: only after «клиент» or alone
/** The client named in the text, and the text without the name. */
export function findClient(text: string, codes: string[]): { code: string; rest: string } | null {
  const words = wordsToNumbers(low(text).replace(/([a-zа-я])-(?=[a-zа-я\d])/g, '$1 ')).split(/[\s,.!?;:«»"]+/).filter(Boolean);
  const list = codes.map(code => ({ code, v: variants(code) }));
  for (let len = Math.min(5, words.length); len; len--) for (let i = 0; i + len <= words.length; i++) {
    const said = plain(words.slice(i, i + len).join(''));
    const hit = list.find(x => x.v.some(v => fits(said, v) && (!(NOT_CODES.has(v) || /^\d+$/.test(v)) || words.length === len || /^(клиент|заказ|запрос|долж|долг|у$|про$|для$)/.test(words[i - 1] ?? ''))));
    if (hit) return { code: hit.code, rest: [...words.slice(0, i), ...words.slice(i + len)].join(' ') };
  }
  return null;
}

/* ---------- Articles and brands ---------- */
const LETTERS: [string, string][] = [['дабл ю', 'W'], ['икс', 'X'], ['игрек', 'Y'], ['зет', 'Z'], ['джей', 'J'], ['кей', 'K'], ['эйч', 'H'], ['эм', 'M'], ['эн', 'N'], ['эр', 'R'], ['эс', 'S'], ['эл', 'L'], ['эль', 'L'], ['эф', 'F'], ['би', 'B'], ['бэ', 'B'], ['бе', 'B'], ['си', 'C'], ['це', 'C'], ['ди', 'D'], ['дэ', 'D'], ['де', 'D'], ['пи', 'P'], ['пэ', 'P'], ['пе', 'P'], ['ти', 'T'], ['тэ', 'T'], ['те', 'T'], ['ви', 'V'], ['вэ', 'V'], ['ка', 'K'], ['эй', 'A'], ['а', 'A'], ['м', 'M'], ['р', 'R'], ['с', 'C'], ['т', 'T'], ['н', 'H'], ['к', 'K'], ['в', 'B'], ['е', 'E'], ['о', 'O'], ['х', 'X'], ['д', 'D'], ['б', 'B'], ['п', 'P'], ['л', 'L'], ['и', 'I'], ['г', 'G']];
const LETTER = new Map(LETTERS);
/** «эм 135 а стандарт» → «M135A-STD», «M135A 0.5» → «M135A-050». */
export function toArticle(said: string): string {
  let size = '';
  let t = low(said).replace(/ноль\s+(?:целых\s+)?(\d{2,3})\s*$/, '0$1').replace(/\s*[-–]\s*/g, '-');
  t = wordsToNumbers(t).replace(/(\d)\s*(?:дефис|тире|минус)\s*/g, '$1-');
  t = t.replace(/[\s-]*(?:стандарт\S*|std)\s*$/, () => { size = 'STD'; return ''; });
  if (!size) t = t.replace(/[\s-]+0[.,]?\s?(\d{1,2})\s*$/, (_m, d: string) => { size = '0' + d.padEnd(2, '0'); return ''; });
  const base = t.trim().split(/\s+/).map(w => LETTER.get(w) ?? w.replace(/[а-я]/g, x => LETTER.get(x) ?? '')).join('').toUpperCase().replace(/[^A-Z\d./-]/g, '').replace(/^[-./]+|[-./]+$/g, '');
  return /\d/.test(base) ? base + (size && `-${size}`) : '';
}
const BRANDS: Record<string, string> = { тайхо: 'TAIHO', тайха: 'TAIHO', типи: 'TP', эндиси: 'NDC', ндс: 'NDC', ндц: 'NDC', энпиар: 'NPR', нпр: 'NPR', рик: 'RIK', аксель: 'AXCEL', аксел: 'AXCEL', нап: 'NAP', кайба: 'KYB', каяба: 'KYB', кейвайби: 'KYB', сейкен: 'SEIKEN', дайдо: 'DAIDO', эксель: 'EXCEL', тото: 'TOTO', мусаши: 'MUSASHI', тойо: 'TOYO', сан: 'SUN' };
function toBrand(said: string, known: string[]): string {
  const p = plain(said);
  return known.find(b => plain(b) === p) ?? BRANDS[p] ?? (/^[a-z\d]/.test(p) && !/[а-я]/.test(p) ? said.trim().toUpperCase() : '');
}
const CUR: [RegExp, DogAction['currency']][] = [[/доллар|usd|\$/i, 'USD'], [/сомон|tjs/i, 'TJS'], [/дирхам|aed/i, 'AED']];
const currency = (t: string) => CUR.find(([r]) => r.test(t))?.[1] ?? 'AED';

/* ---------- Dates ---------- */
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'ма', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export function findDate(text: string, now: Date): string {
  const t = wordsToNumbers(text), at = (n: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  if (/послезавтра/.test(t)) return at(2);
  if (/завтра/.test(t)) return at(1);
  if (/сегодня/.test(t)) return at(0);
  const inN = t.match(/через\s+(?:(\d+)\s+)?(день|дня|дней|недел|месяц)/);
  if (inN) return at(Number(inN[1] ?? 1) * (inN[2] === 'недел' ? 7 : inN[2] === 'месяц' ? 30 : 1));
  const wd = ['воскресен', 'понедельник', 'вторник', 'сред', 'четверг', 'пятниц', 'суббот'].findIndex(d => t.includes(d));
  if (wd >= 0) return at((wd - now.getDay() + 7) % 7 || 7);
  const d = t.match(/(?:^|\s)(\d{1,2})[./](\d{1,2})(?!\d)/), w = t.match(/(\d{1,2})(?:-?го)?\s+(янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)/);
  const day = Number(d?.[1] ?? w?.[1]), month = d ? Number(d[2]) : w ? MONTHS.findIndex(m => w[2].startsWith(m) && (m !== 'ма' || w[2] !== 'мар')) + 1 : 0;
  if (!day || day > 31 || !month || month > 12) return '';
  const y = now.getFullYear(), v = new Date(y, month - 1, day);
  if (v.getDate() !== day) return '';
  return iso(iso(v) < iso(now) ? new Date(y + 1, month - 1, day) : v);
}

/* ---------- Arithmetic ---------- */
function calc(text: string): number | null {
  const t = wordsToNumbers(text.replace(/сколько\s+(это\s+)?(будет|получится)|посчита\S*|рав(но|няется)/gi, ' ')).replace(/полтор[аы]/g, '1.5').replace(/(\d+) с половиной/g, '$1.5').replace(/(\d)[\s\u00a0](?=\d{3}(?!\d))/g, '$1').replace(/умнож\S*(\s+на)?|помнож\S*(\s+на)?|[x×х](?=\s*\d)/g, '*').replace(/раздел\S*(\s+на)?|дел\S*(\s+на)|÷|:/g, '/').replace(/плюс|прибав\S*/g, '+').replace(/минус|отня\S*|вычесть/g, '-').replace(/(\d+(?:[.,]\d+)?)\s*(?:%|процент\S*)\s+от\s+/g, '$1/100*').replace(/(\d)\s+(?:штук\S*\s+)?(?:по|на)\s+(?=\d)/g, '$1*').replace(/(\d),(?=\d)/g, '$1.');
  const m = t.match(/-?\d+(?:\.\d+)?(?:\s*[-+*/]\s*-?\d+(?:\.\d+)?)+/);
  if (!m || /\d/.test(t.replace(m[0], ''))) return null; // a part not understood: no wrong answer
  const parts = m[0].replace(/\s/g, '').match(/(?<![\d.])-?\d+(?:\.\d+)?|[-+*/]/g) ?? [];
  const sum: number[] = [Number(parts[0])];
  for (let i = 1; i + 1 < parts.length; i += 2) {
    const v = Number(parts[i + 1]), op = parts[i];
    if (op === '+' || op === '-') sum.push(op === '+' ? v : -v); else sum.push(op === '*' ? sum.pop()! * v : sum.pop()! / v);
  }
  const r = sum.reduce((a, b) => a + b, 0);
  return Number.isFinite(r) ? r : null;
}

/* ---------- Answers ---------- */
const ASK = { brand: 'Какой бренд?', article: 'Какой артикул?', client: 'Какой клиент?', date: 'Когда напомнить?', price: 'Какая новая цена?' };
const GLUE: Record<string, string> = { [ASK.brand]: ' бренд ', [ASK.article]: ' артикул ', [ASK.client]: ' клиент ', [ASK.date]: ' ', [ASK.price]: ' цена ' };
const blank: DogAction = { ...BLANK, type: 'create_product' };
const say = (reply: string, ...actions: Partial<DogAction>[]): DogReply => ({ reply, actions: actions.map(a => ({ ...blank, ...a })) });
export const HELP = column('Можно спросить', [['Полный отчёт за сегодня'], ['Что надо сделать'], ['Кто должен'], ['Что с клиентом TJ-10'], ['Цена артикула R457A-STD'], ['Создай артикул, запрос или клиента'], ['Напомни клиенту завтра']]);

type Sum = Map<string, number>;
const add = (m: Sum, c: string, n: number) => m.set(c, (m.get(c) ?? 0) + n);
const sums = (m: Sum) => [...m].filter(([, n]) => n > 0.004).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${num(n)} ${c}`).join(' и ');
const same = (a: string | null | undefined, b: string) => plain((a ?? '').replace(/С/g, 'C')) === plain(b.replace(/С/g, 'C'));
const note = (c: string | null) => (c ?? '').replace(/ ⟦[^⟧]*⟧/g, '').replace(/^\s*\d{3,}(?:\/\d+)?\s*[-–=:]?\s*/, '').trim().slice(0, 40);

/** Which parts of the day's report are asked for. */
function dayWish(said: string) {
  const t = said.replace(/[?!.,]+(?!\d)/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:джордж\S*|ну|а|так) /, ''); // dictation puts a full stop
  const setsTask = /(постав|созда|добав)\S*.*напомин/.test(t);
  const wantsAll = /(полн|общ|весь|дневн)\S* отчет|отчет.*(за|на) (сегодня|день|вчера|позавчера)|(ежедневн\S*|сегодняшн\S*|вчерашн\S*) отчет|^(дай |дайте |покажи |скажи |сделай |мне |текущий |пожалуйста )*отчет( пожалуйста)?$|итог\S* дня|(за|на) (сегодня|день|вчера) отчет/.test(t);
  const wantsDone = wantsAll || /что\s.*(сдела(но|л|ли)|был[оа]\s*(сегодня|вчера|$)|произошло)|итог/.test(t);
  const wantsTodo = wantsAll || /(что|чего|кому).*(надо|нужно|делать|осталось сделать)|задач|дела на|план на|список дел/.test(t);
  const wantsRemind = wantsAll || (!setsTask && /(как|есть|покаж|список|мои|сколько)\S*\s.*напоминани|о чем.*напомн|^напоминания/.test(t));
  const wantsErrors = /(ошибк|неправильн|что не так|не ?заполнен)/.test(t) && !/исправ/.test(t);
  return { wantsAll, wantsDone, wantsTodo, wantsRemind, wantsErrors };
}
const ERRORS = ['below-cost', 'missing', 'dearer', 'unknown-client', 'same-code', 'same-product', 'paid-mismatch', 'delivered-mismatch'];
/** The report of the day is counted here, exactly, also when the AI is connected. */
export const asksForDay = (text: string) => {
  const t = low(text).trim(), w = dayWish(t);
  return !/совет|рекоменд|подскаж|предлож/.test(t) && (w.wantsDone || w.wantsTodo || w.wantsRemind || w.wantsErrors);
};

/** «Дай отчёт» is the whole report, also while he goes through the things of one client. */
export const asksForReport = (text: string) => asksForDay(text) && dayWish(low(text)).wantsAll;

/** «Спасибо», «ты тут», «окей»: answered at once and for free. Not when he has just asked something: then it is an answer to him. */
export function smallTalk(text: string, asked = ''): string | null {
  const t = low(text).replace(/[?!.,]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:джордж\S*|ну|а|так)\s+)+/, '');
  if (/^(?:ты (?:тут|здесь|где|меня слышишь|слышишь)|(?:ты )?слышишь меня|ау|алло)$/.test(t)) return 'Я тут. Слушаю вас.';
  if (/^(?:доброе утро|добрый день|добрый вечер|здравствуй(?:те)?|салам(?: алейкум)?|ассалам алейкум)$/.test(t)) return 'Здравствуйте. Чем помочь?';
  if (/\?\s*$|\[карточки:/.test(asked.trim())) return null;
  if (/^(?:(?:большое |ок |окей |вс[её] )?спасибо(?: большое| тебе)?|благодарю|(?:ты )?(?:молодец|умница|красавчик)|(?:вс[её] )?(?:отлично|супер|класс|круто))$/.test(t)) return 'Рад помочь.';
  if (/^(?:ок|окей|хорошо|ладно|понял|понятно|ясно|ничего|не надо|не не надо|окей вс[её]|вс[её] окей)$/.test(t)) return 'Хорошо.';
  return null;
}

/** Short questions that are only counted: answered at once, without waiting for the AI. */
export function clearQuestion(text: string): boolean {
  const t = low(text).replace(/[?!.,]+(?!\d)/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:джордж\S*|скажи|покажи|а|ну|пожалуйста|мне|дай)\s+)+/, '');
  if (!t || t.split(' ').length > 9 || /таблиц|анализ|сравн|почему|совет|рекоменд|если|кроме|больше|меньше|средн/.test(t)) return false;
  return /^(?:кто (?:мне |нам )?(?:сколько )?должен|(?:все )?(?:долги|должники)|сколько (?:мне |нам )?(?:всего )?должны)$/.test(t)
    || /^(?:что|какие заказы|сколько заказов) не ?(?:доставлен\S*|оплачен\S*|подтвержд\S*)$/.test(t)
    || /^(?:какие (?:есть )?|открытые |сколько (?:открытых )?)?запрос(?:ы|ов)$/.test(t)
    || /^(?:продажи|сколько продали|что продали|новые заказы|сколько заказов)(?: (?:за )?(?:сегодня|вчера|неделю|месяц|прошлый месяц|этот месяц))$/.test(t)
    || /^(?:кто (?:давно не заказывал|пропал)|что (?:берут )?чаще всего(?: берут)?|который час|сколько времени|какое сегодня число|привет|как дела)$/.test(t)
    || (/^(?:сколько будет|посчитай|посчитать)\s/.test(t) && calc(t) !== null);
}

/** «Открой заказ 9103», «зайди в последнюю смету», «открой смету хеликс»: null when it is not that. */
export function findOpen(text: string, data: WatchData, now = new Date()): DogReply | null {
  const t = low(text).replace(/[«»"!?.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > 80 || !/(?:^|\s)(?:открой|открыть|открывай|зайд[иё]\S*|зайти|заход[иь]|перейд[иё]\S*|перейти|покажи)(?=\s)/.test(t) || !/заказ(?!чик)|смет|проформ|инвойс|сч[её]т/.test(t) || /заказы|сметы|сколько|чат|товар|артикул|запрос|нов(?:ый|ую)/.test(t)) return null;
  const codes = [...new Set(data.orders.map(o => o.client_code.trim()).filter(Boolean))];
  const newest = (l: typeof data.orders) => [...l].sort((x, y) => y.created_at.localeCompare(x.created_at));
  const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, ''), last = /послед|свеж/.test(t), draft = /смет|проформ|неподтвержд|не подтвержд/.test(t);
  const words = wordsToNumbers(t), n = digits(words.match(/\d[\d\s-]*/)?.[0]);
  const named = findClient(t, codes);
  let list = n.length > 2 ? data.orders.filter(o => digits(o.number) === n) : [];
  if (!list.length && named) list = data.orders.filter(o => same(o.client_code, named.code));
  // «Заказ файл 102» → FAYZ-102: the letters are misheard, the number is not.
  if (!list.length && !named && n.length > 1) { const c = codes.filter(x => /[A-Z]/i.test(x) && x.match(/(\d+)\D*$/)?.[1] === n); if (c.length === 1) list = data.orders.filter(o => same(o.client_code, c[0])); }
  if (!list.length && !named && !n && last) list = data.orders;
  if (!list.length) return n || last ? { reply: n ? `Заказ ${n} не нашёл.` : 'Заказов нет.', actions: [] } : null;
  const work = list.filter(o => !(o.confirmed && o.archived)), wanted = (work.length ? work : list).filter(o => !draft || !o.confirmed);
  list = newest(wanted.length ? wanted : work.length ? work : list);
  if (last) list = list.slice(0, 1);
  const card = (o: (typeof list)[number]) => ({ ...BLANK, type: 'open_order' as const, id: o.id, client: o.client_code, confirmed: o.confirmed, text: `№ ${o.number}, ${ago(daysBetween(o.created_at, now))}, ${o.confirmed ? (o.paid ? 'оплачен' : 'не оплачен') : 'не подтверждён'}` });
  return list.length === 1 ? { reply: `Открываю ${list[0].confirmed ? 'заказ' : 'смету'} ${list[0].client_code.trim()}.`, actions: [card(list[0])] }
    : { reply: `У клиента ${list[0].client_code.trim()} ${orders(list.length)}, выберите.`, actions: list.slice(0, 5).map(card) };
}

export async function think(text: string, history: ChatLine[], b: BrainData, now = new Date()): Promise<DogReply> {
  const part = partAsked(text, history);
  if (part >= 0) return { reply: onlyAsked(currentStory(b.data, b.findings, now, b.tips).parts[part], text), actions: [] };
  // An answer to his question («Какой бренд?» → «тайхо») completes the task before it.
  let task = text;
  for (let i = history.length - 1; i > 0 && history[i].role === 'assistant' && GLUE[history[i].text] && history[i - 1].role === 'user'; i -= 2) task = history[i - 1].text + GLUE[history[i].text] + task;
  const t = low(task).trim();
  const past = (d: string) => ago(daysBetween(d, now));
  const { data } = b;
  const open = data.requests.filter(r => !/ ⟦lost:/.test(r.comment ?? ''));
  const codes = [...new Set([...data.clients.map(c => c.code), ...data.orders.map(o => o.client_code), ...open.map(r => r.title)].map(c => (c ?? '').trim()).filter(Boolean))];
  const named = findClient(t, codes);
  const his = /(^|\s)(он|она|они|ему|ей|его|у него|у нее|им|этот клиент|этого клиента|этому клиенту)(\s|$|[?.,])/.test(t);
  const before = () => { for (const h of [...history].reverse()) { const c = findClient(h.text, codes); if (c) return c.code; } return ''; };
  const code = named?.code || (his ? before() : '');
  const rest = named?.rest ?? wordsToNumbers(t);
  const ofClient = data.orders.filter(o => same(o.client_code, code)).sort((x, y) => y.created_at.localeCompare(x.created_at));
  const active = (o: (typeof data.orders)[number]) => !(o.confirmed && o.archived);
  const brands = [...new Set([...data.items.map(i => i.brand), ...data.newProducts.map(p => p.brand)].filter(Boolean))];

  /* The day: what was done, what to do, what to be reminded of */
  const back = /позавчера/.test(t) ? 2 : /вчера/.test(t) ? 1 : 0, dayName = ['Сегодня', 'Вчера', 'Позавчера'][back];
  const { wantsAll, wantsDone, wantsTodo, wantsRemind, wantsErrors } = dayWish(t);
  if (wantsAll && !code && !wantsErrors) return say(dayStory(data, b.findings, now, back, b.tips).text);
  if (wantsDone || wantsTodo || wantsRemind || wantsErrors) {
    const r = dayReport(data, now, back), mine = <T extends { client: string }>(l: T[]) => (code ? l.filter(x => same(x.client, code)) : l);
    const rows = (l: DayRow[]): Row[] => l.map(x => { const [, what, sum] = x.text.match(/^(.*?)(?:: ([\d\s\u00a0.,]+ [A-Z]{3}))?$/) ?? ['', x.text, '']; return [x.client, sum, what]; });
    const out: string[] = [];
    if (wantsDone) { const l = mine(r.done); out.push(l.length ? column(`${dayName} сделано: ${l.length}`, rows(l), 15) : `${dayName} ничего не отмечено.`); }
    if (wantsTodo) { const l = mine(todoOf(b.findings)); out.push(l.length ? column(`Надо сделать: ${l.length}`, l.map(f => { const [, what, sum] = f.text.match(/^(.*?)(?:: ([\d\s\u00a0.,]+ [A-Z]{3}))?$/) ?? ['', f.text, '']; return [f.client, sum, what, f.todo]; }), 10) : 'Срочных дел нет.'); }
    if (wantsErrors) { const l = mine(b.findings.filter(f => ERRORS.includes(f.id.split(':')[0]))); out.push(l.length ? column(`Ошибки: ${l.length}`, l.map(f => [f.client, '', f.text, f.todo]), 15) : 'Ошибок не нашёл.'); }
    if (wantsRemind) { const l = mine(r.remind); out.push(l.length ? column(`Напоминания: ${l.length}`, rows(l)) : 'Напоминаний на ближайшие 7 дней нет.'); }
    return say(out.join('\n'));
  }

  /* Tasks */
  const wantsNew = /(созда|добав|завед|заведи|новый|сделай)/.test(t);
  if (/удал|сотри|убери/.test(t)) return say('Удалять я не умею, это лучше сделать вам самим.');
  if (wantsNew && /артик|товар/.test(t)) {
    const cut = (from: RegExp, till: RegExp) => { const m = from.exec(t); if (!m) return ''; const s = t.slice(m.index + m[0].length); const e = till.exec(s); return (e ? s.slice(0, e.index) : s).trim(); };
    const parts = t.split(/артикул\S*|товар\S*/).slice(1).map(x => x.trim()).filter(Boolean);
    const said = (parts.find(x => toArticle(x.split(/бренд|фирм|цен[аоуы]|описани|страна|[,;]/)[0])) ?? '').split(/бренд|фирм|цен[аоуы]|описани|страна|[,;]/)[0];
    const article = toArticle(said);
    if (!article) return say(ASK.article);
    const brand = toBrand(cut(/.*(?:бренд\S*|фирм\S*)\s*/, /цен[аоуы]|описани|страна|[,;]/), brands);
    if (!brand) return say(ASK.brand);
    const price = Number((wordsToNumbers(cut(/цен[аоуы]\S*\s*/, /бренд|описани|[;]/)).match(/\d+(?:[.,]\d+)?/)?.[0] ?? '0').replace(',', '.'));
    return say(`Создам артикул ${article}, бренд ${brand}. Сделать?`, { article, brand, price, currency: currency(t), description: cut(/описани\S*\s*/, /цен[аоуы]|бренд|страна|[;]/).toUpperCase(), uom: /комплект|набор|сет\b|set/.test(t) ? 'SET' : 'PCS' });
  }
  if (/(отмет|пометь|поставь|запиши|проставь)/.test(t) && /(оплат|оплач|достав)/.test(t) && !/напомн|не ?(оплач|достав)/.test(t)) {
    if (!code) return say(ASK.client);
    const field = /достав/.test(t) ? 'delivered' as const : 'paid' as const, done = field === 'paid' ? 'оплачен' : 'доставлен';
    const list = ofClient.filter(o => o.confirmed && !o[field]);
    if (!list.length) return say(`У клиента ${code} нет подтверждённых заказов, которые ещё не отмечены.`);
    return say(list.length > 1 ? `У клиента ${code} таких заказов ${list.length}, выберите.` : `Отмечу: заказ ${code} ${done}. Сделать?`,
      ...list.slice(0, 5).map(o => ({ type: field === 'paid' ? 'mark_paid' as const : 'mark_delivered' as const, id: o.id, client: o.client_code, confirmed: true, text: `заказ ${past(o.confirmed_at ?? o.created_at)}, ${num(o.total_amount ?? 0)} ${o.currency}` })));
  }
  if (/напомни|напоминани/.test(t) && !/(какие|покаж|список|сколько)/.test(t)) {
    if (!code) return say(ASK.client);
    const list = open.filter(r => same(r.title, code) && r.status !== 'confirmed');
    if (!list.length) return say(`У клиента ${code} нет открытых запросов. Напоминание ставится на запрос.`);
    const date = findDate(rest, now);
    if (!date) return say(ASK.date);
    return say(list.length > 1 ? `У клиента ${code} ${plural(list.length, 'запрос', 'запроса', 'запросов')}. На какой поставить?` : `Напомню по запросу ${code} ${dm(date + 'T12:00:00')}. Сделать?`, ...list.slice(0, 5).map(r => ({ type: 'set_reminder' as const, id: r.id, client: r.title, date, text: note(r.comment) })));
  }
  if (wantsNew && /запрос/.test(t)) {
    if (!code) return say(ASK.client);
    const words = rest.replace(/^.*?запрос\S*\s*/, '').replace(/^(?:для|от|на|клиент\S*|,|\s)+/g, '').trim();
    return say(`Создам запрос для клиента ${code}. Сделать?`, { type: 'create_request', client: code, text: words });
  }
  if (wantsNew && /клиент/.test(t)) {
    if (named) return say(`Клиент ${named.code} уже есть.`);
    const c = task.replace(/^.*клиент\S*\s*(?:с\s+кодом|код)?\s*/i, '').trim().toUpperCase();
    if (!/^[A-Z][A-Z\d -]{0,14}$/.test(c)) return say('Напишите код нового клиента латиницей, например: создай клиента TJ-200.');
    return say(`Создам клиента ${c}. Сделать?`, { type: 'create_client', client: c, name: c });
  }
  if (wantsNew && /заказ|смет/.test(t)) return say('Новый заказ пока создаёте вы: раздел «Заказы», кнопка создания. Могу создать запрос для клиента.');
  if (/(измени|поменя|поставь|обнови|смени)\S*.*цен/.test(t)) {
    const m = t.match(/цен\S*\s*(?:на\s+|для\s+|у\s+)?(?:артикул\S*\s+|товар\S*\s+)?(.+?)(?:\s+(?:на|цена|по)\s+([\d.,]+|[а-я]+(?:\s[а-я]+)*?)(?:\s*(?:дирхам\S*|доллар\S*|сомон\S*|aed|usd|tjs))?)?$/);
    const article = m ? toArticle(m[1]) : '';
    if (!article) return say(ASK.article);
    const price = Number(wordsToNumbers(m?.[2] ?? '').replace(',', '.').match(/\d+(?:\.\d+)?/)?.[0] ?? 0);
    if (!price) return say(ASK.price);
    const list = await lookup(article, b);
    if (!list.length) return say(`Артикул ${article} не нашёл.`);
    return say(list.length === 1 ? `Поставлю ${num(price)} ${currency(t)} на ${list[0].article}. Сделать?` : 'Нашёл несколько, выберите нужный.', ...list.slice(0, 5).map(p => ({ type: 'update_price' as const, id: p.id, article: p.article, brand: p.brand, price, currency: currency(t) })));
  }
  if (/(открой|покажи|открыть|зайди)/.test(t) && code && /заказ|смет|запрос/.test(t)) {
    if (/запрос/.test(t)) {
      const list = open.filter(r => same(r.title, code));
      return list.length ? say(list.length === 1 ? `Открываю запрос ${code}.` : `У клиента ${code} ${plural(list.length, 'запрос', 'запроса', 'запросов')}, выберите.`, ...list.slice(0, 5).map(r => ({ type: 'open_request' as const, id: r.id, client: r.title, text: note(r.comment) || stageOf(r) }))) : say(`Запросов клиента ${code} нет.`);
    }
    const list = ofClient.filter(active).length ? ofClient.filter(active) : ofClient.slice(0, 1);
    return list.length ? say(list.length === 1 ? `Открываю заказ клиента ${code}.` : `У клиента ${code} ${orders(list.length)}, выберите.`, ...list.slice(0, 5).map(o => ({ type: 'open_order' as const, id: o.id, client: o.client_code, confirmed: o.confirmed, text: `${past(o.created_at)}, ${o.confirmed ? (o.paid ? 'оплачен' : 'не оплачен') : 'не подтверждён'}` }))) : say(`Заказов клиента ${code} нет.`);
  }

  /* Questions */
  if (/прибыл|закуп|маржа|наценк|заработал/.test(t)) return say('Прибыль и закуп под паролем, вслух я их не говорю. Они в разделе «Бухгалтерия», у меня туда нет доступа. Откройте его сами.');
  if (/\d/.test(wordsToNumbers(t)) && /(сколько будет|посчита|умнож|раздел|плюс|минус|процент|%|[*+×÷])/.test(t)) { const r = calc(t); return say(r !== null ? `Получается ${num(r)}.` : 'Не понял пример. Скажите так: 120 умножить на 3,5 плюс 10.'); }

  const confirmed = data.orders.filter(o => o.confirmed);
  const debts = (list: typeof data.orders) => { const m: Sum = new Map(); list.filter(o => o.confirmed).forEach(o => add(m, o.currency, invoiceDue(o))); return m; };
  if (/долг|долж[ен]|задолж|не ?опла[тч]|не ?заплат|остал\S* (за|о)?плат/.test(t)) {
    if (code) {
      const owe = ofClient.filter(o => o.confirmed && invoiceDue(o) > 0.004);
      return say(owe.length ? column(`${code} должен ${sums(debts(ofClient))}`, owe.map(o => [`Заказ ${past(o.confirmed_at ?? o.created_at)}`, `${num(invoiceDue(o))} ${o.currency}`, o.delivered ? 'доставлен' : 'ещё не доставлен'])) : `Клиент ${code} ничего не должен.`);
    }
    const all = [...new Set(confirmed.filter(o => invoiceDue(o) > 0.004).map(o => o.client_code.trim()))].map(c => ({ c, m: debts(confirmed.filter(o => same(o.client_code, c))) })).sort((x, y) => Math.max(...y.m.values()) - Math.max(...x.m.values()));
    return say(all.length ? column(`Должны всего ${sums(debts(confirmed))}`, all.map(x => [x.c, sums(x.m)])) : 'Никто не должен, все подтверждённые заказы оплачены.');
  }
  if (/достав/.test(t) && !/сколько.*(продал|сумм)/.test(t)) {
    const list = (code ? ofClient : confirmed).filter(o => o.confirmed && !o.delivered && !o.archived).sort((x, y) => (x.confirmed_at ?? x.created_at).localeCompare(y.confirmed_at ?? y.created_at));
    return say(list.length ? column(`Не доставлено: ${orders(list.length)}`, list.map(o => [o.client_code.trim(), past(o.confirmed_at ?? o.created_at), o.paid ? 'оплачен' : 'не оплачен'])) : `${code ? `У клиента ${code} все` : 'Все'} подтверждённые заказы доставлены.`);
  }
  if (/не ?подтвержд|смет/.test(t)) {
    const list = (code ? ofClient : data.orders).filter(o => !o.confirmed && active(o)).sort((x, y) => x.created_at.localeCompare(y.created_at));
    return say(list.length ? column(`Не подтверждено: ${orders(list.length)}`, list.map(o => [o.client_code.trim(), past(o.created_at), o.total_amount ? `на ${num(o.total_amount)} ${o.currency}` : 'без суммы'])) : 'Неподтверждённых заказов нет.');
  }
  if (/давно не|кто пропал|не заказыва|потеря/.test(t)) {
    const list = clientFacts(data, now).filter(f => f.lastOrderDays !== null && f.lastOrderDays > 30).sort((x, y) => y.lastOrderDays! - x.lastOrderDays!);
    return say(list.length ? column(`Больше месяца не заказывали: ${list.length}`, list.map(f => [f.code, ago(f.lastOrderDays!)])) : 'Все клиенты заказывали за последний месяц.');
  }

  // Articles: named after a keyword, or a piece with digits that is not a client.
  if (!named || /артик|товар|цен|стоит|почем/.test(t)) {
    const after = rest.match(/.*(?:артикул\S*|товар\S*|цен\S*|стоит|почем|продал\S*|продавал\S*|покупал\S*|брал\S*|есть)\s+(?:на\s+|у\s+)?(.*\d.*)/)?.[1] ?? (/[a-z]+-?\d{2,}|\d{3,}-?[a-z]/.test(rest) ? rest.match(/\S*\d\S*(?:\s+(?:std|стандарт|0[.,\s]?\d{2}))?/)?.[0] : '') ?? '';
    const article = toArticle(after.replace(/[?!.]+$/, '').replace(/\s+(?:есть|стоит|сколько|цена|у нас|в базе|кому|когда).*$/, ''));
    if (article.replace(/\D/g, '').length >= 2) {
      let list = await lookup(article, b), close = false;
      if (!list.length && /-(STD|0\d\d)$/.test(article)) { list = await lookup(article.replace(/-[^-]*$/, ''), b); close = list.length > 0; }
      const key = plain(list[0]?.article ?? article);
      const sold = data.items.filter(i => plain(i.article) === key || plain(i.article).startsWith(plain(article))).flatMap(i => { const o = data.orders.find(x => x.id === i.proforma_id); return o?.confirmed ? [{ i, o }] : []; }).sort((x, y) => y.o.created_at.localeCompare(x.o.created_at));
      const price = (p: FoundProduct) => [[p.price_aed, 'AED'], [p.price_usd, 'USD'], [p.price_tjs, 'TJS']].filter(([v]) => Number(v) > 0).map(([v, c]) => `${num(Number(v))} ${c}`).join(', ') || 'цены нет';
      const sales = sold.length ? column(`Продавали ${plural(sold.length, 'раз', 'раза', 'раз')}`, sold.map(({ i, o }) => [o.client_code.trim(), `${num(i.unit_price)} ${o.currency}`, `${num(i.quantity)} шт, ${past(o.created_at)}`]), 5) : 'Ещё не продавали.';
      if (!list.length) return say(`Артикул ${article} в товарах не нашёл.${sold[0] ? `\n${sales}` : ''}`);
      return say(close ? column(`${article} нет. Похожие:`, list.map(p => [p.article, price(p), p.brand]), 5) : `${column(list.length > 1 ? `Нашёл ${plural(list.length, 'товар', 'товара', 'товаров')}` : 'Товар', list.map(p => [p.article, price(p), p.brand]), 5)}\n${sales}`);
    }
  }

  const since = (n: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  const period: [string, string, string] = /вчера/.test(t) ? ['вчера', since(1), since(1)] : /сегодня/.test(t) ? ['сегодня', since(0), since(0)] : /недел|7 дней/.test(t) ? ['за 7 дней', since(6), since(0)] : /прошл\S* месяц/.test(t) ? ['за прошлый месяц', iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), iso(new Date(now.getFullYear(), now.getMonth(), 0))] : /месяц/.test(t) ? ['за этот месяц', iso(now).slice(0, 8) + '01', since(0)] : /год/.test(t) ? ['за этот год', `${now.getFullYear()}-01-01`, since(0)] : ['', '', '9'];
  const inPeriod = (d: string | null) => { if (!d) return false; const x = iso(new Date(d)); return x >= period[1] && x <= period[2]; };
  if (/(популярн|ходов|чаще всего|лучше всего|топ)/.test(t)) {
    const m = new Map<string, { q: number; o: Set<string>; name: string }>();
    for (const i of data.items) { const o = data.orders.find(x => x.id === i.proforma_id); if (!o?.confirmed || !i.article?.trim() || (code && !same(o.client_code, code)) || !inPeriod(o.created_at)) continue; const k = plain(i.article); const v = m.get(k) ?? { q: 0, o: new Set<string>(), name: `${i.article.trim()} ${i.brand}` }; v.q += Number(i.quantity) || 0; v.o.add(o.id); m.set(k, v); }
    const top = [...m.values()].sort((x, y) => y.o.size - x.o.size || y.q - x.q).slice(0, 5);
    return say(top.length ? column(code ? `${code} чаще всего берёт` : 'Чаще всего берут', top.map(x => [x.name, `${num(x.q)} шт`, orders(x.o.size)])) : 'За это время продаж нет.');
  }
  if (/продал|продаж|(^|\s)купил|взял|оборот|выручк|на какую сумму|сумма заказ|общая сумма/.test(t)) {
    const list = (code ? ofClient : data.orders).filter(o => o.confirmed && inPeriod(o.confirmed_at ?? o.created_at)), m: Sum = new Map();
    list.forEach(o => add(m, o.currency, o.total_amount ?? 0));
    return say(list.length ? column(`${code ? `${code}, п` : 'П'}родажи ${period[0] || 'за всё время'}`, [['Заказов', String(list.length)], ['Сумма', sums(m) || '0']]) : `Подтверждённых заказов ${period[0]} нет.`.replace(/\s+/g, ' '));
  }
  if (/запрос/.test(t)) {
    const list = open.filter(r => r.status !== 'confirmed' && (!code || same(r.title, code)));
    if (code) return say(list.length ? column(`Запросы ${code}: ${list.length}`, list.map(r => [note(r.comment) || 'Без комментария', '', stageOf(r)])) : `Открытых запросов у клиента ${code} нет.`);
    list.sort((x, y) => Number(y.status === 'recieved') - Number(x.status === 'recieved'));
    return say(list.length ? column(`Открытых запросов: ${list.length}`, list.map(r => [r.title.trim(), '', [note(r.comment), stageOf(r)].filter(Boolean).join(', ')])) : 'Открытых запросов нет.');
  }
  if (code) {
    const live = ofClient.filter(active), owe = debts(ofClient), f = b.findings.filter(x => same(x.client, code) && x.level === 'urgent');
    const req = open.filter(r => same(r.title, code) && r.status !== 'confirmed').length;
    if (!ofClient.length && !req) return say(`У клиента ${code} пока нет заказов и запросов.`);
    return say([column(`Клиент ${code}`, [['Заказов', String(ofClient.length)], ...(ofClient[0] ? [['Последний заказ', ago(daysBetween(ofClient[0].created_at, now)), ofClient[0].total_amount ? `на ${num(ofClient[0].total_amount)} ${ofClient[0].currency}` : ''] as Row] : []), ['В работе', String(live.length)], ['Долг', sums(owe) || 'нет'], ['Открытых запросов', String(req)]]), f.length ? column('Срочно', f.map(x => [x.text, '', '', x.todo])) : ''].filter(Boolean).join('\n'));
  }
  if (/сколько.*клиент/.test(t)) return say(`Клиентов в списке ${data.clients.length}.`);
  if (/сколько.*(товар|артикул)/.test(t)) return say(b.productsTotal !== null ? `Товаров в каталоге ${num(b.productsTotal)}.` : 'Не смог посчитать товары, попробуйте ещё раз.');
  if (/заказ/.test(t)) {
    if (period[0]) { const list = data.orders.filter(o => inPeriod(o.created_at)); return say(list.length ? column(`Новых заказов ${period[0]}: ${list.length}`, list.map(o => [o.client_code.trim(), o.total_amount ? `${num(o.total_amount)} ${o.currency}` : 'без суммы', o.confirmed ? 'подтверждён' : 'не подтверждён'])) : `Новых заказов ${period[0]} нет.`); }
    const live = data.orders.filter(active), c = live.filter(o => o.confirmed);
    return say(column(`В работе ${orders(live.length)}`, [['Подтверждено', String(c.length)], ['Не подтверждено', String(live.length - c.length)], ['Не оплачено', String(c.filter(o => invoiceDue(o) > 0.004).length)], ['Не доставлено', String(c.filter(o => !o.delivered).length)]]));
  }
  if (/сроч|что делать|что происход|что нового|новост|отчет|проблем|замечан|дела(ть)? сегодня|что там|что важн|посовет|совет/.test(t)) {
    const urgent = b.findings.filter(f => f.level === 'urgent'), rest = b.findings.length - urgent.length, more = rest ? `Ещё ${plural(rest, 'замечание', 'замечания', 'замечаний')} в отчёте.` : '';
    return say(`${urgent.length ? column(`Срочно: ${urgent.length}`, urgent.map(f => [f.client, '', f.text, f.todo])) : 'Срочного ничего нет.'}${more && `\n${more}`}`);
  }
  if (/какое сегодня число|какая сегодня дата|который час|сколько времени/.test(t)) return say(`Сегодня ${dm(now.toISOString())}, ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}.`);
  if (/как дела|как ты|как настроен/.test(t)) return say('Всё хорошо. Чем помочь?');
  if (/привет|здравств|салам|добрый|доброе|хай|алло|ты тут|ты здесь/.test(t)) return say('Здравствуйте. Чем помочь?');
  if (/что ты умеешь|что умеешь|помощь|помоги|кто ты/.test(t)) return say(HELP);
  if (/молодец|умница|хорош|красав/.test(t)) return say('Рад помочь.');
  return say(`Не понял. Скажите по-другому.\n${HELP}`);
}

/** Catalogue rows for a said article: the exact one, else those that begin with it, else that contain it. */
async function lookup(article: string, b: BrainData): Promise<FoundProduct[]> {
  const rows = await b.findProducts(article), k = plain(article);
  for (const f of [(p: string) => p === k, (p: string) => p.startsWith(k), (p: string) => p.includes(k)]) { const hit = rows.filter(p => f(plain(p.article))); if (hit.length) return hit; }
  return [];
}

