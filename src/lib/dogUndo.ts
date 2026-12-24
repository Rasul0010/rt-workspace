import { supabase } from './supabase';
import type { DogAction, Place } from './dogActions';
import { openOrder } from './openOrder';

// «Отмени последнее»: what Джорджик changed is put back. The rows are read before and after his
// change; only the fields he changed go back, and only when nobody changed them since.
// Kept in this tab, the last ten changes.

type Row = Record<string, unknown> & { id: string };
type Table = 'requests' | 'products' | 'clients' | 'proformas' | 'client_transactions' | 'dog_memory';
interface Step { table: Table; id: string | number; before: Record<string, unknown>; after: Record<string, unknown> }
export interface Undo { id: string; what: string; /** a note, a reminder or a memory: put back without «да» */ light: boolean; steps: Step[]; /** where it is seen */ place?: Place | null; /** a memory to forget */ forget?: number; /** why it cannot be put back */ cannot?: string }

const KEY = 'rt_dog_undo';
const list = (): Undo[] => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Undo[]; } catch { return []; } };
const save = (l: Undo[]) => { try { sessionStorage.setItem(KEY, JSON.stringify(l.slice(-10))); } catch { /* no storage: nothing to undo */ } };
export const lastUndo = (): Undo | null => list().pop() ?? null;
export const keepUndo = (u: Omit<Undo, 'id'>) => save([...list(), { ...u, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }]);

const WHAT: Partial<Record<DogAction['type'], string>> = {
  set_reminder: 'напоминание', clear_reminder: 'снятие напоминания', add_note: 'заметку', set_status: 'перенос запроса', close_request: 'отказ по запросу',
  update_price: 'новую цену', update_product: 'изменение товара', update_client: 'изменение клиента', mark_paid: 'отметку оплаты', mark_delivered: 'отметку доставки', add_payment: 'частичную оплату',
};
const LIGHT = ['set_reminder', 'clear_reminder', 'add_note'];
const CANNOT: Partial<Record<DogAction['type'], string>> = {
  confirm_order: 'Последним я подтвердил заказ. Это отмените сами в заказе', create_product: 'Последним я создал артикул. Удалить его можете только вы',
  create_supplier: 'Последним я сохранил поставщика. Удалить его можете только вы',
  create_client: 'Последним я создал клиента. Удалить его можете только вы', create_request: 'Последним я создал запрос. Удалить его можете только вы', create_order: 'Последним я создал заказ. Удалить его можете только вы',
  order_prices: 'Эти цены ещё в открытой смете. Закройте её без сохранения', choose_supplier: 'Это ещё в открытой смете. Закройте её без сохранения', markup: 'Это ещё в открытой смете. Закройте её без сохранения',
};

async function rowsOf(a: DogAction, owner: string): Promise<[Table, Row[]][]> {
  const get = async (table: Table, by: string, value: string): Promise<[Table, Row[]]> => {
    let q = supabase.from(table).select('*').eq(by, value);
    if (table !== 'products') q = q.eq('owner', owner);
    const { data, error } = await q.limit(20);
    if (error) throw error;
    return [table, (data ?? []) as Row[]];
  };
  switch (a.type) {
    case 'set_reminder': case 'clear_reminder': case 'add_note': case 'set_status': case 'close_request': return [await get('requests', 'id', a.id)];
    case 'update_price': case 'update_product': return [await get('products', 'id', a.id)];
    case 'update_client': return [await get('clients', 'code', a.client.trim())];
    case 'mark_paid': case 'mark_delivered': case 'add_payment': return Promise.all([get('proformas', 'id', a.id), get('requests', 'proforma_id', a.id), get('client_transactions', 'proforma_id', a.id)]);
    default: return [];
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Does the change and remembers how to put it back. */
export async function withUndo<T extends { place: Place | null }>(a: DogAction, owner: string, work: () => Promise<T>): Promise<T> {
  const before = await rowsOf(a, owner).catch(() => null), out = await work();
  const who = [a.client, a.article].filter(Boolean)[0], what = `${WHAT[a.type] ?? 'изменение'}${who ? `, ${who}` : ''}`;
  if (CANNOT[a.type]) { keepUndo({ what, light: false, steps: [], cannot: CANNOT[a.type] }); return out; }
  if (!WHAT[a.type]) return out;
  const after = before && await rowsOf(a, owner).catch(() => null);
  const steps = !before || !after ? [] : before.flatMap(([table, rows], i) => rows.flatMap(b => {
    const n = after[i][1].find(r => r.id === b.id), keys = n ? Object.keys(b).filter(k => k !== 'updated_at' && !same(b[k], n[k])) : [];
    if (!n || !keys.length) return [];
    // The date of a price and of the last movement goes back too; an order keeps the new one.
    const old = Object.fromEntries(keys.map(k => [k, b[k]]));
    return [{ table, id: b.id, before: table === 'products' || table === 'requests' ? { ...old, updated_at: b.updated_at } : old, after: Object.fromEntries(keys.map(k => [k, n[k]])) }];
  }));
  keepUndo({ what, light: LIGHT.includes(a.type), steps, place: out.place, ...(steps.length ? {} : { cannot: 'Не смог запомнить, как было. Проверьте сами' }) });
  return out;
}

export async function undo(id: string): Promise<{ said: string; place: Place | null }> {
  const u = list().find(x => x.id === id);
  if (!u) throw new Error('Это уже отменено');
  if (u.cannot) throw new Error(u.cannot);
  if (u.forget !== undefined) {
    const { data, error } = await supabase.from('dog_memory').delete().eq('id', u.forget).select('id');
    if (error) throw new Error('Не получилось. Попробуйте ещё раз');
    save(list().filter(x => x.id !== id));
    return { said: data?.length ? 'Готово, забыл' : 'Этой записи уже нет', place: null };
  }
  const open = openOrder();
  if (open?.dirty && u.steps.some(s => s.id === open.id)) throw new Error('Заказ открыт и в нём есть несохранённое. Сначала сохраните его');
  for (const s of u.steps) {
    const { data, error } = await supabase.from(s.table).select('*').eq('id', s.id).maybeSingle();
    if (error) throw new Error('Не удалось прочитать данные. Проверьте интернет');
    if (!data || Object.keys(s.after).some(k => !same((data as Row)[k], s.after[k]))) throw new Error('После меня это уже изменили, поэтому не трогаю. Исправьте сами');
  }
  const done: Step[] = [];
  for (const s of u.steps) {
    const values = s.table === 'proformas' ? { ...s.before, updated_at: new Date().toISOString() } : s.before;
    const { data, error } = await supabase.from(s.table).update(values).eq('id', s.id).select('id');
    if (error || !data?.length) throw new Error(done.length ? 'Вернул не всё, проверьте запрос и счёт клиента' : 'Не получилось. Попробуйте ещё раз');
    done.push(s);
  }
  save(list().filter(x => x.id !== id));
  return { said: `Готово, отменил ${u.what}`, place: u.place ?? null };
}
export const UNDO = /^(?:(?:джордж\S*|ну|нет|пожалуйста)[\s,]+)*(?:отмени(?:ть|те)?|откати(?:ть)?|верни(?:те)?)\s+(?:это\s+)?(?:(?:сво[её]\s+)?последн\S*(?:\s+(?:действи\S*|изменени\S*|запис\S*))?|(?:всё\s+)?как было|что (?:ты )?(?:сделал|записал|изменил))[\s.!]*$/i;
