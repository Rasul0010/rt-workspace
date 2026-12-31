import { useState, useEffect, useMemo, useRef } from 'react';
import { TrendingUp, TrendingDown, Banknote, ShoppingCart, Users, ChevronDown, ChevronUp, Calendar, ChevronRight, Plus, Trash2, X, Download, Truck, Package, Wallet, Receipt } from 'lucide-react';
import AccountingStats, { type StatMonth } from './AccountingStats';
import { buildStatsMore, fetchStatsExtra, type StatsExtraData } from '../lib/statsMore';
import { supabase } from '../lib/supabase';
import { useViewYear, YearPicker } from '../lib/viewYear';
import { calcProfit, itemCosts, monthKey, monthLabel, profitMonthOf, type ProformaWithItems } from '../lib/profit';
import {
  fetchProfitData, buildMonthlyTotals, buildCombinedMonthlyTotals, monthNetProfit, currenciesOf, onlyCurrency,
  type ExtraProfit, type ProfitData, type MonthlyTotals,
} from '../lib/monthlyProfit';

function fmt(n: number, currency = '') {
  return n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (currency ? ' ' + currency : '');
}
const fmt0 = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 0 });
const pct = (part: number, whole: number) => (whole > 0 ? `${(part / whole * 100).toFixed(1)}%` : '—');
const r2 = (n: number) => Math.round(n * 100) / 100;

function monthShort(key: string) {
  return key.split('-').reverse().join('.');
}

interface ClientRow { code: string; name: string; revenue: number; cost: number; profit: number; count: number; proformas: ProformaWithItems[] }

function buildClientData(proformas: ProformaWithItems[]): ClientRow[] {
  const map: Record<string, ClientRow> = {};
  for (const p of proformas) {
    const key = p.client_code || 'Без кода';
    if (!map[key]) map[key] = { code: key, name: p.client ?? '', revenue: 0, cost: 0, profit: 0, count: 0, proformas: [] };
    const { revenue, cost, profit } = calcProfit(p);
    map[key].revenue += revenue;
    map[key].cost += cost;
    map[key].profit += profit;
    map[key].count++;
    map[key].proformas.push(p);
  }
  return Object.values(map).sort((a, b) => b.profit - a.profit);
}

interface TopRow { key: string; label: string; sub: string; revenue: number; cost: number; profit: number }

/**
 * Profit per supplier and per product. The invoice total (after its discount, tax and
 * delivery) is spread over the lines in proportion to their price, so this is an estimate.
 */
function buildTops(proformas: ProformaWithItems[]) {
  const suppliers: Record<string, TopRow & { lines: number }> = {};
  const products: Record<string, TopRow & { qty: number; brand: string }> = {};
  for (const p of proformas) {
    const costs = itemCosts(p);
    const gross = p.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const k = gross > 0 ? p.total_amount / gross : 0;
    p.items.forEach((i, idx) => {
      const revenue = i.quantity * i.unit_price * k;
      const cost = costs[idx];
      const sName = (i.supplier ?? '').trim() || 'Без поставщика';
      const s = (suppliers[sName] ??= { key: sName, label: sName, sub: '', revenue: 0, cost: 0, profit: 0, lines: 0 });
      s.revenue += revenue; s.cost += cost; s.profit += revenue - cost; s.lines++;
      const art = (i.article ?? '').trim() || '—';
      const pKey = art.toUpperCase() + '|' + (i.brand ?? '').trim().toUpperCase();
      const pr = (products[pKey] ??= { key: pKey, label: art, sub: (i.brand ?? '').trim(), brand: (i.brand ?? '').trim(), revenue: 0, cost: 0, profit: 0, qty: 0 });
      pr.revenue += revenue; pr.cost += cost; pr.profit += revenue - cost; pr.qty += i.quantity;
    });
  }
  return {
    suppliers: Object.values(suppliers).map(s => ({ ...s, sub: `${s.lines} поз. · закупка ${fmt0(s.cost)}` })).sort((a, b) => b.profit - a.profit),
    products: Object.values(products).map(p => ({ ...p, sub: `${p.sub ? p.sub + ' · ' : ''}${fmt0(p.qty)} шт` })).sort((a, b) => b.profit - a.profit),
  };
}

type EntryKind = 'extra' | 'expense';

export default function DeliveryPage({ owner, onOpenProforma }: { owner: string; onOpenProforma?: (p: ProformaWithItems) => void }) {
  // «Скрыть / Показать» the list of a block (remembered in this browser).
  const [hiddenBlocks, setHiddenBlocks] = useState<Record<string, boolean>>(() => {
    let saved: Record<string, boolean> = {};
    try { saved = JSON.parse(localStorage.getItem('delivery_hidden_blocks') || '{}'); } catch { /* ignore */ }
    // По клиентам / поставщикам / товарам always start hidden when the section opens.
    return { expense: !!saved.expense, extra: !!saved.extra, clients: true, suppliers: true, products: true };
  });
  const [raw, setRaw] = useState<ProfitData | null>(null);
  const [loading, setLoading] = useState(true);
  const [cur, setCur] = useState('AED');
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  // Each year starts from zero here; earlier years open with the year arrows.
  const [year, setYear] = useViewYear();
  const [expandedClient, setExpandedClient] = useState<string | null>(null);
  const [formKind, setFormKind] = useState<EntryKind | null>(null);
  const [entryDesc, setEntryDesc] = useState('');
  const [entryAmt, setEntryAmt] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);
  const [deleteAsk, setDeleteAsk] = useState<string | null>(null);
  const [showAllTop, setShowAllTop] = useState<'suppliers' | 'products' | null>(null);
  // «Месяц» = one month in detail, «Статистика» = year tables.
  const [view, setView] = useState<'month' | 'stats'>(() => (localStorage.getItem('acc_view') === 'stats' ? 'stats' : 'month'));
  function pickView(v: 'month' | 'stats') {
    setView(v);
    try { localStorage.setItem('acc_view', v); } catch { /* storage unavailable */ }
  }
  const scrollRef = useRef<HTMLDivElement>(null);
  // Debts, client countries and requests: read only once «Статистика» is opened.
  const [statsExtra, setStatsExtra] = useState<StatsExtraData | null>(null);
  useEffect(() => {
    if (view !== 'stats' || statsExtra) return;
    let alive = true;
    void fetchStatsExtra(owner).then(d => { if (alive) setStatsExtra(d); });
    return () => { alive = false; };
  }, [view, statsExtra, owner]);

  useEffect(() => { fetchAll(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchAll() {
    setLoading(true);
    const data = await fetchProfitData(owner);
    if (!data) { setLoading(false); return; }
    setRaw(data);
    // The section works only in AED (the TJS switch was removed).
    const main = 'AED';
    setCur(main);
    const now = monthKey(new Date().toISOString());
    const months = [...new Set(data.proformas.filter(p => p.currency === main).map(p => profitMonthOf(p)))].sort((a, b) => b.localeCompare(a));
    setSelectedMonth(months.includes(now) ? now : (months[0] ?? null));
    setLoading(false);
  }

  const currencies = useMemo(() => (raw ? currenciesOf(raw) : []), [raw]);
  // Everything below is one currency: amounts in different currencies are never added together.
  const data = useMemo(() => onlyCurrency(raw ?? { proformas: [], astProformas: [], extraProfits: [] }, cur), [raw, cur]);
  const { proformas, astProformas, extraProfits } = data;

  function resetOpen() { setExpandedClient(null); setFormKind(null); setDeleteAsk(null); setShowAllTop(null); }

  async function saveEntry() {
    if (!selectedMonth || !formKind || !entryDesc.trim() || !entryAmt) return;
    const amt = Math.abs(parseFloat(entryAmt.replace(',', '.')));
    if (!isFinite(amt) || amt === 0) return;
    setSavingEntry(true);
    // An expense is stored in the same table with a negative amount.
    const { data: row, error } = await supabase.from('extra_profits').insert({
      month: selectedMonth,
      description: entryDesc.trim(),
      amount: formKind === 'expense' ? -amt : amt,
      currency: cur,
      owner,
    }).select().single();
    setSavingEntry(false);
    if (error || !row) { alert('Не удалось сохранить: ' + (error?.message ?? 'нет ответа от базы')); return; }
    setRaw(prev => (prev ? { ...prev, extraProfits: [row as ExtraProfit, ...prev.extraProfits] } : prev));
    setEntryDesc('');
    setEntryAmt('');
    setFormKind(null);
  }

  async function deleteEntry(id: string) {
    const { error } = await supabase.from('extra_profits').delete().eq('id', id);
    setDeleteAsk(null);
    if (error) { alert('Не удалось удалить: ' + error.message); return; }
    setRaw(prev => (prev ? { ...prev, extraProfits: prev.extraProfits.filter(e => e.id !== id) } : prev));
  }

  const allMonths = useMemo(() => {
    const keys = new Set<string>();
    for (const p of proformas) keys.add(profitMonthOf(p));
    return [...keys].sort((a, b) => b.localeCompare(a));
  }, [proformas]);
  const yearMonths = useMemo(() => allMonths.filter(k => k.startsWith(`${year}-`)), [allMonths, year]);
  const firstYear = useMemo(() => allMonths.reduce((m, k) => Math.min(m, Number(k.slice(0, 4))), year), [allMonths, year]);
  // Keep the selected month inside the chosen year and currency.
  useEffect(() => {
    if (loading) return;
    if (selectedMonth && yearMonths.includes(selectedMonth)) return;
    const now = monthKey(new Date().toISOString());
    setSelectedMonth(yearMonths.includes(now) ? now : (yearMonths[0] ?? null));
  }, [year, yearMonths, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const astMonthlyTotals = useMemo(() => buildMonthlyTotals(astProformas), [astProformas]);
  const monthlyTotals = useMemo(
    () => buildCombinedMonthlyTotals(proformas, extraProfits, astMonthlyTotals),
    [proformas, extraProfits, astMonthlyTotals]
  );

  const monthEntries = useMemo(() => (selectedMonth ? extraProfits.filter(e => e.month === selectedMonth) : []), [extraProfits, selectedMonth]);
  const selectedExtras = monthEntries.filter(e => e.amount >= 0);
  const selectedExpenses = monthEntries.filter(e => e.amount < 0);
  const selected = selectedMonth ? (monthlyTotals[selectedMonth] ?? null) : null;
  const selectedAstProformas = useMemo(() =>
    selectedMonth ? astProformas.filter(p => profitMonthOf(p) === selectedMonth) : [],
    [astProformas, selectedMonth]
  );
  const maxProfit = Math.max(...yearMonths.map(k => Math.abs(monthNetProfit(monthlyTotals[k]))), 1);

  const clientData = useMemo(() => (selected ? buildClientData(selected.proformas) : []), [selected]);
  const tops = useMemo(() => buildTops(selected?.proformas ?? []), [selected]);

  function sumYear(y: number) {
    const t = { revenue: 0, cost: 0, extra: 0, expenses: 0, net: 0, count: 0, months: 0 };
    for (const [k, m] of Object.entries(monthlyTotals)) {
      if (!k.startsWith(`${y}-`)) continue;
      t.revenue += m.revenue; t.cost += m.cost; t.extra += m.extraProfit; t.expenses += m.expenses;
      t.net += monthNetProfit(m); t.count += m.count; t.months++;
    }
    return t;
  }
  const yearSum = sumYear(year);

  // Year statistics (built only while «Статистика» is open).
  const stats = useMemo(() => {
    if (view !== 'stats') return null;
    const months: StatMonth[] = [...yearMonths].sort().map(k => {
      const m = monthlyTotals[k];
      return { key: k, label: monthShort(k), count: m.count, revenue: m.revenue, cost: m.cost, profit: m.profit, extra: m.extraProfit, expenses: m.expenses, net: monthNetProfit(m) };
    });
    const yp = yearMonths.flatMap(k => monthlyTotals[k].proformas);
    const t = buildTops(yp);
    return {
      months,
      clients: buildClientData(yp).map(c => ({ code: c.code, name: c.name, count: c.count, revenue: c.revenue, cost: c.cost, profit: c.profit })),
      products: t.products.map(p => ({ key: p.key, article: p.label, brand: p.brand, qty: p.qty, revenue: p.revenue, cost: p.cost, profit: p.profit })),
      suppliers: t.suppliers.map(x => ({ key: x.key, name: x.label, lines: x.lines, revenue: x.revenue, cost: x.cost, profit: x.profit })),
      more: buildStatsMore({ year, cur, proformas, extraProfits, astMonthly: astMonthlyTotals, monthly: monthlyTotals, extra: statsExtra }),
    };
  }, [view, yearMonths, monthlyTotals, year, cur, proformas, extraProfits, astMonthlyTotals, statsExtra]);
  const prevSum = sumYear(year - 1);

  async function exportExcel() {
    const XLSX = await import('xlsx');
    const months = [...yearMonths].reverse();
    const num = (n: number) => r2(n);
    const monthRows = months.map(k => {
      const m = monthlyTotals[k];
      const net = monthNetProfit(m);
      return [monthLabel(k), m.count, num(m.revenue), num(m.cost), num(m.profit), num(m.extraProfit), num(m.expenses), num(net), m.revenue > 0 ? num(net / m.revenue * 100) : ''];
    });
    const gross = yearSum.revenue - yearSum.cost;
    const sheetMonths = XLSX.utils.aoa_to_sheet([
      ['Месяц', 'Счетов', `Оборот, ${cur}`, 'Закупка', 'Прибыль по счетам', 'Доп. прибыль', 'Расходы', 'Чистая прибыль', 'Маржа, %'],
      ...monthRows,
      [`Итого ${year}`, yearSum.count, num(yearSum.revenue), num(yearSum.cost), num(gross), num(yearSum.extra), num(yearSum.expenses), num(yearSum.net), yearSum.revenue > 0 ? num(yearSum.net / yearSum.revenue * 100) : ''],
    ]);
    sheetMonths['!cols'] = [{ wch: 12 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 14 }, { wch: 12 }, { wch: 16 }, { wch: 10 }];

    const yearProformas = months.flatMap(k => monthlyTotals[k].proformas);
    const sheetInvoices = XLSX.utils.aoa_to_sheet([
      ['Месяц', '№ счёта', 'Код клиента', 'Клиент', `Оборот, ${cur}`, 'Закупка', 'Прибыль', 'Маржа, %', 'Дата оплаты'],
      ...yearProformas.map(p => {
        const c = calcProfit(p);
        return [monthLabel(profitMonthOf(p)), p.number, p.client_code, p.client, num(c.revenue), num(c.cost), num(c.profit), c.revenue > 0 ? num(c.profit / c.revenue * 100) : '', (p.paid_at ?? p.confirmed_at ?? '').slice(0, 10)];
      }),
    ]);
    sheetInvoices['!cols'] = [{ wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 26 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 12 }];

    const sheetClients = XLSX.utils.aoa_to_sheet([
      ['Код клиента', 'Клиент', 'Счетов', `Оборот, ${cur}`, 'Закупка', 'Прибыль', 'Маржа, %'],
      ...buildClientData(yearProformas).map(c => [c.code, c.name, c.count, num(c.revenue), num(c.cost), num(c.profit), c.revenue > 0 ? num(c.profit / c.revenue * 100) : '']),
    ]);
    sheetClients['!cols'] = [{ wch: 12 }, { wch: 26 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 10 }];

    const sheetEntries = XLSX.utils.aoa_to_sheet([
      ['Месяц', 'Вид', 'Описание', `Сумма, ${cur}`],
      ...extraProfits.filter(e => e.month.startsWith(`${year}-`)).sort((a, b) => a.month.localeCompare(b.month))
        .map(e => [monthLabel(e.month), e.amount < 0 ? 'Расход' : 'Доп. прибыль', e.description, num(Math.abs(e.amount))]),
      ...astProformas.filter(p => profitMonthOf(p).startsWith(`${year}-`))
        .map(p => [monthLabel(profitMonthOf(p)), 'Доп. прибыль', `От ассистента · ${p.number}`, num(calcProfit(p).profit)]),
    ]);
    sheetEntries['!cols'] = [{ wch: 10 }, { wch: 14 }, { wch: 40 }, { wch: 14 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheetMonths, 'Месяцы');
    XLSX.utils.book_append_sheet(wb, sheetInvoices, 'Счета');
    XLSX.utils.book_append_sheet(wb, sheetClients, 'Клиенты');
    XLSX.utils.book_append_sheet(wb, sheetEntries, 'Доп. прибыль и расходы');
    XLSX.writeFile(wb, `accounting-${year}-${cur}.xlsx`);
  }

  if (loading) return (
    <div className="flex-1 flex items-center justify-center">
      <div className="w-6 h-6 border-2 border-zinc-200 border-t-zinc-600 rounded-full animate-spin" />
    </div>
  );

  if (!raw || raw.proformas.length === 0) return (
    <div className="flex-1 flex items-center justify-center text-center px-6">
      <p className="text-sm text-zinc-400">Нет подтверждённых счетов</p>
    </div>
  );

  const netProfit = monthNetProfit(selected);
  const selectedMonthSafe = selectedMonth ?? '';

  function toggleBlock(kind: string) {
    setHiddenBlocks(prev => {
      const next = { ...prev, [kind]: !prev[kind] };
      try { localStorage.setItem('delivery_hidden_blocks', JSON.stringify({ expense: next.expense, extra: next.extra })); } catch { /* storage unavailable */ }
      return next;
    });
  }

  function entryBlock(kind: EntryKind) {
    const isExpense = kind === 'expense';
    const rows = isExpense ? selectedExpenses : selectedExtras;
    const total = isExpense ? (selected?.expenses ?? 0) : (selected?.extraProfit ?? 0);
    const open = formKind === kind;
    const hidden = !!hiddenBlocks[kind] && !open;
    const count = rows.length + (isExpense ? 0 : selectedAstProformas.length);
    const empty = rows.length === 0 && (isExpense || selectedAstProformas.length === 0) && !open;
    return (
      <div className={`min-w-0 overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]`}>
        <div className={`px-4 py-3 border-b border-zinc-100 flex items-center justify-between`}>
          <div className="flex items-center gap-2.5">
            <span className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${isExpense ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'}`}>
              {isExpense ? <Receipt size={16} strokeWidth={1.9} /> : <TrendingUp size={16} strokeWidth={1.9} />}
            </span>
            <span className="text-[14px] font-semibold text-zinc-900">{isExpense ? 'Расходы' : 'Дополнительная прибыль'}</span>
            {total > 0 && (
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full tabular-nums ${isExpense ? 'text-red-600 bg-red-50' : 'text-emerald-600 bg-emerald-50'}`}>
                {isExpense ? '−' : '+'}{fmt(total)} {cur}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
          {count > 0 && (
            <button onClick={() => toggleBlock(kind)} title={hidden ? 'Показать список' : 'Скрыть список'}
              className="h-7 px-2 rounded-lg text-[11.5px] font-medium text-zinc-500 hover:text-zinc-800 hover:bg-white/80 flex items-center gap-1 transition-colors">
              {hidden ? <>Показать <span className="tabular-nums text-zinc-400">({count})</span><ChevronDown size={13} /></> : <>Скрыть<ChevronUp size={13} /></>}
            </button>
          )}
          <button onClick={() => { setEntryDesc(''); setEntryAmt(''); setFormKind(open ? null : kind); }}
            aria-label={isExpense ? 'Добавить расход' : 'Добавить прибыль'}
            className={`h-7 px-2.5 rounded-lg text-white text-xs font-semibold flex items-center gap-1.5 transition-colors flex-shrink-0 ${isExpense ? 'bg-rose-600 hover:bg-rose-700' : 'bg-accent-600 hover:bg-accent-700'}`}>
            {open ? <><X size={13} />Закрыть</> : <><Plus size={13} />{isExpense ? 'Расход' : 'Прибыль'}</>}
          </button>
          </div>
        </div>

        {open && (
          <div className="px-4 py-3 border-b border-zinc-200 bg-zinc-50 space-y-2.5">
            <div>
              <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">Описание</label>
              <input type="text" value={entryDesc} autoFocus onChange={e => setEntryDesc(e.target.value)}
                placeholder={isExpense ? 'Например: аренда, зарплата, доставка' : 'Например: продажа оборудования'}
                className="w-full text-xs px-3 py-2 rounded-lg border border-zinc-200 bg-white outline-none focus:border-zinc-500 transition-colors" />
            </div>
            <div>
              <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">Сумма ({cur})</label>
              <input type="number" min="0" value={entryAmt} onChange={e => setEntryAmt(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') void saveEntry(); }}
                placeholder="0.00"
                className="w-full text-xs px-3 py-2 rounded-lg border border-zinc-200 bg-white outline-none focus:border-zinc-500 transition-colors" />
            </div>
            <button onClick={() => void saveEntry()} disabled={savingEntry || !entryDesc.trim() || !entryAmt}
              className="w-full bg-accent-600 text-white text-xs font-bold py-2 rounded-lg hover:bg-accent-700 disabled:opacity-40 transition-all">
              {savingEntry ? 'Сохранение...' : isExpense ? `Добавить расход за ${monthLabel(selectedMonthSafe)}` : 'Добавить'}
            </button>
          </div>
        )}

        {empty ? (
          <div className="px-4 py-3 text-center text-[11px] text-zinc-400">{isExpense ? 'Расходов за этот месяц нет' : 'Нет записей'}</div>
        ) : !hidden && (rows.length > 0 || (!isExpense && selectedAstProformas.length > 0)) && (
          <div className="p-1.5 space-y-1.5 bg-zinc-50/70">
            {!isExpense && selectedAstProformas.map(p => {
              const { profit } = calcProfit(p);
              return (
                <div key={`ast-${p.id}`} className="flex items-center justify-between px-3.5 py-2.5 rounded-lg border border-zinc-200 bg-white">
                  <div className="flex items-center gap-2 min-w-0 mr-3">
                    <span className="text-[9px] font-bold text-blue-600 bg-blue-100 px-1.5 py-0.5 rounded flex-shrink-0">АСТ</span>
                    <span className="text-xs text-zinc-600 font-medium truncate">От ассистента · {p.number}</span>
                  </div>
                  <span className={`text-xs font-bold tabular-nums flex-shrink-0 ${profit >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                    {profit >= 0 ? '+' : ''}{fmt(profit)} {p.currency}
                  </span>
                </div>
              );
            })}
            {rows.map(e => (
              <div key={e.id} className="flex items-center justify-between px-3.5 py-1.5 rounded-lg border border-zinc-200 bg-white">
                <span className="text-xs text-zinc-600 font-medium truncate mr-3">{e.description}</span>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {deleteAsk === e.id ? (
                    <>
                      <span className="text-[11px] text-zinc-500">Удалить?</span>
                      <button onClick={() => void deleteEntry(e.id)} className="text-[11px] font-bold text-white bg-red-500 hover:bg-red-600 px-2 py-0.5 rounded">Да</button>
                      <button onClick={() => setDeleteAsk(null)} className="text-[11px] font-semibold text-zinc-600 bg-zinc-100 hover:bg-zinc-200 px-2 py-0.5 rounded">Нет</button>
                    </>
                  ) : (
                    <>
                      <span className={`text-xs font-bold tabular-nums ${isExpense ? 'text-red-600' : 'text-emerald-600'}`}>{isExpense ? '−' : '+'}{fmt(Math.abs(e.amount))} {e.currency}</span>
                      <button onClick={() => setDeleteAsk(e.id)} aria-label="Удалить"
                        className="w-5 h-5 flex items-center justify-center rounded text-zinc-300 hover:text-red-500 transition-colors">
                        <Trash2 size={11} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  function topBlock(kind: 'suppliers' | 'products') {
    const all = tops[kind];
    if (!all.length) return null;
    const rows = showAllTop === kind ? all : all.slice(0, 5);
    return (
      <Section title={kind === 'suppliers' ? 'Поставщики по прибыли' : 'Товары по прибыли'} icon={kind === 'suppliers' ? <Truck size={13} /> : <Package size={13} />}
        hidden={!!hiddenBlocks[kind]} onToggle={() => toggleBlock(kind)} count={all.length}>
        {rows.map((r, i) => (
          <div key={r.key} className="flex items-center gap-3 px-3.5 py-2 rounded-lg border border-zinc-200 bg-white">
            <span className="w-5 text-right text-[11px] tabular-nums text-zinc-400 flex-shrink-0">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-zinc-800 truncate">{r.label}</div>
              <div className="text-[10.5px] text-zinc-400 truncate">{r.sub}</div>
            </div>
            <div className="text-right flex-shrink-0">
              <div className={`text-[13px] font-semibold tabular-nums ${r.profit >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>{r.profit >= 0 ? '+' : ''}{fmt(r.profit)} {cur}</div>
              <div className="text-[10.5px] text-zinc-400 tabular-nums">маржа {pct(r.profit, r.revenue)}</div>
            </div>
          </div>
        ))}
        {all.length > 5 && (
          <button onClick={() => setShowAllTop(showAllTop === kind ? null : kind)}
            className="w-full py-1.5 text-[11px] font-semibold text-zinc-500 hover:text-zinc-900">
            {showAllTop === kind ? 'Свернуть' : `Показать все ${all.length}`}
          </button>
        )}
      </Section>
    );
  }

  return (
    <div className="rt-wall flex-1 flex flex-col overflow-hidden bg-zinc-100">
      {/* Header */}
      <div className="flex-shrink-0 px-6 pb-3 pt-6">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h1 className="text-[26px] font-semibold leading-none tracking-[-0.025em] text-zinc-900">Бухгалтерия</h1>
          <span className="ml-1 text-[13px] font-medium tabular-nums text-zinc-400">{yearSum.count} счетов</span>
          <div className="ml-auto flex items-center gap-2">
            <div className="flex rounded-[10px] bg-black/[0.05] p-[3px]">
              {(['month', 'stats'] as const).map(v => (
                <button key={v} onClick={() => pickView(v)}
                  className={`rounded-[8px] px-3 py-1.5 text-[13px] font-medium transition-all ${view === v ? 'bg-white text-zinc-900 shadow-[0_1px_3px_rgb(0_0_0_/_0.1),0_0_0_0.5px_rgb(0_0_0_/_0.04)]' : 'text-zinc-500 hover:text-zinc-800'}`}>
                  {v === 'month' ? 'Месяц' : 'Статистика'}
                </button>
              ))}
            </div>
            <button onClick={exportExcel} disabled={yearMonths.length === 0} title={`Отчёт за ${year} год в Excel`}
              className="flex h-9 items-center gap-1.5 rounded-full bg-black/[0.05] px-3.5 text-[13px] font-medium text-zinc-700 transition-colors hover:bg-black/[0.08] disabled:opacity-40">
              <Download size={13} />Excel
            </button>
            <YearPicker year={year} onChange={y => { setYear(y); resetOpen(); }} firstYear={firstYear} />
          </div>
        </div>

        {/* Year summary */}
        {yearMonths.length > 0 && (
          <div className="mb-4 grid grid-cols-2 sm:grid-cols-5 divide-x divide-zinc-100 overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
            <YearCell label={`Оборот за ${year}`} value={fmt0(yearSum.revenue)} unit={cur} />
            <YearCell label="Закупка" value={fmt0(yearSum.cost)} unit={cur} />
            <YearCell label="Расходы" value={fmt0(yearSum.expenses)} unit={cur} />
            <YearCell label="Чистая прибыль" value={fmt0(yearSum.net)} unit={cur} tone={yearSum.net >= 0 ? 'green' : 'red'}
              hint={prevSum.months > 0 && prevSum.net !== 0
                ? `${yearSum.net >= prevSum.net ? '+' : '−'}${Math.abs((yearSum.net - prevSum.net) / Math.abs(prevSum.net) * 100).toFixed(0)}% к ${year - 1}`
                : undefined} />
            <YearCell label="Маржа" value={pct(yearSum.net, yearSum.revenue)} unit="" wide />
          </div>
        )}

        {/* Month scroll picker */}
        <div ref={scrollRef} className={`-mx-1 flex gap-2 overflow-x-auto scrollbar-hide px-1 py-1 ${view === 'stats' ? 'hidden' : ''}`}>
          {yearMonths.length === 0 && <span className="text-xs text-zinc-400 py-2">{`За ${year} год оплаченных счетов в ${cur} нет`}</span>}
          {yearMonths.map(key => {
            const isSelected = selectedMonth === key;
            const total = monthNetProfit(monthlyTotals[key]);
            return (
              <button key={key} onClick={() => { setSelectedMonth(key); resetOpen(); }}
                className={`flex-shrink-0 flex flex-col items-center px-3.5 py-2 rounded-[14px] transition-all ${
                  isSelected ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-600 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)] hover:shadow-[0_4px_12px_rgb(0_0_0_/_0.08)]'
                }`}
                style={{ minWidth: 68 }}
              >
                <span className={`text-[12.5px] font-semibold tabular-nums ${isSelected ? 'text-white' : 'text-zinc-800'}`}>
                  {monthShort(key)}
                </span>
                <span className={`text-[10.5px] font-medium mt-0.5 tabular-nums ${
                  isSelected ? (total >= 0 ? 'text-emerald-300' : 'text-red-300') :
                  (total >= 0 ? 'text-emerald-500' : 'text-red-400')
                }`}>
                  {total >= 0 ? '+' : ''}{(total / 1000).toFixed(1)}k
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pb-8">
        {view === 'stats' ? (stats && (
          <AccountingStats year={year} cur={cur} months={stats.months} clients={stats.clients} products={stats.products} suppliers={stats.suppliers} more={stats.more} extraLoading={!statsExtra} />
        )) : selected && selectedMonth && (
          <>
            <div className="mx-6 mt-2 overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
              <div className="border-b border-zinc-100 px-5 py-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[17px] font-semibold tracking-[-0.01em] text-zinc-900 tabular-nums">{monthLabel(selectedMonth)}</span>
                  <span className="text-[13px] text-zinc-400">{selected.count} счетов</span>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-zinc-100">
                <KpiBox label="Оборот" value={fmt(selected.revenue)} currency={cur} color="blue" icon={<Banknote size={12} />} />
                <KpiBox label="Закупка" value={fmt(selected.cost)} currency={cur} color="red" icon={<ShoppingCart size={12} />} />
                <KpiBox label="Расходы" value={fmt(selected.expenses)} currency={cur} color={selected.expenses > 0 ? 'red' : 'blue'} icon={<Wallet size={12} />}
                  sub={`до расходов ${fmt0(selected.profit + selected.extraProfit)}`} />
                <KpiBox label="Чистая прибыль" value={fmt(netProfit)} currency={cur}
                  sub={selected.revenue > 0 ? `маржа ${pct(netProfit, selected.revenue)}` : undefined}
                  color={netProfit >= 0 ? 'green' : 'red'} icon={<TrendingUp size={12} />} />
              </div>
            </div>

            <div className="mx-6 mt-4 grid items-start gap-4 md:grid-cols-2">
              {entryBlock('extra')}
              {entryBlock('expense')}
            </div>

            {/* Per-client breakdown */}
            {clientData.length > 0 && (
              <Section title="По клиентам" icon={<Users size={13} />} hidden={!!hiddenBlocks.clients} onToggle={() => toggleBlock('clients')} count={clientData.length}>
                {clientData.map(d => {
                  const isOpen = expandedClient === d.code;
                  return (
                    <div key={d.code} className={`rounded-lg border bg-white overflow-hidden transition-colors ${isOpen ? 'border-zinc-300 shadow-sm' : 'border-zinc-200 hover:border-zinc-300'}`}>
                      <button onClick={() => setExpandedClient(isOpen ? null : d.code)}
                        className="w-full flex items-center justify-between px-3.5 py-2 transition-colors">
                        <div className="flex items-center gap-2 min-w-0">
                          {isOpen ? <ChevronUp size={12} className="text-zinc-400 flex-shrink-0" /> : <ChevronDown size={12} className="text-zinc-400 flex-shrink-0" />}
                          <span className="text-[18px] font-extrabold text-zinc-900 uppercase flex-shrink-0 leading-tight">{d.code}</span>
                          <span className="text-xs text-zinc-500 truncate">{d.name}</span>
                          <span className="text-[10.5px] text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded-full flex-shrink-0 font-medium tabular-nums">{d.count}</span>
                        </div>
                        <div className="text-right ml-3 flex-shrink-0">
                          <div className={`text-[13px] font-semibold tabular-nums ${d.profit >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                            {d.profit >= 0 ? '+' : ''}{fmt(d.profit)} {cur}
                          </div>
                          <div className="text-[11px] text-zinc-400 tabular-nums">{fmt(d.revenue)} · маржа {pct(d.profit, d.revenue)}</div>
                        </div>
                      </button>
                      {isOpen && (
                        <div className="bg-zinc-50/80 border-t border-zinc-100 px-3.5 py-3 space-y-2">
                          <BRow label="Оборот" value={fmt(d.revenue)} currency={cur} color="text-blue-600" />
                          <BRow label="Закупка" value={fmt(d.cost)} currency={cur} color="text-red-500" />
                          <div className="border-t border-zinc-300 pt-2">
                            <BRow label="Прибыль" value={fmt(d.profit)} currency={cur}
                              color={d.profit >= 0 ? 'text-emerald-600' : 'text-red-500'} bold
                              sub={d.revenue > 0 ? pct(d.profit, d.revenue) : undefined} />
                          </div>
                          <div className="border-t border-dashed border-zinc-300 pt-2 space-y-0.5">
                            {d.proformas.map(p => {
                              const { profit } = calcProfit(p);
                              return (
                                <button key={p.id} onClick={() => onOpenProforma?.(p)} disabled={!onOpenProforma}
                                  title="Открыть счёт"
                                  className="group w-full flex justify-between items-center rounded px-1.5 py-1 -mx-1.5 text-left hover:bg-white hover:ring-1 hover:ring-zinc-200 disabled:pointer-events-none">
                                  <span className="flex items-center gap-1 text-[11px] text-zinc-600 font-calibri font-semibold underline decoration-zinc-300 underline-offset-2 group-hover:text-zinc-900">
                                    {p.number}<ChevronRight size={10} className="text-zinc-400" />
                                  </span>
                                  <span className={`text-[11px] font-bold tabular-nums ${profit >= 0 ? 'text-emerald-500' : 'text-red-400'}`}>
                                    {profit >= 0 ? '+' : ''}{fmt(profit)} {p.currency}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </Section>
            )}

            {topBlock('suppliers')}
            {topBlock('products')}
            {(tops.suppliers.length > 0 || tops.products.length > 0) && (
              <p className="mx-4 mt-1.5 text-[10.5px] text-zinc-400">По поставщикам и товарам — оценка: скидка, налог и доставка счёта распределены по позициям пропорционально цене.</p>
            )}

          </>
        )}
      </div>
    </div>
  );
}

function YearCell({ label, value, unit, hint, tone, wide }: { label: string; value: string; unit: string; hint?: string; tone?: 'green' | 'red'; wide?: boolean }) {
  return (
    <div className={`px-4 xl:px-5 py-4 min-w-0 ${wide ? 'col-span-2 sm:col-span-1 border-t border-zinc-100 sm:border-t-0' : ''}`}>
      <div className="text-[12.5px] xl:text-[13px] font-medium text-zinc-500 truncate" title={label}>{label}</div>
      <div className={`mt-1 truncate text-[15px] lg:text-[18px] xl:text-[22px] font-semibold tracking-[-0.02em] tabular-nums leading-tight ${tone === 'green' ? 'text-emerald-600' : tone === 'red' ? 'text-red-500' : 'text-zinc-900'}`}>
        {value}{unit && <span className="ml-1 text-[12px] font-medium text-zinc-400">{unit}</span>}
      </div>
      {hint && <div className="text-[12px] text-zinc-400 mt-0.5 truncate">{hint}</div>}
    </div>
  );
}

function KpiBox({ label, value, currency, sub, color, icon }: {
  label: string; value: string; currency: string; sub?: string;
  color: 'blue' | 'red' | 'green'; icon: React.ReactNode;
}) {
  const ic = { blue: 'text-zinc-400', red: 'text-red-400', green: 'text-emerald-500' }[color];
  const vc = { blue: 'text-zinc-800', red: 'text-red-600', green: 'text-emerald-600' }[color];
  return (
    <div className="px-5 py-4 min-w-0">
      <div className="flex items-center gap-1.5 mb-1">
        <span className={ic}>{icon}</span>
        <span className="text-[13px] text-zinc-500 font-medium">{label}</span>
      </div>
      <div className={`text-[20px] font-semibold tracking-[-0.02em] tabular-nums leading-tight ${vc}`}>{value}</div>
      <div className="text-[12px] text-zinc-400 mt-0.5 truncate">{currency}{sub ? ` · ${sub}` : ''}</div>
    </div>
  );
}

/** A titled block. With onToggle the whole header hides / shows the content. */
function Section({ title, icon, children, hidden, onToggle, count }: {
  title: string; icon: React.ReactNode; children: React.ReactNode; hidden?: boolean; onToggle?: () => void; count?: number;
}) {
  return (
    <div className="mx-6 mt-4 overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
      <button type="button" onClick={onToggle} disabled={!onToggle} title={onToggle ? (hidden ? 'Показать' : 'Скрыть') : undefined}
        className={`w-full px-5 py-3.5 flex items-center gap-2.5 text-left ${hidden ? '' : 'border-b border-zinc-100'} ${onToggle ? 'hover:bg-zinc-50 cursor-pointer' : 'cursor-default'}`}>
        <span className="text-zinc-400">{icon}</span>
        <span className="text-[14px] font-semibold tracking-[-0.01em] text-zinc-900">{title}</span>
        {onToggle && (
          <span className="ml-auto flex items-center gap-1 text-[11.5px] font-medium text-zinc-400">
            {hidden ? <>Показать{count ? <span className="tabular-nums">({count})</span> : null}<ChevronDown size={13} /></> : <>Скрыть<ChevronUp size={13} /></>}
          </span>
        )}
      </button>
      {!hidden && <div className="p-2 space-y-1.5">{children}</div>}
    </div>
  );
}

function BRow({ label, value, currency, color, bold, sub }: {
  label: string; value: string; currency: string; color: string; bold?: boolean; sub?: string;
}) {
  return (
    <div className="flex justify-between items-center">
      <span className={`text-[11px] ${bold ? 'font-bold text-zinc-700' : 'text-zinc-500'}`}>{label}</span>
      <span className={`text-[11px] tabular-nums ${bold ? 'font-bold' : 'font-semibold'} ${color}`}>
        {value} {currency}
        {sub && <span className="ml-1 text-[9px] opacity-60">({sub})</span>}
      </span>
    </div>
  );
}
