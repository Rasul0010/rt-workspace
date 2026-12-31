import { lang } from './lang';
import { asWritten } from './clientCodes';
import phrases from './dogEn.json';
import labels from './en.json';

// Джорджик in English. Inside he thinks in Russian: his phrases are translated only when they are shown or
// said (toEn), and the usual English commands become the Russian ones he knows (askRu). Everything else goes
// to the AI as it was said, with the wish to answer in English.

const EN = lang === 'en';
asWritten(EN); // «TJ-181» is read by the English voice as it is
const RU = /[А-Яа-яЁё]/, count = (s: string) => s.match(/[А-Яа-яЁё]/g)?.length ?? 0;

const NOUNS: [string, string, string][] = [
  ['заказ|заказа|заказов|заказу|заказам', 'order', 'orders'], ['запрос|запроса|запросов', 'request', 'requests'], ['день|дня|дней', 'day', 'days'],
  ['неделю|недели|недель', 'week', 'weeks'], ['месяц|месяца|месяцев', 'month', 'months'], ['раз|раза', 'time', 'times'], ['товар|товара|товаров', 'item', 'items'],
  ['замечание|замечания|замечаний', 'remark', 'remarks'], ['оплату|оплаты|оплат|оплата', 'payment', 'payments'], ['отказ|отказа|отказов', 'lost request', 'lost requests'],
  ['клиента|клиентов|клиент', 'client', 'clients'], ['срочное дело|срочных дела|срочных дел', 'urgent matter', 'urgent matters'], ['важное дело|важных дела|важных дел', 'important matter', 'important matters'],
  ['поставщик|поставщика|поставщиков', 'supplier', 'suppliers'], ['доставка|доставки|доставок', 'delivery', 'deliveries'], ['строка|строки|строк', 'row', 'rows'], ['артикул|артикула|артикулов', 'part number', 'part numbers'],
];
const nouns = new Map(NOUNS.flatMap(([ru, one, many]) => ru.split('|').map(w => [w, [one, many]] as const)));

interface Pattern { re: RegExp; to: string; order: number[]; /** a piece that must be there: the quick check */ piece: string; weight: number }
// The voice reads without the quotes «…», so every phrase is known without them too.
const SAID: [string, string][] = EN ? Object.entries(phrases as Record<string, string>).flatMap(([k, v]) => (/[«»]/.test(k) ? [[k, v], [k.replace(/[«»]/g, ''), v.replace(/[“”]/g, '')]] : [[k, v]]) as [string, string][]) : [];
const exact = new Map<string, string>(EN ? [...Object.entries(labels as Record<string, string>).filter(([k]) => !k.includes('{')), ...SAID] : []);
const PATTERNS: Pattern[] = !EN ? [] : SAID.filter(([k]) => /\{\d\}/.test(k)).map(([k, to]) => {
  const parts = k.split(/\{\d\}/);
  return {
    re: new RegExp(`^${parts.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`, 's'), to, order: [...k.matchAll(/\{(\d)\}/g)].map(m => Number(m[1])),
    piece: [...parts].sort((a, b) => b.length - a.length)[0], weight: parts.join('').length,
  };
}).sort((a, b) => b.weight - a.weight);

/** «14 350,5» → «14,350.5» */
const numbers = (s: string) => s.replace(/\d{1,3}(?:[\u00a0\u202f]\d{3})+(?:,\d{1,2}(?!\d))?|(?<![\d,])\d+,\d{1,2}(?![\d,])/g, n => { const [a, b] = n.split(','); return a.replace(/[\u00a0\u202f]/g, ',') + (b ? `.${b}` : ''); });
const capital = (s: string) => s.replace(/^\p{Ll}/u, c => c.toUpperCase());
const known = new Map<string, string>();

function piece(s: string, depth = 0): string {
  if (!RU.test(s) || depth > 6) return s;
  const kept = known.get(s);
  if (kept !== undefined) return kept;
  const [, before, t, after] = /^(\s*)(.*?)(\s*)$/s.exec(s)!;
  let best = t, left = count(t);
  const take = (x: string) => { const n = count(x); if (n < left) { best = x; left = n; } return !left; };
  const go = () => {
    const whole = exact.get(t) ?? exact.get(t.replace(/[.!?]$/, '')) ?? exact.get(`${t}.`)?.replace(/\.$/, '');
    if (whole !== undefined && take(/[.!?]$/.test(t) && !/[.!?…]$/.test(whole) ? whole + t.slice(-1) : whole)) return;
    const n = /^([\d\s\u00a0.,]*)\s*(\p{L}[\p{L} ]*)$/u.exec(t), noun = n && nouns.get(n[2]);
    if (noun && take(n[1].trim() ? `${n[1].trim()} ${noun[n[1].trim() === '1' ? 0 : 1]}` : noun[0])) return;
    const told = t.split(/(?<=[.!?…])\s+/);
    if (told.length > 1 && !RU.test(told.map(x => piece(x, depth)).join(''))) { take(told.map(x => piece(x, depth)).join(' ')); return; }
    for (const p of PATTERNS) {
      if (!t.includes(p.piece)) continue;
      const m = p.re.exec(t);
      if (!m || (/[.!?]$/.test(t) && !/[.!?]$/.test(p.to))) continue; // the full stop is taken off first, below
      const got: Record<number, string> = {};
      p.order.forEach((k, i) => { got[k] = piece(m[i + 1], depth + 1); });
      if (take(p.to.replace(/\{(\d)\}/g, (_, k: string) => got[Number(k)]))) return;
    }
    const low = t[0].toLowerCase() + t.slice(1), up = t[0].toUpperCase() + t.slice(1);
    if (depth < 5) for (const other of [low, up]) if (other !== t) { const w = exact.get(other); if (w && take(other === low ? capital(w) : w[0].toLowerCase() + w.slice(1))) return; }
    const last = /^(.*\p{L}.*)([.!?:…])$/su.exec(t);
    if (last && take(piece(last[1], depth + 1) + last[2])) return;
    for (const [cut, glue] of [[/(?<=[.!?…])\s+/, ' '], [/; /, '; '], [/ · /, ' · '], [/ \| /, ' | '], [/, /, ', '], [/: /, ': '], [/ и /, ' and '], [/ \+ /, ' + '], [/ — /, ' — ']] as const) {
      const parts = t.split(cut);
      if (parts.length < 2) continue;
      const x = parts.map(y => piece(y, depth + 1)).join(glue);
      if (glue === ' and ' && RU.test(x)) continue; // a note of the user is not translated by halves
      if (take(x)) return;
    }
  };
  if (t) go();
  const out = before + best + after;
  if (known.size > 4000) known.clear();
  known.set(s, out);
  return out;
}

/** His words in English when the site is in English; what is not his (notes, names) stays as it is. */
export function toEn(text: string): string {
  if (!EN || !text || !(RU.test(text) || /\d[\u00a0\u202f]\d/.test(text))) return text;
  return text.split('\n').map(l => {
    const [, mark, body] = /^(## |- |\| )?(.*)$/s.exec(l)!;
    if (mark === '- ' || mark === '| ') return numbers(mark + body.split('|').map(c => piece(c)).join('|'));
    return numbers((mark ?? '') + piece(body.replace(/(\d) (?=дирхам|долларов|сомони)/g, '$1 ')));
  }).join('\n').replace(/дирхам(?:ов|а)?(?![а-яё])/g, 'dirhams').replace(/доллар(?:ов|а)?(?![а-яё])/g, 'dollars').replace(/сомони/g, 'somoni');
}
/** Words the site put into his field itself («Дай отчёт»); what the user wrote is never touched. */
export const ownTask = (text: string) => (EN ? (phrases as Record<string, string>)[text] ?? text : text);
/** The voice and the microphone. */
export const SPEECH = EN ? 'en-US' : 'ru-RU';

const SHOW = '(?:open|show(?: me)?|go to|take me to|switch to|bring up|see)', THE = '(?:(?:the|my|our|all|all the) )?';
const SECTION: [RegExp, string][] = [[/^settings?$/, 'настройки'], [/^archive$/, 'архив'], [/^(?:products?|catalogue?|catalog|items|part numbers)$/, 'товары'], [/^requests?$/, 'запросы'], [/^suppliers?$/, 'поставщиков'], [/^clients?|customers?$/, 'клиентов'], [/^(?:orders?|quotes?|invoices?)$/, 'заказы'], [/^(?:accounting|accountant)$/, 'бухгалтерию']];
const WHEN: Record<string, string> = { today: 'сегодня', yesterday: 'вчера', 'this week': 'неделю', 'the week': 'неделю', 'last week': 'прошлую неделю', 'this month': 'этот месяц', 'the month': 'месяц', 'last month': 'прошлый месяц' };
const when = Object.keys(WHEN).join('|');
/** English → the same said in Russian. $1 stays as it was said. */
const ASKS: [RegExp, string | ((m: RegExpExecArray) => string | null)][] = [
  [/^(?:yes|yeah|yep|yup|sure|ok|okay|do it|go ahead|confirm(?:ed)?|correct|right|exactly|save it|all right|alright|of course|yes please|yes do it|please do)$/, 'да'],
  [/^(?:no|nope|don'?t|do not|don'?t do it|cancel|no thanks|no thank you|never ?mind)$/, 'нет'],
  [/^(?:not right|wrong|that'?s wrong|incorrect|not correct)$/, 'не так'],
  [/^(?:all|do all|all of them|everything|both|yes all|do everything)$/, 'все'],
  [/^(?:the )?(?:number )?(?:first|one|1)(?: one)?$/, 'первый'], [/^(?:the )?(?:number )?(?:second|two|2)(?: one)?$/, 'второй'], [/^(?:the )?(?:number )?(?:third|three|3)(?: one)?$/, 'третий'], [/^(?:the )?(?:number )?(?:fourth|four|4)(?: one)?$/, 'четвертый'],
  [/^(?:next|next one|skip|later|go on|continue)$/, 'дальше'],
  [/^(?:tell me everything|read (?:it |them )?all|read everything|tell me all)$/, 'рассказывай все'],
  [/^(?:thanks?|thank you|bye|goodbye|that'?s all|that is all)(?: (?:thanks?|thank you|bye))?$/, 'спасибо'],
  [/^(?:undo|undo (?:it|that|the last (?:one|thing|action|change))|take it back|put it back)$/, 'отмени последнее'],
  [/^(?:go to sleep|sleep|rest|take a rest|you can rest)$/, 'отдыхай'],
  [/^(?:go )?back$/, 'назад'], [/^(?:refresh|reload|update)(?: (?:the )?(?:page|site|data))?$/, 'обнови страницу'],
  [/^(?:scroll |go )?down$/, 'вниз'], [/^(?:scroll |go )?up$/, 'вверх'], [/^(?:scroll |go )?to the (?:top|beginning)$/, 'в начало'], [/^(?:scroll |go )?to the (?:bottom|end)$/, 'в конец'],
  [/^(?:close|close (?:the )?(?:window|report|chat|yourself))$/, 'закройся'],
  [new RegExp(`^(?:${SHOW} )?${THE}chats$`), 'покажи чаты'], [new RegExp(`^(?:${SHOW} )?${THE}(?:chat )?history(?: of chats)?$`), 'история чатов'], [/^(?:open |start |create )?(?:a )?new chat$/, 'новый чат'], [new RegExp(`^${SHOW} ${THE}chat$`), 'открой чат'],
  [/^(?:one by one|go one by one|what'?s new|what is new|what'?s up|go through (?:the )?notifications)$/, 'по порядку'], [/^(?:the rest|show (?:me )?the rest|tell me the rest|not urgent)$/, 'остальное'],
  [/^(?:show (?:me )?|open |prepare |make )?(?:the )?offers? (?:for|to) (?:the |all )?clients?$/, 'предложения для клиентов'],
  [/^(?:full ?screen|open full ?screen|on the whole screen)$/, 'на весь экран'], [/^(?:normal size|exit full ?screen|smaller)$/, 'обычный размер'],
  [/^(?:press|click|tap)(?: on)?(?: the)?(?: button)? (.+?)(?: button)?$/, m => `нажми ${exactRu(m[1])}`],
  [new RegExp(`^(?:${SHOW} )?(?:the |a )?new order(?: form)?$`), 'открой новый заказ'],
  [/^(?:where (?:do|should) (?:i|we) start|where to start|what (?:do|should) i do first|what first)$/, 'с чего начать'],
  [/^(?:(?:give|show|tell|read)(?: me)? )?(?:the |a |my )?(?:suppliers?'? report|(?:report|summary) (?:on|about|for|of) (?:the |my |our |all )?suppliers|purchases? report)$/, 'дай отчёт по поставщикам'],
  [/^(?:(?:give|show|tell|read)(?: me)? )?(?:the |a |my )?(?:current |full )?report$/, 'дай отчёт'],
  [new RegExp(`^(?:(?:give|show|tell)(?: me)? )?(?:the |a )?(?:full |daily )?(?:report|results?) (?:for|of) (today|yesterday)$`), m => `полный отчёт за ${WHEN[m[1]]}`],
  [/^(?:(?:give|show|tell)(?: me)? )?(?:the |a )?(?:weekly (?:report|results?)|(?:report|results?) (?:for|of) (?:the|this) week)$/, 'отчёт за неделю'], [/^(?:(?:give|show|tell)(?: me)? )?(?:the )?(?:report|results?) (?:for|of) last week$/, 'отчёт за прошлую неделю'],
  [/^(?:(?:give|show|tell)(?: me)? )?(?:the |a )?(?:monthly (?:report|results?)|(?:report|results?) (?:for|of) (?:the|this) month)$/, 'отчёт за месяц'], [/^(?:(?:give|show|tell)(?: me)? )?(?:the )?(?:report|results?) (?:for|of) last month$/, 'отчёт за прошлый месяц'],
  [/^(?:what about |show (?:me )?|tell me about )?(?:the )?(?:current )?payments$/, 'оплаты'], [/^(?:what about |show (?:me )?|tell me about )?(?:the )?(?:current )?deliver(?:y|ies)$/, 'доставки'], [/^(?:what about |tell me about |show (?:me )?|what are )?(?:the |my )?reminders$/, 'напоминания'],
  [/^(?:what about |tell me about )(?:the )?orders$/, 'заказы'], [/^(?:who do we owe|what do we owe(?: suppliers)?|how much do we owe(?: suppliers)?)$/, 'кому мы должны'],
  [/^(?:who owes(?: us| me)?(?: money)?|(?:show (?:me )?)?(?:the |all )?debts|how much (?:do they|are we) owed?(?: us)?)$/, 'кто должен'],
  [/^(?:what|which orders) (?:is|are) not (?:yet )?delivered(?: yet)?$/, 'что не доставлено'], [/^(?:what|which orders) (?:is|are) (?:not paid|unpaid)(?: yet)?$/, 'что не оплачено'], [/^(?:what|which orders) (?:is|are) (?:not confirmed|unconfirmed)(?: yet)?$/, 'что не подтверждено'],
  [/^(?:what (?:do i|should i|needs? to be) (?:need to )?(?:do|done)(?: today)?|to ?do(?: list)?|what'?s (?:my )?to ?do)$/, 'что надо сделать'], [/^what (?:was|is) done(?: (today|yesterday))?$/, m => `что сделано ${WHEN[m[1]] ?? 'сегодня'}`], [/^(?:any |show (?:me )?(?:the )?)?(?:mistakes|errors)$/, 'какие ошибки'],
  [new RegExp(`^(?:(?:show (?:me )?|what are )?(?:the )?sales|how much did we sell)(?: (?:for|in|of))? (${when})$`), m => `продажи за ${WHEN[m[1]]}`.replace(/за (сегодня|вчера)$/, '$1')],
  [new RegExp(`^(?:(?:show (?:me )?|what are )?(?:the )?new orders|how many orders)(?: (?:for|in|of))? (${when})$`), m => `новые заказы за ${WHEN[m[1]]}`.replace(/за (сегодня|вчера)$/, '$1')],
  [/^(?:who has not ordered(?: for (?:a )?long(?: time)?)?|who hasn'?t ordered(?: for (?:a )?long(?: time)?)?)$/, 'кто давно не заказывал'], [/^(?:what is taken most(?: often)?|best ?sellers|what sells (?:best|most))$/, 'что берут чаще всего'],
  [/^(?:what time is it|what'?s the time)$/, 'который час'], [/^(?:what'?s|what is) (?:the date|today'?s date)(?: today)?$/, 'какое сегодня число'], [/^(?:hi|hello|hey|good (?:morning|evening|afternoon))$/, 'привет'], [/^how are you$/, 'как дела'], [/^(?:what can you do|help)$/, 'что ты умеешь'],
  [/^how much do(?:es)? (.+?) owe(?: us| me)?$/, 'сколько должен $1'], [/^(?:what about|what'?s with|how is) (?:client|customer) (.+)$/, 'что с клиентом $1'],
  [/^(?:how much (?:do you|did you|are you) (?:cost|spend|spent)|(?:show (?:me )?)?your (?:costs?|expenses?|spending))(?: (?:this month|me))?$/, 'покажи твои расходы'],
  [/^(?:what do you remember|show (?:me )?(?:your )?memory|open (?:your )?memory)$/, 'что ты помнишь'], [/^forget(?: .*)?$/, 'забудь'],
  [/^(?:find|search(?: for)?|look for|look up) (?:the )?(?:client|customer) (.+)$/, 'найди клиента $1'], [/^(?:find|search(?: for)?|look for|look up) (?:the )?(?:(?:part number|part|article|product|item) )?(\S*\d\S*(?: \S+)?)$/, 'найди артикул $1'],
  [new RegExp(`^${SHOW} ${THE}(?:client|customer) (.+)$`), 'открой клиента $1'], [new RegExp(`^${SHOW} ${THE}(?:last |latest )?(order|quote|request)(?: of| for| from)? (?:the )?(?:client |customer )?(.+)$`), m => `открой ${m[1] === 'request' ? 'запрос' : 'заказ'} ${m[2]}`],
  [new RegExp(`^${SHOW} ${THE}orders (?:of|for|from) (?:the )?(?:client |customer )?(.+)$`), 'покажи заказы $1'],
  [/^(?:give me |any )?ideas?(?: to make work easier)?$/, 'Дай идеи, как упростить работу'],
];
/** A button is pressed by its Russian name (dogNav.pressButton turns the labels back). */
const back = new Map(EN ? Object.entries(labels as Record<string, string>).filter(([k]) => !k.includes('{')).map(([k, v]) => [v.toLowerCase(), k.toLowerCase()] as const).reverse() : []);
const exactRu = (label: string) => back.get(label.toLowerCase()) ?? label;

/** What the user said, as he understands it: a known English command in Russian, anything else unchanged. */
export function askRu(text: string): string {
  if (!EN || RU.test(text)) return text;
  const save = /^\s*(?:(?:hey|ok|okay|please|georg\w*)[\s,]+)*remember\b(?:[\s,:]+(?:that|this))?[\s,:]*(.*)$/is.exec(text);
  if (save) return save[1] ? `запомни: ${save[1]}` : 'запомни это';
  const t = text.toLowerCase().replace(/[’`]/g, "'").replace(/["“”!?]|[.,](?!\d)/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:georg\w*|please|well|so|and|now|hey|can you|could you|can i|let'?s) )+/, '').replace(/ (?:please|georg\w*|now)$/, '');
  for (const [r, to] of ASKS) { const m = r.exec(t); if (!m) continue; const x = typeof to === 'string' ? to.replace(/\$(\d)/g, (_, i: string) => m[Number(i)]) : to(m); if (x) return x; }
  const open = new RegExp(`^${SHOW} ${THE}(.+?)(?: (?:section|page|tab))?$`).exec(t) ?? /^()(.+)$/.exec(''), section = open && SECTION.find(([r]) => r.test(open[1]));
  return section ? `открой ${section[1]}` : text;
}

/** For the AI: added after the words of the user, so the server needs no change. */
export const inEnglish = (text: string, more = '') => (EN ? `${text.slice(0, 1450)}\n\n(The site is in English: write reply, the text of the actions and web in English, plain and short, also when the data, these rules and earlier answers are in Russian. In web also ask to answer in English. Translate Russian statuses and notes when you mention them. A letter to a client stays in Russian unless I ask for another language.${more})` : text);

const RU_DAYS: Record<string, string> = { monday: 'в понедельник', tuesday: 'во вторник', wednesday: 'в среду', thursday: 'в четверг', friday: 'в пятницу', saturday: 'в субботу', sunday: 'в воскресенье' };
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'], MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
const monthOf = (m: string) => RU_MONTHS[MONTHS.split('|').indexOf(m.slice(0, 3).toLowerCase())];
/** The day in English words, so it is found by the same rules as a Russian one: «tomorrow», «in 3 days», «on Monday», «5 January». */
export const askDates = (t: string) => (!EN ? t : t.replace(/\bday after tomorrow\b/gi, 'послезавтра').replace(/\btomorrow\b/gi, 'завтра').replace(/\bin (?:a|one) week\b/gi, 'через неделю').replace(/\bin (\d+) weeks?\b/gi, 'через $1 недели').replace(/\bin (?:a|one) month\b/gi, 'через месяц').replace(/\bin (\d+) days?\b/gi, 'через $1 дня')
  .replace(/\bon (monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi, (_, d: string) => RU_DAYS[d.toLowerCase()])
  .replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTHS})[a-z]*\\b`, 'gi'), (_, d: string, m: string) => `${d} ${monthOf(m)}`).replace(new RegExp(`\\b(${MONTHS})[a-z]* (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi'), (_, m: string, d: string) => `${d} ${monthOf(m)}`));
