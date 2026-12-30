import { useState } from 'react';
import { Check } from 'lucide-react';
import type { StatementOrder } from '../lib/supplierStatement';
import { sameLine, type Short } from '../lib/supplierDelivery';
import { Window } from './DeliveryView';

interface Mark { got: number; bad: number }
const num = (t: string, max: number) => Math.min(max, Math.max(0, Number(t.replace(',', '.').replace(/[^\d.]/g, '')) || 0));

/** What came with the delivery, line by line. Nothing ticked and «Всё привезли» = the whole order. */
export default function CheckGoods({ name, order, before, onSave, onClear, onClose }: { name: string; order: StatementOrder; /** what was short after the last delivery; null: nothing came yet */ before: Short[] | null; onSave: (short: Short[]) => Promise<void>; onClear: () => Promise<void>; onClose: () => void }) {
  const [first] = useState(() => Object.fromEntries(order.lines.map((l): [string, Mark] => { const s = before?.find(x => sameLine(x, l)); return [l.id, before ? (s ? { got: Math.min(s.got, l.quantity), bad: s.bad } : { got: l.quantity, bad: 0 }) : { got: 0, bad: 0 }]; })));
  const [marks, setMarks] = useState<Record<string, Mark>>(first);
  const [part, setPart] = useState<string[]>([]); // lines where the numbers are typed
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const full = (id: string, want: number) => marks[id].got - marks[id].bad >= want, touched = (id: string) => marks[id].got > 0;
  const none = order.lines.every(l => !touched(l.id)), done = order.lines.filter(l => full(l.id, l.quantity)).length, all = done === order.lines.length;
  const short = none ? [] : order.lines.filter(l => !full(l.id, l.quantity)).map((l): Short => ({ id: l.id, article: l.article, brand: l.brand, got: marks[l.id].got, bad: marks[l.id].bad }));
  const set = (id: string, m: Partial<Mark>) => setMarks(x => ({ ...x, [id]: { ...x[id], ...m } }));
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); } };
  const field = (id: string, title: string, label: string, value: number, max: number, go: (n: number) => void) => <label className="flex items-center gap-1.5 text-[13px] text-zinc-500">{title}<input key={`${id}${max}`} defaultValue={value || ''} onChange={e => go(num(e.target.value, max))} inputMode="decimal" autoComplete="off" placeholder="0" aria-label={label} className="h-9 w-[60px] rounded-[10px] bg-black/[0.05] px-2 text-center text-[16px] tabular-nums text-zinc-900 !shadow-none !outline-none focus:ring-2 focus:ring-accent-600" /></label>;
  return (
    <Window label="Что привезли" wide locked={busy || JSON.stringify(marks) !== JSON.stringify(first)} onClose={onClose}>
      <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">Что привезли</p>
      <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{[name, order.client, `Заказ ${order.number || 'без номера'}`].filter(Boolean).join(' · ')}</p>
      <div className="mt-4 flex items-center justify-between px-1 text-[14px]"><span className="tabular-nums text-zinc-500">Отмечено {done} из {order.lines.length}</span><button type="button" onClick={() => { setPart([]); setMarks(Object.fromEntries(order.lines.map(l => [l.id, { got: all ? 0 : l.quantity, bad: 0 }]))); }} className="font-medium text-accent-600 active:opacity-50">{all ? 'Снять все' : 'Отметить все'}</button></div>
      <div className="mt-2 max-h-[46vh] divide-y divide-black/[0.07] overflow-y-auto rounded-[16px] bg-black/[0.03]">
        {order.lines.map(l => { const m = marks[l.id], ok = full(l.id, l.quantity), title = l.article || l.description || 'Товар', some = touched(l.id) && !ok, typing = part.includes(l.id); return (
          <div key={l.id} className="px-3.5 py-2.5">
            <div className="flex items-center gap-3">
              <button type="button" role="checkbox" aria-checked={ok} aria-label={`Привезли ${title}`} onClick={() => { setPart(p => p.filter(x => x !== l.id)); set(l.id, ok ? { got: 0, bad: 0 } : { got: l.quantity, bad: 0 }); }} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${ok ? 'bg-accent-600 text-white' : some ? 'bg-amber-400' : 'ring-[1.5px] ring-inset ring-zinc-300'}`}>{ok && <Check size={15} strokeWidth={3} />}</span>
                <span className="min-w-0"><span className="block break-words text-[15px] font-medium text-zinc-900">{[title, l.brand].filter(Boolean).join(' · ')}</span><span className={`block text-[13px] tabular-nums ${some ? 'text-amber-700' : 'text-zinc-500'}`}>{some ? [`привезли ${m.got} из ${l.quantity}`, m.bad > 0 && `брак ${m.bad}`].filter(Boolean).join(', ') : `${l.quantity} шт`}</span></span>
              </button>
              {!typing && <button type="button" onClick={() => setPart(p => [...p, l.id])} aria-label={`Часть или брак ${title}`} className="h-8 shrink-0 text-[13px] text-accent-600 active:opacity-50">Часть, брак</button>}
            </div>
            {typing && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 pl-9">{field(l.id, 'Привезли', `Сколько привезли ${title}`, m.got, l.quantity, n => set(l.id, { got: n, bad: Math.min(m.bad, n) }))}{field(l.id + 'b', 'Из них брак', `Сколько с браком ${title}`, m.bad, l.quantity, n => set(l.id, { bad: Math.min(n, m.got) }))}</div>}
          </div>
        ); })}
      </div>
      {error && <p role="alert" className="mt-2 px-1 text-[14px] text-red-600">{error}</p>}
      <button type="button" disabled={busy} onClick={() => void run(() => onSave(short))} className="mt-4 h-12 w-full rounded-full bg-accent-600 text-[17px] font-medium text-white transition active:scale-[0.98] disabled:opacity-40">{busy ? 'Сохраняю…' : short.length ? `Сохранить, не хватает: ${short.length}` : 'Всё привезли'}</button>
      <button type="button" disabled={busy} onClick={onClose} className="mt-1 h-10 w-full text-[16px] text-accent-600 active:opacity-50">Отмена</button>
      {before && <button type="button" disabled={busy} onClick={() => void run(onClear)} className="h-9 w-full text-[14px] text-zinc-500 active:opacity-50">Ничего не привозили, снять отметку</button>}
    </Window>
  );
}
