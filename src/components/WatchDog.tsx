import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, ChevronUp, Ear, FileSpreadsheet, Brain, Lightbulb, Maximize2, MessageCircle, Minimize2, Minus, EarOff, Plus, RefreshCw, Volume2, VolumeX, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import DogFace, { type DogState } from './DogFace';
import DogOffers from './DogOffers';
import OrderBoard from './OrderBoard';
import DogTalk, { type ReviewItem } from './DogTalk';
import DogChats from './DogChats';
import DogHistory from './DogHistory';
import { chatTitle, onOrderChat, openOrder, type OrderRef } from '../lib/openOrder';
import { warmRows } from '../lib/dogLocal';
import { dayStory, type Story } from '../lib/dayStory';
import { weekDue, weekId, weekStory } from '../lib/weekStory';
import { offersDue } from '../lib/offerLists';
import { asLearned, heardHidden, HIDDEN_KEY, joinLearned, kindName, kindOf, LEARNED_KEY, NOTHING, speaks, speaksHere, toAsk, type Learned } from '../lib/dogLearn';
import { letterOf, type Letter } from '../lib/dogLetter';
import { inStep, pullState, pushState } from '../lib/dogSync';
import { joinWork, readWork, saveWork, type Work } from '../lib/dogWork';
import { WAKES } from '../lib/dogNav';
import { monthDue, monthId } from '../lib/monthStory';
import { fullMonth, loadMonth } from '../lib/monthFull';
import type { Place } from '../lib/dogActions';
import { canSpeak, russianVoice, speak, stopSpeaking, type Phrase } from '../lib/dogVoice';
import { byClient, inspect, speechOf, weekOf, type DailyAdvice, type Finding, type Target, type Week } from '../lib/watchdog';
import { loadWatchData } from '../lib/watchdata';
import { dayReport, type DayReport } from '../lib/dayReport';
import type { Talk } from '../lib/dogTalks';
import { sayCode, sayCodes } from '../lib/clientCodes';
import { phrasesOf } from '../lib/dogText';
import { afterName, afterStop, canHear, hearHold, waitForName } from '../lib/dogEars';

// Джорджик, the watch dog: sits at the bottom of the site, checks orders, requests, clients, products and
// the site itself, and on click shows a short report by client code and tells it aloud.
// The advice comes from the daily walk on the server. Reads only, never changes anything.

type SiteCheck = { label: string; ok: boolean | null; text: string };
interface Report { at: Date; findings: Finding[]; day: DayReport; week: Week; site: SiteCheck[]; daily: DailyAdvice | null; dailyDay: string; /** given once a week, on Saturday */ ideas: string[]; /** the report he gives by himself */ story: Story; /** results of the week; id: only on Saturday evening and Sunday */ weekly: { id: string; story: Story }; /** ready messages to clients by the id of a remark */ letters: Record<string, Letter>; /** results of a month: from its last evening until the 7th */ month: { id: string; story: Story } | null }

const POS_KEY = 'rt_dog_pos';
const BOX_KEY = 'rt_dog_box'; // how far his window was moved from the corner
const VOICE_KEY = 'rt_dog_voice';
const NAME_KEY = 'rt_dog_name'; // answers to his name (microphone on while the site is on screen)
const SEEN_KEY = 'rt_dog_told'; // notifications already discussed, with the day
const NOTE_REST = 7; // days a discussed note stays quiet; an urgent one comes back the next day
const HELLO_KEY = 'rt_dog_hello'; // when he last told the news by himself
const HELLO_EVERY = 30 * 60 * 1000; // what is important he repeats this often
const QUIET_KEY = 'rt_dog_quiet', QUIET_EVERY = 60 * 60 * 1000, QUIET_AFTER = 10 * 60 * 1000; // the rest: a note without the voice, not right after the important
const MONTH_KEY = 'rt_dog_month'; // the last month whose results he gave by himself
const WEEK_KEY = 'rt_dog_week'; // the last week whose report he gave by himself
const OFFERS_KEY = 'rt_dog_offers'; // the last month whose lists for clients he told about
const SLEEP_KEY = 'rt_dog_sleep'; // «иди спать»: silent until «проснись» or a tap
const STORY_KEY = 'rt_dog_story'; // the last report of the day given by himself
/** Morning: yesterday and what to do now. From 19:00: today. */
const storySlot = () => { const now = new Date(), evening = now.getHours() >= 19; return { id: `${now.toLocaleDateString('en-CA')}-${evening ? 'evening' : 'morning'}`, back: evening ? 0 : 1 }; };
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
export default function WatchDog({ owner, onOpen, onGo, onShow, call }: { owner: string; onOpen: (t: NonNullable<Target>) => void; onGo: (p: Place, force?: boolean) => boolean; onShow: (t: NonNullable<Target>) => boolean; call: { n: number; what: string } }) {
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
  const [called, setCalled] = useState<{ n: number; text: string; stop: boolean; pressed?: boolean }>({ n: 0, text: '', stop: false });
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
  const [folded, setFolded] = useState(false); // only the top line is seen, the talk goes on
  const [resting, setRestingState] = useState(() => read(SLEEP_KEY, false)); // he sleeps
  const setResting = useCallback((on: boolean) => { setRestingState(on); write(SLEEP_KEY, on); }, []);
  const [hello, setHello] = useState<string | null>(null); // the news, told when the site is opened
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
    setResting(false); setHello(null); setChats(false); setOffers(false); setHistory(false); setMiss('');
    setCalled({ n: ++calls.current, text, stop, pressed });
    if (!stop || text) setBrief(true);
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
    // Speaking: «стоп» makes him silent and he listens. A phone cannot listen and speak at once: there is the button.
    const stops = open && talking;
    if (held !== null || !visible || tapEar || (talking && !open) || (stops ? !(byName || byVoice) || !canHear || !matchMedia('(pointer: fine)').matches : !byName || (open && !!talkBusy))) return;
    ear.current = waitForName(text => {
      setHeard(false);
      if (stops) hush();
      // «Джорджик, проснись» and nothing more: he wakes up and gives the report.
      if (resting && !text.replace(WAKES, ' ').replace(/[\s,.!?]+/g, '')) { wakeUp.current(); return; }
      callHim((afterName(text) ?? text).replace(WAKES, ' ').trim(), stops);
    }, () => {
      if (stops) return;
      // Safari may refuse the microphone until the first tap on the page: then he tries again after it.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) { setTapEar(true); return; }
      setByName(false); setDeaf(true);
    }, stops ? t => afterStop(t, saying.current) : resting ? t => { const m = WAKES.exec(t); return m && t.slice(m.index + m[0].length); } : afterName, stops ? stopSpeaking : () => setHeard(true));
    return () => { closeEar(); setHeard(false); };
  }, [byName, byVoice, open, visible, talking, talkBusy, tapEar, hush, closeEar, held !== null, resting, callHim]);
  useEffect(() => {
    if (!tapEar) return;
    const go = () => setTapEar(false);
    document.addEventListener('pointerup', go); document.addEventListener('keydown', go);
    return () => { document.removeEventListener('pointerup', go); document.removeEventListener('keydown', go); };
  }, [tapEar]);
  const wakeUp = useRef(() => {});
  function toggleName() { const on = !byName; setByName(on); setDeaf(false); write(NAME_KEY, on); }

  /** What was discussed, hidden and learned on another device. */
  const synced = useRef(0);
  const sync = useCallback(async () => {
    synced.current = Date.now();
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
    if (s.story?.value === storySlot().id) write(STORY_KEY, s.story.value);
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
      const found = inspect(data), told = found.filter(speaksHere()), week = weekDue(), tips = fresh?.ai?.advice ?? [];
      const monthAt = monthDue(), monthMore = monthAt && await loadMonth(owner, monthAt);
      const letters = Object.fromEntries(found.flatMap(f => { const l = letterOf(f, data); return l ? [[f.id, l]] : []; }));
      setReport({ at: new Date(), findings: byClient(found).flatMap(([, l]) => l), letters, weekly: { id: week ? weekId(week) : '', story: weekStory(data, told, week ?? new Date(), tips) }, day: dayReport(data), week: weekOf(data), site: [...site, dailyCheck(last)], daily: fresh?.ai ?? null, dailyDay: fresh?.day ?? '', ideas, story: dayStory(data, told, new Date(), storySlot().back, tips), month: monthAt && monthMore ? { id: monthId(monthAt), story: fullMonth(data, monthAt, monthMore, told, tips) } : null });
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
    const again = () => { if (document.visibilityState !== 'visible') { left ||= Date.now(); return; } if (left) { const away = Date.now() - left; left = 0; if (away > BACK_AFTER && last.current) { greeted = false; void check(); return; } } if (document.visibilityState === 'visible' && last.current && (Date.now() - last.current > EVERY || (storySlot().id.endsWith('evening') && new Date(last.current).getHours() < 19))) void check(); else if (document.visibilityState === 'visible' && last.current && Date.now() - synced.current > 5 * 60 * 1000) void sync(); };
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
    setHello(null); setOrder(null); setCalled(c => ({ ...c, n: 0 }));
    if (!items.length) { setReview({ n: 0, items: [] }); setBrief(false); if (voice) say(report || failed ? (failed ? story() : [{ text: `Гав! Важного нет, всё обсудили.${others.length ? ` Не срочного: ${others.length}. Скажите: остальное.` : ''}` }]) : [{ text: 'Гав!' }], quiet); return; }
    setBrief(true);
    setReview(r => ({ n: r.n + 1, items, rest, quiet: quiet || !voice }));
  }
  const dueWeek = () => (report?.weekly.id && read(WEEK_KEY, '') !== report.weekly.id ? report.weekly : null);
  const storyWaits = () => read(STORY_KEY, '') !== storySlot().id || !!dueWeek();
  /** The report of the day with tables, without being asked; on Saturday evening the week, at the start of a month its results. */
  function giveStory(only: '' | 'week' | 'month' = '', woke = false) {
    if (!report) return;
    if (only === 'month' && !report.month) only = '';
    const onlyWeek = only === 'week', onlyMonth = only === 'month', withDay = !only;
    const week = onlyMonth ? null : onlyWeek ? report.weekly : dueWeek();
    if (week?.id) given('week', WEEK_KEY, week.id);
    if (withDay) given('story', STORY_KEY, storySlot().id);
    greeted = true; write(HELLO_KEY, Date.now());
    const now = !!navigator.userActivation?.hasBeenActive, month = !onlyWeek && report.month && (onlyMonth || read(MONTH_KEY, '') !== report.month.id) ? report.month : null;
    if (month) given('month', MONTH_KEY, month.id);
    const today = new Date(), lists = offersDue(today) ? monthId(new Date(today.getFullYear(), today.getMonth() - (today.getDate() <= 7 ? 1 : 0), 1)) : '', tellLists = !!lists && !onlyWeek && (onlyMonth || read(OFFERS_KEY, '') !== lists);
    if (tellLists) write(OFFERS_KEY, lists);
    const ideas = week && report.ideas.length ? `\n## Идеи недели\n${report.ideas.map(x => `- ${x.replace(/[|\n]+/g, ' ')}`).join('\n')}` : '';
    const texts = [week && week.story.text + ideas, month?.story.text, withDay && report.story.text, tellLists && 'Предложения для клиентов готовы. Скажите «предложения для клиентов».'].filter(Boolean).join('\n');
    const said = `Гав! ${woke ? 'Я проснулся. ' : ''}${week ? `${week.story.said}\n` : ''}${month ? `${month.story.said}\n` : ''}${!withDay ? '' : `${week || month ? 'Теперь про день. ' : ''}${report.story.said}\n`}${tellLists ? 'Предложения для клиентов готовы.\n' : ''}${byName ? 'Скажите: рассказывай, и разберём по порядку.' : ''}`;
    setHello(null); setOrder(null); setChats(false); setOffers(false); setHistory(false); setReview({ n: 0, items: [] }); setCalled(c => ({ ...c, n: 0 }));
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
    if (report && !busy) { giveStory('', true); return; }
    wants.current = 'woke'; tellAfter.current = true;
    if (!busy) void check();
  };
  /** «Новый чат» or a talk from the history. */
  function showTalk(t: Talk | null = null) { showChats(); setChats(false); setBrief(true); setTalk(x => ({ n: x.n + 1, on: true, talk: t })); }
  function showHistory() { showChats(); setChats(false); setHistory(true); }
  function showOffers() { showChats(); setChats(false); setOffers(true); }
  function showChats(memory = false) { setMemory(memory); setOffers(false); setHistory(false); setFolded(false); hush(); helloOff.current?.(); setStory1(s => ({ ...s, n: 0 })); setReview({ n: 0, items: [] }); setCalled(c => ({ ...c, n: 0 })); setOrder(null); setTalkBusy(''); setChats(true); }
  const alarm = failed || siteBad > 0 || shown.some(f => f.level === 'urgent');

  const story = (): Phrase[] => failed
    ? [{ text: 'Гав! Не смог проверить. База не ответила. Проверьте интернет.' }]
    : speechOf(shown, (report?.site ?? []).filter(x => x.ok === false).map(x => `${x.label}: ${x.text}`), report?.daily ?? null, report?.day);
  // The check has just ended and the report is open → tell it.
  useEffect(() => {
    if (busy || !tellAfter.current) return;
    tellAfter.current = false;
    if (open) { if (wants.current === 'week' || wants.current === 'month') { const w = wants.current; wants.current = ''; giveStory(w); } else if (wants.current === 'woke') { wants.current = ''; giveStory('', true); } else if (storyWaits()) giveStory(); else startReview(!navigator.userActivation?.hasBeenActive); }
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // The site was opened (or seen again after half an hour): he greets and tells the most important of today. Browsers allow
  // the voice only after the first tap or key, so without one he waits for it.
  useEffect(() => {
    if (busy || !report || open || resting) return;
    // The report of the day comes first, once in the morning and once in the evening. Not over the work: then the bubble.
    const typing = /^(?:INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || !!openOrder() || !!document.querySelector('.fixed.inset-0');
    if (storyWaits() && !typing) { giveStory(); return; }
    const came = !greeted;
    if (!came && Date.now() - read(HELLO_KEY, 0) < HELLO_EVERY) return;
    const items = news().filter(i => !i.id.startsWith('advice:')); // by himself only about what is important
    if (!came && !items.length) return;
    greeted = true; write(HELLO_KEY, Date.now());
    const hour = new Date().getHours(), hi = hour < 5 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер';
    if (items.length) { tellTop(items, came ? `${hi}! Самое важное на сегодня` : 'Напоминаю важное'); return; }
    const calm = report.day.remind.length ? `Важного на сегодня нет. Ближайшее напоминание. ${report.day.remind[0].client}: ${report.day.remind[0].text}` : 'Важного на сегодня нет, всё под контролем';
    setHello(`${hi}! ${calm}`);
    helloAloud([{ text: `Гав! ${hi}!` }, { text: sayCodes(phrasesOf(calm).join(' ')) }]);
  }, [report, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // While the user works: what is important he repeats aloud every half an hour until it is discussed; of the rest
  // he only reminds with a quiet note that leaves by itself.
  const remindNow = useRef(() => {});
  remindNow.current = () => {
    if (busy || !report || open || resting || hello || talking || !greeted || document.visibilityState !== 'visible') return;
    if (/^(?:INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || openOrder() || document.querySelector('.fixed.inset-0')) return;
    const since = Date.now() - read(HELLO_KEY, 0), items = news();
    if (items.length && since > HELLO_EVERY) {
      write(HELLO_KEY, Date.now()); tellTop(items, 'Напоминаю важное');
    } else if (since > QUIET_AFTER && Date.now() - read(QUIET_KEY, 0) > QUIET_EVERY && others.length) {
      const n = read<number>('rt_dog_quiet_n', 0), x = others[n % others.length];
      write(QUIET_KEY, Date.now()); write('rt_dog_quiet_n', n + 1);
      setHello(`Кстати, ${x.client}: ${x.text}`); clearTimeout(quietOff.current); quietOff.current = setTimeout(() => setHello(null), 25000);
    }
  };
  const quietOff = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { const t = setInterval(() => remindNow.current(), 30000); return () => { clearInterval(t); clearTimeout(quietOff.current); }; }, []);
  function tellTop(items: ReviewItem[], start: string) {
    clearTimeout(quietOff.current);
    const top = items.slice(0, 3), more = items.length - top.length;
    setHello(`${start}:\n${top.map(i => `• ${i.client}: ${i.text}`).join('\n')}${more ? `\nИ ещё ${more}` : ''}`);
    helloAloud([{ text: `Гав! ${start}.` }, ...top.map(i => ({ text: `${sayCode(i.client)}. ${sayCodes(phrasesOf(i.text).join(' '))}` })), ...(more ? [{ text: `И ещё ${more}.` }] : []), { text: byName ? 'Скажите: Джорджик, рассказывай. И разберём по порядку.' : 'Нажмите на меня, и разберём по порядку.' }]);
  }
  /** Aloud at once, or after the first tap when the browser does not allow it earlier. */
  function helloAloud(words: Phrase[]) {
    if (!voice || !canSpeak()) return;
    if (navigator.userActivation?.hasBeenActive) { say(words, true); return; }
    const go = () => { off(); if (!openNow.current) say(words, true); };
    const off = () => { document.removeEventListener('pointerup', go); document.removeEventListener('keydown', go); };
    document.addEventListener('pointerup', go); document.addEventListener('keydown', go);
    helloOff.current = off;
  }
  const openNow = useRef(false);
  openNow.current = open;
  const helloOff = useRef<(() => void) | null>(null);
  useEffect(() => () => helloOff.current?.(), []);
  useEffect(() => { if (open) { warmRows(owner); setHello(null); } }, [open, owner]);
  // «Чат» in an order.
  const orderChat = useCallback((o: OrderRef) => { setFolded(false); hush(); helloOff.current?.(); setStory1(s => ({ ...s, n: 0 })); setHello(null); setResting(false); setCalled(c => ({ ...c, n: 0 })); setReview({ n: 0, items: [] }); setChats(false); setOffers(false); setHistory(false); setOrder({ id: o.id, client: o.client, number: o.number, confirmed: o.confirmed, archived: o.archived }); setBrief(true); setOpen(true); }, [hush, setResting]);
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
  function openReport() {
    setFolded(false);
    helloOff.current?.();
    setResting(false); setOrder(null);
    setOpen(true);
    // Phones allow the voice only when it begins right on the tap.
    if (report || failed) { if (voice && news().length) say([{ text: 'Гав!' }], true); startReview(); return; }
    recheck();
  }
  // The first words are said right on the tap: phones allow the voice only after that.
  function recheck() {
    tellAfter.current = true;
    if (voice) say([{ text: 'Гав! Сейчас всё проверю.' }]);
    void check();
  }
  function rest() {
    setResting(true); write(HELLO_KEY, Date.now());
    if (voice) { setOpen(false); hush(); say([{ text: byName ? 'Иду спать. Скажите: Джорджик, проснись.' : 'Иду спать. Нажмите на меня, когда буду нужен.' }], true); }
    close(true);
  }
  function close(speaking = false) { helloOff.current?.(); setStory1(s => ({ ...s, n: 0 })); tellAfter.current = false; setOpen(false); setBrief(false); setCalled(c => ({ ...c, n: 0 })); setTalkBusy(''); setByVoice(false); setChats(false); setOffers(false); setHistory(false); setTalk(t => ({ n: t.n + 1, on: false, talk: null })); setWide(false); setOrder(null); setReview({ n: 0, items: [] }); if (!speaking) hush(); }
  function toggleVoice() {
    const on = !voice;
    setVoice(on); write(VOICE_KEY, on);
    if (!on) hush(); else if (busy) { tellAfter.current = true; say([{ text: 'Гав!' }]); } else say(story());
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
  const canStroll = !open && !hello && !bubbleOn && !resting && !busy && !talking && !carried && visible;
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

  const dayRows: [string, DayReport['done'], string][] = report ? [['Напоминания', report.day.remind, 'На ближайшие 7 дней нет'], ['Сделано сегодня', report.day.done, 'Пока ничего не отмечено']] : [];

  const group = ([label, list]: [string, Finding[]]) => list.length > 0 && (
                <section key={label}>
                  <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">{label} <span className="font-normal text-zinc-400">{list.length}</span></h3>
                  {list.map(f => (
                    <div key={f.id} data-reading={reading === f.id ? '' : undefined} className={`flex items-center transition-colors ${reading === f.id ? 'bg-accent-50' : 'hover:bg-zinc-50'}`}>
                      <button onClick={() => { if (f.target) { close(); onOpen(f.target); } }} disabled={!f.target} className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-4 text-left disabled:cursor-default">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${f.level === 'urgent' ? 'bg-red-500' : 'bg-amber-400'}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-medium text-zinc-900">{f.client}</span>
                          <span className="block text-[12.5px] text-zinc-500">{f.text}</span>
                          {f.todo && <span className="block text-[12.5px] text-accent-600">{f.todo}</span>}
                        </span>
                        {f.target && <ChevronRight size={14} className="shrink-0 text-zinc-300" />}
                      </button>
                      <button onClick={() => { hide([...hidden, f.id]); learn(heardHidden(learned, f.id)); }} title="Больше не показывать" aria-label={`Скрыть: ${f.client}`} className="mx-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-zinc-100 hover:text-zinc-600"><X size={13} /></button>
                    </div>
                  ))}
                </section>
              );
  const aloud = (t: string, whole = false): Phrase[] => phrasesOf(t, whole ? 60 : 5).map(x => ({ text: sayCodes(x) }));

  const chatty = talk.on && !order && !chats && !offers && !history;
  const doing: DogState = held !== null ? 'listen' : carried ? 'carry' : talking ? 'talk' : talkBusy || (busy ? 'check' : resting ? 'sleep' : 'idle');
  const bubble = held !== null ? held || 'Слушаю…' : miss;
  const mood = resting ? 'calm' : alarm && (failed || count) ? 'alarm' : report && !count ? 'happy' : 'calm';

  return (
    <>
      {!open && bubble && <div style={{ right: at.right, bottom: at.bottom + 94 }} className={`fixed z-[150] max-w-[260px] rounded-2xl px-3 py-2 text-[13px] font-medium shadow-[0_8px_24px_rgb(0_0_0_/_0.12)] ${held !== null ? 'bg-accent-600 text-white' : 'border border-black/[0.08] bg-white text-zinc-700'}`}>{bubble}</div>}
      {!open && !bubble && deaf && <button type="button" onClick={() => setDeaf(false)} style={{ right: at.right, bottom: at.bottom + 94 }} className="fixed z-[35] w-[210px] rounded-2xl border border-black/[0.08] bg-white px-3 py-2 text-left text-[12.5px] text-zinc-700 shadow-[0_8px_24px_rgb(0_0_0_/_0.12)]">Не слышу вас: микрофон здесь закрыт. Откройте сайт в Chrome и разрешите микрофон</button>}
      {!open && heard && <div style={{ right: at.right, bottom: at.bottom + 94 }} className="fixed z-[150] rounded-2xl bg-accent-600 px-3 py-2 text-[13px] font-medium text-white shadow-[0_8px_24px_rgb(0_0_0_/_0.12)]">Я тут!</div>}
      {!open && !deaf && !bubble && hello && !resting && !heard && (
        <div style={{ right: at.right, bottom: at.bottom + 94 }} className="fixed z-[35] w-[240px] rounded-2xl border border-black/[0.08] bg-white px-3 py-2.5 text-[12.5px] text-zinc-700 shadow-[0_8px_24px_rgb(0_0_0_/_0.12)]">
          <p className="max-h-[40vh] overflow-y-auto whitespace-pre-line">{hello}</p>
          <div className="mt-2 flex gap-1.5">
            <button type="button" onClick={openReport} className="h-7 rounded-full bg-accent-600 px-3 text-[12px] font-medium text-white hover:bg-accent-700">Разобрать</button>
            <button type="button" onClick={() => { helloOff.current?.(); setHello(null); hush(); }} className="h-7 rounded-full bg-zinc-100 px-3 text-[12px] font-medium text-zinc-600 hover:bg-zinc-200">Позже</button>
          </div>
        </div>
      )}
      {!open && <button
        ref={dog}
        type="button"
        aria-label={`Джорджик: отчёт${count ? `, осталось обсудить ${count}` : ''}`}
        title={resting ? 'Джорджик спит. Нажмите, чтобы разбудить' : canHear ? 'Джорджик. Зажмите его или клавишу Option (Alt) и говорите. Можно перетащить' : 'Джорджик. Его можно перетащить'}
        onContextMenu={e => e.preventDefault()}
        style={{ right: home.right, bottom: home.bottom, transform: `translateX(${home.right - at.right}px)`, transition: stroll.dir ? `transform ${stroll.ms}ms linear` : undefined, touchAction: 'none', WebkitTouchCallout: 'none' }}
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
        className="fixed z-[35] h-[88px] w-[88px] cursor-pointer select-none outline-none focus-visible:rounded-2xl focus-visible:ring-2 focus-visible:ring-accent-500"
      >
        <span className="relative block h-full w-full">
          <DogFace mood={mood} state={doing} walk={stroll.dir} plays={!hello && !bubble && !deaf && !stroll.dir} className="h-full w-full" />
          {count > 0 && !busy && !resting && held === null && <span className={`absolute -right-0.5 top-0 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold text-white ring-2 ring-white ${alarm ? 'bg-red-500' : 'bg-amber-500'}`}>{count > 99 ? '99+' : count}</span>}
        </span>
      </button>}

      {open && (
        <div ref={box} data-wide={wide && !folded ? '1' : undefined} role="dialog" aria-label="Джорджик" className={`fixed z-[150] flex flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-[0_12px_40px_rgb(0_0_0_/_0.16)] ${wide && !folded ? 'inset-1.5 sm:inset-3' : 'bottom-3 left-2 right-2 max-h-[85vh] sm:left-auto sm:right-5'} ${wide && !folded ? '' : folded ? 'sm:w-[340px]' : order || chatty ? 'h-[85vh] sm:h-[75vh] sm:w-[560px]' : 'sm:w-[400px]'}`}>
          <div {...dragBox} title="Перетащите, чтобы переместить" style={{ touchAction: 'none' }} className={`relative flex shrink-0 cursor-move select-none items-center gap-1 bg-gradient-to-b from-accent-50 to-white pl-2 pr-3 ${folded ? 'py-1' : 'border-b border-zinc-100 py-2'}`}>
            <button type="button" onPointerDown={e => { if (!e.button) { e.currentTarget.setPointerCapture(e.pointerId); pressDown(); } }} onPointerUp={pressUp} onPointerCancel={pressUp} onContextMenu={e => e.preventDefault()} onClick={() => { const skip = press.current.held; press.current.held = false; if (!skip) setPet(n => n + 1); }} title={canHear ? 'Погладить. Зажмите и говорите' : 'Погладить'} aria-label="Погладить собачку" style={{ touchAction: 'none', WebkitTouchCallout: 'none' }} className={`select-none ${folded ? 'h-12 w-12' : 'h-[84px] w-[84px]'} shrink-0 outline-none focus-visible:rounded-2xl focus-visible:ring-2 focus-visible:ring-accent-500`}>
              <DogFace mood={mood} state={doing} pet={pet} className="h-full w-full" />
            </button>
            <div className="min-w-0 flex-1">
              <p className={`font-medium text-accent-600 ${folded ? 'text-[12px]' : 'pb-1.5 text-[13px] leading-6'}`}>{folded ? (talking ? 'Говорю…' : held !== null || talkBusy === 'listen' ? 'Слушаю…' : talkBusy ? 'Думаю…' : 'Джорджик') : 'Джорджик'}</p>
              <p className={`font-semibold text-zinc-900 ${folded ? 'truncate text-[13px]' : 'text-[15px]'}`}>
                {chats ? (memory ? 'Память' : 'Чаты заказов') : offers ? 'Предложения для клиентов' : history ? 'История чатов' : chatty ? talk.talk?.title ?? 'Новый чат' : order ? chatTitle(order) : failed ? 'Не смог проверить' : !report ? 'Проверяю…' : count ? `Важных дел: ${count}` : shown.length ? 'Важного нет' : 'Всё в порядке'}
              </p>
              {!folded && (order || chats || offers || history || chatty) && <button type="button" onClick={() => { hush(); setCalled(c => ({ ...c, n: 0 })); setOrder(null); setChats(false); setOffers(false); setHistory(false); setStory1(s => ({ ...s, n: 0 })); setTalk(t => ({ n: t.n + 1, on: false, talk: null })); }} className="flex items-center gap-1 text-[12.5px] font-medium text-accent-600"><ArrowLeft size={12} />Общий разговор</button>}
              {!folded && order && !wide && <button type="button" onClick={() => { setPane('board'); setWide(true); }} className="mt-1 flex items-center gap-1 text-[12.5px] font-medium text-accent-600"><Maximize2 size={12} />Расчёты на весь экран</button>}
              <p className={`text-[12px] text-zinc-400 ${folded ? 'hidden' : ''}`}>
                {chats || offers || history || chatty ? '' : order ? (order.archived ? 'Заказ в архиве' : '') : failed ? 'База не ответила. Проверьте интернет и повторите' : busy ? 'Обхожу сайт…' : report ? `Проверено в ${report.at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : ''}
              </p>
              {!folded && !order && !chats && !offers && !history && !chatty && !voiceNote && voice && !talking && !busy && (report || failed) && canSpeak() && <button onClick={() => say(story())} className="mt-1 text-left text-[12.5px] font-medium text-accent-600">Рассказать голосом</button>}
            </div>
            <div className={folded ? 'contents' : 'absolute right-1.5 top-1.5 flex'}>
            {folded && talking && <button onClick={() => hush()} className="h-8 rounded-full bg-zinc-100 px-3 text-[12.5px] font-medium text-zinc-700 hover:bg-zinc-200">Стоп</button>}
            {!folded && canHear && <button onClick={toggleName} title={byName ? 'Отзывается на имя «Джорджик». Микрофон включён, пока сайт открыт' : 'Отзываться на имя «Джорджик»'} aria-label="Отзываться на имя" aria-pressed={byName} className={`flex h-8 w-8 items-center justify-center rounded-full hover:bg-zinc-100 ${byName ? 'text-accent-600' : 'text-zinc-400'}`}>{byName ? <Ear size={16} /> : <EarOff size={16} />}</button>}
            {!folded && canSpeak() && <button onClick={toggleVoice} title={voice ? 'Выключить голос' : 'Включить голос'} aria-label={voice ? 'Выключить голос' : 'Включить голос'} className={`flex h-8 w-8 items-center justify-center rounded-full hover:bg-zinc-100 ${voice ? 'text-accent-600' : 'text-zinc-400'}`}>{voice ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>}
            {!folded && <button onClick={recheck} disabled={busy} title="Проверить ещё раз" className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 disabled:opacity-50"><RefreshCw size={15} className={busy ? 'animate-spin' : ''} /></button>}
            {!folded && <button onClick={() => { setPane('board'); setWide(w => !w); }} title={wide ? 'Обычный размер' : 'На весь экран'} aria-label={wide ? 'Обычный размер' : 'На весь экран'} className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100">{wide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>}
            <button onClick={() => setFolded(f => !f)} title={folded ? 'Развернуть' : 'Свернуть. Джорджик продолжит говорить'} aria-label={folded ? 'Развернуть' : 'Свернуть'} className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100">{folded ? <ChevronUp size={17} /> : <Minus size={16} />}</button>
            <button onClick={() => close()} title="Закрыть" className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100"><X size={15} /></button>
            </div>
          </div>

          <div className={folded ? 'hidden' : 'contents'}>
          {(voiceNote || miss) && <p className="shrink-0 px-4 pt-2 text-[12.5px] text-red-500">{voiceNote || miss}</p>}
          {!order && !chats && !offers && !history && !chatty && brief && report && !failed && <button onClick={() => setBrief(false)} className="shrink-0 px-4 py-2 text-left text-[12.5px] font-medium text-accent-600">Показать отчёт</button>}
          {!order && !chats && !offers && !history && !chatty && !brief && report && !failed && (
            <div ref={list} className="min-h-[140px] flex-1 overflow-y-auto pb-2">
              {report.daily && (
                <section>
                  <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">Советы ИИ <span className="font-normal text-zinc-400">{report.dailyDay.slice(8, 10)}.{report.dailyDay.slice(5, 7)}</span></h3>
                  <p className="px-4 pb-1 text-[13px] text-zinc-700">{report.daily.summary}</p>
                  {report.daily.advice.map((a, i) => (
                    <button key={i} data-reading={reading === `advice:${i}` ? '' : undefined} disabled={!a.target} onClick={() => { if (a.target) { close(); onOpen(a.target); } }}
                      className={`flex w-full items-center gap-2.5 px-4 py-2 text-left transition-colors disabled:cursor-default ${reading === `advice:${i}` ? 'bg-accent-50' : 'hover:bg-zinc-50'}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-medium text-zinc-900">{a.client || 'Общее'} <span className="text-[11.5px] font-normal text-zinc-400">{a.when === 'today' ? 'сегодня' : 'на неделе'}</span></span>
                        <span className="block text-[12.5px] text-zinc-500">{a.text}</span>
                      </span>
                      {a.target && <ChevronRight size={14} className="shrink-0 text-zinc-300" />}
                    </button>
                  ))}
                </section>
              )}
              {askKind && (
                <div className="mx-3 mt-3 rounded-xl bg-accent-50 px-3 py-2.5 text-[13px] text-zinc-800">
                  <p>Вы уже несколько раз скрыли: «{kindName(askKind)}». Больше об этом не говорить?</p>
                  <div className="mt-2 flex gap-1.5">
                    <button type="button" onClick={() => learn({ ...learned, muted: [...learned.muted, askKind] })} className="h-8 rounded-full bg-accent-600 px-3 text-[12.5px] font-medium text-white hover:bg-accent-700">Не говорить</button>
                    <button type="button" onClick={() => learn({ ...learned, no: { ...learned.no, [askKind]: learned.n[askKind] } })} className="h-8 rounded-full bg-white px-3 text-[12.5px] font-medium text-zinc-700 hover:bg-zinc-100">Говорить</button>
                  </div>
                </div>
              )}
              {report.ideas.length > 0 && <>
                <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">Идеи недели</h3>
                {report.ideas.map(x => <p key={x} className="px-4 py-1 text-[12.5px] text-zinc-600">{x}</p>)}
              </>}
              {count > 0 && <button type="button" onClick={() => markAll(news().flatMap(i => i.id.split('\n')))} className="px-4 pt-2 text-left text-[12.5px] font-medium text-accent-600">Важное обсудили, убрать число {count}</button>}
              {group(groups[0])}
              {dayRows.map(([label, rows, none]) => (
                <section key={label}>
                  <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">{label} {rows.length > 0 && <span className="font-normal text-zinc-400">{rows.length}</span>}</h3>
                  {!rows.length && <p className="px-4 pb-1 text-[12.5px] text-zinc-400">{none}</p>}
                  {rows.map(r => (
                    <button key={r.id} data-reading={reading === r.id ? '' : undefined} disabled={!r.target} onClick={() => { if (r.target) { close(); onOpen(r.target); } }}
                      className={`flex w-full items-center gap-2.5 px-4 py-1.5 text-left transition-colors disabled:cursor-default ${reading === r.id ? 'bg-accent-50' : 'hover:bg-zinc-50'}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium text-zinc-900">{r.client}</span>
                        <span className="block text-[12.5px] text-zinc-500">{r.text}</span>
                      </span>
                      {r.target && <ChevronRight size={14} className="shrink-0 text-zinc-300" />}
                    </button>
                  ))}
                </section>
              ))}
              {group(groups[1])}
              {all.length > shown.length && (
                <button onClick={() => { hide(hidden.filter(id => !all.some(f => f.id === id))); learn(NOTHING); }} className="px-4 py-2 text-[12.5px] font-medium text-accent-600">Вернуть скрытые: {all.length - shown.length}</button>
              )}
              <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">Сайт</h3>
              {report.site.map(s => (
                <p key={s.label} className="flex items-center gap-2.5 px-4 py-1 text-[13px] text-zinc-700">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${s.ok === null ? 'bg-zinc-300' : s.ok ? 'bg-emerald-500' : 'bg-red-500'}`} />{s.label}
                  <span className="ml-auto text-right text-[12.5px] text-zinc-400">{s.text}</span>
                </p>
              ))}
              <h3 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-zinc-500">За 7 дней</h3>
              <p className="px-4 pb-1 text-[13px] text-zinc-700">
                Новых запросов {report.week.requests}, заказов {report.week.orders}. Подтверждено {report.week.confirmed}, оплачено {report.week.paid}, доставлено {report.week.delivered}.
              </p>
            </div>
          )}
          {!order && !chats && !offers && !history && (
            <div className="flex shrink-0 flex-wrap gap-x-4 border-t border-zinc-100 px-4 py-1 text-[13px] font-medium text-accent-600">
              <button type="button" onClick={() => showTalk()} className="flex items-center gap-1.5 py-1.5 hover:underline"><Plus size={14} />Новый чат</button>
              {!chatty && <>
              <button type="button" onClick={() => showChats()} className="flex items-center gap-1.5 py-1.5 hover:underline"><MessageCircle size={14} />Чаты заказов</button>
              <button type="button" onClick={() => showChats(true)} className="flex items-center gap-1.5 py-1.5 hover:underline"><Brain size={14} />Память</button>
              <button type="button" onClick={showOffers} className="flex items-center gap-1.5 py-1.5 hover:underline"><FileSpreadsheet size={14} />Предложения для клиентов</button>
              <button type="button" onClick={() => callHim('Дай идеи, как упростить работу', false, true)} className="flex items-center gap-1.5 py-1.5 hover:underline"><Lightbulb size={14} />Идеи</button>
              </>}
              <button type="button" onClick={showHistory} className="py-1.5 text-[11.5px] font-normal text-zinc-400 hover:underline">История чатов</button>
            </div>
          )}
          {wide && order && (
            <div className="flex shrink-0 gap-1.5 px-3 pt-2 lg:hidden">{(['board', 'chat'] as const).map(p => <button key={p} type="button" onClick={() => setPane(p)} aria-pressed={pane === p} className={`h-8 flex-1 rounded-full text-[13px] font-medium ${pane === p ? 'bg-accent-600 text-white' : 'bg-zinc-100 text-zinc-600'}`}>{p === 'board' ? 'Расчёты' : 'Чат'}</button>)}</div>
          )}
          {chats ? <DogChats key={String(memory)} memory={memory} voice={{ talking, onHush: hush, onBusy: setTalkBusy, onSay: (t, done) => { if (voice) say(aloud(t, true), false, done); else done?.(); } }} owner={owner} onPick={o => { orderChat(o); onGo({ section: 'order', focus: o.id, confirmed: o.confirmed }); }} /> : offers ? <DogOffers owner={owner} /> : history ? <DogHistory owner={owner} onPick={showTalk} /> : (
          <div className={wide ? 'flex min-h-0 flex-1' : 'contents'}>
          {wide && order && <div className={`min-w-0 flex-1 overflow-auto lg:block ${pane === 'board' ? '' : 'hidden'}`}><OrderBoard key={order.id} id={order.id} owner={owner} tick={`${talkBusy}|${called.n}`} onAsk={t => { setPane('chat'); hush(); callHim(t, false, true); }} /></div>}
          <div className={!wide ? 'contents' : order ? `min-h-0 w-full flex-col border-zinc-100 lg:flex lg:w-[420px] lg:shrink-0 lg:border-l ${pane === 'chat' ? 'flex' : 'hidden'}` : 'mx-auto flex min-h-0 w-full max-w-[900px] flex-col'}>
          <DogTalk wide={wide} held={held} others={others.length} onOffers={showOffers} onWide={on => { setPane('board'); setFolded(false); setWide(on); }} folded={folded} onChats={showChats} story={story1} talk={talk.talk} chatty={chatty} onNewTalk={() => showTalk()} onHistory={showHistory} key={order?.id ?? `all${talk.n}`} order={order} review={review} onReviewed={markTold} onReview={rest => startReview(false, rest)} onRest={rest} onClose={() => close()} onChat={() => { const o = openOrder(); if (o) orderChat(o); return !!o; }} owner={owner} onGo={onGo} onShow={onShow} onTalk={spoken => { setBrief(true); if (spoken) setByVoice(true); }} talking={talking} onBusy={setTalkBusy} onHush={hush} called={called} onSay={(t, done, whole) => { if (voice) say(aloud(t, whole), false, done); else done?.(); }} onRead={t => say(aloud(t))} onOpen={t => { close(); onOpen(t); }} />
          </div>
          </div>
          )}
          </div>
        </div>
      )}
    </>
  );
}
