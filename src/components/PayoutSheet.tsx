import { useEffect, useRef, useState } from 'react';
import { Check, FileText, Plus, X } from 'lucide-react';
import type { Supplier } from '../lib/suppliers';
import { refsOf } from '../lib/supplierDelivery';
import { ID_TYPES, MOST_PHOTOS, addPhoto, photoLinks, useReceivers, type Receiver } from '../lib/payouts';
import { GROUP, GROUP_TITLE } from '../lib/sheet';
import { AskWhatsapp, amount, readSum } from './AskPayment';
import { Window } from './DeliveryView';

const MAIN = 'flex h-12 w-full items-center justify-center rounded-full bg-accent-600 text-[17px] font-medium text-white transition disabled:opacity-40';

/** Up to four photos of the ID, or a PDF. They are chosen, or dragged here from the desktop. */
export function IdPhotos({ photos: now, whole, onChange, onError, onBusy }: { photos: string[]; /** in a window of its own: may be dropped anywhere on the screen */ whole?: boolean; onChange: (photos: string[]) => void; onError: (t: string) => void; onBusy: (b: boolean) => void }) {
  const [links, setLinks] = useState<Record<string, string>>({}), [loading, setLoading] = useState(false), input = useRef<HTMLInputElement>(null), names = now.join('|');
  useEffect(() => { let on = true; if (names) void photoLinks(names.split('|')).then(l => { if (on) setLinks(l); }, () => undefined); return () => { on = false; }; }, [names]);
  const add = async (files: File[]) => {
    onError(''); setLoading(true); onBusy(true);
    const photos = [...now];
    try { for (const f of files.slice(0, MOST_PHOTOS - photos.length)) photos.push(await addPhoto(f)); } catch (e) { onError((e as Error).message); }
    setLoading(false); onBusy(false);
    if (photos.length > now.length) onChange([...new Set(photos)]);
  };
  const box = useRef<HTMLDivElement>(null), [over, setOver] = useState(false), drop = useRef<(files: File[]) => void>(() => undefined);
  drop.current = files => { if (loading || !files.length) return; if (now.length >= MOST_PHOTOS) onError(`Можно до ${MOST_PHOTOS} фото`); else void add(files); };
  useEffect(() => {
    // Dropped past the place, a file must not open instead of the site: what is typed would be lost.
    const mine = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files') && !e.defaultPrevented, here = (e: DragEvent) => !!whole || !!box.current?.contains(e.target as Node);
    const move = (e: DragEvent) => { if (!mine(e)) { setOver(false); return; } e.preventDefault(); const ok = here(e); e.dataTransfer!.dropEffect = ok ? 'copy' : 'none'; setOver(ok); };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const put = (e: DragEvent) => { setOver(false); if (!mine(e)) return; e.preventDefault(); if (here(e)) drop.current([...e.dataTransfer!.files]); };
    window.addEventListener('dragover', move); window.addEventListener('dragleave', leave); window.addEventListener('drop', put);
    return () => { window.removeEventListener('dragover', move); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', put); };
  }, [whole]);
  return (
      <div ref={box} className="flex flex-wrap gap-2">
        {now.map(p => (
          <div key={p} className="relative h-[84px] w-[128px] overflow-hidden rounded-[14px] bg-black/[0.05]">
            <a href={links[p]} target="_blank" rel="noopener noreferrer" aria-label="Открыть ID" className="flex h-full w-full items-center justify-center text-zinc-500">{p.endsWith('.pdf') ? <FileText size={26} /> : links[p] && <img src={links[p]} alt="ID" className="h-full w-full object-cover" />}</a>
            <button type="button" onClick={() => onChange(now.filter(x => x !== p))} aria-label="Убрать ID" className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white"><X size={14} /></button>
          </div>
        ))}
        {now.length < MOST_PHOTOS && <button type="button" disabled={loading} onClick={() => input.current?.click()} className={`flex h-[84px] items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] border-dashed text-[14px] font-medium text-accent-600 transition disabled:opacity-50 ${over ? 'border-accent-600 bg-accent-600/10' : 'border-black/15 hover:bg-black/[0.02]'} ${now.length ? 'w-[84px]' : 'w-full'}`} aria-label="Добавить фото ID"><Plus size={18} className="shrink-0" />{!now.length && (loading ? 'Загружаю…' : over ? 'Отпустите, чтобы добавить' : <span className="text-left leading-tight">Фото ID получателя<span className="hidden text-[12px] font-normal text-zinc-500 [@media(hover:hover)]:block">Нажмите или перетащите сюда</span></span>)}</button>}
        <input ref={input} type="file" multiple accept={ID_TYPES} className="hidden" aria-label="Файл ID" onChange={e => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) void add(l); }} />
      </div>
  );
}

/** The ID of the one who comes for the money, and his number. Kept at the supplier, so it is asked once. */
function ReceiverFields({ value, whole, known, onChange, onError, onBusy }: { value: Receiver; whole?: boolean; /** the ID kept with this number */ known: (phone: string) => string[]; onChange: (r: Receiver) => void; onError: (t: string) => void; onBusy: (b: boolean) => void }) {
  return (
    <div>
      <IdPhotos photos={value.photos} whole={whole} onChange={photos => onChange({ ...value, photos })} onError={onError} onBusy={onBusy} />
      <input type="tel" inputMode="tel" autoComplete="off" value={value.phone} onChange={e => { const phone = e.target.value; onChange({ phone, photos: value.photos.length ? value.photos : known(phone) }); }} maxLength={60} placeholder="Номер получателя" aria-label="Номер получателя" className="mt-2 h-12 w-full rounded-[14px] bg-black/[0.05] px-4 text-[16px] text-zinc-900 !shadow-none !outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-accent-600" />
    </div>
  );
}
export const goodPhone = (p: string) => p.replace(/\D/g, '').length >= 7;

/** First the bookkeeper gets the ID, the number and the sum, then the supplier is told how to receive the money. */
export default function PayoutSheet({ supplier, name, order, sum, now, known, sent, owed, onSaveReceiver, onSend, onAsked, onClose }: { supplier?: Supplier; name: string; order: string; sum: number; now: Receiver; known: (phone: string) => string[]; /** he has it already */ sent: boolean; /** the whole debt; 0 = some prices are not known */ owed: number; onSaveReceiver: (r: Receiver) => Promise<void>; onSend: (sum: number, r: Receiver) => Promise<void>; onAsked: (sum: number) => void; onClose: () => void }) {
  const [typed, setTyped] = useState(amount(sum)), [r, setR] = useState(now), [busy, setBusy] = useState(false), [error, setError] = useState(''), [step, setStep] = useState<'send' | 'tell'>('send');
  const asking = readSum(typed), can = asking > 0 && r.photos.length > 0 && goodPhone(r.phone), dirty = r.phone !== now.phone || r.photos.join() !== now.photos.join();
  const go = async () => { setBusy(true); setError(''); try { if (dirty) await onSaveReceiver(r); await onSend(asking, r); onAsked(asking); setStep('tell'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  // What is typed about the receiver is kept, also when nothing is sent yet.
  const close = () => { if (busy) return; if (dirty && step === 'send') void onSaveReceiver(r).catch(() => undefined); onClose(); };
  if (step === 'tell') return (
    <Window label="Сообщить поставщику" onClose={onClose}>
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-accent-600 text-white"><Check size={26} strokeWidth={2.6} /></span>
      <p className="mt-3 text-center text-[20px] font-bold tracking-tight text-zinc-900">Бухгалтеру отправлено</p>
      <p className="mt-0.5 text-center text-[14px] text-zinc-500">Теперь сообщите поставщику</p>
      <div className="mt-4 space-y-2"><AskWhatsapp supplier={supplier} asking={asking} order={order} onDone={onClose} /></div>
      <button type="button" onClick={onClose} className="mt-1 h-10 w-full text-[16px] text-accent-600">Готово</button>
    </Window>
  );
  return (
    <Window label="Запросить оплату" locked={busy} onClose={close}>
      <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">Отправить бухгалтеру</p>
      <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{[name, order].filter(Boolean).join(' · ')}</p>
      <label className="mt-4 flex h-16 items-center gap-2 rounded-[16px] bg-black/[0.05] px-4 focus-within:ring-2 focus-within:ring-accent-600">
        <input value={typed} onChange={e => setTyped(e.target.value)} onFocus={e => e.target.select()} onBlur={() => { if (asking) setTyped(amount(asking)); }} inputMode="decimal" autoComplete="off" aria-label="Сумма запроса" className="min-w-0 flex-1 bg-transparent text-[28px] font-bold tabular-nums tracking-tight text-zinc-900 !shadow-none !outline-none !ring-0" />
        <span className="shrink-0 text-[16px] font-medium text-zinc-500">AED</span>
      </label>
      {Math.abs(asking - sum) > 0.004 && <button type="button" onClick={() => setTyped(amount(sum))} className="mt-1.5 px-1 text-[14px] text-accent-600">{`Вернуть ${amount(sum)}`}</button>}
      <p className="mb-2 mt-4 px-1 text-[14px] font-medium text-zinc-900">Кто получит деньги</p>
      <ReceiverFields value={r} whole known={known} onChange={setR} onError={setError} onBusy={setBusy} />
      <p className="mt-2 px-1 text-[13px] leading-snug text-zinc-500">Бухгалтер увидит только ID, номер и сумму</p>
      {can && (asking < owed - 0.004 || !owed) && <p className="mt-2 px-1 text-[13px] leading-snug text-zinc-500">{owed ? 'Это часть долга. После выдачи заказ сам не отметится оплаченным' : 'Не все цены указаны. После выдачи заказ сам не отметится оплаченным'}</p>}
      {error && <p role="alert" className="mt-2 px-1 text-[14px] text-red-600">{error}</p>}
      <button type="button" disabled={!can || busy} onClick={() => void go()} className={`${MAIN} mt-4`}>{busy ? 'Подождите…' : sent ? 'Отправить заново' : 'Отправить бухгалтеру'}</button>
      <details className="mt-2"><summary className="flex h-10 cursor-pointer list-none items-center justify-center text-[15px] text-accent-600 [&::-webkit-details-marker]:hidden">Только написать поставщику</summary><div className="space-y-2 pt-1"><AskWhatsapp supplier={supplier} asking={asking} order={order} onAsked={onAsked} onDone={close} /></div></details>
      <button type="button" disabled={busy} onClick={close} className="h-10 w-full text-[16px] text-accent-600">Отмена</button>
    </Window>
  );
}

/** The photo the bookkeeper sent when he gave the money. */
export function ProofWindow({ name, sum, photos, onClose }: { name: string; sum: string; photos: string[]; onClose: () => void }) {
  const [links, setLinks] = useState<Record<string, string>>({}), key = photos.join('|');
  useEffect(() => { let on = true; void photoLinks(key.split('|')).then(l => { if (on) setLinks(l); }, () => undefined); return () => { on = false; }; }, [key]);
  return (
    <Window label="Фото выдачи" wide onClose={onClose}>
      <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">Деньги выданы</p>
      <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{`${name} · ${sum}`}</p>
      <div className="mt-4 space-y-3">{photos.map(p => <a key={p} href={links[p]} target="_blank" rel="noopener noreferrer" className="block min-h-[160px] overflow-hidden rounded-[16px] bg-black/[0.05]">{links[p] && <img src={links[p]} alt="Фото выдачи" className="max-h-[60vh] w-full object-contain" />}</a>)}</div>
      <button type="button" onClick={onClose} className="mt-2 h-10 w-full text-[16px] text-accent-600">Закрыть</button>
    </Window>
  );
}

/** In the card of a supplier: who comes for the money. */
export function ReceiverCard({ owner, supplier }: { owner: string; supplier: Supplier }) {
  const all = useReceivers(owner), refs = refsOf(supplier, ''), saved = all.of(refs), [v, setV] = useState<Receiver | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  if (all.ready !== 'ok') return null;
  const r = v ?? saved, dirty = r.phone.trim() !== saved.phone || r.photos.join() !== saved.photos.join();
  const save = async (x: Receiver) => { setBusy(true); setError(''); try { await all.save(refs, x); setV(null); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <section>
      <h3 className={GROUP_TITLE}>Кто получает деньги</h3>
      <div className={`${GROUP} p-3.5`}>
        <ReceiverFields value={r} known={all.known} onChange={x => { setV(x); if (x.photos.join() !== r.photos.join()) void save(x); }} onError={setError} onBusy={setBusy} />
        {error && <p role="alert" className="mt-2 text-[14px] text-red-600">{error}</p>}
        {dirty && <button type="button" disabled={busy} onClick={() => void save(r)} className="mt-2 h-10 w-full rounded-full bg-accent-600 text-[15px] font-medium text-white transition disabled:opacity-40">{busy ? 'Сохраняю…' : 'Сохранить'}</button>}
      </div>
    </section>
  );
}
