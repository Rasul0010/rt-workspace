import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, X } from 'lucide-react';
import { RECEIPT_TYPES, openReceipt, type Receipt } from '../lib/supplierDelivery';

/** Bank receipts of one payment: open, add, delete. */
export default function Receipts({ about, list, onAdd, onRemove, onClose }: { about: string; list: Receipt[]; onAdd: (f: File) => Promise<void>; onRemove: (r: Receipt) => Promise<void>; onClose: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false), [sure, setSure] = useState(''), [error, setError] = useState('');
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [busy, onClose]);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError((e as Error).message); } setBusy(false); setSure(''); };
  return createPortal(
    <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-[16vh]" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Чек" className="w-full max-w-[340px] rounded-[26px] bg-white p-5 shadow-[0_24px_64px_rgb(0_0_0_/_0.28)]">
        <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">Чек из банка</p>
        <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{about}</p>
        <div className="mt-4 space-y-2">
          {list.map(r => <div key={r.id} className="flex items-center gap-1 rounded-[14px] bg-black/[0.04] pr-2">
            <button type="button" onClick={() => openReceipt(r, e => setError(e.message))} title="Открыть" className="flex min-w-0 flex-1 items-center gap-2.5 px-3.5 py-3 text-left"><FileText size={19} className="shrink-0 text-accent-600" /><span className="min-w-0 truncate text-[15px] text-zinc-900">{r.name}</span></button>
            {sure === r.id ? <button type="button" disabled={busy} onClick={() => void run(() => onRemove(r))} className="h-7 shrink-0 rounded-full bg-red-50 px-2.5 text-[12px] font-medium text-red-600">Удалить</button> : <button type="button" onClick={() => setSure(r.id)} title="Удалить файл" aria-label={`Удалить файл ${r.name}`} className="shrink-0 rounded-full p-1.5 text-zinc-400"><X size={15} /></button>}
          </div>)}
          <input ref={picker} type="file" accept={RECEIPT_TYPES} className="hidden" aria-label="Файл чека" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => onAdd(f)); }} />
          <button type="button" disabled={busy} onClick={() => picker.current?.click()} className={`h-12 w-full rounded-full text-[17px] font-medium transition active:scale-[0.98] disabled:opacity-40 ${list.length ? 'bg-accent-50 text-accent-700' : 'bg-accent-600 text-white'}`}>{busy ? 'Подождите…' : list.length ? 'Добавить ещё' : 'Добавить фото или PDF'}</button>
          <button type="button" disabled={busy} onClick={onClose} className="h-10 w-full text-[16px] text-accent-600 active:opacity-50">Закрыть</button>
        </div>
        {error && <p role="alert" className="text-center text-[14px] text-red-600">{error}</p>}
      </div>
    </div>, document.body);
}
