// Shared data loading + monthly profit calculation.
// Used by «Бухгалтерия» (DeliveryPage) and «Бухгалтер» (AccountantPage) so both
// sections always show the same profit figure.
import { supabase, type Proforma, type ProformaItem } from './supabase';
import { calcProfit, profitMonthOf, type ProformaWithItems } from './profit';

export interface ExtraProfit {
  id: string;
  month: string;
  description: string;
  amount: number;
  currency: string;
  created_at: string;
}

export interface MonthlyTotals {
  revenue: number;
  cost: number;
  profit: number;
  extraProfit: number;
  /** Expenses of the month (extra_profits rows with a negative amount), as a positive number. */
  expenses: number;
  count: number;
  proformas: ProformaWithItems[];
}

export interface ProfitData {
  proformas: ProformaWithItems[];
  astProformas: ProformaWithItems[];
  extraProfits: ExtraProfit[];
}

async function withItems(rows: Proforma[], itemsOwner: string): Promise<ProformaWithItems[]> {
  if (rows.length === 0) return [];
  const ids = rows.map(p => p.id);
  const { data } = await supabase.from('proforma_items').select('*').eq('owner', itemsOwner).in('proforma_id', ids);
  const byProforma: Record<string, ProformaItem[]> = {};
  for (const item of (data as ProformaItem[]) ?? []) {
    (byProforma[item.proforma_id] ??= []).push(item);
  }
  return rows.map(p => ({ ...p, items: byProforma[p.id] ?? [] }));
}

/** Loads paid proformas (own + assistant's) and extra profits. Returns null if the own proformas query fails. */
export async function fetchProfitData(owner: string): Promise<ProfitData | null> {
  const [proformaRes, extraRes, astRes] = await Promise.all([
    supabase.from('proformas').select('*').eq('confirmed', true).eq('paid', true).eq('trashed', false).eq('owner', owner).order('confirmed_at', { ascending: false }),
    supabase.from('extra_profits').select('*').eq('owner', owner).order('created_at', { ascending: false }),
    supabase.from('proformas').select('*').eq('confirmed', true).eq('paid', true).eq('trashed', false).eq('owner', 'assistant').order('confirmed_at', { ascending: false }),
  ]);

  const pData = proformaRes.data as Proforma[] | null;
  if (!pData) return null;

  const [proformas, astProformas] = await Promise.all([
    withItems(pData, owner),
    withItems((astRes.data as Proforma[]) ?? [], 'assistant'),
  ]);

  return { proformas, astProformas, extraProfits: (extraRes.data as ExtraProfit[]) ?? [] };
}

export function buildMonthlyTotals(proformas: ProformaWithItems[]): Record<string, MonthlyTotals> {
  const map: Record<string, MonthlyTotals> = {};
  for (const p of proformas) {
    const key = profitMonthOf(p);
    if (!map[key]) map[key] = { revenue: 0, cost: 0, profit: 0, extraProfit: 0, expenses: 0, count: 0, proformas: [] };
    const { revenue, cost, profit } = calcProfit(p);
    map[key].revenue += revenue;
    map[key].cost += cost;
    map[key].profit += profit;
    map[key].count++;
    map[key].proformas.push(p);
  }
  return map;
}

/** Monthly totals as shown in «Бухгалтерия»: own profit + extra profits + assistant's profit − expenses. */
export function buildCombinedMonthlyTotals(
  proformas: ProformaWithItems[],
  extraProfits: ExtraProfit[],
  astMonthlyTotals: Record<string, MonthlyTotals>,
): Record<string, MonthlyTotals> {
  const map = buildMonthlyTotals(proformas);
  const ensure = (k: string) => (map[k] ??= { revenue: 0, cost: 0, profit: 0, extraProfit: 0, expenses: 0, count: 0, proformas: [] });
  for (const e of extraProfits) {
    ensure(e.month);
    if (e.amount < 0) map[e.month].expenses += -e.amount;
    else map[e.month].extraProfit += e.amount;
  }
  for (const key of Object.keys(astMonthlyTotals)) {
    ensure(key).extraProfit += astMonthlyTotals[key].profit;
  }
  return map;
}

/** Profit of a month after its expenses. */
export function monthNetProfit(totals: MonthlyTotals | undefined | null): number {
  return totals ? totals.profit + totals.extraProfit - totals.expenses : 0;
}

/** Currencies of the paid invoices, the most used one first. */
export function currenciesOf(data: ProfitData): string[] {
  const n = new Map<string, number>();
  for (const p of data.proformas) n.set(p.currency, (n.get(p.currency) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

/** Only the invoices and entries of one currency, so different currencies are never added together. */
export function onlyCurrency(data: ProfitData, currency: string): ProfitData {
  return {
    proformas: data.proformas.filter(p => p.currency === currency),
    astProformas: data.astProformas.filter(p => p.currency === currency),
    extraProfits: data.extraProfits.filter(e => e.currency === currency),
  };
}

/** Total profit for a month, the same number as the «Прибыль» card in «Бухгалтерия». */
export function monthTotalProfit(totals: MonthlyTotals | undefined | null): number {
  return totals ? totals.profit + totals.extraProfit : 0;
}
