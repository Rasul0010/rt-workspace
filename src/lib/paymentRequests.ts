import { showDate } from './supplierStatement';
import { supabase } from './supabase';

// Which supplier was sent the payment instructions for which order. Kept in the base for all devices;
// a copy stays here, so a mark is seen at once and is not lost without the internet.
export interface Asked { asked: boolean; sum: number; at: string }
export type AskedMap = Record<string, Asked>;
const KEY = 'rt_payment_requests', UNSENT = 'rt_payment_requests_unsent';
const read = <T,>(k: string, none: T): T => { try { return (JSON.parse(localStorage.getItem(k) ?? 'null') as T) ?? none; } catch { return none; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
/** The day in Dubai, as 30.12.2026. */
export const askedDay = (at: string) => showDate(new Date(Date.parse(at) + 4 * 36e5).toISOString().slice(0, 10));
export const askedKey = (order: string, supplier: string) => `${order}|${supplier}`;
export const askedHere = () => read<AskedMap>(KEY, {});

async function send(owner: string, keys: string[]) {
  const all = askedHere(), rows = keys.filter(k => all[k]).map(k => { const i = k.indexOf('|'); return { owner, proforma_id: k.slice(0, i), supplier: k.slice(i + 1), ...all[k] }; });
  // One by one: an order deleted meanwhile must not hold the others back.
  await Promise.all(rows.map(async r => {
    const { error } = await supabase.from('payment_requests').upsert([r], { onConflict: 'owner,proforma_id,supplier' });
    const k = askedKey(r.proforma_id, r.supplier);
    if ((!error || error.code === '23503') && askedHere()[k]?.at === r.at) write(UNSENT, read<string[]>(UNSENT, []).filter(x => x !== k));
  }));
}
/** Marks (or takes the mark off) here at once, and in the base right after. */
export function setAsked(owner: string, key: string, asked: boolean, sum: number): AskedMap {
  const all = { ...askedHere(), [key]: { asked, sum, at: new Date().toISOString() } };
  write(KEY, all); write(UNSENT, [...new Set([...read<string[]>(UNSENT, []), key])]);
  void send(owner, [key]).catch(() => undefined);
  return all;
}
/** Two names became one supplier: what was asked under the old name is seen under the new one, with its day. */
export function moveAsked(owner: string, from: string, to: string) {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' '), all = askedHere(), moved: AskedMap = {};
  for (const [k, m] of Object.entries(all)) { const i = k.indexOf('|'), key = askedKey(k.slice(0, i), norm(to)); if (m.asked && k.slice(i + 1) === norm(from) && !all[key]?.asked) moved[key] = m; }
  const keys = Object.keys(moved);
  if (!keys.length) return;
  write(KEY, { ...all, ...moved }); write(UNSENT, [...new Set([...read<string[]>(UNSENT, []), ...keys])]);
  void send(owner, keys).catch(() => undefined);
}
/** The marks of all devices. What is not written yet is written now; null = the base does not answer. */
export async function pullAsked(owner: string): Promise<AskedMap | null> {
  const { data, error } = await supabase.from('payment_requests').select('proforma_id, supplier, asked, sum, at').eq('owner', owner);
  if (error) return null;
  const mine = askedHere(), base: AskedMap = Object.fromEntries((data ?? []).map(r => [askedKey(r.proforma_id as string, r.supplier as string), { asked: !!r.asked, sum: Number(r.sum), at: r.at as string }]));
  const newer = read<string[]>(UNSENT, []).filter(k => mine[k] && !(base[k] && Date.parse(base[k].at) >= Date.parse(mine[k].at)));
  for (const k of newer) base[k] = mine[k];
  write(KEY, base); write(UNSENT, newer);
  if (newer.length) void send(owner, newer).catch(() => undefined);
  return base;
}
