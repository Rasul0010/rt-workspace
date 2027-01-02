import { supabase, type Proforma, type ProformaItem } from './supabase';
import { joinSupParts, parseExpenseLabels, serializeExpenseLabels, type OffersByLine } from './expenseLabels';
import { leadingNumber } from './orderGroup';

// «Объединить заказы»: several orders of one client that are still «В процессе»
// become one new order. Its lines are all their lines; discount, VAT, expenses and
// deposit are carried over. The source orders are kept (merged_into = new id) and come
// back with «Разъединить».

const TAX_RATE = 5;

/** «4501» + «4502» + «4510» → «4501/02/10» (same rule as the invoice merge). */
export function mergedNumber(numbers: string[]): string {
  const nums = numbers.map(n => (n ?? '').trim()).filter(Boolean);
  if (nums.length <= 1) return nums[0] ?? 'ORDER';
  const first = nums[0];
  const suffixes = nums.slice(1).map(n => {
    let i = 0;
    while (i < first.length && i < n.length && first[i] === n[i]) i++;
    return n.slice(i) || n;
  });
  return `${first}/${suffixes.join('/')}`;
}

/** Why these orders can't be merged, or null. */
export function mergeProblem(list: Proforma[]): string | null {
  if (list.length < 2) return 'Выберите хотя бы два заказа';
  if (list.some(p => p.confirmed)) return 'Подтверждённые заказы объединять нельзя';
  const client = (list[0].client_code ?? '').trim().toLowerCase();
  if (list.some(p => (p.client_code ?? '').trim().toLowerCase() !== client)) return 'Можно объединять только заказы одного клиента';
  if (list.some(p => p.currency !== list[0].currency)) return 'У заказов разная валюта';
  return null;
}

const discountOf = (p: Proforma, sub: number) =>
  p.discount_mode === 'fixed' ? (p.discount_fixed ?? 0) : sub * (p.discount_percent ?? 0) / 100;

/** Returns the new order id, or an error text. */
export async function mergeOrders(owner: string, ids: string[]): Promise<{ id: string } | { error: string }> {
  // Fresh rows from the database (the page rows carry extra fields of their own).
  const { data: fresh, error: loadErr } = await supabase.from('proformas').select('*').in('id', ids).eq('owner', owner);
  if (loadErr) return { error: loadErr.message };
  const sources = ((fresh ?? []) as Proforma[]).filter(p => !p.trashed && !p.merged_into);
  if (sources.length !== ids.length) return { error: 'Часть заказов уже изменилась — обновите страницу' };
  const problem = mergeProblem(sources);
  if (problem) return { error: problem };
  // Oldest first: its number and settings lead.
  const list = [...sources].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));

  // Lines of every order, in order
  const itemsBySource: ProformaItem[][] = [];
  for (const p of list) {
    const { data, error } = await supabase.from('proforma_items').select('*')
      .eq('proforma_id', p.id).eq('owner', owner).order('sort_order');
    if (error) return { error: error.message };
    itemsBySource.push((data ?? []) as ProformaItem[]);
  }

  // Totals: discount kept as one amount unless every order has the same percent
  const subs = itemsBySource.map(items => items.reduce((s, i) => s + i.quantity * i.unit_price, 0));
  const sub = subs.reduce((s, v) => s + v, 0);
  const sameModePct = list.every(p => p.discount_mode !== 'fixed' && (p.discount_percent ?? 0) === (list[0].discount_percent ?? 0));
  const discAmt = list.reduce((s, p, i) => s + discountOf(p, subs[i]), 0);
  const discount = sameModePct
    ? { discount_mode: 'percent' as const, discount_percent: list[0].discount_percent ?? 0, discount_fixed: 0 }
    : { discount_mode: 'fixed' as const, discount_percent: 0, discount_fixed: Math.round(discAmt * 100) / 100 };
  const taxPct = list.some(p => (p.tax_percent ?? 0) > 0) ? TAX_RATE : 0;
  const extraExpenses = list.reduce((s, p) => s + (p.extra_expenses ?? 0), 0);
  const total = (sub - discAmt) * (1 + taxPct / 100) + extraExpenses;

  // Labels (location, order type, names) from the first order; supplier quotes from all,
  // with line-number keys («#3») moved to the line's new position.
  const offers: OffersByLine = {};
  let offset = 0;
  list.forEach((p, k) => {
    const o = parseExpenseLabels(p.extra_delivery_label).offers ?? {};
    for (const [key, v] of Object.entries(o)) {
      const m = key.match(/^#(\d+)$/);
      const nk = m ? `#${Number(m[1]) + offset}` : key;
      if (!offers[nk]) offers[nk] = v;
    }
    offset += itemsBySource[k].length;
  });
  const firstLabels = parseExpenseLabels(list[0].extra_delivery_label);
  const label = serializeExpenseLabels({
    cost: firstLabels.cost, delivery: firstLabels.delivery, zone: firstLabels.zone,
    orderType: firstLabels.orderType ?? '', offers, paid: 0, payments: [], supParts: joinSupParts(list.map(p => p.extra_delivery_label)),
  });

  const number = mergedNumber(list.map(p => p.number));
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _id, created_at: _c, updated_at: _u, items: _items, ...base } = list[0];
  const { data: created, error: insErr } = await supabase.from('proformas').insert([{
    ...base,
    number,
    ...discount,
    tax_percent: taxPct,
    extra_expenses: extraExpenses,
    extra_delivery_cost: list.reduce((s, p) => s + (p.extra_delivery_cost ?? 0), 0),
    deposit_amount: list.reduce((s, p) => s + (p.deposit_amount ?? 0), 0),
    total_amount: Math.round(total * 100) / 100,
    notes: list.map(p => (p.notes ?? '').trim()).filter(Boolean).join('\n'),
    extra_delivery_label: label,
    confirmed: false, confirmed_at: null, paid: false, delivered: false, paid_at: null, delivered_at: null,
    archived: false, trashed: false,
    merged_from: list.map(p => p.id),
    merged_into: null,
    owner,
  }]).select('id').single();
  if (insErr || !created) return { error: insErr?.message ?? 'Не удалось создать заказ' };
  const newId = (created as { id: string }).id;

  const rows = itemsBySource.flat().map((item, idx) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id: _iid, created_at: _ic, updated_at: _iu, proforma_id: _pid, ...rest } = item as ProformaItem & { created_at?: string; updated_at?: string };
    return { ...rest, proforma_id: newId, sort_order: idx, owner };
  });
  if (rows.length) {
    const { error } = await supabase.from('proforma_items').insert(rows);
    if (error) {
      await supabase.from('proformas').delete().eq('id', newId).eq('owner', owner);
      return { error: error.message };
    }
  }

  // Sources are hidden (kept for «Разъединить»); their requests follow the new order.
  const srcIds = list.map(p => p.id);
  const { error: hideErr } = await supabase.from('proformas').update({ merged_into: newId }).in('id', srcIds).eq('owner', owner);
  if (hideErr) return { error: hideErr.message };
  await supabase.from('requests').update({ proforma_id: newId, updated_at: new Date().toISOString() })
    .in('proforma_id', srcIds).eq('owner', owner);
  return { id: newId };
}

/** «Разъединить»: bring the source orders back and remove the merged one (to the trash). */
export async function splitOrder(owner: string, merged: Pick<Proforma, 'id' | 'merged_from' | 'confirmed'>): Promise<string | null> {
  const ids = merged.merged_from ?? [];
  if (!ids.length) return 'Этот заказ не объединённый';
  if (merged.confirmed) return 'Сначала верните заказ в процесс';
  const { data: srcs, error } = await supabase.from('proformas').select('id, number').in('id', ids).eq('owner', owner);
  if (error) return error.message;
  const sources = (srcs ?? []) as { id: string; number: string | null }[];
  if (!sources.length) return 'Исходные заказы не найдены';
  const { error: e1 } = await supabase.from('proformas').update({ merged_into: null }).in('id', ids).eq('owner', owner);
  if (e1) return e1.message;
  // Requests go back to the order whose number they carry (else to the first one).
  const { data: reqs } = await supabase.from('requests').select('id, comment').eq('proforma_id', merged.id).eq('owner', owner);
  for (const r of (reqs ?? []) as { id: string; comment: string | null }[]) {
    const n = leadingNumber((r.comment ?? '').replace(/ ?⟦[^⟧]*⟧/g, ''));
    const to = sources.find(s => (s.number ?? '').trim() === n) ?? sources[0];
    await supabase.from('requests').update({ proforma_id: to.id }).eq('id', r.id).eq('owner', owner);
  }
  const { error: e2 } = await supabase.from('proformas').update({ trashed: true, merged_from: null }).eq('id', merged.id).eq('owner', owner);
  return e2 ? e2.message : null;
}
