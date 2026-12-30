import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import { countryFlag, countryName } from './ClientsPage';
import type { StatsMore, ExpenseRow, ExtraRow, YoyRow, DebtRow, RetentionRow, CountryRow, BrandRow, MarginRow, StaleRow, RequestMonthRow } from '../lib/statsMore';

// «Статистика» in Бухгалтерия: year tables (sales, money, clients, goods, requests) with charts.

export interface StatMonth { key: string; label: string; count: number; revenue: number; cost: number; profit: number; extra: number; expenses: number; net: number }
export interface StatClient { code: string; name: string; count: number; revenue: number; cost: number; profit: number }
export interface StatProduct { key: string; article: string; brand: string; qty: number; revenue: number; cost: number; profit: number }
export interface StatSupplier { key: string; name: string; lines: number; revenue: number; cost: number; profit: number }

type Tab = 'months' | 'yoy' | 'expenses' | 'extra' | 'debts' | 'clients' | 'retention' | 'countries' | 'products' | 'brands' | 'margin' | 'stale' | 'suppliers' | 'requests';
type Group = 'sales' | 'money' | 'people' | 'goods' | 'work';

const GROUPS: { id: Group; label: string; tabs: { id: Tab; label: string }[] }[] = [
  { id: 'sales', label: 'Продажи', tabs: [{ id: 'months', label: 'По месяцам' }, { id: 'yoy', label: 'Год к году' }] },
  { id: 'money', label: 'Деньги', tabs: [{ id: 'expenses', label: 'Расходы по статьям' }, { id: 'extra', label: 'Доп. прибыль' }, { id: 'debts', label: 'Долги клиентов' }] },
  { id: 'people', label: 'Клиенты', tabs: [{ id: 'clients', label: 'По клиентам' }, { id: 'retention', label: 'Новые и ушедшие' }, { id: 'countries', label: 'По странам' }] },
  { id: 'goods', label: 'Товары', tabs: [{ id: 'products', label: 'По артикулам' }, { id: 'brands', label: 'По брендам' }, { id: 'margin', label: 'Маржа' }, { id: 'stale', label: 'Перестали продаваться' }, { id: 'suppliers', label: 'По поставщикам' }] },
  { id: 'work', label: 'Работа', tabs: [{ id: 'requests', label: 'Запросы и заказы' }] },
];
const groupOf = (t: Tab) => GROUPS.find(g => g.tabs.some(x => x.id === t))?.id ?? 'sales';
const ALL_TABS = GROUPS.flatMap(g => g.tabs.map(t => t.id));

interface Col<T> {
  id: string;
  label: string;
  value: (r: T) => number | string;
  render?: (r: T) => React.ReactNode;
  num?: boolean;
  total?: (rows: T[]) => React.ReactNode;
  width?: string;
}

const money = (n: number) => n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 0 });
const margin = (profit: number, revenue: number) => (revenue > 0 ? profit / revenue * 100 : 0);
const pctText = (v: number) => `${v.toFixed(1)}%`;
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((s, r) => s + f(r), 0);
const dmy = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : '—');
const dash = <span className="text-zinc-300">—</span>;

function Signed({ n, bold }: { n: number; bold?: boolean }) {
  return <span className={`${n < 0 ? 'text-red-600' : n > 0 ? 'text-emerald-700' : 'text-zinc-400'} ${bold ? 'font-semibold' : ''}`}>{n > 0 ? '+' : ''}{money(n)}</span>;
}

function Share({ part, whole }: { part: number; whole: number }) {
  const p = whole > 0 ? Math.max(0, Math.min(100, part / whole * 100)) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-100"><div className="h-full rounded-full bg-zinc-400" style={{ width: `${p}%` }} /></div>
      <span className="w-11 text-right text-zinc-500">{p.toFixed(1)}%</span>
    </div>
  );
}

/** Growth against last year, «+12%» green / «−5%» red. */
function Growth({ now, prev }: { now: number; prev: number }) {
  if (!prev) return now ? <span className="text-[11px] font-medium text-accent-600">новое</span> : dash;
  const g = (now - prev) / Math.abs(prev) * 100;
  return <span className={`font-medium ${g >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{g >= 0 ? '+' : '−'}{Math.abs(g).toFixed(0)}%</span>;
}

function Chip({ tone, children }: { tone: 'blue' | 'red' | 'green' | 'gray' | 'amber'; children: React.ReactNode }) {
  const c = { blue: 'bg-accent-50 text-accent-700', red: 'bg-red-50 text-red-600', green: 'bg-emerald-50 text-emerald-700', gray: 'bg-zinc-100 text-zinc-500', amber: 'bg-amber-50 text-amber-700' }[tone];
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${c}`}>{children}</span>;
}

/** Small numbers above a table: label + big value. */
function Kpis({ items }: { items: { label: string; value: React.ReactNode; sub?: React.ReactNode }[] }) {
  return (
    <div className={`grid gap-px overflow-hidden rounded-[14px] bg-zinc-100`} style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map(i => (
        <div key={i.label} className="min-w-0 bg-zinc-50 px-4 py-3">
          <div className="truncate text-[12px] text-zinc-500">{i.label}</div>
          <div className="mt-0.5 truncate text-[18px] font-semibold tracking-[-0.02em] tabular-nums text-zinc-900">{i.value}</div>
          {i.sub && <div className="truncate text-[11px] text-zinc-400">{i.sub}</div>}
        </div>
      ))}
    </div>
  );
}

const monthName = (key: string) => MONTHS_RU[Number(key.slice(5, 7)) - 1] ?? key;

export default function AccountingStats({ year, cur, months, clients, products, suppliers, more, extraLoading }: {
  year: number; cur: string; months: StatMonth[]; clients: StatClient[]; products: StatProduct[]; suppliers: StatSupplier[];
  more: StatsMore; extraLoading?: boolean;
}) {
  const [tab, setTab] = useState<Tab>(() => {
    const t = localStorage.getItem('acc_stats_tab') as Tab;
    return ALL_TABS.includes(t) ? t : 'months';
  });
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null);
  const [status, setStatus] = useState<'all' | 'new' | 'lost' | 'active'>('all');
  const group = groupOf(tab);

  function pickTab(t: Tab) {
    setTab(t); setQ(''); setSort(null);
    try { localStorage.setItem('acc_stats_tab', t); } catch { /* storage unavailable */ }
  }
  function pickGroup(g: Group) {
    if (g === group) return;
    pickTab(GROUPS.find(x => x.id === g)!.tabs[0].id);
  }

  const totalRevenue = sum(months, m => m.revenue);

  const monthCols: Col<StatMonth>[] = [
    { id: 'label', label: 'Месяц', value: r => r.key, render: r => <span className="font-medium text-zinc-900">{r.label}</span>, total: () => `Итого ${year}` },
    { id: 'count', label: 'Счетов', num: true, value: r => r.count, render: r => int(r.count), total: rs => int(sum(rs, r => r.count)) },
    { id: 'revenue', label: 'Продажи', num: true, value: r => r.revenue, render: r => money(r.revenue), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'cost', label: 'Закупка', num: true, value: r => r.cost, render: r => money(r.cost), total: rs => money(sum(rs, r => r.cost)) },
    { id: 'profit', label: 'Прибыль по счетам', num: true, value: r => r.profit, render: r => <Signed n={r.profit} />, total: rs => <Signed n={sum(rs, r => r.profit)} /> },
    { id: 'extra', label: 'Доп. прибыль', num: true, value: r => r.extra, render: r => (r.extra ? money(r.extra) : dash), total: rs => money(sum(rs, r => r.extra)) },
    { id: 'expenses', label: 'Расходы', num: true, value: r => r.expenses, render: r => (r.expenses ? <span className="text-red-600">−{money(r.expenses)}</span> : dash), total: rs => { const e = sum(rs, r => r.expenses); return e ? <span className="text-red-600">−{money(e)}</span> : dash; } },
    { id: 'net', label: 'Чистая прибыль', num: true, value: r => r.net, render: r => <Signed n={r.net} bold />, total: rs => <Signed n={sum(rs, r => r.net)} bold /> },
    { id: 'margin', label: 'Маржа', num: true, value: r => margin(r.net, r.revenue), render: r => pctText(margin(r.net, r.revenue)), total: rs => pctText(margin(sum(rs, r => r.net), sum(rs, r => r.revenue))) },
    { id: 'share', label: 'Доля продаж', num: true, value: r => r.revenue, render: r => <Share part={r.revenue} whole={totalRevenue} />, width: 'w-32' },
  ];

  const yoyCols: Col<YoyRow>[] = [
    { id: 'month', label: 'Месяц', value: r => r.month, render: r => <span className="font-medium text-zinc-900">{MONTHS_FULL[r.month]}</span>, total: () => 'Итого' },
    { id: 'prevRevenue', label: `Продажи ${year - 1}`, num: true, value: r => r.prevRevenue, render: r => (r.prevRevenue ? <span className="text-zinc-500">{money(r.prevRevenue)}</span> : dash), total: rs => money(sum(rs, r => r.prevRevenue)) },
    { id: 'revenue', label: `Продажи ${year}`, num: true, value: r => r.revenue, render: r => (r.revenue ? money(r.revenue) : dash), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'gRev', label: 'Рост', num: true, value: r => (r.prevRevenue ? (r.revenue - r.prevRevenue) / r.prevRevenue : 0), render: r => <Growth now={r.revenue} prev={r.prevRevenue} />, total: rs => <Growth now={sum(rs, r => r.revenue)} prev={sum(rs, r => r.prevRevenue)} /> },
    { id: 'prevNet', label: `Прибыль ${year - 1}`, num: true, value: r => r.prevNet, render: r => (r.prevNet ? <span className="text-zinc-500">{money(r.prevNet)}</span> : dash), total: rs => money(sum(rs, r => r.prevNet)) },
    { id: 'net', label: `Прибыль ${year}`, num: true, value: r => r.net, render: r => (r.net ? <Signed n={r.net} bold /> : dash), total: rs => <Signed n={sum(rs, r => r.net)} bold /> },
    { id: 'gNet', label: 'Рост', num: true, value: r => (r.prevNet ? (r.net - r.prevNet) / Math.abs(r.prevNet) : 0), render: r => <Growth now={r.net} prev={r.prevNet} />, total: rs => <Growth now={sum(rs, r => r.net)} prev={sum(rs, r => r.prevNet)} /> },
  ];

  const expTotal = sum(more.expenses, e => e.total);
  const expenseCols: Col<ExpenseRow>[] = [
    { id: 'label', label: 'Статья расхода', value: r => r.label, render: r => <span className="font-medium text-zinc-900">{r.label}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'count', label: 'Записей', num: true, value: r => r.count, render: r => int(r.count), total: rs => int(sum(rs, r => r.count)) },
    { id: 'months', label: 'Месяцев', num: true, value: r => r.months, render: r => int(r.months) },
    { id: 'avg', label: 'В среднем', num: true, value: r => r.total / r.count, render: r => money(r.total / r.count) },
    { id: 'total', label: 'Сумма', num: true, value: r => r.total, render: r => <span className="font-semibold text-red-600">−{money(r.total)}</span>, total: rs => <span className="text-red-600">−{money(sum(rs, r => r.total))}</span> },
    { id: 'share', label: 'Доля', num: true, value: r => r.total, render: r => <Share part={r.total} whole={expTotal} />, width: 'w-32' },
  ];

  const extraTotal = sum(more.extras, e => e.total);
  const extraCols: Col<ExtraRow>[] = [
    { id: 'label', label: 'Источник', value: r => r.label, render: r => <span className="font-medium text-zinc-900">{r.label}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'count', label: 'Записей', num: true, value: r => r.count, render: r => int(r.count), total: rs => int(sum(rs, r => r.count)) },
    { id: 'months', label: 'Месяцев', num: true, value: r => r.months, render: r => int(r.months) },
    { id: 'total', label: 'Сумма', num: true, value: r => r.total, render: r => <Signed n={r.total} bold />, total: rs => <Signed n={sum(rs, r => r.total)} bold /> },
    { id: 'share', label: 'Доля', num: true, value: r => r.total, render: r => <Share part={r.total} whole={extraTotal} />, width: 'w-32' },
  ];

  const debts = more.debts ?? [];
  const debtTotal = sum(debts, d => d.due);
  const ageCell = (n: number, tone: string) => (n > 0.004 ? <span className={tone}>{money(n)}</span> : dash);
  const debtCols: Col<DebtRow>[] = [
    { id: 'code', label: 'Код', value: r => r.code, render: r => <span className="font-semibold text-zinc-900">{r.code}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'name', label: 'Клиент', value: r => r.name, render: r => <span className="text-zinc-600">{r.name || '—'}</span> },
    { id: 'count', label: 'Счетов', num: true, value: r => r.count, render: r => int(r.count), total: rs => int(sum(rs, r => r.count)) },
    { id: 'b7', label: 'до 7 дн.', num: true, value: r => r.b7, render: r => ageCell(r.b7, 'text-zinc-700'), total: rs => money(sum(rs, r => r.b7)) },
    { id: 'b14', label: '7–14 дн.', num: true, value: r => r.b14, render: r => ageCell(r.b14, 'text-amber-700'), total: rs => money(sum(rs, r => r.b14)) },
    { id: 'b30', label: '14–30 дн.', num: true, value: r => r.b30, render: r => ageCell(r.b30, 'text-orange-600'), total: rs => money(sum(rs, r => r.b30)) },
    { id: 'bOld', label: '30+ дн.', num: true, value: r => r.bOld, render: r => ageCell(r.bOld, 'font-medium text-red-600'), total: rs => money(sum(rs, r => r.bOld)) },
    { id: 'days', label: 'Самый старый', num: true, value: r => r.days, render: r => <Chip tone={r.days >= 30 ? 'red' : r.days >= 14 ? 'amber' : 'gray'}>{r.days} дн.</Chip> },
    { id: 'due', label: 'Всего долг', num: true, value: r => r.due, render: r => <span className="font-semibold text-red-600">{money(r.due)}</span>, total: rs => <span className="text-red-600">{money(sum(rs, r => r.due))}</span> },
  ];

  const clientRevenue = sum(clients, c => c.revenue);
  const clientCols: Col<StatClient>[] = [
    { id: 'code', label: 'Код', value: r => r.code, render: r => <span className="font-semibold text-zinc-900">{r.code}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'name', label: 'Клиент', value: r => r.name, render: r => <span className="text-zinc-600">{r.name || '—'}</span> },
    { id: 'count', label: 'Счетов', num: true, value: r => r.count, render: r => int(r.count), total: rs => int(sum(rs, r => r.count)) },
    { id: 'revenue', label: 'Оборот', num: true, value: r => r.revenue, render: r => money(r.revenue), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'cost', label: 'Закупка', num: true, value: r => r.cost, render: r => money(r.cost), total: rs => money(sum(rs, r => r.cost)) },
    { id: 'profit', label: 'Прибыль', num: true, value: r => r.profit, render: r => <Signed n={r.profit} bold />, total: rs => <Signed n={sum(rs, r => r.profit)} bold /> },
    { id: 'margin', label: 'Маржа', num: true, value: r => margin(r.profit, r.revenue), render: r => pctText(margin(r.profit, r.revenue)), total: rs => pctText(margin(sum(rs, r => r.profit), sum(rs, r => r.revenue))) },
    { id: 'avg', label: 'Средний чек', num: true, value: r => (r.count ? r.revenue / r.count : 0), render: r => money(r.count ? r.revenue / r.count : 0), total: rs => { const n = sum(rs, r => r.count); return money(n ? sum(rs, r => r.revenue) / n : 0); } },
    { id: 'share', label: 'Доля оборота', num: true, value: r => r.revenue, render: r => <Share part={r.revenue} whole={clientRevenue} />, width: 'w-32' },
  ];

  const retention = status === 'all' ? more.retention : more.retention.filter(r => r.status === status);
  const retCount = (s: RetentionRow['status']) => more.retention.filter(r => r.status === s).length;
  const retentionCols: Col<RetentionRow>[] = [
    { id: 'code', label: 'Код', value: r => r.code, render: r => <span className="font-semibold text-zinc-900">{r.code}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'name', label: 'Клиент', value: r => r.name, render: r => <span className="text-zinc-600">{r.name || '—'}</span> },
    { id: 'status', label: 'Статус', value: r => r.status, render: r => (r.status === 'new' ? <Chip tone="blue">Новый</Chip> : r.status === 'lost' ? <Chip tone="red">Ушёл</Chip> : <Chip tone="green">Активный</Chip>) },
    { id: 'first', label: 'Первая покупка', num: true, value: r => r.first, render: r => <span className="text-zinc-500">{dmy(r.first)}</span> },
    { id: 'last', label: 'Последняя покупка', num: true, value: r => r.last, render: r => dmy(r.last) },
    { id: 'days', label: 'Дней назад', num: true, value: r => r.days, render: r => <span className={r.days > 90 ? 'font-medium text-red-600' : 'text-zinc-500'}>{int(r.days)}</span> },
    { id: 'count', label: `Счетов ${year}`, num: true, value: r => r.count, render: r => (r.count ? int(r.count) : dash), total: rs => int(sum(rs, r => r.count)) },
    { id: 'revenue', label: `Оборот ${year}`, num: true, value: r => r.revenue, render: r => (r.revenue ? money(r.revenue) : dash), total: rs => money(sum(rs, r => r.revenue)) },
  ];

  const countries = more.countries ?? [];
  const countryRevenue = sum(countries, c => c.revenue);
  const countryLabel = (code: string) => (code ? `${countryFlag(code)} ${countryName(code)}` : 'Не указана');
  const countryCols: Col<CountryRow>[] = [
    { id: 'code', label: 'Страна', value: r => countryLabel(r.code), render: r => <span className="font-medium text-zinc-900">{countryLabel(r.code)}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'clients', label: 'Клиентов', num: true, value: r => r.clients, render: r => int(r.clients), total: rs => int(sum(rs, r => r.clients)) },
    { id: 'count', label: 'Счетов', num: true, value: r => r.count, render: r => int(r.count), total: rs => int(sum(rs, r => r.count)) },
    { id: 'revenue', label: 'Оборот', num: true, value: r => r.revenue, render: r => money(r.revenue), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'profit', label: 'Прибыль', num: true, value: r => r.profit, render: r => <Signed n={r.profit} bold />, total: rs => <Signed n={sum(rs, r => r.profit)} bold /> },
    { id: 'margin', label: 'Маржа', num: true, value: r => margin(r.profit, r.revenue), render: r => pctText(margin(r.profit, r.revenue)), total: rs => pctText(margin(sum(rs, r => r.profit), sum(rs, r => r.revenue))) },
    { id: 'share', label: 'Доля оборота', num: true, value: r => r.revenue, render: r => <Share part={r.revenue} whole={countryRevenue} />, width: 'w-32' },
  ];

  const productRevenue = sum(products, p => p.revenue);
  const productCols: Col<StatProduct>[] = [
    { id: 'article', label: 'Артикул', value: r => r.article, render: r => <span className="font-semibold text-zinc-900">{r.article}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'brand', label: 'Бренд', value: r => r.brand, render: r => <span className="text-zinc-600">{r.brand || '—'}</span> },
    { id: 'qty', label: 'Кол-во', num: true, value: r => r.qty, render: r => int(r.qty), total: rs => int(sum(rs, r => r.qty)) },
    { id: 'revenue', label: 'Оборот', num: true, value: r => r.revenue, render: r => money(r.revenue), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'cost', label: 'Закупка', num: true, value: r => r.cost, render: r => money(r.cost), total: rs => money(sum(rs, r => r.cost)) },
    { id: 'profit', label: 'Прибыль', num: true, value: r => r.profit, render: r => <Signed n={r.profit} bold />, total: rs => <Signed n={sum(rs, r => r.profit)} bold /> },
    { id: 'margin', label: 'Маржа', num: true, value: r => margin(r.profit, r.revenue), render: r => pctText(margin(r.profit, r.revenue)), total: rs => pctText(margin(sum(rs, r => r.profit), sum(rs, r => r.revenue))) },
    { id: 'share', label: 'Доля оборота', num: true, value: r => r.revenue, render: r => <Share part={r.revenue} whole={productRevenue} />, width: 'w-32' },
  ];

  const brandRevenue = sum(more.brands, b => b.revenue);
  const brandCols: Col<BrandRow>[] = [
    { id: 'brand', label: 'Бренд', value: r => r.brand, render: r => <span className="font-semibold text-zinc-900">{r.brand}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'articles', label: 'Артикулов', num: true, value: r => r.articles, render: r => int(r.articles), total: rs => int(sum(rs, r => r.articles)) },
    { id: 'qty', label: 'Кол-во', num: true, value: r => r.qty, render: r => int(r.qty), total: rs => int(sum(rs, r => r.qty)) },
    { id: 'revenue', label: 'Оборот', num: true, value: r => r.revenue, render: r => money(r.revenue), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'cost', label: 'Закупка', num: true, value: r => r.cost, render: r => money(r.cost), total: rs => money(sum(rs, r => r.cost)) },
    { id: 'profit', label: 'Прибыль', num: true, value: r => r.profit, render: r => <Signed n={r.profit} bold />, total: rs => <Signed n={sum(rs, r => r.profit)} bold /> },
    { id: 'margin', label: 'Маржа', num: true, value: r => margin(r.profit, r.revenue), render: r => pctText(margin(r.profit, r.revenue)), total: rs => pctText(margin(sum(rs, r => r.profit), sum(rs, r => r.revenue))) },
    { id: 'share', label: 'Доля оборота', num: true, value: r => r.revenue, render: r => <Share part={r.revenue} whole={brandRevenue} />, width: 'w-32' },
  ];

  // Margin ranking only for articles sold for a noticeable amount (one-off small lines skew it).
  const marginMin = 500;
  const marginRows = more.margins.filter(m => m.revenue >= marginMin);
  const marginCols: Col<MarginRow>[] = [
    { id: 'article', label: 'Артикул', value: r => r.article, render: r => <span className="font-semibold text-zinc-900">{r.article}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'brand', label: 'Бренд', value: r => r.brand, render: r => <span className="text-zinc-600">{r.brand || '—'}</span> },
    { id: 'qty', label: 'Кол-во', num: true, value: r => r.qty, render: r => int(r.qty), total: rs => int(sum(rs, r => r.qty)) },
    { id: 'revenue', label: 'Оборот', num: true, value: r => r.revenue, render: r => money(r.revenue), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'profit', label: 'Прибыль', num: true, value: r => r.profit, render: r => <Signed n={r.profit} />, total: rs => <Signed n={sum(rs, r => r.profit)} /> },
    { id: 'margin', label: 'Маржа', num: true, value: r => r.margin, render: r => <Chip tone={r.margin < 3 ? 'red' : r.margin < 8 ? 'amber' : 'green'}>{pctText(r.margin)}</Chip>, total: rs => pctText(margin(sum(rs, r => r.profit), sum(rs, r => r.revenue))) },
  ];

  const staleCols: Col<StaleRow>[] = [
    { id: 'article', label: 'Артикул', value: r => r.article, render: r => <span className="font-semibold text-zinc-900">{r.article}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'brand', label: 'Бренд', value: r => r.brand, render: r => <span className="text-zinc-600">{r.brand || '—'}</span> },
    { id: 'last', label: 'Последняя продажа', num: true, value: r => r.last, render: r => dmy(r.last) },
    { id: 'days', label: 'Дней без продаж', num: true, value: r => r.days, render: r => <Chip tone={r.days > 180 ? 'red' : 'amber'}>{int(r.days)} дн.</Chip> },
    { id: 'qty', label: 'Продано всего', num: true, value: r => r.qty, render: r => int(r.qty), total: rs => int(sum(rs, r => r.qty)) },
    { id: 'revenue', label: 'Оборот всего', num: true, value: r => r.revenue, render: r => money(r.revenue), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'profit', label: 'Прибыль всего', num: true, value: r => r.profit, render: r => <Signed n={r.profit} />, total: rs => <Signed n={sum(rs, r => r.profit)} /> },
  ];

  const supplierRevenue = sum(suppliers, s => s.revenue);
  const supplierCols: Col<StatSupplier>[] = [
    { id: 'name', label: 'Поставщик', value: r => r.name, render: r => <span className="font-semibold text-zinc-900">{r.name}</span>, total: rs => `Итого · ${rs.length}` },
    { id: 'lines', label: 'Позиций', num: true, value: r => r.lines, render: r => int(r.lines), total: rs => int(sum(rs, r => r.lines)) },
    { id: 'revenue', label: 'Оборот', num: true, value: r => r.revenue, render: r => money(r.revenue), total: rs => money(sum(rs, r => r.revenue)) },
    { id: 'cost', label: 'Закупка', num: true, value: r => r.cost, render: r => money(r.cost), total: rs => money(sum(rs, r => r.cost)) },
    { id: 'profit', label: 'Прибыль', num: true, value: r => r.profit, render: r => <Signed n={r.profit} bold />, total: rs => <Signed n={sum(rs, r => r.profit)} bold /> },
    { id: 'margin', label: 'Маржа', num: true, value: r => margin(r.profit, r.revenue), render: r => pctText(margin(r.profit, r.revenue)), total: rs => pctText(margin(sum(rs, r => r.profit), sum(rs, r => r.revenue))) },
    { id: 'share', label: 'Доля оборота', num: true, value: r => r.revenue, render: r => <Share part={r.revenue} whole={supplierRevenue} />, width: 'w-32' },
  ];

  const reqs = more.requests ?? [];
  const reqCreated = sum(reqs, r => r.created), reqWon = sum(reqs, r => r.won), reqLost = sum(reqs, r => r.lost);
  const conv = (won: number, all: number) => (all > 0 ? pctText(won / all * 100) : '—');
  const requestCols: Col<RequestMonthRow>[] = [
    { id: 'label', label: 'Месяц', value: r => r.key, render: r => <span className="font-medium text-zinc-900">{r.label}</span>, total: () => `Итого ${year}` },
    { id: 'created', label: 'Запросов', num: true, value: r => r.created, render: r => int(r.created), total: rs => int(sum(rs, r => r.created)) },
    { id: 'won', label: 'Стали счётом', num: true, value: r => r.won, render: r => <span className="text-emerald-700">{int(r.won)}</span>, total: rs => int(sum(rs, r => r.won)) },
    { id: 'lost', label: 'Отказ', num: true, value: r => r.lost, render: r => (r.lost ? <span className="text-red-600">{int(r.lost)}</span> : dash), total: rs => int(sum(rs, r => r.lost)) },
    { id: 'open', label: 'В работе', num: true, value: r => r.open, render: r => (r.open ? int(r.open) : dash), total: rs => int(sum(rs, r => r.open)) },
    { id: 'conv', label: 'Конверсия', num: true, value: r => (r.created ? r.won / r.created : 0), render: r => <span className="font-semibold">{conv(r.won, r.created)}</span>, total: rs => conv(sum(rs, r => r.won), sum(rs, r => r.created)) },
  ];

  const needsSearch: Tab[] = ['clients', 'products', 'suppliers', 'retention', 'brands', 'margin', 'stale', 'debts', 'expenses'];
  const loadingExtra = extraLoading && (tab === 'debts' || tab === 'countries' || tab === 'requests');

  return (
    <div className="mx-6 mt-2 overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
      <div className="border-b border-zinc-100 px-4 pb-3 pt-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-[10px] bg-black/[0.05] p-[3px]">
            {GROUPS.map(g => (
              <button key={g.id} onClick={() => pickGroup(g.id)}
                className={`rounded-[8px] px-3.5 py-1.5 text-[13px] font-medium transition-all ${group === g.id ? 'bg-white text-zinc-900 shadow-[0_1px_3px_rgb(0_0_0_/_0.1),0_0_0_0.5px_rgb(0_0_0_/_0.04)]' : 'text-zinc-500 hover:text-zinc-800'}`}>
                {g.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-zinc-400">{`за ${year} год · ${cur}`}</span>
          {needsSearch.includes(tab) && (
            <label className="ml-auto flex items-center gap-1.5 rounded-[10px] bg-black/[0.05] px-3 py-2 focus-within:bg-white focus-within:ring-4 focus-within:ring-accent-500/15">
              <Search size={13} className="text-zinc-400" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Поиск"
                className="w-40 bg-transparent text-xs outline-none !shadow-none placeholder:text-zinc-400" />
            </label>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {GROUPS.find(g => g.id === group)!.tabs.map(t => (
            <button key={t.id} onClick={() => pickTab(t.id)}
              className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-colors ${tab === t.id ? 'bg-zinc-900 text-white' : 'bg-black/[0.04] text-zinc-600 hover:bg-black/[0.07]'}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {loadingExtra ? (
        <div className="flex items-center justify-center py-16"><div className="h-5 w-5 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-500" /></div>
      ) : <>
      <div className="grid gap-4 border-b border-zinc-100 p-4 md:grid-cols-2">
        {tab === 'months' && <>
          <MonthBars title="Продажи по месяцам" items={months.map(m => ({ label: monthName(m.key), value: m.revenue }))} />
          <MonthBars title="Чистая прибыль по месяцам" items={months.map(m => ({ label: monthName(m.key), value: m.net }))} tone="green" />
        </>}
        {tab === 'yoy' && <>
          <PairBars title={`Продажи: ${year - 1} и ${year}`} prevLabel={String(year - 1)} curLabel={String(year)} items={more.yoy.map(r => ({ label: MONTHS_RU[r.month], prev: r.prevRevenue, cur: r.revenue }))} />
          <PairBars title={`Чистая прибыль: ${year - 1} и ${year}`} prevLabel={String(year - 1)} curLabel={String(year)} items={more.yoy.map(r => ({ label: MONTHS_RU[r.month], prev: r.prevNet, cur: r.net }))} tone="green" />
        </>}
        {tab === 'expenses' && <>
          <RankChart title="Топ-10 статей расходов" items={more.expenses.map(e => ({ label: e.label, value: e.total }))} tone="red" />
          <MonthBars title="Расходы по месяцам" items={more.expenseMonths.map(m => ({ label: monthName(m.key), value: m.value }))} tone="red" />
        </>}
        {tab === 'extra' && <>
          <RankChart title="Откуда дополнительная прибыль" items={more.extras.map(e => ({ label: e.label, value: e.total }))} tone="green" />
          <MonthBars title="Доп. прибыль по месяцам" items={more.extraMonths.map(m => ({ label: monthName(m.key), value: m.value }))} tone="green" />
        </>}
        {tab === 'debts' && <>
          <MonthBars title="Долг по срокам" items={[
            { label: 'до 7 дн.', value: sum(debts, d => d.b7) }, { label: '7–14 дн.', value: sum(debts, d => d.b14) },
            { label: '14–30 дн.', value: sum(debts, d => d.b30) }, { label: '30+ дн.', value: sum(debts, d => d.bOld) },
          ]} tone="red" />
          <RankChart title="Топ-10 должников" items={debts.map(d => ({ label: d.code, sub: d.name, value: d.due }))} tone="red" />
        </>}
        {tab === 'clients' && <>
          <RankChart title="Топ-10 клиентов по обороту" items={clients.map(c => ({ label: c.code, sub: c.name, value: c.revenue }))} />
          <RankChart title="Топ-10 клиентов по прибыли" items={clients.map(c => ({ label: c.code, sub: c.name, value: c.profit }))} tone="green" />
        </>}
        {tab === 'retention' && <>
          <RankChart title={`Новые клиенты ${year} — по обороту`} items={more.retention.filter(r => r.status === 'new').map(r => ({ label: r.code, sub: r.name, value: r.revenue }))} />
          <RankChart title="Давно не покупали — дней без покупок" items={more.retention.filter(r => r.status === 'lost').map(r => ({ label: r.code, sub: r.name, value: r.days }))} tone="red" format={n => `${int(n)} дн.`} noShare />
        </>}
        {tab === 'countries' && <>
          <RankChart title="Оборот по странам" items={countries.map(c => ({ label: countryLabel(c.code), value: c.revenue }))} />
          <RankChart title="Прибыль по странам" items={countries.map(c => ({ label: countryLabel(c.code), value: c.profit }))} tone="green" />
        </>}
        {tab === 'products' && <>
          <RankChart title="Топ-10 артикулов по обороту" items={products.map(p => ({ label: p.article, sub: p.brand, value: p.revenue }))} />
          <RankChart title="Топ-10 артикулов по прибыли" items={products.map(p => ({ label: p.article, sub: p.brand, value: p.profit }))} tone="green" />
        </>}
        {tab === 'brands' && <>
          <RankChart title="Топ-10 брендов по обороту" items={more.brands.map(b => ({ label: b.brand, value: b.revenue }))} />
          <RankChart title="Топ-10 брендов по прибыли" items={more.brands.map(b => ({ label: b.brand, value: b.profit }))} tone="green" />
        </>}
        {tab === 'margin' && <>
          <RankChart title="Самая высокая маржа" items={marginRows.map(m => ({ label: m.article, sub: m.brand, value: m.margin }))} tone="green" format={pctText} noShare />
          <RankChart title="Самая низкая маржа" items={marginRows.map(m => ({ label: m.article, sub: m.brand, value: -m.margin }))} tone="red" format={n => pctText(-n)} noShare abs />
        </>}
        {tab === 'stale' && <>
          <RankChart title="Продавались больше всех — сейчас стоят" items={more.stale.map(s => ({ label: s.article, sub: s.brand, value: s.revenue }))} tone="red" />
          <RankChart title="Дольше всех без продаж" items={more.stale.map(s => ({ label: s.article, sub: s.brand, value: s.days }))} tone="red" format={n => `${int(n)} дн.`} noShare />
        </>}
        {tab === 'suppliers' && <>
          <RankChart title="Топ-10 поставщиков по обороту" items={suppliers.map(x => ({ label: x.name, value: x.revenue }))} />
          <RankChart title="Топ-10 поставщиков по прибыли" items={suppliers.map(x => ({ label: x.name, value: x.profit }))} tone="green" />
        </>}
        {tab === 'requests' && <>
          <MonthBars title="Запросов по месяцам" items={reqs.map(r => ({ label: monthName(r.key), value: r.created }))} plain />
          <RankChart title="Почему отказались" items={more.reasons.map(r => ({ label: r.reason, value: r.count }))} tone="red" format={int} />
        </>}
      </div>

      {tab === 'yoy' && <div className="border-b border-zinc-100 p-4"><Kpis items={[
        { label: `Продажи ${year - 1}`, value: int(sum(more.yoy, r => r.prevRevenue)) },
        { label: `Продажи ${year}`, value: int(sum(more.yoy, r => r.revenue)), sub: <Growth now={sum(more.yoy, r => r.revenue)} prev={sum(more.yoy, r => r.prevRevenue)} /> },
        { label: `Прибыль ${year - 1}`, value: int(sum(more.yoy, r => r.prevNet)) },
        { label: `Прибыль ${year}`, value: int(sum(more.yoy, r => r.net)), sub: <Growth now={sum(more.yoy, r => r.net)} prev={sum(more.yoy, r => r.prevNet)} /> },
      ]} /></div>}
      {tab === 'debts' && <div className="border-b border-zinc-100 p-4"><Kpis items={[
        { label: 'Должны всего', value: <span className="text-red-600">{int(debtTotal)}</span>, sub: cur },
        { label: 'Должников', value: debts.length },
        { label: 'Неоплаченных счетов', value: sum(debts, d => d.count) },
        { label: 'Старше 30 дней', value: <span className="text-red-600">{int(sum(debts, d => d.bOld))}</span>, sub: `${debts.filter(d => d.bOld > 0).length} клиентов` },
      ]} /></div>}
      {tab === 'retention' && <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 px-4 py-3">
        <div className="flex rounded-[10px] bg-black/[0.05] p-[3px]">
          {([['all', 'Все', more.retention.length], ['new', 'Новые', retCount('new')], ['active', 'Активные', retCount('active')], ['lost', 'Ушедшие', retCount('lost')]] as const).map(([id, label, n]) => (
            <button key={id} onClick={() => setStatus(id)}
              className={`rounded-[8px] px-3 py-1 text-[12.5px] font-medium transition-all ${status === id ? 'bg-white text-zinc-900 shadow-[0_1px_3px_rgb(0_0_0_/_0.1)]' : 'text-zinc-500 hover:text-zinc-800'}`}>
              {label} <span className="text-zinc-400 tabular-nums">{n}</span>
            </button>
          ))}
        </div>
        <span className="text-[11.5px] text-zinc-400">«Ушёл» — не покупал больше 90 дней</span>
      </div>}
      {tab === 'requests' && <div className="border-b border-zinc-100 p-4"><Kpis items={[
        { label: `Запросов за ${year}`, value: int(reqCreated) },
        { label: 'Стали счётом', value: <span className="text-emerald-700">{int(reqWon)}</span> },
        { label: 'Отказ', value: <span className="text-red-600">{int(reqLost)}</span> },
        { label: 'Конверсия', value: conv(reqWon, reqCreated) },
      ]} /></div>}
      {tab === 'margin' && <div className="border-b border-zinc-100 px-4 py-2.5 text-[11.5px] text-zinc-400">Только артикулы с оборотом от {int(marginMin)} {cur} за год — разовые мелкие продажи не искажают рейтинг</div>}
      {tab === 'stale' && <div className="border-b border-zinc-100 px-4 py-2.5 text-[11.5px] text-zinc-400">Артикулы, которые продавались в {year - 1}–{year}, но не продавались последние 90 дней</div>}

      {tab === 'months' && <StatTable rows={[...months].reverse()} cols={monthCols} q="" sort={sort} setSort={setSort} rowKey={r => r.key} />}
      {tab === 'yoy' && <StatTable rows={more.yoy} cols={yoyCols} q="" sort={sort} setSort={setSort} rowKey={r => r.key} />}
      {tab === 'expenses' && <StatTable rows={more.expenses} cols={expenseCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="total" text={r => r.label} />}
      {tab === 'extra' && <StatTable rows={more.extras} cols={extraCols} q="" sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="total" />}
      {tab === 'debts' && (more.debts ? <StatTable rows={debts} cols={debtCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="due" text={r => `${r.code} ${r.name}`} empty="Долгов нет — все счета оплачены" /> : <NoData />)}
      {tab === 'clients' && <StatTable rows={clients} cols={clientCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.code} defaultSort="revenue" text={r => `${r.code} ${r.name}`} />}
      {tab === 'retention' && <StatTable rows={retention} cols={retentionCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="revenue" text={r => `${r.code} ${r.name}`} />}
      {tab === 'countries' && (more.countries ? <StatTable rows={countries} cols={countryCols} q="" sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="revenue" /> : <NoData />)}
      {tab === 'products' && <StatTable rows={products} cols={productCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="revenue" text={r => `${r.article} ${r.brand}`} />}
      {tab === 'brands' && <StatTable rows={more.brands} cols={brandCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="revenue" text={r => r.brand} />}
      {tab === 'margin' && <StatTable rows={marginRows} cols={marginCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="margin" defaultAsc text={r => `${r.article} ${r.brand}`} />}
      {tab === 'stale' && <StatTable rows={more.stale} cols={staleCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="revenue" text={r => `${r.article} ${r.brand}`} empty="Таких артикулов нет" />}
      {tab === 'suppliers' && <StatTable rows={suppliers} cols={supplierCols} q={q} sort={sort} setSort={setSort} rowKey={r => r.key} defaultSort="revenue" text={r => r.name} />}
      {tab === 'requests' && (more.requests ? <StatTable rows={[...reqs].reverse()} cols={requestCols} q="" sort={sort} setSort={setSort} rowKey={r => r.key} /> : <NoData />)}
      </>}
    </div>
  );
}

function NoData() {
  return <div className="px-4 py-8 text-center text-xs text-zinc-400">Не удалось загрузить данные — обновите страницу</div>;
}

function StatTable<T>({ rows, cols, q, sort, setSort, rowKey, defaultSort, defaultAsc, text, empty }: {
  rows: T[]; cols: Col<T>[]; q: string;
  sort: { id: string; desc: boolean } | null; setSort: (s: { id: string; desc: boolean } | null) => void;
  rowKey: (r: T) => string; defaultSort?: string; defaultAsc?: boolean; text?: (r: T) => string; empty?: string;
}) {
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = needle && text ? rows.filter(r => text(r).toLowerCase().includes(needle)) : rows;
    const s = sort ?? (defaultSort ? { id: defaultSort, desc: !defaultAsc } : null);
    const col = s && cols.find(c => c.id === s.id);
    if (s && col) {
      list = [...list].sort((a, b) => {
        const va = col.value(a), vb = col.value(b);
        const d = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'ru');
        return s.desc ? -d : d;
      });
    }
    return list;
  }, [rows, cols, q, sort, defaultSort, defaultAsc, text]);

  const active = sort ?? (defaultSort ? { id: defaultSort, desc: !defaultAsc } : null);
  const LIMIT = 200;

  function clickHead(id: string) {
    if (active?.id === id) setSort({ id, desc: !active.desc });
    else setSort({ id, desc: true });
  }

  if (rows.length === 0) return <div className="px-4 py-8 text-center text-xs text-zinc-400">{empty ?? 'Нет данных за этот год'}</div>;

  return (
    <div className="max-h-[70vh] overflow-auto">
      <table className="w-full border-collapse text-[12.5px] tabular-nums">
        <thead className="sticky top-0 z-[2] bg-white">
          <tr className="border-b border-zinc-200">
            <th className="w-8 px-2 py-2 text-right text-[11px] font-medium text-zinc-400">#</th>
            {cols.map(c => (
              <th key={c.id} onClick={() => clickHead(c.id)}
                className={`cursor-pointer select-none whitespace-nowrap px-3 py-2 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 ${c.num ? 'text-right' : 'text-left'} ${c.width ?? ''}`}>
                <span className={`inline-flex items-center gap-0.5 ${c.num ? 'flex-row-reverse' : ''}`}>
                  {c.label}
                  {active?.id === c.id && (active.desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.slice(0, LIMIT).map((r, i) => (
            <tr key={rowKey(r)} className="border-b border-zinc-100 hover:bg-zinc-50">
              <td className="px-2 py-2 text-right text-[11px] text-zinc-400">{i + 1}</td>
              {cols.map(c => (
                <td key={c.id} className={`whitespace-nowrap px-3 py-2 text-zinc-700 ${c.num ? 'text-right' : 'text-left'}`}>
                  {c.render ? c.render(r) : String(c.value(r))}
                </td>
              ))}
            </tr>
          ))}
          {shown.length === 0 && (
            <tr><td colSpan={cols.length + 1} className="px-4 py-6 text-center text-xs text-zinc-400">Ничего не найдено</td></tr>
          )}
          {shown.length > LIMIT && (
            <tr><td colSpan={cols.length + 1} className="px-4 py-2 text-center text-[11px] text-zinc-400">Показаны первые {LIMIT} из {shown.length} — уточните поиск</td></tr>
          )}
        </tbody>
        {shown.length > 0 && (
          <tfoot className="sticky bottom-0 z-[2] bg-zinc-50">
            <tr className="border-t border-zinc-200">
              <td />
              {cols.map(c => (
                <td key={c.id} className={`whitespace-nowrap px-3 py-2 font-semibold text-zinc-900 ${c.num ? 'text-right' : 'text-left'}`}>
                  {c.total ? c.total(shown) : null}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

const MONTHS_RU = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

const short = (n: number) => {
  const a = Math.abs(n);
  const t = a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'k' : a.toFixed(0);
  return (n < 0 ? '−' : '') + t;
};

type Tone = 'green' | 'red';
const BAR = {
  base: { top: 'bg-zinc-800', rest: 'bg-zinc-300', line: 'bg-zinc-500' },
  green: { top: 'bg-emerald-600', rest: 'bg-emerald-300', line: 'bg-emerald-400' },
  red: { top: 'bg-red-500', rest: 'bg-red-200', line: 'bg-red-300' },
};

/** Vertical bars, one per month (or bucket). */
function MonthBars({ title, items, tone, plain }: { title: string; items: { label: string; value: number }[]; tone?: Tone; plain?: boolean }) {
  const max = Math.max(...items.map(i => Math.abs(i.value)), 1);
  const best = items.reduce((b, i) => (i.value > b ? i.value : b), -Infinity);
  const c = BAR[tone ?? 'base'];
  return (
    <div className="rounded-[14px] bg-zinc-50 p-4">
      <div className="mb-3 text-xs font-semibold text-zinc-700">{title}</div>
      {items.length === 0 ? <div className="flex h-40 items-center justify-center text-xs text-zinc-400">Нет данных</div> : (
        <div className="flex h-40 items-end gap-2">
          {items.map((i, idx) => {
            const h = Math.max(2, Math.abs(i.value) / max * 100);
            const color = i.value < 0 && tone !== 'red' ? 'bg-red-400' : !plain && i.value === best && i.value > 0 ? c.top : c.rest;
            return (
              <div key={i.label + idx} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${i.label}: ${i.value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}`}>
                <span className="mb-1 text-[10px] tabular-nums text-zinc-500">{i.value ? short(i.value) : ''}</span>
                <div className={`w-full max-w-[44px] rounded-t ${color}`} style={{ height: `${i.value ? h : 0}%` }} />
                <span className="mt-1 truncate text-[10px] tabular-nums text-zinc-400">{i.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Two bars per month: last year (light) and this year (dark). */
function PairBars({ title, items, prevLabel, curLabel, tone }: { title: string; items: { label: string; prev: number; cur: number }[]; prevLabel: string; curLabel: string; tone?: Tone }) {
  const max = Math.max(...items.flatMap(i => [Math.abs(i.prev), Math.abs(i.cur)]), 1);
  const c = BAR[tone ?? 'base'];
  return (
    <div className="rounded-[14px] bg-zinc-50 p-4">
      <div className="mb-3 flex items-center gap-3 text-xs font-semibold text-zinc-700">
        {title}
        <span className="ml-auto flex items-center gap-3 text-[10.5px] font-normal text-zinc-500">
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-zinc-300" />{prevLabel}</span>
          <span className="flex items-center gap-1"><span className={`h-2 w-2 rounded-sm ${c.top}`} />{curLabel}</span>
        </span>
      </div>
      {items.length === 0 ? <div className="flex h-40 items-center justify-center text-xs text-zinc-400">Нет данных</div> : (
        <div className="flex h-40 items-end gap-1.5">
          {items.map(i => (
            <div key={i.label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${i.label}: ${prevLabel} ${short(i.prev)} · ${curLabel} ${short(i.cur)}`}>
              <div className="flex h-full w-full items-end justify-center gap-[2px]">
                <div className={`w-1/2 max-w-[18px] rounded-t ${i.prev < 0 ? 'bg-red-200' : 'bg-zinc-300'}`} style={{ height: `${i.prev ? Math.max(2, Math.abs(i.prev) / max * 100) : 0}%` }} />
                <div className={`w-1/2 max-w-[18px] rounded-t ${i.cur < 0 ? 'bg-red-400' : c.top}`} style={{ height: `${i.cur ? Math.max(2, Math.abs(i.cur) / max * 100) : 0}%` }} />
              </div>
              <span className="mt-1 text-[10px] tabular-nums text-zinc-400">{i.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Horizontal ranking, top 10 by value. */
function RankChart({ title, items, tone, format = short, noShare, abs }: {
  title: string; items: { label: string; sub?: string; value: number }[]; tone?: Tone;
  format?: (n: number) => string; noShare?: boolean; abs?: boolean;
}) {
  const top = [...items].sort((a, b) => b.value - a.value).slice(0, 10);
  const max = Math.max(...top.map(i => Math.abs(i.value)), 1);
  const total = items.reduce((s, i) => s + Math.max(0, i.value), 0);
  const c = BAR[tone ?? 'base'];
  return (
    <div className="rounded-[14px] bg-zinc-50 p-4">
      <div className="mb-2.5 text-xs font-semibold text-zinc-700">{title}</div>
      <div className="space-y-1.5">
        {top.map((i, idx) => {
          const w = abs ? (max > 0 ? (1 - (Math.abs(i.value) / max)) * 90 + 10 : 100) : Math.max(1, Math.abs(i.value) / max * 100);
          return (
            <div key={i.label + idx} className="flex items-center gap-2 text-[11.5px]">
              <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${idx < 3 ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-500'}`}>{idx + 1}</span>
              <div className="w-32 min-w-0 flex-shrink-0 truncate" title={i.sub ? `${i.label} · ${i.sub}` : i.label}>
                <span className="font-semibold text-zinc-800">{i.label}</span>
                {i.sub && <span className="ml-1 text-zinc-400">{i.sub}</span>}
              </div>
              <div className="relative h-4 flex-1 overflow-hidden rounded bg-zinc-100">
                <div className={`h-full rounded ${i.value < 0 && !abs ? 'bg-red-300' : c.line}`} style={{ width: `${w}%` }} />
              </div>
              <span className="w-16 flex-shrink-0 text-right font-semibold tabular-nums text-zinc-800">{format(i.value)}</span>
              {!noShare && <span className="w-10 flex-shrink-0 text-right tabular-nums text-zinc-400">{total > 0 && i.value > 0 ? (i.value / total * 100).toFixed(0) + '%' : ''}</span>}
            </div>
          );
        })}
        {top.length === 0 && <div className="py-4 text-center text-xs text-zinc-400">Нет данных</div>}
      </div>
    </div>
  );
}
