import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { WA_HOW, keepWaHow, openWa, waHow, waNumbers, type WaHow } from '../lib/whatsapp';
import type { Supplier } from '../lib/suppliers';
import { AskNotes, tellStuck } from './AskPayment';
import { Window } from './DeliveryView';

/** «WhatsApp» in the card of a supplier: an empty chat with the seller. It asks only when there are several numbers, or the first time on a computer. */
export default function WriteTo({ supplier, className }: { supplier: Supplier; className: string }) {
  const [open, setOpen] = useState(false), [number, setNumber] = useState(''), how = waHow();
  const to = supplier.sellers.flatMap(s => waNumbers(s.phone).map(n => ({ n, who: s.name.trim() }))).filter((x, i, l) => l.findIndex(y => y.n === x.n) === i);
  const icon = <><MessageCircle size={20} />WhatsApp</>, line = 'block w-full rounded-[14px] bg-black/[0.04] px-4 py-2.5 text-left transition hover:bg-black/[0.07]';
  const two = (a: string, b: string) => <><span className="block break-words text-[16px] font-medium text-zinc-900">{a}</span>{b && <span className="block text-[13px] tabular-nums text-zinc-500">{b}</span>}</>;
  const go = (n: string, h: WaHow) => { setOpen(false); keepWaHow(h); openWa(n, '', h, () => tellStuck('')); };
  const pick = (n: string) => { if (how) go(n, how); else { setNumber(n); setOpen(true); } };
  if (!to.length) return <span aria-disabled className={`${className} text-zinc-300`}>{icon}</span>;
  return <>
    <button type="button" aria-haspopup={to.length > 1 || !how ? 'dialog' : undefined} onClick={() => { if (to.length === 1) pick(to[0].n); else { setNumber(''); setOpen(true); } }} className={`${className} text-accent-600 transition`}>{icon}</button>
    <AskNotes />
    {open && <Window label="Написать в WhatsApp" onClose={() => setOpen(false)}>
      <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">Написать в WhatsApp</p>
      <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{supplier.nick.trim() || supplier.company}</p>
      <div className="mt-4 space-y-2">
        {!number ? <><p className="px-1 text-[13px] text-zinc-500">Кому написать</p>{to.map(({ n, who }) => <button key={n} type="button" onClick={() => pick(n)} className={line}>{two(who || `+${n}`, who && `+${n}`)}</button>)}</>
          : <><p className="px-1 text-[13px] text-zinc-500">Через какой WhatsApp писать? Спросим один раз</p>{WA_HOW.map(h => <button key={h.id} type="button" onClick={() => go(number, h.id)} className={line}>{two(h.label, h.about)}</button>)}</>}
        <button type="button" onClick={() => setOpen(false)} className="h-10 w-full text-[16px] text-accent-600">Отмена</button>
      </div>
    </Window>}
  </>;
}
