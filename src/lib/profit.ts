import type { Proforma, ProformaItem } from './supabase';

export interface ProformaWithItems extends Proforma {
  items: ProformaItem[];
}

export function monthKey(dateStr: string) {
  const d = new Date(dateStr);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Month a paid invoice's profit belongs to: the month it was marked «Оплачено»
 * (paid_at). Older invoices without a payment date fall back to the
 * confirmation date, as before.
 */
export function profitMonthOf(p: { paid_at?: string | null; confirmed_at: string | null; created_at: string }) {
  return monthKey(p.paid_at ?? p.confirmed_at ?? p.created_at);
}

export function monthLabel(key: string) {
  return key.split('-').reverse().join('.');
}

/** Purchase cost of every line (supplier discount and purchase tax included), in the order of p.items. */
export function itemCosts(p: ProformaWithItems): number[] {
  const globalTax = p.purchase_tax_global ?? false;
  return p.items.map((i, idx) => {
    const base = i.quantity * (i.purchase_price ?? 0);
    const discMode = i.supplier_discount_mode ?? 'percent';
    const hasPrev = p.items.slice(0, idx).some(prev => (prev.supplier ?? '').trim() === (i.supplier ?? '').trim());
    const discBase = discMode === 'percent'
      ? base * (1 - (i.supplier_discount_percent ?? 0) / 100)
      : Math.max(0, base - (hasPrev ? 0 : (i.supplier_discount_fixed ?? 0)));
    const hasTax = globalTax || i.purchase_tax_enabled;
    return discBase * (hasTax ? 1.05 : 1);
  });
}

export function calcProfit(p: ProformaWithItems) {
  const revenue = p.total_amount;
  const cost = itemCosts(p).reduce((s, c) => s + c, 0) + (p.extra_delivery_cost ?? 0);
  return { revenue, cost, profit: revenue - cost };
}
