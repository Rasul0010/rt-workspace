import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { GROUP, GROUP_TITLE } from '../lib/sheet';
import { PAID_HOW, type PaidHow } from '../lib/expenseLabels';
import { plural } from '../lib/watchdog';
import { isCalled, type Supplier } from '../lib/suppliers';
import AskPayment from './AskPayment';
import { askedHere, askedKey, pullAsked, setAsked } from '../lib/paymentRequests';
import { loadAccounts, money, showDay, type StatementOrder, type SupplierAccount } from '../lib/supplierStatement';
import { SUPPLIER_CURRENCY } from '../lib/supplierSums';
import { Statement, howName, type OpenOrder } from './SupplierStatement';

const FEW = 5;
/** Every supplier has a colour of his own, so it is seen at once where one ends and another begins. */
const COLORS = ['#0071e3', '#f08a00', '#28a745', '#a04fd1', '#e8345a', '#1f9bb5', '#5856d6', '#9a7b52'];
const color = (i: number) => COLORS[i % COLORS.length];
const letters = (name: string) => { const w = name.trim().split(/[\s.,-]+/).filter(Boolean); return ((w[0]?.[0] ?? '') + (w[1]?.[0] ?? '')).toUpperCase(); };
const PRESS = 'transition-colors hover:bg-black/[0.02] active:bg-black/[0.04]';
const chip = (on: boolean) => `h-9 shrink-0 rounded-full px-3.5 text-[14px] font-medium transition active:scale-[0.97] ${on ? 'bg-accent-600 text-white' : 'bg-white text-zinc-900'}`;
const month = (d: string) => { if (!d) return 'Дата не указана'; const s = new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(/\s*г\.$/, ''); return s[0].toUpperCase() + s.slice(1); };
const dubaiDay = (at: string) => new Date(Date.parse(at) + 4 * 36e5).toISOString().slice(0, 10);
const orders = (n: number) => plural(n, 'заказ', 'заказа', 'заказов');
const note = (text: string) => <p className="py-16 text-center text-[15px] text-zinc-500">{text}</p>;

/** The money side of the suppliers. «pay»: whom to pay now and for which order. «statement»: everything bought and every payment. */
export default function AllStatements({ view, owner, suppliers, onOpenOrder }: { view: 'pay' | 'statement'; owner: string; suppliers: Supplier[] | null; onOpenOrder?: OpenOrder }) {
  const [list, setList] = useState<SupplierAccount[] | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'all' | 'paid'>('all');
  const [how, setHow] = useState<PaidHow | 'none' | ''>('');
  const [open, setOpen] = useState('');
  const [whole, setWhole] = useState<string[]>([]); // suppliers with all their orders shown
  const [asked, setAskedMap] = useState(askedHere); // who was already sent how to receive the money
  useEffect(() => {
    if (view !== 'pay') return;
    let on = true;
    const pull = () => { if (document.visibilityState === 'visible') void pullAsked(owner).then(m => { if (on && m) setAskedMap(m); }, () => undefined); };
    pull(); document.addEventListener('visibilitychange', pull);
    return () => { on = false; document.removeEventListener('visibilitychange', pull); };
  }, [owner, view]);
  useEffect(() => {
    if (!suppliers) return;
    let on = true;
    loadAccounts(owner, suppliers).then(l => { if (on) { setList(l); setError(''); } }, e => { if (on) setError((e as Error).message); });
    return () => { on = false; };
  }, [owner, suppliers]);
  const mine = list ?? [], cur = SUPPLIER_CURRENCY, sum = (f: (a: SupplierAccount) => number) => mine.reduce((s, a) => s + f(a), 0);
  const owed = mine.filter(a => a.left > 0.004), left = sum(a => a.left);
  const payments = useMemo(() => (list ?? []).flatMap(a => a.orders.flatMap(o => o.payments.map((p, i) => ({ ...p, id: `${a.key}|${o.id}|${i}`, supplier: a.company, order: o })))).sort((a, b) => b.on.localeCompare(a.on) || b.order.date.localeCompare(a.order.date)), [list]);
  if (error) return note(error);
  if (!list) return note('Считаю…');
  if (!list.length) return note('Подтверждённых заказов с поставщиками пока нет');

  const shown = open ? list.filter(a => a.key === open) : [];
  const more = (key: string, n: number) => <button type="button" onClick={() => setWhole(w => [...w, key])} className={`min-h-[48px] w-full px-4 text-left text-[15px] text-accent-600 sm:px-5 ${PRESS}`}>Показать ещё {orders(n)}</button>;
  const line = (o: StatementOrder, title: string, value: string, under = '') => (
    <button key={title + o.id} type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(o)} aria-label={`Открыть заказ ${o.number}`} className={`flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left sm:px-5 ${PRESS}`}>
      <span className="min-w-0 flex-1"><span className="block break-words text-[16px] text-zinc-900">{title}</span><span className="block break-words text-[14px] text-zinc-500">{[o.client, showDay(o.date)].filter(Boolean).join(' · ')}</span></span>
      <span className="shrink-0 text-right tabular-nums"><span className="block text-[16px] text-zinc-900">{value}</span>{under && <span className="block text-[13px] text-zinc-500">{under}</span>}</span>
      <ChevronRight size={17} className="shrink-0 text-zinc-300" />
    </button>
  );
  /** The order is known to everybody by the code of the client, as TJ-181. */
  const wasAsked = (a: SupplierAccount, o: StatementOrder) => { const m = asked[askedKey(o.id, a.key)]; return m?.asked ? m : null; };
  const mark = (a: SupplierAccount, o: StatementOrder, on: boolean) => setAskedMap(setAsked(owner, askedKey(o.id, a.key), on, o.left));
  const ask = (a: SupplierAccount, o: StatementOrder) => { const m = wasAsked(a, o); return <div key={o.id}><div className="flex items-center pr-3 sm:pr-4"><div className="min-w-0 flex-1">{line(o, number(o), money(o.left), [o.paid > 0 && `оплачено ${money(o.paid)}`, o.unknown > 0 && `без цены: ${o.unknown}`].filter(Boolean).join(' · '))}</div><AskPayment supplier={suppliers?.find(s => isCalled(s, a.company))} sum={o.left} order={o.client || o.number} asked={!!m} onAsked={() => mark(a, o, true)} /></div>
    {m && <div className="-mt-1.5 flex items-center gap-1.5 pb-1.5 pl-4 pr-3 text-[14px] sm:pl-5 sm:pr-4"><Check size={15} strokeWidth={2.5} className="shrink-0 text-emerald-600" /><span className="min-w-0 flex-1 text-emerald-700">Запрошено {showDay(dubaiDay(m.at))}{Math.abs(m.sum - o.left) > 0.004 && `, тогда было ${money(m.sum)}`}</span><button type="button" onClick={() => mark(a, o, false)} aria-label={`Убрать отметку «Запрошено» у заказа ${o.number}`} className="h-9 shrink-0 px-2 text-zinc-500 active:opacity-50">Убрать</button></div>}</div>; };
  const number = (o: StatementOrder) => `Заказ ${o.number || 'без номера'}`;

  /** One card for one supplier: his sum above, and every order it is made of below. */
  const debt = (a: SupplierAccount, i: number) => {
    const l = a.orders.filter(o => o.left > 0.004).sort((x, y) => x.date.localeCompare(y.date)), all = whole.includes(a.key) || l.length <= FEW + 1;
    return (
      <section key={a.key} data-debt={a.key} aria-label={`К оплате ${a.company}`} className="rounded-[20px] bg-white">
        <button type="button" onClick={() => setOpen(a.key)} aria-label={`Statement ${a.company}`} className={`flex w-full items-center gap-3 rounded-t-[20px] px-4 py-3.5 text-left transition active:opacity-70 sm:px-5`} style={{ backgroundColor: `${color(i)}1f` }}>
          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[15px] font-semibold text-white" style={{ backgroundColor: color(i) }}>{letters(a.company)}</span>
          <span className="min-w-0 flex-1"><span className="block break-words text-[19px] font-semibold leading-snug tracking-tight text-zinc-900">{a.company}</span><span className="block text-[14px] text-zinc-600">{orders(a.waiting)}{l.some(o => wasAsked(a, o)) && ` · запрошено\u00a0${l.filter(o => wasAsked(a, o)).length}`}</span></span>
          <span className="shrink-0 text-[21px] font-bold leading-snug tabular-nums tracking-tight text-zinc-900">{money(a.left)}</span>
          <ChevronRight size={17} className="shrink-0 text-zinc-400" />
        </button>
        <div className="divide-y divide-black/[0.07]">
          {(all ? l : l.slice(0, FEW)).map(o => ask(a, o))}
          {!all && more(a.key, l.length - FEW)}
        </div>
      </section>
    );
  };
  /** Whose part of the debt is how large, as the storage of an iPhone. A press leads to the supplier. */
  const share = () => {
    const top = owed.slice(0, owed.length > 6 ? 5 : 6), rest = owed.slice(top.length).reduce((n, a) => n + a.left, 0);
    return (
      <div className="mt-4 px-1">
        <div aria-hidden className="flex h-4 gap-[2px] overflow-hidden rounded-full">{top.map((a, i) => <span key={a.key} className="min-w-[4px]" style={{ flex: `${a.left} 0 0`, backgroundColor: color(i) }} />)}{rest > 0 && <span className="min-w-[4px] bg-zinc-400" style={{ flex: `${rest} 0 0` }} />}</div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">{top.map((a, i) => <button key={a.key} type="button" onClick={() => document.querySelector(`[data-debt="${CSS.escape(a.key)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className="flex min-h-[28px] max-w-full items-center gap-1.5 text-[14px] text-zinc-600 active:opacity-50"><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color(i) }} /><span className="truncate">{a.nick.trim() || a.company}</span><span className="font-medium tabular-nums text-zinc-900">{money(a.left)}</span></button>)}{rest > 0 && <span className="flex min-h-[28px] items-center gap-1.5 text-[14px] text-zinc-600"><span aria-hidden className="h-2.5 w-2.5 rounded-full bg-zinc-400" />Другие <span className="font-medium tabular-nums text-zinc-900">{money(rest)}</span></span>}</div>
      </div>
    );
  };
  const pay = () => {
    // Nothing is known about these sums yet, so they must not look as paid.
    const blind = mine.flatMap(a => a.orders.filter(o => o.unknown > 0 && !(o.left > 0.004)).map(o => ({ a, o }))).sort((x, y) => y.o.date.localeCompare(x.o.date)), all = whole.includes('?') || blind.length <= FEW + 1;
    return <>
      <div className="mt-7 min-w-0 px-1"><p className="text-[15px] text-zinc-500">Осталось оплатить</p><p className="break-words text-[38px] font-bold leading-tight tabular-nums tracking-tight text-zinc-900 sm:text-[48px]">{money(left)} <span className="text-[20px] font-semibold text-zinc-400 sm:text-[24px]">{cur}</span></p>{owed.length > 0 && <p className="text-[15px] text-zinc-500">{plural(owed.length, 'поставщик', 'поставщика', 'поставщиков')} · {orders(owed.reduce((n, a) => n + a.waiting, 0))}</p>}
      </div>
      {owed.length ? <>{owed.length > 1 && share()}<div className="mt-6 space-y-5">{owed.map(debt)}</div></> : <div className="mt-5 rounded-[20px] bg-white px-4 py-10 text-center"><p className="text-[19px] font-semibold tracking-tight text-zinc-900">Всё оплачено</p><p className="mt-0.5 text-[15px] text-zinc-500">Поставщикам ничего не должны</p></div>}
      {blind.length > 0 && <section className="mt-7"><p className={GROUP_TITLE}>Сумма неизвестна: в заказе нет цены закупки</p><div className={GROUP}>{(all ? blind : blind.slice(0, FEW)).map(({ a, o }) => line(o, a.company, number(o)))}{!all && more('?', blind.length - FEW)}</div></section>}
    </>;
  };

  const fact = (name: string, value: number, tone = 'text-zinc-900') => <div className="min-w-0 rounded-[20px] bg-white px-4 py-3.5"><p className="text-[13px] text-zinc-500">{name}</p><p className={`break-words text-[19px] font-semibold tabular-nums tracking-tight sm:text-[22px] ${tone}`}>{money(value)}</p></div>;
  const history = () => {
    const seen = payments.filter(p => !how || (how === 'none' ? !p.how && !p.archive : p.how === how)), months = [...new Set(seen.map(p => month(p.on)))], noPrice = sum(a => a.noPrice);
    return <>
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1">{fact(`Закуплено, ${cur}`, sum(a => a.total))}{fact('Оплачено', sum(a => a.paid))}{fact('Осталось оплатить', left, left > 0.004 ? 'text-red-600' : undefined)}</div>
      {noPrice > 0 && <p className="mt-2 px-1 text-[13px] text-zinc-500">Без цены закупки: {plural(noPrice, 'позиция', 'позиции', 'позиций')}, в суммы не входят</p>}
      <div role="group" aria-label="Показать" className="mt-5 flex gap-1.5"><button type="button" aria-pressed={tab === 'all'} onClick={() => setTab('all')} className={chip(tab === 'all')}>По поставщикам</button><button type="button" aria-pressed={tab === 'paid'} onClick={() => setTab('paid')} className={chip(tab === 'paid')}>История оплат</button></div>
      {tab === 'all' ? <div className={`mt-3 ${GROUP}`}>{[...mine].sort((a, b) => b.total - a.total || a.company.localeCompare(b.company, 'ru')).map(a => (
        <button key={a.key} type="button" onClick={() => setOpen(a.key)} aria-label={`Statement ${a.company}`} className={`flex w-full items-center gap-3 px-4 py-3 text-left sm:px-5 ${PRESS}`}>
          <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-medium text-zinc-900">{a.company}</span><span className="block text-[14px] text-zinc-500">{orders(a.orders.length)}</span></span>
          <span className="shrink-0 text-right tabular-nums"><span className="block text-[16px] font-medium text-zinc-900">{money(a.total)}</span><span className={`block text-[13px] ${a.left > 0.004 ? 'text-red-600' : 'text-zinc-500'}`}>{a.left > 0.004 ? `осталось ${money(a.left)}` : a.orders.some(o => o.unknown > 0) ? 'не все цены указаны' : 'всё оплачено'}</span></span>
          <ChevronRight size={17} className="shrink-0 text-zinc-300" />
        </button>
      ))}</div> : <>
        <div role="group" aria-label="Способ оплаты" className="mt-3 flex gap-4 overflow-x-auto px-1">{([['', 'Все'], ...PAID_HOW.map(h => [h.id, h.label]), ...(payments.some(p => !p.how && !p.archive) ? [['none', 'Не указан']] : [])] as [typeof how, string][]).map(([id, name]) => <button key={id} type="button" aria-pressed={how === id} onClick={() => setHow(id)} className={`h-8 shrink-0 text-[14px] font-medium ${how === id ? 'text-accent-600' : 'text-zinc-500'}`}>{name}</button>)}</div>
        {!seen.length && <div className={`mt-2 ${GROUP}`}><p className="px-4 py-6 text-center text-[15px] text-zinc-500">Таких оплат нет</p></div>}
        {months.map(m => { const l = seen.filter(p => month(p.on) === m); return (
          <section key={m} className="mb-6 mt-2">
            <p className={`${GROUP_TITLE} flex justify-between gap-3`}><span>{m}</span><span className="tabular-nums">{money(l.reduce((s, p) => s + p.sum, 0))}</span></p>
            <div className={GROUP}>{l.map(p => (
              <button key={p.id} type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(p.order)} aria-label={`Открыть заказ ${p.order.number}`} className={`flex w-full items-center gap-3 px-4 py-3 text-left sm:px-5 ${PRESS}`}>
                <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-medium text-zinc-900">{p.supplier}</span><span className="block text-[14px] text-zinc-500">{[p.on && showDay(p.on), `заказ ${p.order.number || 'без номера'}`, p.order.client].filter(Boolean).join(' · ')}</span></span>
                <span className="shrink-0 text-right"><span className="block text-[16px] font-medium tabular-nums text-zinc-900">{money(p.sum)}</span><span className={`block text-[13px] ${p.how ? 'text-zinc-500' : 'text-zinc-400'}`}>{howName(p.how, p.archive)}</span></span>
              </button>
            ))}</div>
          </section>
        ); })}
      </>}
    </>;
  };
  return <>{view === 'pay' ? pay() : history()}{shown.length > 0 && <Statement supplier={shown[0]} list={shown.flatMap(a => a.orders)} onClose={() => setOpen('')} onOpenOrder={onOpenOrder} />}</>;
}
