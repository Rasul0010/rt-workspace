// Extra «Статистика» tables in Бухгалтерия: expenses, extra profit, debts, year over year,
// new / lost clients, countries, brands, margin, products that stopped selling, requests.
import { supabase } from './supabase';
import { calcProfit, itemCosts, profitMonthOf, type ProformaWithItems } from './profit';
import { invoiceDue } from './expenseLabels';
import type { ExtraProfit, MonthlyTotals } from './monthlyProfit';
import { monthNetProfit } from './monthlyProfit';

export interface ExpenseRow { key: string; label: string; count: number; total: number; months: number }
export interface ExtraRow { key: string; label: string; count: number; total: number; months: number }
export interface YoyRow { key: string; month: number; prevRevenue: number; revenue: number; prevNet: number; net: number }
export interface DebtRow { key: string; code: string; name: string; count: number; due: number; days: number; b7: number; b14: number; b30: number; bOld: number }
export interface RetentionRow { key: string; code: string; name: string; status: 'new' | 'lost' | 'active'; first: string; last: string; days: number; count: number; revenue: number; profit: number }
export interface CountryRow { key: string; code: string; clients: number; count: number; revenue: number; profit: number }
export interface BrandRow { key: string; brand: string; articles: number; qty: number; revenue: number; cost: number; profit: number }
export interface MarginRow { key: string; article: string; brand: string; qty: number; revenue: number; profit: number; margin: number }
export interface StaleRow { key: string; article: string; brand: string; last: string; days: number; qty: number; revenue: number; profit: number }
export interface RequestMonthRow { key: string; label: string; created: number; won: number; lost: number; open: number }
export interface ReasonRow { key: string; reason: string; count: number }

export interface StatsMore {
  expenses: ExpenseRow[];
  expenseMonths: { key: string; value: number }[];
  extras: ExtraRow[];
  extraMonths: { key: string; value: number }[];
  yoy: YoyRow[];
  debts: DebtRow[] | null;
  retention: RetentionRow[];
  countries: CountryRow[] | null;
  brands: BrandRow[];
  margins: MarginRow[];
  stale: StaleRow[];
  requests: RequestMonthRow[] | null;
  reasons: ReasonRow[];
}

/** Rows read only for the extra tables (loaded when «Статистика» opens). */
export interface StatsExtraData {
  unpaid: { id: string; number: string | null; client_code: string | null; client: string | null; currency: string | null; total_amount: number | null; deposit_amount: number | null; paid: boolean | null; extra_delivery_label: string | null; confirmed_at: string | null; created_at: string }[];
  clients: { code: string; name: string; country: string }[];
  requests: { id: string; proforma_id: string | null; comment: string | null; archived: boolean; created_at: string }[];
  ok: { unpaid: boolean; clients: boolean; requests: boolean };
}

export async function fetchStatsExtra(owner: string): Promise<StatsExtraData> {
  const [u, c, r] = await Promise.all([
    supabase.from('proformas')
      .select('id,number,client_code,client,currency,total_amount,deposit_amount,paid,extra_delivery_label,confirmed_at,created_at')
      .eq('owner', owner).eq('confirmed', true).eq('paid', false).eq('trashed', false),
    supabase.from('clients').select('code,name,country').eq('owner', owner).limit(5000),
    supabase.from('requests').select('id,proforma_id,comment,archived,created_at').eq('owner', owner).limit(10000),
  ]);
  return {
    unpaid: (u.data as StatsExtraData['unpaid']) ?? [],
    clients: (c.data as StatsExtraData['clients']) ?? [],
    requests: (r.data as StatsExtraData['requests']) ?? [],
    ok: { unpaid: !u.error, clients: !c.error, requests: !r.error },
  };
}

const DAY = 86400000;
const dayDiff = (iso: string) => {
  if (!iso) return 0;
  const a = new Date(iso); a.setHours(0, 0, 0, 0);
  const b = new Date(); b.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / DAY));
};
const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ');
/** Same text with different case / spacing is one line («Аренда» = «аренда »). */
const groupKey = (s: string) => norm(s).toLowerCase();
const saleDate = (p: ProformaWithItems) => p.paid_at ?? p.confirmed_at ?? p.created_at;
/** A client who has not bought for this many days counts as «ушёл». */
export const LOST_AFTER_DAYS = 90;

/** Lines of a proforma with their share of the invoice total (discount, tax and delivery spread by price). */
function lines(p: ProformaWithItems) {
  const costs = itemCosts(p);
  const gross = p.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  const k = gross > 0 ? p.total_amount / gross : 0;
  return p.items.map((i, idx) => {
    const revenue = i.quantity * i.unit_price * k;
    const article = norm(i.article) || '—';
    const brand = norm(i.brand);
    return { article, brand, key: article.toUpperCase() + '|' + brand.toUpperCase(), qty: i.quantity, revenue, cost: costs[idx], profit: revenue - costs[idx] };
  });
}

function fromMarks(comment: string | null) {
  const m = / ⟦lost:([^⟧]*)⟧/.exec(comment ?? '');
  if (!m) return null;
  const i = m[1].indexOf('|');
  return { at: i < 0 ? m[1] : m[1].slice(0, i), reason: (i < 0 ? '' : m[1].slice(i + 1)).trim() || 'Без причины' };
}

export function buildStatsMore(args: {
  year: number; cur: string;
  proformas: ProformaWithItems[];       // own paid invoices, all years, this currency
  extraProfits: ExtraProfit[];          // this currency
  astMonthly: Record<string, MonthlyTotals>;
  monthly: Record<string, MonthlyTotals>;
  extra: StatsExtraData | null;
}): StatsMore {
  const { year, cur, proformas, extraProfits, astMonthly, monthly, extra } = args;
  const inYear = (k: string) => k.startsWith(`${year}-`);
  const yearRows = proformas.filter(p => inYear(profitMonthOf(p)));

  // ── Расходы и доп. прибыль по статьям ──
  const groupEntries = (rows: ExtraProfit[]) => {
    const map: Record<string, { key: string; label: string; count: number; total: number; m: Set<string> }> = {};
    for (const e of rows) {
      const k = groupKey(e.description) || '—';
      const g = (map[k] ??= { key: k, label: norm(e.description) || 'Без описания', count: 0, total: 0, m: new Set() });
      g.count++; g.total += Math.abs(e.amount); g.m.add(e.month);
    }
    return Object.values(map).map(g => ({ key: g.key, label: g.label, count: g.count, total: g.total, months: g.m.size })).sort((a, b) => b.total - a.total);
  };
  const yearEntries = extraProfits.filter(e => inYear(e.month));
  const expenses = groupEntries(yearEntries.filter(e => e.amount < 0));
  const extras = groupEntries(yearEntries.filter(e => e.amount >= 0));
  const astYear = Object.entries(astMonthly).filter(([k]) => inYear(k));
  const astTotal = astYear.reduce((s, [, m]) => s + m.profit, 0);
  if (astTotal !== 0) {
    const n = astYear.reduce((s, [, m]) => s + m.count, 0);
    extras.push({ key: '__assistant', label: 'Счета Ассистента (прибыль)', count: n, total: astTotal, months: astYear.length });
    extras.sort((a, b) => b.total - a.total);
  }
  const monthsOfYear = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const lastMonth = (() => {
    const now = new Date();
    return year < now.getFullYear() ? 12 : year > now.getFullYear() ? 0 : now.getMonth() + 1;
  })();
  const shownMonths = monthsOfYear.slice(0, Math.max(lastMonth, 1));
  const expenseMonths = shownMonths.map(k => ({ key: k, value: monthly[k]?.expenses ?? 0 }));
  const extraMonths = shownMonths.map(k => ({ key: k, value: monthly[k]?.extraProfit ?? 0 }));

  // ── Год к году ──
  const yoy: YoyRow[] = monthsOfYear.map((k, i) => {
    const pk = `${year - 1}-${k.slice(5)}`;
    return { key: k, month: i, prevRevenue: monthly[pk]?.revenue ?? 0, revenue: monthly[k]?.revenue ?? 0, prevNet: monthNetProfit(monthly[pk]), net: monthNetProfit(monthly[k]) };
  }).filter(r => r.revenue || r.prevRevenue || r.net || r.prevNet);

  // ── Долги (сейчас, по неоплаченным счетам) ──
  let debts: DebtRow[] | null = null;
  if (extra?.ok.unpaid) {
    const map: Record<string, DebtRow> = {};
    for (const p of extra.unpaid) {
      if ((p.currency || 'AED') !== cur) continue;
      const due = invoiceDue(p);
      const code = norm(p.client_code);
      if (due <= 0.004 || !code) continue;
      const d = dayDiff(p.confirmed_at ?? p.created_at);
      const r = (map[code.toLowerCase()] ??= { key: code.toLowerCase(), code, name: norm(p.client), count: 0, due: 0, days: 0, b7: 0, b14: 0, b30: 0, bOld: 0 });
      r.count++; r.due += due; r.days = Math.max(r.days, d);
      if (d < 7) r.b7 += due; else if (d < 14) r.b14 += due; else if (d < 30) r.b30 += due; else r.bOld += due;
    }
    debts = Object.values(map).sort((a, b) => b.due - a.due);
  }

  // ── Новые и ушедшие клиенты ──
  const byClient: Record<string, { code: string; name: string; first: string; last: string; count: number; revenue: number; profit: number; before: boolean }> = {};
  for (const p of proformas) {
    const code = norm(p.client_code);
    if (!code) continue;
    const d = saleDate(p);
    if (Number(d.slice(0, 4)) > year) continue;
    const c = (byClient[code.toLowerCase()] ??= { code, name: norm(p.client), first: d, last: d, count: 0, revenue: 0, profit: 0, before: false });
    if (d < c.first) c.first = d;
    if (d > c.last) c.last = d;
    if (inYear(profitMonthOf(p))) {
      const x = calcProfit(p);
      c.count++; c.revenue += x.revenue; c.profit += x.profit;
    }
  }
  const retention: RetentionRow[] = Object.entries(byClient).map(([k, c]) => {
    const days = dayDiff(c.last);
    // Not buying for 90+ days counts as «ушёл» even for a client who first came this year.
    const status: RetentionRow['status'] = days > LOST_AFTER_DAYS ? 'lost' : c.first.startsWith(`${year}-`) ? 'new' : 'active';
    return { key: k, code: c.code, name: c.name, status, first: c.first, last: c.last, days, count: c.count, revenue: c.revenue, profit: c.profit };
  }).filter(r => r.status !== 'lost' || Number(r.last.slice(0, 4)) >= year - 1);

  // ── Страны ──
  let countries: CountryRow[] | null = null;
  if (extra?.ok.clients) {
    const countryOf: Record<string, string> = {};
    for (const c of extra.clients) if (c.code) countryOf[c.code.trim().toLowerCase()] = c.country || '';
    const map: Record<string, CountryRow & { set: Set<string> }> = {};
    for (const p of yearRows) {
      const code = norm(p.client_code).toLowerCase();
      const country = countryOf[code] || '';
      const r = (map[country] ??= { key: country || '—', code: country, clients: 0, count: 0, revenue: 0, profit: 0, set: new Set() });
      const x = calcProfit(p);
      r.count++; r.revenue += x.revenue; r.profit += x.profit; if (code) r.set.add(code);
    }
    countries = Object.values(map).map(({ set, ...r }) => ({ ...r, clients: set.size })).sort((a, b) => b.revenue - a.revenue);
  }

  // ── Бренды и маржа ──
  const brandMap: Record<string, BrandRow & { arts: Set<string> }> = {};
  const prodMap: Record<string, MarginRow> = {};
  for (const p of yearRows) {
    for (const l of lines(p)) {
      const bk = l.brand.toUpperCase() || '—';
      const b = (brandMap[bk] ??= { key: bk, brand: l.brand || 'Без бренда', articles: 0, qty: 0, revenue: 0, cost: 0, profit: 0, arts: new Set() });
      b.qty += l.qty; b.revenue += l.revenue; b.cost += l.cost; b.profit += l.profit; b.arts.add(l.article.toUpperCase());
      const m = (prodMap[l.key] ??= { key: l.key, article: l.article, brand: l.brand, qty: 0, revenue: 0, profit: 0, margin: 0 });
      m.qty += l.qty; m.revenue += l.revenue; m.profit += l.profit;
    }
  }
  const brands = Object.values(brandMap).map(({ arts, ...b }) => ({ ...b, articles: arts.size })).sort((a, b) => b.revenue - a.revenue);
  const margins = Object.values(prodMap).filter(m => m.revenue > 0).map(m => ({ ...m, margin: m.profit / m.revenue * 100 }));

  // ── Перестали продаваться: продавались раньше, но не последние 90 дней ──
  const lastSale: Record<string, StaleRow> = {};
  for (const p of proformas) {
    const d = saleDate(p);
    if (Number(d.slice(0, 4)) > year) continue;
    for (const l of lines(p)) {
      const s = (lastSale[l.key] ??= { key: l.key, article: l.article, brand: l.brand, last: d, days: 0, qty: 0, revenue: 0, profit: 0 });
      if (d > s.last) s.last = d;
      s.qty += l.qty; s.revenue += l.revenue; s.profit += l.profit;
    }
  }
  const stale = Object.values(lastSale).map(s => ({ ...s, days: dayDiff(s.last) }))
    .filter(s => s.days > LOST_AFTER_DAYS && s.revenue > 0 && Number(s.last.slice(0, 4)) >= year - 1)
    .sort((a, b) => b.revenue - a.revenue);

  // ── Запросы ──
  let requests: RequestMonthRow[] | null = null;
  const reasonMap: Record<string, number> = {};
  if (extra?.ok.requests) {
    const map: Record<string, RequestMonthRow> = {};
    for (const r of extra.requests) {
      const k = r.created_at.slice(0, 7);
      if (!inYear(k)) continue;
      const row = (map[k] ??= { key: k, label: k.split('-').reverse().join('.'), created: 0, won: 0, lost: 0, open: 0 });
      row.created++;
      const lost = fromMarks(r.comment);
      if (r.proforma_id) row.won++;
      else if (lost) { row.lost++; reasonMap[lost.reason] = (reasonMap[lost.reason] ?? 0) + 1; }
      else row.open++;
    }
    requests = Object.values(map).sort((a, b) => a.key.localeCompare(b.key));
  }
  const reasons = Object.entries(reasonMap).map(([reason, count]) => ({ key: reason, reason, count })).sort((a, b) => b.count - a.count);

  return { expenses, expenseMonths, extras, extraMonths, yoy, debts, retention, countries, brands, margins, stale, requests, reasons };
}
