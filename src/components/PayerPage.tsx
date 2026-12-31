import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Camera, Check, FileText, LogOut, MapPin, MessageCircle, Phone, RefreshCw } from 'lucide-react';
import { payerDone, payerUndo, payerList, payerReady, photoLinks, type PayerRow } from '../lib/payouts';
import { enablePush, pushState, type PushState } from '../lib/push';
import { waNumbers, waWeb } from '../lib/whatsapp';
import { money, showDate } from '../lib/supplierStatement';
import { plural } from '../lib/watchdog';
import LangSwitch from './LangSwitch';
import Segments from './Segments';

// The page of the bookkeeper: whom to pay and how much. No supplier and no order: they are not sent to him at all.

interface Person { key: string; ids: string[]; sums: number[]; sum: number; phones: string[]; photos: string[]; proof: string[]; place: string; ready: boolean; at: string; done: string | null }
const dayOf = (at: string) => showDate(new Date(Date.parse(at) + 4 * 36e5).toISOString().slice(0, 10));
/** The same ID stands in one card with one sum, from whatever supplier it came. */
function people(l: PayerRow[]): Person[] {
  const out: Person[] = [];
  for (const p of l) {
    const day = p.done_at ? dayOf(p.done_at) : '', x = out.find(o => (o.done ? dayOf(o.done) : '') === day && o.photos.some(f => p.photos.includes(f)));
    if (!x) { out.push({ key: p.id, ids: [p.id], sums: [p.sum], sum: p.sum, phones: [p.phone], photos: [...p.photos], proof: [...p.proof], place: p.place, ready: !!p.ready_at, at: p.sent_at, done: p.done_at }); continue; }
    x.ids.push(p.id); x.sums.push(p.sum); x.sum = Math.round((x.sum + p.sum) * 100) / 100;
    x.phones = [...new Set([...x.phones, p.phone])]; x.photos = [...new Set([...x.photos, ...p.photos])]; x.proof = [...new Set([...x.proof, ...p.proof])];
    // One more sum came after the place was written: the place stays in the field, he confirms it for the whole sum.
    x.ready = x.ready && !!p.ready_at && x.place === p.place; x.place ||= p.place;
  }
  return out;
}

function Card({ p, links, act }: { p: Person; links: Record<string, string>; act: (f: () => Promise<void>) => Promise<boolean> }) {
  const [place, setPlace] = useState(p.place), [editing, setEditing] = useState(!p.ready), [shot, setShot] = useState<{ file: File; url: string } | null>(null), camera = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);
  const run = async (f: () => Promise<void>) => { setBusy(true); const ok = await act(f); setBusy(false); return ok; };
  const numbers = p.phones.flatMap(x => waNumbers(x)).filter((n, i, l) => l.indexOf(n) === i), round = 'flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-black/[0.05] text-[15px] font-medium text-zinc-900 transition hover:bg-black/[0.08]';
  return (
    <article className="overflow-hidden rounded-[24px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.05)]">
      <div className={`grid gap-px bg-black/[0.04] ${p.photos.length > 1 ? 'grid-cols-2' : ''}`}>
        {p.photos.map(x => <a key={x} href={links[x]} target="_blank" rel="noopener noreferrer" aria-label="Открыть ID" className="flex aspect-[1.586] items-center justify-center bg-zinc-100 text-zinc-500">{x.endsWith('.pdf') ? <span className="flex flex-col items-center gap-1 text-[14px]"><FileText size={30} />PDF</span> : links[x] && <img src={links[x]} alt="ID" className="h-full w-full object-contain" />}</a>)}
      </div>
      <div className="p-5">
        <p className="break-words text-[34px] font-bold leading-tight tabular-nums tracking-tight text-zinc-900">{money(p.sum)} <span className="text-[17px] font-semibold text-zinc-400">AED</span></p>
        {p.sums.length > 1 && <p className="text-[14px] tabular-nums text-zinc-500">{`${plural(p.sums.length, 'запрос', 'запроса', 'запросов')}: ${p.sums.map(money).join(' + ')}`}</p>}
        <p className="mt-0.5 text-[15px] text-zinc-500"><span className="tabular-nums text-zinc-900">{p.phones.join(', ')}</span> · {p.done ? `Выдано ${dayOf(p.done)}` : dayOf(p.at)}</p>
        {!p.done && <>
          {numbers.map(n => <div key={n} className="mt-3">{numbers.length > 1 && <p className="mb-1 text-[13px] tabular-nums text-zinc-500">{`+${n}`}</p>}<div className="flex gap-2"><a href={waWeb(n, '')} target="_blank" rel="noopener noreferrer" className={round}><MessageCircle size={17} />WhatsApp</a><a href={`tel:+${n}`} className={round}><Phone size={17} />Позвонить</a></div></div>)}
          {editing ? <div className="mt-4">
            <textarea value={place} onChange={e => setPlace(e.target.value)} rows={2} maxLength={1000} placeholder="Где и когда забрать деньги" aria-label="Где и когда забрать деньги" className="w-full resize-none rounded-[16px] bg-black/[0.05] px-4 py-3 text-[16px] leading-snug text-zinc-900 !shadow-none !outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-accent-600" />
            <button type="button" disabled={busy || !place.trim()} onClick={() => void run(() => payerReady(p.ids, place))} className="mt-2 h-12 w-full rounded-full bg-accent-600 text-[16px] font-medium text-white transition disabled:opacity-40">Можно забирать</button>
          </div> : <button type="button" onClick={() => setEditing(true)} title="Изменить" className="mt-4 flex w-full items-start gap-2 rounded-[16px] bg-accent-50 px-4 py-3 text-left text-[15px] leading-snug text-accent-700"><MapPin size={18} className="mt-0.5 shrink-0" /><span className="min-w-0 whitespace-pre-line break-words">{p.place}</span></button>}
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Фото выдачи" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) setShot({ file, url: URL.createObjectURL(file) }); }} />
          {shot ? <div className="mt-3"><img src={shot.url} alt="Фото выдачи" className="max-h-[320px] w-full rounded-[16px] bg-black/[0.05] object-contain" /><div className="mt-2 flex gap-2"><button type="button" disabled={busy} onClick={() => camera.current?.click()} className="h-12 flex-1 rounded-full bg-black/[0.05] text-[15px] font-medium text-zinc-900">Переснять</button><button type="button" disabled={busy} onClick={() => void run(() => payerDone(p.ids, shot.file))} className="h-12 flex-[2] rounded-full bg-accent-600 text-[16px] font-medium text-white disabled:opacity-40">{busy ? 'Отправляю…' : `Отправить: выдал ${money(p.sum)}`}</button></div></div>
            : <button type="button" onClick={() => camera.current?.click()} className={`mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-full text-[16px] font-medium transition ${p.ready ? 'bg-accent-600 text-white' : 'bg-black/[0.05] text-zinc-900'}`}><Camera size={19} />Деньги выданы, сделать фото</button>}
        </>}
        {p.done && p.proof.length > 0 && <div className="mt-3 flex gap-2">{p.proof.map(x => <a key={x} href={links[x]} target="_blank" rel="noopener noreferrer" aria-label="Фото выдачи" className="block h-24 w-24 overflow-hidden rounded-[14px] bg-black/[0.05]">{links[x] && <img src={links[x]} alt="Фото выдачи" className="h-full w-full object-cover" />}</a>)}</div>}
        {p.done && Date.now() - Date.parse(p.done) < 55 * 60000 && <button type="button" disabled={busy} onClick={() => void run(() => payerUndo(p.ids))} className="mt-2 text-[15px] text-accent-600">Отменить</button>}
      </div>
    </article>
  );
}

export default function PayerPage({ onLogout }: { onLogout: () => void }) {
  const [list, setList] = useState<PayerRow[] | null>(null), [links, setLinks] = useState<Record<string, string>>({}), [error, setError] = useState(''), [tab, setTab] = useState<'todo' | 'done'>('todo'), [push, setPush] = useState<PushState | null>(null);
  const load = useCallback(async () => { try { const l = await payerList(); setList(l); setError(''); setLinks(await photoLinks(l.flatMap(p => [...p.photos, ...p.proof]))); } catch (e) { setError((e as Error).message); } }, []);
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible') void load(); };
    f(); const t = setInterval(f, 60000); document.addEventListener('visibilitychange', f); void pushState().then(setPush, () => undefined);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); };
  }, [load]);
  const act = async (f: () => Promise<void>) => { setError(''); try { await f(); await load(); return true; } catch (e) { await load(); setError((e as Error).message); return false; } };
  const todo = useMemo(() => people((list ?? []).filter(p => !p.done_at)), [list]), done = useMemo(() => people((list ?? []).filter(p => p.done_at)).sort((a, b) => b.done!.localeCompare(a.done!)), [list]), shown = tab === 'todo' ? todo : done, sum = todo.reduce((n, p) => n + p.sum, 0);
  const icon = 'flex h-10 w-10 items-center justify-center rounded-full text-zinc-500 transition hover:bg-black/[0.05] hover:text-zinc-900';
  return (
    <div className="min-h-screen bg-[#f2f2f7] font-pro">
      <main className="mx-auto max-w-[960px] px-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))]">
        <header className="flex items-center justify-between gap-3"><h1 className="text-[28px] font-bold tracking-tight text-zinc-900">Выплаты</h1><div className="flex items-center gap-1"><LangSwitch /><button type="button" onClick={() => void load()} title="Обновить" aria-label="Обновить" className={icon}><RefreshCw size={19} /></button><button type="button" onClick={onLogout} title="Выйти" aria-label="Выйти" className={icon}><LogOut size={19} /></button></div></header>
        <div className="mt-4 rounded-[24px] bg-accent-600 p-5 text-white"><p className="text-[15px] text-white/75">Нужно выдать</p><p className="mt-0.5 break-words text-[36px] font-bold leading-tight tabular-nums tracking-tight">{list ? money(sum) : '…'} <span className="text-[18px] font-semibold text-white/60">AED</span></p></div>
        {push === 'off' && <button type="button" onClick={() => void enablePush().then(() => setPush('on'), e => setError((e as Error).message))} className="mt-3 flex min-h-[48px] w-full items-center gap-2.5 rounded-[18px] bg-white px-4 text-left text-[15px] font-medium text-accent-700"><Bell size={18} />Включить уведомления о новых выплатах</button>}
        {push === 'need-install' && <p className="mt-3 rounded-[18px] bg-white px-4 py-3 text-[14px] leading-snug text-zinc-500">Чтобы приходили уведомления, добавьте сайт на экран «Домой» и откройте его оттуда</p>}
        <Segments label="Раздел" className="mt-4 w-full sm:w-[340px]" value={tab} onChange={setTab} options={[{ id: 'todo', name: 'К выплате' }, { id: 'done', name: 'Выдано' }]} />
        {error && <p role="alert" className="mt-3 text-[14px] text-red-600">{error}</p>}
        {list && !shown.length && <p className="flex flex-col items-center gap-2 py-16 text-center text-[15px] text-zinc-500"><Check size={28} className="text-accent-600" />{tab === 'todo' ? 'Всё выдано' : 'За последние 30 дней выплат не было'}</p>}
        <div className="mt-4 grid items-start gap-4 sm:grid-cols-2">{shown.map(p => <Card key={p.key} p={p} links={links} act={act} />)}</div>
      </main>
    </div>
  );
}
