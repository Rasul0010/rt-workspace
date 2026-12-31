import { keeper, keptOf } from './keep';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { othersOf, type Supplier } from './suppliers';
import { linkTo, sendFile, takeAway } from './supplierFiles';

// Where a supplier brings the goods and how, which orders he has brought, and the bank receipts of the payments.
// Kept apart from the order, so saving the order anywhere never loses them.

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** Under what a supplier may be written here: the id first, so a new name of the company loses nothing. New rows take the first one. */
export const refsOf = (s: Supplier | undefined, key: string) => [...new Set([...(s ? [s.id, norm(s.company), norm(s.nick), ...othersOf(s).map(norm)] : []), key])].filter(Boolean);
export interface Place { address: string; how: string }
/** A line that did not come whole: how many came and how many of them are bad. */
export interface Short { id: string; article: string; brand: string; got: number; bad: number }
export interface Brought { day: string; address: string; /** empty: everything came */ missing: Short[] }
/** The row in the order may have been written anew: then it is known by the article and the brand. */
export const sameLine = (s: Short, l: { id: string; article: string; brand: string }) => s.id === l.id || (!!s.article && norm(s.article) === norm(l.article) && norm(s.brand) === norm(l.brand));
/** What is still to come for the order as it is now. */
export const stillShort = (b: Brought | undefined, lines: { id: string; article: string; brand: string; quantity: number }[]) => (b?.missing ?? []).flatMap(s => { const l = lines.find(x => x.id === s.id) ?? lines.find(x => sameLine(s, x)); return l && s.got - s.bad < l.quantity ? [{ ...s, quantity: l.quantity, left: l.quantity - s.got + s.bad }] : []; });
export interface Receipt { id: string; proforma_id: string; supplier: string; name: string; path: string; size: number }
/** off: the tables are not in the base yet. */
export type Ready = 'wait' | 'ok' | 'off' | 'error';
const missing = (e: { code?: string } | null) => e?.code === 'PGRST205' || e?.code === '42P01';
const FAILED = 'Не сохранилось. Проверьте интернет и попробуйте ещё раз';
const first = <T,>(of: Record<string, T>, keys: string[]): T | undefined => { for (const k of keys) if (of[k]) return of[k]; };
async function all<T>(table: string, cols: string, owner: string, by: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(cols).eq('owner', owner).order(by).order('supplier').range(from, from + 999);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if ((data ?? []).length < 1000) return out;
  }
}

/** Addresses and instructions of all suppliers. */
export function usePlaces(owner: string, on = true) {
  const [ready, setReady] = useState<Ready>('wait');
  const [places, setPlaces] = useState<Record<string, Place>>({});
  useEffect(() => {
    if (!on) return;
    let here = true;
    all<Place & { supplier: string }>('supplier_delivery', 'supplier, address, how', owner, 'updated_at').then(l => { if (here) { setPlaces(Object.fromEntries(l.map(r => [r.supplier, { address: r.address, how: r.how }]))); setReady('ok'); } }, e => { if (here) setReady(missing(e) ? 'off' : 'error'); });
    return () => { here = false; };
  }, [owner, on]);
  const of = useCallback((refs: string[]) => first(places, refs), [places]);
  const save = useCallback(async (refs: string[], p: Place) => {
    const row = { address: p.address.trim(), how: p.how.trim() };
    const { error } = await supabase.from('supplier_delivery').upsert([{ owner, supplier: refs[0], ...row, updated_at: new Date().toISOString() }], { onConflict: 'owner,supplier' });
    if (error) throw new Error(FAILED);
    setPlaces(l => ({ ...l, [refs[0]]: row }));
  }, [owner]);
  return { ready, places, of, save };
}
/** An order may go to another place than the rest of the supplier's orders: its own address and instruction. */
export function useOrderPlaces(owner: string) {
  const [ready, setReady] = useState<Ready>('wait');
  const [own, setOwn] = useState<Record<string, Place>>({});
  useEffect(() => {
    let here = true;
    all<Place & { proforma_id: string; supplier: string }>('order_delivery_places', 'proforma_id, supplier, address, how', owner, 'updated_at').then(l => { if (here) { setOwn(Object.fromEntries(l.map(r => [`${r.proforma_id}|${r.supplier}`, { address: r.address, how: r.how }]))); setReady('ok'); } }, e => { if (here) setReady(missing(e) ? 'off' : 'error'); });
    return () => { here = false; };
  }, [owner]);
  const of = useCallback((order: string, refs: string[]) => first(own, refs.map(r => `${order}|${r}`)), [own]);
  /** null or nothing written: the common address of the supplier again. */
  const save = useCallback(async (order: string, refs: string[], p: Place | null) => {
    const row = { address: p?.address.trim() ?? '', how: p?.how.trim() ?? '' }, on = !!(row.address || row.how);
    const { error } = on ? await supabase.from('order_delivery_places').upsert([{ owner, proforma_id: order, supplier: refs[0], ...row, updated_at: new Date().toISOString() }], { onConflict: 'owner,proforma_id,supplier' })
      : await supabase.from('order_delivery_places').delete().eq('owner', owner).eq('proforma_id', order).in('supplier', refs);
    if (error) throw new Error(FAILED);
    setOwn(l => { const n = { ...l }; if (on) n[`${order}|${refs[0]}`] = row; else for (const r of refs) delete n[`${order}|${r}`]; return n; });
  }, [owner]);
  return { ready, own, of, save };
}
/** Which orders were brought. */
/** `at`: the tab. Read again when it changes. */
/** For a report: every order with its supplier, as «order|supplier». */
export async function readBrought(owner: string): Promise<Record<string, Brought>> {
  const rows = await all<Brought & { proforma_id: string; supplier: string }>('order_deliveries', 'proforma_id, supplier, day, address, missing', owner, 'at');
  return Object.fromEntries(rows.map(r => [`${r.proforma_id}|${r.supplier}`, { day: r.day, address: r.address, missing: Array.isArray(r.missing) ? r.missing : [] }]));
}
export function useBrought(owner: string, on: boolean, at = '') {
  const key = `brought|${owner}`;
  const [ready, setReady] = useState<Ready>(() => (keptOf(key) ? 'ok' : 'wait'));
  const [done, setDone] = useState<Record<string, Brought>>(() => keptOf<Record<string, Brought>>(key) ?? {});
  const [checks, setChecks] = useState(true); // the base can keep what is short
  useEffect(() => {
    if (!on) return;
    let here = true;
    type Row = Brought & { proforma_id: string; supplier: string };
    const cols = 'proforma_id, supplier, day, address', read = () => all<Row>('order_deliveries', `${cols}, missing`, owner, 'at').catch(e => { if ((e as { code?: string }).code !== '42703') throw e; if (here) setChecks(false); return all<Row>('order_deliveries', cols, owner, 'at'); });
    const load = () => { const k = keeper(key, ['order_deliveries']); if (document.visibilityState === 'visible') read().then(l => { if (here && !k.fresh()) { load(); return; } if (here) { const by = Object.fromEntries(l.map(r => [`${r.proforma_id}|${r.supplier}`, { day: r.day, address: r.address, missing: Array.isArray(r.missing) ? r.missing : [] }])); k.put(by); setDone(by); setReady('ok'); } }, e => { if (here) setReady(r => (r === 'ok' ? r : missing(e) ? 'off' : 'error')); }); };
    load(); document.addEventListener('visibilitychange', load);
    return () => { here = false; document.removeEventListener('visibilitychange', load); };
  }, [owner, on, at, key]);
  const of = useCallback((order: string, refs: string[]) => first(done, refs.map(r => `${order}|${r}`)), [done]);
  /** null: not brought after all. */
  const mark = useCallback(async (order: string, refs: string[], b: Brought | null, /** the order is over: what the page shows before it goes */ seen?: () => Promise<void>) => {
    const { error } = b ? await supabase.from('order_deliveries').upsert([{ owner, proforma_id: order, supplier: refs[0], day: b.day, address: b.address, ...(checks ? { missing: b.missing } : {}), at: new Date().toISOString() }], { onConflict: 'owner,proforma_id,supplier' })
      : await supabase.from('order_deliveries').delete().eq('owner', owner).eq('proforma_id', order).in('supplier', refs);
    if (error) throw new Error(FAILED);
    const put = () => setDone(l => { const n = { ...l }; for (const r of refs) delete n[`${order}|${r}`]; if (b) n[`${order}|${refs[0]}`] = b; return n; });
    if (seen) void seen().then(put); else put(); // the window closes at once, the row a moment later
  }, [owner, checks]);
  return { ready, checks, of, mark };
}

/** Bank receipts: a photo or a PDF at a payment. Never required. */
export const RECEIPT_TYPES = 'image/*,application/pdf';
const MAX = 20 * 1024 * 1024;
export const receiptWrong = (f: File) => (!/^image\/|pdf$/i.test(f.type) && !/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(f.name) ? 'Подойдёт фото или PDF' : f.size > MAX ? 'Файл больше 20 МБ' : '');
export function useReceipts(owner: string, on: boolean) {
  const [ready, setReady] = useState<Ready>('wait');
  const [list, setList] = useState<Receipt[]>([]);
  useEffect(() => {
    if (!on) return;
    let here = true;
    all<Receipt>('payment_receipts', 'id, proforma_id, supplier, name, path, size', owner, 'created_at').then(l => { if (here) { setList(l); setReady('ok'); } }, e => { if (here) setReady(missing(e) ? 'off' : 'error'); });
    return () => { here = false; };
  }, [owner, on]);
  const of = useCallback((order: string, refs: string[]) => list.filter(r => r.proforma_id === order && refs.includes(r.supplier)), [list]);
  const add = useCallback(async (order: string, refs: string[], f: File) => {
    const wrong = receiptWrong(f);
    if (wrong) throw new Error(wrong);
    const ext = (f.name.match(/\.([a-z\d]{1,8})$/i)?.[1] ?? (/pdf/.test(f.type) ? 'pdf' : 'jpg')).toLowerCase(), path = `receipts/${order}/${crypto.randomUUID()}.${ext}`;
    try { await sendFile(path, f, f.type, () => undefined); } catch { throw new Error('Чек не загрузился. Проверьте интернет и попробуйте ещё раз'); }
    const { data, error } = await supabase.from('payment_receipts').insert([{ owner, proforma_id: order, supplier: refs[0], name: (f.name || `receipt.${ext}`).slice(0, 200), path, size: f.size }]).select('id, proforma_id, supplier, name, path, size').single();
    if (error || !data) { void takeAway([path]); throw new Error('Чек не загрузился. Проверьте интернет и попробуйте ещё раз'); }
    setList(l => [...l, data as Receipt]);
  }, [owner]);
  const remove = useCallback(async (r: Receipt) => {
    // The row first: a file without a row is not seen, a row without a file would not open.
    const { error } = await supabase.from('payment_receipts').delete().eq('id', r.id).eq('owner', owner);
    if (error) throw new Error('Не удалось удалить файл');
    setList(l => l.filter(x => x.id !== r.id)); void takeAway([r.path]);
  }, [owner]);
  return { ready, of, add, remove };
}
/** The window is opened in the press itself, otherwise Safari blocks it. */
export function openReceipt(r: Receipt, fail: (e: Error) => void) {
  const w = window.open('', '_blank'); if (w) w.opener = null;
  linkTo(r).then(u => { if (w) w.location.href = u; else window.location.href = u; }, e => { w?.close(); fail(e as Error); });
}

/** What the supplier has to know to bring the goods of one order. */
export const deliveryText = (order: string, p: Place) => [`*Delivery Instructions*\nOrder Code: *${order}*`, p.address && `*Deliver to:*\n${p.address}`, p.how && `*Instructions:*\n${p.how}`].filter(Boolean).join('\n\n');
