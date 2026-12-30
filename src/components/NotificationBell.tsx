import { useEffect, useRef, useState } from 'react';
import { Bell, Check, RotateCcw, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { FocusKind } from '../lib/focus';

// Bell in the header: «Скоро» — reminders that are set and when they will arrive;
// «Отправлено» — what was already sent to phone / laptop. A click opens that item.
// «Просмотрено» hides an item here and stops its daily repeat (until its date is changed).

interface LogRow { id: number; k: string; kind: string; target: string | null; title: string; body: string; devices: number; sent_at: string }
interface Upcoming { k: string; kind: string; target: string | null; title: string; body: string; due: string; sent_today: boolean }

const SEEN_KEY = 'rt_bell_seen';
const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
const dubaiHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

function whenLabel(u: Upcoming) {
  const today = dubaiToday();
  if (u.sent_today) return 'отправлено сегодня · повтор завтра в 9:00';
  if (u.due > today) return `${dm(u.due)} в 9:00`;
  const h = dubaiHour();
  return h < 9 ? 'сегодня в 9:00' : `сегодня в ${String(h + 1).padStart(2, '0')}:00`;
}
function sentLabel(iso: string) {
  const d = new Date(iso);
  const t = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const same = d.toDateString() === new Date().toDateString();
  return same ? `сегодня ${t}` : `${d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })} ${t}`;
}

export default function NotificationBell({ onOpen, className = '' }: { onOpen: (kind: FocusKind, target: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'soon' | 'sent' | 'seen'>('soon');
  const [log, setLog] = useState<LogRow[]>([]);
  const [soon, setSoon] = useState<Upcoming[]>([]);
  const [viewed, setViewed] = useState<Record<string, string>>({}); // key → when marked «Просмотрено»
  const [error, setError] = useState('');
  const [seen, setSeen] = useState(() => localStorage.getItem(SEEN_KEY) ?? '');
  const box = useRef<HTMLDivElement>(null);

  async function load() {
    const [l, u, v] = await Promise.all([
      supabase.from('push_log').select('id, k, kind, target, title, body, devices, sent_at').order('sent_at', { ascending: false }).limit(200),
      supabase.rpc('push_bell'),
      supabase.rpc('push_seen_list'),
    ]);
    if (l.data) setLog(l.data as LogRow[]);
    if (u.data) setSoon(u.data as Upcoming[]);
    if (v.data) setViewed(Object.fromEntries((v.data as { k: string; seen_at: string }[]).map(r => [r.k, r.seen_at])));
  }
  async function mark(keys: string[], on: boolean) {
    setError('');
    const { error: e } = await supabase.rpc('push_set_seen', { keys, seen: on });
    if (e) setError('Не удалось сохранить, попробуйте ещё раз');
    await load();
  }
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5 * 60 * 1000);
    const onVis = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  // A reminder repeats every day: keep only its latest message.
  const latest = log.filter((r, i) => log.findIndex(x => x.k === r.k) === i);
  const isViewed = (r: LogRow) => !!viewed[r.k] && new Date(r.sent_at) <= new Date(viewed[r.k]);
  const sent = latest.filter(r => !isViewed(r));
  const unseen = sent.filter(r => r.sent_at > seen && r.kind !== 'test').length;
  function toggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      void load();
      if (unseen) setView('sent');
      const now = new Date().toISOString();
      localStorage.setItem(SEEN_KEY, now); setSeen(now);
    }
  }
  function go(kind: string, target: string | null) {
    if (!target || (kind !== 'request' && kind !== 'debt' && kind !== 'dog' && kind !== 'pay')) return;
    setOpen(false);
    onOpen(kind, target);
  }

  const rows = view === 'soon'
    ? soon.map((u, i) => ({ key: `s${i}`, k: log.some(r => r.k === u.k) ? u.k : '', kind: u.kind, target: u.target, title: u.title, body: u.body, when: whenLabel(u), late: u.due < dubaiToday() }))
    : (view === 'sent' ? sent : latest.filter(isViewed)).map(r => ({ key: `l${r.id}`, k: r.k, kind: r.kind, target: r.target, title: r.title, body: r.body, when: sentLabel(r.sent_at) + (r.devices ? '' : ' · нет устройств'), late: false }));

  return (
    <div ref={box} className={`relative ${className}`}>
      <button onClick={toggle} title="Уведомления"
        className={`relative flex h-9 w-9 items-center justify-center rounded-full transition-colors ${open ? 'bg-white text-accent-700' : 'text-white/75 hover:bg-white/15 hover:text-white'}`}>
        <Bell size={16} strokeWidth={1.7} />
        {unseen > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9.5px] font-bold text-white">{unseen > 9 ? '9+' : unseen}</span>}
      </button>
      {open && (
        <div className="fixed left-2 right-2 top-14 z-[150] flex max-h-[70vh] flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white text-zinc-900 shadow-[0_12px_40px_rgb(0_0_0_/_0.14)] sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-[380px]">
          <div className="flex items-center gap-1 border-b border-zinc-100 px-3 py-2">
            {([['soon', `Скоро${soon.length ? ` ${soon.length}` : ''}`], ['sent', `Отправлено${sent.length ? ` ${sent.length}` : ''}`], ['seen', 'Просмотрено']] as const).map(([v, l]) => (
              <button key={v} onClick={() => setView(v)}
                className={`h-7 rounded-full px-3 text-[12.5px] font-medium ${view === v ? 'bg-zinc-900 text-white' : 'text-zinc-500 hover:bg-zinc-100'}`}>{l}</button>
            ))}
            <button onClick={() => setOpen(false)} className="ml-auto flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100"><X size={14} /></button>
          </div>
          {error && <p className="border-b border-zinc-100 px-4 py-2 text-[12.5px] text-red-500">{error}</p>}
          <div className="flex-1 overflow-y-auto">
            {rows.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-zinc-400">{view === 'soon' ? 'Нет назначенных напоминаний' : view === 'sent' ? 'Новых уведомлений нет' : 'Пока ничего не просмотрено'}</p>}
            {rows.map(r => (
              <div key={r.key} className="border-b border-zinc-50 transition-colors last:border-0 hover:bg-zinc-50">
              <button onClick={() => go(r.kind, r.target)} disabled={!r.target}
                className="block w-full px-4 pt-2.5 text-left disabled:cursor-default">
                <p className="truncate text-[13.5px] font-medium text-zinc-900">{r.title}</p>
                {r.body && <p className={`text-[12.5px] text-zinc-500 ${r.target === 'list' ? 'whitespace-pre-line' : 'line-clamp-2'}`}>{r.body}</p>}
                <p className={`mt-0.5 text-[11.5px] ${r.late ? 'text-red-500' : 'text-zinc-400'}`}>{r.when}</p>
              </button>
              <div className="px-4 pb-2.5 pt-1.5">
                {r.k && (view === 'seen' ? (
                  <button onClick={() => void mark([r.k], false)} className="flex h-7 items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-500 hover:text-zinc-900"><RotateCcw size={12} />Вернуть</button>
                ) : (
                  <button onClick={() => void mark([r.k], true)} className="flex h-7 items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-700 hover:border-zinc-400"><Check size={12} />Просмотрено</button>
                ))}
              </div>
              </div>
            ))}
          </div>
          {view === 'sent' && sent.length > 1 && (
            <button onClick={() => void mark(sent.map(r => r.k), true)} className="border-t border-zinc-100 py-3 text-[13px] font-medium text-accent-600 hover:bg-zinc-50">Отметить все просмотренными</button>
          )}
        </div>
      )}
    </div>
  );
}
