import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MapPin, MessageCircle } from 'lucide-react';
import { plural } from '../lib/watchdog';
import { GROUP, GROUP_TITLE } from '../lib/sheet';
import { type Supplier } from '../lib/suppliers';
import { whoIs } from '../lib/supplierSums';
import { showDay, type StatementOrder, type SupplierAccount } from '../lib/supplierStatement';
import CheckGoods from './CheckGoods';
import { deliveryText, refsOf, stillShort, type Short, type useBrought, useOrderPlaces, usePlaces, type Place } from '../lib/supplierDelivery';
import { WA_HOW, inClaude, keepWaHow, openWa, waHow, waNumbers, waTo, type WaHow } from '../lib/whatsapp';
import { tellStuck } from './AskPayment';
import type { OpenOrder } from './SupplierStatement';

const CARD = 'overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)]';
const LIGHT = 'h-9 shrink-0 rounded-full bg-accent-50 px-3.5 text-[14px] font-medium text-accent-700 transition active:scale-[0.96] hover:bg-accent-100 disabled:opacity-40';
const MAIN = 'h-9 shrink-0 rounded-full bg-accent-600 px-3.5 text-[14px] font-medium text-white transition active:scale-[0.96] hover:bg-accent-700 disabled:opacity-40';
const today = () => new Date().toLocaleDateString('sv-SE');
const OFF = 'Доставка ещё не включена в базе', BROKEN = 'Не получилось загрузить. Проверьте интернет и обновите страницу';

/** A small window in the middle. `locked`: something is typed, so a press beside it does not close it. */
export function Window({ label, wide, locked, onClose, children }: { label: string; wide?: boolean; locked?: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); if (!locked) onClose(); } }; window.addEventListener('keydown', f, true); return () => window.removeEventListener('keydown', f, true); }, [locked, onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:pt-[10vh]" onMouseDown={e => { e.stopPropagation(); if (e.target === e.currentTarget && !locked) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={label} className={`w-full rounded-[26px] bg-white p-5 shadow-[0_24px_64px_rgb(0_0_0_/_0.28)] ${wide ? 'max-w-[480px]' : 'max-w-[340px]'}`}>{children}</div>
    </div>, document.body);
}

/** Where this supplier brings the goods and what he has to know. `like`: what is already written at the others. `order`: the place of one order only, `onCommon` puts the common one back. */
function EditPlace({ name, now, like, order, onCommon, onSave, onClose }: { name: string; now?: Place; order?: boolean; onCommon?: () => Promise<void>; like: { name: string; place: Place }[]; onSave: (p: Place) => Promise<void>; onClose: () => void }) {
  const [v, setV] = useState<Place>({ address: now?.address ?? '', how: now?.how ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dirty = v.address !== (now?.address ?? '') || v.how !== (now?.how ?? '');
  async function save(f = () => onSave(v)) { setBusy(true); setError(''); try { await f(); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); } }
  const area = 'mt-1.5 block w-full resize-y rounded-[14px] bg-black/[0.05] px-3.5 py-2.5 text-[16px] leading-snug text-zinc-900 !shadow-none !outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-accent-600';
  return (
    <Window label="Адрес доставки" wide locked={dirty || busy} onClose={onClose}>
      <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">{order ? 'Куда доставить этот заказ' : 'Куда доставить товар'}</p>
      <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{name}</p>
      {(order ? !dirty : !v.address && !v.how) && like.length > 0 && <div className="mt-4"><p className="px-1 text-[13px] text-zinc-500">{order ? 'Взять адрес, который уже был' : 'Взять такой же, как у поставщика'}</p><div className="mt-1.5 flex flex-wrap gap-1.5">{like.slice(0, 6).map((l, i) => <button key={i} type="button" title={l.place.address} onClick={() => setV({ ...l.place })} className={`${LIGHT} max-w-full truncate`}>{l.name}</button>)}</div></div>}
      <label className="mt-4 block"><span className="px-1 text-[14px] font-medium text-zinc-900">Адрес</span><textarea value={v.address} onChange={e => setV({ ...v, address: e.target.value })} maxLength={1000} rows={2} placeholder="Склад, улица или ссылка на карту" className={area} /></label>
      <label className="mt-3 block"><span className="px-1 text-[14px] font-medium text-zinc-900">Инструкция</span><textarea value={v.how} onChange={e => setV({ ...v, how: e.target.value })} maxLength={5000} rows={7} placeholder="Время работы, кому звонить, как подписать коробки, какие нужны документы" className={area} /></label>
      <p className="mt-2 px-1 text-[13px] text-zinc-500">Поставщик получит этот текст так, как вы его напишете</p>
      {error && <p role="alert" className="mt-2 px-1 text-[14px] text-red-600">{error}</p>}
      <button type="button" disabled={busy || !dirty} onClick={() => void save()} className="mt-4 h-12 w-full rounded-full bg-accent-600 text-[17px] font-medium text-white transition active:scale-[0.98] disabled:opacity-40">{busy ? 'Сохраняю…' : 'Сохранить'}</button>
      <button type="button" disabled={busy} onClick={onClose} className="mt-1 h-10 w-full text-[16px] text-accent-600 active:opacity-50">Отмена</button>
      {onCommon && <button type="button" disabled={busy} onClick={() => void save(onCommon)} className="h-9 w-full text-[14px] text-zinc-500 active:opacity-50">Убрать, доставлять по общему адресу</button>}
    </Window>
  );
}

/** Opens WhatsApp of the supplier with the address and the instruction ready; the user sends it there himself. */
function SendPlace({ supplier, name, order, place, onClose }: { supplier?: Supplier; name: string; order: string; place: Place; onClose: () => void }) {
  const [how] = useState(waHow);
  const to = (supplier?.sellers ?? []).flatMap(s => waNumbers(s.phone).map(n => ({ n, who: s.name.trim() }))).filter((x, i, l) => l.findIndex(y => y.n === x.n) === i);
  const [number, setNumber] = useState(to.length < 2 ? to[0]?.n ?? '' : null); // null: several, not chosen yet
  const text = deliveryText(order, place), line = 'block w-full rounded-[14px] bg-black/[0.04] px-4 py-2.5 text-left transition hover:bg-black/[0.07] active:bg-black/[0.1]';
  const press = (n: string, h: WaHow) => (e: MouseEvent) => { e.preventDefault(); onClose(); if (!how) keepWaHow(h); openWa(n, text, h, () => tellStuck(text)); };
  const two = (a: string, b: string) => <><span className="block break-words text-[16px] font-medium text-zinc-900">{a}</span>{b && <span className="block text-[13px] tabular-nums text-zinc-500">{b}</span>}</>;
  return (
    <Window label="Отправить адрес" onClose={onClose}>
      <p className="text-center text-[17px] font-semibold tracking-tight text-zinc-900">Отправить адрес</p>
      <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{[name, order].filter(Boolean).join(' · ')}</p>
      <p className="mt-4 max-h-[34vh] overflow-y-auto whitespace-pre-line break-words rounded-[16px] bg-black/[0.05] px-4 py-3 text-[14px] leading-snug text-zinc-900">{text.replace(/\*/g, '')}</p>
      <div className="mt-4 space-y-2">
        {number === null ? <><p className="px-1 text-[13px] text-zinc-500">Кому написать</p>{to.map(({ n, who }) => how ? <a key={n} {...waTo(n, text, how)} onClick={press(n, how)} className={line}>{two(who || `+${n}`, who && `+${n}`)}</a> : <button key={n} type="button" onClick={() => setNumber(n)} className={line}>{two(who || `+${n}`, who && `+${n}`)}</button>)}</>
          : !how ? <><p className="px-1 text-[13px] text-zinc-500">Через какой WhatsApp писать? Спросим один раз</p>{WA_HOW.map(h => <a key={h.id} {...waTo(number, text, h.id)} onClick={press(number, h.id)} className={line}>{two(h.label, h.about)}</a>)}</>
          : <a {...waTo(number, text, how)} onClick={press(number, how)} className="flex h-12 w-full items-center justify-center rounded-full bg-accent-600 text-[17px] font-medium text-white transition active:scale-[0.98]">Открыть WhatsApp</a>}
        <button type="button" onClick={onClose} className="h-10 w-full text-[16px] text-accent-600 active:opacity-50">Отмена</button>
      </div>
      {inClaude() && <p className="mt-1 text-center text-[13px] text-zinc-500">В Claude текст можно будет скопировать</p>}
    </Window>
  );
}

/** What is written at the others, each text once. */
function likeOthers(places: Record<string, Place>, saved: Supplier[], mine: string[]) {
  const seen = new Set<string>();
  return Object.entries(places).flatMap(([ref, place]) => {
    const text = `${place.address}|${place.how}`;
    if (text === '|' || mine.includes(ref) || seen.has(text)) return [];
    seen.add(text);
    const s = saved.find(x => refsOf(x, '').includes(ref));
    return [{ name: s ? s.nick.trim() || s.company : ref, place }];
  });
}

/** «Доставка»: which goods the supplier still has to bring, where, and what he has already brought. Orders in the archive are over. */
export default function DeliveryView({ owner, list, suppliers, wide, brought, onOpenOrder }: { owner: string; list: SupplierAccount[]; suppliers: Supplier[]; wide: boolean; brought: ReturnType<typeof useBrought>; onOpenOrder?: OpenOrder }) {
  const places = usePlaces(owner), single = useOrderPlaces(owner);
  const [editOne, setEditOne] = useState<{ a: SupplierAccount; o: StatementOrder } | null>(null);
  const [edit, setEdit] = useState(''), [send, setSend] = useState<{ a: SupplierAccount; o: StatementOrder } | null>(null);
  const [check, setCheck] = useState<{ a: SupplierAccount; o: StatementOrder } | null>(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const note = (text: string) => <p className="py-16 text-center text-[15px] text-zinc-500">{text}</p>;
  if (places.ready === 'off' || brought.ready === 'off') return note(OFF);
  if (places.ready === 'error' || brought.ready === 'error' || single.ready === 'error') return note(BROKEN);
  if (places.ready === 'wait' || brought.ready === 'wait' || single.ready === 'wait') return note('Загружаю…');
  const who = (a: SupplierAccount) => whoIs(suppliers, a.company), refs = (a: SupplierAccount) => refsOf(who(a), a.key), nameOf = (a: SupplierAccount) => a.nick.trim() || a.company;
  const shortOf = (a: SupplierAccount, o: StatementOrder) => stillShort(brought.of(o.id, refs(a)), o.lines), isDone = (a: SupplierAccount, o: StatementOrder) => !!brought.of(o.id, refs(a)) && !shortOf(a, o).length;
  // the order's own address, otherwise the common one of the supplier
  const placeOf = (a: SupplierAccount, o: StatementOrder) => single.of(o.id, refs(a)) ?? places.of(refs(a));
  const used = (now?: Place) => { const seen = new Set(['|', `${now?.address ?? ''}|${now?.how ?? ''}`]); return [...Object.values(single.own).reverse(), ...Object.values(places.places)].flatMap(place => { const t = `${place.address}|${place.how}`; if (!place.address || seen.has(t)) return []; seen.add(t); return [{ name: place.address, place }]; }); };
  const write = (a: SupplierAccount, o: StatementOrder, missing: Short[] | null) => brought.mark(o.id, refs(a), missing && { day: today(), address: placeOf(a, o)?.address ?? '', missing });
  const rows = list.map(a => ({ a, orders: a.orders.filter(o => !o.over).sort((x, y) => x.date.localeCompare(y.date)) }));
  const part = (done: boolean) => rows.map(r => ({ a: r.a, orders: r.orders.filter(o => isDone(r.a, o) === done) })).filter(r => r.orders.length);
  // what did not come whole first, then the oldest
  const rank = (a: SupplierAccount, o: StatementOrder) => `${shortOf(a, o).length ? 0 : 1}${o.date || '9'}`, byRank = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  const waiting = part(false).map(r => ({ a: r.a, orders: [...r.orders].sort((x, y) => byRank(rank(r.a, x), rank(r.a, y))) })).sort((x, y) => byRank(rank(x.a, x.orders[0]), rank(y.a, y.orders[0]))), done = part(true), editing = list.find(a => a.key === edit);
  async function mark(a: SupplierAccount, o: StatementOrder, on: boolean) {
    setBusy(`${a.key}|${o.id}`); setError('');
    try { await write(a, o, on ? [] : null); } catch (e) { setError((e as Error).message); }
    setBusy('');
  }
  const group = (title: string, l: typeof rows, over: boolean) => l.length > 0 && (
    <section aria-label={title}>
      <h2 className="mb-2 flex items-baseline gap-2 px-1 text-[20px] font-bold tracking-tight text-zinc-900">{title}<span className="text-[15px] font-medium text-zinc-400">{l.reduce((n, r) => n + r.orders.length, 0)}</span></h2>
      <div className={`divide-y divide-black/[0.08] ${CARD}`}>{l.map(({ a, orders }) => { const p = places.of(refs(a)); return (
        <div key={a.key} className={wide ? 'grid' : ''} style={wide ? { gridTemplateColumns: 'minmax(0, 300px) minmax(0, 1fr)' } : undefined}>
          <div className={wide ? 'py-3 pl-5' : 'px-4 pt-3.5'}>
            <p className="break-words text-[17px] font-semibold leading-snug tracking-tight text-zinc-900">{nameOf(a)}</p>
            {!over && <button type="button" onClick={() => setEdit(a.key)} aria-label={`Адрес доставки ${nameOf(a)}`} className="mt-0.5 flex max-w-full items-start gap-1 text-left text-[14px] text-accent-600 active:opacity-50"><MapPin size={15} className="mt-[3px] shrink-0" /><span className={`line-clamp-2 min-w-0 break-words ${p?.address ? 'text-zinc-500' : ''}`}>{p?.address || (p?.how ? 'Есть инструкция, добавить адрес' : 'Указать адрес')}</span></button>}
          </div>
          <div className="min-w-0 divide-y divide-black/[0.05]">{orders.map(o => { const b = brought.of(o.id, refs(a)), off = busy === `${a.key}|${o.id}`, short = over ? [] : shortOf(a, o), own = single.of(o.id, refs(a)), to = own ?? p, number = `Заказ ${o.number || 'без номера'}`, days = !over && o.date ? Math.round((Date.parse(today()) - Date.parse(o.date.slice(0, 10))) / 864e5) : 0; return (
            <div key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3 sm:flex-nowrap sm:px-5">
              <div className="min-w-[150px] flex-1"><button type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(o)} aria-label={`Открыть заказ ${o.number}`} className="group block w-full text-left">
                <span className="block break-words text-[15px] font-medium text-zinc-900 group-enabled:group-hover:text-accent-700">{o.client || number}</span>
                <span className="block break-words text-[13px] text-zinc-500">{[o.client && number, showDay(o.date), plural(o.lines.length, 'позиция', 'позиции', 'позиций')].filter(Boolean).join(' · ')}{days >= 3 && <span className={days >= 7 ? 'font-medium text-amber-700' : ''}>{` · ждём ${plural(days, 'день', 'дня', 'дней')}`}</span>}</span>
                {short.length > 0 && b && <span className="mt-1 block break-words text-[13px] text-amber-700">{`Привезли ${o.lines.length - short.length} из ${o.lines.length}, ${showDay(b.day)}. Не хватает: `}{short.slice(0, 3).map(s => `${s.article || 'Товар'} ${s.left} шт${s.bad > 0 ? `, из них брак ${s.bad}` : ''}`).join('; ')}{short.length > 3 && ` и ещё ${short.length - 3}`}</span>}
                {over && b && <span className="block break-words text-[13px] text-accent-700">{['Доставлено ' + showDay(b.day), b.address].filter(Boolean).join(' · ')}</span>}
              </button>
              {!over && single.ready === 'ok' && <button type="button" aria-haspopup="dialog" onClick={() => setEditOne({ a, o })} aria-label={`Адрес заказа ${nameOf(a)}, заказ ${o.number}`} className="mt-1 flex max-w-full items-start gap-1 text-left text-[13px] text-accent-600 active:opacity-50"><MapPin size={14} className="mt-[2px] shrink-0" /><span className={`line-clamp-2 min-w-0 break-words ${own ? 'font-medium' : ''}`}>{own ? own.address || 'Своя инструкция' : p?.address ? 'Другой адрес' : 'Адрес заказа'}</span></button>}</div>
              <div className="ml-auto flex shrink-0 items-center gap-1.5">{over ? <button type="button" disabled={off} onClick={() => void mark(a, o, false)} aria-label={`Вернуть в ожидание ${nameOf(a)}, заказ ${o.number}`} className="h-9 px-2 text-[14px] text-zinc-500 active:opacity-50">Вернуть</button> : <>
                {(to?.address || to?.how) && <button type="button" aria-haspopup="dialog" onClick={() => setSend({ a, o })} aria-label={`Отправить адрес ${nameOf(a)}, заказ ${o.number}`} className={`${LIGHT} flex items-center gap-1.5`}><MessageCircle size={17} />Отправить адрес</button>}
                <button type="button" disabled={off} onClick={() => (brought.checks ? setCheck({ a, o }) : void mark(a, o, true))} aria-label={`Доставил ${nameOf(a)}, заказ ${o.number}`} className={MAIN}>Доставил</button></>}</div>
            </div>
          ); })}</div>
        </div>
      ); })}</div>
    </section>
  );
  return (
    <div className="mt-5 space-y-7">
      {error && <p role="alert" className="px-1 text-[14px] text-red-600">{error}</p>}
      {!waiting.length && !done.length && note('Заказов в работе нет, ждать нечего')}
      {!waiting.length && done.length > 0 && <div className={`${CARD} px-5 py-6 text-center`}><p className="text-[17px] font-semibold tracking-tight text-zinc-900">Всё доставлено</p></div>}
      {group('Ждём доставку', waiting, false)}
      {group('Доставлено', done, true)}
      {editOne && <EditPlace order name={[nameOf(editOne.a), editOne.o.client, `Заказ ${editOne.o.number || 'без номера'}`].filter(Boolean).join(' · ')} now={placeOf(editOne.a, editOne.o)} like={used(placeOf(editOne.a, editOne.o))} onSave={p => single.save(editOne.o.id, refs(editOne.a), p)} onCommon={single.of(editOne.o.id, refs(editOne.a)) ? () => single.save(editOne.o.id, refs(editOne.a), null) : undefined} onClose={() => setEditOne(null)} />}
      {editing && <EditPlace name={single.ready === 'ok' ? `${nameOf(editing)} · общий адрес для всех заказов` : nameOf(editing)} now={places.of(refs(editing))} like={likeOthers(places.places, suppliers, refs(editing))} onSave={p => places.save(refs(editing), p)} onClose={() => setEdit('')} />}
      {check && <CheckGoods name={nameOf(check.a)} order={check.o} before={brought.of(check.o.id, refs(check.a)) ? shortOf(check.a, check.o) : null} onSave={s => write(check.a, check.o, s)} onClear={() => write(check.a, check.o, null)} onClose={() => setCheck(null)} />}
      {send && <SendPlace supplier={who(send.a)} name={nameOf(send.a)} order={send.o.client || send.o.number} place={placeOf(send.a, send.o) ?? { address: '', how: '' }} onClose={() => setSend(null)} />}
    </div>
  );
}

/** The same address in the card of a saved supplier. */
export function PlaceCard({ owner, supplier, suppliers }: { owner: string; supplier: Supplier; suppliers: Supplier[] }) {
  const places = usePlaces(owner), [open, setOpen] = useState(false), refs = refsOf(supplier, ''), p = places.of(refs);
  if (places.ready !== 'ok') return null;
  const text = (name: string, v: string) => <div className="px-4 py-2.5"><p className="text-[13px] text-zinc-500">{name}</p><p className="whitespace-pre-line break-words text-[16px] leading-snug text-zinc-900">{v}</p></div>;
  return (
    <section>
      <h3 className={GROUP_TITLE}>Куда доставляет товар</h3>
      <div className={GROUP}>{p?.address && text('Адрес', p.address)}{p?.how && text('Инструкция', p.how)}
        <button type="button" onClick={() => setOpen(true)} className="min-h-[46px] w-full px-4 text-left text-[15px] text-accent-600 active:bg-black/[0.04]">{p?.address || p?.how ? 'Изменить адрес и инструкцию' : 'Добавить адрес и инструкцию'}</button></div>
      {open && <EditPlace name={supplier.company} now={p} like={likeOthers(places.places, suppliers, refs)} onSave={v => places.save(refs, v)} onClose={() => setOpen(false)} />}
    </section>
  );
}
