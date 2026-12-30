import { useCallback, useEffect, useRef, useState } from 'react';
import { DESK, asksForDesk, asksForStart, deskPart } from '../lib/dogDesk';
import { deskNow } from '../lib/dogLocal';
import { LayoutGrid, Check, ChevronLeft, ChevronRight, ChevronUp, Ear, MoreHorizontal, FileSpreadsheet, FileText, Brain, History, Lightbulb, Maximize2, MessageCircle, Minimize2, Minus, RefreshCw, SquarePen, Volume2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import DogFace, { type DogState } from './DogFace';
import DogOffers from './DogOffers';
import OrderBoard from './OrderBoard';
import DogTalk, { type ReviewItem } from './DogTalk';
import DogChats from './DogChats';
import DogHistory from './DogHistory';
import { chatTitle, onOrderChat, openOrder, type OrderRef } from '../lib/openOrder';
import { warmRows } from '../lib/dogLocal';
import { TO_SUPPLIERS, dayStory, onlyAsked, type Story } from '../lib/dayStory';
import { weekDue, weekId, weekStory } from '../lib/weekStory';
import { offersDue } from '../lib/offerLists';
import { asLearned, heardHidden, HIDDEN_KEY, joinLearned, kindName, kindOf, LEARNED_KEY, NOTHING, speaks, speaksHere, toAsk, type Learned } from '../lib/dogLearn';
import { letterOf, type Letter } from '../lib/dogLetter';
import { inStep, pullState, pushState } from '../lib/dogSync';
import { joinWork, readWork, saveWork, type Work, tellLang } from '../lib/dogWork';
import { WAKES } from '../lib/dogNav';
import { monthDue, monthId } from '../lib/monthStory';
import { fullMonth, loadMonth } from '../lib/monthFull';
import type { Place } from '../lib/dogActions';
import { canSpeak, russianVoice, speak, stopSpeaking, type Phrase } from '../lib/dogVoice';
import { toEn } from '../lib/dogEn';
import { lang, langChosen } from '../lib/lang';
import { byClient, inspect, plural, speechOf, weekOf, type DailyAdvice, type Finding, type Target, type Week } from '../lib/watchdog';
import { loadWatchData } from '../lib/watchdata';
import { dayReport, type DayReport } from '../lib/dayReport';
import type { Talk } from '../lib/dogTalks';
import { sayCodes } from '../lib/clientCodes';
import { phrasesOf } from '../lib/dogText';
import { afterName, afterStop, canHear, hearHold, onlyListen, onlyStop, waitForName } from '../lib/dogEars';

// Джорджик, the watch dog: sits at the bottom of the site, checks orders, requests, clients, products and
// the site itself, and on click shows a short report by client code and tells it aloud.
// The advice comes from the daily walk on the server. Reads only, never changes anything.

type SiteCheck = { label: string; ok: boolean | null; text: string };
interface Report { at: Date; findings: Finding[]; day: DayReport; week: Week; site: SiteCheck[]; daily: DailyAdvice | null; dailyDay: string; /** given once a week, on Saturday */ ideas: string[]; /** the report he gives by himself */ story: Story; /** results of the week; id: only on Saturday evening and Sunday */ weekly: { id: string; story: Story }; /** ready messages to clients by the id of a remark */ letters: Record<string, Letter>; /** results of a month: from its last evening until the 7th */ month: { id: string; story: Story } | null }

const ROUND = 'flex h-[30px] w-[30px] items-center justify-center rounded-full bg-black/[0.05] text-zinc-600 transition active:scale-95 hover:bg-black/[0.09]';
const PILL_2 = 'h-9 rounded-full bg-accent-50 px-4 text-[14px] font-medium text-accent-600 transition active:scale-[0.97] hover:bg-accent-100';
const ITEM = 'flex h-10 w-full items-center justify-between gap-3 px-4 text-left text-[15px] text-zinc-900 hover:bg-black/[0.05] disabled:opacity-40';
const GROUP = 'mx-3 divide-y divide-black/[0.06] overflow-hidden rounded-2xl bg-[#f5f5f7]';
const POS_KEY = 'rt_dog_pos';
const BOX_KEY = 'rt_dog_box'; // how far his window was moved from the corner
const VOICE_KEY = 'rt_dog_voice';
const NAME_KEY = 'rt_dog_name'; // answers to his name (microphone on while the site is on screen)
const SEEN_KEY = 'rt_dog_told'; // notifications already discussed, with the day
const NOTE_REST = 7; // days a discussed note stays quiet; an urgent one comes back the next day
const MONTH_KEY = 'rt_dog_month'; // the last month whose results he gave by himself
const WEEK_KEY = 'rt_dog_week'; // the last week whose report he gave by himself
const OFFERS_KEY = 'rt_dog_offers'; // the last month whose lists for clients he told about
const SLEEP_KEY = 'rt_dog_sleep'; // «иди спать»: silent until «проснись» or a tap
const STORY_KEY = 'rt_dog_story'; // the last report of the day given by himself
/** Morning: yesterday and what to do now. From 19:00: today. */
const STORY_EVERY = 4 * 3600 * 1000; // the report on opening the site, not oftener
const storyBack = () => (new Date().getHours() < 12 ? 1 : 0); // in the morning it is about yesterday
const storyAt = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : 0);
const EVERY = 60 * 60 * 1000;
/** The same value, whatever the order of its keys (the base keeps its own). */
const flat = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const RUNS_URL = 'https://api.github.com/repos/Rasul0010/rt-workspace/actions/runs?per_page=20';

const read = <T,>(key: string, fallback: T): T => { try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback; } catch { return fallback; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ } };

const BACK_AFTER = 30 * 60 * 1000;
let greeted = false; // in this visit; kept here because he is not drawn in «Бухгалтерия»
const dubaiDay = (shift = 0) => new Date(Date.now() + 4 * 3600000 + shift * 86400000).toISOString().slice(0, 10);
interface DailyRow { day: string; ai: DailyAdvice | null; error: string | null; finished_at: string | null }
/** The last walk of the server (supabase/functions/dog). */
async function loadDaily(): Promise<{ row: DailyRow | null; failed: boolean }> {
  const { data, error } = await supabase.from('dog_reports').select('day, ai, error, finished_at').order('day', { ascending: false }).limit(1);
  return { row: (data?.[0] as DailyRow | undefined) ?? null, failed: !!error };
}
function dailyCheck({ row, failed }: Awaited<ReturnType<typeof loadDaily>>): SiteCheck {
  const label = 'Ежедневный обход';
  if (failed || !row) return { label, ok: null, text: failed ? 'не удалось узнать' : 'ещё не было' };
  const day = `${row.day.slice(8, 10)}.${row.day.slice(5, 7)}`;
  if (row.day < dubaiDay(-1)) return { label, ok: false, text: `последний был ${day}` };
  if (row.error?.startsWith('check')) return { label, ok: false, text: `не получился ${day}` };
  if (row.error === 'no key') return { label, ok: null, text: `${day}, ИИ не подключён` };
  return { label, ok: row.ai || !row.error ? true : false, text: row.error && !row.ai ? `${day}, ИИ не ответил` : `в порядке, ${day}` };
}

async function checkSite(): Promise<SiteCheck[]> {
  const [devices, log, runs] = await Promise.all([
    supabase.from('push_subscriptions').select('device'),
    supabase.from('push_log').select('devices, sent_at').order('sent_at', { ascending: false }).limit(1),
    fetch(RUNS_URL, { signal: AbortSignal.timeout(6000) }).then(r => (r.ok ? r.json() : null)).catch(() => null) as Promise<{ workflow_runs?: { name: string; status: string; conclusion: string | null; created_at: string }[] } | null>,
  ]);
  const n = devices.data?.length ?? 0;
  const missed = (log.data?.[0] as { devices: number } | undefined)?.devices === 0;
  const run = (name: string) => runs?.workflow_runs?.find(r => r.name === name && r.status === 'completed');
  const dm = (v: string) => new Date(v).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  const ofRun = (label: string, name: string): SiteCheck => {
    const r = run(name);
    return r ? { label, ok: r.conclusion === 'success', text: r.conclusion === 'success' ? `в порядке, ${dm(r.created_at)}` : `ошибка ${dm(r.created_at)}` } : { label, ok: null, text: 'не удалось узнать' };
  };
  return [
    { label: 'База данных', ok: true, text: 'отвечает' },
    devices.error ? { label: 'Уведомления', ok: null, text: 'не удалось узнать' }
      : { label: 'Уведомления', ok: n > 0 && !missed, text: !n ? 'не включены ни на одном устройстве' : missed ? 'последнее не дошло' : `включены, устройств: ${n}` },
    ofRun('Публикация сайта', 'Deploy to GitHub Pages'),
    ofRun('Ежедневная проверка базы', 'Supabase keep-alive'),
  ];
}

/** call: n grows when the dog's notification is tapped → what (today, week, offers) opens by itself. */
const NO_STORY = { n: 0, text: '', said: '', quiet: true }, NO_REVIEW = { n: 0, items: [] as ReviewItem[] }, NO_CALL = { n: 0, text: '', stop: false };
/** «## Текущие оплаты · 3» → «3». */
const deskCount = (t: Talk) => t.lines[0].text.split('\n')[0].split(' · ')[1] ?? '';
/** One line of a part for the ear: how many and the totals. */
const deskLine = (part: string): string => {
  const more = part.indexOf(`\n## ${TO_SUPPLIERS}`);
  if (more > 0) { const s = deskLine(part.slice(more + 1)); return `${deskLine(part.slice(0, more))} ${/^\d/.test(s) ? `Поставщикам: ${s}` : s}`; }
  const rows = part.split('\n').filter((_, i, l) => !l.slice(1, i + 1).some(r => r.startsWith('## '))), n = rows[0].split(' · ')[1], total = rows.filter(r => r.startsWith('| Итого')).map(r => r.split('|').map(x => x.trim()).filter(Boolean).pop());
  return n ? `${n}${total.length ? `, итого ${total.join(' и ')}` : ''}.` : rows[1] ?? '';
};

export default function WatchDog({ owner, aside = false, onOpen, onGo, onShow, call }: { owner: string; /** on a phone he waits half behind the edge, so he covers no sums and buttons */ aside?: boolean; onOpen: (t: NonNullable<Target>) => void; onGo: (p: Place, force?: boolean) => boolean; onShow: (t: NonNullable<Target>) => boolean; call: { n: number; what: string } }) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState<string[]>(() => read<string[]>(HIDDEN_KEY, []));
  const [learned, setLearned] = useState<Learned>(() => asLearned(read(LEARNED_KEY, NOTHING)));
  const [pos, setPos] = useState(() => read(POS_KEY, { right: 16, bottom: 12 }));
  const drag = useRef<{ x: number; y: number; right: number; bottom: number; moved: boolean } | null>(null);
  const [voice, setVoice] = useState(() => read<unknown>(VOICE_KEY, true) !== false);
  const [talking, setTalking] = useState(false);
  const [reading, setReading] = useState<string | null>(null); // finding being read aloud
  const [voiceNote, setVoiceNote] = useState('');
  const [pet, setPet] = useState(0);
  const tellAfter = useRef(false); // tell the report as soon as the check ends
  const list = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const last = useRef(0);

  const ear = useRef<(() => void) | null>(null); // waits for the name or for «стоп»; one microphone at a time
  const saying = useRef('');
  const closeEar = useCallback(() => { const on = !!ear.current; ear.current?.(); ear.current = null; return on; }, []);
  /** true: the microphone was just closed and needs a moment before it opens again */
  const hush = useCallback(() => { stopSpeaking(); setTalking(false); setReading(null); return closeEar(); }, [closeEar]);
  const say = useCallback((phrases: Phrase[], quietFail = false, done?: () => void) => {
    setVoiceNote('');
    setReading(null);
    phrases = phrases.map(p => ({ ...p, text: toEn(p.text) }));
    saying.current = phrases.map(p => p.text).join(' ');
    speak(phrases, p => { setTalking(true); setReading(p.id ?? null); }, failedToSpeak => {
      setTalking(false);
      setReading(null);
      if (closeEar() && done) setTimeout(done, 250); else done?.();
      if (failedToSpeak && !(quietFail && russianVoice())) setVoiceNote(russianVoice() ? 'Голос здесь не прозвучал. Нажмите «Озвучить» или откройте сайт в Safari или Chrome' : 'На этом устройстве нет русского голоса');
    });
  }, [closeEar]);
  useEffect(() => {
    if (canSpeak()) speechSynthesis.getVoices(); // the list loads in the background
    const quiet = () => { if (document.visibilityState === 'hidden') hush(); };
    document.addEventListener('visibilitychange', quiet);
    return () => { document.removeEventListener('visibilitychange', quiet); stopSpeaking(); };
  }, [hush]);
  useEffect(() => { if (reading) list.current?.querySelector('[data-reading]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [reading]);

  // «Джорджик!» → «Я тут!» and he listens; words after the name are the task at once.
  const [byName, setByName] = useState<boolean>(() => canHear && read(NAME_KEY, matchMedia('(pointer: fine)').matches)) // a phone: only after a tap on the ear;
  const [tapEar, setTapEar] = useState(false); // the microphone waits for the first tap
  const [deaf, setDeaf] = useState(false); // the microphone is closed here: say so once
  useEffect(() => { if (!deaf) return; const t = setTimeout(() => setDeaf(false), 12000); return () => clearTimeout(t); }, [deaf]);
  const [brief, setBrief] = useState(false); // during a talk the report folds, so the section is seen
  const [called, setCalled] = useState<{ n: number; text: string; stop: boolean; pressed?: boolean; quiet?: boolean }>({ n: 0, text: '', stop: false });
  const calls = useRef(0); // every call has its own number, also after a reset to 0
  const [offers, setOffers] = useState(false); // lists for the clients
  const [wide, setWide] = useState(false); // on the whole screen
  const [pane, setPane] = useState<'board' | 'chat'>('board'); // a phone shows one of them
  const [held, setHeld] = useState<string | null>(null); // the key or the dog is held: the words so far
  const [miss, setMiss] = useState(''); // held, but nothing was heard
  const [carried, setCarried] = useState(false);
  const [order, setOrder] = useState<OrderRef | null>(null); // the chat of this order
  const [review, setReview] = useState<{ n: number; items: ReviewItem[]; quiet?: boolean; rest?: boolean }>({ n: 0, items: [] });
  const [story1, setStory1] = useState({ n: 0, text: '', said: '', quiet: false });
  const [heard, setHeard] = useState(false); // his name was caught, he answers in a moment
  const [chats, setChats] = useState(false); // the list of all chats
  const [memory, setMemory] = useState(false); // … opened on «Память»
  const [history, setHistory] = useState(false); // the list of the talks
  const [talk, setTalk] = useState<{ n: number; on: boolean; talk: Talk | null }>({ n: 0, on: false, talk: null }); // on: «Новый чат» or one from the history
  const [desk, setDesk] = useState<{ n: number; talks: Talk[]; start: { text: string; said: string } } | null>(null); // the report: a chat for each part around him
  const [corner, setCorner] = useState(-1); // the chat that is named or touched; -1 = the middle
  const speaker = useRef(-1); // whose answer is read aloud
  useEffect(() => { if (!wide) setDesk(null); }, [wide]);
  const [folded, setFolded] = useState(false); // only the top line is seen, the talk goes on
  const [resting, setRestingState] = useState(() => read(SLEEP_KEY, false)); // he sleeps
  const setResting = useCallback((on: boolean) => { setRestingState(on); write(SLEEP_KEY, on); }, []);
  const [talkBusy, setTalkBusy] = useState<'' | 'listen' | 'think'>(''); // he listens to a task or thinks
  const [byVoice, setByVoice] = useState(false); // the user speaks to him: «стоп» works too
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const f = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  /** He is called: by name, by the key or by a button; text is the task, '' = only called. */
  const callHim = useCallback((text: string, stop = false, pressed = false) => {
    helloOff.current?.();
    if (!openNow.current) { setFolded(false); const o = openOrder(); if (o) setOrder(o); setReview({ n: 0, items: [] }); }
    setResting(false); setChats(false); setOffers(false); setHistory(false); setMiss('');
    const only = onlyListen(text); // «Джорджик, слушай»: he answers nothing, the microphone opens
    if (only) { text = ''; stop = true; }
    setCalled({ n: ++calls.current, text, stop, pressed });
    if (!stop || text || only) setBrief(true);
    setOpen(true);
  }, [setResting]);

  // Held key (Option / Alt), the dog itself or his face: he hears while it is held and answers at once.
  const hold = useRef<{ stop: () => void } | null>(null);
  const holdStart = useCallback(() => {
    if (!canHear || hold.current) return;
    helloOff.current?.(); setMiss('');
    let over = false, mic: ReturnType<typeof hearHold> | null = null;
    const end = (heardText: string, error = '') => {
      hold.current = null; setHeld(null);
      if (heardText) { callHim(heardText); return; }
      if (error === 'not-allowed' || error === 'service-not-allowed') { setDeaf(true); setMiss('Нет доступа к микрофону. Разрешите его в браузере'); } else setMiss('Не расслышал. Держите и говорите, потом отпустите');
    };
    const wait = hush() || micNow.current; // the browser needs a moment after another microphone
    setHeld('');
    setTimeout(() => { if (over) { end(''); return; } try { mic = hearHold(setHeld, end); } catch { end('', 'failed'); } }, wait ? 250 : 0);
    hold.current = { stop: () => { if (over) return; over = true; mic?.stop(); } };
  }, [hush, callHim]);
  const holdEnd = useCallback(() => hold.current?.stop(), []);
  const micNow = useRef(false);
  micNow.current = talkBusy === 'listen';
  useEffect(() => { if (!miss) return; const t = setTimeout(() => setMiss(''), 5000); return () => clearTimeout(t); }, [miss]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const down = (e: KeyboardEvent) => { if (e.key !== 'Alt') { clearTimeout(timer); return; } if (e.repeat || e.metaKey || e.ctrlKey || e.shiftKey) return; clearTimeout(timer); timer = setTimeout(holdStart, 250); };
    const up = (e: KeyboardEvent) => { if (e.key === 'Alt') { clearTimeout(timer); holdEnd(); } };
    const away = () => { clearTimeout(timer); holdEnd(); };
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', away); document.addEventListener('visibilitychange', away);
    return () => { clearTimeout(timer); removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', away); document.removeEventListener('visibilitychange', away); };
  }, [holdStart, holdEnd]);
  const press = useRef<{ timer?: ReturnType<typeof setTimeout>; held: boolean }>({ held: false });
  const pressDown = () => { clearTimeout(press.current.timer); press.current = { held: false, timer: setTimeout(() => { press.current.held = true; holdStart(); }, 350) }; };
  const pressUp = () => { clearTimeout(press.current.timer); if (press.current.held) holdEnd(); };

  useEffect(() => {
    // Speaking: «стоп» makes him silent, «слушай» makes him silent and he listens. A phone cannot listen and speak at once: there is the button.
    const stops = open && talking;
    if (held !== null || !visible || tapEar || (talking && !open) || (stops ? !(byName || byVoice) || !canHear || !matchMedia('(pointer: fine)').matches : !byName || (open && !!talkBusy))) return;
    lone.current = true;
    ear.current = waitForName(text => {
      setHeard(false);
      if (stops) hush();
      if (stops && onlyStop(text)) { setCalled({ n: ++calls.current, text: '', stop: true, quiet: true }); return; }
      // «Джорджик, проснись» and nothing more: he wakes up and listens.
      if (resting && !text.replace(WAKES, ' ').replace(/[\s,.!?]+/g, '')) { wakeUp.current(); return; }
      callHim((afterName(text) ?? text).replace(WAKES, ' ').trim() || (lone.current ? 'слушай' : ''), stops);
    }, () => {
      if (stops) return;
      // Safari may refuse the microphone until the first tap on the page: then he tries again after it.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) { setTapEar(true); return; }
      setByName(false); setDeaf(true);
    }, stops ? t => afterStop(t, saying.current) : resting ? t => { const m = WAKES.exec(t); return m && t.slice(m.index + m[0].length); } : t => { const r = afterName(t); if (r !== null) lone.current = false; return r; }, stops ? stopSpeaking : () => setHeard(true), !resting);
    return () => { closeEar(); setHeard(false); };
  }, [byName, byVoice, open, visible, talking, talkBusy, tapEar, hush, closeEar, held !== null, resting, callHim]);
  useEffect(() => {
    if (!tapEar) return;
    const go = () => setTapEar(false);
    document.addEventListener('pointerup', go); document.addEventListener('keydown', go);
    return () => { document.removeEventListener('pointerup', go); document.removeEventListener('keydown', go); };
  }, [tapEar]);
  const lone = useRef(true); // the name was not said, only «слушай»
  const wakeUp = useRef(() => {});
  function toggleName() { const on = !byName; setByName(on); setDeaf(false); write(NAME_KEY, on); }

  /** What was discussed, hidden and learned on another device. */
  const synced = useRef(0);
  const sync = useCallback(async () => {
    synced.current = Date.now();
    if (langChosen()) tellLang(owner, lang); // the morning advice is written in it
    const s = await pullState(owner).catch(() => null);
    if (!s) return;
    const take = <T,>(key: string, mine: T, empty: boolean, join: (theirs: unknown, mine: T) => T, set: (v: T) => void, always = false) => {
      const r = s[key];
      if (!r) { if (!empty) pushState(owner, key, mine); return; }
      if (!r.changed && !r.join) return;
      const v = r.join || always ? join(r.value, mine) : join(r.value, undefined as T);
      set(v); inStep(key, r.at);
      if ((r.join || always) && flat(v) !== flat(r.value)) pushState(owner, key, v);
    };
    take<Record<string, string>>('told', toldNow.current, !Object.keys(toldNow.current).length, (a, b) => { const out = { ...(a as Record<string, string>) }; for (const [id, day] of Object.entries(b ?? {})) if (!(out[id] >= day)) out[id] = day; return out; }, v => { toldNow.current = v; setToldDays(v); write(SEEN_KEY, v); }, true);
    const mine = read<string[]>(HIDDEN_KEY, []);
    take<string[]>('hidden', mine, !mine.length, (a, b) => [...new Set([...(Array.isArray(a) ? a as string[] : []), ...(b ?? [])])], v => { setHidden(v); write(HIDDEN_KEY, v); });
    const knows = asLearned(read(LEARNED_KEY, null));
    take<Learned>('learned', knows, flat(knows) === flat(NOTHING), (a, b) => (b ? joinLearned(asLearned(a), b) : asLearned(a)), v => { setLearned(v); write(LEARNED_KEY, v); });
    const work = readWork();
    take<Work>('work', work, !Object.keys(work.n).length, (a, b) => { const w = a as Work; return b ? joinWork(w, b) : w; }, saveWork, true);
    // Reports he has already given on another device are not given again.
    if (storyAt(s.story?.value) > storyAt(read(STORY_KEY, ''))) write(STORY_KEY, s.story.value);
    for (const [key, at] of [['month', MONTH_KEY], ['week', WEEK_KEY]] as const) if (typeof s[key]?.value === 'string' && (s[key].value as string) > read(at, '')) write(at, s[key].value);
  }, [owner]);
  const given = (key: 'story' | 'month' | 'week', at: string, id: string) => { write(at, id); pushState(owner, key, id); };

  const check = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const walk = new Promise(r => setTimeout(r, 2500)); // he is seen with his magnifier
    try {
      const [data, site, last, weekAdvice] = await Promise.all([loadWatchData(supabase, owner), checkSite(), loadDaily(), supabase.from('dog_reports').select('day, ai').gte('day', dubaiDay(-6)).order('day', { ascending: false }).limit(7), sync()]);
      const ideas = ((weekAdvice.data ?? []) as { ai: DailyAdvice | null }[]).find(r => r.ai?.ideas?.length)?.ai?.ideas ?? [];
      const fresh = last.row?.ai && last.row.day >= dubaiDay(-1) ? last.row : null;
      const found = inspect(data), told = found.filter(speaksHere()), week = weekDue(), tips = (fresh?.ai?.advice ?? []).filter(a => !(/напомин/i.test(a.text) && data.requests.some(r => r.id === a.target?.id && !/⟦due:/.test(r.comment ?? '')))); // the reminder was taken away since
      const monthAt = monthDue(), monthMore = monthAt && await loadMonth(owner, monthAt);
      const letters = Object.fromEntries(found.flatMap(f => { const l = letterOf(f, data); return l ? [[f.id, l]] : []; }));
      setReport({ at: new Date(), findings: byClient(found).flatMap(([, l]) => l), letters, weekly: { id: week ? weekId(week) : '', story: weekStory(data, told, week ?? new Date(), tips) }, day: dayReport(data), week: weekOf(data), site: [...site, dailyCheck(last)], daily: fresh?.ai ?? null, dailyDay: fresh?.day ?? '', ideas, story: dayStory(data, told, new Date(), storyBack(), tips), month: monthAt && monthMore ? { id: monthId(monthAt), story: fullMonth(data, monthAt, monthMore, told, tips) } : null });
      setFailed(false);
    } catch { setFailed(true); }
    last.current = Date.now();
    await walk;
    running.current = false;
    setBusy(false);
  }, [owner, sync]);

  // First check a little after the start (the page itself loads first), then every hour while the site is open.
  useEffect(() => {
    const first = setTimeout(() => { if (!last.current) void check(); }, 4000);
    let left = 0;
    const again = () => { if (document.visibilityState !== 'visible') { left ||= Date.now(); return; } if (left) { const away = Date.now() - left; left = 0; if (away > BACK_AFTER && last.current) { greeted = false; void check(); return; } } if (document.visibilityState === 'visible' && last.current && (Date.now() - last.current > EVERY)) void check(); else if (document.visibilityState === 'visible' && last.current && Date.now() - synced.current > 5 * 60 * 1000) void sync(); };
    const t = setInterval(again, 60 * 1000);
    document.addEventListener('visibilitychange', again);
    return () => { clearTimeout(first); clearInterval(t); document.removeEventListener('visibilitychange', again); };
  }, [check, sync]);

  const hide = (list: string[]) => { const l = list.slice(-500); setHidden(l); write(HIDDEN_KEY, l); pushState(owner, 'hidden', l); };
  const learn = (l: Learned) => { setLearned(l); write(LEARNED_KEY, l); pushState(owner, 'learned', l); };
  const askKind = toAsk(learned);
  const all = report?.findings ?? [];
  const shown = all.filter(speaks(hidden, learned));
  const siteBad = report?.site.filter(s => s.ok === false).length ?? 0;
  const [toldDays, setToldDays] = useState<Record<string, string>>(() => {
    const v = read<Record<string, unknown>>(SEEN_KEY, {});
    if (Array.isArray(v.ids)) return Object.fromEntries((v.ids as string[]).map(id => [id, String(v.day)])); // as it was kept before
    return v as Record<string, string>;
  });
  const toldNow = useRef(toldDays);
  // What to talk about, the most important first; what was discussed today is not repeated.
  const wasTold = (id: string, urgent: boolean) => { const day = toldNow.current[id]; return !!day && (urgent ? day === dubaiDay() : day > dubaiDay(-NOTE_REST)); };
  /** Remarks of one level; several of the same kind about one client are one. */
  const joined = (level: Finding['level']): ReviewItem[] => {
    const out = new Map<string, ReviewItem>();
    for (const f of shown) {
      if (f.level !== level || wasTold(f.id, level === 'urgent')) continue;
      const k = `${kindOf(f.id)}|${f.client}`, x = out.get(k);
      if (x) { x.id += `\n${f.id}`; x.text += `. ${f.text}`; } else out.set(k, { id: f.id, client: f.client, text: f.text, todo: f.todo, target: f.target, letter: report?.letters[f.id] });
    }
    return [...out.values()];
  };
  /** Only what is important today; the rest waits until «остальное». */
  const news = (): ReviewItem[] => {
    if (!report) return [];
    const urgent = joined('urgent'), busyWith = new Set(shown.filter(f => f.level === 'urgent').map(f => f.client)); // also when already discussed
    return [
      ...report.site.filter(s => s.ok === false).map(s => ({ id: `site:${s.label}`, client: 'Сайт', text: `${s.label}: ${s.text}`, target: null })),
      ...urgent,
      ...report.day.remind.filter(r => r.id < 'remind:01001').map(r => ({ id: r.id, client: r.client, text: r.text, target: r.target })),
      ...(report.daily?.advice ?? []).filter(a => a.when === 'today' && !busyWith.has(a.client)).map(a => ({ id: `advice:${report.dailyDay}:${a.client}:${a.text.slice(0, 40)}`, client: a.client || 'Совет', text: a.text.replace(/[.\s]+$/, ''), target: a.target })),
    ].filter(i => i.id.includes('\n') || !wasTold(i.id, true));
  };
  /** The number at the dog: only what is not discussed yet, the same as he counts aloud. */
  const count = news().length;
  const others = joined('note');
  const markAll = (ids: string[]) => {
    const old = Object.entries(toldNow.current).filter(([id, day]) => day > dubaiDay(-NOTE_REST) && !ids.includes(id));
    toldNow.current = Object.fromEntries([...old, ...ids.map(id => [id, dubaiDay()])].slice(-500)); setToldDays(toldNow.current); write(SEEN_KEY, toldNow.current); pushState(owner, 'told', toldNow.current);
  };
  const markTold = (id: string) => markAll(id.split('\n'));
  /** One by one, waiting for an answer to each. Nothing new: the usual report. */
  function startReview(quiet = false, rest = false) {
    const items = rest ? others : news();
    setChats(false); setOffers(false); setHistory(false);
    setOrder(null); setCalled(c => ({ ...c, n: 0 }));
    if (!items.length) { setReview({ n: 0, items: [] }); setBrief(false); if (voice) say(report || failed ? (failed ? story() : [{ text: `Важного нет.${others.length ? ` Остальное может подождать: ${others.length}.` : ''}` }]) : [{ text: 'Проверяю.' }], quiet); return; }
    setBrief(true);
    setReview(r => ({ n: r.n + 1, items, rest, quiet: quiet || !voice }));
  }
  const dueWeek = () => (report?.weekly.id && read(WEEK_KEY, '') !== report.weekly.id ? report.weekly : null);
  const storyWaits = () => Date.now() - storyAt(read(STORY_KEY, '')) > STORY_EVERY || !!dueWeek();
  /** The report of the day with tables, without being asked; on Saturday evening the week, at the start of a month its results. */
  function giveStory(only: '' | 'week' | 'month' = '') {
    if (!report) return;
    if (only === 'month' && !report.month) only = '';
    const onlyWeek = only === 'week', onlyMonth = only === 'month', withDay = !only;
    const week = onlyMonth ? null : onlyWeek ? report.weekly : dueWeek();
    if (week?.id) given('week', WEEK_KEY, week.id);
    if (withDay) given('story', STORY_KEY, new Date().toISOString());
    greeted = true;
    const now = !!navigator.userActivation?.hasBeenActive, month = !onlyWeek && report.month && (onlyMonth || read(MONTH_KEY, '') !== report.month.id) ? report.month : null;
    if (month) given('month', MONTH_KEY, month.id);
    const today = new Date(), lists = offersDue(today) ? monthId(new Date(today.getFullYear(), today.getMonth() - (today.getDate() <= 7 ? 1 : 0), 1)) : '', tellLists = !!lists && !onlyWeek && (onlyMonth || read(OFFERS_KEY, '') !== lists);
    if (tellLists) write(OFFERS_KEY, lists);
    const ideas = week && report.ideas.length ? `\n## Идеи недели\n${report.ideas.map(x => `- ${x.replace(/[|\n]+/g, ' ')}`).join('\n')}` : '';
    const texts = [week && week.story.text + ideas, month?.story.text, withDay && report.story.text, tellLists && 'Предложения для клиентов готовы. Скажите «предложения для клиентов».'].filter(Boolean).join('\n');
    const said = `${week ? `${week.story.said}\n` : ''}${month ? `${month.story.said}\n` : ''}${!withDay ? '' : `${week || month ? 'Теперь про день. ' : ''}${report.story.said}\n`}${tellLists ? 'Предложения для клиентов готовы.\n' : ''}`;
    setOrder(null); setChats(false); setOffers(false); setHistory(false); setReview({ n: 0, items: [] }); setCalled(c => ({ ...c, n: 0 }));
    setBrief(true); setOpen(true);
    setStory1(s => ({ n: s.n + 1, text: texts, said, quiet: !voice || !now }));
    if (!voice || now || !canSpeak()) return;
    // The browser allows the voice only after the first tap or key.
    const go = () => { off(); if (openNow.current) say(aloud(said, true), true); };
    const off = () => { document.removeEventListener('pointerup', go); document.removeEventListener('keydown', go); };
    document.addEventListener('pointerup', go); document.addEventListener('keydown', go);
    helloOff.current = off;
  }
  wakeUp.current = () => {
    helloOff.current?.(); setResting(false); setFolded(false); setMiss(''); setOpen(true);
    // Only «Слушаю.»: the report is for opening the site, not for every waking.
    setOrder(null); setChats(false); setOffers(false); setHistory(false); setBrief(true); setReview({ n: 0, items: [] });
    callHim('');
    if (!report && !busy) void check();
  };
  /** «Новый чат» or a talk from the history. */
  function showTalk(t: Talk | null = null) { showChats(); setChats(false); setBrief(true); setTalk(x => ({ n: x.n + 1, on: true, talk: t })); }
  function showHistory() { showChats(); setChats(false); setHistory(true); }
  function showOffers() { showChats(); setChats(false); setOffers(true); }
  function showChats(memory = false) { setDesk(null); setMemory(memory); setOffers(false); setHistory(false); setFolded(false); hush(); helloOff.current?.(); setStory1(s => ({ ...s, n: 0 })); setReview({ n: 0, items: [] }); setCalled(c => ({ ...c, n: 0 })); setOrder(null); setTalkBusy(''); setChats(true); }
  const alarm = failed || siteBad > 0 || shown.some(f => f.level === 'urgent');

  const story = (): Phrase[] => failed
    ? [{ text: 'Не удалось проверить. Похоже, нет интернета.' }]
    : speechOf(shown, (report?.site ?? []).filter(x => x.ok === false).map(x => `${x.label}: ${x.text}`), report?.daily ?? null, report?.day);
  // The check has just ended and the report is open → tell it.
  useEffect(() => {
    if (busy || !tellAfter.current) return;
    tellAfter.current = false;
    if (open) { if (wants.current === 'week' || wants.current === 'month') { const w = wants.current; wants.current = ''; giveStory(w); } else if (storyWaits()) giveStory(); else startReview(!navigator.userActivation?.hasBeenActive); }
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // The site was opened: the report, not oftener than once in 4 hours. Nothing else by himself: no greetings and no reminders.
  useEffect(() => {
    if (busy || !report || open || resting) return;
    const typing = /^(?:INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || !!openOrder() || !!document.querySelector('.fixed.inset-0');
    if (!greeted && !storyWaits()) greeted = true; // not in the middle of the work later
    if ((!greeted || dueWeek()) && !typing) giveStory();
  }, [report, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const openNow = useRef(false);
  openNow.current = open;
  const helloOff = useRef<(() => void) | null>(null);
  useEffect(() => () => helloOff.current?.(), []);
  useEffect(() => { if (open) warmRows(owner); }, [open, owner]);
  // «Чат» in an order.
  const orderChat = useCallback((o: OrderRef) => { setDesk(null); setFolded(false); hush(); helloOff.current?.(); setStory1(s => ({ ...s, n: 0 })); setResting(false); setCalled(c => ({ ...c, n: 0 })); setReview({ n: 0, items: [] }); setChats(false); setOffers(false); setHistory(false); setOrder({ id: o.id, client: o.client, number: o.number, confirmed: o.confirmed, archived: o.archived }); setBrief(true); setOpen(true); }, [hush, setResting]);
  useEffect(() => onOrderChat(orderChat), [orderChat]);
  // Notification tapped: the browser may forbid the voice until a tap in the app; then the button
  // «Рассказать» is there instead of an error.
  const wants = useRef('');
  useEffect(() => {
    if (!call.n) return;
    setResting(false); setFolded(false); setOpen(true);
    if (call.what === 'offers') { showOffers(); return; }
    if (call.what === 'week' || call.what === 'month') { if (!busy && report && (call.what === 'week' || report.month)) { giveStory(call.what); return; } wants.current = call.what; }
    if (busy || !last.current) { tellAfter.current = true; if (!busy) void check(); } else if (storyWaits() && call.what !== 'now') giveStory(); else startReview(!navigator.userActivation?.hasBeenActive);
  }, [call.n]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A press on him: only «Слушаю.» He tells the matters when asked: «дай отчёт», «по порядку». */
  function openReport() {
    setFolded(false); setOrder(null); setReview({ n: 0, items: [] });
    openNow.current = true; // the common talk, also when an order is on the page
    callHim('');
    if (!report && !busy) void check();
  }
  // The first words are said right on the tap: phones allow the voice only after that.
  function recheck() {
    tellAfter.current = true;
    if (voice) say([{ text: 'Проверяю.' }]);
    void check();
  }
  function rest() {
    setResting(true);
    if (voice) { setOpen(false); hush(); say([{ text: 'Хорошо.' }], true); }
    close(true);
  }
  function close(speaking = false) { helloOff.current?.(); setStory1(s => ({ ...s, n: 0 })); tellAfter.current = false; setOpen(false); setBrief(false); setCalled(c => ({ ...c, n: 0 })); setTalkBusy(''); setByVoice(false); setChats(false); setOffers(false); setHistory(false); setTalk(t => ({ n: t.n + 1, on: false, talk: null })); setWide(false); setOrder(null); setReview({ n: 0, items: [] }); if (!speaking) hush(); }
  function toggleVoice() {
    const on = !voice;
    setVoice(on); write(VOICE_KEY, on);
    if (!on) hush(); else if (busy) { tellAfter.current = true; say([{ text: 'Голос включён.' }]); } else say(story());
  }

  const bubbleOn = held !== null || !!miss || deaf || heard;
  // The dog can be dragged anywhere, so it never covers a needed button.
  const clamp = (p: { right: number; bottom: number }) => ({
    right: Math.min(Math.max(4, p.right), Math.max(4, window.innerWidth - 92)),
    bottom: Math.min(Math.max(4, p.bottom), Math.max(4, window.innerHeight - 92)),
  });
  const home = clamp(pos);

  // He walks along the bottom of the screen while nobody needs him. Never when the user types, works in a window
  // or is near him, and he stops only where there is nothing to press under him.
  const [stroll, setStroll] = useState({ x: 0, dir: 0, ms: 0 });
  const dog = useRef<HTMLButtonElement>(null);
  const at = clamp({ right: home.right - stroll.x, bottom: home.bottom }); // where he goes to or stands
  const canStroll = !open && !bubbleOn && !resting && !busy && !talking && !carried && visible && !(aside && window.innerWidth < 640);
  useEffect(() => {
    if (!canStroll || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let end: ReturnType<typeof setTimeout> | undefined, next = Date.now() + 9000, mouse = { x: -999, y: -999 };
    const move = (e: PointerEvent) => { mouse = { x: e.clientX, y: e.clientY }; };
    const free = (left: number, top: number) => [[12, 14], [44, 14], [76, 14], [12, 48], [44, 48], [76, 48], [12, 80], [44, 80], [76, 80]].every(([x, y]) => {
      const under = document.elementsFromPoint(left + x, top + y).find(e => !dog.current?.contains(e));
      return !under || (!under.closest('button, a, input, select, textarea, label, [role=button]') && getComputedStyle(under).cursor !== 'pointer');
    });
    const t = setInterval(() => {
      const el = dog.current, face = el?.querySelector('svg')?.dataset;
      if (!el || Date.now() < next || face?.play || face?.asleep !== undefined || drag.current || hold.current) return;
      const r = el.getBoundingClientRect(), wide = window.innerWidth;
      if (Math.hypot(mouse.x - r.left - 44, mouse.y - r.top - 44) < 130 || /^(?:INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || openOrder() || document.querySelector('.fixed.inset-0')) return;
      const to = Array.from({ length: 12 }, () => 8 + Math.random() * (wide - 104)).find(left => Math.abs(left - r.left) > Math.min(180, wide / 3) && free(left, r.top));
      if (to === undefined) { next = Date.now() + 9000; return; }
      const by = Math.round(to - r.left), ms = Math.round(Math.abs(by) / 0.075);
      next = Date.now() + ms + 18000 + Math.random() * 14000;
      setStroll(s => ({ x: s.x + by, dir: Math.sign(by), ms }));
      clearTimeout(end); end = setTimeout(() => setStroll(s => ({ ...s, dir: 0, ms: 0 })), ms);
    }, 1500);
    addEventListener('pointermove', move, { passive: true });
    return () => {
      clearInterval(t); clearTimeout(end); removeEventListener('pointermove', move);
      const r = dog.current?.getBoundingClientRect(); // called on his way: he stops right there
      setStroll(s => (s.dir ? { x: r ? Math.round(r.right - (window.innerWidth - homeNow.current.right)) : s.x, dir: 0, ms: 0 } : s));
    };
  }, [canStroll]);
  const tucked = aside && window.innerWidth < 640 && !carried, onLeft = home.right > window.innerWidth / 2;
  const homeNow = useRef(home);
  homeNow.current = home;

  // His window is dragged by its top line and always stays on the screen.
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef<{ x: number; y: number }>(read(BOX_KEY, { x: 0, y: 0 }));
  const place = useCallback((x: number, y: number) => {
    const el = box.current;
    if (!el) return;
    el.style.transform = '';
    if (el.dataset.wide) return;
    const r = el.getBoundingClientRect(), fit = (v: number, a: number, b: number) => Math.round(Math.min(Math.max(v, a), Math.max(a, b)));
    const to = { x: fit(x, 4 - r.left, window.innerWidth - 4 - r.right), y: fit(y, 4 - r.top, window.innerHeight - 4 - r.bottom) };
    if (to.x || to.y) el.style.transform = `translate(${to.x}px, ${to.y}px)`;
    return to;
  }, []);
  useEffect(() => {
    if (!open || !box.current) return;
    const again = () => { if (!grab.current) place(moved.current.x, moved.current.y); };
    const size = new ResizeObserver(again);
    size.observe(box.current);
    window.addEventListener('resize', again);
    return () => { size.disconnect(); window.removeEventListener('resize', again); };
  }, [open, place, wide]);
  const grab = useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(null);
  const dragBox = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (wide || e.button || (e.target as HTMLElement).closest('button')) return;
      const m = new DOMMatrix(getComputedStyle(box.current!).transform);
      grab.current = { x: e.clientX, y: e.clientY, from: { x: m.e, y: m.f } };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => { const g = grab.current; if (g) moved.current = place(g.from.x + e.clientX - g.x, g.from.y + e.clientY - g.y) ?? moved.current; },
    onPointerUp: () => { if (grab.current) write(BOX_KEY, moved.current); grab.current = null; },
    onPointerCancel: () => { grab.current = null; },
  };

  const groups: [string, Finding[]][] = [['Срочно', shown.filter(f => f.level === 'urgent')], ['Обратить внимание', shown.filter(f => f.level === 'note')]];

  const dayRows: [string, DayReport['done'], string][] = report ? [['Напоминания', report.day.remind, 'Нет на ближайшие 7 дней'], ['Сделано сегодня', report.day.done, 'Пока ничего']] : [];

  const group = ([label, list]: [string, Finding[]]) => list.length > 0 && (
                <section key={label}>
                  <h3 className="px-4 pb-1.5 pt-4 text-[13px] font-semibold text-zinc-500">{toEn(label)} <span className="font-normal text-zinc-400">{list.length}</span></h3>
                  <div className={GROUP}>{list.map(f => (
                    <div key={f.id} data-reading={reading === f.id ? '' : undefined} className={`flex items-center transition-colors ${reading === f.id ? 'bg-accent-50' : 'hover:bg-zinc-50'}`}>
                      <button onClick={() => { if (f.target) { close(); onOpen(f.target); } }} disabled={!f.target} className="flex min-w-0 flex-1 items-center gap-2.5 py-3 pl-4 text-left disabled:cursor-default disabled:!opacity-100">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${f.level === 'urgent' ? 'bg-red-500' : 'bg-amber-400'}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-medium leading-snug text-zinc-900">{toEn(f.client)}</span>
                          <span className="block text-[13px] leading-snug text-zinc-500">{toEn(f.text)}</span>
                          {f.todo && <span className="block text-[13px] leading-snug text-accent-600">{toEn(f.todo)}</span>}
                        </span>
                        {f.target && <ChevronRight size={14} className="shrink-0 text-zinc-300" />}
                      </button>
                      <button onClick={() => { hide([...hidden, f.id]); learn(heardHidden(learned, f.id)); }} title="Больше не показывать" aria-label={`Скрыть: ${f.client}`} className="mx-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-zinc-100 hover:text-zinc-600"><X size={13} /></button>
                    </div>
                  ))}</div>
                </section>
              );
  const aloud = (t: string, whole = false): Phrase[] => phrasesOf(t, whole ? 60 : 5).map(x => ({ text: sayCodes(x) }));

  /** «Дай отчёт»: four chats around him; then «оплаты», «доставки», «дальше» → that chat is read aloud. */
  function askDesk(task: string, from: number) {
    const read = (parts: string[], first: number, whole: boolean, then = '') => (done?: () => void) => {
      if (!voice) { done?.(); return; }
      speaker.current = from;
      say(parts.flatMap((p, i) => (whole ? aloud(p, true) : aloud(`${DESK[first + i].name}: ${deskLine(p)}`)).map(x => ({ text: sayCodes(x.text), id: `desk:${first + i}` }))).concat(then ? aloud(then).map(x => ({ ...x, id: '' })) : []), false, done);
    };
    if (asksForDesk(task)) return deskNow(owner).then(({ parts, start }) => {
      if (openNow.current) {
        const at = new Date().toISOString();
        setDesk(d => ({ n: (d?.n ?? 0) + 1, start, talks: parts.map((text, i) => ({ id: crypto.randomUUID(), title: DESK[i].name, at, lines: [{ role: 'assistant' as const, text, story: true }] })) }));
        setCorner(-1); setBrief(true); setFolded(false); setWide(true); setStory1(s => ({ ...s, n: 0 })); setTalk(t => (t.on ? { ...t, on: false } : t));
      }
      // A phone shows one chat at a time, so there everything is also one under another.
      return { text: matchMedia('(min-width: 1024px)').matches ? start.text : [start.text, ...parts].join('\n'), say: read(parts, 0, false, start.said) };
    });
    if (desk && asksForStart(task)) return Promise.resolve({ text: desk.start.text, say: read([], 0, false, desk.start.said) });
    const i = desk ? deskPart(task, from < 0 ? corner : from) : -1;
    if (!desk || i < 0) return null;
    setCorner(i);
    return Promise.resolve({ text: `${DESK[i].name}.`, say: read([onlyAsked(desk.talks[i].lines[0].text, task)], i, true) });
  }
  // The page is under the chats: he folds, so it is seen; the chats stay.
  const goFrom = (p: Place, force?: boolean) => { const ok = onGo(p, force); if (ok && desk) setFolded(true); return ok; };
  const showFrom = (t: NonNullable<Target>) => { const ok = onShow(t); if (ok && desk) setFolded(true); return ok; };
  const leaveDesk = () => { hush(); setDesk(null); setWide(false); };

  const [menu, setMenu] = useState(false); // «···»
  useEffect(() => {
    if (!menu) return;
    const off = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest?.('[data-menu]')) setMenu(false); };
    document.addEventListener('pointerdown', off); document.addEventListener('keydown', off);
    return () => { document.removeEventListener('pointerdown', off); document.removeEventListener('keydown', off); };
  }, [menu]);
  const chatty = talk.on && !order && !chats && !offers && !history;
  const onDesk = desk && wide && !order && !chats && !offers && !history ? desk : null;
  const inside = !!order || chats || offers || history || chatty || !!onDesk; // not the first screen
  const doing: DogState = held !== null ? 'listen' : carried ? 'carry' : talking ? 'talk' : talkBusy || (busy ? 'check' : resting ? 'sleep' : 'idle');
  const bubble = held !== null ? held || toEn('Слушаю…') : toEn(miss);
  const mood = resting ? 'calm' : alarm && (failed || count) ? 'alarm' : report && !count ? 'happy' : 'calm';

  return (
    <>
      {!open && bubble && <div style={{ right: at.right, bottom: at.bottom + 94 }} className={`fixed z-[150] max-w-[260px] rounded-2xl px-3 py-2 text-[13px] font-medium shadow-[0_8px_24px_rgb(0_0_0_/_0.12)] ${held !== null ? 'bg-accent-600 text-white' : 'border border-black/[0.08] bg-white text-zinc-700'}`}>{bubble}</div>}
      {!open && !bubble && deaf && <button type="button" onClick={() => setDeaf(false)} style={{ right: at.right, bottom: at.bottom + 94 }} className="fixed z-[35] w-[210px] rounded-2xl border border-black/[0.08] bg-white px-3 py-2 text-left text-[12.5px] text-zinc-700 shadow-[0_8px_24px_rgb(0_0_0_/_0.12)]">Нет доступа к микрофону. Откройте сайт в Chrome и разрешите доступ</button>}
      {!open && heard && <div style={{ right: at.right, bottom: at.bottom + 94 }} className="fixed z-[150] rounded-2xl bg-accent-600 px-3 py-2 text-[13px] font-medium text-white shadow-[0_8px_24px_rgb(0_0_0_/_0.12)]">Слушаю</div>}
      {!open && <button
        ref={dog}
        type="button"
        aria-label={`Джорджик: отчёт${count ? `, осталось обсудить ${count}` : ''}`}
        title={resting ? 'Джорджик спит. Нажмите, чтобы разбудить' : canHear ? 'Джорджик. Зажмите его или клавишу Option (Alt) и говорите. Можно перетащить' : 'Джорджик. Его можно перетащить'}
        onContextMenu={e => e.preventDefault()}
        style={{ ...(tucked ? (onLeft ? { left: -28 } : { right: -28 }) : { right: home.right }), bottom: home.bottom, transform: tucked ? undefined : `translateX(${home.right - at.right}px)`, transition: stroll.dir ? `transform ${stroll.ms}ms linear` : undefined, touchAction: 'none', WebkitTouchCallout: 'none' }}
        onPointerDown={e => { drag.current = { x: e.clientX, y: e.clientY, right: window.innerWidth - e.currentTarget.getBoundingClientRect().right, bottom: home.bottom, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); if (!e.button) pressDown(); }}
        onPointerMove={e => {
          const s = drag.current;
          if (!s || press.current.held) return;
          if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
          if (!s.moved) { clearTimeout(press.current.timer); setCarried(true); setStroll({ x: 0, dir: 0, ms: 0 }); }
          s.moved = true;
          setPos(clamp({ right: s.right - (e.clientX - s.x), bottom: s.bottom - (e.clientY - s.y) }));
        }}
        onPointerUp={() => { pressUp(); setCarried(false); if (drag.current?.moved) write(POS_KEY, home); }}
        onPointerCancel={() => { pressUp(); setCarried(false); drag.current = null; }}
        onClick={() => { const skip = drag.current?.moved || press.current.held; drag.current = null; press.current.held = false; if (!skip) openReport(); }}
        className={`${tucked ? 'h-[60px] w-[60px]' : 'h-[88px] w-[88px]'} fixed z-[35] cursor-pointer select-none outline-none focus-visible:rounded-2xl focus-visible:ring-2 focus-visible:ring-accent-500`}
      >
        <span className="relative block h-full w-full">
          <DogFace mood={mood} state={doing} walk={stroll.dir} plays={!bubble && !deaf && !stroll.dir && !tucked} className="h-full w-full" />
          {count > 0 && !busy && !resting && held === null && <span className={`absolute top-0 ${tucked && !onLeft ? '-left-1' : '-right-0.5'} flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold text-white ring-2 ring-white ${alarm ? 'bg-red-500' : 'bg-amber-500'}`}>{count > 99 ? '99+' : count}</span>}
        </span>
      </button>}

      {open && (
        <div ref={box} data-wide={wide && !folded ? '1' : undefined} role="dialog" aria-label="Джорджик" className={`fixed z-[150] flex flex-col overflow-hidden dog-window rounded-[24px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0_/_0.12),0_24px_64px_rgb(0_0_0_/_0.18)] ${wide && !folded ? 'inset-1.5 sm:inset-3' : 'bottom-3 left-2 right-2 max-h-[85vh] sm:left-auto sm:right-5'} ${wide && !folded ? '' : folded ? 'sm:w-[340px]' : order || chatty ? 'h-[85vh] sm:h-[75vh] sm:w-[560px]' : 'sm:w-[400px]'}`}>
          <div {...dragBox} title="Перетащите, чтобы переместить" style={{ touchAction: 'none' }} className={`relative flex shrink-0 cursor-move select-none items-center gap-2 pl-3 pr-3 ${folded ? 'py-1.5' : 'pb-2 pt-3'}`}>
            {!folded && inside && <button type="button" onClick={() => { if (onDesk) { leaveDesk(); return; } hush(); setCalled(c => ({ ...c, n: 0 })); setOrder(null); setChats(false); setOffers(false); setHistory(false); setStory1(s => ({ ...s, n: 0 })); setTalk(t => ({ n: t.n + 1, on: false, talk: null })); }} title="Назад" aria-label="Общий разговор" className="-ml-1 flex h-9 w-7 shrink-0 items-center justify-center rounded-full text-accent-600 transition active:opacity-50"><ChevronLeft size={26} /></button>}
            {(folded || !(chats || offers || history)) && <button type="button" onPointerDown={e => { if (!e.button) { e.currentTarget.setPointerCapture(e.pointerId); pressDown(); } }} onPointerUp={pressUp} onPointerCancel={pressUp} onContextMenu={e => e.preventDefault()} onClick={() => { const skip = press.current.held; press.current.held = false; if (!skip) setPet(n => n + 1); }} title={canHear ? 'Удерживайте и говорите' : 'Джорджик'} aria-label="Погладить собачку" style={{ touchAction: 'none', WebkitTouchCallout: 'none' }} className={`select-none ${onDesk && !folded ? 'lg:hidden' : ''} ${folded ? 'h-11 w-11' : 'h-[60px] w-[60px]'} shrink-0 outline-none focus-visible:rounded-2xl focus-visible:ring-2 focus-visible:ring-accent-500`}>
              <DogFace mood={mood} state={doing} pet={pet} className="h-full w-full" />
            </button>}
            <div className="min-w-0 flex-1">
              <p className={`truncate font-semibold tracking-tight text-zinc-900 ${folded ? 'text-[15px]' : 'text-[17px] leading-6'}`}>
                {folded ? 'Джорджик' : chats ? (memory ? 'Память' : 'Чаты заказов') : offers ? 'Предложения' : history ? 'История' : onDesk ? 'Отчёт' : chatty ? (talk.talk && toEn(talk.talk.title)) ?? 'Новый чат' : order ? toEn(chatTitle(order)) : failed ? 'Нет связи' : !report ? 'Джорджик' : count ? plural(count, 'важное дело', 'важных дела', 'важных дел') : 'Всё в порядке'}
              </p>
              <p className="truncate text-[13px] leading-5 text-zinc-500">
                {talking ? 'Говорю' : held !== null || talkBusy === 'listen' ? 'Слушаю' : talkBusy ? 'Думаю' : folded || chats || offers || history || chatty ? '' : order ? (order.archived ? 'В архиве' : '') : failed ? 'Проверьте интернет' : busy ? 'Проверяю…' : report ? `Проверено в ${report.at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : ''}
              </p>
              {order && !folded && !wide && <button type="button" onClick={() => { setPane('board'); setWide(true); }} aria-label="Расчёты на весь экран" className="block text-[13px] font-medium leading-5 text-accent-600 active:opacity-50">Открыть расчёты</button>}
            </div>
            <div className="flex shrink-0 gap-1.5">
            {folded && talking && <button onClick={() => hush()} className={PILL_2}>Стоп</button>}
            {!folded && !order && !chats && !offers && !history && <button type="button" onClick={() => showTalk()} title="Новый чат" aria-label="Новый чат" className={ROUND}><SquarePen size={15} /></button>}
            {!folded && <button type="button" data-menu onClick={() => setMenu(m => !m)} title="Ещё" aria-label="Ещё" aria-haspopup="menu" aria-expanded={menu} className={ROUND}><MoreHorizontal size={17} /></button>}
            <button onClick={() => { setMenu(false); setFolded(f => !f); }} title={folded ? 'Развернуть' : 'Свернуть'} aria-label={folded ? 'Развернуть' : 'Свернуть'} className={ROUND}>{folded ? <ChevronUp size={17} /> : <Minus size={16} />}</button>
            <button onClick={() => close()} title="Закрыть" aria-label="Закрыть" className={ROUND}><X size={16} /></button>
            </div>
          </div>
          {menu && !folded && (
            <div role="menu" data-menu className="dog-menu absolute right-3 top-[52px] z-20 w-[250px] overflow-hidden rounded-2xl bg-white/90 py-1 shadow-[0_0_0_0.5px_rgb(0_0_0_/_0.12),0_16px_48px_rgb(0_0_0_/_0.2)] backdrop-blur-xl">
              {canHear && <button type="button" role="menuitemcheckbox" aria-checked={byName} aria-label="Отзываться на имя" onClick={toggleName} className={ITEM}><span>Отзываться на имя</span>{byName ? <Check size={17} className="text-accent-600" /> : <Ear size={17} className="text-zinc-400" />}</button>}
              {canSpeak() && <button type="button" role="menuitemcheckbox" aria-checked={voice} aria-label={voice ? 'Выключить голос' : 'Включить голос'} onClick={toggleVoice} className={ITEM}><span>Голос</span>{voice ? <Check size={17} className="text-accent-600" /> : <Volume2 size={17} className="text-zinc-400" />}</button>}
              {!inside && voice && !talking && !busy && (report || failed) && canSpeak() && <button type="button" role="menuitem" onClick={() => { setMenu(false); say(story()); }} className={ITEM}><span>Прослушать отчёт</span><Volume2 size={17} className="text-zinc-400" /></button>}
              <div className="my-1 h-px bg-black/[0.08]" />
              {!order && <button type="button" role="menuitem" onClick={() => { setMenu(false); if (chats || offers || history) showTalk(); callHim('Дай отчёт', false, true); }} className={ITEM}><span>Отчёт по направлениям</span><LayoutGrid size={16} className="text-zinc-400" /></button>}
              <button type="button" role="menuitem" onClick={() => { setMenu(false); showHistory(); }} className={ITEM}><span>История чатов</span><History size={17} className="text-zinc-400" /></button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => { setMenu(false); recheck(); }} className={ITEM}><span>Проверить ещё раз</span><RefreshCw size={16} className={`text-zinc-400 ${busy ? 'animate-spin' : ''}`} /></button>
              <button type="button" role="menuitem" aria-label={wide ? 'Обычный размер' : 'На весь экран'} onClick={() => { setMenu(false); setPane('board'); setWide(w => !w); }} className={ITEM}><span>{wide ? 'Обычный размер' : 'На весь экран'}</span>{wide ? <Minimize2 size={16} className="text-zinc-400" /> : <Maximize2 size={16} className="text-zinc-400" />}</button>
            </div>
          )}

          <div className={folded ? 'hidden' : 'contents'}>
          {(voiceNote || miss) && <p className="shrink-0 px-4 pt-2 text-[12.5px] text-red-500">{toEn(voiceNote || miss)}</p>}
          {!inside && (
            <div className="mx-auto grid w-full max-w-[924px] shrink-0 grid-cols-5 gap-1.5 px-3 pb-2 pt-1">
              {([['Отчёт', 'Показать отчёт', FileText, () => setBrief(b => !b)], ['Чаты', 'Чаты заказов', MessageCircle, () => showChats()], ['Память', 'Память', Brain, () => showChats(true)], ['Клиентам', 'Предложения для клиентов', FileSpreadsheet, showOffers], ['Идеи', 'Идеи', Lightbulb, () => callHim('Дай идеи, как упростить работу', false, true)]] as const).map(([name, label, Icon, go], i) => {
                const on = !i && !brief && !!report && !failed;
                return <button key={name} type="button" onClick={go} disabled={!i && (!report || failed)} title={label} aria-label={label} aria-pressed={i ? undefined : on} className={`flex h-[58px] flex-col items-center justify-center gap-1 rounded-2xl transition active:scale-[0.96] disabled:opacity-40 ${on ? 'bg-accent-600 text-white' : 'bg-[#f5f5f7] text-accent-600 hover:bg-[#ececee]'}`}><Icon size={19} strokeWidth={1.9} /><span className="text-[11px] font-medium leading-none">{name}</span></button>;
              })}
            </div>
          )}
          {!order && !chats && !offers && !history && !chatty && !brief && report && !failed && (
            <div ref={list} className="min-h-[140px] flex-1 overflow-y-auto pb-2">
              {report.daily && (
                <section>
                  <h3 className="px-4 pb-1.5 pt-4 text-[13px] font-semibold text-zinc-500">Советы <span className="font-normal text-zinc-400">{report.dailyDay.slice(8, 10)}.{report.dailyDay.slice(5, 7)}</span></h3>
                  <p className="px-4 pb-2 text-[14px] leading-snug text-zinc-700">{report.daily.summary}</p>
                  <div className={GROUP}>{report.daily.advice.map((a, i) => (
                    <button key={i} data-reading={reading === `advice:${i}` ? '' : undefined} disabled={!a.target} onClick={() => { if (a.target) { close(); onOpen(a.target); } }}
                      className={`flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors disabled:cursor-default disabled:!opacity-100 ${reading === `advice:${i}` ? 'bg-accent-50' : 'hover:bg-zinc-50'}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-medium leading-snug text-zinc-900">{a.client || 'Общее'} <span className="text-[11.5px] font-normal text-zinc-400">{a.when === 'today' ? 'сегодня' : 'на неделе'}</span></span>
                        <span className="block text-[13px] leading-snug text-zinc-500">{a.text}</span>
                      </span>
                      {a.target && <ChevronRight size={14} className="shrink-0 text-zinc-300" />}
                    </button>
                  ))}</div>
                </section>
              )}
              {askKind && (
                <div className="mx-3 mt-3 rounded-xl bg-accent-50 px-3 py-2.5 text-[13px] text-zinc-800">
                  <p>Больше не сообщать: «{toEn(kindName(askKind))}»?</p>
                  <div className="mt-2 flex gap-1.5">
                    <button type="button" onClick={() => learn({ ...learned, muted: [...learned.muted, askKind] })} className="h-9 rounded-full bg-accent-600 px-4 text-[14px] font-medium text-white transition active:scale-[0.97] hover:bg-accent-700">Не сообщать</button>
                    <button type="button" onClick={() => learn({ ...learned, no: { ...learned.no, [askKind]: learned.n[askKind] } })} className="h-9 rounded-full bg-white px-4 text-[14px] font-medium text-accent-600 transition active:scale-[0.97] hover:bg-zinc-50">Оставить</button>
                  </div>
                </div>
              )}
              {report.ideas.length > 0 && <>
                <h3 className="px-4 pb-1.5 pt-4 text-[13px] font-semibold text-zinc-500">Идеи недели</h3>
                {report.ideas.map(x => <p key={x} className="px-4 py-1 text-[12.5px] text-zinc-600">{x}</p>)}
              </>}
              {count > 0 && <button type="button" onClick={() => markAll(news().flatMap(i => i.id.split('\n')))} className="px-4 pt-2 text-left text-[12.5px] font-medium text-accent-600">Отметить всё просмотренным</button>}
              {group(groups[0])}
              {dayRows.map(([label, rows, none]) => (
                <section key={label}>
                  <h3 className="px-4 pb-1.5 pt-4 text-[13px] font-semibold text-zinc-500">{toEn(label)} {rows.length > 0 && <span className="font-normal text-zinc-400">{rows.length}</span>}</h3>
                  {!rows.length && <p className="px-4 pb-1 text-[12.5px] text-zinc-400">{toEn(none)}</p>}
                  {rows.length > 0 && <div className={GROUP}>{rows.map(r => (
                    <button key={r.id} data-reading={reading === r.id ? '' : undefined} disabled={!r.target} onClick={() => { if (r.target) { close(); onOpen(r.target); } }}
                      className={`flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors disabled:cursor-default disabled:!opacity-100 ${reading === r.id ? 'bg-accent-50' : 'hover:bg-zinc-50'}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium leading-snug text-zinc-900">{toEn(r.client)}</span>
                        <span className="block text-[13px] leading-snug text-zinc-500">{toEn(r.text)}</span>
                      </span>
                      {r.target && <ChevronRight size={14} className="shrink-0 text-zinc-300" />}
                    </button>
                  ))}</div>}
                </section>
              ))}
              {group(groups[1])}
              {all.length > shown.length && (
                <button onClick={() => { hide(hidden.filter(id => !all.some(f => f.id === id))); learn(NOTHING); }} className="px-4 py-2 text-[12.5px] font-medium text-accent-600">Показать скрытые: {all.length - shown.length}</button>
              )}
              <h3 className="px-4 pb-1.5 pt-4 text-[13px] font-semibold text-zinc-500">Сайт</h3>
              <div className={GROUP}>{report.site.map(s => (
                <p key={s.label} className="flex items-center gap-2.5 px-4 py-2.5 text-[14px] text-zinc-900">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${s.ok === null ? 'bg-zinc-300' : s.ok ? 'bg-emerald-500' : 'bg-red-500'}`} />{toEn(s.label)}
                  <span className="ml-auto text-right text-[12.5px] text-zinc-400">{toEn(s.text)}</span>
                </p>
              ))}</div>
              <h3 className="px-4 pb-1.5 pt-4 text-[13px] font-semibold text-zinc-500">За 7 дней</h3>
              <p className="px-4 pb-2 text-[14px] leading-snug text-zinc-700">
                Новых запросов {report.week.requests}, заказов {report.week.orders}. Подтверждено {report.week.confirmed}, оплачено {report.week.paid}, доставлено {report.week.delivered}.
              </p>
            </div>
          )}
          {wide && order && (
            <div className="flex shrink-0 gap-1.5 px-3 pt-2 lg:hidden">{(['board', 'chat'] as const).map(p => <button key={p} type="button" onClick={() => setPane(p)} aria-pressed={pane === p} className={`h-8 flex-1 rounded-full text-[13px] font-medium ${pane === p ? 'bg-accent-600 text-white' : 'bg-zinc-100 text-zinc-600'}`}>{p === 'board' ? 'Расчёты' : 'Чат'}</button>)}</div>
          )}
          {chats ? <DogChats key={String(memory)} memory={memory} voice={{ talking, onHush: hush, onBusy: setTalkBusy, onSay: (t, done) => { if (voice) say(aloud(t, true), false, done); else done?.(); } }} owner={owner} onPick={o => { orderChat(o); onGo({ section: 'order', focus: o.id, confirmed: o.confirmed }); }} /> : offers ? <DogOffers owner={owner} /> : history ? <DogHistory owner={owner} onPick={showTalk} /> : (
          <>
          {onDesk && <div role="tablist" aria-label="Чаты отчёта" className="flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-2 pt-1 lg:hidden">{[-1, 0, 1, 2, 3].map(i => <button key={i} type="button" role="tab" aria-selected={corner === i} onClick={() => setCorner(i)} className={`h-9 shrink-0 rounded-full px-3.5 text-[14px] font-medium transition active:scale-[0.97] ${corner === i ? 'bg-accent-600 text-white' : reading === `desk:${i}` ? 'bg-accent-50 text-accent-600' : 'bg-[#f5f5f7] text-zinc-700'}`}>{i < 0 ? 'Джорджик' : toEn(DESK[i].name)}{i >= 0 && deskCount(onDesk.talks[i]) && <span className="ml-1.5 opacity-60">{deskCount(onDesk.talks[i])}</span>}</button>)}</div>}
          <div className={onDesk ? 'flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-3 lg:px-3 lg:pb-3' : wide ? 'flex min-h-0 flex-1' : 'contents'}>
          {wide && order && <div className={`min-w-0 flex-1 overflow-auto lg:block ${pane === 'board' ? '' : 'hidden'}`}><OrderBoard key={order.id} id={order.id} owner={owner} tick={`${talkBusy}|${called.n}`} onAsk={t => { setPane('chat'); hush(); callHim(t, false, true); }} /></div>}
          <div className={onDesk ? `min-h-0 flex-1 flex-col lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:flex ${corner < 0 ? 'flex' : 'hidden'}` : !wide ? 'contents' : order ? `min-h-0 w-full flex-col border-zinc-100 lg:flex lg:w-[420px] lg:shrink-0 lg:border-l ${pane === 'chat' ? 'flex' : 'hidden'}` : 'mx-auto flex min-h-0 w-full max-w-[900px] flex-col'}>
          {onDesk && <div className="hidden shrink-0 justify-center pb-2 pt-4 lg:flex"><DogFace mood={mood} state={doing} pet={pet} className="h-44 w-40" /></div>}
          <DogTalk key={order?.id ?? `all${talk.n}`} desk={onDesk ? -1 : undefined} onDesk={askDesk} wide={wide} held={held} others={others.length} onOffers={showOffers} onWide={on => { setPane('board'); setFolded(false); setWide(on); }} folded={folded} onChats={showChats} story={story1} talk={talk.talk} chatty={chatty} onNewTalk={() => showTalk()} onHistory={showHistory} order={order} review={review} onReviewed={markTold} onReview={rest => startReview(false, rest)} onRest={rest} onClose={() => close()} onChat={() => { const o = openOrder(); if (o) orderChat(o); return !!o; }} owner={owner} onGo={goFrom} onShow={showFrom} onTalk={spoken => { setCorner(-1); setBrief(true); if (spoken) setByVoice(true); }} talking={talking && (!onDesk || speaker.current < 0)} onBusy={setTalkBusy} onHush={hush} called={called} onSay={(t, done, whole) => { speaker.current = -1; if (voice) say(aloud(t, whole), false, done); else done?.(); }} onRead={t => { speaker.current = -1; say(aloud(t)); }} onOpen={t => { close(); onOpen(t); }} />
          </div>
          {onDesk && DESK.map((d, i) => (
            <section key={`${onDesk.n}:${i}`} aria-label={`Чат: ${toEn(d.name)}`} onPointerDown={() => setCorner(i)} className={`min-h-0 flex-1 flex-col overflow-hidden lg:flex lg:rounded-[20px] lg:border lg:transition-shadow ${d.place} ${corner === i ? 'flex' : 'hidden'} ${corner === i || reading === `desk:${i}` ? 'lg:border-accent-500 lg:ring-1 lg:ring-accent-500' : 'lg:border-black/[0.08]'}`}>
              <h3 className="hidden shrink-0 items-baseline px-4 pt-3 text-[13px] font-medium text-zinc-500 lg:flex">{toEn(d.name)}</h3>
              <DogTalk desk={i} hint={d.ask} onDesk={askDesk} wide held={null} others={0} onOffers={showOffers} onWide={on => { if (!on) leaveDesk(); }} folded={folded} onChats={showChats} story={NO_STORY} talk={onDesk.talks[i]} chatty={false} onNewTalk={() => showTalk()} onHistory={showHistory} order={null} review={NO_REVIEW} onReviewed={markTold} onReview={r => startReview(false, r)} onRest={rest} onClose={() => close()} onChat={() => { const o = openOrder(); if (o) orderChat(o); return !!o; }} owner={owner} onGo={goFrom} onShow={showFrom} onTalk={spoken => { setCorner(i); if (spoken) setByVoice(true); }} talking={talking && speaker.current === i} onBusy={setTalkBusy} onHush={hush} called={NO_CALL} onSay={(t, done, whole) => { speaker.current = i; if (voice) say(aloud(t, whole), false, done); else done?.(); }} onRead={t => { speaker.current = i; say(aloud(t)); }} onOpen={t => { close(); onOpen(t); }} />
            </section>
          ))}
          </div>
          </>
          )}
          </div>
        </div>
      )}
    </>
  );
}
