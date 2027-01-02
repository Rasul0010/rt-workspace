import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import PaleSheet from './PaleSheet';
import { countIt, dontCount, paleLines, settleBook, saveNote, type Giver, type Notes, type Pale } from '../lib/askedMoney';
import type { BookLine, BookRow } from '../lib/cashBook';
import { askedHere, pullAsked, type AskedMap } from '../lib/paymentRequests';
import { loadAccounts } from '../lib/supplierStatement';
import { loadSuppliers } from '../lib/suppliers';
import type { Named, SupplierAccount } from '../lib/supplierSums';

/** The suppliers who were asked to come for their money, as lines that are not counted until they are ticked. */
export function useAskedLines(owner: string, rows: BookRow[], notes: Notes, setNotes: (n: Notes) => void, on: boolean, /** while editing */ locked: boolean, onChanged: () => Promise<void>) {
  const [known, setKnown] = useState<{ accounts: SupplierAccount[]; saved: Named[]; asked: AskedMap } | null>(null), [busy, setBusy] = useState(''), [wrong, setWrong] = useState('');
  useEffect(() => {
    let alive = true;
    const load = () => { if (document.visibilityState === 'visible') void (async () => { const saved = await loadSuppliers(owner), [accounts, asked] = await Promise.all([loadAccounts(owner, saved), pullAsked(owner)]); return { saved, accounts, asked: asked ?? askedHere() }; })().then(k => { if (alive) setKnown(k); }, () => undefined); };
    load(); const t = setInterval(load, 60000); document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, [owner]);
  const list = useMemo(() => (known && on ? paleLines(rows, known.accounts, known.saved, known.asked, notes) : []), [rows, known, notes, on]);
  useEffect(() => { if (known && on && !locked) void settleBook(owner, known.accounts).then(yes => { if (yes) void onChanged(); }, () => undefined); }, [known, on]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (p: Pale, to: { on?: boolean; want?: number; givers?: Giver[] }) => setNotes(await saveNote(owner, p.id, p, to));
  const run = useCallback(async (id: string, what: () => Promise<unknown>) => {
    setBusy(id); setWrong('');
    try { await what(); } catch (e) { setWrong(e instanceof Error ? e.message : 'Не получилось сохранить'); }
    await onChanged().catch(() => undefined); setBusy('');
  }, [onChanged]);
  return { list, busy, wrong, save, count: (p: Pale, one?: number) => run(p.id, () => (one !== undefined && p.givers[one].paid ? dontCount(owner, p.id, one) : countIt(owner, p, one))), undo: (l: BookLine) => run(l.due!, () => dontCount(owner, l.due!)) };
}

/** Empty = not counted, filled = counted. */
export function CountTick({ on, busy, disabled, label, onPress }: { on: boolean; busy: boolean; disabled: boolean; label: string; onPress: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} title={label} disabled={disabled} onClick={e => { e.stopPropagation(); onPress(); }} className="group/tick -m-1.5 inline-flex p-1.5 align-middle disabled:cursor-default">
      <span className={`flex h-[22px] w-[22px] items-center justify-center rounded-full transition ${busy ? 'animate-pulse bg-accent-600/40' : on ? 'bg-accent-600 text-white' : 'border-[1.5px] border-dashed border-zinc-400 text-transparent group-enabled/tick:group-hover/tick:border-accent-600 group-enabled/tick:group-hover/tick:text-accent-600'}`}><Check size={13} strokeWidth={3} /></span>
    </button>
  );
}

const CELL = '[&>td]:border-y [&>td]:border-dashed [&>td]:border-zinc-300 [&>td:first-child]:border-l [&>td:last-child]:border-r [&>td:first-child]:rounded-l-[10px] [&>td:last-child]:rounded-r-[10px] [&>td]:text-center';

/** Rows of the table of «Бухгалтер». */
export function PaleRows({ list, busy, wrong, locked, fmt, onCount, onSave }: { list: Pale[]; busy: string; wrong: string; /** while editing */ locked: boolean; fmt: (n: number) => string; onCount: (p: Pale, one?: number) => void; onSave: (p: Pale, to: { on?: boolean; want?: number; givers?: Giver[] }) => Promise<void> }) {
  const [open, setOpen] = useState<Pale | null>(null);
  if (!list.length && !wrong) return null;
  const edit = 'rounded-lg px-1.5 py-1 transition enabled:hover:bg-white/70';
  /** Everyone who gives, with a tick of his own. */
  const givers = (p: Pale, look: string) => p.givers.map((g, i) => (
    <span key={i} className={`flex items-center gap-1 text-left ${look}`}>
      <CountTick on={!!g.paid} busy={busy === p.id} disabled={locked || !!busy || !(g.amount > 0)} label={`${g.paid ? 'Ещё не дал' : 'Деньги дал'}: ${g.who || '?'}, ${p.code}`} onPress={() => onCount(p, i)} />
      <button type="button" disabled={!!busy} onClick={() => setOpen(p)} aria-label={`Кто даст: ${p.code}, ${g.who || '?'}`} className={`${edit} min-w-0 break-words text-left ${g.paid ? 'text-accent-700' : ''}`}><span className="block tabular-nums">{fmt(g.amount)}</span><span className="block">{g.who || '?'}</span></button>
    </span>
  ));
  return <>
    <tr><td colSpan={9} className="px-3 pb-0.5 pt-2">
      {list.length > 0 && <p className="text-[12.5px] text-zinc-500"><span className="font-medium text-zinc-700">Запросили поставщиков</span> · <span>пока не считается</span> · <span className="tabular-nums">{fmt(list.reduce((n, p) => n + p.sum, 0))} AED</span></p>}
      {wrong && <p role="alert" className="text-[12.5px] text-red-600">{wrong}</p>}
    </td></tr>
    {list.map(p => (
      <tr key={p.id} className={CELL}>
        <td className="px-1 py-2.5"><CountTick on={false} busy={busy === p.id} disabled={locked || !!busy} label={`Считать ${p.code}, ${p.name}`} onPress={() => onCount(p)} /></td>
        <td className="px-2 py-2.5 text-[13px] leading-tight tabular-nums text-zinc-500"><button type="button" disabled={!!busy} onClick={() => setOpen(p)} aria-label={`Изменить ${p.code}, ${p.name}`} title="Изменить сумму" className={`${edit} max-w-full underline decoration-dotted underline-offset-[3px]`}>{fmt(p.sum)}</button><span className="block truncate text-[11px] text-zinc-500 sm:hidden">{p.code} · {p.name}</span>{givers(p, "mt-1 text-[12px] leading-tight sm:hidden")}</td>
        <td />
        <td className="px-3 py-2.5 text-[13px] leading-tight text-zinc-600">{p.code}{p.got > 0 && <span className="block text-[11.5px] text-accent-700">{`Получено ${fmt(p.got)} из ${fmt(p.want)}`}</span>}{p.paid && <span className="block text-[11.5px] text-amber-700">Похожая уже оплачена</span>}</td>
        <td /><td className="px-3 py-2.5 text-[13px] tabular-nums text-zinc-500">{fmt(p.sum)}</td>
        <td className="px-2 py-2 text-[12px] leading-tight text-zinc-600">{p.givers.length ? givers(p, '') : <button type="button" disabled={!!busy} onClick={() => setOpen(p)} aria-label={`Кто даст: ${p.code}, ${p.name}`} className={`${edit} inline-flex items-center gap-1 text-[11.5px] font-medium text-zinc-500`}><Plus size={12} />кто даст</button>}</td>
        <td className="break-words px-3 py-2.5 text-[12px] leading-tight text-zinc-600">{p.name}</td>
        <td className="px-1 py-2.5 text-[11px] leading-tight text-zinc-500">не считается</td>
      </tr>
    ))}
    {open && <PaleSheet pale={open} fmt={fmt} onClose={() => setOpen(null)} onSave={to => onSave(open, to)} />}
  </>;
}
