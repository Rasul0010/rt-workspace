import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Mic, Square, Volume2 } from 'lucide-react';
import { askDog, describe, perform, placeOf, targetOf, type ChatLine, type DogAction, type Place } from '../lib/dogActions';
import { canHear, hearOnce } from '../lib/dogEars';
import type { Target } from '../lib/watchdog';
import { blocks } from '../lib/dogText';
import { canSpeak } from '../lib/dogVoice';

// Talk with Джорджик, by voice or text. What he understood is shown as cards, done after «Сделать»
// or a spoken «да». After a spoken question he answers aloud and listens again.

type Card = DogAction & { state: 'new' | 'busy' | 'done' | 'error'; note: string; /** result not shown yet, to not lose an unfinished form */ place?: Place | null };
type Line = ChatLine & { cards?: Card[] };
const YES = /^(?:ну\s+)?(?:да|ага|сделай|делай|давай|хорошо|ок|окей|подтверждаю|верно|правильно)(?:[\s,.!]+(?:да|сделай|делай|давай|хорошо|верно|вс[её]|пожалуйста|джордж\S*))*[\s.!]*$/i;
const NO = /^(?:нет|не надо|не нужно|отмена|отмени)(?:[\s,.!]+(?:не надо|не нужно|спасибо|джордж\S*))*[\s.!]*$/i;
// «Стоп» = be silent and listen; words after it are the next task.
const STOP = /^(?:джордж\S*[\s,]+)?(?:(?:стоп|стой|подожди|погоди|хватит|остановись|тихо|замолчи)(?![а-яё])[\s,.!]*)+/i;
const BYE = /^(?:вс[её][\s,]+)?(?:спасибо|пока|до свидания|свободен)(?:[\s,.!]+(?:спасибо|пока|джордж\S*|вс[её]))*[\s.!]*$/i;

interface Props {
  owner: string;
  /** say aloud, then call done (at once when the voice is off) */
  onSay: (text: string, done?: () => void) => void;
  /** say aloud on a tap, also when the voice is off */
  onRead: (text: string) => void;
  /** silent; true: the microphone was just closed and needs a moment */
  onHush: () => boolean;
  /** he is speaking now */
  talking: boolean;
  /** he listens to a task or thinks */
  onBusy: (on: boolean) => void;
  onOpen: (t: NonNullable<Target>) => void;
  /** shows a section; false = not now, something unfinished is open there (force: go anyway) */
  onGo: (p: Place, force?: boolean) => boolean;
  /** opens without closing the talk; false = as above */
  onShow: (t: NonNullable<Target>) => boolean;
  onTalk: (spoken: boolean) => void;
  /** the name was said, or «стоп» while he spoke: n grows, text is what followed */
  called: { n: number; text: string; stop: boolean };
}

/** One thing under another: heading, then rows with the client on the left and the sum on the right. */
function Answer({ text, onRead }: { text: string; onRead: () => void }) {
  return (
    <div className="text-[14px] text-zinc-800">
      {blocks(text).map((b, i) => b.kind === 'title' ? <p key={i} className={`pb-1 text-[14px] font-semibold text-zinc-900 ${i ? 'pt-3' : ''}`}>{b.text}</p>
        : b.kind === 'text' ? <p key={i} className="py-0.5">{b.text}</p>
          : (
            <div key={i} className="border-t border-zinc-100 py-1.5">
              <p className="flex items-baseline gap-3"><span className="min-w-0 flex-1 break-words font-medium text-zinc-900">{b.name}</span>{b.value && <span className="shrink-0 tabular-nums text-zinc-900">{b.value}</span>}</p>
              {b.sub && <p className="text-[13px] text-zinc-500">{b.sub}</p>}
              {b.todo && <p className="text-[13px] text-accent-600">{b.todo}</p>}
            </div>
          ))}
      {canSpeak() && <button type="button" onClick={onRead} className="mt-1 flex items-center gap-1.5 py-1 text-[12.5px] font-medium text-accent-600"><Volume2 size={14} /> Озвучить</button>}
    </div>
  );
}

export default function DogTalk(props: Props) {
  const { owner, called } = props;
  // Answers come seconds later: always call the newest handlers (the section may have changed meanwhile).
  const now = useRef(props);
  now.current = props;
  const onSay: Props['onSay'] = (t, done) => now.current.onSay(t, done);
  const onHush = () => now.current.onHush();
  const onOpen: Props['onOpen'] = t => now.current.onOpen(t);
  const onGo: Props['onGo'] = (p, force) => now.current.onGo(p, force);
  const onShow: Props['onShow'] = t => now.current.onShow(t);
  const onTalk = (spoken: boolean) => now.current.onTalk(spoken);
  const [lines, setLinesState] = useState<Line[]>([]);
  const all = useRef<Line[]>([]);
  const setLines = (f: (l: Line[]) => Line[]) => { all.current = f(all.current); setLinesState(all.current); };
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState('');
  const mic = useRef<ReturnType<typeof hearOnce> | null>(null);
  const alive = useRef(true);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alive.current = true;
    const quiet = () => { if (document.visibilityState === 'hidden') drop(); };
    document.addEventListener('visibilitychange', quiet);
    return () => { alive.current = false; mic.current?.abort(); mic.current = null; document.removeEventListener('visibilitychange', quiet); };
  }, []);
  useEffect(() => { // The question goes to the top, so a long answer is read from its beginning.
    if (lines.length) (end.current?.parentElement?.querySelector('[data-last]') ?? end.current)?.scrollIntoView({ block: lines.some(l => l.role === 'user') ? 'start' : 'nearest' }); }, [lines, busy]);
  useEffect(() => {
    if (!called.n) return;
    if (called.text) void send(called.text, true);
    else if (called.stop) setTimeout(() => listen(true), 250);
    else { setLines(l => [...l, { role: 'assistant', text: 'Я тут!' }]); onSay('Я тут!', () => listen(true)); }
  }, [called.n]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { now.current.onBusy(listening || busy); }, [listening, busy]);

  function drop() { mic.current?.abort(); mic.current = null; setListening(false); }
  const answer = (t: string, spoken: boolean) => onSay(t, spoken ? () => listen(true) : undefined);

  /** auto: he listens by himself after his answer; silence then just ends the talk. */
  function listen(auto = false) {
    if (!canHear || !alive.current || mic.current || working.current || document.visibilityState === 'hidden') return;
    if (onHush()) { setTimeout(() => listen(auto), 250); return; }
    setNote('');
    try {
      mic.current = hearOnce(setText, (heard, error) => {
        mic.current = null;
        setListening(false);
        if (heard) { void send(heard, true); return; }
        if (error === 'aborted' || (auto && (error === 'no-speech' || !error))) return;
        setNote(error === 'not-allowed' || error === 'service-not-allowed' ? 'Нет доступа к микрофону. Нажмите микрофон на клавиатуре' : !error || error === 'no-speech' ? 'Не расслышал. Скажите ещё раз' : 'Диктовка здесь не работает. Нажмите микрофон на клавиатуре');
      });
      setListening(true);
    } catch { mic.current = null; setNote('Диктовка здесь не работает. Нажмите микрофон на клавиатуре'); }
  }

  async function send(value: string, spoken = false) {
    let task = value.trim().slice(0, 2000);
    if (!task || working.current) return;
    if (STOP.test(task)) {
      onHush();
      task = task.replace(STOP, '').trim();
      if (!task) { setText(''); if (spoken) setTimeout(() => listen(true), 250); return; } // the cards stay: «да» still works
    }
    const history = all.current.map(({ role, text }) => ({ role, text }));
    const lastLine = all.current.length - 1;
    const waiting = (all.current[lastLine]?.cards ?? []).flatMap((c, i) => (c.state === 'new' ? [i] : []));
    setLines(l => [...l, { role: 'user', text: task }]);
    setText(''); setNote('');
    onTalk(spoken);
    const reply = (t: string) => setLines(l => [...l, { role: 'assistant', text: t }]);
    if (waiting.length > 1 && YES.test(task) && /выберите|на какой/i.test(all.current[lastLine].text)) { reply('Нажмите нужный.'); answer('Нажмите нужный.', spoken); return; }
    if (waiting.length && YES.test(task)) {
      const said: string[] = [];
      for (const i of waiting) said.push(await act(lastLine, i, false));
      const t = said.filter(Boolean).join('. ');
      if (t) { reply(t); answer(t, spoken); }
      return;
    }
    if (waiting.length && NO.test(task)) { setLines(l => l.map((x, i) => (i === lastLine ? { ...x, cards: x.cards!.filter(c => c.state !== 'new') } : x))); reply('Хорошо, не делаю.'); answer('Хорошо, не делаю.', spoken); return; }
    if (BYE.test(task)) { reply('Хорошо. Позовите, если что.'); onSay('Хорошо. Позовите, если что.'); return; }
    working.current = true; setBusy(true);
    let said = '';
    try {
      const r = await askDog(task, history, owner);
      setLines(l => [...l, { role: 'assistant', text: r.reply, cards: r.actions.map(a => ({ ...a, state: 'new', note: '' })) }]);
      said = r.reply;
      // He goes to the section by himself; changes wait for «Сделать».
      if (r.actions.length === 1 && targetOf(r.actions[0])) {
        if (onShow(targetOf(r.actions[0])!)) setLines(l => l.map((x, i) => (i === l.length - 1 ? { ...x, cards: [] } : x)));
      } else {
        const place = r.actions.map(placeOf).find(Boolean);
        if (place) onGo(place);
      }
    } catch (e) {
      setLines(l => l.slice(0, -1));
      setText(task); // nothing typed or dictated is lost
      setNote((e as Error).message);
    }
    working.current = false;
    setBusy(false);
    if (said && alive.current) answer(said, spoken);
  }

  /** Does one card; returns what to say. */
  async function act(li: number, ci: number, aloud = true): Promise<string> {
    const card = all.current[li]?.cards?.[ci];
    if (!card || card.state === 'busy' || card.state === 'done') return '';
    const target = targetOf(card);
    if (target) { onOpen(target); return ''; }
    const set = (p: Partial<Card>) => setLines(l => l.map((x, i) => (i === li ? { ...x, cards: x.cards!.map((c, j) => (j === ci ? { ...c, ...p } : c)) } : x)));
    set({ state: 'busy' });
    let said: string;
    try { const r = await perform(card, owner); said = r.said; set({ state: 'done', note: said, place: r.place && !onGo(r.place) ? r.place : null }); } catch (e) { said = (e as Error).message; set({ state: 'error', note: said }); }
    if (aloud) onSay(said);
    return said;
  }

  const onOpenPlace = (li: number, ci: number) => setLines(l => l.map((x, i) => (i === li ? { ...x, cards: x.cards!.map((c, j) => (j === ci ? { ...c, place: null } : c)) } : x)));

  return (
    <div className="flex min-h-0 flex-col border-t border-zinc-100">
      {(lines.length > 0 || busy) && (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pt-3">
          {lines.map((l, li) => (
            <div key={li} data-last={li === lines.map(x => x.role).lastIndexOf('user') ? '' : undefined}>
              {l.role === 'user' ? <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-zinc-100 px-3 py-1.5 text-[13px] text-zinc-800">{l.text}</p> : <Answer text={l.text} onRead={() => { drop(); now.current.onRead(l.text); }} />}
              {l.cards?.map((c, ci) => {
                const d = describe(c);
                return (
                  <div key={ci} className="mt-1.5 flex items-center gap-2 rounded-xl border border-zinc-200 px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[13px] font-medium text-zinc-900">{d.title}</span>
                      <span className="block break-words text-[12px] text-zinc-500">{d.text}</span>
                      {c.note && <span className={`block text-[12px] ${c.state === 'error' ? 'text-red-500' : 'text-emerald-600'}`}>{c.note}</span>}
                    </span>
                    {c.state === 'done' && c.place && <button onClick={() => { onGo(c.place!, true); onOpenPlace(li, ci); }} className="h-8 shrink-0 rounded-full bg-zinc-100 px-3 text-[12.5px] font-medium text-zinc-700 hover:bg-zinc-200">Показать</button>}
                    {c.state !== 'done' && <button onClick={() => { drop(); void act(li, ci); }} disabled={c.state === 'busy'} className="h-8 shrink-0 rounded-full bg-accent-600 px-3 text-[12.5px] font-medium text-white hover:bg-accent-700 disabled:opacity-50">{c.state === 'busy' ? '…' : d.button}</button>}
                  </div>
                );
              })}
            </div>
          ))}
          {busy && <p className="text-[13px] text-zinc-400">Думаю…</p>}
          <div ref={end} />
        </div>
      )}
      {note && <p className="px-4 pt-2 text-[12px] text-red-500">{note}</p>}
      <form onSubmit={e => { e.preventDefault(); void send(text); }} className="flex shrink-0 items-center gap-1.5 p-2.5">
        <input value={text} onChange={e => setText(e.target.value)} onFocus={() => { if (mic.current) drop(); }} maxLength={2000} aria-label="Задание для Джорджика"
          placeholder={listening ? 'Слушаю…' : 'Скажите или напишите'} className="h-10 min-w-0 flex-1 rounded-full bg-zinc-100 px-4 text-[16px] text-zinc-900 outline-none placeholder:text-zinc-400 sm:text-[13.5px]" />
        {canHear && <button type="button" onClick={() => { if (listening) mic.current?.stop(); else listen(); }} disabled={busy} title={listening ? 'Закончить' : props.talking ? 'Стоп, слушай' : 'Сказать голосом'} aria-label={listening ? 'Закончить' : props.talking ? 'Стоп, слушай' : 'Сказать голосом'}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-50 ${listening ? 'animate-pulse bg-red-500 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}>{listening ? <Square size={14} /> : props.talking ? <span className="text-[11px] font-semibold">Стоп</span> : <Mic size={17} />}</button>}
        <button type="submit" disabled={busy || listening || !text.trim()} title="Отправить" aria-label="Отправить" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-600 text-white hover:bg-accent-700 disabled:opacity-40"><ArrowUp size={17} /></button>
      </form>
    </div>
  );
}
