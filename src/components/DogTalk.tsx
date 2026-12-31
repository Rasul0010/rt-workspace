import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Mic, Paperclip, Plus, Square, Volume2, X } from 'lucide-react';
import { askDog, wakeDog, describe, doesItself, linesOf, perform, placeOf, targetOf, type ChatLine, type DogAction, type Place } from '../lib/dogActions';
import { PART_SIZE } from '../lib/dogParts';
import { asksSuppliers } from '../lib/supplierReport';
import { FILE_TYPES, MAX_PARTS, MAX_TOTAL, readFile, sizeOf, type DogFile } from '../lib/dogFiles';
import { firstSentence } from '../lib/dogStream';
import { pressButton, scrollPage, type Move } from '../lib/dogNav';
import { openOrder, type OrderRef } from '../lib/openOrder';
import { canEdit, EDITS, loadChats, PRESS_EDIT, saveCards, saveLine, type ChatRow } from '../lib/orderWork';
import { BLANK } from '../lib/dogBlank';
import { loadMemory, titled, type Memory } from '../lib/dogMemory';
import { addsTo, canHear, hearOnce, onlyListen, onlyStop, onlyWrong, pastStop } from '../lib/dogEars';
import type { Target } from '../lib/watchdog';
import { blocks } from '../lib/dogText';
import DogLetter from './DogLetter';
import { letterFor, opensWith, ownWords, saysWhatsApp, tellsClient, wantsLetter, type Letter } from '../lib/dogLetter';
import { findClient } from '../lib/dogBrain';
import { forgetRows, watchRows } from '../lib/dogLocal';
import { lastUndo, undo, UNDO, withUndo } from '../lib/dogUndo';
import { countWork, topicOf } from '../lib/dogWork';
import { saveTalk, type Talk, type TalkLine } from '../lib/dogTalks';
import { wantsWeb } from '../lib/dogWeb';
import { canSpeak } from '../lib/dogVoice';
import { askRu, ownTask, toEn } from '../lib/dogEn';

// Talk with Джорджик, by voice or text. What he understood is shown as cards, done after «Сделать»
// or a spoken «да». After a spoken question he answers aloud and listens again.
// With «order» it is a chat of that order: kept in the base, several chats in one order.
// «review»: he tells the notifications one by one and waits what to do with each.

type Card = DogAction & { state: 'new' | 'busy' | 'done' | 'error'; note: string; /** result not shown yet, to not lose an unfinished form */ place?: Place | null; /** can be put back */ undo?: string };
const ABOUT_TABLE = /\b(?:files?|price ?lists?|tables?|sheets?|rows?|columns?|cheaper|compare|in it|there)\b|файл|прайс|таблиц|excel|эксел|(?:^|\s)лист|позици|строк|колонк|в н[её]м|(?:^|\s)(?:там|оттуда)(?:\s|$)|из него|сравни|дешевле|дороже/i;
type Line = ChatLine & { /** the report he gave by himself: read from its beginning */ story?: boolean; cards?: Card[]; files?: string[]; /** ready message to a client */ letter?: Letter & { client: string }; /** row in the base (chat of an order) */ row?: number | null };
/** One notification to talk about. */
export interface ReviewItem { id: string; client: string; text: string; todo?: string; target: Target; /** what to write to the client */ letter?: Letter }
const AGREE = 'да|ага|угу|конечно|сделай|делай|давай|хорошо|ок|окей|подтвержда(?:ю|й|ем)|подтверди|верно|правильно|точно|именно|согласен|выполняй|выполни|записывай|запиши|сохраняй|сохрани|создавай|создай|добавляй|добавь|отмечай|отметь|открывай|открой|поехали|можно|можешь';
const YES = new RegExp(`^(?:(?:джордж\\S*|ну)[\\s,]+)*(?:${AGREE})(?:[\\s,.!]+(?:${AGREE}|вс[её]|это|его|их|так|пожалуйста|джордж\\S*))*[\\s.!]*$`, 'i');
const NO = /^(?:нет|не надо|не нужно|не делай|отмена|отмени|отменяй)(?:[\s,.!]+(?:не надо|не нужно|не делай|спасибо|джордж\S*))*[\s.!]*$/i;
// In a review: go on to the next one, or read all the rest without waiting.
const NEXT = /^(?:(?:ну|ок|окей|хорошо|ладно|понял|понятно|ясно|дальше|далее|следующ\S*|пропус\S*|потом|позже|нет|не надо|ничего|ничего не надо|принял|ид[её]м|давай|спасибо)[\s,.!]*)+$/i;
const ALL = /(?:информируй|сообщай|рассказ(?:ывай|ажи)|читай|прочитай|докладывай|говори)(?:[\s,.]+(?:мне|просто|обо|вс[её]м?|сам|дальше|остальн\S*|подряд|сразу|пожалуйста))*[\s.!]*$/i;
const ORDINAL: [RegExp, number][] = [[/^(?:номер\s+)?(?:перв\S*|один|1)(?:[\s.,]|$)/i, 0], [/^(?:номер\s+)?(?:втор\S*|два|2)(?:[\s.,]|$)/i, 1], [/^(?:номер\s+)?(?:трет\S*|три|3)(?:[\s.,]|$)/i, 2], [/^(?:номер\s+)?(?:четверт\S*|четыре|4)(?:[\s.,]|$)/i, 3], [/^(?:номер\s+)?(?:пят\S*|5)(?:[\s.,]|$)/i, 4]];
const EVERY = /^(?:(?:да|сделай|давай|подтверждаю|подтверди)[\s,]+)?(?:вс[её]|оба|обе)(?:[\s,]+(?:сразу|сделай|подтверждаю|да))*[\s.!]*$/i;
const BYE = /^(?:вс[её][\s,]+)?(?:спасибо|пока|до свидания|свободен)(?:[\s,.!]+(?:спасибо|пока|джордж\S*|вс[её]))*[\s.!]*$/i;

let openMic: (() => void) | null = null; // several chats on the screen, one microphone

interface Props {
  /** the report is on the whole screen: -1 = the talk in the middle, 0…3 = the chat of this part */
  desk?: number;
  /** what to write in the empty field, for a chat of a part */
  hint?: string;
  /** the report or a part of it was asked for; null = something else */
  onDesk: (task: string, from: number) => Promise<{ text: string; say: (done?: () => void) => void }> | null;
  owner: string;
  /** say aloud, then call done (at once when the voice is off) */
  onSay: (text: string, done?: () => void, /** every row, not only the first five */ whole?: boolean) => void;
  /** say aloud on a tap, also when the voice is off */
  onRead: (text: string) => void;
  /** silent; true: the microphone was just closed and needs a moment */
  onHush: () => boolean;
  /** he is speaking now */
  talking: boolean;
  /** he listens to a task or thinks */
  onBusy: (doing: '' | 'listen' | 'think') => void;
  onOpen: (t: NonNullable<Target>) => void;
  /** shows a section; false = not now, something unfinished is open there (force: go anyway) */
  onGo: (p: Place, force?: boolean) => boolean;
  /** opens without closing the talk; false = as above */
  onShow: (t: NonNullable<Target>) => boolean;
  onTalk: (spoken: boolean) => void;
  /** the name was said, or «стоп» while he spoke: n grows, text is what followed */
  called: { n: number; text: string; stop: boolean; /** pressed, not said: he does not listen after the answer */ pressed?: boolean; /** «стоп»: only be silent */ quiet?: boolean };
  /** the chat of this order; null = the common talk */
  order: OrderRef | null;
  /** n grows = tell these one by one; prev: said before the first */
  review: { n: number; items: ReviewItem[]; quiet?: boolean; /** the rest, not urgent */ rest?: boolean };
  /** not urgent remarks that are not discussed */
  others: number;
  /** the user holds the key or the dog and speaks: the words so far; null = not now */
  held: string | null;
  /** n grows = show this by himself; quiet: no voice yet */
  story: { n: number; text: string; said: string; quiet: boolean };
  onReviewed: (id: string) => void;
  /** «рассказывай»: start the review */
  onReview: (rest?: boolean) => void;
  /** lists for the clients */
  onOffers: () => void;
  /** the whole screen */
  onWide: (on: boolean) => void;
  onRest: () => void;
  /** a talk from the history; null = a new one */
  talk: Talk | null;
  /** opened by «Новый чат» or from the history: on the whole window */
  chatty: boolean;
  onNewTalk: () => void;
  onHistory: () => void;
  /** the list of all chats */
  onChats: (memory?: boolean) => void;
  onClose: () => void;
  /** on the whole screen */
  wide: boolean;
  /** the window is folded: he goes on talking, nothing is seen */
  folded: boolean;
  /** «открой чат»: the chat of the order on the page; false = no order is open */
  onChat: () => boolean;
}

const NUMBER = /^[\d\s\u00a0.,+%×—-]*(?: ?[A-Z]{3})?$/;
const Table = ({ rows }: { rows: string[][] }) => {
  const right = rows[0].map((_, i) => i > 0 && rows.slice(1).every(r => NUMBER.test(r[i] ?? ''))); // numbers under one another, words from the left
  return (
  <div className="mb-3 overflow-x-auto">
    <table className="w-full border-collapse text-[14px] tabular-nums">
      <thead><tr>{rows[0].map((c, i) => <th key={i} className={`whitespace-nowrap pb-1.5 pr-4 text-[12px] font-normal text-zinc-400 last:pr-0 ${right[i] ? 'text-right' : 'text-left'}`}>{c}</th>)}</tr></thead>
      <tbody>{rows.slice(1).map((r, n) => <tr key={n} className={`border-t border-black/[0.07] ${/^(?:Итого|Total)/.test(r[0]) ? 'font-semibold [&>td]:text-zinc-900' : ''}`}>{rows[0].map((_, i) => <td key={i} className={`py-2 pr-4 align-top last:pr-0 ${right[i] ? 'whitespace-nowrap text-right' : 'text-left'} ${i ? 'text-zinc-700' : 'font-medium text-zinc-900'}`}>{r[i] ?? ''}</td>)}</tr>)}</tbody>
    </table>
  </div>
  );
};

/** One thing under another: heading, then rows with the client on the left and the sum on the right. */
const Answer = memo(function Answer({ text, onRead }: { text: string; onRead?: (t: string) => void }) {
  return (
    <div className="break-words text-[15px] leading-[1.45] text-zinc-900">
      {blocks(toEn(text)).map((b, i) => b.kind === 'title' ? <p key={i} className={`pb-1 text-[16px] font-semibold tracking-tight text-zinc-900 ${i ? 'pt-5' : ''}`}>{b.text.split(' · ')[0]}{/ · \d+$/.test(b.text) ? <span className="ml-1.5 font-normal text-zinc-400">{b.text.split(' · ')[1]}</span> : b.text.includes(' · ') && ` · ${b.text.split(' · ').slice(1).join(' · ')}`}</p>
        : b.kind === 'table' ? <Table key={i} rows={b.rows} /> : b.kind === 'text' ? <p key={i} className="py-0.5">{b.text}</p>
          : (
            <div key={i} className="border-t border-zinc-100 py-1.5">
              <p className="flex items-baseline gap-3"><span className="min-w-0 flex-1 break-words font-medium text-zinc-900">{b.name}</span>{b.value && <span className="shrink-0 tabular-nums text-zinc-900">{b.value}</span>}</p>
              {b.sub && (/^https?:\/\/\S+$/.test(b.sub) ? <a href={b.sub} target="_blank" rel="noopener noreferrer" className="block truncate text-[13px] text-accent-600 hover:underline">{b.sub.replace(/^https?:\/\/(?:www\.)?/, '')}</a> : <p className="text-[13px] text-zinc-500">{b.sub}</p>)}
              {b.todo && <p className="text-[13px] text-accent-600">{b.todo}</p>}
            </div>
          ))}
      {onRead && canSpeak() && <button type="button" onClick={() => onRead(text)} title="Озвучить" aria-label="Озвучить" className="-ml-1.5 mt-0.5 flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-accent-600"><Volume2 size={16} /></button>}
    </div>
  );
});

export default function DogTalk(props: Props) {
  const { owner, called, order, review } = props;
  // Answers come seconds later: always call the newest handlers (the section may have changed meanwhile).
  const now = useRef(props);
  now.current = props;
  const onSay: Props['onSay'] = (t, done, whole) => now.current.onSay(t, done, whole);
  const onHush = () => now.current.onHush();
  const onOpen: Props['onOpen'] = t => now.current.onOpen(t);
  const onGo: Props['onGo'] = (p, force) => now.current.onGo(p, force);
  const onShow: Props['onShow'] = t => now.current.onShow(t);
  const onTalk = (spoken: boolean) => now.current.onTalk(spoken);
  // A common talk is kept in the history as soon as the user has said something in it.
  const [first] = useState<Line[]>(() => (order ? [] : (props.talk?.lines ?? []) as Line[]).map(l => ({ ...l, cards: l.cards?.map(c => ({ ...BLANK, ...c, state: c.state === 'done' ? 'done' : 'new', note: c.state === 'done' ? c.note : '', place: null })) })));
  const [talkId] = useState(() => props.talk?.id ?? crypto.randomUUID());
  const [lines, setLinesState] = useState<Line[]>(first);
  const all = useRef<Line[]>(first);
  const unsaved = useRef<(() => void) | null>(null);
  const setLines = (f: (l: Line[]) => Line[]) => { all.current = f(all.current); setLinesState(all.current); };
  useEffect(() => {
    if (order || lines === first || !lines.some(l => l.role === 'user')) return;
    unsaved.current = () => { unsaved.current = null; saveTalk(owner, talkId, all.current.map(({ role, text: t, story, files: names, letter, cards }): TalkLine => ({ role, text: t, story, files: names, letter, cards: cards?.map(({ place, undo: back, ...c }) => { void place; void back; return c; }) }))); };
    const t = setTimeout(() => unsaved.current?.(), 900);
    return () => clearTimeout(t);
  }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => unsaved.current?.(), []);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState('');
  const mic = useRef<ReturnType<typeof hearOnce> | null>(null);
  const alive = useRef(true);
  const dropNow = useRef<() => void>(() => undefined);
  const end = useRef<HTMLDivElement>(null);
  const [files, setFiles] = useState<DogFile[]>([]);
  const [step, setStep] = useState('');
  const [reading, setReading] = useState(false); // a file is being made ready
  const picker = useRef<HTMLInputElement>(null);

  /* Chats of the order */
  const rows = useRef<ChatRow[]>([]);
  const [chats, setChats] = useState<number[]>([1]);
  const [chat, setChatState] = useState(1);
  const chatNow = useRef(1);
  const [loading, setLoading] = useState(!!order);
  const ready = useRef<Promise<unknown>>(Promise.resolve());
  const linesOfChat = (n: number): Line[] => rows.current.filter(r => r.chat === n).map(r => ({ role: r.role, text: r.text, files: r.data?.files, row: r.id, cards: (r.data?.cards as Card[] | undefined)?.map(c => ({ ...BLANK, ...c, state: c.state === 'done' ? 'done' : 'new', note: c.state === 'done' ? c.note : '', place: null })) }));
  const chatName = (n: number) => (lines && rows.current.filter(r => r.chat === n).flatMap(r => (r.data?.cards ?? []) as Card[]).map(c => c.supplier || c.lines?.find(l => l.supplier)?.supplier || '').find(Boolean)) || `Чат ${chats.indexOf(n) + 1 || n}`;
  function showChat(n: number) { if (working.current) return; endReview(); chatNow.current = n; setChatState(n); setLines(() => linesOfChat(n)); }
  function newChat() { const n = Math.max(0, ...rows.current.map(r => r.chat)) + 1; setChats(c => [...new Set([...c.filter(x => rows.current.some(r => r.chat === x)), n])]); showChat(n); }
  useEffect(() => {
    if (!order) return;
    ready.current = loadChats(order.id).then(r => {
      if (!alive.current) return;
      rows.current = r;
      const list = [...new Set(r.map(x => x.chat))].sort((a, b) => a - b), last = r[r.length - 1]?.chat ?? 1;
      setChats(list.length ? list : [1]);
      chatNow.current = last; setChatState(last);
      setLines(l => [...linesOfChat(last), ...l]);
    }, e => { if (alive.current) setNote((e as Error).message); }).finally(() => { if (alive.current) setLoading(false); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Keeps a line of the order's chat; the common talk is not kept. */
  const saving = useRef<Promise<unknown>>(Promise.resolve()); // one after another, so the order of lines is kept
  function keep(index: number) {
    if (!order || !all.current[index]) return;
    const kept = all.current[index], n = chatNow.current;
    saving.current = saving.current.then(() => store(chatNow.current === n ? all.current[index] ?? kept : kept, index, n)).catch(() => setNote('Чат не сохранился, проверьте интернет'));
  }
  async function store(l: Line, index: number, n: number) {
    if (!order) return;
    const data = l.cards?.length || l.files?.length ? { cards: l.cards?.map(({ place, undo: back, ...c }) => { void place; void back; return c; }), files: l.files } : null;
    if (l.row) { rows.current = rows.current.map(r => (r.id === l.row ? { ...r, data } : r)); if ((await saveCards(l.row, data)).error) setNote('Чат не сохранился, проверьте интернет'); return; }
    const id = await saveLine(order.id, n, l.role, l.text, data);
    if (!id) { setNote('Чат не сохранился, проверьте интернет'); return; }
    rows.current = [...rows.current, { id, chat: n, role: l.role, text: l.text, data, created_at: '' }];
    if (chatNow.current === n) setLines(x => x.map((y, i) => (i === index ? { ...y, row: id } : y)));
  }

  const done = useRef({ called: 0, review: 0, story: 0 });
  const [known, setKnown] = useState<Memory[]>([]); // what he was asked to remember about this client
  useEffect(() => {
    if (!order?.client) return;
    let on = true;
    loadMemory(owner).then(l => { if (on) setKnown(l.filter(m => m.client.trim().toLowerCase() === order.client.trim().toLowerCase())); }, () => undefined);
    return () => { on = false; };
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Notifications one by one */
  const queue = useRef<ReviewItem[]>([]);
  const total = useRef(0);
  const [item, setItemState] = useState<ReviewItem | null>(null);
  const itemNow = useRef<ReviewItem | null>(null);
  const setItem = (i: ReviewItem | null) => { itemNow.current = i; setItemState(i); };
  function endReview() { queue.current = []; setItem(null); }
  const tell = (i: ReviewItem) => `## ${i.client}\n${i.text}.${i.todo ? `\n${i.todo}.` : ''}`;
  /** before: what to say first («Готово, …»). */
  function next(spoken: boolean, before = '') {
    if (itemNow.current) now.current.onReviewed(itemNow.current.id);
    const i = queue.current.shift();
    if (!i) { endReview(); const t = `${before ? `${before}.\n` : ''}${!review.rest && now.current.others ? `Важное всё. Не срочного ещё ${now.current.others}. Скажите: остальное.` : 'Это всё. Больше ничего не ждёт.'}`; setLines(l => [...l, { role: 'assistant', text: t }]); answer(t, spoken); return; }
    setItem(i);
    const n = total.current - queue.current.length, t = `${before ? `${before}.\n` : ''}${n === 1 ? `${review.rest ? 'Не срочного' : 'Важного'}: ${total.current}.\n` : ''}${tell(i)}\nЧто делаем?`;
    setLines(l => [...l, { role: 'assistant', text: t }]);
    if (i.target && props.desk === undefined && matchMedia('(min-width: 640px)').matches) onShow(i.target); // a phone shows only the talk
    answer(t, spoken);
  }
  function readRest(spoken: boolean) {
    const rest = queue.current;
    [...(itemNow.current ? [itemNow.current] : []), ...rest].forEach(i => now.current.onReviewed(i.id));
    endReview();
    const t = rest.length ? [`Осталось ${rest.length}.`, ...rest.map(i => `- ${i.client.replace(/\|/g, ' ')} | | ${i.text.replace(/\|/g, ' ')} | ${(i.todo ?? '').replace(/\|/g, ' ')}`)].join('\n') : 'Больше ничего нет.';
    setLines(l => [...l, { role: 'assistant', text: t }]);
    onSay(t, spoken ? () => listen(true) : undefined, true);
  }
  useEffect(() => {
    if (!review.n || done.current.review === review.n) return;
    done.current.review = review.n;
    queue.current = [...review.items]; total.current = review.items.length; setItem(null);
    next(!review.quiet && canHear);
  }, [review.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    alive.current = true;
    const quiet = () => { if (document.visibilityState === 'hidden') drop(); };
    document.addEventListener('visibilitychange', quiet);
    return () => { alive.current = false; mic.current?.abort(); mic.current = null; if (openMic === mine.current) openMic = null; document.removeEventListener('visibilitychange', quiet); };
  }, []);
  useEffect(() => { // The question goes to the top, so a long answer is read from its beginning.
    if (lines.length) (end.current?.parentElement?.querySelector('[data-last]') ?? end.current)?.scrollIntoView({ block: lines.some(l => l.role === 'user' || l.story) ? 'start' : 'nearest' }); }, [lines, busy, props.folded]);
  useEffect(() => {
    if (!props.story.n || done.current.story === props.story.n) return;
    done.current.story = props.story.n;
    setLines(l => [...l, { role: 'assistant', text: props.story.text, story: true }]);
    if (!props.story.quiet) onSay(props.story.said, undefined, true);
  }, [props.story.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const [partial, setPartialState] = useState(''); // the answer while it is being written
  const drawn = useRef({ at: 0, timer: 0 as unknown as ReturnType<typeof setTimeout> });
  /** Eight times a second is smooth enough; every word would slow the page. */
  const setPartial = (t: string) => {
    clearTimeout(drawn.current.timer);
    const show = () => { drawn.current.at = Date.now(); setPartialState(t); }, wait = 120 - (Date.now() - drawn.current.at);
    if (!t || wait <= 0) show(); else drawn.current.timer = setTimeout(show, wait);
  };
  const readLine = useMemo(() => (t: string) => { dropNow.current(); now.current.onRead(t); }, []);
  type Cut = { text: string; quiet?: boolean; typed?: boolean };
  const cut = useRef<Cut | null>(null); // «стоп» while he still writes the answer
  const think = useRef<((c: Cut) => void) | null>(null); // he thinks now: call it and he drops the answer at once
  const unanswered = useRef(''); // the question he was stopped at: «нет, только HELIX» goes on with it
  useEffect(() => {
    if (!called.n || done.current.called === called.n) return; // React may run this twice on opening: «Слушаю.» is said once
    done.current.called = called.n;
    if (working.current) { const c = { text: called.text, quiet: called.quiet }; if (think.current) think.current(c); else cut.current = c; return; }
    if (called.quiet) return;
    if (called.text) void send(called.text, !called.pressed);
    else if (called.stop) setTimeout(() => listen(true), 250);
    else { if (all.current[all.current.length - 1]?.text !== 'Слушаю.') setLines(l => [...l, { role: 'assistant', text: 'Слушаю.' }]); onSay('Слушаю.', () => listen(true)); }
  }, [called.n]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { now.current.onBusy(listening ? 'listen' : busy ? 'think' : ''); }, [listening, busy]);
  useEffect(() => { if (props.held !== null) { dropNow.current(); openMic?.(); } }, [props.held !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = useRef(() => dropNow.current());
  function drop() { mic.current?.abort(); mic.current = null; if (openMic === mine.current) openMic = null; setListening(false); }
  const answer = (t: string, spoken: boolean) => onSay(t, spoken ? () => listen(true) : undefined);

  /** auto: he listens by himself after his answer; silence then just ends the talk. */
  function listen(auto = false) {
    if (!canHear || !alive.current || now.current.held !== null || mic.current || working.current || document.visibilityState === 'hidden') return;
    if (openMic && openMic !== mine.current) { openMic(); setTimeout(() => listen(auto), 250); return; }
    if (onHush()) { setTimeout(() => listen(auto), 250); return; }
    setNote('');
    try {
      mic.current = hearOnce(setText, (heard, error) => {
        mic.current = null;
        if (openMic === mine.current) openMic = null;
        setListening(false);
        if (heard) { void sendNow.current(heard, true); return; } // the newest send: a file may have been added while he listened
        if (error === 'aborted' || (auto && (error === 'no-speech' || !error))) return;
        setNote(error === 'not-allowed' || error === 'service-not-allowed' ? 'Нет доступа к микрофону. Нажмите микрофон на клавиатуре' : !error || error === 'no-speech' ? 'Не расслышал. Скажите ещё раз' : 'Диктовка здесь не работает. Нажмите микрофон на клавиатуре');
      });
      openMic = mine.current;
      setListening(true);
    } catch { mic.current = null; setNote('Диктовка здесь не работает. Нажмите микрофон на клавиатуре'); }
  }

  const sendNow = useRef<(value: string, spoken?: boolean) => Promise<void>>(async () => undefined);
  const waits = useRef<{ text: string; spoken: boolean } | null>(null);
  // The tables of this talk: the next questions about them need no new file.
  const tables = useRef<{ order: string; files: DogFile[] }>({ order: '', files: [] });
  async function send(value: string, spoken = false) {
    const own = value.trim(), sent = files, here = order?.id ?? '';
    value = askRu(value); // «open orders» → «открой заказы»
    const kept = sent.filter(f => f.kind === 'table');
    if (kept.length) tables.current = { order: here, files: kept };
    let task = value.trim().slice(0, 2000) || (sent.length ? (sent.length > 1 ? 'Разбери эти файлы' : 'Разбери этот файл') : '');
    if (working.current) { if (task && think.current) { setText(''); onHush(); think.current(onlyStop(task) ? { text: '', quiet: true } : { text: own, typed: !spoken }); } return; }
    if (!task) return;
    if (onlyListen(task)) { onHush(); setText(''); setTimeout(() => listen(spoken), 250); return; }
    // «Стоп»: silent, and he waits until he is called; the cards stay, so «да» still works. Words after it are the next task.
    if (onlyStop(task)) { onHush(); setText(''); return; }
    if (reading) { waits.current = { text: value, spoken }; setText(value); return; } // said while the file is still being read
    const after = pastStop(task);
    if (after !== null) { onHush(); if (after) task = askRu(after); }
    if (order) { working.current = true; await ready.current; working.current = false; if (!alive.current) return; }
    // Cards go along, so «поменяй количество на пять» is understood.
    const history = all.current.map(({ role, text, cards }) => ({ role, text: cards?.length ? `${text}\n[карточки: ${JSON.stringify(cards.map(c => ({ type: c.type, client: c.client, article: c.article || undefined, supplier: c.supplier || undefined, lines: c.lines?.length ? c.lines : undefined, done: c.state === 'done' })))}]`.slice(0, 6000) : text }));
    const lastLine = all.current.length - 1;
    const waiting = (all.current[lastLine]?.cards ?? []).flatMap((c, i) => (c.state === 'new' ? [i] : []));
    setLines(l => [...l, { role: 'user', text: value.trim() === task && own ? own.slice(0, 2000) : task, files: sent.length ? sent.map(f => f.name) : undefined }]);
    keep(all.current.length - 1);
    setText(''); setNote(''); setFiles([]);
    onTalk(spoken);
    const reply = (t: string) => { setLines(l => [...l, { role: 'assistant', text: t }]); keep(all.current.length - 1); };
    // Stopped in the middle: a correction is understood together with what was asked before it.
    const before = unanswered.current; unanswered.current = '';
    const joined = !!before && addsTo(task), asked = joined ? `${before}. ${task}` : task;
    if (!sent.length && !waiting.length && onlyWrong(task)) { unanswered.current = before; reply('Как правильно? Объясните, я поправлю.'); answer('Как правильно? Объясните, я поправлю.', spoken); return; }
    const desk = !order && !sent.length && !joined && !asksSuppliers(task) ? now.current.onDesk(task, props.desk ?? -1) : null;
    if (desk) {
      endReview();
      working.current = true; setBusy(true);
      let told: Awaited<typeof desk> | null = null;
      try { told = await desk; } catch (e) { if (alive.current) setNote((e as Error).message); }
      working.current = false; setBusy(false);
      const stop = cut.current as { text: string; quiet?: boolean } | null; cut.current = null;
      if (!told || !alive.current) return;
      reply(told.text);
      if (stop?.quiet) return;
      if (stop) { if (stop.text) void sendNow.current(stop.text, true); else setTimeout(() => listen(true), 250); return; }
      told.say(spoken ? () => listen(true) : undefined);
      return;
    }
    const choice = waiting.length > 1 && /выберите|на какой|какой (?:из|нужен|заказ|запрос)|\bwhich\b|\bchoose\b/i.test(all.current[lastLine].text);
    const nth = waiting.length > 1 && !sent.length && task.split(/\s+/).length <= 3 ? ORDINAL.find(([r]) => r.test(task))?.[1] : undefined;
    if (!sent.length && nth !== undefined && nth < waiting.length) { await doCards(lastLine, [waiting[nth]], spoken); return; }
    if (!sent.length && choice && (YES.test(task) || EVERY.test(task))) { reply('Скажите, какой: первый, второй?'); answer('Скажите, какой: первый, второй?', spoken); return; }
    if (!sent.length && waiting.length && (YES.test(task) || EVERY.test(task))) { await doCards(lastLine, waiting, spoken); return; }
    if (waiting.length && NO.test(task)) { setLines(l => l.map((x, i) => (i === lastLine ? { ...x, cards: x.cards!.filter(c => c.state !== 'new') } : x))); if (itemNow.current) { next(spoken, 'Хорошо, не делаю'); return; } reply('Хорошо, не делаю.'); answer('Хорошо, не делаю.', spoken); return; }
    if (itemNow.current && !sent.length) {
      if (NEXT.test(task)) { next(spoken); return; }
      if (ALL.test(task)) { readRest(spoken); return; }
    }
    if (!sent.length) {
      const back = undoAsk.current; undoAsk.current = '';
      if (back && YES.test(task)) { await putBack(back, spoken); return; }
      if (UNDO.test(task)) {
        const u = lastUndo();
        if (!u || u.cannot) { const t = u?.cannot ? `${u.cannot}.` : 'Отменять нечего, я ещё ничего не менял.'; reply(t); answer(t, spoken); return; }
        if (u.light) { await putBack(u.id, spoken); return; }
        undoAsk.current = u.id;
        const t = `Отменить ${u.what}?`; reply(t); answer(t, spoken); return;
      }
      if (await writeLetter(task, spoken)) return;
    }
    if (BYE.test(task)) { endReview(); reply('Хорошо. Позовите, если что.'); onSay('Хорошо. Позовите, если что.'); return; }
    if (!sent.length) countWork(owner, wantsWeb(task) ? 'проверка в интернете' : topicOf(task));
    working.current = true; setBusy(true);
    // The first sentence is said as soon as it is written, the rest after it.
    let said = '', early = '', earlyDone = false, rest: string | null = null;
    cut.current = null;
    let halted = false;
    const live = (t: string) => {
      if (!alive.current || halted) return;
      setPartial(t);
      if (early || cut.current || !(early = firstSentence(t))) return;
      onSay(early, () => { earlyDone = true; if (rest !== null && !cut.current) answer(rest, spoken); });
    };
    try {
      const about = itemNow.current, open = openOrder();
      const work = askDog(asked, history, owner, { ...(value.trim() !== own && !joined ? { said: own.slice(0, 2000) } : {}), stopped: () => !alive.current || halted || !!cut.current, files: sent.length ? sent : tables.current.order === here && ABOUT_TABLE.test(task) ? tables.current.files : [], ...(order ? { order: order.id, client: order.client, chat: chatNow.current } : open ? { order: open.id } : {}), ...(about ? { focus: { client: about.client, text: [about.text, about.todo].filter(Boolean).join('. '), id: about.target?.id ?? '' } } : {}) }, live);
      const r = await Promise.race([work, new Promise<null>(ok => { think.current = c => { cut.current = c; halted = true; ok(null); }; })]);
      think.current = null;
      if (!alive.current) return;
      if (!r) { // stopped or corrected before the answer
        const c = cut.current as Cut | null; cut.current = null;
        working.current = false; setBusy(false); setPartial('');
        unanswered.current = asked.slice(-1500);
        if (sent.length) setFiles(sent);
        if (c?.quiet || !c) return;
        setTimeout(() => { if (c.text) void sendNow.current(c.text, !c.typed); else listen(true); }, c.text ? 0 : 250);
        return;
      }
      if (r.move) { working.current = false; setBusy(false); move(r.move, spoken, reply); return; }
      if (!cut.current && !r.letter && doesItself(asked, r, sent.length)) {
        const base = r.reply.replace(/\s*[^.!?\n]*\?\s*$/, '').trim();
        setLines(l => [...l, { role: 'assistant', text: base || 'Записываю.', cards: r.actions.map(a => ({ ...a, state: 'new', note: '' })) }]);
        const li = all.current.length - 1, done: string[] = [];
        keep(li);
        for (let i = 0; i < r.actions.length; i++) done.push(await act(li, i, false));
        const told = done.filter(Boolean).join('. ');
        said = [early || base, told].filter(Boolean).join(' ');
        if (!alive.current) return;
        if (itemNow.current && !cut.current && all.current[li].cards?.every(c => c.state === 'done')) { working.current = false; setBusy(false); setPartial(''); next(spoken, told); return; }
      } else {
      setLines(l => [...l, { ...(r.letter ? { letter: { kind: 'free' as const, text: r.letter.text, client: r.letter.to } } : {}), role: 'assistant', text: r.actions.some(a => EDITS.includes(a.type) && !canEdit(a.id)) ? `${r.reply}\n${PRESS_EDIT}` : r.reply, cards: r.actions.map(a => ({ ...a, state: 'new', note: '' })) }]);
      keep(all.current.length - 1);
      said = r.reply;
      if (r.actions.some(a => EDITS.includes(a.type) && !canEdit(a.id))) said += `\n${PRESS_EDIT}`;
      // He goes to the section by himself; changes wait for «Сделать».
      if (r.actions.length === 1 && targetOf(r.actions[0])) {
        if (onShow(targetOf(r.actions[0])!)) setLines(l => l.map((x, i) => (i === l.length - 1 ? { ...x, cards: [] } : x)));
      } else {
        const place = r.actions.map(placeOf).find(Boolean);
        if (place && props.desk === undefined && !(place.section === 'order' && openOrder()?.id === place.focus)) onGo(place);
      }
      }
    } catch (e) {
      think.current = null;
      setLines(l => l.slice(0, -1));
      setText(own || task); setFiles(sent); // nothing typed, dictated or attached is lost
      setNote((e as Error).message);
    }
    working.current = false;
    setBusy(false); setPartial('');
    if (!alive.current) return;
    const stopped = cut.current as { text: string; quiet?: boolean } | null; cut.current = null;
    if (stopped?.quiet) return;
    if (stopped) { if (stopped.text) void send(stopped.text, true); else setTimeout(() => listen(true), 250); return; }
    if (!said) return;
    if (early && said.startsWith(early)) { rest = said.slice(early.length).trim(); if (earlyDone) answer(rest, spoken); } else answer(said, spoken);
  }

  const refused = useRef(''); // where he did not go because something is typed on the page
  /** Drives the site: no waiting and, when it is seen anyway, no words. */
  function move(m: Move, spoken: boolean, reply: (t: string) => void) {
    const tellIt = (t: string) => { reply(t); answer(t, spoken); };
    if (m.do === 'close') { now.current.onClose(); return; }
    if (m.do === 'rest') { now.current.onRest(); return; }
    if (m.do === 'chats') { now.current.onChats(m.memory); return; }
    if (m.do === 'review') { now.current.onReview(m.rest); return; }
    if (m.do === 'offers') { now.current.onOffers(); return; }
    if (m.do === 'wide') { now.current.onWide(m.on); if (spoken) setTimeout(() => listen(true), 250); return; }
    if (m.do === 'history') { now.current.onHistory(); return; }
    if (m.do === 'chat' && m.fresh && !order) { now.current.onNewTalk(); return; }
    if (m.do === 'chat') {
      if (order) { if (m.fresh) newChat(); answer(m.fresh ? 'Новый чат открыт.' : 'Чат открыт.', spoken); } else if (!now.current.onChat()) tellIt('Сначала откройте заказ, чат есть в каждом заказе.');
      return;
    }
    if (m.do === 'scroll') { if (!scrollPage(m.to)) tellIt('Здесь нечего листать.'); else if (spoken) setTimeout(() => listen(true), 250); return; }
    if (m.do === 'no') { tellIt(m.said); return; }
    if (m.do === 'press') { tellIt(pressButton(m.name)); return; }
    const key = JSON.stringify(m.place), again = refused.current === key;
    if (onGo(m.place, again)) { refused.current = ''; tellIt(m.said); return; }
    refused.current = key;
    tellIt('На странице есть незаконченная запись. Повторите, и я всё равно перейду.');
  }

  const undoAsk = useRef(''); // «отменить …?» waits for «да»
  async function putBack(id: string, spoken: boolean) {
    working.current = true;
    let t: string;
    try {
      const r = await undo(id); t = `${r.said}.`; forgetRows();
      setLines(l => l.map(x => (x.cards ? { ...x, cards: x.cards.map(c => (c.undo === id ? { ...c, undo: undefined, note: 'Отменено' } : c)) } : x)));
      if (r.place) onGo(r.place, r.place.section === 'order' && openOrder()?.id === r.place.focus);
    } catch (e) { t = `${(e as Error).message}.`; }
    working.current = false;
    setLines(l => [...l, { role: 'assistant', text: t }]); keep(all.current.length - 1); answer(t, spoken);
  }
  function showLetter(client: string, letter: Letter, spoken: boolean) {
    const t = 'Вот сообщение. Проверьте и отправьте сами.';
    setLines(l => [...l, { role: 'assistant', text: t, letter: { ...letter, client } }]); keep(all.current.length - 1); answer(t, spoken);
  }
  /** «Напиши хеликс про оплату»: written here from the rows; false = something else was asked. */
  useEffect(() => wakeDog(), []);
  const waAsk = useRef(''); // «напиши в ватсап» without a client: waits for the code
  async function writeLetter(said: string, spoken: boolean): Promise<boolean> {
    const asked = waAsk.current; waAsk.current = '';
    const task = asked && !saysWhatsApp(said) && said.split(/\s+/).length < 5 && !/покаж|сколько|откр|найд|созда|как|что|долж/i.test(said) ? `${asked} ${said}` : said;
    const wa = saysWhatsApp(task);
    const about = itemNow.current;
    if (about?.letter && /^(?:(?:ну|давай|да)[\s,]+)*(?:напиши|готовое сообщение|сообщение)(?:[\s,]+(?:ему|ей|им|клиенту|сообщение|об этом|про это|это))*[\s.!]*$/i.test(task)) { showLetter(about.client, about.letter, spoken); return true; }
    if (!wa && !wantsLetter(task) && !tellsClient(task)) return false;
    working.current = true;
    try {
      const d = await watchRows(owner), codes = d.clients.map(c => c.code), hit = findClient(task.toLowerCase(), codes);
      if (asked && task !== said && !hit) return false; // something else was said instead of the code
      if (!hit && (/поставщик/i.test(task) || (wa && opensWith(task) && ownWords(task, task)))) return false; // to a supplier or somebody else: the AI knows them
      const who = hit?.code ?? order?.client ?? about?.client ?? '';
      if (!alive.current) return false;
      if (wa && !who) {
        waAsk.current = task;
        const t = 'Кому написать в WhatsApp? Назовите клиента, поставщика или имя. Я подготовлю сообщение, а отправите вы сами. Переписку в WhatsApp я не читаю.';
        setLines(x => [...x, { role: 'assistant', text: t }]); keep(all.current.length - 1); answer(t, spoken);
        return true;
      }
      const own = who && (wa || tellsClient(task)) ? ownWords(task, hit?.rest ?? task) : '';
      const topic = /^(?:(?:про|об?|насч[её]т|по)\s+)?(?:оплат|долг|достав|подтвер|смет)[а-яё]*(?:\s+заказа?)?[.!]?$/i.test(own);
      const l: Letter | string | null = !who ? null : own && !topic ? { kind: 'free', text: /^(?:здравствуй|привет|салом|ассалом|добр|hello|hi\b)/i.test(own) ? own : `Здравствуйте! ${own}` } : letterFor(wa ? own || 'напиши' : task, who, d);
      if (!l || !alive.current) return false;
      if (typeof l === 'string') { setLines(x => [...x, { role: 'assistant', text: l }]); keep(all.current.length - 1); answer(l, spoken); } else showLetter(who, l, spoken);
      return true;
    } catch { return false; } finally { working.current = false; }
  }

  /** Cards confirmed by voice. */
  async function doCards(li: number, list: number[], spoken: boolean) {
    if (working.current) return;
    working.current = true;
    const said: string[] = [];
    for (const i of list) said.push(await act(li, i, false));
    working.current = false;
    const many = list.length > 5 && !said.includes(PRESS_EDIT);
    if (said.includes(PRESS_EDIT)) {
      // The cards move to the end, so the next «да» finds them.
      const cards = all.current[li].cards!.filter(c => c.state === 'new').map(c => ({ ...c, note: '' }));
      setLines(l => [...l.map((x, i) => (i === li ? { ...x, cards: x.cards!.filter(c => c.state !== 'new') } : x)), { role: 'assistant', text: PRESS_EDIT, cards }]);
      keep(li); keep(all.current.length - 1); answer(PRESS_EDIT, spoken); return;
    }
    const now1 = all.current[li]?.cards ?? [], wrong = list.filter(i => now1[i]?.state === 'error');
    const t = many ? `Готово: ${list.length - wrong.length} из ${list.length}.${wrong.length ? ` Не получилось: ${wrong.slice(0, 3).map(i => `${describe(now1[i]).title}, ${now1[i].note}`).join('; ')}${wrong.length > 3 ? ` и ещё ${wrong.length - 3}` : ''}.` : ''}` : said.filter(Boolean).join('. '), failed = list.some(i => all.current[li]?.cards?.[i]?.state === 'error');
    if (itemNow.current && !failed) { next(spoken, t); return; }
    if (t) { setLines(l => [...l, { role: 'assistant', text: t }]); keep(all.current.length - 1); answer(t, spoken); }
  }

  /** Does one card; returns what to say. */
  async function act(li: number, ci: number, aloud = true): Promise<string> {
    const card = all.current[li]?.cards?.[ci];
    if (!card || card.state === 'busy' || card.state === 'done') return '';
    const target = targetOf(card);
    if (target) { onOpen(target); return ''; }
    const set = (p: Partial<Card>) => setLines(l => l.map((x, i) => (i === li ? { ...x, cards: x.cards!.map((c, j) => (j === ci ? { ...c, ...p } : c)) } : x)));
    // The user opens the smeta for changes himself; the card waits until then.
    if (EDITS.includes(card.type) && !canEdit(card.id)) { if (openOrder()?.id !== card.id) onGo(placeOf(card)!); set({ state: 'new', note: PRESS_EDIT }); if (aloud) onSay(PRESS_EDIT); return PRESS_EDIT; }
    set({ state: 'busy' });
    let said: string;
    try { const r = await withUndo(card, owner, () => perform(card, owner)); said = r.said; const u = lastUndo(); countWork(owner, card.type); const here = r.place?.section === 'order' && openOrder()?.id === r.place.focus; set({ state: 'done', note: said, undo: u && !u.cannot && !EDITS.includes(card.type) ? u.id : undefined, place: r.place && !onGo(r.place, here) ? r.place : null }); } catch (e) { said = (e as Error).message; set({ state: 'error', note: said }); }
    keep(li);
    if (aloud) { if (itemNow.current && all.current[li]?.cards?.every(c => c.state === 'done')) next(false, said); else onSay(said); }
    return said;
  }

  const onOpenPlace = (li: number, ci: number) => setLines(l => l.map((x, i) => (i === li ? { ...x, cards: x.cards!.map((c, j) => (j === ci ? { ...c, place: null } : c)) } : x)));

  // Photos and files dragged from the desktop: anywhere on his window.
  const root = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const attachNow = useRef(attach);
  attachNow.current = attach;
  useEffect(() => {
    const box = root.current?.closest<HTMLElement>('[role=dialog]');
    if (!box) return;
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const on = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer!.dropEffect = 'copy'; setOver(true); };
    const off = (e: DragEvent) => { if (!box.contains(e.relatedTarget as Node | null)) setOver(false); };
    const drop = (e: DragEvent) => { setOver(false); if (!has(e)) return; e.preventDefault(); e.stopPropagation(); void attachNow.current([...e.dataTransfer!.files]); };
    box.addEventListener('dragenter', on); box.addEventListener('dragover', on); box.addEventListener('dragleave', off); box.addEventListener('drop', drop);
    return () => { box.removeEventListener('dragenter', on); box.removeEventListener('dragover', on); box.removeEventListener('dragleave', off); box.removeEventListener('drop', drop); };
  }, []);

  async function attach(list: File[]) {
    if (!list.length) return;
    setNote(''); setReading(true);
    const out = [...files], bad: string[] = [];
    for (const [n, f] of list.entries()) {
      if (list.length > 1) setStep(`Готовлю файл ${n + 1} из ${list.length}`);
      try { const x = await readFile(f, setStep); if (out.length + x.length > MAX_PARTS) { bad.push(`Не больше ${MAX_PARTS} файлов и листов за раз`); break; } if (x.some(y => sizeOf(y) > PART_SIZE)) bad.push(`${f.name}: слишком большой, разделите его`); else if ([...out, ...x].reduce((s, y) => s + sizeOf(y), 0) > MAX_TOTAL) bad.push(`${f.name}: вместе слишком много, отправьте отдельно`); else out.push(...x); } catch (e) { bad.push((e as Error).message); }
    }
    if (!alive.current) return;
    setFiles(out); setReading(false); setStep('');
    if (bad.length) setNote(bad.join('. '));
  }

  sendNow.current = send;
  useEffect(() => { // the file is read: what was said about it goes with it; a file that failed leaves the words in the field
    const w = waits.current;
    if (reading || !w) return;
    waits.current = null;
    if (files.length && !note && text === w.text) void send(w.text, w.spoken);
  }, [reading]); // eslint-disable-line react-hooks/exhaustive-deps
  dropNow.current = drop;
  /** Cards that wait for «Сделать»; those that only open something are not among them. */
  const toDo = (l: Line) => (l.cards ?? []).flatMap((c, i) => (c.state === 'new' && !targetOf(c) ? [i] : []));
  const filled = !!text.trim() || files.length > 0; // the arrow is there only when there is something to send; with a file and no words the microphone too
  const lastRow = lines.map(x => x.role === 'user' || !!x.story).lastIndexOf(true);

  return (
    <div ref={root} className={`flex ${lines.length && !order && !props.chatty ? 'min-h-[190px]' : 'min-h-0'} flex-col ${order || props.wide || props.chatty ? 'flex-1 justify-end' : ''}`}>
      {over && <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-[20px] bg-white/90 text-[17px] font-semibold text-accent-600 ring-2 ring-inset ring-accent-500">Отпустите, чтобы добавить</div>}
      {order && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto px-3 pt-2.5">
          {chats.map(n => <button key={n} type="button" onClick={() => showChat(n)} disabled={busy} className={`h-7 shrink-0 rounded-full px-3 text-[12.5px] font-medium ${n === chat ? 'bg-accent-600 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}>{toEn(chatName(n))}</button>)}
          <button type="button" onClick={newChat} disabled={busy || loading} className="flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium text-accent-600 hover:bg-zinc-100"><Plus size={13} />Новый чат</button>
        </div>
      )}
      {known.length > 0 && <p className="shrink-0 px-4 pt-2 text-[12.5px] text-zinc-500"><span className="font-medium text-accent-600">Помню: </span>{known.slice(0, 3).map(m => titled(m.text).title.replace(/[.\s]+$/, '')).join('. ')}</p>}
      {order && !lines.length && !busy && <p className="flex-1 px-4 py-4 text-[13px] text-zinc-500">{loading ? 'Загружаю…' : 'Пришлите цены поставщика: текстом, фото или файлом.'}</p>}
      {props.chatty && !lines.length && !busy && <p className="flex-1 px-4 py-4 text-[13px] text-zinc-500">Спросите о чём угодно. Можно добавить фото и файлы.</p>}
      {(lines.length > 0 || busy) && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-1 pt-3">
          {lines.map((l, li) => (
            <div key={li} data-last={li === lastRow ? '' : undefined}>
              {l.role === 'user' ? <p className="ml-auto w-fit max-w-[85%] whitespace-pre-line break-words rounded-[20px] bg-accent-600 px-3.5 py-2 text-[15px] leading-[1.35] text-white">{ownTask(l.text)}{[...(l.files ?? []).slice(0, (l.files?.length ?? 0) > 5 ? 3 : 5), ...((l.files?.length ?? 0) > 5 ? [`и ещё ${l.files!.length - 3}`] : [])].map((f, i) => <span key={i} className="flex items-center gap-1 text-[13px] text-white/80"><Paperclip size={11} className="shrink-0" />{f}</span>)}</p> : <Answer text={l.text} onRead={readLine} />}
              {l.letter && <DogLetter owner={owner} client={l.letter.client} letter={l.letter} />}
              {toDo(l).length > 2 && <button type="button" disabled={busy} onClick={() => { drop(); onHush(); void doCards(li, toDo(l), false); }} className="mt-2 h-10 w-full rounded-full bg-accent-600 text-[15px] font-medium text-white transition hover:bg-accent-700 disabled:opacity-50">Сделать всё: {toDo(l).length}</button>}
              {l.cards?.map((c, ci) => {
                const d = describe(c), goods = linesOf(c);
                return (
                  <div key={ci} className="mt-2 rounded-2xl bg-[#f5f5f7] px-3.5 py-3">
                    <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[15px] font-semibold leading-snug text-zinc-900">{toEn(d.title)}</span>
                      <span className="mt-0.5 block break-words text-[13px] leading-snug text-zinc-500">{toEn(d.text)}</span>
                      {c.note && <span className={`mt-0.5 block text-[13px] ${c.state === 'error' ? 'text-red-500' : 'text-emerald-600'}`}>{toEn(c.note)}</span>}
                    </span>
                    {c.state === 'done' && c.place && <button onClick={() => { onGo(c.place!, true); onOpenPlace(li, ci); }} className="h-8 shrink-0 rounded-full bg-white px-3.5 text-[14px] font-medium text-accent-600 transition hover:bg-zinc-50">Показать</button>}
                    {c.state === 'done' && c.undo && <button onClick={() => { drop(); void putBack(c.undo!, false); }} className="h-8 shrink-0 rounded-full bg-white px-3.5 text-[14px] font-medium text-accent-600 transition hover:bg-zinc-50">Отменить</button>}
                    {c.state !== 'done' && <button onClick={() => { drop(); void act(li, ci); }} disabled={c.state === 'busy'} className="h-8 shrink-0 rounded-full bg-accent-600 px-4 text-[14px] font-medium text-white transition hover:bg-accent-700 disabled:opacity-50">{c.state === 'busy' ? '…' : toEn(d.button)}</button>}
                    </div>
                    {goods.length > 0 && <Table rows={goods.map(r => r.map(toEn))} />}
                  </div>
                );
              })}
            </div>
          ))}
          {busy && (partial ? <div data-last><Answer text={partial} /></div> : <p role="status" aria-label="Думаю…" className="dog-dots"><i /><i /><i /></p>)}
          <div ref={end} />
        </div>
      )}
      {!item && !busy && !order && review.n > 0 && props.others > 0 && !review.rest && <div className="shrink-0 px-4 pt-2"><button type="button" onClick={() => { drop(); onHush(); now.current.onReview(true); }} className="h-9 rounded-full bg-accent-50 px-4 text-[14px] font-medium text-accent-600 transition hover:bg-accent-100">Остальное: {props.others}</button></div>}
      {item && !busy && (
        <div className="flex shrink-0 flex-wrap gap-1.5 px-4 pt-2">
          {item.letter && <button type="button" onClick={() => { drop(); onHush(); showLetter(item.client, item.letter!, false); }} className="h-9 rounded-full bg-accent-600 px-4 text-[14px] font-medium text-white transition hover:bg-accent-700">Написать клиенту</button>}
          <button type="button" onClick={() => { drop(); onHush(); next(false); }} className="h-9 rounded-full bg-accent-50 px-4 text-[14px] font-medium text-accent-600 transition hover:bg-accent-100">Дальше</button>
          <button type="button" onClick={() => { drop(); onHush(); readRest(false); }} className="h-9 rounded-full bg-accent-50 px-4 text-[14px] font-medium text-accent-600 transition hover:bg-accent-100">Всё сразу</button>
        </div>
      )}
      {(files.length > 0 || reading) && (
        <div className="flex max-h-[122px] shrink-0 flex-wrap gap-1.5 overflow-y-auto px-3 pt-2">
          {files.length > 5 && <span className="flex h-8 items-center gap-2 rounded-full bg-accent-50 pl-3 pr-3 text-[13px] font-medium text-accent-600">Файлов: {files.length}<button type="button" onClick={() => setFiles([])} className="text-zinc-500 hover:text-zinc-800">Убрать все</button></span>}
          {files.map((f, i) => <span key={i} className="flex h-8 max-w-[220px] items-center gap-1 rounded-full bg-[#f5f5f7] pl-3 pr-1 text-[13px] text-zinc-800"><span className="truncate">{f.name}{f.kind === 'table' ? ` · ${f.rows.toLocaleString('ru-RU')} строк` : ''}</span><button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Убрать ${f.name}`} className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-zinc-200"><X size={11} /></button></span>)}
          {reading && <span className="py-1.5 text-[13px] text-zinc-500">{toEn(step) || 'Готовлю файл…'}</span>}
        </div>
      )}
      {note && <p className="px-4 pt-2 text-[12px] text-red-500">{toEn(note)}</p>}
      <form onSubmit={e => { e.preventDefault(); void send(text); }} className="flex shrink-0 items-center gap-2 px-3 pb-3 pt-2.5">
        <input ref={picker} type="file" multiple accept={FILE_TYPES} className="hidden" aria-label="Файлы для Джорджика" onChange={e => { const l = [...(e.target.files ?? [])]; e.target.value = ''; void attach(l); }} />
        <button type="button" onClick={() => picker.current?.click()} disabled={busy || reading} title="Фото или файл" aria-label="Фото или файл" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.05] text-zinc-600 transition hover:bg-black/[0.08] disabled:opacity-50"><Plus size={19} /></button>
        <div className="flex min-w-0 flex-1 items-center gap-1 rounded-full border border-black/[0.12] bg-white pr-1 transition-colors focus-within:border-black/[0.22]">
        <input value={props.held ?? text} onChange={e => setText(e.target.value)} onFocus={() => { if (mic.current) drop(); else openMic?.(); }} onPaste={e => { const l = [...e.clipboardData.files]; if (l.length) { e.preventDefault(); void attach(l); } }} maxLength={2000} aria-label={(props.hint && toEn(props.hint)) ?? 'Задание для Джорджика'}
          placeholder={listening || props.held !== null ? 'Слушаю…' : (props.hint && toEn(props.hint)) ?? 'Спросите Джорджика'} className="h-9 min-w-0 flex-1 bg-transparent pl-4 pr-2 text-[16px] text-zinc-900 outline-none placeholder:text-zinc-400 sm:text-[15px]" />
        {canHear && (listening || props.talking || !text.trim()) && <button type="button" onClick={() => { if (listening) mic.current?.stop(); else if (busy) { onHush(); think.current?.({ text: '' }); } else listen(); }} title={listening ? 'Закончить' : props.talking ? 'Стоп, слушай' : 'Сказать голосом'} aria-label={listening ? 'Закончить' : props.talking ? 'Стоп, слушай' : 'Сказать голосом'}
          className={`flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50 ${listening ? 'animate-pulse bg-red-500 text-white' : 'px-1 text-zinc-500 hover:text-accent-600'}`}>{listening ? <Square size={11} fill="currentColor" /> : props.talking ? <span className="text-[11px] font-semibold">Стоп</span> : <Mic size={17} />}</button>}
        {busy && !filled && !listening && <button type="button" onClick={() => { onHush(); think.current?.({ text: '', quiet: true }); }} title="Остановить" aria-label="Остановить" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-600 text-white transition hover:bg-accent-700"><Square size={10} fill="currentColor" /></button>}
        {(filled || (!canHear && !busy)) && !listening && <button type="submit" disabled={reading || !filled} title="Отправить" aria-label="Отправить" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-600 text-white transition hover:bg-accent-700 disabled:opacity-40"><ArrowUp size={17} strokeWidth={2.5} /></button>}
        </div>
      </form>
    </div>
  );
}
