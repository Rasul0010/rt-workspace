import { useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { FocusKind } from '../lib/focus';

// Bell in the header: «Скоро» — reminders that are set and when they will arrive;
// «Отправлено» — what was already sent to phone / laptop. A click opens that item.

interface LogRow { id: number; kind: string; target: string | null; title: string; body: string; devices: number; sent_at: string }
interface Upcoming { kind: string; target: string | null; title: string; body: string; due: string; sent_today: boolean }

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
  const [view, setView] = useState<'soon' | 'sent'>('soon');
  const [log, setLog] = useState<LogRow[]>([]);
  const [soon, setSoon] = useState<Upcoming[]>([]);
  const [seen, setSeen] = useState(() => localStorage.getItem(SEEN_KEY) ?? '');
  const box = useRef<HTMLDivElement>(null);

  async function load() {
    const [l, u] = await Promise.all([
      supabase.from('push_log').select('id, kind, target, title, body, devices, sent_at').order('sent_at', { ascending: false }).limit(50),
      supabase.rpc('push_upcoming'),
    ]);
    setLog((l.data ?? []) as LogRow[]);
    setSoon((u.data ?? []) as Upcoming[]);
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

  const unseen = log.filter(r => r.sent_at > seen && r.kind !== 'test').length;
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
    if (!target || (kind !== 'request' && kind !== 'debt')) return;
    setOpen(false);
    onOpen(kind, target);
  }

  const rows = view === 'soon'
    ? soon.map((u, i) => ({ key: `s${i}`, kind: u.kind, target: u.target, title: u.title, body: u.body, when: whenLabel(u), late: u.due < dubaiToday() }))
    : log.map(r => ({ key: `l${r.id}`, kind: r.kind, target: r.target, title: r.title, body: r.body, when: sentLabel(r.sent_at) + (r.devices ? '' : ' · нет устройств'), late: false }));

  return (
    <div ref={box} className={`relative ${className}`}>
      <button onClick={toggle} title="Уведомления"
        className={`relative flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-black/[0.05] hover:text-zinc-900 ${open ? 'bg-black/[0.06] text-zinc-900' : 'text-zinc-500'}`}>
        <Bell size={16} strokeWidth={1.7} />
        {unseen > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9.5px] font-bold text-white">{unseen > 9 ? '9+' : unseen}</span>}
      </button>
      {open && (
        <div className="fixed left-2 right-2 top-14 z-[150] flex max-h-[70vh] flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-[0_12px_40px_rgb(0_0_0_/_0.14)] sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-[380px]">
          <div className="flex items-center gap-1 border-b border-zinc-100 px-3 py-2">
            {([['soon', `Скоро${soon.length ? ` ${soon.length}` : ''}`], ['sent', 'Отправлено']] as const).map(([v, l]) => (
              <button key={v} onClick={() => setView(v)}
                className={`h-7 rounded-full px-3 text-[12.5px] font-medium ${view === v ? 'bg-zinc-900 text-white' : 'text-zinc-500 hover:bg-zinc-100'}`}>{l}</button>
            ))}
            <button onClick={() => setOpen(false)} className="ml-auto flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100"><X size={14} /></button>
          </div>
          <div className="flex-1 overflow-y-auto">
            {rows.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-zinc-400">{view === 'soon' ? 'Нет назначенных напоминаний' : 'Пока ничего не отправлено'}</p>}
            {rows.map(r => (
              <button key={r.key} onClick={() => go(r.kind, r.target)} disabled={!r.target}
                className="block w-full border-b border-zinc-50 px-4 py-2.5 text-left transition-colors last:border-0 hover:bg-zinc-50 disabled:cursor-default disabled:hover:bg-transparent">
                <p className="truncate text-[13.5px] font-medium text-zinc-900">{r.title}</p>
                {r.body && <p className="line-clamp-2 text-[12.5px] text-zinc-500">{r.body}</p>}
                <p className={`mt-0.5 text-[11.5px] ${r.late ? 'text-red-500' : 'text-zinc-400'}`}>{r.when}</p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
