import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, X } from 'lucide-react';
import type { Giver, Pale } from '../lib/askedMoney';

const num = (s: string) => { const n = parseFloat(s.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const today = () => new Date().toLocaleDateString('sv-SE');
type Row = { amount: string; who: string; due: string; since?: string; /** he has given it: it is counted */ paid?: boolean };

/** A pale line of «Бухгалтер»: another sum, who gives the money, or away from here. Nothing of it is counted until the tick. */
export default function PaleSheet({ pale, fmt, onSave, onClose }: { pale: Pale; fmt: (n: number) => string; onSave: (to: { on?: boolean; want?: number; givers?: Giver[] }) => Promise<void>; onClose: () => void }) {
  const [sum, setSum] = useState(String(pale.want)), [list, setList] = useState<Row[]>(() => pale.givers.map(g => ({ amount: g.amount ? String(g.amount) : '', who: g.who, due: g.due ?? '', since: g.since, paid: g.paid })));
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [busy, onClose]);
  const want = num(sum), given = list.reduce((n, r) => n + num(r.amount), 0), rest = Math.round((want - given) * 100) / 100;
  const fine = want > 0 && want >= pale.got - 0.004;
  const set = (i: number, to: Partial<Row>) => setList(l => l.map((r, k) => (k === i ? { ...r, ...to } : r)));
  async function save(to: { on?: boolean; want?: number; givers?: Giver[] }) {
    setBusy(true); setWrong('');
    try { await onSave(to); onClose(); } catch (e) { setWrong(e instanceof Error ? e.message : 'Не получилось сохранить'); setBusy(false); }
  }
  const field = 'h-11 min-w-0 rounded-xl bg-zinc-100 px-3 text-[16px] text-zinc-900 outline-none focus:ring-2 focus:ring-accent-600/40';
  return createPortal(
    <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:pt-[8vh]" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form role="dialog" aria-modal="true" aria-label="Запрошенная оплата" onSubmit={e => { e.preventDefault(); if (fine && !busy) void save({ ...(want !== pale.want ? { want } : {}), givers: list.filter(r => num(r.amount) > 0 || r.who.trim()).map(r => ({ amount: num(r.amount), who: r.who.trim(), since: r.since || today(), ...(r.due ? { due: r.due } : {}), ...(r.paid ? { paid: true } : {}) })) }); }} className="w-full max-w-[460px] rounded-[26px] bg-white p-5 shadow-[0_24px_64px_rgb(0_0_0_/_0.28)]">
        <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p className="break-words text-[20px] font-bold tracking-tight text-zinc-900">{pale.code}</p><p className="break-words text-[14px] text-zinc-500">{pale.name}</p></div><button type="button" disabled={busy} onClick={onClose} aria-label="Закрыть окно" className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-600"><X size={16} /></button></div>
        <label className="mt-4 block"><span className="mb-1 block text-[13.5px] text-zinc-500">Сумма, AED</span><input value={sum} onChange={e => setSum(e.target.value)} inputMode="decimal" aria-label="Сумма" className={`${field} w-full text-[20px] font-semibold tabular-nums`} /></label>
        {pale.got > 0 && <p className="mt-1 text-[13.5px] text-accent-700">{`Уже получено ${fmt(pale.got)} AED`}</p>}
        <p className="mt-5 text-[13.5px] text-zinc-500">Кто даст</p>
        {list.map((r, i) => r.paid ? (
          <p key={i} className="mt-1.5 flex items-center gap-2 rounded-2xl bg-accent-50 px-3 py-2.5 text-[15px] text-accent-700"><Check size={16} strokeWidth={2.6} className="shrink-0" /><span className="min-w-0 flex-1 break-words">{r.who || '?'}</span><span className="tabular-nums">{fmt(num(r.amount))}</span></p>
        ) : (
          <div key={i} className="mt-1.5 rounded-2xl ring-1 ring-black/[0.08] p-2">
            <div className="flex items-center gap-1.5"><input value={r.who} onChange={e => set(i, { who: e.target.value })} placeholder="Имя" aria-label={`Имя ${i + 1}`} className={`${field} flex-1`} /><input value={r.amount} onChange={e => set(i, { amount: e.target.value })} inputMode="decimal" placeholder="0" aria-label={`Сколько даст ${i + 1}`} className={`${field} w-[110px] text-right tabular-nums`} /><button type="button" onClick={() => setList(l => l.filter((_, k) => k !== i))} aria-label={`Убрать человека ${i + 1}`} className="flex h-9 w-8 shrink-0 items-center justify-center text-zinc-400 hover:text-red-600"><X size={17} /></button></div>
            <label className="mt-1.5 flex items-center justify-between gap-3 pl-3 text-[14px] text-zinc-500"><span>Обещал дать до</span><input type="date" value={r.due} onChange={e => set(i, { due: e.target.value })} aria-label={`До какого дня ${i + 1}`} className="h-9 rounded-xl bg-zinc-100 px-2.5 text-[14px] text-zinc-900" /></label>
          </div>
        ))}
        <button type="button" onClick={() => setList(l => [...l, { amount: rest > 0 ? String(rest) : '', who: '', due: '' }])} className="mt-1.5 flex h-10 items-center gap-1.5 text-[15px] font-medium text-accent-600"><Plus size={17} />Добавить, кто даст</button>
        {list.length > 0 && Math.abs(rest) > 0.004 && <p className="text-[13.5px] text-amber-700">{rest > 0 ? `Не хватает ${fmt(rest)} AED` : `Больше суммы на ${fmt(-rest)} AED`}</p>}
        {wrong && <p role="alert" className="mt-2 text-[14px] text-red-600">{wrong}</p>}
        <button type="submit" disabled={busy || !fine} className="mt-4 h-12 w-full rounded-full bg-accent-600 text-[16px] font-medium text-white transition disabled:opacity-40">{busy ? 'Сохраняю…' : 'Сохранить'}</button>
        {!(pale.got > 0) && <button type="button" disabled={busy} onClick={() => void save({ on: false, givers: [] })} className="mt-1 h-10 w-full text-[15px] text-red-600">Убрать из «Бухгалтера»</button>}
      </form>
    </div>, document.body);
}
