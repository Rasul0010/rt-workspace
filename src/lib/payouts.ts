import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { payerIsOff } from './payerSwitch';
import type { Cover } from './paySupplier';
import type { Ready } from './supplierDelivery';

// The cash for a supplier is given out by the bookkeeper. He gets the ID of the receiver, his number and the sum,
// never the supplier or the order: his account reads only payer_list() (supabase/payouts.sql).

const BUCKET = 'payout-ids', FAILED = 'Не сохранилось. Проверьте интернет и попробуйте ещё раз';
export const ID_TYPES = 'image/*,application/pdf', MOST_PHOTOS = 4;
export interface Receiver { phone: string; photos: string[] }
/** 'card': he withdraws it from a card; 'note': only a message, done = read. */
export type PayoutKind = 'out' | 'in' | 'own' | 'card' | 'note';
export interface Payout { /** what «Бухгалтер» knows about it */ book?: string; id: string; /** none: asked without a supplier */ proforma_id: string | null; supplier: string | null; off_state?: string; /** 'in': the bookkeeper takes the money from somebody; 'own': it is for himself */ kind: PayoutKind; /** the bookkeeper could not give it: why and when. It still waits */ failed?: string; failed_at?: string | null; name: string; note: string; sum: number; phone: string; photos: string[]; sent_at: string; done_at: string | null; /** taken when the money was given */ proof: string[]; off_at: string | null; /** the order was marked as paid by itself */ settled?: unknown; proformas?: { number: string | null; client_code: string | null } | null }
/** Why the money could not be given. Anything else is what the bookkeeper wrote himself. */
export const FAIL_WHY: { id: string; name: string }[] = [{ id: 'absent', name: 'Не пришёл' }, { id: 'id', name: 'Не тот ID' }, { id: 'cash', name: 'Не хватает денег' }];
export const failName = (f: string) => FAIL_WHY.find(w => w.id === f)?.name ?? f;
export type PayerRow = Omit<Payout, 'proforma_id' | 'supplier' | 'off_at' | 'off_state' | 'settled' | 'proformas'>;
const off = (e: { code?: string } | null) => e?.code === 'PGRST205' || e?.code === '42P01' || e?.code === 'PGRST202';
const COLS = 'id, proforma_id, supplier, sum, phone, photos, sent_at, done_at, proof, kind, name, note, off_at, settled, proformas (number, client_code)', FAILS = ', failed, failed_at, book';

/** A photo of the phone is made smaller, and what is written inside it (the place, the camera) goes away. The name of the file is not kept: it may tell the supplier. */
async function asSent(f: File): Promise<{ body: Blob; ext: string }> {
  if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) { if (f.size > 15 * 1024 * 1024) throw new Error('Файл больше 15 МБ'); return { body: new Blob([f], { type: 'application/pdf' }), ext: 'pdf' }; }
  const img = await createImageBitmap(f).catch(() => null);
  if (!img) throw new Error('Не удалось открыть фото. Подойдёт фото JPG, PNG или PDF');
  const k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); img.close();
  const body = await new Promise<Blob | null>(ok => c.toBlob(ok, 'image/jpeg', 0.88));
  if (!body) throw new Error('Не удалось открыть фото. Подойдёт фото JPG, PNG или PDF');
  return { body, ext: 'jpg' };
}
/** The name comes from the picture itself: the same ID added twice is one file, so the bookkeeper sees one person with one sum. */
export async function addPhoto(f: File): Promise<string> {
  const { body, ext } = await asSent(f), path = `${[...new Uint8Array(await crypto.subtle.digest('SHA-256', await body.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('')}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: body.type, upsert: true });
  if (error) throw new Error('Фото не загрузилось. Проверьте интернет и попробуйте ещё раз');
  return path;
}
/** The photo of the moment the money is given. */
export async function addProof(f: File): Promise<string> {
  const { body, ext } = await asSent(f), path = `proof/${crypto.randomUUID()}.${ext}`, { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: body.type });
  if (error) throw new Error('Фото не загрузилось. Проверьте интернет и попробуйте ещё раз');
  return path;
}
const links = new Map<string, { url: string; till: number }>();
/** Links that work for an hour. */
export async function photoLinks(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now(), need = [...new Set(paths)].filter(p => !((links.get(p)?.till ?? 0) > now));
  if (need.length) { const { data } = await supabase.storage.from(BUCKET).createSignedUrls(need, 3600); for (const d of data ?? []) if (d.path && d.signedUrl) links.set(d.path, { url: d.signedUrl, till: now + 50 * 60000 }); }
  return Object.fromEntries(paths.flatMap(p => { const l = links.get(p); return l ? [[p, l.url]] : []; }));
}

const digits = (s: string) => s.replace(/\D/g, '').slice(-9);
/** Who comes for the money of every supplier. */
export function useReceivers(owner: string, on = true) {
  const [ready, setReady] = useState<Ready>('wait');
  const [all, setAll] = useState<Record<string, Receiver>>({});
  useEffect(() => {
    if (!on) return;
    let here = true;
    supabase.from('supplier_receivers').select('supplier, phone, photos').eq('owner', owner).limit(1000).then(({ data, error }) => { if (!here) return; if (error) { setReady(off(error) ? 'off' : 'error'); return; } setAll(Object.fromEntries((data ?? []).map(r => [r.supplier as string, { phone: r.phone as string, photos: r.photos as string[] }]))); setReady('ok'); });
    return () => { here = false; };
  }, [owner, on]);
  const of = useCallback((refs: string[]): Receiver => { for (const r of refs) if (all[r]) return all[r]; return { phone: '', photos: [] }; }, [all]);
  /** The ID that is already kept with this number, at any supplier. */
  const known = useCallback((phone: string): string[] => { const d = digits(phone); return (d.length >= 7 && Object.values(all).find(r => r.photos.length && digits(r.phone) === d)?.photos) || []; }, [all]);
  const save = useCallback(async (refs: string[], r: Receiver) => {
    const row = { phone: r.phone.trim(), photos: r.photos }, { error } = await supabase.from('supplier_receivers').upsert([{ owner, supplier: refs[0], ...row, updated_at: new Date().toISOString() }], { onConflict: 'owner,supplier' });
    if (error) throw new Error(FAILED);
    setAll(l => ({ ...l, [refs[0]]: row }));
  }, [owner]);
  return { ready, of, known, save };
}

/** Tried three times: a short break of the internet must not eat the notification. The list shows it anyway. */
const tell = (event: 'new' | 'done' | 'off' | 'failed', ids: string[], left = 2) => { if (payerIsOff()) return; /* nobody is there */ const again = () => { if (left) setTimeout(() => tell(event, ids, left - 1), 4000); }; void supabase.functions.invoke('push', { body: { action: 'payout', event, ids } }).then(({ error }) => { if (error) again(); }, again); };

/** The table «Бухгалтер» must know about every payout at once, not only when it is opened (src/lib/cashBook.ts). true: something was written there. */
let booking: Promise<boolean> | null = null;
function toBook(owner: string): Promise<boolean> {
  const once = async () => { const { syncBook } = await import('./cashBook'); await syncBook(owner).catch(() => syncBook(owner)); return true; };
  return booking ??= once().catch(() => false).finally(() => { booking = null; });
}
/** Not in the table yet: just sent with an order, or done meanwhile. */
const unbooked = (p: Payout) => p.book !== undefined && (p.done_at ? p.book !== 'done' : p.kind === 'out' && !!p.proforma_id && !p.book);

/** What was sent to the bookkeeper. */
export function usePayouts(owner: string, on: boolean) {
  const [ready, setReady] = useState<Ready>('wait');
  const [list, setList] = useState<Payout[]>([]);
  const load = useCallback(async () => {
    const read = (cols: string) => supabase.from('payouts').select(cols).eq('owner', owner).is('off_at', null).order('sent_at', { ascending: false }).limit(1000);
    let { data, error } = await read(COLS + FAILS);
    if (error?.code === '42703') ({ data, error } = await read(COLS)); // payouts.sql is not run again yet
    if (error) { setReady(r => (r === 'ok' ? r : off(error) ? 'off' : 'error')); return; }
    const rows = ((data ?? []) as unknown as Payout[]).map(p => ({ ...p, sum: Number(p.sum) }));
    setList(rows); setReady('ok');
    if (rows.some(unbooked)) void toBook(owner);
  }, [owner]);
  useEffect(() => {
    if (!on) return;
    const f = () => { if (document.visibilityState === 'visible') void load(); };
    f(); const t = setInterval(f, 60000); document.addEventListener('visibilitychange', f);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); };
  }, [on, load]);
  const of = useCallback((order: string, refs: string[]) => list.find(p => p.proforma_id === order && !!p.supplier && refs.includes(p.supplier)) ?? null, [list]);
  const put = async (ids: string[], v: Partial<Payout>, open = true) => { if (!ids.length) return; const q = supabase.from('payouts').update(v).in('id', ids).eq('owner', owner), { error } = await (open ? q.is('done_at', null) : q); if (error) throw new Error(FAILED); await load(); };
  /** The one sent before for the same order is taken back: the bookkeeper must not pay twice. */
  const sendOne = async (order: string, refs: string[], sum: number, r: Receiver, cover: Cover): Promise<string> => {
    const before = list.find(p => p.proforma_id === order && !!p.supplier && refs.includes(p.supplier) && !p.done_at);
    if (before) { const { data, error } = await supabase.from('payouts').update({ off_at: new Date().toISOString() }).eq('id', before.id).is('done_at', null).select('id'); if (error) throw new Error(FAILED); if (!data?.length) { await load(); throw new Error('Бухгалтер уже выдал эти деньги'); } }
    const { data, error } = await supabase.from('payouts').insert([{ owner, proforma_id: order, supplier: refs[0], sum, phone: r.phone.trim(), photos: r.photos, ...cover }]).select('id').single();
    if (error || !data) { await load(); throw new Error('Бухгалтеру не отправлено. Проверьте интернет и попробуйте ещё раз'); }
    return data.id as string;
  };
  const send = async (...job: Parameters<typeof sendOne>) => { tell('new', [await sendOne(...job)]); await load(); };
  /** Several at once: one notification with the whole sum. What was sent before a failure stays sent. */
  const sendMany = async (jobs: (() => Promise<Parameters<typeof sendOne>>)[], onSent: (i: number) => void) => {
    const ids: string[] = [];
    try { for (const [i, job] of jobs.entries()) { ids.push(await sendOne(...await job())); onSent(i); } } finally { if (ids.length) { tell('new', ids); await load(); } }
  };
  /** The owner asks to try once more: the mark of the bookkeeper goes away and he is told. */
  const again = async (ids: string[]) => { await put(ids, { failed: '', failed_at: null }); tell('new', ids); };
  /** Without a supplier and an order: give to somebody, or take from somebody. */
  const ask = async (v: { kind: PayoutKind; sum: number; name: string; phone: string; note: string; photos: string[] }) => {
    const { data, error } = await supabase.from('payouts').insert([{ owner, ...v, name: v.name.trim(), phone: v.phone.trim(), note: v.note.trim() }]).select('id').single();
    if (error || !data) throw new Error('Бухгалтеру не отправлено. Проверьте интернет и попробуйте ещё раз');
    tell('new', [data.id as string]); await load();
  };
  /** Cancelled by the owner. If the bookkeeper has paid it meanwhile, it stays. */
  const takeBack = async (ids: string[]) => {
    if (!ids.length) return;
    const { data, error } = await supabase.from('payouts').update({ off_at: new Date().toISOString(), off_state: 'new' }).in('id', ids).eq('owner', owner).is('done_at', null).select('id');
    if (error) throw new Error(FAILED);
    if (data?.length) { tell('off', data.map(x => x.id as string)); void toBook(owner); }
    await load();
    if ((data?.length ?? 0) < ids.length) throw new Error('Бухгалтер уже закрыл этот запрос');
  };
  return { ready, list, of, send, sendMany, again, ask, load, takeBack, giveBack: (ids: string[]) => put(ids, { off_at: null, off_state: '', done_at: null }, false), close: (ids: string[]) => put(ids, { done_at: new Date().toISOString() }) };
}

/** The cash he has now; null = not known. */
export async function payoutBalance(): Promise<number | null> { const { data, error } = await supabase.rpc('payout_balance'); return error || data === null ? null : Number(data); }

/** The bookkeeper's side. */
export async function payerList(): Promise<PayerRow[]> {
  const { data, error } = await supabase.rpc('payer_list');
  if (error) throw new Error('Не удалось загрузить выплаты. Проверьте интернет');
  return ((data ?? []) as PayerRow[]).map(p => ({ ...p, sum: Number(p.sum) }));
}
/** What the owner has cancelled in the last 3 days. The bookkeeper sees it on top; the owner may delete it earlier. */
export interface Cancelled { id: string; sum: number; kind: PayoutKind; name: string; phone: string; off_at: string; /** only for the owner */ supplier?: string | null }
export async function payerCancelled(): Promise<Cancelled[]> { const { data } = await supabase.rpc('payer_cancelled'); return ((data ?? []) as Cancelled[]).map(p => ({ ...p, sum: Number(p.sum) })); }
export async function ownCancelled(owner: string): Promise<Cancelled[]> {
  const { data } = await supabase.from('payouts').select('id, sum, kind, name, phone, off_at, supplier').eq('owner', owner).eq('off_state', 'new').is('done_at', null).gt('off_at', new Date(Date.now() - 3 * 864e5).toISOString()).order('off_at', { ascending: false }).limit(100);
  return (data ?? []).map(p => ({ ...p, sum: Number(p.sum) })) as Cancelled[];
}
export async function eraseCancelled(owner: string, id: string) {
  const { error } = await supabase.from('payouts').delete().eq('id', id).eq('owner', owner).not('off_at', 'is', null).is('done_at', null);
  if (error) throw new Error('Не удалилось. Проверьте интернет и попробуйте ещё раз');
}
/** A message to the bookkeeper is deleted, read or not. */
export async function eraseNote(owner: string, id: string) {
  const { error } = await supabase.from('payouts').delete().eq('id', id).eq('owner', owner).eq('kind', 'note');
  if (error) throw new Error('Не удалилось. Проверьте интернет и попробуйте ещё раз');
}
async function act(name: string, args: Record<string, unknown>) { const { data, error } = await supabase.rpc(name, args); if (error) throw new Error(FAILED); if (!data) throw new Error('Эту выплату уже изменили. Обновите страницу'); }
export async function payerDone(ids: string[], photo: File | null) { await act('payer_done', { ids, done: true, photos: photo ? [await addProof(photo)] : [] }); tell('done', ids); }
/** The money could not be given. Empty: marked by mistake. */
export async function payerFail(ids: string[], why: string) { await act('payer_fail', { ids, why }); if (why) tell('failed', ids); }
export const payerUndo = (ids: string[]) => act('payer_done', { ids, done: false, photos: [] });

/** The account of the bookkeeper: made by the owner, with a password he types himself. */
export interface PayerAccount { user_id: string; email: string; role: string; supplier_name?: string | null }
/** Everybody but the owner. */
export async function otherAccounts(): Promise<PayerAccount[]> { const { data } = await supabase.from('app_users').select('user_id, email, role, supplier_name').neq('role', 'admin'); return (data ?? []) as PayerAccount[]; }
async function account(body: Record<string, unknown>) {
  const { error } = await supabase.functions.invoke('push', { body });
  if (!error) return;
  const why = await (error as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null;
  throw new Error(why?.error === 'exists' ? 'Такой email уже есть. Возьмите другой' : why?.error === 'bad input' ? 'Проверьте email. Пароль не короче 10 знаков' : 'Не получилось. Попробуйте ещё раз');
}
export const addPayer = (email: string, password: string) => account({ action: 'payer-add', email, password });
export const removePayer = (id: string) => account({ action: 'payer-remove', id });
