import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { GROUP_TITLE } from '../lib/sheet';
import { PAID_HOW, type PaidHow } from '../lib/expenseLabels';
import { plural } from '../lib/watchdog';
import { isCalled, type Supplier } from '../lib/suppliers';
import AskPayment, { AskNotes } from './AskPayment';
import SupplierFace, { colorsFor } from './SupplierFace';
import { askedDay } from '../lib/paymentRequests';
import { useAsked } from '../lib/useOrderDues';
import { loadAccounts, money, showDay, type StatementOrder, type SupplierAccount } from '../lib/supplierStatement';
import { SUPPLIER_CURRENCY } from '../lib/supplierSums';
import { Statement, howName, type OpenOrder } from './SupplierStatement';

const FEW = 5;
const CARD = 'overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)]';
/** The dark card with the main sum: the one place the eye goes to first. */
const HERO = 'rounded-[24px] bg-[#1c1c1e] bg-gradient-to-br from-[#34343a] to-[#161618] p-5 text-white shadow-[0_12px_32px_rgb(0_0_0_/_0.18)] sm:p-6';
const COLS = 'mt-5 grid items-start gap-5';
const PRESS = 'transition-colors hover:bg-black/[0.02] active:bg-black/[0.04]';
const month = (d: string) => { if (!d) return 'Дата не указана'; const s = new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(/\s*г\.$/, ''); return s[0].toUpperCase() + s.slice(1); };
const orders = (n: number) => plural(n, 'заказ', 'заказа', 'заказов');
const note = (text: string) => <p className="py-16 text-center text-[15px] text-zinc-500">{text}</p>;

/** The money side of the suppliers. «pay»: whom to pay now and for which order. «statement»: everything bought and every payment. */
export default function AllStatements({ view, owner, suppliers, onOpenOrder }: { view: 'pay' | 'statement'; owner: string; suppliers: Supplier[] | null; onOpenOrder?: OpenOrder }) {
  const [list, setList] = useState<SupplierAccount[] | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'all' | 'paid'>('all');
  const [how, setHow] = useState<PaidHow | 'none' | ''>('');
  const box = useRef<HTMLDivElement>(null), [wide, setWide] = useState(true); // two columns fit
  useEffect(() => { const el = box.current; if (!el) return; const f = () => setWide(el.clientWidth >= 820); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, []);
  const [open, setOpen] = useState('');
  const [whole, setWhole] = useState(false); // all the orders without a price are shown
  const requests = useAsked(owner, view === 'pay'); // who was already sent how to receive the money
  useEffect(() => {
    if (!suppliers) return;
    let on = true;
    loadAccounts(owner, suppliers).then(l => { if (on) { setList(l); setError(''); } }, e => { if (on) setError((e as Error).message); });
    return () => { on = false; };
  }, [owner, suppliers]);
  const mine = list ?? [], cur = SUPPLIER_CURRENCY, sum = (f: (a: SupplierAccount) => number) => mine.reduce((s, a) => s + f(a), 0);
  const owed = mine.filter(a => a.left > 0.004), left = sum(a => a.left);
  const payments = useMemo(() => (list ?? []).flatMap(a => a.orders.flatMap(o => o.payments.map((p, i) => ({ ...p, id: `${a.key}|${o.id}|${i}`, supplier: a.company, order: o })))).sort((a, b) => b.on.localeCompare(a.on) || b.order.date.localeCompare(a.order.date)), [list]);
  const colors = useMemo(() => colorsFor((list ?? []).map(a => a.company)), [list]), color = (a: SupplierAccount) => colors.get(a.company) ?? '#8e8e93';
  const frame = (what: ReactNode) => <div ref={box}>{what}</div>;
  if (error) return frame(note(error));
  if (!list) return frame(note('Считаю…'));
  if (!list.length) return frame(note('Подтверждённых заказов с поставщиками пока нет'));

  const shown = open ? list.filter(a => a.key === open) : [];
  const wasAsked = (a: SupplierAccount, o: StatementOrder) => requests.of(o.id, a.key);
  const mark = (a: SupplierAccount, o: StatementOrder, on: boolean, sum = o.left) => requests.mark(o.id, a.key, on, sum);
  /** One order: which one, how much, what to do. */
  const row = (o: StatementOrder, under: ReactNode, right: ReactNode) => { const number = `Заказ ${o.number || 'без номера'}`; return (
    <div key={o.id} className="flex items-center gap-3 px-4 py-3 sm:gap-5 sm:px-5">
      <button type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(o)} aria-label={`Открыть заказ ${o.number}`} className="group min-w-0 flex-1 text-left">
        <span className="block break-words text-[15px] font-medium text-zinc-900 group-enabled:group-hover:text-accent-700">{o.client || number}</span>
        <span className="block break-words text-[13px] text-zinc-500">{[o.client && number, showDay(o.date)].filter(Boolean).join(' · ')}</span>
        {under}
      </button>
      {right}
    </div>
  ); };
  /** Why the payment is not requested yet: the client has not paid us. */
  const CLIENT = { yes: ['Клиент оплатил', 'bg-accent-50 text-accent-700', 'bg-accent-600'], part: ['Клиент оплатил частично', 'bg-amber-50 text-amber-800', 'bg-amber-400'], no: ['Клиент не оплатил', 'bg-rose-50 text-rose-700', 'bg-rose-500'] } as const;
  const client = (o: StatementOrder) => { const [text, look, dot] = CLIENT[o.clientPaid]; return <span className={`mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-medium leading-none ${look}`}><span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />{text}</span>; };
  const due = (a: SupplierAccount, o: StatementOrder) => {
    const m = wasAsked(a, o), more = [o.paid > 0 && `оплачено ${money(o.paid)}`, o.unknown > 0 && `без цены: ${o.unknown}`].filter(Boolean).join(' · ');
    return row(o, <>{more && <span className="block text-[13px] text-zinc-500">{more}</span>}{client(o)}</>, <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-5">
      <div className="text-right"><p className="text-[17px] font-semibold tabular-nums tracking-tight text-zinc-900">{money(o.left)}</p>{m && <p className="text-[13px] tabular-nums text-accent-700">Запрошено {askedDay(m.at)}{Math.abs(m.sum - o.left) > 0.004 && `: ${money(m.sum)}`}</p>}</div>
      <div className="flex items-center justify-end gap-1 sm:w-[190px]">{m && <button type="button" onClick={() => mark(a, o, false)} aria-label={`Убрать отметку «Запрошено» у заказа ${o.number}`} className="h-9 px-2 text-[14px] text-zinc-500 active:opacity-50">Убрать</button>}<AskPayment supplier={suppliers?.find(s => isCalled(s, a.company))} sum={o.left} order={o.client || o.number} asked={!!m} onAsked={sum => mark(a, o, true, sum)} /></div>
    </div>);
  };
  type Part = { a: SupplierAccount; orders: StatementOrder[] };
  /** Suppliers one under another, each with his orders beside the name. */
  const group = (title: string, parts: Part[], show: (a: SupplierAccount, o: StatementOrder) => ReactNode, foot?: ReactNode) => parts.length > 0 && (
    <section aria-label={title}>
      <h2 className="mb-2 flex items-baseline gap-2 px-1 text-[20px] font-bold tracking-tight text-zinc-900">{title}<span className="text-[15px] font-medium text-zinc-400">{parts.reduce((n, p) => n + p.orders.length, 0)}</span></h2>
      <div className={`divide-y divide-black/[0.08] ${CARD}`}>
        {parts.map(({ a, orders: l }) => { const total = l.reduce((s, o) => s + o.left, 0); return (
          <div key={a.key} className={wide ? 'grid' : ''} style={wide ? { gridTemplateColumns: 'minmax(0, 300px) minmax(0, 1fr)' } : undefined}>
            <button type="button" onClick={() => setOpen(a.key)} aria-label={`Statement ${a.company}`} title="Все закупки и оплаты" className={`group text-left ${wide ? 'self-start py-3 pl-5' : 'flex w-full items-baseline justify-between gap-3 px-4 pt-3.5'}`}>
              <span className="block min-w-0 break-words text-[17px] font-semibold leading-snug tracking-tight text-zinc-900 group-hover:text-accent-700">{a.nick.trim() || a.company}</span>
              {l.length > 1 && total > 0.004 && <span className="block shrink-0 text-[13px] tabular-nums text-zinc-500">{orders(l.length)} · {money(total)}</span>}
            </button>
            <div className="min-w-0 divide-y divide-black/[0.05]">{l.map(o => show(a, o))}</div>
          </div>
        ); })}
        {foot}
      </div>
    </section>
  );
  const waitingOf = (a: SupplierAccount) => a.orders.filter(o => o.left > 0.004).sort((x, y) => x.date.localeCompare(y.date));
  const pay = () => {
    const parts = (yes: boolean): Part[] => owed.map(a => ({ a, orders: waitingOf(a).filter(o => !!wasAsked(a, o) === yes) })).filter(p => p.orders.length);
    const sent = owed.reduce((s, a) => s + waitingOf(a).reduce((n, o) => n + Math.min(wasAsked(a, o)?.sum ?? 0, o.left), 0), 0);
    // Nothing is known about these sums yet, so they must not look as paid.
    const blind = mine.flatMap(a => a.orders.filter(o => o.unknown > 0 && !(o.left > 0.004)).map(o => ({ a, o }))).sort((x, y) => y.o.date.localeCompare(x.o.date)), seen = whole || blind.length <= FEW + 1 ? blind : blind.slice(0, FEW);
    const unknown = [...new Set(seen.map(b => b.a))].map(a => ({ a, orders: seen.filter(b => b.a === a).map(b => b.o) }));
    const fact = (name: string, value: number, dot: string) => <div className="min-w-0"><p className="flex items-center gap-2 text-[14px] text-zinc-500"><span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />{name}</p><p className="mt-0.5 text-[20px] font-semibold tabular-nums tracking-tight text-zinc-900">{money(value)}</p></div>;
    return (
      <div className="mt-5 space-y-7">
        <div className={`${CARD} p-5 sm:p-6`}>
          <div className={wide ? 'flex items-end justify-between gap-8' : 'space-y-4'}>
            <div className="min-w-0"><p className="text-[15px] text-zinc-500">Осталось оплатить</p><p className="mt-0.5 break-words text-[36px] font-bold leading-tight tabular-nums tracking-tight text-zinc-900 sm:text-[44px]">{money(left)} <span className="text-[18px] font-semibold text-zinc-400">{cur}</span></p>{!owed.length && <p className="mt-1 text-[15px] text-zinc-500">Всё оплачено, поставщикам ничего не должны</p>}</div>
            {owed.length > 0 && <div className="flex gap-8">{fact('Не запрошено', left - sent, 'bg-accent-200')}{fact('Запрошено', sent, 'bg-accent-600')}</div>}
          </div>
          {owed.length > 0 && <div className="mt-5 h-2 overflow-hidden rounded-full bg-accent-200"><div className="h-full rounded-full bg-accent-600 transition-[width] duration-500" style={{ width: `${sent / left * 100}%` }} /></div>}
        </div>
        {group('Надо запросить', parts(false), due)}
        {group('Уже запрошено', parts(true), due)}
        {group('Сумма неизвестна', unknown, (_, o) => row(o, null, <span className="shrink-0 text-right text-[14px] text-zinc-500">Нет цены закупки</span>), seen.length < blind.length && <button type="button" onClick={() => setWhole(true)} className={`min-h-[48px] w-full px-4 text-left text-[15px] text-accent-600 sm:px-5 ${PRESS}`}>Показать ещё {orders(blind.length - FEW)}</button>)}
      </div>
    );
  };

  const history = () => {
    const seen = payments.filter(p => !how || (how === 'none' ? !p.how && !p.archive : p.how === how)), months = [...new Set(seen.map(p => month(p.on)))], noPrice = sum(a => a.noPrice), total = sum(a => a.total), paid = sum(a => a.paid);
    const fact = (name: string, value: number, dot: string) => <div className="flex items-center gap-2 text-[15px]"><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: dot }} /><span className="flex-1 text-white/60">{name}</span><span className="font-semibold tabular-nums">{money(value)}</span></div>;
    const part = (id: 'all' | 'paid', name: string) => <button type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={`h-9 flex-1 rounded-[9px] text-[14px] font-medium transition ${tab === id ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}>{name}</button>;
    return (
      <div className={COLS} style={wide ? { gridTemplateColumns: 'minmax(0, 360px) minmax(0, 1fr)' } : undefined}>
        <div className="min-w-0">
          <div className={HERO}>
            <p className="text-[14px] text-white/60">Закуплено, {cur}</p>
            <p className="mt-0.5 break-words text-[36px] font-bold leading-tight tabular-nums tracking-tight sm:text-[40px]">{money(total)}</p>
            <div className="mt-4 flex h-2.5 gap-[2px] overflow-hidden rounded-full bg-white/10">{paid > 0.004 && <span className="bg-[#30d158]" style={{ flex: `${paid} 0 0` }} />}{left > 0.004 && <span className="bg-[#ff9f0a]" style={{ flex: `${left} 0 0` }} />}</div>
            <div className="mt-4 space-y-1.5">{fact('Оплачено', paid, '#30d158')}{fact('Осталось оплатить', left, '#ff9f0a')}</div>
          </div>
          {noPrice > 0 && <p className="mt-3 px-1 text-[13px] text-zinc-500">Без цены закупки: {plural(noPrice, 'позиция', 'позиции', 'позиций')}, в суммы не входят</p>}
        </div>
        <div className="min-w-0">
          <div role="group" aria-label="Показать" className="flex rounded-[12px] bg-black/[0.06] p-[3px]">{part('all', 'По поставщикам')}{part('paid', 'История оплат')}</div>
          {tab === 'all' ? <div className={`mt-4 divide-y divide-black/[0.07] ${CARD}`}>{[...mine].sort((a, b) => b.total - a.total || a.company.localeCompare(b.company, 'ru')).map(a => (
            <button key={a.key} type="button" onClick={() => setOpen(a.key)} aria-label={`Statement ${a.company}`} className={`flex w-full items-center gap-3 px-4 py-3 text-left ${PRESS}`}>
              <SupplierFace name={a.company} color={color(a)} />
              <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-semibold tracking-tight text-zinc-900">{a.company}</span><span className="block text-[13px] text-zinc-500">{orders(a.orders.length)}</span></span>
              <span className="shrink-0 text-right tabular-nums"><span className="block text-[16px] font-semibold text-zinc-900">{money(a.total)}</span><span className={`block text-[13px] ${a.left > 0.004 ? 'text-[#c45500]' : 'text-zinc-500'}`}>{a.left > 0.004 ? `осталось ${money(a.left)}` : a.orders.some(o => o.unknown > 0) ? 'не все цены указаны' : 'всё оплачено'}</span></span>
              <ChevronRight size={17} className="shrink-0 text-zinc-300" />
            </button>
          ))}</div> : <>
            <div role="group" aria-label="Способ оплаты" className="mt-3 flex gap-4 overflow-x-auto px-1">{([['', 'Все'], ...PAID_HOW.map(h => [h.id, h.label]), ...(payments.some(p => !p.how && !p.archive) ? [['none', 'Не указан']] : [])] as [typeof how, string][]).map(([id, name]) => <button key={id} type="button" aria-pressed={how === id} onClick={() => setHow(id)} className={`h-8 shrink-0 text-[14px] font-medium ${how === id ? 'text-accent-600' : 'text-zinc-500'}`}>{name}</button>)}</div>
            {!seen.length && <div className={`mt-2 ${CARD}`}><p className="px-4 py-6 text-center text-[15px] text-zinc-500">Таких оплат нет</p></div>}
            {months.map(m => { const l = seen.filter(p => month(p.on) === m); return (
              <section key={m} className="mb-6 mt-2">
                <p className={`${GROUP_TITLE} flex justify-between gap-3`}><span>{m}</span><span className="tabular-nums">{money(l.reduce((s, p) => s + p.sum, 0))}</span></p>
                <div className={`divide-y divide-black/[0.07] ${CARD}`}>{l.map(p => (
                  <button key={p.id} type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(p.order)} aria-label={`Открыть заказ ${p.order.number}`} className={`flex w-full items-center gap-3 px-4 py-3 text-left ${PRESS}`}>
                    <SupplierFace name={p.supplier} color={colors.get(p.supplier)} />
                    <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-semibold tracking-tight text-zinc-900">{p.supplier}</span><span className="block text-[13px] text-zinc-500">{[p.on && showDay(p.on), `заказ ${p.order.number || 'без номера'}`, p.order.client].filter(Boolean).join(' · ')}</span></span>
                    <span className="shrink-0 text-right"><span className="block text-[16px] font-semibold tabular-nums text-zinc-900">{money(p.sum)}</span><span className={`block text-[13px] ${p.how ? 'text-zinc-500' : 'text-zinc-400'}`}>{howName(p.how, p.archive)}</span></span>
                  </button>
                ))}</div>
              </section>
            ); })}
          </>}
        </div>
      </div>
    );
  };
  return frame(<>{view === 'pay' ? pay() : history()}{view === 'pay' && <AskNotes />}{shown.length > 0 && <Statement supplier={shown[0]} list={shown.flatMap(a => a.orders)} onClose={() => setOpen('')} onOpenOrder={onOpenOrder} />}</>);
}
