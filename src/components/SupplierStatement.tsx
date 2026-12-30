import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, FileSpreadsheet, FileText, X } from 'lucide-react';
import { GROUP, GROUP_TITLE } from '../lib/sheet';
import { PAID_HOW } from '../lib/expenseLabels';
import { plural } from '../lib/watchdog';
import { codeOf, type Supplier } from '../lib/suppliers';
import { goodsOf, loadStatement, money, showDay, totalsOf, type StatementOrder } from '../lib/supplierStatement';

export type OpenOrder = (order: { id: string; confirmed: boolean }) => void;
const orders = (n: number) => plural(n, 'заказ', 'заказа', 'заказов');
type Who = Pick<Supplier, 'company' | 'nick'>;
export const howName = (h: string, archive = false) => archive ? 'Заказ в архиве' : PAID_HOW.find(x => x.id === h)?.label ?? 'Способ не указан';
const mainCurrency = (l: StatementOrder[]) => { const by = new Map<string, number>(); for (const o of l) by.set(o.currency, (by.get(o.currency) ?? 0) + 1); return [...by].sort((a, b) => b[1] - a[1]).map(x => x[0]); };

/** In the card of a supplier: how much was bought from him, and the way to the whole statement. */
export default function SupplierStatement({ owner, supplier, onOpenOrder }: { owner: string; supplier: Supplier; onOpenOrder?: OpenOrder }) {
  const [list, setList] = useState<StatementOrder[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const { company, nick } = supplier;
  useEffect(() => { let on = true; loadStatement(owner, { company, nick }).then(l => { if (on) { setList(l); setError(''); } }, e => { if (on) setError((e as Error).message); }); return () => { on = false; }; }, [owner, company, nick]);
  const bought = (list ?? []).filter(o => o.confirmed), waiting = (list?.length ?? 0) - bought.length;
  return (
    <section>
      <p className={GROUP_TITLE}>Statement</p>
      <div className={GROUP}>
        {error ? <p className="px-4 py-3 text-[15px] text-red-600">{error}</p> : !list ? <p className="px-4 py-3 text-[15px] text-zinc-500">Считаю…</p> : !list.length ? <p className="px-4 py-3 text-[15px] text-zinc-500">Заказов с этим поставщиком пока нет</p> : (
          <button type="button" onClick={() => setOpen(true)} aria-label="Открыть statement" className="flex w-full items-center gap-3 px-4 py-3 text-left transition active:bg-black/[0.04]">
            <span className="min-w-0 flex-1">
              {bought.length ? mainCurrency(bought).map(c => { const t = totalsOf(bought.filter(o => o.currency === c)); return <span key={c} className="block"><span className="block text-[20px] font-semibold tabular-nums tracking-tight text-zinc-900">{money(t.total)} {c}</span><span className={`block text-[14px] tabular-nums ${t.left > 0 ? 'text-red-600' : 'text-zinc-500'}`}>{t.left > 0 ? `Осталось оплатить ${money(t.left)}` : 'Всё оплачено'}</span></span>; }) : <span className="block text-[16px] text-zinc-900">Подтверждённых заказов нет</span>}
              <span className="block text-[14px] text-zinc-500">{[bought.length && orders(bought.length), waiting && `не подтверждено: ${waiting}`].filter(Boolean).join(' · ')}</span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-zinc-300" />
          </button>
        )}
      </div>
      {open && list && <Statement supplier={supplier} list={list} onClose={() => setOpen(false)} onOpenOrder={onOpenOrder} />}
    </section>
  );
}

export function Statement({ supplier, list, onClose, onOpenOrder }: { supplier: Who; list: StatementOrder[]; onClose: () => void; onOpenOrder?: OpenOrder }) {
  const currencies = useMemo(() => mainCurrency([...list.filter(o => o.confirmed), ...list]), [list]);
  const [currency, setCurrency] = useState(currencies[0]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [tab, setTab] = useState<'orders' | 'goods'>('orders');
  const [shown, setShown] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Escape closes the statement, not the card under it.
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } }; window.addEventListener('keydown', f, true); return () => window.removeEventListener('keydown', f, true); }, [onClose]);
  const inView = list.filter(o => o.currency === currency && (!from || o.date >= from) && (!to || o.date <= to));
  const bought = inView.filter(o => o.confirmed), waiting = inView.filter(o => !o.confirmed), t = totalsOf(bought), goods = tab === 'goods' ? goodsOf(bought) : [];
  const period = from || to ? `${from ? showDay(from) : 'Start'} — ${to ? showDay(to) : 'today'}` : 'All time';
  async function save(kind: 'pdf' | 'excel', one?: StatementOrder) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const { statementPdf, statementExcel } = await import('../lib/supplierStatementFiles');
      const f = { supplier: codeOf(supplier), company: supplier.company, currency, period, orders: one ? [one] : bought, single: !!one };
      if (kind === 'pdf') await statementPdf(f); else statementExcel(f);
    } catch (e) { console.error('Supplier statement failed:', e); setError('Файл не получился. Попробуйте ещё раз'); }
    setBusy(false);
  }
  const files = (one?: StatementOrder) => ([['pdf', 'PDF', FileText], ['excel', 'Excel', FileSpreadsheet]] as const).map(([k, name, Icon]) => <button key={k} type="button" disabled={busy || (!one && !bought.length)} onClick={() => void save(k, one)} aria-label={one ? `${name} по заказу ${one.number}` : `${name} statement`} className="flex h-9 items-center gap-1.5 rounded-full bg-[#f2f2f7] px-3.5 text-[14px] font-medium text-accent-600 transition active:scale-[0.97] disabled:opacity-40"><Icon size={16} />{name}</button>);
  const date = (label: string, v: string, set: (v: string) => void) => <label className="flex min-w-0 flex-1 items-center gap-2 text-[14px] text-zinc-500 sm:flex-none">{label}<input type="date" value={v} onChange={e => set(e.target.value)} aria-label={label === 'С' ? 'Дата с' : 'Дата по'} className="h-9 min-w-0 flex-1 rounded-[10px] bg-white px-2.5 text-[14px] text-zinc-900 outline-none focus:ring-2 focus:ring-accent-600/40" /></label>;
  const fact = (name: string, value: string, tone = 'text-zinc-900') => <div className="min-w-0 rounded-2xl bg-white px-4 py-3"><p className="text-[13px] text-zinc-500">{name}</p><p className={`break-words text-[19px] font-semibold tabular-nums tracking-tight sm:text-[22px] ${tone}`}>{value}</p></div>;
  const sum = (name: string, v: string, bold = false) => <div className={`flex justify-between gap-4 text-[14px] tabular-nums ${bold ? 'font-semibold text-zinc-900' : 'text-zinc-500'}`}><span>{name}</span><span>{v}</span></div>;
  const order = (o: StatementOrder) => (
    <div key={o.id}>
      <button type="button" aria-expanded={shown === o.id} onClick={() => setShown(s => (s === o.id ? '' : o.id))} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.02] active:bg-black/[0.04]">
        <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-medium text-zinc-900">{o.number || 'Без номера'}</span><span className="block text-[14px] text-zinc-500">{o.client && `${o.client} · `}{showDay(o.date)} · {plural(o.lines.length, 'позиция', 'позиции', 'позиций')}</span></span>
        <span className="shrink-0 text-right"><span className="block text-[16px] font-medium tabular-nums text-zinc-900">{money(o.total)}</span>{o.confirmed && <span className={`block text-[13px] tabular-nums ${o.left > 0 ? 'text-red-600' : 'text-zinc-500'}`}>{o.left > 0 ? (o.paid > 0 ? `осталось ${money(o.left)}` : 'не оплачено') : `оплачено${o.paidOn ? ` ${showDay(o.paidOn)}` : ''}`}</span>}</span>
        <ChevronRight size={17} className={`shrink-0 text-zinc-300 transition-transform ${shown === o.id ? 'rotate-90' : ''}`} />
      </button>
      {shown === o.id && (
        <div className="space-y-3 px-4 pb-4">
          <div className="divide-y divide-black/[0.07] border-y border-black/[0.07]">{o.lines.map(l => (
            <div key={l.id} className="flex items-baseline gap-3 py-2">
              <span className="min-w-0 flex-1"><span className="break-words text-[15px] font-medium text-zinc-900">{l.article || '—'}</span>{l.brand && <span className="text-[14px] text-zinc-500"> {l.brand}</span>}{l.description && <span className="block truncate text-[13px] text-zinc-500">{l.description}</span>}</span>
              <span className="shrink-0 text-right text-[14px] tabular-nums"><span className="block text-zinc-900">{l.price > 0 ? money(l.sum) : 'нет цены'}</span><span className="block text-[13px] text-zinc-500">{l.quantity} × {money(l.price)}</span></span>
            </div>
          ))}</div>
          <div className="space-y-1">{(o.discount > 0 || o.vat > 0) && sum('Товары', money(o.goods))}{o.discount > 0 && sum('Скидка', `− ${money(o.discount)}`)}{o.vat > 0 && sum('НДС 5%', money(o.vat))}{sum('Итого', `${money(o.total)} ${o.currency}`, true)}{o.paid > 0 && o.left > 0 && sum('Оплачено', money(o.paid))}{o.payments.map((p, i) => <div key={i}>{sum(`Оплата${p.on ? ` ${showDay(p.on)}` : ', дата не указана'} · ${howName(p.how, p.archive)}`, money(p.sum))}</div>)}</div>
          <div className="flex flex-wrap gap-2">{files(o)}{onOpenOrder && <button type="button" onClick={() => onOpenOrder(o)} className="h-9 rounded-full px-3 text-[14px] font-medium text-accent-600 active:opacity-50">Открыть заказ</button>}</div>
        </div>
      )}
    </div>
  );
  return createPortal(
    <div role="dialog" aria-label={`Statement ${supplier.company}`} className="fixed inset-0 z-[160] overflow-y-auto bg-[#f2f2f7]">
      <div className="mx-auto w-full max-w-[920px] px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1"><h1 className="text-[28px] font-bold leading-tight tracking-tight text-zinc-900">Statement</h1><p className="break-words text-[15px] text-zinc-500">{supplier.company}</p></div>
          <button type="button" onClick={onClose} aria-label="Закрыть statement" title="Закрыть" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-600 transition active:scale-95 hover:bg-black/[0.1]"><X size={18} /></button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex w-full gap-3 sm:w-auto">{date('С', from, setFrom)}{date('По', to, setTo)}</div>
          {(from || to) && <button type="button" onClick={() => { setFrom(''); setTo(''); }} className="text-[14px] font-medium text-accent-600 active:opacity-50">За всё время</button>}
          {currencies.length > 1 && <div role="group" aria-label="Валюта" className="flex gap-1">{currencies.map(c => <button key={c} type="button" aria-pressed={c === currency} onClick={() => { setCurrency(c); setShown(''); }} className={`h-9 rounded-full px-3.5 text-[14px] font-medium transition ${c === currency ? 'bg-accent-600 text-white' : 'bg-white text-zinc-900'}`}>{c}</button>)}</div>}
          <div className="flex gap-2 sm:ml-auto [&>button]:bg-white">{files()}</div>
        </div>
        {error && <p className="mt-3 text-[14px] text-red-600">{error}</p>}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">{fact(`Закуплено, ${currency}`, money(t.total))}{fact('Оплачено', money(t.paid))}{fact('Осталось оплатить', money(t.left), t.left > 0 ? 'text-red-600' : undefined)}{fact('Заказов', String(t.orders))}</div>
        {(t.discount > 0 || t.vat > 0 || t.noPrice > 0) && <p className="mt-2 px-1 text-[13px] tabular-nums text-zinc-500">{[t.vat > 0 && `в том числе НДС ${money(t.vat)}`, t.discount > 0 && `скидка ${money(t.discount)} уже вычтена`, t.noPrice > 0 && `без цены закупки: ${plural(t.noPrice, 'позиция', 'позиции', 'позиций')}`].filter(Boolean).join(' · ')}</p>}
        <div role="group" aria-label="Показать" className="mt-5 flex rounded-[11px] bg-black/[0.06] p-[3px] sm:w-[320px]">{([['orders', 'По заказам'], ['goods', 'По товарам']] as const).map(([id, name]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={`h-8 flex-1 rounded-[8px] text-[14px] font-medium transition ${tab === id ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}>{name}</button>)}</div>
        {tab === 'orders' ? <>
          <div className={`mt-3 ${GROUP}`}>{bought.length ? bought.map(order) : <p className="px-4 py-6 text-center text-[15px] text-zinc-500">За этот период подтверждённых заказов нет</p>}</div>
          {waiting.length > 0 && <div className="mt-6"><p className={GROUP_TITLE}>Ещё не подтверждены, в сумму не входят</p><div className={GROUP}>{waiting.map(order)}</div></div>}
        </> : <div className={`mt-3 ${GROUP}`}>{goods.length ? goods.map(g => (
          <div key={g.key} className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1"><span className="break-words text-[16px] font-medium text-zinc-900">{g.article || '—'}</span>{g.brand && <span className="text-[14px] text-zinc-500"> {g.brand}</span>}<span className="block text-[14px] tabular-nums text-zinc-500">{g.quantity.toLocaleString('ru-RU')} шт · {orders(g.orders)}</span></span>
            <span className="shrink-0 text-right tabular-nums"><span className="block text-[16px] font-medium text-zinc-900">{money(g.total)}</span><span className="block text-[13px] text-zinc-500">{!g.last ? 'нет цены' : g.min === g.max ? `цена ${money(g.last)}` : `цена ${money(g.min)} – ${money(g.max)}`}</span></span>
          </div>
        )) : <p className="px-4 py-6 text-center text-[15px] text-zinc-500">За этот период товаров нет</p>}</div>}
      </div>
    </div>, document.body);
}
