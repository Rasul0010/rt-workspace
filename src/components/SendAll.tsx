import { useState } from 'react';
import { Check } from 'lucide-react';
import type { Receiver } from '../lib/payouts';
import type { StatementOrder, SupplierAccount } from '../lib/supplierSums';
import { money } from '../lib/supplierStatement';
import { Window } from './DeliveryView';
import { goodPhone } from './PayoutSheet';

/** One order of a supplier that the bookkeeper has not got yet. */
export interface ToSend { id: string; a: SupplierAccount; o: StatementOrder; name: string; order: string; sum: number; receiver: Receiver }
/** «Отправить всех бухгалтеру»: everyone with a kept ID and number is ticked. The rest are filled in one by one. */
export default function SendAll({ list, onSend, onAdd, onClose }: { list: ToSend[]; onSend: (l: ToSend[], onSent: (i: number) => void) => Promise<void>; onAdd: (r: ToSend) => void; onClose: () => void }) {
  const [off, setOff] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const can = (r: ToSend) => r.receiver.photos.length > 0 && goodPhone(r.receiver.phone), on = (r: ToSend) => can(r) && !off.includes(r.id), chosen = list.filter(on);
  const go = async () => {
    let sent = 0; setBusy(true); setError('');
    try { await onSend(chosen, i => { sent = i + 1; }); onClose(); } catch (e) { setError(`${sent ? `Отправлено ${sent} из ${chosen.length}. ` : ''}${(e as Error).message}`); setBusy(false); }
  };
  return (
    <Window label="Отправить всех бухгалтеру" locked={busy} onClose={() => { if (!busy) onClose(); }}>
      <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">Отправить всех бухгалтеру</p>
      <p className="mt-0.5 text-center text-[14px] text-zinc-500">Бухгалтер увидит только ID, номер и сумму</p>
      <div className="mt-3 max-h-[46vh] divide-y divide-black/[0.08] overflow-y-auto">{list.map(r => (
        <div key={r.id} className="flex items-center gap-3 py-3">
          <button type="button" role="checkbox" aria-checked={on(r)} aria-label={`Отправить: ${r.name}, ${r.order}`} disabled={busy || !can(r)} onClick={() => setOff(on(r) ? [...off, r.id] : off.filter(x => x !== r.id))} className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${on(r) ? 'bg-accent-600 text-white' : 'ring-[1.5px] ring-inset ring-zinc-300'}`}>{on(r) && <Check size={16} strokeWidth={3} />}</button>
          <div className="min-w-0 flex-1"><p className="break-words text-[16px] font-semibold leading-snug tracking-tight text-zinc-900">{r.name}</p><p className="break-words text-[14px] text-zinc-500">{r.order}</p>{!can(r) && <button type="button" disabled={busy} onClick={() => onAdd(r)} aria-label={`Добавить ID и номер: ${r.name}, ${r.order}`} className="-mb-1 py-1.5 text-left text-[14px] font-medium text-accent-600">Добавить ID и номер</button>}</div>
          <p className={`shrink-0 text-[16px] font-semibold tabular-nums ${on(r) ? 'text-zinc-900' : 'text-zinc-400'}`}>{money(r.sum)}</p>
        </div>
      ))}</div>
      <div className="flex items-baseline justify-between gap-3 border-t border-black/[0.08] pt-3"><p className="text-[15px] text-zinc-500">{`Отмечено ${chosen.length} из ${list.length}`}</p><p className="text-[22px] font-bold tabular-nums tracking-tight text-zinc-900">{money(chosen.reduce((n, r) => n + r.sum, 0))} <span className="text-[14px] font-medium text-zinc-500">AED</span></p></div>
      {error && <p role="alert" className="mt-2 text-[14px] text-red-600">{error}</p>}
      <button type="button" disabled={busy || !chosen.length} onClick={() => void go()} className="mt-4 flex h-12 w-full items-center justify-center rounded-full bg-accent-600 text-[17px] font-medium text-white transition disabled:opacity-40">{busy ? 'Отправляю…' : 'Отправить'}</button>
      <button type="button" disabled={busy} onClick={onClose} className="mt-1 h-10 w-full text-[16px] text-accent-600">Отмена</button>
    </Window>
  );
}
