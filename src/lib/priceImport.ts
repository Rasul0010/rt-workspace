import { keyOf, num } from './bigTable';
import { supabase } from './supabase';

// A supplier's price list from a file: which column is what, then all its rows into the base.

export type PriceField = 'article' | 'brand' | 'description' | 'price' | 'stock';
export const PRICE_FIELDS: { id: PriceField; label: string }[] = [{ id: 'article', label: 'Артикул' }, { id: 'brand', label: 'Бренд' }, { id: 'description', label: 'Описание' }, { id: 'price', label: 'Цена' }, { id: 'stock', label: 'В наличии' }];
export type Columns = (PriceField | '')[];
export interface PriceListHead { id: string; name: string; currency: string; rows: number; created_at: string }
export const MAX_LIST = 100_000;

const LOOK: [PriceField, RegExp][] = [
  ['article', /part|артик|article|item\s*(?:no|code|#)|p\s*\/\s*n|^pn$|sku|oem|^ref|код|номер|model/i], ['stock', /stock|qty|quant|avail|qoh|on hand|налич|остат|колич|кол-во|склад/i],
  ['price', /price|цена|цены|^aed|^usd|rate|cost|стоим|\baed\b|\busd\b/i], ['brand', /brand|make|manufact|mfr|бренд|марка|произв/i], ['description', /desc|name|наимен|назван|опис|item|product|товар/i],
];
/** The header row (−1: none) and the first guess of the columns. */
export function guess(rows: string[][]): { head: number; map: Columns } {
  let best = { head: -1, map: (rows[0] ?? []).map(() => '') as Columns, n: 0 };
  rows.slice(0, 25).forEach((r, head) => {
    const map: Columns = r.map(() => '');
    for (const [f, look] of LOOK) { const i = r.findIndex((c, j) => map[j] === '' && c.length < 40 && look.test(c) && num(c) === null); if (i >= 0) map[i] = f; }
    const n = map.filter(Boolean).length + (map.includes('article') ? 2 : 0);
    if (n > best.n && n >= 3) best = { head, map, n };
  });
  return best;
}
export const currencyIn = (rows: string[][]): 'AED' | 'USD' => { const t = rows.slice(0, 25).flat().join(' '); return /usd|\$/i.test(t) && !/aed|dhs|дирх/i.test(t) ? 'USD' : 'AED'; };

export interface PriceItem { key: string; article: string; brand: string; description: string; price: number; stock: number | null }
/** «есть», «in stock» → there is some; «нет», «out of stock» → 0. */
const stockOf = (v: string): number | null => { const t = v.trim(); if (!t) return null; const n = num(t.replace(/^[>+≥\s]+|\+$/g, '')); if (n !== null) return Math.max(0, n); return /^(?:нет|no|out|-|—|0)/i.test(t) ? 0 : null; };
export function itemsOf(rows: string[][], head: number, map: Columns, brandForAll = ''): { items: PriceItem[]; skipped: number } {
  const col = (f: PriceField) => map.indexOf(f), text = (r: string[], f: PriceField, max: number) => (col(f) < 0 ? '' : String(r[col(f)] ?? '').trim().slice(0, max));
  const by = new Map<string, PriceItem>();
  let skipped = 0;
  for (const r of rows.slice(head + 1)) {
    const article = text(r, 'article', 200), key = keyOf(article);
    if (!key || key.length > 120) { if (r.some(c => c)) skipped++; continue; }
    const brand = text(r, 'brand', 120) || brandForAll.trim().slice(0, 120);
    const id = `${key}|${brand.toLowerCase()}`, price = Math.max(0, Math.round((num(text(r, 'price', 40)) ?? 0) * 100) / 100);
    if (!price && by.get(id)?.price) continue; // a repeated row without a price does not erase one
    by.set(id, { key, article, brand, description: text(r, 'description', 400), price, stock: stockOf(text(r, 'stock', 40)) });
  }
  return { items: [...by.values()], skipped };
}

const LIST = 'id, name, currency, rows, created_at';
export async function listsOf(owner: string, supplier: string): Promise<PriceListHead[]> {
  const { data, error } = await supabase.from('supplier_price_lists').select(LIST).eq('owner', owner).eq('supplier_id', supplier).eq('ready', true).order('created_at', { ascending: false });
  if (error) throw new Error('Не удалось загрузить прайс-листы');
  return (data ?? []) as PriceListHead[];
}
export async function dropList(owner: string, id: string): Promise<void> {
  const { data, error } = await supabase.from('supplier_price_lists').delete().eq('owner', owner).eq('id', id).select('id');
  if (error || !data?.length) throw new Error('Не удалось удалить прайс-лист');
}
/** All rows or nothing: a list is used only after its last row is in. */
export async function saveList(owner: string, supplier: string, name: string, currency: string, items: PriceItem[], onStep: (done: number) => void): Promise<PriceListHead> {
  const made = await supabase.from('supplier_price_lists').insert([{ owner, supplier_id: supplier, name: name.slice(0, 200), currency, rows: items.length }]).select('id').single();
  if (made.error) throw new Error('Не получилось сохранить прайс-лист. Проверьте интернет');
  const id = made.data.id as string, parts = Array.from({ length: Math.ceil(items.length / 1000) }, (_, i) => i * 1000);
  let next = 0, done = 0, failed = false;
  const work = async () => {
    while (next < parts.length && !failed) {
      const from = parts[next++], { error } = await supabase.from('supplier_prices').insert(items.slice(from, from + 1000).map(i => ({ ...i, owner, list_id: id })));
      if (error) failed = true; else onStep(done += Math.min(1000, items.length - from));
    }
  };
  await Promise.all([work(), work(), work()]).catch(() => { failed = true; });
  const end = failed ? null : await supabase.from('supplier_price_lists').update({ ready: true }).eq('id', id).eq('owner', owner).select(LIST).single();
  if (!end || end.error) { await supabase.from('supplier_price_lists').delete().eq('id', id).eq('owner', owner); throw new Error('Прайс-лист загрузился не полностью, поэтому не сохранён. Попробуйте ещё раз'); }
  return end.data as PriceListHead;
}
