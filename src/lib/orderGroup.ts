import { supabase } from './supabase';

// Which tab an order (proforma) belongs to in «Заказы»: Все / NA / B2B.
// The tab comes from its request in «Запросы» (is_gsn + the hidden B2B mark in the
// comment), linked by proforma_id or by the order number at the start of the comment.

export type OrderGroup = 'all' | 'gsn' | 'b2b';
export const B2B_MARK = ' ⟦B2B⟧';

export const leadingNumber = (text: string) =>
  (text.match(/^\s*(\d{3,}(?:\/\d+)?)(?:\s*[-–=:]\s*|\s+|$)/) ?? [])[1] ?? '';

type Req = { id: string; proforma_id: string | null; comment: string | null; is_gsn: boolean; status: string };

async function findRequest(owner: string, p: { id: string; number: string | null }): Promise<Req | null> {
  const { data } = await supabase.from('requests').select('id, proforma_id, comment, is_gsn, status')
    .eq('owner', owner).eq('archived', false);
  const list = (data ?? []) as Req[];
  const num = (p.number ?? '').trim();
  return list.find(r => r.proforma_id === p.id)
    ?? (num ? list.find(r => leadingNumber((r.comment ?? '').split(B2B_MARK).join('')) === num) : undefined)
    ?? null;
}

export async function getOrderGroup(owner: string, p: { id: string; number: string | null }): Promise<OrderGroup> {
  const r = await findRequest(owner, p);
  if (!r || !r.is_gsn) return 'all';
  return (r.comment ?? '').includes(B2B_MARK) ? 'b2b' : 'gsn';
}

/** Move an order to Все / NA / B2B. Creates a request for it when it has none. Returns an error text or null. */
export async function setOrderGroup(
  owner: string,
  p: { id: string; number: string | null; client_code: string | null },
  target: OrderGroup,
): Promise<string | null> {
  const r = await findRequest(owner, p);
  const clean = (r?.comment ?? '').split(B2B_MARK).join('');
  const comment = target === 'b2b' ? `${clean}${B2B_MARK}` : clean;
  if (r) {
    const values = target === 'all'
      ? { is_gsn: false, comment }
      : { is_gsn: true, status: 'confirmed', comment };
    const { error } = await supabase.from('requests')
      .update({ ...values, updated_at: new Date().toISOString() }).eq('id', r.id).eq('owner', owner);
    return error ? error.message : null;
  }
  if (target === 'all') return null; // no request → already in «Все»
  const num = (p.number ?? '').trim();
  const { error } = await supabase.from('requests').insert({
    owner,
    title: (p.client_code ?? '').trim() || num || 'Заказ',
    comment: target === 'b2b' ? `${num}${B2B_MARK}` : num,
    status: 'confirmed',
    sort_order: 0,
    archived: false,
    is_gsn: true,
    proforma_id: p.id,
    check_paid: false,
    check_suppliers_paid: false,
    check_delivered: false,
    check_archived: false,
    color: '#5b8def',
  });
  return error ? error.message : null;
}
