import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, Check, ChevronRight, X } from 'lucide-react';
import { plural } from '../lib/watchdog';
import { PAID_HOW, type PaidHow } from '../lib/expenseLabels';
import { takeFocus } from '../lib/focus';
import { money, showDay } from '../lib/supplierStatement';

/** One supplier and his orders to be paid. */
export interface ToPay { key: string; name: string; orders: { id: string; client: string; sum: number; /** all that is left of the order: the mark closes it whole */ left: number; /** goods without a price */ blank: number; asked: boolean }[] }
/** The money is given out on Wednesday and Saturday. Today counts too; the day is the one in Dubai, as in the notification. */
function nextPayDay() {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Dubai' });
  for (let i = 0; ; i++) {
    const d = new Date(Date.parse(`${today}T12:00:00Z`) + i * 864e5), w = d.getUTCDay();
    if (w === 3 || w === 6) return { day: d.toISOString().slice(0, 10), name: w === 3 ? 'среду' : 'субботу', when: i === 0 ? 'сегодня' : i === 1 ? 'завтра' : '' };
  }
}
/** Whom to pay on the next pay day: the same list as in the notification of Tuesday and Friday. */
export default function PayList({ list, currency, asking, busy, wrong, onPaid, onAll }: { list: ToPay[]; currency: string; /** «Как оплатили» is open over the list */ asking: boolean; busy: boolean; wrong: string; onPaid: (key: string, orders: string[]) => void; /** true: it is written */ onAll: (who: { key: string; orders: string[] }[], how: PaidHow) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (takeFocus('pay') === 'list') setOpen(true); }, []); // the notification was pressed
  const [picked, setPicked] = useState<string[] | null>(null); // «Оплатил всем» is pressed: who got the money
  const close = () => { if (busy) return; setPicked(null); setOpen(false); };
  useEffect(() => { if (!open || asking) return; const f = (e: KeyboardEvent) => { if (e.key !== 'Escape' || busy) return; if (picked) setPicked(null); else setOpen(false); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [open, asking, busy, picked]);
  const at = nextPayDay(), sumOf = (p: ToPay) => p.orders.reduce((n, o) => n + o.sum, 0), total = list.reduce((n, p) => n + sumOf(p), 0), rows = [...list].sort((a, b) => sumOf(b) - sumOf(a));
  const day = [showDay(at.day), at.when].filter(Boolean).join(', '), about = list.length ? `${plural(list.length, 'поставщик', 'поставщика', 'поставщиков')} · ${money(total)} ${currency}` : 'Платить некому';
  const on = (p: ToPay) => !!picked?.includes(p.key), chosen = rows.filter(on), less = chosen.filter(p => p.orders.some(o => o.left - o.sum > 0.004)), blank = chosen.reduce((n, p) => n + p.orders.reduce((s, o) => s + o.blank, 0), 0);
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} aria-label="Список на день оплаты" className="flex w-full items-center gap-3 rounded-[20px] bg-white px-4 py-3.5 text-left shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)] transition-colors hover:bg-black/[0.02] active:bg-black/[0.04] sm:px-5">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-accent-50 text-accent-700"><CalendarDays size={20} /></span>
      <span className="min-w-0 flex-1"><span className="block text-[16px] font-semibold tracking-tight text-zinc-900">Кому платить в {at.name}</span><span className="block text-[14px] tabular-nums text-zinc-500">{day} · {about}</span></span>
      <ChevronRight size={18} className="shrink-0 text-zinc-300" />
    </button>
    {open && createPortal(
      <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 pb-40 sm:pt-[8vh]" onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <div role="dialog" aria-modal="true" aria-label="Кому платить" className="w-full max-w-[480px] rounded-[26px] bg-white p-5 shadow-[0_24px_64px_rgb(0_0_0_/_0.28)]">
          <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p className="text-[20px] font-bold tracking-tight text-zinc-900">Кому платить в {at.name}</p><p className="text-[14px] text-zinc-500">{picked ? 'Отметьте, кто получил деньги' : day}</p></div><button type="button" onClick={close} aria-label="Закрыть список" className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-600"><X size={16} /></button></div>
          {!rows.length ? <p className="py-10 text-center text-[15px] text-zinc-500">Платить некому. Здесь будут те, у кого клиент уже оплатил или оплата уже запрошена</p> : <>
            <div className="mt-3 divide-y divide-black/[0.08]">{rows.map(p => (
              <div key={p.key} className="py-3">
                <div className="flex items-baseline justify-between gap-3">{picked && <button type="button" role="checkbox" aria-checked={on(p)} aria-label={`Получил деньги ${p.name}`} disabled={busy} onClick={() => setPicked(on(p) ? picked.filter(k => k !== p.key) : [...picked, p.key])} className={`-my-1 flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-full ${on(p) ? 'bg-accent-600 text-white' : 'ring-[1.5px] ring-inset ring-zinc-300'}`}>{on(p) && <Check size={16} strokeWidth={3} />}</button>}<p className="min-w-0 flex-1 break-words text-[16px] font-semibold tracking-tight text-zinc-900">{p.name}</p><p className="shrink-0 text-[16px] font-semibold tabular-nums text-zinc-900">{money(sumOf(p))}</p></div>
                <div className={`mt-1 flex items-end justify-between gap-3 ${picked ? 'pl-10' : ''}`}><div className="min-w-0 flex-1">{p.orders.map(o => <p key={o.id} className="mt-0.5 break-words text-[14px] text-zinc-500">{o.client}{p.orders.length > 1 && <span className="tabular-nums"> · {money(o.sum)}</span>} · {o.asked ? 'запрошено' : 'ещё не запрошено'}</p>)}</div>
                  {!picked && <button type="button" aria-haspopup="dialog" onClick={() => onPaid(p.key, p.orders.map(o => o.id))} aria-label={`Оплатил из списка ${p.name}`} className="h-9 shrink-0 rounded-full bg-accent-600 px-3.5 text-[14px] font-medium text-white transition hover:bg-accent-700 active:scale-[0.96]">Оплатил</button>}</div>
              </div>
            ))}</div>
            <div className="flex items-baseline justify-between gap-3 border-t-2 border-zinc-900 pt-3"><p className="text-[16px] font-semibold text-zinc-900">{picked ? `Отмечено ${chosen.length} из ${rows.length}` : 'Всего'}</p><p className="text-[22px] font-bold tabular-nums tracking-tight text-zinc-900">{money(picked ? chosen.reduce((n, p) => n + sumOf(p), 0) : total)} <span className="text-[14px] font-medium text-zinc-500">{currency}</span></p></div>
            {picked ? <>
              {less.length > 0 && <p className="mt-2 text-[14px] text-amber-700">{`Запрошено меньше суммы заказа: ${less.map(p => p.name).join(', ')}. Эти заказы будут отмечены оплаченными полностью`}</p>}
              {blank > 0 && <p className="mt-2 text-[14px] text-amber-700">Без цены закупки: {blank}. Тоже будет отмечено как оплаченное</p>}
              {wrong && <p role="alert" className="mt-2 text-[14px] text-red-600">{wrong}</p>}
              <div className="mt-4 flex gap-2">{PAID_HOW.map(h => <button key={h.id} type="button" disabled={busy || !chosen.length} onClick={() => void onAll(chosen.map(p => ({ key: p.key, orders: p.orders.map(o => o.id) })), h.id).then(ok => { if (ok) setPicked(null); })} className="h-12 min-w-0 flex-1 rounded-full bg-accent-600 px-2 text-[16px] font-medium text-white transition active:scale-[0.98] disabled:opacity-40">{h.label}</button>)}</div>
              <button type="button" disabled={busy} onClick={() => setPicked(null)} className="mt-1 h-10 w-full text-[16px] text-accent-600 active:opacity-50">{busy ? 'Сохраняю…' : 'Отмена'}</button>
            </> : rows.length > 1 && <button type="button" onClick={() => setPicked(rows.filter(p => p.orders.every(o => o.asked)).map(p => p.key))} className="mt-4 h-12 w-full rounded-full bg-accent-50 text-[17px] font-medium text-accent-700 transition hover:bg-accent-100 active:scale-[0.98]">Оплатил всем</button>}
          </>}
        </div>
      </div>, document.body)}
  </>;
}
