import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { plural } from '../lib/watchdog';
import { moveAsked } from '../lib/paymentRequests';
import { sameNames, type SameName } from '../lib/supplierNames';
import { addOther, addSupplier, dropOther, type Supplier } from '../lib/suppliers';
import type { SupplierAccount } from '../lib/supplierStatement';

const KEY = 'rt_not_same', FEW = 4;
const read = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
const idOf = (s: SameName) => s.from.toLowerCase();

/** «ARC» and «ARC Auto Parts» are one supplier: the user says so, nothing is joined by itself. The orders stay as they are written. */
export default function SameNames({ owner, list, suppliers, onChanged }: { owner: string; list: SupplierAccount[]; suppliers: Supplier[]; onChanged: (s: Supplier) => void }) {
  const [not, setNot] = useState(read);
  const [whole, setWhole] = useState(false);
  const [chosen, setChosen] = useState<Record<string, number>>({}); // several companies are possible
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [last, setLast] = useState<{ from: string; to: Supplier } | null>(null);
  const found = sameNames(list.map(a => ({ company: a.company, orders: a.orders.length })), suppliers).filter(s => !not.includes(idOf(s)));
  if (!found.length && !last) return null;
  async function run(f: () => Promise<void>) { setBusy(true); setError(''); try { await f(); } catch (e) { setError((e as Error).message); } setBusy(false); }
  const join = (s: SameName, to: SameName['to'][number]) => void run(async () => {
    const id = to.id || (await addSupplier(owner, to.company)).id, now = await addOther(owner, id, s.from);
    moveAsked(owner, s.from, now.company);
    setLast({ from: s.from, to: now }); onChanged(now);
  });
  const apart = () => last && void run(async () => { const now = await dropOther(owner, last.to.id, last.from); setLast(null); onChanged(now); });
  const no = (s: SameName) => { const l = [...not, idOf(s)]; setNot(l); try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* storage unavailable */ } };
  const seen = whole || found.length <= FEW + 1 ? found : found.slice(0, FEW);
  return (
    <section aria-label="Похожие названия" className="mt-4 overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)]">
      <div className="px-4 pb-2 pt-3.5"><h2 className="text-[17px] font-semibold tracking-tight text-zinc-900">Похожие названия{found.length > 0 && <span className="ml-1.5 text-[15px] font-medium text-zinc-400">{found.length}</span>}</h2><p className="text-[13px] text-zinc-500">Это один и тот же поставщик? Заказы и суммы будут вместе</p></div>
      {last && <div role="status" className="flex items-center gap-3 bg-accent-50 px-4 py-2.5 text-[14px] text-accent-800"><span className="min-w-0 flex-1 break-words">Объединено: {last.from} → {last.to.company}</span><button type="button" disabled={busy} onClick={apart} className="h-8 shrink-0 font-medium text-accent-600 disabled:opacity-40">Отменить</button></div>}
      {error && <p role="alert" className="px-4 py-2 text-[14px] text-red-600">{error}</p>}
      <div className="divide-y divide-black/[0.07]">
        {seen.map(s => { const at = chosen[idOf(s)] ?? (s.to.length > 1 ? -1 : 0), to = s.to[at]; return (
          <div key={s.from} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
              <span className="min-w-0 max-w-[45%] shrink-0"><span className="block break-words text-[15px] font-semibold text-zinc-900">{s.from}</span><span className="block text-[13px] text-zinc-500">{plural(s.orders, 'заказ', 'заказа', 'заказов')}</span></span>
              <ArrowRight aria-hidden size={16} className="shrink-0 text-zinc-300" />
              {s.to.length > 1 ? <select value={at} onChange={e => setChosen(c => ({ ...c, [idOf(s)]: Number(e.target.value) }))} aria-label={`С кем объединить ${s.from}`} className="h-9 min-w-0 flex-1 rounded-[10px] bg-black/[0.05] px-2 text-[14px] text-zinc-900 outline-none"><option value={-1} disabled>Выберите компанию</option>{s.to.map((t, i) => <option key={t.company} value={i}>{t.company}</option>)}</select>
                : <span className="min-w-0 flex-1"><span className="block break-words text-[15px] text-zinc-900">{to.company}</span>{!to.id && <span className="block text-[13px] text-zinc-500">Добавится в «Компании»</span>}</span>}
            </div>
            <div className="ml-auto flex shrink-0 gap-1.5"><button type="button" disabled={busy} onClick={() => no(s)} aria-label={`${s.from}: это разные поставщики`} className="h-9 rounded-full px-3.5 text-[14px] font-medium text-zinc-500 transition active:scale-[0.96] hover:bg-black/[0.04]">Нет</button><button type="button" disabled={busy || !to} onClick={() => join(s, to)} aria-label={`Объединить ${s.from}`} className="h-9 rounded-full bg-accent-600 px-3.5 text-[14px] font-medium text-white transition active:scale-[0.96] hover:bg-accent-700 disabled:opacity-40">Объединить</button></div>
          </div>
        ); })}
        {seen.length < found.length && <button type="button" onClick={() => setWhole(true)} className="min-h-[46px] w-full px-4 text-left text-[15px] text-accent-600 active:bg-black/[0.04]">Показать ещё {found.length - FEW}</button>}
      </div>
    </section>
  );
}
