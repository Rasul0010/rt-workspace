import Bones from './Bones';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, ChevronDown, ChevronRight, MoreHorizontal, Paperclip, X } from 'lucide-react';
import { GROUP_TITLE, HERO } from '../lib/sheet';
import { PAID_HOW, type PaidHow } from '../lib/expenseLabels';
import { plural } from '../lib/watchdog';
import { type Supplier } from '../lib/suppliers';
import SameNames from './SameNames';
import NoPrices from './NoPrices';
import PayAll from './PayList';
import AskPayment, { AskNotes } from './AskPayment';
import SendAll, { type ToSend } from './SendAll';
import { failName } from '../lib/payouts';
import PayoutSheet, { ProofWindow } from './PayoutSheet';
import { usePayouts, useReceivers } from '../lib/payouts';
import { usePayer } from '../lib/payerSwitch';
import DeliveryView, { Window } from './DeliveryView';
import Receipts from './Receipts';
import { RECEIPT_TYPES, receiptWrong, refsOf, stillShort, useBrought, useReceipts } from '../lib/supplierDelivery';
import SupplierFace from './SupplierFace';
import { askedDay } from '../lib/paymentRequests';
import { useAsked } from '../lib/useOrderDues';
import { useBookMarks } from '../lib/useBookMarks';
import { orderName, settleBook } from '../lib/askedMoney';
import { askedKey } from '../lib/paymentRequests';
import { coverOf, paySupplier, undoPaid, type PaidUndo } from '../lib/paySupplier';
import { loadAccounts, readBought, seenAccounts, money, showDate, showDay, type StatementOrder, type SupplierAccount } from '../lib/supplierStatement';
import { SUPPLIER_CURRENCY, whoIs, nextPayDay } from '../lib/supplierSums';
import { tr } from '../lib/lang';
import Segments from './Segments';
import Tick from './Tick';
import { TICK, leaveRows, rowId, rowsOf, wait } from '../lib/leave';
import { Statement, howName, type OpenOrder } from './SupplierStatement';

const FEW = 5;
const typed = (s: string) => { const n = parseFloat(s.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const CARD = 'overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)]';
const LINK = '-my-0.5 block py-1.5 text-left text-[14px] font-medium text-accent-600';
const PRESS = 'transition-colors hover:bg-black/[0.02]';
const month = (d: string) => { if (!d) return 'Дата не указана'; const s = new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(/\s*г\.$/, ''); return s[0].toUpperCase() + s.slice(1); };
const orders = (n: number) => plural(n, 'заказ', 'заказа', 'заказов');
const note = (text: string) => <p className="py-16 text-center text-[15px] text-zinc-500">{text}</p>;

const day = (d: Date) => d.toLocaleDateString('sv-SE');
/** «Всё время», the usual periods, then every month there is something in. */
function periods(days: string[]): { id: string; name: string; from: string; to: string }[] {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth(), of = (id: string, name: string, a: Date, b: Date) => ({ id, name, from: day(a), to: day(b) });
  const usual = [of('this', 'Этот месяц', new Date(y, m, 1), new Date(y, m + 1, 0)), of('last', 'Прошлый месяц', new Date(y, m - 1, 1), new Date(y, m, 0)), of('year', 'Этот год', new Date(y, 0, 1), new Date(y, 11, 31)), of('before', 'Прошлый год', new Date(y - 1, 0, 1), new Date(y - 1, 11, 31))];
  const old = [...new Set(days.filter(Boolean).map(d => d.slice(0, 7)))].sort().reverse().filter(k => !usual.slice(0, 2).some(u => u.from.startsWith(k))).map(k => { const [a, b] = k.split('-').map(Number); return of(k, month(`${k}-01`), new Date(a, b - 1, 1), new Date(a, b, 0)); });
  return [{ id: '', name: 'Всё время', from: '', to: '' }, ...usual, ...old];
}

/** The money side of the suppliers. «pay»: whom to pay now and for which order. «statement»: everything bought and every payment. */
export default function AllStatements({ view, owner, suppliers, onSupplier, onOpenOrder, onCounts }: { view: 'pay' | 'delivery' | 'statement'; owner: string; suppliers: Supplier[] | null; /** a name was joined to him */ onSupplier: (s: Supplier) => void; onOpenOrder?: OpenOrder; /** how many orders wait on the tabs */ onCounts: (pay: number, delivery: number) => void }) {
  const [list, setList] = useState<SupplierAccount[] | null>(() => seenAccounts(owner, suppliers));
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'all' | 'paid'>('all');
  const [how, setHow] = useState<PaidHow | 'none' | ''>('');
  const box = useRef<HTMLDivElement>(null), [fits, setFits] = useState(true); // an order fits in one line
  useEffect(() => { const el = box.current; if (!el) return; const f = () => setFits(el.clientWidth >= 580); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, []);
  const [open, setOpen] = useState('');
  const [whole, setWhole] = useState(false); // all the orders without a price are shown
  const [again, setAgain] = useState(0); // read the orders once more
  const [paying, setPaying] = useState<{ a: SupplierAccount; orders: StatementOrder[]; /** how much is paid now, for one order */ sum: string } | null>(null); // «Оплатил» is pressed: one order, or all of the supplier in the list of the pay day
  const [done, setDone] = useState<{ text: string; undo: PaidUndo[]; /** what was asked before a part was paid */ asks: { order: string; key: string; sum: number }[]; /** taken from the bookkeeper with it */ open: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState('');
  const [period, setPeriod] = useState('year'); // SSOA opens with the present year, the days follow the calendar
  const [slip, setSlip] = useState<File | null>(null); // the bank receipt chosen in «Оплатил»
  const slipInput = useRef<HTMLInputElement>(null);
  const [more, setMore] = useState<{ a: SupplierAccount; o: StatementOrder; sure?: boolean } | null>(null); // «⋯» of an order
  const [everyone, setEveryone] = useState(false); // «Оплатил всем» is pressed
  const [gone, setGone] = useState<string[]>([]), going = useRef<{ ids: string[]; until: number } | null>(null); // just paid: a tick, then the row goes
  const [slipsOf, setSlipsOf] = useState<{ a: SupplierAccount; o: StatementOrder } | null>(null);
  const receipts = useReceipts(owner, view !== 'delivery');
  const noPayer = usePayer() === 'off', receivers = useReceivers(owner, view === 'pay'), payouts = usePayouts(owner, view !== 'delivery'), byHand = !noPayer && receivers.ready === 'ok' && payouts.ready === 'ok'; // the bookkeeper gives the money out
  const settled = payouts.ready === 'ok' ? payouts.list.filter(p => p.settled).length : -1, wasSettled = useRef(-1);
  useEffect(() => { if (settled >= 0 && wasSettled.current >= 0 && settled !== wasSettled.current) setAgain(n => n + 1); wasSettled.current = settled; }, [settled]); // the bookkeeper paid: the debts are read again
  const [sending, setSending] = useState<{ a: SupplierAccount; o: StatementOrder } | null>(null), [sendAll, setSendAll] = useState(false), [proof, setProof] = useState<{ name: string; sum: string; photos: string[] } | null>(null);
  const book = useBookMarks(owner, view === 'pay');
  const requests = useAsked(owner, true, view), brought = useBrought(owner, true, view); // who was already sent how to receive the money
  useEffect(() => { void readBought(owner).catch(() => undefined); }, [owner]); // does not wait for the list of suppliers
  useEffect(() => {
    if (!suppliers) return;
    let on = true;
    loadAccounts(owner, suppliers).then(l => { if (on) { setList(l); setError(''); } }, e => { if (on) setError((e as Error).message); });
    return () => { on = false; };
  }, [owner, suppliers, again]);
  useEffect(() => {
    if (!paying) return;
    const off = (e: KeyboardEvent) => { if (e.key === 'Escape') setPaying(null); };
    window.addEventListener('keydown', off);
    return () => window.removeEventListener('keydown', off);
  }, [paying]);
  const mine = list ?? [], cur = SUPPLIER_CURRENCY, sum = (f: (a: SupplierAccount) => number) => mine.reduce((s, a) => s + f(a), 0);
  const owed = mine.filter(a => a.left > 0.004), left = sum(a => a.left);
  const payments = useMemo(() => (list ?? []).flatMap(a => a.orders.flatMap(o => o.payments.map((p, i) => ({ ...p, id: `${a.key}|${o.id}|${i}`, supplier: a.company, a, order: o })))).sort((a, b) => b.on.localeCompare(a.on) || b.order.date.localeCompare(a.order.date)), [list]);
  const refs = (a: SupplierAccount) => refsOf(whoIs(suppliers ?? [], a.company), a.key);
  // What there is to do: to ask or to pay, and the orders still to come. -1: not known yet.
  const toDo = list ? owed.reduce((n, a) => n + a.orders.filter(o => o.left > 0.004 && (requests.of(o.id, a.key) || o.clientPaid === 'yes')).length, 0) : -1;
  const toCome = list && brought.ready === 'ok' ? mine.reduce((n, a) => n + a.orders.filter(o => { if (o.over) return false; const b = brought.of(o.id, refs(a)); return !b || stillShort(b, o.lines).length > 0; }).length, 0) : -1;
  useEffect(() => { if (toDo >= 0 || toCome >= 0) onCounts(toDo, toCome); }, [toDo, toCome, onCounts]);
  const frame = (what: ReactNode) => <div ref={box}><div key={view} className="rt-in">{what}</div></div>;
  if (error) return frame(note(error));
  if (!list) return frame(<Bones hero />);
  if (!list.length) return frame(note('Подтверждённых заказов с поставщиками пока нет'));

  if (view === 'delivery') return frame(<><DeliveryView owner={owner} list={mine} suppliers={suppliers ?? []} fits={fits} brought={brought} onOpenOrder={onOpenOrder} /><AskNotes /></>);
  const all = periods([...mine.flatMap(a => a.orders.map(o => o.date)), ...payments.map(p => p.on)]), when = all.find(p => p.id === period) ?? all[0], inside = (d: string) => !when.from || (d >= when.from && d <= when.to);
  const shown = open ? list.filter(a => a.key === open) : [];
  const wasAsked = (a: SupplierAccount, o: StatementOrder) => requests.of(o.id, a.key);
  const mark = (a: SupplierAccount, o: StatementOrder, on: boolean, sum = o.left) => requests.mark(o.id, a.key, on, sum);
  const payoutOf = (a: SupplierAccount, o: StatementOrder) => (view === 'pay' && !noPayer ? payouts.of(o.id, refs(a)) : null);
  const nameOf = (a: SupplierAccount) => a.nick.trim() || a.company;
  const askedSum = (a: SupplierAccount, o: StatementOrder) => { const m = wasAsked(a, o); return m && m.sum > 0 ? Math.min(m.sum, o.left) : o.left; };
  /** The goods are marked as paid by it only when the whole debt is sent. */
  const coverFor = async (a: SupplierAccount, o: StatementOrder, sum: number) => (sum >= o.left - 0.004 && !o.unknown ? coverOf(owner, o.id, a.key, suppliers ?? []) : { items: [], names: [] });
  /** How much goes to the supplier with «Оплатил»: what was asked, or what is written in the window. */
  const payNow = (a: SupplierAccount, o: StatementOrder) => (paying && paying.orders.length === 1 && paying.orders[0].id === o.id && paying.a.key === a.key ? typed(paying.sum) : askedSum(a, o));
  const startPaid = (a: SupplierAccount, l: StatementOrder[]) => { setMore(null); setWrong(''); setSlip(null); setPaying({ a, orders: l, sum: l.length === 1 ? String(askedSum(a, l[0])) : '' }); };
  type Part = { a: SupplierAccount; orders: StatementOrder[] };
  type Kind = 'ask' | 'pay' | 'wait' | 'blank';
  /** What the bookkeeper has done with it. */
  const at = (a: SupplierAccount, o: StatementOrder) => { const p = payoutOf(a, o); return p && <span className={`block whitespace-pre-line text-[13px] ${p.done_at ? 'font-medium text-accent-700' : p.failed ? 'font-medium text-red-600' : 'text-zinc-500'}`}>{!p.done_at && p.failed ? <><span>Бухгалтер не выдал:</span> <span>{failName(p.failed)}</span></> : p.done_at ? `Бухгалтер выдал ${money(p.sum)}` : `У бухгалтера: ${money(p.sum)}`}</span>; };
  /** Shown in «Бухгалтер» as a line that is not counted until it is ticked there. */
  const inBook = (a: SupplierAccount, o: StatementOrder, look: string, after?: () => void) => {
    const id = askedKey(o.id, a.key), s = book.of(id, !!wasAsked(a, o)), who = `${nameOf(a)}, заказ ${o.number}`;
    if (!s || payoutOf(a, o)?.done_at) return null;
    if (s === 'counted') return <span className={`${look} text-zinc-500`}>Учтено в «Бухгалтере»</span>;
    return <button type="button" disabled={!!book.busy} aria-pressed={s === 'on'} onClick={() => { void book.mark(id, { code: orderName(o), name: nameOf(a) }, s === 'off'); after?.(); }} aria-label={s === 'on' ? `Убрать из «Бухгалтера»: ${who}` : `Отметить бухгалтеру: ${who}`} className={`${look} ${book.busy === id ? 'animate-pulse' : ''}`}>{s === 'on' ? (after ? 'Убрать из «Бухгалтера»' : <span className="inline-flex items-center gap-1 text-zinc-500"><Check size={14} strokeWidth={2.6} className="text-accent-600" />В «Бухгалтере»</span>) : 'Отметить бухгалтеру'}</button>;
  };
  /** One line: who and which order, how much, what to do. On a phone the button stands under the sum. */
  const line = (key: string, name: ReactNode, about: ReactNode, sum: ReactNode, act: ReactNode, kind: Kind, rows?: string) => fits || !name ? (
    <div key={key} data-rows={rows} className={`flex items-center gap-3 px-4 sm:gap-4 sm:px-5 ${name ? 'min-h-[64px] py-2.5' : 'min-h-[48px] py-1.5'}`}><div className="min-w-0 flex-1">{name}{about}</div>{sum}<div className={`flex shrink-0 items-center justify-end gap-1 ${fits && (kind === 'ask' || kind === 'pay') ? 'w-[164px]' : ''}`}>{act}</div></div>
  ) : (
    <div key={key} data-rows={rows} className="px-4 py-2.5"><div className="flex items-baseline justify-between gap-3"><div className="min-w-0 flex-1">{name}</div>{sum}</div><div className="flex items-center justify-between gap-3"><div className="min-w-0 flex-1">{about}</div><div className="-mr-1.5 flex shrink-0 items-center gap-1">{act}</div></div></div>
  );
  /** Suppliers one under another. One order: one line. Several: the name with the total, then the orders. */
  const group = (title: string, hint: string, parts: Part[], kind: Kind, foot?: ReactNode) => parts.length > 0 && (
    <section aria-label={title} data-rows={rowsOf(parts.flatMap(p => p.orders.map(o => rowId(p.a.key, o.id))))}>
      <h2 className="mb-2 flex items-baseline justify-between gap-3 px-1 text-[20px] font-bold tracking-tight text-zinc-900">{title}<span className="text-right text-[14px] font-normal tracking-normal text-zinc-500">{hint}</span></h2>
      <div className={`divide-y divide-black/[0.07] ${CARD}`}>
        {parts.map(({ a, orders: l }) => {
          const sumOf = (o: StatementOrder) => (kind === 'pay' ? askedSum(a, o) : o.left), one = l.length === 1;
          const name = <button type="button" onClick={() => setOpen(a.key)} aria-label={`Statement ${a.company}`} title="Все закупки и оплаты" className="block max-w-full break-words text-left text-[16px] font-semibold leading-snug tracking-tight text-zinc-900 hover:text-accent-700">{nameOf(a)}</button>;
          const about = (o: StatementOrder) => { const number = `Заказ ${o.number || 'без номера'}`, note = [kind === 'wait' && o.clientPaid === 'part' && 'клиент оплатил частично', o.paid > 0 && `оплачено ${money(o.paid)}`, kind !== 'blank' && o.unknown > 0 && `без цены: ${o.unknown}`].filter(Boolean).join(' · '); return <button type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(o)} aria-label={`Открыть заказ ${o.number}`} className="block max-w-full break-words py-0.5 text-left text-[14px] leading-snug text-zinc-500 enabled:hover:text-accent-700"><span className={one ? '' : 'font-medium text-zinc-700'}>{o.client || number}</span>{o.client && ` · ${number}`}{note && <span className="block text-[13px] text-amber-700">{note}</span>}{kind === 'pay' && at(a, o)}</button>; };
          const toHim = (o: StatementOrder) => kind === 'pay' && byHand && !payoutOf(a, o) ? <>{about(o)}<button type="button" aria-haspopup="dialog" onClick={() => setSending({ a, o })} aria-label={`Отправить бухгалтеру: ${nameOf(a)}, заказ ${o.number}`} className="-my-1 block py-1.5 text-left text-[14px] font-medium text-accent-600">Отправить бухгалтеру</button></> : kind === 'pay' && payoutOf(a, o)?.done_at && payoutOf(a, o)!.proof.length ? <>{about(o)}<button type="button" aria-haspopup="dialog" onClick={() => setProof({ name: nameOf(a), sum: `${money(payoutOf(a, o)!.sum)} ${cur}`, photos: payoutOf(a, o)!.proof })} aria-label={`Фото выдачи: ${nameOf(a)}, заказ ${o.number}`} className="-my-1 block py-1.5 text-left text-[14px] font-medium text-accent-600">Фото выдачи</button></> : about(o);
          const money2 = (n: number, whole: number, big: boolean) => <p className={`shrink-0 text-right tabular-nums tracking-tight ${big ? 'text-[17px] font-semibold' : 'text-[15px]'} ${kind === 'wait' ? 'text-zinc-500' : 'text-zinc-900'}`}>{kind === 'blank' ? <span className="text-[14px] font-normal text-zinc-500">Нет цены закупки</span> : money(n)}{whole - n > 0.004 && <span className="block text-[13px] font-normal text-zinc-500">{`из ${money(whole)}`}</span>}</p>;
          const dots = (o: StatementOrder) => kind !== 'blank' && <button type="button" aria-haspopup="dialog" onClick={() => setMore({ a, o })} aria-label={`Ещё: ${nameOf(a)}, заказ ${o.number}`} title="Ещё" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-black/[0.05] hover:text-zinc-700"><MoreHorizontal size={19} /></button>;
          const ask = (o: StatementOrder) => kind === 'ask' && <AskPayment supplier={whoIs(suppliers ?? [], a.company)} sum={o.left} order={o.client || o.number} onPress={byHand ? () => setSending({ a, o }) : undefined} onAsked={sum => mark(a, o, true, sum)} />;
          const paidIt = kind === 'pay' && <button type="button" aria-haspopup="dialog" onClick={() => startPaid(a, l)} aria-label={one ? `Оплатил ${nameOf(a)}, заказ ${l[0].number}` : `Оплатил ${nameOf(a)}, все заказы`} className="h-9 shrink-0 rounded-full bg-accent-50 px-3.5 text-[14px] font-medium text-accent-700 transition hover:bg-accent-100">Оплатил</button>;
          const id = (o: StatementOrder) => rowId(a.key, o.id), over = l.every(o => gone.includes(id(o))), all = l.reduce((s, o) => s + sumOf(o), 0), whole = l.reduce((s, o) => s + o.left, 0);
          return one ? line(a.key, name, <>{toHim(l[0])}{(kind === 'ask' || kind === 'pay') && inBook(a, l[0], LINK)}</>, money2(all, whole, true), over ? <><Tick wide />{kind !== 'wait' && <span className="w-9" />}</> : <>{ask(l[0])}{paidIt}{dots(l[0])}</>, kind, id(l[0]))
            : <div key={a.key} data-rows={rowsOf(l.map(id))} className="pb-1">{line(a.key, name, <span className="text-[14px] text-zinc-500">{orders(l.length)}</span>, kind === 'blank' ? null : money2(all, whole, true), <>{over && kind === 'pay' ? <Tick wide /> : paidIt}{fits && kind !== 'blank' && <span className="w-9" />}</>, kind)}<div className="ml-4 divide-y divide-black/[0.05] border-l-2 border-black/[0.06] sm:ml-5">{l.map(o => line(o.id, null, <>{about(o)}{(kind === 'ask' || kind === 'pay') && inBook(a, o, LINK)}</>, money2(sumOf(o), o.left, false), gone.includes(id(o)) && !(over && kind === 'pay') ? <Tick /> : <>{ask(o)}{dots(o)}</>, kind, id(o)))}</div></div>;
        })}
        {foot}
      </div>
    </section>
  );
  /** Everything else that can be done with an order. */
  const CLIENT = { yes: 'Клиент оплатил', part: 'Клиент оплатил частично', no: 'Клиент не оплатил' } as const;
  const moreOf = more && (() => {
    const { a, o } = more, m = wasAsked(a, o), p = payoutOf(a, o), item = 'flex min-h-[48px] w-full items-center gap-2.5 px-4 text-left text-[16px] text-zinc-900 transition-colors hover:bg-black/[0.03] [&_svg]:text-zinc-500';
    return (
      <Window label="Действия с заказом" onClose={() => setMore(null)}>
        <p className="break-words text-center text-[17px] font-semibold tracking-tight text-zinc-900">{nameOf(a)}</p>
        <p className="mt-0.5 break-words text-center text-[14px] text-zinc-500">{[o.client, `Заказ ${o.number || 'без номера'}`, showDate(o.date)].filter(Boolean).join(' · ')}</p>
        <p className="mt-3 text-center text-[28px] font-bold leading-tight tabular-nums tracking-tight text-zinc-900">{money(o.left)} <span className="text-[15px] font-medium text-zinc-500">{cur}</span></p>
        <p className="mt-1 text-center text-[14px] text-zinc-500">{[CLIENT[o.clientPaid], m && `Запрошено ${askedDay(m.at)}${m.sum > 0 && Math.abs(m.sum - o.left) > 0.004 ? `: ${money(m.sum)}` : ''}`].filter(Boolean).join(' · ')}</p>
        <div className="mt-4 divide-y divide-black/[0.07] overflow-hidden rounded-[16px] bg-black/[0.03]">
          <button type="button" onClick={() => startPaid(a, [o])} aria-label={`Оплатил ${nameOf(a)}, заказ ${o.number}`} className={item}>{m || o.clientPaid === 'yes' ? 'Оплатил' : 'Уже оплатил'}</button>
          <AskPayment supplier={whoIs(suppliers ?? [], a.company)} sum={o.left} order={o.client || o.number} asked={!!m} look={item} onPress={byHand ? () => { setMore(null); setSending({ a, o }); } : undefined} onAsked={sum => { mark(a, o, true, sum); setMore(null); }} />
          {inBook(a, o, item, () => setMore(null))}
          {(m || p) && !p?.done_at && (more.sure ? <button type="button" onClick={() => { setMore(null); const off = () => { if (m) mark(a, o, false); }; if (p) void payouts.takeBack([p.id]).then(off, e => setWrong((e as Error).message)); else off(); }} className={item}><span className="text-red-600">Точно отменить?</span></button> : <button type="button" onClick={() => setMore({ ...more, sure: true })} aria-label={`Отменить запрос у заказа ${o.number}`} className={item}>Отменить запрос</button>)}
          {onOpenOrder && <button type="button" onClick={() => { setMore(null); onOpenOrder(o); }} className={item}>Открыть заказ</button>}
          <button type="button" onClick={() => { setMore(null); setOpen(a.key); }} className={item}>Все закупки и оплаты</button>
        </div>
        <button type="button" onClick={() => setMore(null)} className="mt-2 h-10 w-full text-[16px] text-accent-600">Закрыть</button>
      </Window>
    );
  })();
  const waitingOf = (a: SupplierAccount) => a.orders.filter(o => o.left > 0.004).sort((x, y) => x.date.localeCompare(y.date));
  const pay = () => {
    const parts = (fits: (o: StatementOrder, asked: boolean) => boolean): Part[] => owed.map(a => ({ a, orders: waitingOf(a).filter(o => fits(o, !!wasAsked(a, o))) })).filter(p => p.orders.length);
    const toPay = parts((_, asked) => asked).map(p => ({ ...p, sum: p.orders.reduce((n, o) => n + askedSum(p.a, o), 0) })).sort((x, y) => y.sum - x.sum), ready = toPay.reduce((n, p) => n + p.sum, 0), at = nextPayDay();
    const unsent: ToSend[] = byHand ? toPay.flatMap(({ a, orders: l }) => l.filter(o => !payoutOf(a, o)).map(o => ({ id: rowId(a.key, o.id), a, o, name: nameOf(a), order: o.client || `Заказ ${o.number || 'без номера'}`, sum: askedSum(a, o), receiver: receivers.of(refs(a)) }))) : [];
    // Nothing is known about these sums yet, so they must not look as paid.
    const blind = mine.flatMap(a => a.orders.filter(o => o.unknown > 0 && !(o.left > 0.004)).map(o => ({ a, o }))).sort((x, y) => y.o.date.localeCompare(x.o.date)), seen = whole || blind.length <= FEW + 1 ? blind : blind.slice(0, FEW);
    const unknown = [...new Set(seen.map(b => b.a))].map(a => ({ a, orders: seen.filter(b => b.a === a).map(b => b.o) }));
    return (
      <div className="mt-5 space-y-7">
        <div className={`${HERO} ${fits ? 'flex items-end justify-between gap-6' : ''}`}>
          <div className="min-w-0">
            <p className="text-[15px] text-white/75">{owed.length ? `Приготовить на ${tr(at.name)}, ${[showDate(at.day), tr(at.when)].filter(Boolean).join(', ')}` : 'Осталось оплатить'}</p>
            <p className="mt-0.5 break-words text-[36px] font-bold leading-tight tabular-nums tracking-tight sm:text-[44px]">{money(ready)} <span className="text-[18px] font-semibold text-white/60">{cur}</span></p>
            <p className="mt-1 text-[14px] text-white/75">{!owed.length ? 'Всё оплачено, поставщикам ничего не должны' : toPay.length ? plural(toPay.length, 'поставщик', 'поставщика', 'поставщиков') : 'Оплата пока ни у кого не запрошена'}</p>
            {left - ready > 0.004 && <p className="text-[14px] tabular-nums text-white/75">{`Весь долг поставщикам: ${money(left)}`}</p>}
          </div>
          {toPay.length > 1 && <button type="button" aria-haspopup="dialog" onClick={() => { setWrong(''); setEveryone(true); }} className={`h-12 shrink-0 rounded-full bg-white px-6 text-[16px] font-semibold text-accent-700 transition hover:bg-white/90 ${fits ? '' : 'mt-4 w-full'}`}>Оплатил всем</button>}
        </div>
        {book.wrong && <p role="alert" className="text-[14px] text-red-600">{book.wrong}</p>}
        {group('Можно запрашивать', 'клиент оплатил', parts((o, asked) => !asked && o.clientPaid === 'yes'), 'ask')}
        {group(`Заплатить в ${tr(at.name)}`, 'оплата запрошена', toPay, 'pay', unsent.length > 1 && <button type="button" aria-haspopup="dialog" onClick={() => setSendAll(true)} className={`flex min-h-[52px] w-full items-center justify-between gap-3 px-4 text-left text-[16px] font-medium text-accent-600 sm:px-5 ${PRESS}`}><span>Отправить всех бухгалтеру</span><span className="text-[14px] font-normal tabular-nums text-zinc-500">{unsent.length}</span></button>)}
        {sendAll && !sending && <SendAll list={unsent} onClose={() => setSendAll(false)} onAdd={r => setSending({ a: r.a, o: r.o })} onSend={(l, onSent) => payouts.sendMany(l.map(({ a, o, sum, receiver }) => async () => [o.id, refs(a), sum, receiver, await coverFor(a, o, sum)]), onSent)} />}
        {group('Пока не платить', 'клиент ещё не оплатил', parts((o, asked) => !asked && o.clientPaid !== 'yes'), 'wait')}
        {group('Сумма неизвестна', '', unknown, 'blank', seen.length < blind.length && <button type="button" onClick={() => setWhole(true)} className={`min-h-[48px] w-full px-4 text-left text-[15px] text-accent-600 sm:px-5 ${PRESS}`}>Показать ещё {orders(blind.length - FEW)}</button>)}
        {everyone && <PayAll currency={cur} busy={busy} wrong={wrong} onClose={() => setEveryone(false)} onAll={(who, h) => run(() => settle(who.flatMap(w => { const p = toPay.find(x => x.a.key === w.key); return p ? [p] : []; }), h, null))} list={toPay.map(({ a, orders: l }) => ({ key: a.key, name: nameOf(a), orders: l.map(o => ({ id: o.id, client: o.client || `Заказ ${o.number || 'без номера'}`, sum: askedSum(a, o), left: o.left, blank: o.unknown })) }))} />}
      </div>
    );
  };

  const history = () => {
    // The purchases by the day of the order, the payments by their own day.
    const bought = (when.from ? mine.map(a => { const l = a.orders.filter(o => inside(o.date)), s = (f: (o: StatementOrder) => number) => l.reduce((n, o) => n + f(o), 0); return { ...a, orders: l, total: s(o => o.total), paid: s(o => o.paid), left: s(o => o.left), noPrice: s(o => o.noPrice) }; }) : mine).filter(a => a.orders.length), sum = (f: (a: SupplierAccount) => number) => bought.reduce((s, a) => s + f(a), 0), left = sum(a => a.left), owedBefore = mine.reduce((n, a) => n + a.orders.reduce((s, o) => s + (o.date < when.from ? o.left : 0), 0), 0);
    const seen = payments.filter(p => inside(p.on)).filter(p => !how || (how === 'none' ? !p.how && !p.archive : p.how === how)), months = [...new Set(seen.map(p => month(p.on)))], noPrice = sum(a => a.noPrice), total = sum(a => a.total), paid = sum(a => a.paid);
    const fact = (name: string, value: number, dot: string) => <div className={`flex items-center gap-2 text-[15px] ${fits ? '' : 'w-full'}`}><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: dot }} /><span className={`text-white/75 ${fits ? '' : 'flex-1'}`}>{name}</span><span className="font-semibold tabular-nums">{money(value)}</span></div>;
    return (
      <div className="mt-5 space-y-5">
        <div className="min-w-0">
          <div className={HERO}>
            <div className="flex items-center justify-between gap-3"><p className="text-[15px] text-white/75">Закуплено, {cur}</p><label className="relative flex h-8 min-w-0 items-center rounded-full bg-white/15 pl-3 pr-2 text-[14px] font-medium transition hover:bg-white/20"><span className="truncate">{when.name}</span><ChevronDown size={16} className="ml-1 shrink-0 text-white/70" /><select value={when.id} onChange={e => setPeriod(e.target.value)} aria-label="Период" className="absolute inset-0 h-full w-full cursor-pointer appearance-none text-[16px] text-zinc-900 opacity-0">{all.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
            <p className="mt-0.5 break-words text-[36px] font-bold leading-tight tabular-nums tracking-tight sm:text-[44px]">{money(total)}</p>
            <div className="mt-4 flex h-2.5 gap-[2px] overflow-hidden rounded-full bg-white/10">{paid > 0.004 && <span className="bg-[#7fb8a0]" style={{ flex: `${paid} 0 0` }} />}{left > 0.004 && <span className="bg-white" style={{ flex: `${left} 0 0` }} />}</div>
            <div className={`mt-4 flex ${fits ? 'gap-8' : 'flex-col gap-1.5'}`}>{fact('Оплачено', paid, '#7fb8a0')}{fact('Осталось оплатить', left, '#ffffff')}</div>
          </div>
          {noPrice > 0 && <p className="mt-3 px-1 text-[13px] text-zinc-500">Без цены закупки: {plural(noPrice, 'позиция', 'позиции', 'позиций')}, в суммы не входят</p>}
        </div>
        <div className="min-w-0">
          <Segments high label="Показать" value={tab} onChange={setTab} options={[{ id: 'all', name: 'По поставщикам' }, { id: 'paid', name: 'История оплат' }]} />
          {period === 'year' && owedBefore > 0.004 && <p className="mt-3 px-1 text-[14px] text-zinc-900">{`Не оплачено до ${showDay(when.from)}: ${money(owedBefore)} ${cur}`} <button type="button" onClick={() => setPeriod('')} className="ml-1 font-medium text-accent-600">Показать всё время</button></p>}
          {when.from && <p className="mt-3 px-1 text-[13px] text-zinc-500">{tab === 'all' ? 'По дате заказа' : 'По дате оплаты'}: {showDate(when.from)} – {showDate(when.to)}</p>}
          {tab === 'all' ? <><SameNames owner={owner} list={mine} suppliers={suppliers ?? []} onChanged={onSupplier} /><NoPrices owner={owner} list={mine} onSaved={() => setAgain(n => n + 1)} onOpenOrder={onOpenOrder} />{!bought.length && <div className={`mt-4 ${CARD}`}><p className="px-4 py-6 text-center text-[15px] text-zinc-500">За этот период закупок нет</p></div>}<div className={`mt-4 divide-y divide-black/[0.07] ${CARD}`}>{[...bought].sort((a, b) => b.total - a.total || a.company.localeCompare(b.company, 'ru')).map(a => (
            <button key={a.key} type="button" onClick={() => setOpen(a.key)} aria-label={`Statement ${a.company}`} className={`flex w-full items-center gap-3 px-4 py-3 text-left ${PRESS}`}>
              <SupplierFace name={a.company} />
              <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-semibold tracking-tight text-zinc-900">{a.company}</span><span className="block text-[13px] text-zinc-500">{orders(a.orders.length)}</span></span>
              <span className="shrink-0 text-right tabular-nums"><span className="block text-[16px] font-semibold text-zinc-900">{money(a.total)}</span><span className={`block text-[13px] ${a.left > 0.004 ? 'font-medium text-accent-700' : 'text-zinc-400'}`}>{a.left > 0.004 ? `осталось ${money(a.left)}` : a.orders.some(o => o.unknown > 0) ? 'не все цены указаны' : 'всё оплачено'}</span></span>
              <ChevronRight size={17} className="shrink-0 text-zinc-300" />
            </button>
          ))}</div></> : <>
            <div role="group" aria-label="Способ оплаты" className="mt-3 flex gap-4 overflow-x-auto px-1">{([['', 'Все'], ...PAID_HOW.map(h => [h.id, h.label]), ...(payments.some(p => !p.how && !p.archive) ? [['none', 'Не указан']] : [])] as [typeof how, string][]).map(([id, name]) => <button key={id} type="button" aria-pressed={how === id} onClick={() => setHow(id)} className={`h-8 shrink-0 text-[14px] font-medium ${how === id ? 'text-accent-600' : 'text-zinc-500'}`}>{name}</button>)}</div>
            {!seen.length && <div className={`mt-2 ${CARD}`}><p className="px-4 py-6 text-center text-[15px] text-zinc-500">Таких оплат нет</p></div>}
            {months.map(m => { const l = seen.filter(p => month(p.on) === m); return (
              <section key={m} className="mb-6 mt-2">
                <p className={`${GROUP_TITLE} flex justify-between gap-3`}><span>{m}</span><span className="tabular-nums">{money(l.reduce((s, p) => s + p.sum, 0))}</span></p>
                <div className={`divide-y divide-black/[0.07] ${CARD}`}>{l.map(p => (
                  <div key={p.id} className="flex items-center"><button type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(p.order)} aria-label={`Открыть заказ ${p.order.number}`} className={`flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left ${receipts.ready === 'ok' ? 'pr-2' : 'pr-4'} ${PRESS}`}>
                    <SupplierFace name={p.supplier} />
                    <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-semibold tracking-tight text-zinc-900">{p.supplier}</span><span className="block text-[13px] text-zinc-500">{[p.on && showDate(p.on), `заказ ${p.order.number || 'без номера'}`, p.order.client].filter(Boolean).join(' · ')}</span></span>
                    <span className="shrink-0 text-right"><span className="block text-[16px] font-semibold tabular-nums text-zinc-900">{money(p.sum)}</span><span className={`block text-[13px] ${p.how ? 'text-zinc-500' : 'text-zinc-400'}`}>{howName(p.how, p.archive)}</span></span>
                  </button>{(() => { const g = noPayer ? null : payouts.of(p.order.id, refs(p.a)); return !!g?.done_at && g.proof.length > 0 && <button type="button" aria-haspopup="dialog" onClick={() => setProof({ name: p.supplier, sum: `${money(g.sum)} ${cur}`, photos: g.proof })} title="Фото выдачи" aria-label={`Фото выдачи: ${p.supplier}, заказ ${p.order.number}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-accent-600 transition hover:bg-black/[0.05]"><Camera size={18} /></button>; })()}{receipts.ready === 'ok' && (() => { const n = receipts.of(p.order.id, refs(p.a)).length; return <button type="button" aria-haspopup="dialog" onClick={() => setSlipsOf({ a: p.a, o: p.order })} title={n ? 'Чек из банка' : 'Добавить чек'} aria-label={n ? `Чек: ${p.supplier}, заказ ${p.order.number}` : `Добавить чек: ${p.supplier}, заказ ${p.order.number}`} className={`mr-2.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${n ? 'bg-accent-50 text-accent-700' : 'text-zinc-300 hover:text-zinc-500'}`}><Paperclip size={17} /></button>; })()}</div>
                ))}</div>
              </section>
            ); })}
          </>}
        </div>
      </div>
    );
  };
  async function run(f: () => Promise<void>) {
    setBusy(true); setWrong(''); let ok = false;
    try { await f(); ok = true; const l = await loadAccounts(owner, suppliers ?? []), g = going.current; if (g) { await wait(Math.max(0, g.until - Date.now())); await leaveRows(g.ids); } setList(l); void settleBook(owner, l).then(yes => { if (yes) book.again(); }, () => undefined); /* not written now: «Бухгалтер» does it when it is opened */ } catch (e) { setWrong((e as Error).message); setAgain(n => n + 1); } finally { setBusy(false); setGone([]); going.current = null; }
    return ok;
  }
  /** One after another: two suppliers may stand in the same order. */
  async function settle(jobs: { a: SupplierAccount; orders: StatementOrder[] }[], h: PaidHow, file: File | null) {
    const l = jobs.flatMap(j => j.orders.map(o => ({ a: j.a, o, sum: payNow(j.a, o), asked: wasAsked(j.a, o)?.sum ?? 0, rest: wasAsked(j.a, o) ? askedSum(j.a, o) - payNow(j.a, o) : null }))).map(x => ({ ...x, whole: x.sum >= x.o.left - 0.004 })), undo: PaidUndo[] = [];
    let failed: Error | null = null;
    for (const { a, o, sum, whole } of l) try { undo.push(await paySupplier(owner, o.id, a.key, suppliers ?? [], h, whole ? undefined : sum)); } catch (e) { failed = e as Error; break; }
    if (failed && !undo.length) throw failed;
    const ok = l.slice(0, undo.length);
    // A part is paid: only the rest is still asked for.
    const asks = ok.flatMap(({ a, o, asked, rest, whole }) => { if (whole || rest === null) return []; requests.mark(o.id, a.key, rest > 0.004, Math.max(0, Math.round(rest * 100) / 100)); return [{ order: o.id, key: a.key, sum: asked }]; });
    const less: string[] = []; // he has more to give than was paid now: taken back, or he would pay too much
    const open = ok.flatMap(({ a, o, sum }) => { const p = payouts.of(o.id, refs(a)); if (p && !p.done_at && p.sum > sum + 0.004) less.push(p.id); /* also while his account is off: switched on again he must not pay twice */ return p && !p.done_at ? [p.id] : []; });
    let still = '';
    if (open.length) try { const given = h === 'cash' ? open.filter(x => !less.includes(x)) : [], off = open.filter(x => !given.includes(x)); if (given.length) await payouts.close(given); if (off.length) await payouts.takeBack(off); } catch { still = 'У бухгалтера эта выплата ещё стоит. Отзовите её, чтобы он не заплатил второй раз'; }
    // The payment is written already: a receipt that failed must not look like a failed payment.
    let without = '';
    if (file) try { for (const { a, o } of ok) await receipts.add(o.id, refs(a), file); } catch { without = 'Чек не загрузился. Добавьте его в SSOA, «История оплат»'; }
    const ids = ok.filter(x => x.whole).map(x => rowId(x.a.key, x.o.id)); going.current = { ids, until: Date.now() + TICK }; setGone(ids); setEveryone(false);
    setPaying(null); setSlip(null); setDone({ text: `${new Set(ok.map(x => x.a)).size > 1 ? plural(new Set(ok.map(x => x.a)).size, 'поставщик', 'поставщика', 'поставщиков') : nameOf(ok[0].a)}: ${money(ok.reduce((s, x) => s + Math.min(x.sum, x.o.left), 0))} ${cur}, ${howName(h)}`, undo, asks, open: still ? [] : open }); setWrong(failed ? `Отмечено заказов: ${ok.length} из ${l.length}. ${failed.message}` : still || without);
  }
  const paid = (h: PaidHow) => paying && void run(() => settle([paying], h, slip));
  const back = () => done && void run(async () => { for (let l = done.undo; l.length; l = l.slice(0, -1)) { await undoPaid(owner, l[l.length - 1]); setDone({ ...done, undo: l.slice(0, -1) }); } for (const x of done.asks) requests.mark(x.order, x.key, true, x.sum); await payouts.giveBack(done.open); setDone(null); });
  const sumOf = (l: StatementOrder[]) => l.reduce((s, o) => s + o.left, 0), listed = paying ? paying.orders.reduce((s, o) => s + payNow(paying.a, o), 0) : 0, blank = paying ? paying.orders.reduce((s, o) => s + (payNow(paying.a, o) >= o.left - 0.004 ? o.unknown : 0), 0) : 0;
  const stays = paying ? Math.round((sumOf(paying.orders) - listed) * 100) / 100 : 0, okSum = listed > 0 && stays > -0.004;
  const askHow = paying && createPortal(
    <div className="fixed inset-0 z-[165] flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-[18vh]" onClick={e => { if (e.target === e.currentTarget && !busy) setPaying(null); }}>
      <div role="dialog" aria-modal="true" aria-label="Как оплатили" className="w-full max-w-[340px] rounded-[26px] bg-white p-5 text-center shadow-[0_24px_64px_rgb(0_0_0_/_0.28)]">
        <p className="text-[17px] font-semibold tracking-tight text-zinc-900">Как оплатили?</p>
        <p className="mt-0.5 break-words text-[14px] text-zinc-500">{(paying.orders.length > 1 ? [nameOf(paying.a), orders(paying.orders.length), paying.orders.map(o => o.client || o.number).filter(Boolean).join(', ')] : [nameOf(paying.a), paying.orders[0].client, paying.orders[0].number && `Заказ ${paying.orders[0].number}`]).filter(Boolean).join(' · ')}</p>
        {paying.orders.length === 1 ? <label className="mt-3 flex items-center justify-center gap-2 rounded-2xl bg-black/[0.05] px-4 focus-within:ring-2 focus-within:ring-accent-600/40"><input value={paying.sum} disabled={busy} onChange={e => setPaying({ ...paying, sum: e.target.value })} inputMode="decimal" aria-label="Сколько оплатили" className="h-14 w-full min-w-0 bg-transparent text-center text-[28px] font-bold tabular-nums tracking-tight text-zinc-900 outline-none" /><span className="text-[16px] font-medium text-zinc-500">{cur}</span></label>
          : <p className="mt-3 text-[30px] font-bold tabular-nums tracking-tight text-zinc-900">{money(listed)} <span className="text-[16px] font-medium text-zinc-500">{cur}</span></p>}
        {stays > 0.004 && listed > 0 && <p className="mt-1.5 text-[14px] text-zinc-600">{`Останется оплатить ${money(stays)} из ${money(sumOf(paying.orders))}`}</p>}
        {stays < -0.004 && <p role="alert" className="mt-1.5 text-[14px] text-red-600">{`Больше, чем осталось: ${money(sumOf(paying.orders))}`}</p>}
        {blank > 0 && <p className="mt-1 text-[14px] text-amber-700">Без цены закупки: {blank}. Тоже будет отмечено как оплаченное</p>}
        {receipts.ready === 'ok' && <><input ref={slipInput} type="file" accept={RECEIPT_TYPES} className="hidden" aria-label="Файл чека" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const no = receiptWrong(f); setWrong(no); setSlip(no ? null : f); }} />
          <button type="button" disabled={busy} onClick={() => (slip ? setSlip(null) : slipInput.current?.click())} aria-label={slip ? 'Убрать чек' : 'Приложить чек'} className={`mt-3 inline-flex h-9 max-w-full items-center gap-1.5 rounded-full px-3.5 text-[14px] font-medium transition ${slip ? 'bg-accent-50 text-accent-700' : 'bg-black/[0.05] text-zinc-600'}`}>{slip ? <><Check size={16} className="shrink-0" /><span className="min-w-0 truncate">{slip.name}</span><X size={15} className="shrink-0" /></> : <><Paperclip size={16} className="shrink-0" />Чек из банка, необязательно</>}</button></>}
        <div className="mt-4 space-y-2">{PAID_HOW.map(h => <button key={h.id} type="button" disabled={busy || !okSum} onClick={() => paid(h.id)} className="h-12 w-full rounded-full bg-accent-600 text-[17px] font-medium text-white transition disabled:opacity-40">{h.label}</button>)}
          <button type="button" disabled={busy} onClick={() => setPaying(null)} className="h-10 w-full text-[16px] text-accent-600">Отмена</button></div>
        {wrong && <p role="alert" className="mt-1 text-[14px] text-red-600">{wrong}</p>}
      </div>
    </div>, document.body);
  const told = done && !paying && createPortal(
    <div role="status" className="fixed inset-x-4 bottom-24 z-[160] mx-auto max-w-[420px] rounded-[20px] bg-zinc-900 px-4 py-3 text-white shadow-[0_12px_40px_rgb(0_0_0_/_0.3)]">
      <div className="flex items-center gap-3"><div className="min-w-0 flex-1"><p className="text-[15px] font-medium">Оплата отмечена</p><p className="break-words text-[13px] text-white/70">{done.text}</p></div>
        <button type="button" disabled={busy || !done.undo.length} onClick={back} className="h-9 shrink-0 rounded-full bg-white/15 px-3.5 text-[14px] font-medium disabled:opacity-40">Отменить</button>
        <button type="button" onClick={() => setDone(null)} aria-label="Закрыть сообщение об оплате" className="-mr-1 shrink-0 p-1 text-white/60"><X size={18} /></button></div>
      {wrong && <p role="alert" className="mt-1 text-[13px] text-red-300">{wrong}</p>}
    </div>, document.body);
  return frame(<>{view === 'pay' ? pay() : history()}{view === 'pay' && <><AskNotes />{moreOf}{askHow}{told}{sending && <PayoutSheet supplier={whoIs(suppliers ?? [], sending.a.company)} name={nameOf(sending.a)} order={sending.o.client || sending.o.number} sum={askedSum(sending.a, sending.o)} now={receivers.of(refs(sending.a))} known={receivers.known} sent={!!payoutOf(sending.a, sending.o)} onSaveReceiver={r => receivers.save(refs(sending.a), r)} owed={sending.o.unknown > 0 ? 0 : sending.o.left} onSend={async (sum, r) => payouts.send(sending.o.id, refs(sending.a), sum, r, await coverFor(sending.a, sending.o, sum))} onAsked={sum => mark(sending.a, sending.o, true, sum)} onClose={() => setSending(null)} />}</>}{proof && <ProofWindow {...proof} onClose={() => setProof(null)} />}{slipsOf && <Receipts about={[nameOf(slipsOf.a), slipsOf.o.client, `Заказ ${slipsOf.o.number || 'без номера'}`].filter(Boolean).join(' · ')} list={receipts.of(slipsOf.o.id, refs(slipsOf.a))} onAdd={f => receipts.add(slipsOf.o.id, refs(slipsOf.a), f)} onRemove={receipts.remove} onClose={() => setSlipsOf(null)} />}{shown.length > 0 && <Statement supplier={shown[0]} list={shown.flatMap(a => a.orders)} since={view === 'statement' ? when.from : ''} till={view === 'statement' ? when.to : ''} onClose={() => setOpen('')} onOpenOrder={onOpenOrder} />}</>);
}
