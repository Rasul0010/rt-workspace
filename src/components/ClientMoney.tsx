import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, X } from 'lucide-react';
import type { BookLine, BookRow } from '../lib/cashBook';
import { addDues, duesOf, given, settle, swapLine, type Spot } from '../lib/clientDues';
import { loadAccounts } from '../lib/supplierStatement';
import { loadSuppliers } from '../lib/suppliers';
import type { Named, SupplierAccount } from '../lib/supplierSums';

const AED = <span className="ml-1 text-[12px] font-medium text-zinc-500">AED</span>;
const key = (s: Spot) => `${s.row}|${JSON.stringify(s.line)}`;

/** «Бухгалтер»: the clients have paid, the suppliers wait. What has to come into the table, what is still to be given to us, and «Дали». */
export default function ClientMoney({ owner, rows, money, onChanged }: { owner: string; /** as in the table around it */ money: (n: number) => string; rows: BookRow[]; onChanged: () => Promise<void> }) {
  const [known, setKnown] = useState<{ accounts: SupplierAccount[]; saved: Named[] } | null>(null), [lost, setLost] = useState(false);
  const [open, setOpen] = useState(false), [flip, setFlip] = useState<string[]>([]), [busy, setBusy] = useState(''), [wrong, setWrong] = useState('');
  const [undo, setUndo] = useState<{ spot: Spot; was: BookLine } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => { if (document.visibilityState === 'visible') void (async () => { const saved = await loadSuppliers(owner); return { saved, accounts: await loadAccounts(owner, saved) }; })().then(k => { if (alive) { setKnown(k); setLost(false); } }, () => { if (alive) setLost(true); }); };
    load(); document.addEventListener('visibilitychange', load);
    return () => { alive = false; document.removeEventListener('visibilitychange', load); };
  }, [owner]);
  useEffect(() => { if (!open) return; const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) setOpen(false); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [open, busy]);
  const d = useMemo(() => (known ? duesOf(rows, known.accounts, known.saved) : null), [rows, known]);
  if (lost && !known) return <p role="status" className="shrink-0 px-5 pt-3 text-[13px] text-amber-700 sm:px-8">Не получилось посмотреть, какие заказы оплатили клиенты</p>;
  if (!d || (!open && !d.add.length && !d.wait.length && !d.settled.length)) return null;

  const total = (l: { sum: number }[]) => l.reduce((n, x) => n + x.sum, 0), must = d.wait.reduce((n, s) => n + s.line.must_give_amount, 0);
  const on = (x: typeof d.add[number]) => (x.like === '') !== flip.includes(x.id), chosen = d.add.filter(on), sure = d.add.filter(x => !x.like), alike = d.add.length - sure.length;
  async function run(id: string, what: () => Promise<void>, after?: () => void) {
    if (busy) return;
    setBusy(id); setWrong(''); setUndo(null);
    try { await what(); await onChanged(); after?.(); } catch (e) { setWrong(e instanceof Error ? e.message : 'Не получилось сохранить'); await onChanged().catch(() => undefined); } finally { setBusy(''); }
  }
  const head = (name: string, more: string) => <div className="mt-5"><p className="text-[17px] font-semibold tracking-tight text-zinc-900">{name}</p><p className="text-[13.5px] leading-snug text-zinc-500">{more}</p></div>;
  const who = (code: string, name: string, more = '') => <div className="min-w-0 flex-1"><p className="break-words text-[15.5px] font-medium leading-tight text-zinc-900">{code || '?'}</p><p className="mt-0.5 break-words text-[13.5px] leading-tight text-zinc-500">{name}</p>{more && <p className="mt-0.5 text-[13px] leading-tight text-amber-700">{more}</p>}</div>;
  const small = 'h-9 shrink-0 rounded-full bg-accent-600 px-4 text-[14px] font-medium text-white transition disabled:opacity-40';

  return (
    <section aria-label="Оплата поставщикам" className="shrink-0 px-5 pt-3 sm:px-8">
      <button type="button" aria-haspopup="dialog" onClick={() => { setFlip([]); setWrong(''); setUndo(null); setOpen(true); }} className="flex w-full items-center gap-3 rounded-[18px] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgb(0_0_0_/_0.05)] transition hover:bg-white/80 sm:px-5">
        <span className="flex min-w-0 flex-1 flex-wrap gap-x-8 gap-y-1.5">
          {sure.length > 0 && <span><span className="block text-[12.5px] text-zinc-500">Клиенты оплатили, в таблице ещё нет</span><span className="text-[17px] font-semibold tabular-nums tracking-tight text-zinc-900">{money(total(sure))}{AED}</span></span>}
          {alike > 0 && <span><span className="block text-[12.5px] text-zinc-500">Похожие строки, проверьте</span><span className="text-[17px] font-semibold tabular-nums tracking-tight text-zinc-900">{alike}</span></span>}
          {d.wait.length > 0 && <span><span className="block text-[12.5px] text-zinc-500">Вам должны дать для поставщиков</span><span className="text-[17px] font-semibold tabular-nums tracking-tight text-zinc-900">{money(must)}{AED}</span></span>}
          {d.settled.length > 0 && <span><span className="block text-[12.5px] text-zinc-500">Поставщикам уже оплачено, убрать из таблицы</span><span className="text-[17px] font-semibold tabular-nums tracking-tight text-zinc-900">{d.settled.length}</span></span>}
        </span>
        <span className="flex shrink-0 items-center gap-0.5 text-[14px] font-medium text-accent-600">Открыть<ChevronRight size={16} /></span>
      </button>

      {open && createPortal(
        <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:pt-[8vh]" onClick={e => { if (e.target === e.currentTarget && !busy) setOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-label="Деньги для поставщиков" className="w-full max-w-[500px] rounded-[26px] bg-white p-5 shadow-[0_24px_64px_rgb(0_0_0_/_0.28)]">
            <div className="flex items-start gap-3"><p className="min-w-0 flex-1 text-[20px] font-bold tracking-tight text-zinc-900">Деньги для поставщиков</p><button type="button" disabled={!!busy} onClick={() => setOpen(false)} aria-label="Закрыть окно" className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-600"><X size={16} /></button></div>
            {wrong && <p role="alert" className="mt-2 text-[14px] text-red-600">{wrong}</p>}
            {undo && <p role="status" className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-zinc-100 px-4 py-2.5 text-[14px] text-zinc-700"><span>Добавлено в «В наличии»</span><button type="button" onClick={() => void run('undo', () => swapLine(owner, undo.spot, undo.was))} className="font-medium text-accent-600">Вернуть</button></p>}
            {!d.add.length && !d.wait.length && !d.settled.length && <p className="py-10 text-center text-[15px] text-zinc-500">Всё внесено</p>}

            {d.add.length > 0 && <>
              {head('Добавить в таблицу', 'Клиент оплатил, а поставщику ещё не дали')}
              <div className="mt-1 divide-y divide-black/[0.08]">{d.add.map(x => (
                <div key={x.id} className="flex items-center gap-3 py-2.5">
                  <button type="button" role="checkbox" aria-checked={on(x)} aria-label={`Добавить ${x.code}, ${x.name}`} disabled={!!busy} onClick={() => setFlip(flip.includes(x.id) ? flip.filter(i => i !== x.id) : [...flip, x.id])} className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${on(x) ? 'bg-accent-600 text-white' : 'ring-[1.5px] ring-inset ring-zinc-300'}`}>{on(x) && <Check size={16} strokeWidth={3} />}</button>
                  {who(x.code, x.name, x.like === 'table' ? 'Похожая строка уже есть в таблице' : x.like === 'paid' ? 'Похожая строка уже есть в «Оплачено поставщикам»' : '')}
                  <p className="shrink-0 text-[15.5px] font-semibold tabular-nums text-zinc-900">{money(x.sum)}</p>
                </div>
              ))}</div>
              <button type="button" disabled={!!busy || !chosen.length} onClick={() => void run('add', () => addDues(owner, chosen), () => setFlip([]))} className="mt-2 h-12 w-full rounded-full bg-accent-600 px-3 text-[16px] font-medium tabular-nums text-white transition disabled:opacity-40">{busy === 'add' ? 'Сохраняю…' : !chosen.length ? 'Ничего не отмечено' : `Добавить ${money(total(chosen))} AED`}</button>
            </>}

            {d.wait.length > 0 && <>
              {head('Вам должны дать', 'Когда деньги у вас, нажмите «Дали»: сумма перейдёт в «В наличии»')}
              <div className="mt-1 divide-y divide-black/[0.08]">{d.wait.map(s => (
                <div key={key(s)} className="flex items-center gap-3 py-2.5">
                  {who(s.line.description, s.line.notes)}
                  <p className="shrink-0 text-[15.5px] font-semibold tabular-nums text-zinc-900">{money(s.line.must_give_amount)}</p>
                  <button type="button" disabled={!!busy} aria-label={`Дали ${s.line.description}, ${s.line.notes}`} onClick={() => { const to = given(s.line); void run(key(s), () => swapLine(owner, s, to), () => setUndo({ spot: { row: s.row, line: to }, was: s.line })); }} className={small}>Дали</button>
                </div>
              ))}</div>
              <div className="flex items-baseline justify-between border-t-2 border-zinc-900 pt-2.5"><p className="text-[15.5px] font-semibold text-zinc-900">Всего</p><p className="text-[20px] font-bold tabular-nums tracking-tight text-zinc-900">{money(must)}{AED}</p></div>
            </>}

            {d.settled.length > 0 && <>
              {head('Поставщику уже оплачено', 'Оплата отмечена в заказе. Строка перейдёт в «Оплачено поставщикам»')}
              <div className="mt-1 divide-y divide-black/[0.08]">{d.settled.map(s => (
                <div key={key(s)} className="flex items-center gap-3 py-2.5">
                  {who(s.line.description, s.line.notes, s.bank && s.line.sum_amount > 0 ? 'Оплачено через банк: наличные останутся' : '')}
                  <p className="shrink-0 text-[15.5px] font-semibold tabular-nums text-zinc-900">{money(s.line.should_be_amount)}</p>
                  <button type="button" disabled={!!busy} aria-label={`Убрать ${s.line.description}, ${s.line.notes}`} onClick={() => void run(key(s), () => settle(owner, s, s.bank))} className={small}>Убрать</button>
                </div>
              ))}</div>
            </>}
          </div>
        </div>, document.body)}
    </section>
  );
}
