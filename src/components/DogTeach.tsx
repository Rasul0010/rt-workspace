import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Mic, Square } from 'lucide-react';
import { canHear, hearOnce } from '../lib/dogEars';
import { clientCodes } from '../lib/dogLocal';
import { remember } from '../lib/dogMemory';
import { agrees, denies, understand, type Understood } from '../lib/dogTeach';
import { askRu, toEn } from '../lib/dogEn';

// «Память»: explain something by voice or in writing. He says how he understood it; it is kept only after «Запомнить».
interface Line { role: 'user' | 'assistant'; text: string }
export interface TeachVoice { onSay: (text: string, done?: () => void) => void; onHush: () => boolean; onBusy: (doing: '' | 'listen' | 'think') => void; talking: boolean }
export default function DogTeach({ owner, voice, onSaved }: { owner: string; voice: TeachVoice; onSaved: () => void }) {
  const [lines, setLinesState] = useState<Line[]>([]);
  const all = useRef<Line[]>([]);
  const add = (l: Line) => { all.current = [...all.current, l]; setLinesState(all.current); };
  const [text, setText] = useState('');
  const [doing, setDoing] = useState<'' | 'listen' | 'think'>('');
  const [note, setNote] = useState('');
  const [rule, setRuleState] = useState<Understood | null>(null); // waits for «Запомнить»
  const ruleNow = useRef<Understood | null>(null);
  const setRule = (r: Understood | null) => { ruleNow.current = r; setRuleState(r); };
  const mic = useRef<ReturnType<typeof hearOnce> | null>(null);
  const alive = useRef(true), working = useRef(false);
  const now = useRef(voice);
  now.current = voice;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { now.current.onBusy(doing); }, [doing]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [lines, doing]);
  useEffect(() => {
    alive.current = true;
    const quiet = () => { if (document.visibilityState === 'hidden') drop(); };
    document.addEventListener('visibilitychange', quiet);
    return () => { alive.current = false; mic.current?.abort(); mic.current = null; now.current.onBusy(''); document.removeEventListener('visibilitychange', quiet); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function drop() { mic.current?.abort(); mic.current = null; if (!working.current) setDoing(''); }
  const answer = (t: string, spoken: boolean, more = true) => { add({ role: 'assistant', text: t }); now.current.onSay(t, spoken && more ? () => listen(true) : undefined); };

  /** An explanation has pauses, so he waits longer than in the talk. */
  function listen(auto = false) {
    if (!canHear || !alive.current || mic.current || working.current || document.visibilityState === 'hidden') return;
    if (now.current.onHush()) { setTimeout(() => listen(auto), 250); return; }
    setNote('');
    try {
      mic.current = hearOnce(setText, (heard, error) => {
        mic.current = null;
        if (!alive.current) return;
        setDoing('');
        if (heard) { void send(heard, true); return; }
        if (error === 'aborted' || (auto && (error === 'no-speech' || !error))) return;
        setNote(error === 'not-allowed' || error === 'service-not-allowed' ? 'Нет доступа к микрофону. Нажмите микрофон на клавиатуре' : !error || error === 'no-speech' ? 'Не расслышал. Скажите ещё раз' : 'Диктовка здесь не работает. Нажмите микрофон на клавиатуре');
      }, 3000);
      setDoing('listen');
    } catch { mic.current = null; setNote('Диктовка здесь не работает. Нажмите микрофон на клавиатуре'); }
  }
  async function save(spoken: boolean) {
    const r = ruleNow.current;
    if (!r?.rule || working.current) return;
    drop(); now.current.onHush();
    working.current = true; setDoing('think'); setNote('');
    try {
      const said = await remember({ do: 'save', text: [r.title, r.rule].filter(Boolean).join('\n') }, owner, await clientCodes(owner));
      if (!alive.current) return;
      setRule(null); all.current = []; setText('');
      answer(said, spoken, false);
      onSaved();
    } catch (e) { if (alive.current) setNote((e as Error).message); }
    finally { working.current = false; if (alive.current) setDoing(''); }
  }
  async function send(value: string, spoken = false) {
    const t = value.trim().slice(0, 1500);
    if (!t || working.current) return;
    now.current.onHush();
    if (ruleNow.current?.rule && agrees(askRu(t))) { setText(''); await save(spoken); return; }
    const before = all.current.filter((l, i) => i || l.role === 'user'); // «Запомнил…» of the last rule is not a part of this one
    if (all.current.length && !before.length) all.current = [];
    add({ role: 'user', text: toEn(t) }); setText(''); setNote('');
    if (ruleNow.current && denies(askRu(t))) { answer('Объясните ещё раз, что не так.', spoken); return; }
    working.current = true; setDoing('think'); setRule(null);
    let r: Understood;
    try { r = await understand(t, before); } catch { r = { title: '', rule: [...before.filter(l => l.role === 'user').map(l => l.text), t].join('. ').slice(0, 600), ask: '', plain: true }; }
    working.current = false;
    if (!alive.current) return;
    setDoing(''); setRule(r);
    const dot = r.rule.replace(/[.\s]+$/, '');
    answer([r.rule && (r.plain ? `Сейчас думаю без интернета, запишу вашими словами: ${dot}.` : `Понял так: ${dot}.`), r.ask || 'Верно? Запомнить?'].filter(Boolean).join('\n'), spoken);
  }
  const listening = doing === 'listen', busy = doing === 'think';
  return (
    <div className="flex max-h-[60%] shrink-0 flex-col border-t border-zinc-100">
      {(lines.length > 0 || busy) && (
        <div className="min-h-0 space-y-2 overflow-y-auto px-4 pt-3">
          {lines.map((l, i) => <p key={i} className={`w-fit max-w-[88%] whitespace-pre-line break-words text-[15px] leading-[1.4] ${l.role === 'user' ? 'ml-auto rounded-[20px] bg-accent-600 px-3.5 py-2 text-white' : 'text-zinc-900'}`}>{l.role === 'user' ? l.text : toEn(l.text)}</p>)}
          {busy && <p role="status" aria-label="Думаю…" className="dog-dots"><i /><i /><i /></p>}
          <div ref={end} />
        </div>
      )}
      {rule?.rule && !busy && (
        <div className="flex shrink-0 gap-1.5 px-4 pt-2">
          <button type="button" onClick={() => void save(false)} className="h-9 rounded-full bg-accent-600 px-4 text-[14px] font-medium text-white transition active:scale-[0.97] hover:bg-accent-700">Запомнить</button>
          <button type="button" onClick={() => { drop(); now.current.onHush(); void send('Не так'); }} className="h-9 rounded-full bg-accent-50 px-4 text-[14px] font-medium text-accent-600 transition active:scale-[0.97] hover:bg-accent-100">Не так</button>
        </div>
      )}
      {note && <p className="shrink-0 px-4 pt-2 text-[12.5px] text-zinc-500">{toEn(note)}</p>}
      <form onSubmit={e => { e.preventDefault(); void send(text); }} className="flex shrink-0 items-center gap-2 px-3 pb-3 pt-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 rounded-full border border-black/[0.12] bg-white pr-1 transition-colors focus-within:border-black/[0.22]">
        <input value={text} onChange={e => setText(e.target.value)} onFocus={() => { if (mic.current) drop(); }} maxLength={1500} aria-label="Объяснить Джорджику" placeholder={listening ? 'Слушаю…' : 'Что запомнить?'}
          className="h-9 min-w-0 flex-1 bg-transparent pl-4 pr-2 text-[16px] text-zinc-900 outline-none placeholder:text-zinc-400 sm:text-[15px]" />
        {canHear && (listening || voice.talking || !text.trim()) && <button type="button" onClick={() => { if (listening) mic.current?.stop(); else listen(); }} disabled={busy} title={listening ? 'Закончить' : voice.talking ? 'Стоп, слушай' : 'Объяснить голосом'} aria-label={listening ? 'Закончить' : voice.talking ? 'Стоп, слушай' : 'Объяснить голосом'}
          className={`flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-50 ${listening ? 'animate-pulse bg-red-500 text-white' : 'px-1 text-zinc-500 hover:text-accent-600'}`}>{listening ? <Square size={11} fill="currentColor" /> : voice.talking ? <span className="text-[11px] font-semibold">Стоп</span> : <Mic size={17} />}</button>}
        {(!!text.trim() || !canHear) && !listening && <button type="submit" disabled={busy || !text.trim()} title="Отправить" aria-label="Отправить" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-600 text-white transition active:scale-95 hover:bg-accent-700 disabled:opacity-40"><ArrowUp size={17} strokeWidth={2.5} /></button>}
        </div>
      </form>
    </div>
  );
}
