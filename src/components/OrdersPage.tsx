import { keeper, keptOf } from '../lib/keep';
import Bones from './Bones';
import { useEffect, useMemo, useState } from 'react';
import { takeFocus } from '../lib/focus';
import { Search, X, Plus, ChevronRight, Archive, Trash2, ShoppingBag, LayoutGrid, Banknote, Globe, Building2, CircleDashed, Wallet, Truck, Layers, Check } from 'lucide-react';
import { createPortal } from 'react-dom';
import { mergeOrders, mergeProblem, mergedNumber } from '../lib/mergeOrders';
import { supabase, type Proforma } from '../lib/supabase';
import { proformaZone, proformaDeliveryAddress, proformaOrderType, ORDER_TYPES, partialPaid, invoiceDue } from '../lib/expenseLabels';

// «Заказы»: every smeta (not confirmed yet) and every invoice (confirmed) in one list,
// newest first. A click opens it in the smeta editor or the invoice page; «Назад» /
// «Закрыть» there come back here. Archive and trash stay on the old pages.

type Group = 'all' | 'cash' | 'gsn' | 'b2b';
type Row = Proforma & { kind: 'smeta' | 'invoice'; group: Group };

// GSN / B2B, like in «Запросы»: an order belongs there when its request is in GSN / B2B
// (linked by the request's smeta, or by the smeta number written on the request).
const B2B_MARK = ' ⟦B2B⟧';
const leadingNumber = (text: string) => (text.match(/^\s*(\d{3,}(?:\/\d+)?)(?:\s*[-–=:]\s*|\s+|$)/) ?? [])[1] ?? '';


// Columns of the orders list: Клиент · Заказ · Локация · Статус · Оплата · Доставка · Сумма · ›
const ROW_COLS = 'lg:grid-cols-[minmax(210px,1fr)_minmax(200px,1.2fr)_minmax(0,0.8fr)_120px_170px_180px_130px_16px]';

const money = (n: number) => n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Sums per currency as one line: «45 000 AED + 1 200 USD». */
const sums = (acc: Record<string, number>) => {
  const parts = Object.entries(acc).filter(([, v]) => Math.abs(v) > 0.004).sort((a, b) => b[1] - a[1]);
  return parts.length ? parts.map(([c, v]) => `${money(v)} ${c}`).join(' + ') : '0';
};
/** Whole days since a date (calendar days). */
const daysSince = (iso: string | null | undefined) => {
  if (!iso) return 0;
  const a = new Date(iso); a.setHours(0, 0, 0, 0);
  const b = new Date(); b.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000));
};
/** «12 дн.»: grey up to a week, amber from 7 days, red from 14. */
function ageBadge(days: number, what: string) {
  if (days < 1) return null;
  const tone = days >= 14 ? 'bg-red-50 text-red-600 ring-red-200' : days >= 7 ? 'bg-amber-50 text-amber-700 ring-amber-200' : 'text-zinc-400 ring-transparent';
  return <span title={`${what} ${days} дн.`} className={`shrink-0 rounded px-1 py-px text-[10.5px] font-semibold tabular-nums ring-1 ${tone}`}>{days} дн.</span>;
}


// «Все» shows every order (NA and B2B too); NA and B2B show only their own.
const TYPE_GROUP: Record<string, Group> = { cash: 'cash', na: 'gsn', b2b: 'b2b' };
const inTab = (r: { group: Group }, tab: Group) => tab === 'all' || r.group === tab;

// Counters at the top (and the filter they turn on): orders still open.
type OpenFilter = 'unconfirmed' | 'unpaid' | 'undelivered';
const isOpen = (r: { kind: 'smeta' | 'invoice'; paid?: boolean | null; delivered?: boolean | null }, f: OpenFilter) =>
  f === 'unconfirmed' ? r.kind === 'smeta'
    : r.kind === 'invoice' && (f === 'unpaid' ? !r.paid : !r.delivered);

// «05.12» — date next to «Оплачено» / «Доставлено» in the table (full date in the tooltip)
const shortDate = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) : '');
const fmtDate = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');

export default function OrdersPage({ owner, onOpen, onCreate, onOpenList }: {
  owner: string;
  /** Open one smeta / invoice. */
  onOpen: (p: { id: string; confirmed: boolean }) => void;
  /** New smeta. */
  onCreate: () => void;
  /** The old lists: invoice archive / trash, smeta trash. */
  onOpenList: (which: 'invoice' | 'smeta') => void;
}) {
  const key = `orders|${owner}`;
  const [rows, setRows] = useState<Row[]>(() => keptOf<Row[]>(key)?.filter(p => !(p.confirmed && p.archived)) ?? []);
  const [loading, setLoading] = useState(() => !keptOf(key));
  const [q, setQ] = useState(() => takeFocus('orders') ?? '');
  const [archivedCount, setArchivedCount] = useState(() => keptOf<Row[]>(key)?.filter(p => p.confirmed && p.archived).length ?? 0);
  const [group, setGroup] = useState<Group>('all');
  // Click on a counter at the top → the table shows only those orders; click again → all.
  const [open, setOpen] = useState<OpenFilter | null>(null);
  // «Объединить»: pick orders of one client («В процессе») with checkboxes
  const [mergeMode, setMergeMode] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [mergeAsk, setMergeAsk] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(!keptOf(key));
      const k = keeper(key, ['proformas', 'requests']);
      const [{ data }, { data: reqs }] = await Promise.all([
        supabase.from('proformas').select('*')
          .eq('owner', owner).eq('trashed', false).is('merged_into', null)
          .order('created_at', { ascending: false }).limit(2000),
        supabase.from('requests').select('proforma_id, comment').eq('owner', owner).eq('is_gsn', true).eq('archived', false),
      ]);
      if (cancelled) return;
      if (!data && keptOf(key)) return; // no connection: what was seen stays
      const byId = new Map<string, Group>();
      const byNumber = new Map<string, Group>();
      for (const r of (reqs ?? []) as { proforma_id: string | null; comment: string | null }[]) {
        const c = r.comment ?? '';
        const g: Group = c.includes(B2B_MARK) ? 'b2b' : 'gsn';
        if (r.proforma_id) byId.set(r.proforma_id, g);
        const n = leadingNumber(c.split(B2B_MARK).join(''));
        if (n) byNumber.set(n, g);
      }
      const all: Row[] = ((data ?? []) as Proforma[]).map(p => ({
        ...p, kind: p.confirmed ? 'invoice' : 'smeta',
        // Tab by the order type (Cash / NA / B2B Order); without a type — by its request (NA / B2B).
        group: TYPE_GROUP[proformaOrderType(p)] ?? byId.get(p.id) ?? byNumber.get((p.number ?? '').trim()) ?? 'all',
      }));
      if (data && reqs) k.put(all);
      setArchivedCount(all.filter(p => p.confirmed && p.archived).length);
      setRows(all.filter(p => !(p.confirmed && p.archived)));
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [owner, reloadKey]);

  // Order: by the date it last moved (confirmed date for invoices), newest first.
  const dateOf = (p: Row) => (p.kind === 'invoice' ? (p.confirmed_at ?? p.created_at) : p.created_at) ?? '';
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows
      .filter(p => inTab(p, group))
      .filter(p => !open || isOpen(p, open))
      .filter(p => !s || [p.number, p.client_code, p.client].some(v => (v ?? '').toLowerCase().includes(s)))
      .sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
  }, [rows, q, group, open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Totals of what the table shows: order sums and what clients still owe.
  const totals = useMemo(() => {
    const sum: Record<string, number> = {}, due: Record<string, number> = {};
    for (const p of shown) {
      const cur = p.currency || 'AED';
      sum[cur] = (sum[cur] ?? 0) + (p.total_amount ?? 0);
      if (p.kind === 'invoice') due[cur] = (due[cur] ?? 0) + invoiceDue(p);
    }
    return { sum, due, unpaid: shown.filter(p => p.kind === 'invoice' && invoiceDue(p) > 0.004).length };
  }, [shown]);
  const pickedRows = picked.map(id => rows.find(r => r.id === id)).filter((r): r is Row => !!r);
  const byAge = (list: Row[]) => [...list].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
  /** Why this row can't be picked now (or null). */
  const cannotPick = (p: Row): string | null => {
    if (p.kind === 'invoice') return 'Подтверждённый заказ объединять нельзя';
    const first = pickedRows[0];
    if (first && first.id !== p.id) {
      if ((first.client_code ?? '').trim().toLowerCase() !== (p.client_code ?? '').trim().toLowerCase()) return 'Другой клиент';
      if (first.currency !== p.currency) return 'Другая валюта';
    }
    return null;
  };
  const togglePick = (p: Row) => setPicked(cur => (cur.includes(p.id) ? cur.filter(x => x !== p.id) : cannotPick(p) ? cur : [...cur, p.id]));
  const stopMerge = () => { setMergeMode(false); setPicked([]); setMergeAsk(false); setMergeError(''); };
  async function doMerge() {
    setMerging(true); setMergeError('');
    const res = await mergeOrders(owner, picked);
    setMerging(false);
    if ('error' in res) { setMergeError(res.error); return; }
    stopMerge();
    setReloadKey(k => k + 1);
    onOpen({ id: res.id, confirmed: false });
  }
  // In «Объединить» the date column also holds the checkbox
  const groupCount = (g: Group) => rows.filter(r => inTab(r, g)).length;
  // Totals at the top: what is still open — not confirmed, not paid, not delivered.
  const inGroup = rows.filter(r => inTab(r, group));
  const stats: { id: OpenFilter; label: string; value: number; dot: string; icon: React.ReactNode }[] = [
    { id: 'unconfirmed', label: 'Не подтверждено', value: inGroup.filter(r => isOpen(r, 'unconfirmed')).length, dot: 'bg-amber-400', icon: <CircleDashed size={15} strokeWidth={1.75} /> },
    { id: 'unpaid', label: 'Не оплачено', value: inGroup.filter(r => isOpen(r, 'unpaid')).length, dot: 'bg-rose-500', icon: <Wallet size={15} strokeWidth={1.75} /> },
    { id: 'undelivered', label: 'Не доставлено', value: inGroup.filter(r => isOpen(r, 'undelivered')).length, dot: 'bg-zinc-400', icon: <Truck size={15} strokeWidth={1.75} /> },
  ];

  return (
    <div className="rt-wall flex h-full min-h-0 flex-col bg-zinc-100 font-pro">
      {/* Header — same look as «Запросы»: icon tile, title, tabs with icons, actions */}
      <header className="shrink-0">
        <div className="flex flex-wrap items-center gap-3 px-6 pb-3 pt-6">
          <div className="mr-3 flex items-center">
            <div className="flex items-baseline gap-2">
              <h1 className="text-[26px] font-semibold leading-none tracking-[-0.025em] text-zinc-900">Заказы</h1>
            </div>
          </div>

          {/* Tabs: Все / Cash Sales / NA / B2B */}
          <div className="flex items-center rounded-[10px] bg-black/[0.05] p-[3px]">
            {([
              { id: 'all' as const, label: 'Все', icon: <LayoutGrid size={14} strokeWidth={1.75} /> },
              { id: 'cash' as const, label: 'Cash Sales', icon: <Banknote size={14} strokeWidth={1.75} /> },
              { id: 'gsn' as const, label: 'NA', icon: <Globe size={14} strokeWidth={1.75} /> },
              { id: 'b2b' as const, label: 'B2B', icon: <Building2 size={14} strokeWidth={1.75} /> },
            ]).map(v => (
              <button key={v.id} onClick={() => setGroup(v.id)}
                className={`flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[13px] transition-all ${
                  group === v.id ? 'bg-white font-semibold text-zinc-900 shadow-[0_1px_3px_rgb(0_0_0_/_0.1),0_0_0_0.5px_rgb(0_0_0_/_0.04)]' : 'font-medium text-zinc-500 hover:text-zinc-800'
                }`}>
                {v.icon}{v.label}<span className="text-[11px] tabular-nums text-zinc-400">{groupCount(v.id)}</span>
              </button>
            ))}
          </div>

          {/* Actions */}
          <div className="flex min-w-[420px] flex-1 items-center gap-1.5">
            <button onClick={() => onOpenList('invoice')} title="Архив и корзина подтверждённых заказов"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-black/[0.05] px-3.5 text-[13px] font-medium text-zinc-700 transition-colors hover:bg-black/[0.08] hover:text-zinc-900">
              <Archive size={15} strokeWidth={1.75} />Архив
              {archivedCount > 0 && <span className="text-[11px] tabular-nums text-zinc-400">{archivedCount}</span>}
            </button>
            <button onClick={() => onOpenList('smeta')} title="Корзина заказов в процессе"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-black/[0.05] px-3.5 text-[13px] font-medium text-zinc-700 transition-colors hover:bg-black/[0.08] hover:text-zinc-900">
              <Trash2 size={15} strokeWidth={1.75} />Корзина
            </button>
            <button onClick={() => (mergeMode ? stopMerge() : setMergeMode(true))} title="Объединить несколько заказов одного клиента в один"
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors ${mergeMode ? 'bg-zinc-900 text-white' : 'bg-black/[0.05] text-zinc-700 hover:bg-black/[0.08] hover:text-zinc-900'}`}>
              <Layers size={15} strokeWidth={1.75} />Объединить
            </button>
            <button onClick={onCreate}
              className="ml-auto inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-accent-600 px-4 text-[13px] font-medium text-white transition-colors hover:bg-accent-700">
              <Plus size={15} strokeWidth={2.25} />Новый заказ
            </button>
          </div>
        </div>

        {/* Open orders: click a card → the table shows only those; click again → all */}
        <div className="flex flex-wrap items-center gap-2 px-6 pb-4">
          {/* Search */}
          <div className="relative w-full max-w-sm sm:w-80">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Поиск по номеру или коду клиента"
              className="w-full rounded-[10px] border border-transparent bg-black/[0.05] py-2 pl-9 pr-8 text-[13px] outline-none transition-all placeholder:text-zinc-500 focus:border-accent-500 focus:bg-white focus:ring-4 focus:ring-accent-500/15" />
            {q && (
              <button onClick={() => setQ('')} title="Очистить поиск"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700"><X size={14} /></button>
            )}
          </div>

          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {stats.map(s => {
            const on = open === s.id;
            return (
              <button key={s.id} type="button" onClick={() => setOpen(o => (o === s.id ? null : s.id))}
                title={on ? 'Показать все заказы' : `Показать только: ${s.label.toLowerCase()}`}
                className={`group flex items-center gap-2 rounded-full px-3.5 py-1.5 transition-all ${
                  on ? 'bg-zinc-900 text-white [&_*]:!text-white' : 'bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.06)] hover:shadow-[0_2px_8px_rgb(0_0_0_/_0.08)]'
                }`}>
                <span className="text-zinc-500">{s.icon}</span>
                <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
                <span className={`text-[13px] ${on ? 'font-semibold text-zinc-900' : 'font-medium text-zinc-600'}`}>{s.label}</span>
                <span className="text-[15px] font-semibold tabular-nums text-zinc-900">{s.value}</span>
                {on && <X size={13} className="text-zinc-500" />}
              </button>
            );
          })}
          {open && (
            <button onClick={() => setOpen(null)} className="ml-1 text-[12px] font-medium text-zinc-500 underline-offset-2 hover:text-zinc-800 hover:underline">Показать все</button>
          )}
          </div>
        </div>
      </header>

      {mergeMode && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-zinc-200 bg-zinc-900 px-5 py-2.5 text-[13px] text-white">
          <Layers size={15} className="text-zinc-400" />
          <span className="text-zinc-300">
            {pickedRows.length === 0 ? 'Отметьте заказы «В процессе» одного клиента'
              : <>Клиент <span className="font-semibold text-white">{pickedRows[0].client_code}</span> · выбрано <span className="font-semibold tabular-nums text-white">{pickedRows.length}</span></>}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={stopMerge} className="rounded-lg px-3 py-1.5 font-medium text-zinc-300 hover:bg-white/10 hover:text-white">Отмена</button>
            <button onClick={() => { setMergeError(''); setMergeAsk(true); }} disabled={pickedRows.length < 2}
              className="rounded-lg bg-white px-4 py-1.5 font-semibold text-zinc-900 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40">
              Объединить {pickedRows.length >= 2 ? pickedRows.length : ''}
            </button>
          </div>
        </div>
      )}

      {mergeAsk && createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-zinc-900/30 p-4" onClick={() => { if (!merging) setMergeAsk(false); }}>
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="border-b border-zinc-100 px-5 pt-5 pb-4">
              <h2 className="text-base font-semibold text-zinc-900">Объединить заказы в один?</h2>
              <p className="mt-0.5 text-[12.5px] text-zinc-500">Получится новый заказ «В процессе» со всеми позициями, скидками, налогом, расходами и депозитом. Старые заказы скроются; вернуть их можно кнопкой «Разъединить» в новом заказе.</p>
            </div>
            <div className="space-y-1 px-5 py-3">
              {byAge(pickedRows).map(p => (
                <div key={p.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-[13px]">
                  <span className="font-medium text-zinc-800">{p.number}</span>
                  <span className="text-zinc-400">{fmtDate(p.created_at)}</span>
                  <span className="ml-auto tabular-nums text-zinc-700">{money(p.total_amount ?? 0)} {p.currency}</span>
                </div>
              ))}
              <div className="mt-1 flex items-center gap-3 border-t border-zinc-100 px-2 pt-2.5 text-[13px]">
                <span className="text-zinc-500">Новый номер</span>
                <span className="font-semibold text-zinc-900">{mergedNumber(byAge(pickedRows).map(p => p.number))}</span>
                <span className="ml-auto font-semibold tabular-nums text-zinc-900">≈ {money(pickedRows.reduce((s, p) => s + (p.total_amount ?? 0), 0))} {pickedRows[0]?.currency}</span>
              </div>
              {pickedRows.some(p => (p.tax_percent ?? 0) > 0) && pickedRows.some(p => !(p.tax_percent ?? 0)) && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800">Налог 5% есть только у части заказов — в новом заказе он будет на все позиции. Его можно выключить в заказе.</p>
              )}
              {(mergeError || mergeProblem(pickedRows)) && <p className="rounded-lg bg-red-50 px-3 py-2 text-[12px] text-red-600">{mergeError || mergeProblem(pickedRows)}</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-100 px-5 py-4">
              <button onClick={() => setMergeAsk(false)} disabled={merging} className="rounded-full bg-black/[0.05] px-4 py-2 text-[13px] font-medium text-zinc-700 hover:bg-black/[0.08]">Отмена</button>
              <button onClick={() => void doMerge()} disabled={merging || !!mergeProblem(pickedRows)}
                className="rounded-full bg-accent-600 px-5 py-2 text-[13px] font-medium text-white hover:bg-accent-700 disabled:opacity-40">{merging ? 'Объединение…' : 'Объединить'}</button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* List: one table, mostly grey; colour only as a small muted dot on each status */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 pb-6 pt-1">
        {loading ? (
          <Bones className="" rows={8} />
        ) : shown.length === 0 ? (
          <p className="py-16 text-center text-sm text-zinc-400">Ничего не найдено</p>
        ) : (
          <>
          <div className="mb-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 px-1 text-[12.5px] text-zinc-500">
            <span>Заказов: <span className="font-semibold tabular-nums text-zinc-900">{shown.length}</span></span>
            <span>На сумму: <span className="font-semibold tabular-nums text-zinc-900">{sums(totals.sum)}</span></span>
            {totals.unpaid > 0 && (
              <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-rose-400" />Ждём оплату: <span className="font-semibold tabular-nums text-zinc-900">{sums(totals.due)}</span><span className="text-zinc-400">({totals.unpaid})</span></span>
            )}
          </div>
          {/* Order (smeta) number first, client code in the middle; every other field in its own column */}
          <div className="overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
            <div className={`hidden lg:grid ${ROW_COLS} items-center gap-x-4 border-b border-zinc-100 px-5 py-3 text-[12px] font-medium text-zinc-400`}>
              <span className="flex items-center"><span className="mr-3 w-6 shrink-0 text-right">№</span>Смета / заказ</span><span>Клиент</span><span>Локация</span><span>Статус</span><span>Оплата</span><span>Доставка</span><span className="text-right">Сумма</span><span />
            </div>
            {shown.map((p, idx) => {
              const isInv = p.kind === 'invoice';
              const location = proformaZone(p) || proformaDeliveryAddress(p) || '';
              const orderType = ORDER_TYPES.find(t => t.id === proformaOrderType(p));
              const date = fmtDate(isInv ? (p.confirmed_at ?? p.created_at) : p.created_at);
              const cur = p.currency || 'AED';
              const total = p.total_amount ?? 0;
              const got = Math.min(p.deposit_amount ?? 0, Math.max(total, 0)) + partialPaid(p);
              const share = total > 0 ? Math.min(99, Math.round((got / total) * 100)) : 0;
              const since = daysSince(p.confirmed_at ?? p.created_at);
              const pay = !isInv ? null
                : p.paid ? <span className="flex items-center gap-1.5" title={p.paid_at ? `Оплачено ${fmtDate(p.paid_at)}` : undefined}>{tag('Оплачено', 'bg-emerald-400')}<span className="text-[12px] tabular-nums text-zinc-400">{shortDate(p.paid_at)}</span></span>
                  : got > 0 ? (
                    <span className="flex min-w-0 items-center gap-1.5" title={`Оплачено ${money(got)} из ${money(total)} ${cur}, осталось ${money(invoiceDue(p))} ${cur}`}>
                      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] text-zinc-600">
                        <span className="relative h-1.5 w-6 overflow-hidden rounded-full bg-zinc-300"><span className="absolute inset-y-0 left-0 bg-amber-400" style={{ width: `${share}%` }} /></span>{share}%
                      </span>
                      {ageBadge(since, 'Не оплачено полностью')}
                    </span>
                  )
                    : <span className="flex items-center gap-1.5">{tag('Не оплачено', 'bg-rose-400')}{ageBadge(since, 'Не оплачено')}</span>;
              const delivery = !isInv ? null
                : p.delivered ? <span className="flex items-center gap-1.5" title={p.delivered_at ? `Доставлено ${fmtDate(p.delivered_at)}` : undefined}>{tag('Доставлено', 'bg-emerald-400')}<span className="text-[12px] tabular-nums text-zinc-400">{shortDate(p.delivered_at)}</span></span>
                  : <span className="flex items-center gap-1.5">{tag('Не доставлено', 'bg-zinc-300')}{ageBadge(since, 'Не доставлено')}</span>;
              const status = isInv ? tag('Подтверждено', 'bg-emerald-400') : tag('В процессе', 'bg-amber-400');
              const isPicked = picked.includes(p.id);
              const blocked = mergeMode && !isPicked ? cannotPick(p) : null;
              const box = mergeMode && (
                <span className={`mr-2 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${isPicked ? 'border-zinc-900 bg-zinc-900 text-white' : blocked ? 'border-zinc-200 bg-zinc-100' : 'border-zinc-300 bg-white'}`}>
                  {isPicked && <Check size={11} strokeWidth={3} />}
                </span>
              );
              return (
                <button key={p.id} onClick={() => (mergeMode ? togglePick(p) : onOpen({ id: p.id, confirmed: p.confirmed }))}
                  title={mergeMode ? (blocked ?? (isPicked ? 'Убрать из объединения' : 'Добавить в объединение')) : 'Открыть заказ'}
                  className={`group grid w-full grid-cols-1 items-center gap-x-4 gap-y-2 border-t border-zinc-100 px-5 py-3.5 text-left first:border-t-0 ${ROW_COLS} ${isPicked ? 'bg-accent-50' : 'hover:bg-zinc-50'} ${blocked ? 'cursor-not-allowed opacity-40' : ''}`}>
                  {/* Smeta / order: number first (the biggest text of the row) + type · date */}
                  <span className="flex min-w-0 items-center">
                    <span className="mr-3 w-6 shrink-0 text-right text-[12px] tabular-nums text-zinc-300">{idx + 1}</span>
                    {box}
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="shrink-0 text-[16px] font-bold leading-tight tracking-tight text-zinc-900 tabular-nums">{p.number}</span>
                      {orderType && <span className="shrink-0 text-[11px] font-medium text-zinc-400">{orderType.label}</span>}
                      <span className="truncate text-[11.5px] tabular-nums text-zinc-300">{date}</span>
                    </span>
                  </span>
                  {/* Client: code + name */}
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0 text-[15px] font-semibold leading-tight text-zinc-800">{p.client_code || '—'}</span>
                    {p.client && <span className="truncate text-[12.5px] text-zinc-400">{p.client}</span>}
                  </span>
                  <span className="min-w-0 truncate text-[13px] text-zinc-500">{location || <span className="text-zinc-300">—</span>}</span>
                  <span className="flex items-center">{status}</span>
                  <span className="flex items-center">{pay ?? tag('Оплата', 'bg-zinc-300')}</span>
                  <span className="flex items-center">{delivery ?? tag('Доставка', 'bg-zinc-300')}</span>
                  {/* Sum */}
                  <span className="tabular-nums lg:text-right"><span className="text-[15px] font-semibold text-zinc-900">{money(total)}</span> <span className="text-[11px] text-zinc-400">{cur}</span></span>
                  <ChevronRight size={15} className="hidden text-zinc-300 group-hover:text-zinc-600 lg:block" />
                </button>
              );
            })}
          </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Grey status label with a small muted colour dot. */
function tag(text: string, dot: string) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] text-zinc-600">
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />{text}
    </span>
  );
}
