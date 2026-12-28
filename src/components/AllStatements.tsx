import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { GROUP, GROUP_TITLE } from '../lib/sheet';
import { PAID_HOW, type PaidHow } from '../lib/expenseLabels';
import { plural } from '../lib/watchdog';
import type { Supplier } from '../lib/suppliers';
import { loadAccounts, money, showDay, type SupplierAccount } from '../lib/supplierStatement';
import { Statement, howName, type OpenOrder } from './SupplierStatement';

const FEW = 5;
const chip = (on: boolean) => `h-9 shrink-0 rounded-full px-3.5 text-[14px] font-medium transition active:scale-[0.97] ${on ? 'bg-accent-600 text-white' : 'bg-white text-zinc-900'}`;
const month = (d: string) => { if (!d) return 'Дата не указана'; const s = new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(/\s*г\.$/, ''); return s[0].toUpperCase() + s.slice(1); };

/** Statement of all suppliers: whom we owe and how much, and every payment with its day and kind. */
export default function AllStatements({ owner, suppliers, onOpenOrder }: { owner: string; suppliers: Supplier[] | null; onOpenOrder?: OpenOrder }) {
  const [list, setList] = useState<SupplierAccount[] | null>(null);
  const [error, setError] = useState('');
  const [currency, setCurrency] = useState('');
  const [tab, setTab] = useState<'due' | 'paid'>('due');
  const [how, setHow] = useState<PaidHow | 'none' | ''>('');
  const [open, setOpen] = useState('');
  const [whole, setWhole] = useState<string[]>([]); // suppliers with all their orders shown
  useEffect(() => {
    if (!suppliers) return;
    let on = true;
    loadAccounts(owner, suppliers).then(l => { if (on) { setList(l); setError(''); } }, e => { if (on) setError((e as Error).message); });
    return () => { on = false; };
  }, [owner, suppliers]);
  const currencies = useMemo(() => { const n = new Map<string, number>(); for (const a of list ?? []) n.set(a.currency, (n.get(a.currency) ?? 0) + a.orders.length); return [...n].sort((a, b) => b[1] - a[1]).map(x => x[0]); }, [list]);
  const cur = currencies.includes(currency) ? currency : currencies[0] ?? '';
  const mine = (list ?? []).filter(a => a.currency === cur), sum = (f: (a: SupplierAccount) => number) => mine.reduce((s, a) => s + f(a), 0);
  const owed = mine.filter(a => a.left > 0.004), clear = mine.filter(a => !(a.left > 0.004)), noPrice = sum(a => a.noPrice);
  const payments = useMemo(() => (list ?? []).filter(a => a.currency === cur).flatMap(a => a.orders.flatMap(o => o.payments.map((p, i) => ({ ...p, id: `${a.key}|${o.id}|${i}`, supplier: a.company, order: o })))).sort((a, b) => b.on.localeCompare(a.on) || b.order.date.localeCompare(a.order.date)), [list, cur]);
  const seen = payments.filter(p => !how || (how === 'none' ? !p.how : p.how === how)), months = [...new Set(seen.map(p => month(p.on)))];
  const shown = open ? (list ?? []).filter(a => a.key === open) : [];
  if (error) return <p className="py-16 text-center text-[15px] text-zinc-500">{error}</p>;
  if (!list) return <p className="py-16 text-center text-[15px] text-zinc-500">Считаю…</p>;
  if (!list.length) return <p className="py-16 text-center text-[15px] text-zinc-500">Подтверждённых заказов с поставщиками пока нет</p>;
  const fact = (name: string, value: number, tone = 'text-zinc-900') => <div className="min-w-0 rounded-2xl bg-white px-4 py-3"><p className="text-[13px] text-zinc-500">{name}</p><p className={`break-words text-[19px] font-semibold tabular-nums tracking-tight sm:text-[22px] ${tone}`}>{money(value)}</p></div>;
  const row = (a: SupplierAccount) => (
    <button key={a.key} type="button" onClick={() => setOpen(a.key)} aria-label={`Statement ${a.company}`} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.02] active:bg-black/[0.04]">
      <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-medium text-zinc-900">{a.company}</span><span className="block text-[14px] text-zinc-500">{a.left > 0.004 ? `${plural(a.waiting, 'заказ', 'заказа', 'заказов')} с ${showDay(a.since)}` : plural(a.orders.length, 'заказ', 'заказа', 'заказов')}</span></span>
      <span className="shrink-0 text-right tabular-nums"><span className={`block text-[16px] font-medium ${a.left > 0.004 ? 'text-red-600' : 'text-zinc-900'}`}>{money(a.left > 0.004 ? a.left : a.paid)}</span>{a.left > 0.004 && a.paid > 0 && <span className="block text-[13px] text-zinc-500">оплачено {money(a.paid)}</span>}</span>
      <ChevronRight size={17} className="shrink-0 text-zinc-300" />
    </button>
  );
  /** Whom we owe, and under the name every order the money is for. */
  const debt = (a: SupplierAccount) => {
    const l = a.orders.filter(o => o.left > 0.004).sort((x, y) => x.date.localeCompare(y.date)), all = whole.includes(a.key) || l.length <= FEW + 1;
    return (
      <div key={a.key} className={GROUP}>
        {row(a)}
        {(all ? l : l.slice(0, FEW)).map(o => (
          <button key={o.id} type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(o)} aria-label={`Открыть заказ ${o.number}`} className="flex w-full items-center gap-3 py-2.5 pl-8 pr-4 text-left transition-colors hover:bg-black/[0.02] active:bg-black/[0.04]">
            <span className="min-w-0 flex-1"><span className="block break-words text-[15px] text-zinc-900">Заказ {o.number || 'без номера'}{o.client && <span className="text-zinc-500"> · {o.client}</span>}</span><span className="block text-[13px] text-zinc-500">{showDay(o.date)}{o.noPrice > 0 && ` · без цены: ${o.noPrice}`}</span></span>
            <span className="shrink-0 text-right tabular-nums"><span className="block text-[15px] text-zinc-900">{money(o.left)}</span>{o.paid > 0 && <span className="block text-[13px] text-zinc-500">из {money(o.total)}</span>}</span>
            <ChevronRight size={17} className="shrink-0 text-zinc-300" />
          </button>
        ))}
        {!all && <button type="button" onClick={() => setWhole(w => [...w, a.key])} className="w-full py-2.5 pl-8 pr-4 text-left text-[15px] text-accent-600 active:bg-black/[0.04]">Ещё {plural(l.length - FEW, 'заказ', 'заказа', 'заказов')}</button>}
      </div>
    );
  };
  return (
    <div className="mt-4">
      {currencies.length > 1 && <div role="group" aria-label="Валюта" className="mb-3 flex gap-1.5">{currencies.map(c => <button key={c} type="button" aria-pressed={c === cur} onClick={() => setCurrency(c)} className={chip(c === cur)}>{c}</button>)}</div>}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1">{fact(`Должны сейчас, ${cur}`, sum(a => a.left), owed.length ? 'text-red-600' : undefined)}{fact('Оплачено', sum(a => a.paid))}{fact('Закуплено', sum(a => a.total))}</div>
      {noPrice > 0 && <p className="mt-2 px-1 text-[13px] text-zinc-500">Без цены закупки: {plural(noPrice, 'позиция', 'позиции', 'позиций')}, в суммы не входят</p>}
      <div role="group" aria-label="Показать" className="mt-5 flex gap-1.5"><button type="button" aria-pressed={tab === 'due'} onClick={() => setTab('due')} className={chip(tab === 'due')}>Должны</button><button type="button" aria-pressed={tab === 'paid'} onClick={() => setTab('paid')} className={chip(tab === 'paid')}>Оплаты</button></div>
      {tab === 'due' ? <>
        {owed.length ? <div className="mt-3 space-y-3">{owed.map(debt)}</div> : <div className={`mt-3 ${GROUP}`}><p className="px-4 py-6 text-center text-[15px] text-zinc-500">Никому не должны</p></div>}
        {clear.length > 0 && <div className="mt-6"><p className={GROUP_TITLE}>Всё оплачено</p><div className={GROUP}>{clear.map(row)}</div></div>}
      </> : <>
        <div role="group" aria-label="Способ оплаты" className="mt-3 flex gap-4 overflow-x-auto px-1">{([['', 'Все'], ...PAID_HOW.map(h => [h.id, h.label]), ...(payments.some(p => !p.how) ? [['none', 'Не указан']] : [])] as [typeof how, string][]).map(([id, name]) => <button key={id} type="button" aria-pressed={how === id} onClick={() => setHow(id)} className={`h-8 shrink-0 text-[14px] font-medium ${how === id ? 'text-accent-600' : 'text-zinc-500'}`}>{name}</button>)}</div>
        {!seen.length && <div className={`mt-2 ${GROUP}`}><p className="px-4 py-6 text-center text-[15px] text-zinc-500">Таких оплат нет</p></div>}
        {months.map(m => { const l = seen.filter(p => month(p.on) === m); return (
          <section key={m} className="mb-6 mt-2">
            <p className={`${GROUP_TITLE} flex justify-between gap-3`}><span>{m}</span><span className="tabular-nums">{money(l.reduce((s, p) => s + p.sum, 0))}</span></p>
            <div className={GROUP}>{l.map(p => (
              <button key={p.id} type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(p.order)} aria-label={`Открыть заказ ${p.order.number}`} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.02] active:bg-black/[0.04]">
                <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-medium text-zinc-900">{p.supplier}</span><span className="block text-[14px] text-zinc-500">{[p.on && showDay(p.on), `заказ ${p.order.number || 'без номера'}`, p.order.client].filter(Boolean).join(' · ')}</span></span>
                <span className="shrink-0 text-right"><span className="block text-[16px] font-medium tabular-nums text-zinc-900">{money(p.sum)}</span><span className={`block text-[13px] ${p.how ? 'text-zinc-500' : 'text-zinc-400'}`}>{howName(p.how)}</span></span>
              </button>
            ))}</div>
          </section>
        ); })}
      </>}
      {shown.length > 0 && <Statement supplier={shown[0]} list={shown.flatMap(a => a.orders)} onClose={() => setOpen('')} onOpenOrder={onOpenOrder} />}
    </div>
  );
}
