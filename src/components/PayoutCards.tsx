import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Camera, Check, CreditCard, FileText, MessageCircle, MessageSquare, Phone, UserRound, Users, Wallet, X } from 'lucide-react';
import { FAIL_WHY, eraseCancelled, eraseNote, failName, ownCancelled, payerDone, payerFail, payerUndo, payoutBalance, photoLinks, usePayouts, type Cancelled, type PayerRow, type PayoutKind } from '../lib/payouts';
import { askedHere, askedKey, pullAsked, setAsked } from '../lib/paymentRequests';
import { isCalled, type Supplier } from '../lib/suppliers';
import { waChoices, waNumbers } from '../lib/whatsapp';
import { money, showDate } from '../lib/supplierStatement';
import { plural } from '../lib/watchdog';
import { amount, readSum } from './AskPayment';
import { Window } from './DeliveryView';
import { IdPhotos } from './PayoutSheet';
import Bones from './Bones';
import Segments from './Segments';
import { type OpenOrder } from './SupplierStatement';

// Whom to pay in cash and what is paid already. The bookkeeper sees it on his page, the owner in «Поставщики → Бухгалтер».

type Act = (f: () => Promise<void>) => Promise<boolean>;
export interface PayoutLine { name: string; order: string; onOpen?: () => void }
export type PayoutCard = PayerRow & { line?: PayoutLine };
interface Person { key: string; kind: PayoutKind; name: string; note: string; ids: string[]; sums: number[]; sum: number; phones: string[]; photos: string[]; proof: string[]; /** only for the owner: whose money it is */ lines: PayoutLine[]; at: string; done: string | null; failed: string; failedAt: string }
const dayOf = (at: string) => showDate(new Date(Date.parse(at) + 4 * 36e5).toISOString().slice(0, 10));
/** The same ID stands in one card with one sum, from whatever supplier it came. What is given stays as it was given: one press, one card. */
function people(l: PayoutCard[]): Person[] {
  const out: Person[] = [];
  for (const p of l) {
    const x = out.find(o => o.kind === p.kind && (o.done ?? '') === (p.done_at ?? '') && o.photos.some(f => p.photos.includes(f)) && !!o.lines.length === !!p.line);
    if (!x) { out.push({ key: p.id, kind: p.kind, name: p.name, note: p.note, ids: [p.id], sums: [p.sum], sum: p.sum, phones: [p.phone], photos: [...p.photos], proof: [...p.proof], lines: p.line ? [p.line] : [], at: p.sent_at, done: p.done_at, failed: p.failed ?? '', failedAt: p.failed_at ?? '' }); continue; }
    if (p.failed && !x.failed) { x.failed = p.failed; x.failedAt = p.failed_at ?? ''; }
    x.ids.push(p.id); x.sums.push(p.sum); if (p.line) x.lines.push(p.line); x.sum = Math.round((x.sum + p.sum) * 100) / 100;
    if (p.name && !x.name.split(', ').includes(p.name)) x.name = [x.name, p.name].filter(Boolean).join(', ');
    if (p.note && !x.note.split('\n').includes(p.note)) x.note = [x.note, p.note].filter(Boolean).join('\n');
    x.phones = [...new Set([...x.phones, p.phone])]; x.photos = [...new Set([...x.photos, ...p.photos])]; x.proof = [...new Set([...x.proof, ...p.proof])];
  }
  return out;
}

/** The bookkeeper tells why the money was not given. */
function FailForm({ busy, onFail, onClose }: { busy: boolean; onFail: (why: string) => void; onClose: () => void }) {
  const [other, setOther] = useState<string | null>(null), pill = 'min-h-[44px] rounded-full bg-black/[0.05] px-4 text-[15px] font-medium text-zinc-900 transition hover:bg-black/[0.08] disabled:opacity-40';
  return (
    <div role="group" aria-label="Почему не выдали?" className="mt-3 rounded-[18px] border border-black/[0.08] p-3">
      <p className="px-1 text-[15px] font-semibold tracking-tight text-zinc-900">Почему не выдали?</p>
      {other === null ? <div className="mt-2 grid gap-2">{FAIL_WHY.map(w => <button key={w.id} type="button" disabled={busy} onClick={() => onFail(w.id)} className={pill}>{w.name}</button>)}<button type="button" disabled={busy} onClick={() => setOther('')} className={pill}>Другая причина</button></div>
        : <><textarea autoFocus value={other} onChange={e => setOther(e.target.value)} rows={2} maxLength={200} placeholder="Напишите, что случилось" aria-label="Причина" className="mt-2 w-full resize-none rounded-[14px] bg-black/[0.05] px-4 py-3 text-[16px] leading-snug text-zinc-900 !shadow-none !outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-accent-600" /><button type="button" disabled={busy || !other.trim()} onClick={() => onFail(other.trim())} className="mt-1 h-11 w-full rounded-full bg-accent-600 text-[15px] font-medium text-white disabled:opacity-40">Отправить</button></>}
      <button type="button" disabled={busy} onClick={onClose} className="mt-1 h-10 w-full text-[15px] text-accent-600">Отмена</button>
    </div>
  );
}

function Card({ p, links, act, onOff, onAgain }: { /** the owner asks to try once more */ onAgain?: (ids: string[]) => Promise<void>; p: Person; links: Record<string, string>; act?: Act; /** the owner takes it back */ onOff?: (ids: string[]) => Promise<void> }) {
  const [shot, setShot] = useState<{ file: File; url: string } | null>(null), camera = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false), [sure, setSure] = useState(false), [one, setOne] = useState(''), [chat, setChat] = useState(''), [failing, setFailing] = useState(false), took = p.kind !== 'out', own = p.kind === 'own', card = p.kind === 'card';
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);
  const run = async (f: () => Promise<void>) => { setBusy(true); const ok = !!act && await act(f); setBusy(false); return ok; };
  const drop = (ids: string[]) => { setBusy(true); void onOff?.(ids).finally(() => { setBusy(false); setSure(false); setOne(''); }); };
  const numbers = p.phones.flatMap(x => waNumbers(x)).filter((n, i, l) => l.indexOf(n) === i), round = 'flex h-10 flex-1 items-center justify-center gap-2 rounded-full bg-black/[0.05] text-[14px] font-medium text-zinc-900 transition hover:bg-black/[0.08]';
  return (
    <article className="overflow-hidden rounded-[24px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.05)]">
      <div className={`grid gap-px bg-black/[0.04] ${p.photos.length > 1 ? 'grid-cols-2' : ''}`}>
        {p.photos.map(x => <a key={x} href={links[x]} target="_blank" rel="noopener noreferrer" aria-label="Открыть ID" className="flex aspect-[1.586] items-center justify-center bg-zinc-100 text-zinc-500">{x.endsWith('.pdf') ? <span className="flex flex-col items-center gap-1 text-[14px]"><FileText size={30} />PDF</span> : links[x] && <img src={links[x]} alt="ID" className="h-full w-full object-contain" />}</a>)}
      </div>
      <div className="p-4">
        {(took || p.name) && <p className="break-words text-[15px] font-semibold tracking-tight text-zinc-900">{card ? 'Снять с карты' : own ? act ? 'Лично вам' : 'Бухгалтеру лично' : <><span className="font-normal text-zinc-500">{took ? 'Получить от' : 'Выдать'}</span> {p.name}</>}</p>}
        <p className="break-words text-[24px] font-bold leading-tight tabular-nums tracking-tight text-zinc-900">{money(p.sum)} <span className="text-[13px] font-semibold text-zinc-400">AED</span></p>
        {p.lines.length > 0 ? <div className="mb-1 mt-1.5 divide-y divide-black/[0.06] border-y border-black/[0.06]">{p.lines.map((o, i) => <div key={p.ids[i]} className="flex items-center gap-1"><button type="button" disabled={!o.onOpen} onClick={o.onOpen} className="flex min-w-0 flex-1 items-baseline justify-between gap-3 py-2 text-left"><span className="min-w-0"><span className="block break-words text-[15px] font-semibold tracking-tight text-zinc-900">{o.name}</span><span className="block text-[14px] text-zinc-500">{o.order}</span></span><span className="shrink-0 text-[14px] tabular-nums text-zinc-900">{money(p.sums[i])}</span></button>{onOff && !p.done && p.ids.length > 1 && (one === p.ids[i] ? <button type="button" disabled={busy} onClick={() => drop([p.ids[i]])} className="shrink-0 pl-2 text-[14px] font-medium text-red-600">Точно отменить?</button> : <button type="button" onClick={() => setOne(p.ids[i])} aria-label={`Отменить запрос: ${o.name}`} title="Отменить запрос" className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-black/[0.05] hover:text-zinc-700"><X size={17} /></button>)}</div>)}</div> : p.sums.length > 1 && <p className="text-[14px] tabular-nums text-zinc-500">{`${plural(p.sums.length, 'запрос', 'запроса', 'запросов')}: ${p.sums.map(money).join(' + ')}`}</p>}
        <p className="mt-0.5 text-[14px] text-zinc-500">{p.phones.some(Boolean) && <><span className="tabular-nums text-zinc-900">{p.phones.filter(Boolean).join(', ')}</span> · </>}{p.done ? card ? `Снято ${dayOf(p.done)}` : took ? `Получено ${dayOf(p.done)}` : `Выдано ${dayOf(p.done)}${!p.proof.length && Date.now() - Date.parse(p.done) < 89 * 864e5 ? ', без фото' : ''}` : `${dayOf(p.at)}, ${timeOf(p.at)}`}</p>
        {p.note && <p className="mt-2 whitespace-pre-line break-words rounded-[14px] bg-black/[0.03] px-3.5 py-2.5 text-[14px] leading-snug text-zinc-900">{p.note}</p>}
        {!p.done && p.failed && <div role="status" className="mt-3 rounded-[14px] bg-red-50 px-3.5 py-2.5 text-[14px] leading-snug text-red-700"><p className="font-semibold">{act ? 'Вы отметили: не выдано' : 'Бухгалтер не выдал'}</p><p className="break-words"><span>{failName(p.failed)}</span>{p.failedAt && ` · ${dayOf(p.failedAt)}, ${timeOf(p.failedAt)}`}</p>
          {act ? <button type="button" disabled={busy} onClick={() => void run(() => payerFail(p.ids, ''))} className="-mb-1 mt-0.5 py-1.5 font-medium text-accent-700">Убрать отметку</button> : onAgain && <button type="button" disabled={busy} onClick={() => { setBusy(true); void onAgain(p.ids).finally(() => setBusy(false)); }} className="-mb-1 mt-0.5 py-1.5 font-medium text-accent-700 disabled:opacity-40">Попросить выдать ещё раз</button>}</div>}
        {!p.done && <>
          {numbers.map(n => <div key={n} className="mt-3">{numbers.length > 1 && <p className="mb-1 text-[13px] tabular-nums text-zinc-500">{`+${n}`}</p>}{chat === n && <div role="group" aria-label="Через какой WhatsApp?" className="mb-2"><p className="mb-1.5 text-[13px] text-zinc-500">Через какой WhatsApp?</p><div className="flex gap-2">{waChoices(n).map(w => <a key={w.label} href={w.href} target={w.target} onClick={() => setTimeout(() => setChat(''), 500)} className="flex min-h-[44px] flex-1 items-center justify-center rounded-full bg-accent-600 px-3 text-center text-[14px] font-medium leading-tight text-white">{w.label}</a>)}</div></div>}<div className="flex gap-2"><button type="button" aria-expanded={chat === n} onClick={() => setChat(chat === n ? '' : n)} className={round}><MessageCircle size={17} />WhatsApp</button><a href={`tel:+${n}`} className={round}><Phone size={17} />Позвонить</a></div></div>)}
          {act && took && (sure ? <div className="mt-3 flex gap-2"><button type="button" disabled={busy} onClick={() => setSure(false)} className="h-11 flex-1 rounded-full bg-black/[0.05] text-[15px] font-medium text-zinc-900">Нет</button><button type="button" disabled={busy} onClick={() => void run(() => payerDone(p.ids, null))} className="h-11 flex-[2] rounded-full bg-accent-600 text-[15px] font-medium text-white disabled:opacity-40">{card ? `Да, снял ${money(p.sum)}` : `Да, получил ${money(p.sum)}`}</button></div> : <button type="button" onClick={() => setSure(true)} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-accent-600 text-[15px] font-medium text-white transition"><Check size={19} />{card ? 'Снял' : 'Получил'}</button>)}
          {act && !took && <><input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Фото выдачи" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) setShot({ file, url: URL.createObjectURL(file) }); }} />
          {shot ? <div className="mt-3"><img src={shot.url} alt="Фото выдачи" className="max-h-[320px] w-full rounded-[16px] bg-black/[0.05] object-contain" /><div className="mt-2 flex gap-2"><button type="button" disabled={busy} onClick={() => camera.current?.click()} className="h-11 flex-1 rounded-full bg-black/[0.05] text-[14px] font-medium text-zinc-900">Переснять</button><button type="button" disabled={busy} onClick={() => void run(() => payerDone(p.ids, shot.file))} className="h-11 flex-[2] rounded-full bg-accent-600 text-[15px] font-medium text-white disabled:opacity-40">{busy ? 'Отправляю…' : `Отправить: выдал ${money(p.sum)}`}</button></div></div>
            : <button type="button" onClick={() => camera.current?.click()} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-accent-600 text-[15px] font-medium text-white transition"><Camera size={19} />Деньги выданы, сделать фото</button>}
          {!shot && (sure ? <div className="mt-2 flex gap-2"><button type="button" disabled={busy} onClick={() => setSure(false)} className="h-11 flex-1 rounded-full bg-black/[0.05] text-[15px] font-medium text-zinc-900">Нет</button><button type="button" disabled={busy} onClick={() => void run(() => payerDone(p.ids, null))} className="h-11 flex-[2] rounded-full bg-accent-600 text-[15px] font-medium text-white disabled:opacity-40">{`Да, выдал ${money(p.sum)}`}</button></div> : <button type="button" onClick={() => setSure(true)} className="mt-1 h-10 w-full text-[15px] font-medium text-accent-600">Выдал без фото</button>)}
          {!shot && !sure && !p.failed && (failing ? <FailForm busy={busy} onClose={() => setFailing(false)} onFail={why => void run(() => payerFail(p.ids, why)).then(ok => { if (ok) setFailing(false); })} /> : <button type="button" onClick={() => setFailing(true)} className="h-10 w-full text-[15px] font-medium text-zinc-500">Не получилось выдать</button>)}</>}
          {onOff && (sure ? <button type="button" disabled={busy} onClick={() => drop(p.ids)} className="mt-3 py-1 text-[14px] font-medium text-red-600">Точно отменить?</button> : <button type="button" onClick={() => setSure(true)} className="mt-3 py-1 text-[14px] text-accent-600">{p.ids.length > 1 ? 'Отменить все запросы' : 'Отменить запрос'}</button>)}
        </>}
        {p.done && p.proof.length > 0 && <div className="mt-3 flex gap-2">{p.proof.map(x => <a key={x} href={links[x]} target="_blank" rel="noopener noreferrer" aria-label="Фото выдачи" className="block h-24 w-24 overflow-hidden rounded-[14px] bg-black/[0.05]">{links[x] && <img src={links[x]} alt="Фото выдачи" className="h-full w-full object-cover" />}</a>)}</div>}
        {act && p.done && Date.now() - Date.parse(p.done) < 55 * 60000 && <button type="button" disabled={busy} onClick={() => void run(() => payerUndo(p.ids))} className="mt-2 text-[14px] text-accent-600">Отменить</button>}
      </div>
    </article>
  );
}

const timeOf = (at: string) => new Date(Date.parse(at) + 4 * 36e5).toISOString().slice(11, 16);
/** On top of the page of the bookkeeper: do not pay these. The owner sees the same and may delete it. */
export function CancelledList({ list, onErase }: { list: (Cancelled & { who?: string })[]; onErase?: (id: string) => void }) {
  if (!list.length) return null;
  return (
    <section role="alert" aria-label="Отменённые запросы" className="mt-4 rounded-[24px] bg-red-600 p-5 text-white">
      <h2 className="text-[17px] font-semibold tracking-tight">{list.length > 1 ? 'Запросы отменены' : 'Запрос отменён'}</h2>
      <div className="mt-1 divide-y divide-white/20">{list.map(p => <div key={p.id} className="flex items-center justify-between gap-3 py-2"><p className="min-w-0 flex-1 break-words text-[14px] leading-snug">{[p.kind === 'own' ? onErase ? 'Бухгалтеру лично' : 'Лично вам' : p.kind === 'card' ? 'Снять с карты' : p.kind === 'in' ? 'Получить' : 'Выдать', p.who || p.name, p.phone].filter(Boolean).join(' · ')}<span className="block text-[13px] text-white/75">{`${dayOf(p.off_at)}, ${timeOf(p.off_at)}`}</span></p><span className="shrink-0 text-[17px] font-semibold tabular-nums">{money(p.sum)}</span>{onErase && <button type="button" onClick={() => onErase(p.id)} aria-label={`Удалить отменённый запрос ${money(p.sum)}`} title="Удалить" className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 transition hover:bg-white/15 hover:text-white"><X size={18} /></button>}</div>)}</div>
      {onErase && <p className="mt-1 text-[13px] text-white/75">Бухгалтер видит это наверху. Само удалится через 3 дня</p>}
    </section>
  );
}

/** What the owner writes to the bookkeeper. Not read yet: on top; the read ones are folded. The owner sees whether it is read. */
function Messages({ list, act, onErase }: { list: PayoutCard[]; act?: Act; onErase?: (id: string) => void }) {
  const [busy, setBusy] = useState(''), open = list.filter(p => !p.done_at), read = list.filter(p => p.done_at);
  if (!list.length) return null;
  const read1 = (id: string) => { setBusy(id); void act?.(() => payerDone([id], null)).finally(() => setBusy('')); };
  const one = (p: PayoutCard) => <div key={p.id} data-note className="flex items-start gap-3 py-3">
    <div className="min-w-0 flex-1"><p className="whitespace-pre-line break-words text-[16px] leading-snug text-zinc-900">{p.note}</p><p className="mt-1 text-[13px] text-zinc-500">{`${dayOf(p.sent_at)}, ${timeOf(p.sent_at)}`}{!act && <> · {p.done_at ? <span className="text-accent-600">Прочитал</span> : 'Ещё не прочитал'}</>}</p></div>
    {act && !p.done_at && <button type="button" disabled={busy === p.id} onClick={() => read1(p.id)} className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-accent-600 px-4 text-[14px] font-medium text-white transition disabled:opacity-40"><Check size={16} />Прочитал</button>}
    {onErase && <button type="button" onClick={() => onErase(p.id)} aria-label="Удалить сообщение" title="Удалить сообщение" className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-black/[0.05] hover:text-zinc-700"><X size={17} /></button>}
  </div>;
  return (
    <section aria-label="Сообщения" className="mt-4 rounded-[24px] bg-white px-4 py-2 shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.05)]">
      {open.length > 0 && <><h2 className="flex items-center gap-2 pt-2 text-[15px] font-semibold tracking-tight text-accent-600"><MessageSquare size={17} />{act ? 'Сообщение для вас' : 'Сообщение бухгалтеру'}</h2><div className="divide-y divide-black/[0.06]">{open.map(one)}</div></>}
      {read.length > 0 && <details className={open.length ? 'border-t border-black/[0.06]' : ''}><summary className="flex h-10 cursor-pointer list-none items-center text-[14px] text-accent-600 [&::-webkit-details-marker]:hidden">{`Прочитанные сообщения: ${read.length}`}</summary><div className="divide-y divide-black/[0.06]">{read.map(one)}</div></details>}
    </section>
  );
}

/** The sum to give out, then the cards. Without `act` it is only to look at. */
export default function PayoutCards({ list: every, act, onOff, onAgain, onErase, notes }: { onAgain?: (ids: string[]) => Promise<void>; list: PayoutCard[] | null; act?: Act; /** the owner deletes a message */ onErase?: (id: string) => void; onOff?: (ids: string[]) => Promise<void>; notes?: ReactNode }) {
  const list = useMemo(() => every?.filter(p => p.kind !== 'note') ?? null, [every]), words = useMemo(() => (every ?? []).filter(p => p.kind === 'note').sort((a, b) => b.sent_at.localeCompare(a.sent_at)), [every]);
  const [tab, setTab] = useState<'todo' | 'take' | 'done'>('todo'), [links, setLinks] = useState<Record<string, string>>({});
  useEffect(() => { let on = true; if (list) void photoLinks(list.flatMap(p => [...p.photos, ...p.proof])).then(l => { if (on) setLinks(l); }, () => undefined); return () => { on = false; }; }, [list]);
  const fresh = useMemo(() => [...(list ?? [])].sort((a, b) => b.sent_at.localeCompare(a.sent_at)), [list]); // the newest on top
  const [has, setHas] = useState<number | null>(null);
  useEffect(() => { let on = true; if (list) void payoutBalance().then(n => { if (on) setHas(n); }, () => undefined); return () => { on = false; }; }, [list]);
  const [todo, take] = useMemo(() => [false, true].map(k => people(fresh.filter(p => !p.done_at && (p.kind !== 'out') === k))), [fresh]), done = useMemo(() => people(fresh.filter(p => p.done_at)).sort((a, b) => b.done!.localeCompare(a.done!)), [fresh]), shown = { todo, take, done }[tab], all = (l: Person[]) => l.reduce((n, p) => n + p.sum, 0), sum = all(todo);
  // More is to be given out than he has. What he is still to collect may be enough.
  const lack = has === null || !todo.length ? 0 : Math.round((sum - has) * 100) / 100, enough = all(take.filter(p => p.kind !== 'own')) >= lack;
  const takes = take.filter(p => p.kind === 'in'), own = take.filter(p => p.kind === 'own'), cards = take.filter(p => p.kind === 'card');
  const whom = (l: Person[]) => { const n = new Set(l.map(p => p.phones[0]?.replace(/\D/g, '') || p.key)).size; return n === 1 ? '1 человек' : plural(n, 'человек', 'человека', 'человек'); };
  // On a phone every sum is a line of its own: what it is on the left, how much on the right. On a computer they stand side by side.
  const row = (icon: ReactNode, name: string, value: string, who?: ReactNode, /** the cash he has: another colour */ cash = false) => <div className="flex items-center gap-3 py-3 sm:block sm:min-w-fit sm:flex-1 sm:py-0">
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 sm:hidden">{icon}</span>
    <div className="min-w-0 flex-1"><p className="text-[15px] font-medium leading-tight sm:text-[13px] sm:font-normal sm:text-white/75">{name}</p><div className="text-[13px] tabular-nums text-white/75 sm:hidden">{who}</div></div>
    <p data-balance={cash || undefined} className={`${cash ? 'text-[#f6d98b]' : ''} shrink-0 whitespace-nowrap text-right text-[21px] font-bold leading-tight tabular-nums tracking-tight sm:mt-0.5 sm:text-left sm:text-[22px]`}>{value} <span className="text-[12px] font-semibold text-white/60 sm:text-[13px]">AED</span></p>
    <div className="hidden text-[13px] tabular-nums text-white/75 sm:block">{who}</div>
  </div>;
  const count = (n: number) => n > 0 && <span data-count className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 align-middle text-[12px] font-semibold leading-none tabular-nums text-white">{n}</span>;
  return <>
    <Messages list={words} act={act} onErase={onErase} />
    <div className="mt-4 divide-y divide-white/15 rounded-[20px] bg-accent-600 px-4 py-1 text-white sm:flex sm:flex-wrap sm:gap-x-6 sm:gap-y-3 sm:divide-y-0 sm:py-4">
      {row(<ArrowUp size={19} />, 'Нужно выдать', list ? money(sum) : '…', todo.length > 0 && <span data-people className="mt-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-2.5 py-0.5 text-[13px] font-semibold tabular-nums text-accent-700"><Users size={13} aria-hidden />{whom(todo)}</span>)}
      {takes.length > 0 && row(<ArrowDown size={19} />, 'Нужно получить', money(all(takes)), <span data-people-in className="mt-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-2.5 py-0.5 text-[13px] font-semibold tabular-nums text-accent-700"><Users size={13} aria-hidden />{whom(takes)}</span>)}
      {cards.length > 0 && row(<CreditCard size={18} />, 'Снять с карты', money(all(cards)))}
      {own.length > 0 && row(<UserRound size={18} />, act ? 'Лично вам' : 'Бухгалтеру лично', money(all(own)))}
      {has !== null && row(<Wallet size={18} />, act ? 'В наличии' : 'В наличии у бухгалтера', money(has), undefined, true)}
    </div>
    {lack > 0.004 && <div role="status" data-lack className="mt-3 flex items-start gap-3 rounded-[18px] bg-red-50 px-4 py-3 text-red-700"><AlertTriangle size={19} className="mt-0.5 shrink-0" /><div className="min-w-0"><p className="text-[15px] font-semibold tabular-nums tracking-tight">{act ? `Не хватает ${money(lack)} AED` : `Бухгалтеру не хватает ${money(lack)} AED`}</p><p className="text-[13px] leading-snug">{enough ? 'Хватит, когда будет получено всё из раздела «Получить»' : 'Нужно выдать больше, чем есть в наличии'}</p></div></div>}
    {notes}
    <Segments label="Выплаты" className="mt-4 w-full sm:w-[400px]" value={tab} onChange={setTab} options={[{ id: 'todo', name: 'К выплате', more: count(todo.length) }, { id: 'take', name: 'Получить', more: count(take.length) }, { id: 'done', name: 'Выдано' }]} />
    {list && !shown.length && <p className="flex flex-col items-center gap-2 py-16 text-center text-[15px] text-zinc-500"><Check size={28} className="text-accent-600" />{tab === 'todo' ? 'Всё выдано' : tab === 'take' ? 'Получать пока нечего' : act ? 'За последние 90 дней выплат не было' : 'Выплат ещё не было'}</p>}
    <div className="mt-4 grid items-start gap-4 sm:grid-cols-2">{shown.map(p => <Card key={p.key} p={p} links={links} act={act} onOff={onOff} onAgain={onAgain} />)}</div>
  </>;
}

const WORDS: Partial<Record<PayoutKind, { title: string; hint: string; write: string }>> = {
  own: { title: '', hint: 'Эти деньги для самого бухгалтера, они вычтутся из наличия. Он нажмёт «Получил»', write: 'Комментарий бухгалтеру' },
  card: { title: 'Снять с карты', hint: 'Когда он снимет, деньги прибавятся к наличию. PIN-код и номер карты здесь не пишите', write: 'С какой карты и для чего' },
  note: { title: 'Сообщение бухгалтеру', hint: 'Ему придёт уведомление. Вы увидите, когда он прочитает', write: 'Напишите сообщение' },
};
/** Money without a supplier: to whom or from whom, the numbers, how much. */
function NewPayout({ first, onAsk, onClose }: { /** what was pressed */ first: PayoutKind; onAsk: (v: { kind: PayoutKind; sum: number; name: string; phone: string; note: string; photos: string[] }) => Promise<void>; onClose: () => void }) {
  const [kind, setKind] = useState<PayoutKind>(first), [typed, setTyped] = useState(''), [name, setName] = useState(''), [phone, setPhone] = useState(''), [note, setNote] = useState(''), [photos, setPhotos] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sum = readSum(typed), field = 'mt-2 w-full rounded-[14px] bg-black/[0.05] px-4 text-[16px] text-zinc-900 !shadow-none !outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-accent-600';
  const words = WORDS[kind], person = kind === 'out' || kind === 'in', message = kind === 'note', write = words?.write ?? 'Комментарий бухгалтеру';
  const go = async () => { setBusy(true); setError(''); try { await onAsk({ kind, sum: message ? 0 : sum, name: person ? name : '', phone: person ? phone : '', note, photos: kind === 'out' ? photos : [] }); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); } };
  return (
    <Window label="Новая выплата" locked={busy || !!(typed || name || phone || note || photos.length)} onClose={onClose}>
      {words?.title ? <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">{words.title}</p> : <Segments label="Что сделать" value={kind} onChange={setKind} options={[{ id: 'out', name: 'Выдать' }, { id: 'in', name: 'Получить' }, { id: 'own', name: 'Лично ему' }]} />}
      {!message && <label className="mt-4 flex h-16 items-center gap-2 rounded-[16px] bg-black/[0.05] px-4 focus-within:ring-2 focus-within:ring-accent-600">
        <input value={typed} onChange={e => setTyped(e.target.value)} onBlur={() => { if (sum) setTyped(amount(sum)); }} inputMode="decimal" autoComplete="off" placeholder="0" aria-label="Сумма" className="min-w-0 flex-1 bg-transparent text-[28px] font-bold tabular-nums tracking-tight text-zinc-900 !shadow-none !outline-none !ring-0 placeholder:text-zinc-300" />
        <span className="shrink-0 text-[16px] font-medium text-zinc-500">AED</span>
      </label>}
      {person && <><input value={name} onChange={e => setName(e.target.value)} maxLength={200} autoComplete="off" placeholder={kind === 'in' ? 'У кого взять' : 'Кому выдать'} aria-label="Имя" className={`${field} h-12`} />
      <input type="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={60} autoComplete="off" placeholder="Номер, можно два через запятую" aria-label="Номер" className={`${field} h-12`} /></>}
      {kind === 'out' && <div className="mt-2"><IdPhotos photos={photos} whole onChange={setPhotos} onError={setError} onBusy={setBusy} /></div>}
      <textarea value={note} onChange={e => setNote(e.target.value)} rows={message ? 5 : 2} maxLength={1000} autoFocus={message} placeholder={write} aria-label={write} className={`${field} ${message ? '!mt-4' : ''} resize-none py-3 leading-snug`} />
      <p className="mt-2 px-1 text-[13px] leading-snug text-zinc-500">{words?.hint ?? 'Бухгалтер увидит всё, что здесь написано'}</p>
      {error && <p role="alert" className="mt-2 px-1 text-[14px] text-red-600">{error}</p>}
      <button type="button" disabled={busy || (message ? !note.trim() : !(sum > 0)) || (person && !(name.trim() || phone.trim()))} onClick={() => void go()} className="mt-4 flex h-12 w-full items-center justify-center rounded-full bg-accent-600 text-[17px] font-medium text-white transition disabled:opacity-40">{busy ? 'Подождите…' : 'Отправить бухгалтеру'}</button>
      <button type="button" disabled={busy} onClick={onClose} className="mt-1 h-10 w-full text-[16px] text-accent-600">Отмена</button>
    </Window>
  );
}

/** For the owner: the page of the bookkeeper, with the supplier and the order. */
export function PayoutsView({ owner, suppliers, onOpenOrder }: { owner: string; suppliers: Supplier[] | null; onOpenOrder?: OpenOrder }) {
  const { ready, list, ask, takeBack, again, load } = usePayouts(owner, true), [adding, setAdding] = useState<PayoutKind | null>(null), [error, setError] = useState('');
  const cards = useMemo(() => list.map((p): PayoutCard => {
    const { supplier, proforma_id: id } = p;
    if (!supplier || !id) return p;
    const s = suppliers?.find(x => x.id === supplier || isCalled(x, supplier)), client = p.proformas?.client_code?.trim() ?? '', number = p.proformas?.number ?? '';
    return { ...p, line: { name: s ? s.nick.trim() || s.company : supplier.toUpperCase(), order: [client, `Заказ ${number || 'без номера'}`, p.settled && 'оплачено'].filter(Boolean).join(' · '), onOpen: onOpenOrder && (() => onOpenOrder({ id, confirmed: true })) } };
  }), [list, suppliers, onOpenOrder]);
  const [off, setOff] = useState<Cancelled[]>([]);
  useEffect(() => { let on = true; void ownCancelled(owner).then(l => { if (on) setOff(l); }, () => undefined); return () => { on = false; }; }, [owner, list]);
  const erase = (id: string) => void eraseCancelled(owner, id).then(() => { setError(''); setOff(l => l.filter(p => p.id !== id)); }, e => setError((e as Error).message));
  const nameOf = (x?: string | null) => { if (!x) return ''; const s = suppliers?.find(s => s.id === x || isCalled(s, x)); return s ? s.nick.trim() || s.company : x.toUpperCase(); };
  /** Taken from the bookkeeper, and the order is no longer «Запрошено». */
  const cancel = async (ids: string[]) => {
    try {
      await takeBack(ids); setError('');
      const gone = list.filter(p => ids.includes(p.id) && p.supplier && p.proforma_id), asked = gone.length ? (await pullAsked(owner)) ?? askedHere() : {};
      for (const p of gone) { const s = suppliers?.find(x => x.id === p.supplier || isCalled(x, p.supplier!)), start = askedKey(p.proforma_id!, ''); for (const [k, m] of Object.entries(asked)) { const name = k.slice(start.length); if (m.asked && k.startsWith(start) && (name === p.supplier || (s && isCalled(s, name)))) setAsked(owner, k, false, m.sum); } }
    } catch (e) { setError((e as Error).message); }
  };
  if (ready === 'wait') return <div className="mt-5"><Bones hero /></div>;
  if (ready !== 'ok') return <p role="alert" className="mt-6 text-center text-[15px] text-zinc-500">Не удалось загрузить выплаты. Проверьте интернет</p>;
  return <>
    <CancelledList list={off.map(p => ({ ...p, who: nameOf(p.supplier) }))} onErase={erase} />
    <PayoutCards list={cards} onOff={cancel} onAgain={ids => again(ids).then(() => setError(''), e => setError((e as Error).message))} onErase={id => void eraseNote(owner, id).then(() => { setError(''); return load(); }).catch(e => setError((e as Error).message))} notes={<>
      <div role="group" aria-label="Новая выплата" className="mt-3 grid grid-cols-6 gap-2 sm:flex sm:flex-wrap">
        {([{ id: 'out', name: 'Выдать', about: 'Выдать деньги', Icon: ArrowUp }, { id: 'in', name: 'Получить', about: 'Получить деньги', Icon: ArrowDown }, { id: 'own', name: 'Лично ему', about: 'Дать лично бухгалтеру', Icon: UserRound }, { id: 'card', name: 'Снять с карты', about: 'Снять деньги с карты', Icon: CreditCard }, { id: 'note', name: 'Сообщение', about: 'Написать сообщение бухгалтеру', Icon: MessageSquare }] as const).map(({ id, name, about, Icon }) => (
          <button key={id} type="button" data-new={id} aria-haspopup="dialog" aria-label={about} title={about} onClick={() => setAdding(id)} className={`${id === 'card' || id === 'note' ? 'col-span-3' : 'col-span-2'} flex flex-col items-center justify-center gap-2 rounded-[20px] bg-white px-2 py-3.5 text-[15px] font-medium text-zinc-900 transition hover:bg-white/70 active:scale-[0.97] sm:flex-row sm:gap-2.5 sm:py-2.5 sm:pl-3 sm:pr-5`}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-600 text-white sm:h-8 sm:w-8"><Icon size={18} /></span>
            <span className="whitespace-nowrap">{name}</span>
          </button>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-[14px] text-red-600">{error}</p>}
    </>} />
    {adding && <NewPayout first={adding} onAsk={ask} onClose={() => setAdding(null)} />}
  </>;
}
