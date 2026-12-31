import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { PAID_HOW, type PaidHow } from '../lib/expenseLabels';
import { money } from '../lib/supplierStatement';

/** One supplier and his orders for which the payment is asked. */
export interface ToPay { key: string; name: string; orders: { id: string; client: string; sum: number; /** all that is left of the order: the mark closes it whole */ left: number; /** goods without a price */ blank: number }[] }
/** The money is given out on Wednesday and Saturday. Today counts too; the day is the one in Dubai, as in the notification. */
export function nextPayDay() {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Dubai' });
  for (let i = 0; ; i++) {
    const d = new Date(Date.parse(`${today}T12:00:00Z`) + i * 864e5), w = d.getUTCDay();
    if (w === 3 || w === 6) return { day: d.toISOString().slice(0, 10), name: w === 3 ? 'среду' : 'субботу', when: i === 0 ? 'сегодня' : i === 1 ? 'завтра' : '' };
  }
}
/** «Оплатил всем»: who got the money. Everyone is ticked, the one who has not come is taken off. */
export default function PayAll({ list, currency, busy, wrong, onAll, onClose }: { list: ToPay[]; currency: string; busy: boolean; wrong: string; /** true: it is written */ onAll: (who: { key: string; orders: string[] }[], how: PaidHow) => Promise<boolean>; onClose: () => void }) {
  const [picked, setPicked] = useState(() => list.map(p => p.key));
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [busy, onClose]);
  const sumOf = (p: ToPay) => p.orders.reduce((n, o) => n + o.sum, 0), on = (p: ToPay) => picked.includes(p.key), chosen = list.filter(on), less = chosen.filter(p => p.orders.some(o => o.left - o.sum > 0.004)), blank = chosen.reduce((n, p) => n + p.orders.reduce((s, o) => s + o.blank, 0), 0);
  return createPortal(
      <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:pt-[8vh]" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
        <div role="dialog" aria-modal="true" aria-label="Оплатил всем" className="w-full max-w-[480px] rounded-[26px] bg-white p-5 shadow-[0_24px_64px_rgb(0_0_0_/_0.28)]">
          <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p className="text-[20px] font-bold tracking-tight text-zinc-900">Кто получил деньги</p><p className="text-[14px] text-zinc-500">Снимите галочку, если кто-то не пришёл</p></div><button type="button" disabled={busy} onClick={onClose} aria-label="Закрыть список" className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-600"><X size={16} /></button></div>
          <>
            <div className="mt-3 divide-y divide-black/[0.08]">{list.map(p => (
              <div key={p.key} className="py-3">
                <div className="flex items-baseline justify-between gap-3"><button type="button" role="checkbox" aria-checked={on(p)} aria-label={`Получил деньги ${p.name}`} disabled={busy} onClick={() => setPicked(on(p) ? picked.filter(k => k !== p.key) : [...picked, p.key])} className={`-my-1 flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-full ${on(p) ? 'bg-accent-600 text-white' : 'ring-[1.5px] ring-inset ring-zinc-300'}`}>{on(p) && <Check size={16} strokeWidth={3} />}</button><p className="min-w-0 flex-1 break-words text-[16px] font-semibold tracking-tight text-zinc-900">{p.name}</p><p className="shrink-0 text-[16px] font-semibold tabular-nums text-zinc-900">{money(sumOf(p))}</p></div>
                <div className="mt-0.5 pl-10">{p.orders.map(o => <p key={o.id} className="mt-0.5 break-words text-[14px] text-zinc-500">{o.client}{p.orders.length > 1 && <span className="tabular-nums"> · {money(o.sum)}</span>}</p>)}</div>
              </div>
            ))}</div>
            <div className="flex items-baseline justify-between gap-3 border-t-2 border-zinc-900 pt-3"><p className="text-[16px] font-semibold text-zinc-900">{`Отмечено ${chosen.length} из ${list.length}`}</p><p className="text-[22px] font-bold tabular-nums tracking-tight text-zinc-900">{money(chosen.reduce((n, p) => n + sumOf(p), 0))} <span className="text-[14px] font-medium text-zinc-500">{currency}</span></p></div>
            <>
              {less.length > 0 && <p className="mt-2 text-[14px] text-amber-700">{`Запрошено меньше суммы заказа: ${less.map(p => p.name).join(', ')}. Эти заказы будут отмечены оплаченными полностью`}</p>}
              {blank > 0 && <p className="mt-2 text-[14px] text-amber-700">Без цены закупки: {blank}. Тоже будет отмечено как оплаченное</p>}
              {wrong && <p role="alert" className="mt-2 text-[14px] text-red-600">{wrong}</p>}
              <div className="mt-4 flex gap-2">{PAID_HOW.map(h => <button key={h.id} type="button" disabled={busy || !chosen.length} onClick={() => void onAll(chosen.map(p => ({ key: p.key, orders: p.orders.map(o => o.id) })), h.id).then(ok => { if (ok) onClose(); })} className="h-12 min-w-0 flex-1 rounded-full bg-accent-600 px-2 text-[16px] font-medium text-white transition active:scale-[0.98] disabled:opacity-40">{h.label}</button>)}</div>
              <button type="button" disabled={busy} onClick={onClose} className="mt-1 h-10 w-full text-[16px] text-accent-600 active:opacity-50">{busy ? 'Сохраняю…' : 'Отмена'}</button>
            </>
          </>
        </div>
      </div>, document.body);
}
