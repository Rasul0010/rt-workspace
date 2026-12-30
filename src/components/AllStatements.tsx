import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { GROUP_TITLE } from '../lib/sheet';
import { PAID_HOW, type PaidHow } from '../lib/expenseLabels';
import { plural } from '../lib/watchdog';
import { isCalled, type Supplier } from '../lib/suppliers';
import AskPayment from './AskPayment';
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
  const [sel, setSel] = useState<string | null>(null); // whose orders are shown; null: the first, '': nobody (a phone)
  const box = useRef<HTMLDivElement>(null), [wide, setWide] = useState(true); // two columns fit
  useEffect(() => { const el = box.current; if (!el) return; const f = () => setWide(el.clientWidth >= 820); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, []);
  const [open, setOpen] = useState('');
  const [whole, setWhole] = useState<string[]>([]); // suppliers with all their orders shown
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
  const more = (key: string, n: number) => <button type="button" onClick={() => setWhole(w => [...w, key])} className={`min-h-[48px] w-full px-4 text-left text-[15px] text-accent-600 sm:px-5 ${PRESS}`}>Показать ещё {orders(n)}</button>;
  const line = (o: StatementOrder, title: string, value: string, under = '') => (
    <button key={title + o.id} type="button" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(o)} aria-label={`Открыть заказ ${o.number}`} className={`flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left sm:px-5 ${PRESS}`}>
      <span className="min-w-0 flex-1"><span className="block break-words text-[16px] text-zinc-900">{title}</span><span className="block break-words text-[14px] text-zinc-500">{[o.client, showDay(o.date)].filter(Boolean).join(' · ')}</span></span>
      <span className="shrink-0 text-right tabular-nums"><span className="block text-[16px] text-zinc-900">{value}</span>{under && <span className="block text-[13px] text-zinc-500">{under}</span>}</span>
      <ChevronRight size={17} className="shrink-0 text-zinc-300" />
    </button>
  );
  /** The order is known to everybody by the code of the client, as TJ-181. */
  const wasAsked = (a: SupplierAccount, o: StatementOrder) => requests.of(o.id, a.key);
  const mark = (a: SupplierAccount, o: StatementOrder, on: boolean, sum = o.left) => requests.mark(o.id, a.key, on, sum);
  const ask = (a: SupplierAccount, o: StatementOrder) => { const m = wasAsked(a, o); return <div key={o.id}><div className="flex items-center pr-3 sm:pr-4"><div className="min-w-0 flex-1">{line(o, number(o), money(o.left), [o.paid > 0 && `оплачено ${money(o.paid)}`, o.unknown > 0 && `без цены: ${o.unknown}`].filter(Boolean).join(' · '))}</div><AskPayment supplier={suppliers?.find(s => isCalled(s, a.company))} sum={o.left} order={o.client || o.number} asked={!!m} onAsked={sum => mark(a, o, true, sum)} /></div>
    {m && <div className="-mt-1.5 flex items-center gap-1.5 pb-1.5 pl-4 pr-3 text-[14px] sm:pl-5 sm:pr-4"><Check size={15} strokeWidth={2.5} className="shrink-0 text-emerald-600" /><span className="min-w-0 flex-1 text-emerald-700">Запрошено {askedDay(m.at)}{Math.abs(m.sum - o.left) > 0.004 && `: ${money(m.sum)}`}</span><button type="button" onClick={() => mark(a, o, false)} aria-label={`Убрать отметку «Запрошено» у заказа ${o.number}`} className="h-9 shrink-0 px-2 text-zinc-500 active:opacity-50">Убрать</button></div>}</div>; };
  const number = (o: StatementOrder) => `Заказ ${o.number || 'без номера'}`;

  const waitingOf = (a: SupplierAccount) => a.orders.filter(o => o.left > 0.004).sort((x, y) => x.date.localeCompare(y.date));
  /** Every order the sum of the supplier is made of. */
  const debt = (a: SupplierAccount) => { const l = waitingOf(a), all = whole.includes(a.key) || l.length <= FEW + 1; return <div className="divide-y divide-black/[0.07]">{(all ? l : l.slice(0, FEW)).map(o => ask(a, o))}{!all && more(a.key, l.length - FEW)}</div>; };
  const pay = () => {
    // Nothing is known about these sums yet, so they must not look as paid.
    const blind = mine.flatMap(a => a.orders.filter(o => o.unknown > 0 && !(o.left > 0.004)).map(o => ({ a, o }))).sort((x, y) => y.o.date.localeCompare(x.o.date)), all = whole.includes('?') || blind.length <= FEW + 1;
    const now = owed.find(a => a.key === sel) ?? (sel === null || wide ? owed[0] : undefined), sent = owed.reduce((s, a) => s + waitingOf(a).reduce((n, o) => n + Math.min(wasAsked(a, o)?.sum ?? 0, o.left), 0), 0);
    const unknown = blind.length > 0 && <section><p className={GROUP_TITLE}>Сумма неизвестна: в заказе нет цены закупки</p><div className={`divide-y divide-black/[0.07] ${CARD}`}>{(all ? blind : blind.slice(0, FEW)).map(({ a, o }) => line(o, a.company, number(o)))}{!all && more('?', blind.length - FEW)}</div></section>;
    return (
      <div className={COLS} style={wide ? { gridTemplateColumns: 'minmax(0, 360px) minmax(0, 1fr)' } : undefined}>
        <div className="min-w-0 space-y-5">
          <div className={HERO}>
            <p className="text-[14px] text-white/60">Осталось оплатить</p>
            <p className="mt-0.5 break-words text-[36px] font-bold leading-tight tabular-nums tracking-tight sm:text-[40px]">{money(left)} <span className="text-[18px] font-semibold text-white/50">{cur}</span></p>
            {owed.length > 0 ? <>
              <div className="mt-4 flex h-2.5 gap-[2px] overflow-hidden rounded-full">{owed.map(a => <span key={a.key} className="min-w-[3px]" style={{ flex: `${a.left} 0 0`, backgroundColor: color(a) }} />)}</div>
              <p className="mt-3 text-[14px] text-white/60">{plural(owed.length, 'поставщик', 'поставщика', 'поставщиков')} · {orders(owed.reduce((n, a) => n + a.waiting, 0))}</p>
              {sent > 0.004 && <p className="mt-0.5 text-[14px] text-[#5fd97f]">Запрошено {money(sent)}</p>}
            </> : <p className="mt-2 text-[15px] text-white/70">Всё оплачено, поставщикам ничего не должны</p>}
          </div>
          {owed.length > 0 && <div role="group" aria-label="Кому заплатить" className={`${CARD} ${wide ? 'p-1.5' : 'divide-y divide-black/[0.07]'}`}>{owed.map(a => { const on = now?.key === a.key, n = waitingOf(a).filter(o => wasAsked(a, o)).length; return (
            <div key={a.key}>
              <button type="button" aria-label={`Показать заказы ${a.company}`} {...(wide ? { 'aria-pressed': on } : { 'aria-expanded': on })} onClick={() => setSel(!wide && on ? '' : a.key)} className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition ${wide ? 'rounded-[14px]' : 'min-h-[64px]'} ${wide && on ? 'bg-accent-600 text-white' : 'text-zinc-900 hover:bg-black/[0.03] active:bg-black/[0.05]'}`}>
                <SupplierFace name={a.company} color={color(a)} />
                <span className="min-w-0 flex-1"><span className="block truncate text-[16px] font-semibold tracking-tight">{a.nick.trim() || a.company}</span><span className={`block text-[13px] ${wide && on ? 'text-white/75' : 'text-zinc-500'}`}>{orders(a.waiting)}{n > 0 && ` · запрошено\u00a0${n}`}</span></span>
                <span className="shrink-0 text-[16px] font-semibold tabular-nums">{money(a.left)}</span>
                {!wide && <ChevronRight size={17} className={`shrink-0 text-zinc-400 transition-transform ${on ? 'rotate-90' : ''}`} />}
              </button>
              {!wide && on && <section aria-label={`К оплате ${a.company}`} className="border-t border-black/[0.07] bg-[#fafafc]">{debt(a)}<button type="button" onClick={() => setOpen(a.key)} aria-label={`Statement ${a.company}`} className="min-h-[48px] w-full border-t border-black/[0.07] px-4 text-left text-[15px] text-accent-600 active:opacity-50">Все закупки и оплаты</button></section>}
            </div>
          ); })}</div>}
          {unknown}
        </div>
        {wide && now && <section aria-label={`К оплате ${now.company}`} className="min-w-0 rounded-[20px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.04)]">
          <div className="flex items-center gap-4 border-b border-black/[0.07] p-5">
            <SupplierFace name={now.company} color={color(now)} size="md" />
            <div className="min-w-0 flex-1"><h2 className="break-words text-[22px] font-bold leading-tight tracking-tight text-zinc-900">{now.company}</h2><button type="button" onClick={() => setOpen(now.key)} aria-label={`Statement ${now.company}`} className="mt-0.5 text-[14px] text-accent-600 active:opacity-50">Все закупки и оплаты</button></div>
            <div className="shrink-0 text-right"><p className="text-[13px] text-zinc-500">К оплате, {cur}</p><p className="text-[26px] font-bold leading-tight tabular-nums tracking-tight text-zinc-900">{money(now.left)}</p></div>
          </div>
          {debt(now)}
        </section>}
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
  return frame(<>{view === 'pay' ? pay() : history()}{shown.length > 0 && <Statement supplier={shown[0]} list={shown.flatMap(a => a.orders)} onClose={() => setOpen('')} onOpenOrder={onOpenOrder} />}</>);
}
