import { useEffect, useMemo, useState } from 'react';
import { LogOut, Store, RefreshCw, Check, Clock, Search } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { supplierLineCosts, type Account } from '../lib/auth';

// What a supplier sees after signing in: only their own order lines, delivered
// by the supplier_portal() database function (no clients, sale prices or profit).

interface PortalRow {
  item_id: string;
  order_no: string;
  order_date: string;
  currency: string;
  article: string;
  brand: string;
  description: string;
  quantity: number;
  uom: string;
  purchase_price: number;
  discount_mode: string;
  discount_percent: number;
  discount_fixed: number;
  vat: boolean;
  paid: boolean;
  delivered: boolean;
  sort_order: number;
}

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d: string) => (d ? new Date(d).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');

export default function SupplierPortal({ account, onLogout }: { account: Account; onLogout: () => void }) {
  const [rows, setRows] = useState<PortalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'unpaid' | 'paid'>('all');
  const [search, setSearch] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    const { data, error: e } = await supabase.rpc('supplier_portal');
    if (e) setError('Не удалось загрузить заказы. Попробуйте позже.');
    else setRows((data ?? []) as PortalRow[]);
    setLoading(false);
  }
  useEffect(() => { void load(); }, []);

  // Group lines into orders, with costs
  const orders = useMemo(() => {
    const costs = supplierLineCosts(rows);
    const map = new Map<string, { no: string; date: string; currency: string; lines: (PortalRow & { cost: number })[]; total: number; paid: boolean; delivered: boolean }>();
    rows.forEach((r, i) => {
      const key = r.order_no;
      const o = map.get(key) ?? { no: r.order_no, date: r.order_date, currency: r.currency, lines: [], total: 0, paid: true, delivered: r.delivered };
      o.lines.push({ ...r, cost: costs[i] });
      o.total += costs[i];
      o.paid = o.paid && r.paid;
      map.set(key, o);
    });
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [rows]);

  const totals = useMemo(() => {
    const byCur = (pick: (o: typeof orders[number]) => number) => {
      const m: Record<string, number> = {};
      orders.forEach(o => { m[o.currency] = (m[o.currency] ?? 0) + pick(o); });
      return Object.entries(m).filter(([, v]) => Math.abs(v) > 0.004).map(([c, v]) => `${fmt(v)} ${c}`).join(' · ') || '0.00';
    };
    return {
      count: orders.length,
      all: byCur(o => o.total),
      paid: byCur(o => o.lines.filter(l => l.paid).reduce((s, l) => s + l.cost, 0)),
      open: byCur(o => o.lines.filter(l => !l.paid).reduce((s, l) => s + l.cost, 0)),
      openCount: orders.filter(o => !o.paid).length,
    };
  }, [orders]);

  const q = search.trim().toLowerCase();
  const shown = orders
    .filter(o => filter === 'all' || (filter === 'paid' ? o.paid : !o.paid))
    .filter(o => !q || o.no.toLowerCase().includes(q) || o.lines.some(l => l.article.toLowerCase().includes(q) || l.description.toLowerCase().includes(q)));

  return (
    <div className="min-h-screen bg-slate-50 font-pro">
      <header className="sticky top-0 z-10 bg-white border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white flex-shrink-0"><Store size={18} /></div>
            <div className="min-w-0">
              <div className="text-base font-bold text-slate-900 truncate">{account.supplierName}</div>
              <div className="text-[11px] text-slate-400 truncate">Кабинет поставщика · {account.email}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button onClick={() => void load()} title="Обновить" className="p-2 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100"><RefreshCw size={16} /></button>
            <button onClick={onLogout} className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 border border-slate-200 px-3 py-2 rounded-xl hover:border-slate-400">
              <LogOut size={14} />Выйти
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card label="Заказов" value={String(totals.count)} />
          <Card label="Сумма заказов" value={totals.all} />
          <Card label="Оплачено" value={totals.paid} tone="green" />
          <Card label="К оплате" value={totals.open} hint={totals.openCount ? `${totals.openCount} неоплаченных заказов` : 'всё оплачено'} tone={totals.openCount ? 'red' : 'green'} />
        </div>

        <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
          <div className="relative flex-1 max-w-md">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Поиск по № заказа или артикулу..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-slate-900" />
          </div>
          <div className="flex p-1 rounded-xl bg-slate-200/60 self-start">
            {([['all', 'Все'], ['unpaid', 'К оплате'], ['paid', 'Оплачено']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setFilter(k)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${filter === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>{l}</button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center h-40"><div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-200 border-t-slate-900" /></div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-rose-200 px-5 py-6 text-center text-sm text-rose-600">{error}</div>
        ) : shown.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 px-5 py-12 text-center text-sm text-slate-400">
            {orders.length ? 'Ничего не найдено' : 'Пока нет заказов'}
          </div>
        ) : shown.map(o => (
          <section key={o.no} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <span className="text-sm font-bold text-slate-900">Заказ № {o.no}</span>
                <span className="text-xs text-slate-400 tabular-nums">{fmtDate(o.date)}</span>
              </div>
              <div className="flex items-center gap-2">
                {o.paid ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full"><Check size={11} />Оплачено</span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full"><Clock size={11} />К оплате</span>
                )}
                <span className="text-sm font-bold tabular-nums text-slate-900">{fmt(o.total)} <span className="text-[10px] font-medium text-slate-400">{o.currency}</span></span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" style={{ minWidth: 640 }}>
                <thead>
                  <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-2 text-left w-10">#</th>
                    <th className="px-4 py-2 text-left">Part Number</th>
                    <th className="px-4 py-2 text-left">Описание</th>
                    <th className="px-4 py-2 text-center w-20">Кол-во</th>
                    <th className="px-4 py-2 text-right w-28">Цена</th>
                    <th className="px-4 py-2 text-right w-32">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {o.lines.map((l, i) => (
                    <tr key={l.item_id} className={`border-t border-slate-100 ${i % 2 ? 'bg-slate-50/50' : ''}`}>
                      <td className="px-4 py-2 text-slate-400 tabular-nums">{i + 1}</td>
                      <td className="px-4 py-2 font-semibold text-slate-900" style={{ fontFamily: "'Golos Text', system-ui, sans-serif" }}>
                        {l.article}{l.brand && <span className="block text-[10px] font-normal text-slate-400" style={{ fontFamily: 'inherit' }}>{l.brand}</span>}
                      </td>
                      <td className="px-4 py-2 text-slate-600">{l.description}</td>
                      <td className="px-4 py-2 text-center tabular-nums text-slate-800">{l.quantity} <span className="text-[10px] text-slate-400">{l.uom}</span></td>
                      <td className="px-4 py-2 text-right tabular-nums text-slate-700">{fmt(l.purchase_price)}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-semibold text-slate-900">{fmt(l.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}

function Card({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'red' | 'green' }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 min-w-0">
      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`mt-1 text-base font-bold tabular-nums truncate ${tone === 'red' ? 'text-rose-600' : tone === 'green' ? 'text-emerald-700' : 'text-slate-900'}`}>{value}</div>
      {hint && <div className="text-[11px] text-slate-400 mt-0.5 truncate">{hint}</div>}
    </div>
  );
}
