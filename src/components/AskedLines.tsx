import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { countIt, dontCount, paleLines, type Pale } from '../lib/askedMoney';
import type { BookLine, BookRow } from '../lib/cashBook';
import { askedHere, pullAsked, type AskedMap } from '../lib/paymentRequests';
import { loadAccounts } from '../lib/supplierStatement';
import { loadSuppliers } from '../lib/suppliers';
import type { Named, SupplierAccount } from '../lib/supplierSums';

/** The suppliers who were asked to come for their money, as lines that are not counted until they are ticked. */
export function useAskedLines(owner: string, rows: BookRow[], on: boolean, onChanged: () => Promise<void>) {
  const [known, setKnown] = useState<{ accounts: SupplierAccount[]; saved: Named[]; asked: AskedMap } | null>(null), [busy, setBusy] = useState(''), [wrong, setWrong] = useState('');
  useEffect(() => {
    let alive = true;
    const load = () => { if (document.visibilityState === 'visible') void (async () => { const saved = await loadSuppliers(owner), [accounts, asked] = await Promise.all([loadAccounts(owner, saved), pullAsked(owner)]); return { saved, accounts, asked: asked ?? askedHere() }; })().then(k => { if (alive) setKnown(k); }, () => undefined); };
    load(); const t = setInterval(load, 60000); document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, [owner]);
  const list = useMemo(() => (known && on ? paleLines(rows, known.accounts, known.saved, known.asked) : []), [rows, known, on]);
  const run = useCallback(async (id: string, what: () => Promise<void>) => {
    setBusy(id); setWrong('');
    try { await what(); } catch (e) { setWrong(e instanceof Error ? e.message : 'Не получилось сохранить'); }
    await onChanged().catch(() => undefined); setBusy('');
  }, [onChanged]);
  return { list, busy, wrong, count: (p: Pale) => run(p.id, () => countIt(owner, p)), undo: (l: BookLine) => run(l.due!, () => dontCount(owner, l)) };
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
export function PaleRows({ list, busy, wrong, locked, fmt, onCount }: { list: Pale[]; busy: string; wrong: string; /** while editing */ locked: boolean; fmt: (n: number) => string; onCount: (p: Pale) => void }) {
  if (!list.length && !wrong) return null;
  return <>
    <tr><td colSpan={9} className="px-3 pb-0.5 pt-2">
      {list.length > 0 && <p className="text-[12.5px] text-zinc-500"><span className="font-medium text-zinc-700">Запросили поставщиков</span> · <span>пока не считается</span> · <span className="tabular-nums">{fmt(list.reduce((n, p) => n + p.sum, 0))} AED</span></p>}
      {wrong && <p role="alert" className="text-[12.5px] text-red-600">{wrong}</p>}
    </td></tr>
    {list.map(p => (
      <tr key={p.id} className={CELL}>
        <td className="px-1 py-2.5"><CountTick on={false} busy={busy === p.id} disabled={locked || !!busy} label={`Считать ${p.code}, ${p.name}`} onPress={() => onCount(p)} /></td>
        <td className="px-2 py-2.5 text-[13px] leading-tight tabular-nums text-zinc-500">{fmt(p.sum)}<span className="block truncate text-[11px] text-zinc-500 sm:hidden">{p.code} · {p.name}</span></td>
        <td />
        <td className="px-3 py-2.5 text-[13px] leading-tight text-zinc-600">{p.code}{p.paid && <span className="block text-[11.5px] text-amber-700">Похожая уже оплачена</span>}</td>
        <td /><td className="px-3 py-2.5 text-[13px] tabular-nums text-zinc-500">{fmt(p.sum)}</td><td /><td className="break-words px-3 py-2.5 text-[12px] leading-tight text-zinc-600">{p.name}</td>
        <td className="px-1 py-2.5 text-[11px] leading-tight text-zinc-500">не считается</td>
      </tr>
    ))}
  </>;
}
