import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { loadOrderLines } from '../lib/orderBoard';
import { offersFor, readyLists, variantsOf, type Variants } from '../lib/priceLists';
import { ADD_FROM_LISTS } from '../lib/dogPrices';

const num = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const some = (l: string[]) => `${l.slice(0, 5).join(', ')}${l.length > 5 ? ` и ещё ${l.length - 5}` : ''}`;

/** The goods of the order checked against the price lists of the suppliers, with the variants to buy them. */
export default function OrderLists({ id, owner, tick, onAsk }: { id: string; owner: string; tick: string; onAsk: (text: string) => void }) {
  const [got, setGot] = useState<{ v: Variants; currency: string; confirmed: boolean } | null>(null);
  useEffect(() => {
    let on = true;
    void (async () => {
      const lists = await readyLists(supabase, owner);
      if (!lists.length) return;
      const o = await loadOrderLines(id, owner), offers = await offersFor(supabase, owner, o.lines.map(l => l.article), lists);
      if (on) setGot({ currency: o.currency, confirmed: o.confirmed, v: variantsOf(o.lines.map(l => ({ article: l.article, brand: l.brand, quantity: l.quantity, buy: l.purchase_price })), offers, o.currency) });
    })().catch(() => undefined);
    return () => { on = false; };
  }, [id, owner, tick]);
  if (!got || !got.v.lines.length) return null;
  const { v, currency: c } = got, names = v.single.slice(0, 8).map(s => s.supplier), others = v.lines.filter(l => l.other);
  const box = 'rounded-xl border border-zinc-200 px-3 py-2', td = 'whitespace-nowrap px-3 py-2 text-right tabular-nums';
  return (
    <section aria-label="Прайс-листы поставщиков" className="pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
        <h3 className="text-[13px] font-semibold text-zinc-900">По прайс-листам: есть {v.found} из {v.lines.length}</h3>
        {v.found > 0 && !got.confirmed && <button type="button" onClick={() => onAsk(ADD_FROM_LISTS)} className="h-9 rounded-full bg-accent-600 px-4 text-[14px] font-medium text-white transition active:scale-[0.97] hover:bg-accent-700">Добавить цены в заказ</button>}
      </div>
      {v.found > 0 && <>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <div className={box}><p className="text-[12px] text-zinc-500">Самые низкие цены</p><p className="text-[15px] font-semibold tabular-nums text-zinc-900">{num(v.cheapest.total)} {c}</p><p className="text-[12px] text-zinc-500">{v.cheapest.suppliers.join(', ')}{v.save > 0 ? `. Дешевле заказа на ${num(v.save)}` : ''}</p></div>
          {v.single.slice(0, 2).map(s => <div key={s.supplier} className={box}><p className="truncate text-[12px] text-zinc-500">Всё у {s.supplier}</p><p className="text-[15px] font-semibold tabular-nums text-zinc-900">{num(s.total)} {c}</p><p className="text-[12px] text-zinc-500">товаров {s.lines} из {v.lines.length}</p></div>)}
        </div>
        <div className="mt-2 overflow-x-auto rounded-xl border border-zinc-200">
          <table className="w-full border-collapse text-[13px]">
            <thead><tr className="bg-zinc-50 text-zinc-500"><th className="px-3 py-2 text-left font-medium">Артикул</th><th className="px-3 py-2 text-right font-medium">Кол-во</th>{names.map(n => <th key={n} className="whitespace-nowrap px-3 py-2 text-right font-medium">{n}</th>)}</tr></thead>
            <tbody>{v.lines.map((l, i) => <tr key={i} className="border-t border-zinc-100"><td className="whitespace-nowrap px-3 py-2"><span className="font-medium text-zinc-900">{l.article}</span> <span className="text-zinc-400">{l.brand}</span></td><td className={td}>{num(l.quantity)}</td>
              {names.map(n => { const o = l.offers.find(x => x.supplier === n); return <td key={n} className={`${td} ${o && o === l.offers[0] && o.stock !== 0 ? 'bg-emerald-50 font-semibold text-emerald-700' : 'text-zinc-700'}`}>{o ? <>{num(o.price)}{o.stock !== null && <span className={`block text-[11.5px] font-normal ${o.stock < l.quantity ? 'text-red-600' : 'text-zinc-400'}`}>{o.stock > 0 ? `в наличии ${num(o.stock)}` : 'нет в наличии'}</span>}</> : <span className="text-zinc-300">—</span>}</td>; })}</tr>)}</tbody>
          </table>
        </div>
      </>}
      <div className="space-y-0.5 pt-1.5 text-[12.5px] text-zinc-600">
        {others.slice(0, 4).map(l => <p key={l.article}>{l.article}: другой бренд {l.other!.brand}, {num(l.other!.price)} {c} у {l.other!.supplier}</p>)}
        {v.short.length > 0 && <p>Не хватает количества: {some(v.short)}</p>}
        {v.missing.length > 0 && <p>Нет в прайс-листах: {some(v.missing)}</p>}
      </div>
    </section>
  );
}
