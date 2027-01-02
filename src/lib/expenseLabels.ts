import type { SupplierOffer } from './supabase';

// Custom names for the two expense fields of a smeta, kept in the existing
// proformas.extra_delivery_label column (no DB change needed):
//  - cost:     «Доп. расходы» — internal cost, shown only on the site
//  - delivery: «Доставка»     — charged to the client, shown in the smeta / PDF
// Old rows hold a plain string = the cost label. When a delivery name or extra
// supplier quotes are set, the column holds JSON
// {"cost": "...", "delivery": "...", "offers": {"<article>": [{"supplier": "...", "price": 1}]}}.
// offers = other suppliers' prices per smeta line (the chosen one stays in proforma_items),
// keyed by offerKey() of the line.

export const DEFAULT_COST_LABEL = 'Доп. расходы';
export const DEFAULT_DELIVERY_LABEL = 'Доставка';
/** Default name of the delivery line in client documents (PDF / Excel). */
export const DEFAULT_DELIVERY_DOC_LABEL = 'Delivery';

export type OffersByLine = Record<string, SupplierOffer[]>;
/** One partial payment received before the invoice is fully paid: date (YYYY-MM-DD) and amount. */
export type PartPayment = { d: string; a: number };
export interface ExpenseLabels { cost: string; delivery: string; offers?: OffersByLine; zone?: string; paid?: number; orderType?: OrderType | ''; payments?: PartPayment[]; supPaid?: SupplierPaidDates; supHow?: SupplierPaidHow; supParts?: SupplierParts }
/** Date each supplier was marked paid («Оплата поставщикам»): supplier name → YYYY-MM-DD. */
export type SupplierPaidDates = Record<string, string>;
/** How each supplier was paid. */
export type PaidHow = 'cash' | 'bank';
export type SupplierPaidHow = Record<string, PaidHow>;
/** Parts given to a supplier before the order is paid to him whole: the day, the sum and the way. How much of it each line has got is in proforma_items.supplier_payment. */
export type SupplierParts = Record<string, { d: string; a: number; h: PaidHow }[]>;
export const PAID_HOW: { id: PaidHow; label: string }[] = [{ id: 'cash', label: 'Cash' }, { id: 'bank', label: 'Bank Transfer' }];

/** Kind of order (chosen on the smeta), kept as "orderType" in the extra_delivery_label JSON. */
export type OrderType = 'cash' | 'b2b' | 'na';
export const ORDER_TYPES: { id: OrderType; label: string; tone: string }[] = [
  { id: 'cash', label: 'Cash Order', tone: 'text-emerald-700 bg-emerald-50 ring-emerald-200' },
  { id: 'b2b', label: 'B2B Order', tone: 'text-tagblue-700 bg-tagblue-50 ring-tagblue-200' },
  { id: 'na', label: 'NA Order', tone: 'text-amber-700 bg-amber-50 ring-amber-200' },
];
export function proformaOrderType(p: { extra_delivery_label?: string | null } | null | undefined): OrderType | '' {
  return p ? (parseExpenseLabels(p.extra_delivery_label).orderType ?? '') : '';
}

/**
 * Payment received when the invoice was marked «Оплачено», on top of the deposit.
 * Kept as "paid" in the extra_delivery_label JSON; absent = the invoice amount
 * (total − deposit). It may be more than that: the extra stays as the client's credit.
 */
export function invoicePayment(p: { total_amount?: number | null; deposit_amount?: number | null; extra_delivery_label?: string | null }): number {
  const total = p.total_amount ?? 0;
  const deposit = Math.min(p.deposit_amount ?? 0, Math.max(total, 0));
  const custom = parseExpenseLabels(p.extra_delivery_label).paid;
  // Partial payments received earlier are already counted: the final payment is the rest.
  return custom !== undefined ? custom : Math.max(0, total - deposit - partialPaid(p));
}

/** «Частичная оплата»: payments received before the invoice is marked «Оплачено». */
export function partialPayments(p: { extra_delivery_label?: string | null } | null | undefined): PartPayment[] {
  return p ? (parseExpenseLabels(p.extra_delivery_label).payments ?? []) : [];
}
export function partialPaid(p: { extra_delivery_label?: string | null } | null | undefined): number {
  return Math.round(partialPayments(p).reduce((s, x) => s + x.a, 0) * 100) / 100;
}
/** Still to be paid by the client: total − deposit − partial payments (0 once «Оплачено»). */
export function invoiceDue(p: { total_amount?: number | null; deposit_amount?: number | null; paid?: boolean | null; extra_delivery_label?: string | null }): number {
  if (p.paid) return 0;
  const total = p.total_amount ?? 0;
  const deposit = Math.min(p.deposit_amount ?? 0, Math.max(total, 0));
  return Math.max(0, total - deposit - partialPaid(p));
}

function cleanPayments(v: unknown): PartPayment[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v
    .filter((x): x is { d: unknown; a: unknown } => !!x && typeof x === 'object')
    .map(x => ({ d: typeof x.d === 'string' ? x.d.slice(0, 10) : '', a: typeof x.a === 'number' ? Math.round(x.a * 100) / 100 : 0 }))
    .filter(x => x.a > 0 && /^\d{4}-\d{2}-\d{2}$/.test(x.d));
  return out.length ? out : undefined;
}

function cleanSupPaid(v: unknown): SupplierPaidDates | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: SupplierPaidDates = {};
  for (const [k, d] of Object.entries(v as Record<string, unknown>)) {
    if (k.trim() && typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.slice(0, 10))) out[k] = d.slice(0, 10);
  }
  return Object.keys(out).length ? out : undefined;
}
function cleanSupHow(v: unknown): SupplierPaidHow | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: SupplierPaidHow = {};
  for (const [k, h] of Object.entries(v as Record<string, unknown>)) if (k.trim() && (h === 'cash' || h === 'bank')) out[k] = h;
  return Object.keys(out).length ? out : undefined;
}
function cleanSupParts(v: unknown): SupplierParts | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: SupplierParts = {};
  for (const [k, l] of Object.entries(v as Record<string, unknown>)) {
    const ways = Array.isArray(l) ? l.map(x => (x as { h?: unknown })?.h).filter(h => h === 'cash' || h === 'bank') as PaidHow[] : [], list = Array.isArray(l) && ways.length === l.length ? l.flatMap((x, i) => (cleanPayments([x]) ?? []).map(p => ({ ...p, h: ways[i] }))) : [];
    if (k.trim() && list.length) out[k] = list;
  }
  return Object.keys(out).length ? out : undefined;
}
/** How a supplier of this order was paid, or '' when not recorded. */
export function supplierPaidHow(p: { extra_delivery_label?: string | null } | null | undefined, supplier: string): PaidHow | '' {
  return p ? (parseExpenseLabels(p.extra_delivery_label).supHow?.[supplier] ?? '') : '';
}
/** Date a supplier of this order was paid, or '' when not recorded. */
export function supplierPaidDate(p: { extra_delivery_label?: string | null } | null | undefined, supplier: string): string {
  return p ? (parseExpenseLabels(p.extra_delivery_label).supPaid?.[supplier] ?? '') : '';
}

/** Options of «Местоположение» (smeta / invoice). */
export const DELIVERY_ZONES = ['Dubai-Mainland', 'Jebel-Ali / Freezone'] as const;

/**
 * «Местоположение» of a smeta/invoice. Kept as "zone" in the extra_delivery_label JSON;
 * older rows had it in delivery_location, which is the free-text «Delivery location».
 */
export function proformaZone(p: { extra_delivery_label?: string | null; delivery_location?: string | null } | null | undefined): string {
  if (!p) return '';
  const z = parseExpenseLabels(p.extra_delivery_label).zone;
  if (z) return z;
  const loc = (p.delivery_location ?? '').trim();
  return (DELIVERY_ZONES as readonly string[]).includes(loc) ? loc : '';
}

/** «Delivery location» typed by hand (empty when the column only holds an old «Местоположение» value). */
export function proformaDeliveryAddress(p: { delivery_location?: string | null } | null | undefined): string {
  const loc = p?.delivery_location ?? '';
  return (DELIVERY_ZONES as readonly string[]).includes(loc.trim()) ? '' : loc;
}

/** Key of a smeta line for stored quotes: its part number, or its position when it has none. */
export function offerKey(article: string, idx: number): string {
  const a = article.trim().toLowerCase();
  return a || `#${idx}`;
}

function cleanOffers(v: unknown): OffersByLine | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: OffersByLine = {};
  for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const offers = list
      .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
      .map(o => ({ supplier: typeof o.supplier === 'string' ? o.supplier : '', price: Number(o.price) || 0 }))
      .filter(o => o.supplier.trim() || o.price > 0);
    if (offers.length) out[k] = offers;
  }
  return Object.keys(out).length ? out : undefined;
}

export function parseExpenseLabels(raw: string | null | undefined): ExpenseLabels {
  if (!raw) return { cost: '', delivery: '' };
  if (raw.trim().startsWith('{')) {
    try {
      const o = JSON.parse(raw) as Record<string, unknown>;
      return {
        cost: typeof o.cost === 'string' ? o.cost : '',
        delivery: typeof o.delivery === 'string' ? o.delivery : '',
        offers: cleanOffers(o.offers),
        zone: typeof o.zone === 'string' && o.zone ? o.zone : undefined,
        orderType: o.orderType === 'cash' || o.orderType === 'b2b' || o.orderType === 'na' ? o.orderType : undefined,
        paid: typeof o.paid === 'number' && o.paid > 0 ? o.paid : undefined,
        payments: cleanPayments(o.payments),
        supPaid: cleanSupPaid(o.supPaid),
        supHow: cleanSupHow(o.supHow),
        supParts: cleanSupParts(o.supParts),
      };
    } catch { /* plain text that happens to start with { */ }
  }
  return { cost: raw, delivery: '' };
}

/**
 * @param keepOffersFrom the column's current value — pass it from pages that edit
 *   only the labels, so the supplier quotes (and «Местоположение» / the paid amount, unless given in labels) are kept.
 */
export function serializeExpenseLabels(labels: ExpenseLabels, keepOffersFrom?: string | null): string | null {
  const cost = labels.cost.trim();
  const delivery = labels.delivery.trim();
  const kept = keepOffersFrom !== undefined ? parseExpenseLabels(keepOffersFrom) : undefined;
  const offers = cleanOffers(labels.offers ?? kept?.offers);
  const zone = (labels.zone ?? kept?.zone ?? '').trim();
  // '' clears it; undefined keeps the stored one.
  const orderType = labels.orderType !== undefined ? labels.orderType : (kept?.orderType ?? '');
  // labels.paid === 0 clears it; undefined keeps the stored one.
  const paidRaw = labels.paid !== undefined ? labels.paid : kept?.paid;
  const paid = typeof paidRaw === 'number' && paidRaw > 0 ? Math.round(paidRaw * 100) / 100 : undefined;
  // labels.payments === [] clears them; undefined keeps the stored ones.
  const payments = cleanPayments(labels.payments !== undefined ? labels.payments : kept?.payments);
  // labels.supPaid === {} clears them; undefined keeps the stored ones.
  const supPaid = cleanSupPaid(labels.supPaid !== undefined ? labels.supPaid : kept?.supPaid);
  const supHow = cleanSupHow(labels.supHow !== undefined ? labels.supHow : kept?.supHow);
  const supParts = cleanSupParts(labels.supParts !== undefined ? labels.supParts : kept?.supParts);
  if (zone || offers || paid || orderType || payments || supPaid || supHow || supParts) {
    return JSON.stringify({ cost, delivery, ...(offers ? { offers } : {}), ...(zone ? { zone } : {}), ...(paid ? { paid } : {}), ...(orderType ? { orderType } : {}), ...(payments ? { payments } : {}), ...(supPaid ? { supPaid } : {}), ...(supHow ? { supHow } : {}), ...(supParts ? { supParts } : {}) });
  }
  if (!cost && !delivery) return null;
  if (!delivery) return cost; // same format as before
  return JSON.stringify({ cost, delivery });
}

/** «Cash Order» / «B2B Order» / «NA Order», or '' when not chosen. */
export function orderTypeLabel(t: OrderType | '' | undefined): string {
  return ORDER_TYPES.find(o => o.id === t)?.label ?? '';
}

/** Orders put together: what was given to their suppliers in parts goes with the lines. */
export function joinSupParts(labels: (string | null | undefined)[]): SupplierParts | undefined {
  const out: SupplierParts = {};
  for (const l of labels) for (const [n, p] of Object.entries(parseExpenseLabels(l).supParts ?? {})) out[n] = [...(out[n] ?? []), ...p];
  return Object.keys(out).length ? out : undefined;
}
