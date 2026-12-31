import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronRight, X } from 'lucide-react';
import { plural } from '../lib/watchdog';
import { takeFocus } from '../lib/focus';
import { money, showDay } from '../lib/supplierStatement';

/** One supplier and his orders to be paid. */
export interface ToPay { key: string; name: string; orders: { id: string; client: string; sum: number; asked: boolean }[] }
/** The money is given out on Wednesday and Saturday. Today counts too; the day is the one in Dubai, as in the notification. */
function nextPayDay() {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Dubai' });
  for (let i = 0; ; i++) {
    const d = new Date(Date.parse(`${today}T12:00:00Z`) + i * 864e5), w = d.getUTCDay();
    if (w === 3 || w === 6) return { day: d.toISOString().slice(0, 10), name: w === 3 ? 'среду' : 'субботу', when: i === 0 ? 'сегодня' : i === 1 ? 'завтра' : '' };
  }
}
/** Whom to pay on the next pay day: the same list as in the notification of Tuesday and Friday. */
export default function PayList({ list, currency, asking, onPaid }: { list: ToPay[]; currency: string; /** «Как оплатили» is open over the list */ asking: boolean; onPaid: (key: string, orders: string[]) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (takeFocus('pay') === 'list') setOpen(true); }, []); // the notification was pressed
  useEffect(() => { if (!open || asking) return; const f = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [open, asking]);
  const at = nextPayDay(), sumOf = (p: ToPay) => p.orders.reduce((n, o) => n + o.sum, 0), total = list.reduce((n, p) => n + sumOf(p), 0), rows = [...list].sort((a, b) => sumOf(b) - sumOf(a));
  const day = [showDay(at.day), at.when].filter(Boolean).join(', '), about = list.length ? `${plural(list.length, 'поставщик', 'поставщика', 'поставщиков')} · ${money(total)} ${currency}` : 'Платить некому';
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} aria-label="Список на день оплаты" className="flex w-full items-center gap-3 rounded-[20px] bg-white px-4 py-3.5 text-left shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)] transition-colors hover:bg-black/[0.02] active:bg-black/[0.04] sm:px-5">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-accent-50 text-accent-700"><CalendarDays size={20} /></span>
      <span className="min-w-0 flex-1"><span className="block text-[16px] font-semibold tracking-tight text-zinc-900">Кому платить в {at.name}</span><span className="block text-[14px] tabular-nums text-zinc-500">{day} · {about}</span></span>
      <ChevronRight size={18} className="shrink-0 text-zinc-300" />
    </button>
    {open && createPortal(
      <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 pb-40 sm:pt-[8vh]" onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}>
        <div role="dialog" aria-modal="true" aria-label="Кому платить" className="w-full max-w-[480px] rounded-[26px] bg-white p-5 shadow-[0_24px_64px_rgb(0_0_0_/_0.28)]">
          <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p className="text-[20px] font-bold tracking-tight text-zinc-900">Кому платить в {at.name}</p><p className="text-[14px] text-zinc-500">{day}</p></div><button type="button" onClick={() => setOpen(false)} aria-label="Закрыть список" className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-600"><X size={16} /></button></div>
          {!rows.length ? <p className="py-10 text-center text-[15px] text-zinc-500">Платить некому. Здесь будут те, у кого клиент уже оплатил или оплата уже запрошена</p> : <>
            <div className="mt-3 divide-y divide-black/[0.08]">{rows.map(p => (
              <div key={p.key} className="py-3">
                <div className="flex items-baseline justify-between gap-3"><p className="min-w-0 break-words text-[16px] font-semibold tracking-tight text-zinc-900">{p.name}</p><p className="shrink-0 text-[16px] font-semibold tabular-nums text-zinc-900">{money(sumOf(p))}</p></div>
                <div className="mt-1 flex items-end justify-between gap-3"><div className="min-w-0 flex-1">{p.orders.map(o => <p key={o.id} className="mt-0.5 break-words text-[14px] text-zinc-500">{o.client}{p.orders.length > 1 && <span className="tabular-nums"> · {money(o.sum)}</span>} · {o.asked ? 'запрошено' : 'ещё не запрошено'}</p>)}</div>
                  <button type="button" aria-haspopup="dialog" onClick={() => onPaid(p.key, p.orders.map(o => o.id))} aria-label={`Оплатил из списка ${p.name}`} className="h-9 shrink-0 rounded-full bg-accent-600 px-3.5 text-[14px] font-medium text-white transition hover:bg-accent-700 active:scale-[0.96]">Оплатил</button></div>
              </div>
            ))}</div>
            <div className="flex items-baseline justify-between gap-3 border-t-2 border-zinc-900 pt-3"><p className="text-[16px] font-semibold text-zinc-900">Всего</p><p className="text-[22px] font-bold tabular-nums tracking-tight text-zinc-900">{money(total)} <span className="text-[14px] font-medium text-zinc-500">{currency}</span></p></div>
          </>}
        </div>
      </div>, document.body)}
  </>;
}
