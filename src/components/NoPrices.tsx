import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { readSum } from './AskPayment';
import { showDay, type StatementOrder, type SupplierAccount } from '../lib/supplierStatement';

/** The user wants it from the new year on: goods of older orders are left as they are. */
const SINCE = '2027-01-01', FEW = 5;

/** Goods bought without a purchase price: the sums of the supplier are too small until it is written here. */
export default function NoPrices({ owner, list, onSaved, onOpenOrder }: { owner: string; list: SupplierAccount[]; onSaved: () => void; onOpenOrder?: (o: StatementOrder) => void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [whole, setWhole] = useState(false);
  const goods = list.flatMap(a => a.orders.filter(o => o.date >= SINCE).flatMap(o => o.lines.filter(l => !(l.price > 0)).map(l => ({ a, o, l })))).sort((x, y) => y.o.date.localeCompare(x.o.date));
  if (!goods.length) return null;
  async function save(id: string) {
    const price = readSum(typed[id] ?? '');
    if (!price || busy) return;
    setBusy(id); setError('');
    // Only an empty price is filled: one written in the order meanwhile stays.
    const { data, error: e } = await supabase.from('proforma_items').update({ purchase_price: price }).eq('id', id).eq('owner', owner).or('purchase_price.is.null,purchase_price.eq.0').select('id');
    if (e) setError('Не получилось сохранить цену. Проверьте интернет и попробуйте ещё раз');
    else { if (!data?.length) setError('В этом заказе цена уже есть. Она не изменена'); onSaved(); }
    setBusy('');
  }
  const seen = whole || goods.length <= FEW + 1 ? goods : goods.slice(0, FEW);
  return (
    <section aria-label="Нет цены закупки" className="mt-4 overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)]">
      <div className="px-4 pb-2 pt-3.5"><h2 className="text-[17px] font-semibold tracking-tight text-zinc-900">Нет цены закупки<span className="ml-1.5 text-[15px] font-medium text-zinc-400">{goods.length}</span></h2><p className="text-[13px] text-zinc-500">Напишите, за сколько купили 1 штуку, без VAT</p></div>
      {error && <p role="alert" className="px-4 py-2 text-[14px] text-red-600">{error}</p>}
      <div className="divide-y divide-black/[0.07]">
        {seen.map(({ a, o, l }) => { const name = l.article || l.description || 'Товар'; return (
          <form key={l.id} onSubmit={e => { e.preventDefault(); void save(l.id); }} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <button type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(o)} aria-label={`Открыть заказ ${o.number}`} className="min-w-[180px] flex-1 text-left"><span className="block break-words text-[15px] font-semibold text-zinc-900">{[name, l.brand].filter(Boolean).join(' · ')}</span><span className="block break-words text-[13px] text-zinc-500">{[a.nick.trim() || a.company, o.client || o.number, showDay(o.date), `${l.quantity} шт`].filter(Boolean).join(' · ')}</span></button>
            <div className="ml-auto flex shrink-0 items-center gap-2"><label className="flex h-9 items-center gap-1.5 rounded-[10px] bg-black/[0.05] px-3 focus-within:ring-2 focus-within:ring-accent-600"><input value={typed[l.id] ?? ''} onChange={e => setTyped(t => ({ ...t, [l.id]: e.target.value }))} inputMode="decimal" autoComplete="off" placeholder="0.00" aria-label={`Цена закупки ${name}`} className="w-[76px] bg-transparent text-right text-[16px] tabular-nums text-zinc-900 !shadow-none !outline-none !ring-0" /><span className="text-[13px] text-zinc-500">AED</span></label>
              <button type="submit" disabled={!!busy || !readSum(typed[l.id] ?? '')} aria-label={`Сохранить цену ${name}`} className="h-9 rounded-full bg-accent-600 px-3.5 text-[14px] font-medium text-white transition active:scale-[0.96] disabled:opacity-40">{busy === l.id ? 'Сохраняю…' : 'Сохранить'}</button></div>
          </form>
        ); })}
        {seen.length < goods.length && <button type="button" onClick={() => setWhole(true)} className="min-h-[46px] w-full px-4 text-left text-[15px] text-accent-600 active:bg-black/[0.04]">Показать ещё {goods.length - FEW}</button>}
      </div>
    </section>
  );
}
