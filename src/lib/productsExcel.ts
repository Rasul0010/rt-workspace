import { supabase, searchProducts, type Product, type ProductQuery } from './supabase';

export const normKey = (s: unknown) => String(s ?? '').trim().toUpperCase();

/** Runs the jobs a few at a time; returns how many failed. */
export async function runPool<T>(items: T[], size: number, job: (item: T) => Promise<boolean>, onStep?: (done: number) => void): Promise<number> {
  let next = 0, done = 0, failed = 0;
  async function worker() {
    while (next < items.length) {
      const item = items[next++];
      let ok = false;
      try { ok = await job(item); } catch { ok = false; }
      if (!ok) failed++;
      onStep?.(++done);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return failed;
}

/** Every product matching the filters (paged, 1000 at a time). */
export async function fetchAllProducts(f: ProductQuery, onProgress?: (loaded: number, total: number) => void, cap = 200000): Promise<Product[] | null> {
  const out: Product[] = [];
  for (let from = 0; from < cap; from += 1000) {
    const res = await searchProducts(f, from, from + 999);
    if (!res) return null;
    out.push(...res.rows);
    onProgress?.(out.length, res.total);
    if (res.rows.length < 1000) break;
  }
  return out;
}

export async function exportProductsExcel(rows: Product[]) {
  const XLSX = await import('xlsx');
  const head = ['Part Number', 'Brand', 'Description', 'COO', 'UOM', 'AED', 'USD', 'TJS', 'Price date'];
  const body = rows.map(p => [
    p.article, p.brand, p.description, p.origin, p.uom,
    Number(p.price_aed) || '', Number(p.price_usd) || '', Number(p.price_tjs) || '',
    (p.updated_at ?? '').slice(0, 10),
  ]);
  const ws = XLSX.utils.aoa_to_sheet([head, ...body]);
  ws['!cols'] = [{ wch: 22 }, { wch: 22 }, { wch: 50 }, { wch: 14 }, { wch: 7 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Products');
  XLSX.writeFile(wb, `products-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// ── Import ────────────────────────────────────────────────────────────────

type Field = 'article' | 'brand' | 'description' | 'origin' | 'uom' | 'price_aed' | 'price_usd' | 'price_tjs';

const ALIASES: Record<Field, string[]> = {
  article: ['part number', 'partnumber', 'part no', 'part no.', 'part', 'p/n', 'pn', 'article', 'sku', 'артикул', 'номер', 'код', 'part #', 'part no#', 'item no', 'item no.', 'item code', 'oem', 'oem no', 'oem number', 'ref', 'reference', 'каталожный номер'],
  brand: ['brand', 'make', 'manufacturer', 'mfr', 'бренд', 'марка', 'производитель'],
  description: ['description', 'desc', 'name', 'item name', 'item', 'item description', 'product', 'описание', 'наименование', 'название'],
  origin: ['coo', 'origin', 'country', 'страна', 'страна производства'],
  uom: ['uom', 'unit', 'ед', 'ед.', 'ед. изм.', 'единица'],
  price_aed: ['aed', 'price aed', 'цена aed', 'price', 'unit price', 'price (aed)', 'цена', 'цена за ед.'],
  price_usd: ['usd', 'price usd', 'цена usd'],
  price_tjs: ['tjs', 'price tjs', 'цена tjs', 'сомони'],
};

export interface ImportRow {
  article: string;
  brand?: string;
  description?: string;
  origin?: string;
  uom?: 'PCS' | 'CTN' | 'SET';
  price_aed?: number;
  price_usd?: number;
  price_tjs?: number;
}

export interface ParsedFile { rows: ImportRow[]; skipped: number; columns: string[] }

function toPrice(v: unknown): number | undefined {
  if (typeof v === 'number') return v > 0 ? Math.round(v * 100) / 100 : undefined;
  let s = String(v ?? '').replace(/\s/g, '').replace(/[^0-9.,]/g, '');
  // «1,250.00» / «1.250,00» / «1 250» / «12,5»
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.includes(',')) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  const n = parseFloat(s);
  return n > 0 ? Math.round(n * 100) / 100 : undefined;
}

// ── Import: read any table (Excel / CSV / PDF), let the user say which column is what ──

export type ImportField = Field;
export const IMPORT_FIELDS: { id: Field; label: string }[] = [
  { id: 'article', label: 'Артикул' }, { id: 'brand', label: 'Бренд' }, { id: 'description', label: 'Описание' },
  { id: 'origin', label: 'Страна (COO)' }, { id: 'uom', label: 'UOM' },
  { id: 'price_aed', label: 'Цена AED' }, { id: 'price_usd', label: 'Цена USD' }, { id: 'price_tjs', label: 'Цена TJS' },
];
/** Column → field, or '' = «не добавлять». */
export type ColumnMap = (Field | '')[];

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

/** The file as a plain table of text cells (all rows, all columns). */
/** Every sheet of a file that has something in it. */
export async function readSheets(file: File): Promise<{ name: string; rows: string[][] }[]> {
  const XLSX = await import('xlsx'), wb = XLSX.read(await file.arrayBuffer(), { type: 'array', dense: true });
  return wb.SheetNames.flatMap(name => { const rows = clean(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '', raw: true }).map(r => (r ?? []).map(c => String(c ?? '').trim()))); return rows.length ? [{ name, rows }] : []; });
}

export async function readTable(file: File): Promise<string[][]> {
  let rows: string[][];
  if (isPdf(file)) rows = await readPdfTable(file);
  else {
    const XLSX = await import('xlsx'), wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) throw new Error('В файле нет листов');
    rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: true })
      .map(r => (r ?? []).map(c => String(c ?? '').trim()));
  }
  return clean(rows);
}

function clean(rows: string[][]): string[][] {
  rows = rows.filter(r => r.some(c => c));
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  // drop columns that are empty everywhere
  const used = Array.from({ length: width }, (_, i) => rows.some(r => (r[i] ?? '') !== ''));
  return rows.map(r => Array.from({ length: width }, (_, i) => r[i] ?? '').filter((_, i) => used[i]));
}

/** PDF → table: text is grouped into lines by height, and into columns by the empty vertical gaps between them. */
async function readPdfTable(file: File): Promise<string[][]> {
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  type Cell = { x0: number; x1: number; s: string };
  const lines: Cell[][] = [];
  let maxX = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items = (content.items as { str?: string; transform?: number[]; width?: number }[])
      .filter(it => typeof it.str === 'string' && it.str.trim() && it.transform)
      .map(it => ({ x: it.transform![4], y: it.transform![5], w: it.width ?? 0, s: it.str!.trim() }));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const groups: { y: number; items: typeof items }[] = [];
    for (const it of items) {
      const g = groups.find(g => Math.abs(g.y - it.y) <= 3);
      if (g) g.items.push(it); else groups.push({ y: it.y, items: [it] });
    }
    groups.sort((a, b) => b.y - a.y);
    for (const g of groups) {
      g.items.sort((a, b) => a.x - b.x);
      const cells: Cell[] = [];
      for (const it of g.items) {
        const last = cells[cells.length - 1];
        if (last && it.x - last.x1 < 7) { last.s += (it.x - last.x1 > 1 ? ' ' : '') + it.s; last.x1 = Math.max(last.x1, it.x + it.w); }
        else cells.push({ x0: it.x, x1: it.x + it.w, s: it.s });
        maxX = Math.max(maxX, it.x + it.w);
      }
      lines.push(cells);
    }
  }
  // Column borders: x ranges that no cell of a multi-cell line covers.
  const multi = lines.filter(l => l.length >= 2);
  const size = Math.ceil(maxX) + 2;
  const cover = new Array<number>(size).fill(0);
  for (const l of multi) for (const c of l) for (let x = Math.max(0, Math.floor(c.x0)); x < Math.min(size, Math.ceil(c.x1)); x++) cover[x]++;
  const limit = Math.max(0, Math.floor(multi.length * 0.04));
  const cols: [number, number][] = [];
  let start = -1;
  for (let x = 0; x <= size; x++) {
    const on = x < size && cover[x] > limit;
    if (on && start < 0) start = x;
    if (!on && start >= 0) { cols.push([start, x]); start = -1; }
  }
  if (!cols.length) return lines.map(l => [l.map(c => c.s).join(' ')]);
  const colOf = (c: Cell) => {
    const mid = (c.x0 + c.x1) / 2;
    let best = 0, dist = Infinity;
    cols.forEach(([a, b], i) => { const d = mid < a ? a - mid : mid > b ? mid - b : 0; if (d < dist) { dist = d; best = i; } });
    return best;
  };
  return lines.map(l => {
    const row = new Array<string>(cols.length).fill('');
    for (const c of l) { const i = colOf(c); row[i] = row[i] ? `${row[i]} ${c.s}` : c.s; }
    return row;
  });
}

/** The header row (index, or -1 if none) and a first guess of what each column is. */
export function guessColumns(rows: string[][]): { head: number; map: ColumnMap } {
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const map = guessMapping(rows[r]);
    if (map.includes('article')) return { head: r, map };
  }
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const map = guessMapping(rows[r]);
    if (map.filter(Boolean).length >= 2) return { head: r, map };
  }
  return { head: -1, map: new Array(rows[0]?.length ?? 0).fill('') };
}
export function guessMapping(header: string[]): ColumnMap {
  const map: ColumnMap = header.map(() => '');
  (Object.keys(ALIASES) as Field[]).forEach(f => {
    const i = header.findIndex((h, j) => map[j] === '' && ALIASES[f].includes(String(h ?? '').trim().toLowerCase()));
    if (i >= 0) map[i] = f;
  });
  return map;
}

/** Rows below the header → products, using the chosen columns. Empty cells are left out, so they never erase existing data. */
export function rowsFromTable(rows: string[][], head: number, map: ColumnMap): ParsedFile {
  const col = (f: Field) => map.indexOf(f);
  const text = (row: string[], f: Field) => (col(f) < 0 ? '' : String(row[col(f)] ?? '').trim());
  const byKey = new Map<string, ImportRow>();
  let skipped = 0;
  for (let r = head + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const article = text(row, 'article');
    if (!article) { if (row.some(c => String(c ?? '').trim())) skipped++; continue; }
    const item: ImportRow = { article };
    const brand = text(row, 'brand'); if (brand) item.brand = brand;
    const description = text(row, 'description'); if (description) item.description = description;
    const origin = text(row, 'origin'); if (origin) item.origin = origin;
    const uom = text(row, 'uom').toUpperCase(); if (uom === 'PCS' || uom === 'CTN' || uom === 'SET') item.uom = uom;
    (['price_aed', 'price_usd', 'price_tjs'] as const).forEach(k => {
      if (col(k) < 0) return;
      const v = toPrice(row[col(k)]);
      if (v !== undefined) item[k] = v;
    });
    byKey.set(normKey(article) + '|' + normKey(brand), item); // the last row of a repeated article wins
  }
  const columns = IMPORT_FIELDS.filter(f => map.includes(f.id)).map(f => f.label);
  return { rows: [...byKey.values()], skipped, columns };
}

export interface ImportPlan {
  creates: ImportRow[];
  updates: { id: string; patch: Record<string, string | number> }[];
  priceUpdates: number;
  same: number;
}

/** Compares the file with the catalogue: what is new, what changes, what is already the same. */
export async function planImport(rows: ImportRow[], onProgress?: (done: number, total: number) => void): Promise<ImportPlan> {
  const existing = new Map<string, Product[]>();
  const wanted = [...new Set(rows.map(r => r.article))];
  for (let i = 0; i < wanted.length; i += 60) {
    const chunk = wanted.slice(i, i + 60);
    // Stored articles may carry a stray trailing space or a different case.
    const variants = [...new Set(chunk.flatMap(a => [a, a + ' ', a.toUpperCase(), a.toUpperCase() + ' ']))];
    const { data, error } = await supabase.from('products').select('*').in('article', variants);
    if (error) throw new Error('Не удалось прочитать каталог: ' + error.message);
    ((data ?? []) as Product[]).forEach(p => {
      const k = normKey(p.article);
      existing.set(k, [...(existing.get(k) ?? []), p]);
    });
    onProgress?.(Math.min(i + 60, wanted.length), wanted.length);
  }

  const plan: ImportPlan = { creates: [], updates: [], priceUpdates: 0, same: 0 };
  const now = new Date().toISOString();
  for (const r of rows) {
    const cands = existing.get(normKey(r.article)) ?? [];
    const match = r.brand
      ? cands.find(c => normKey(c.brand) === normKey(r.brand)) ?? (cands.length === 1 && !normKey(cands[0].brand) ? cands[0] : undefined)
      : cands[0];
    if (!match) { plan.creates.push(r); continue; }
    const patch: Record<string, string | number> = {};
    (['brand', 'description', 'origin', 'uom'] as const).forEach(k => {
      const v = r[k];
      if (v !== undefined && v.trim() !== String(match[k] ?? '').trim()) patch[k] = v;
    });
    let priceChanged = false;
    (['price_aed', 'price_usd', 'price_tjs'] as const).forEach(k => {
      const v = r[k];
      if (v !== undefined && Math.abs(v - Number(match[k] ?? 0)) > 0.004) { patch[k] = v; priceChanged = true; }
    });
    if (!Object.keys(patch).length) { plan.same++; continue; }
    if (priceChanged) { patch.updated_at = now; plan.priceUpdates++; }
    plan.updates.push({ id: match.id, patch });
  }
  return plan;
}

export async function applyImport(plan: ImportPlan, onProgress?: (done: number, total: number) => void): Promise<{ created: number; updated: number; failed: number }> {
  const total = plan.creates.length + plan.updates.length;
  let done = 0, created = 0, failed = 0;
  for (let i = 0; i < plan.creates.length; i += 500) {
    const chunk = plan.creates.slice(i, i + 500).map(r => ({
      article: r.article, brand: r.brand ?? '', description: r.description ?? '', origin: r.origin ?? '',
      uom: r.uom ?? 'PCS', price: 0, price_aed: r.price_aed ?? 0, price_usd: r.price_usd ?? 0, price_tjs: r.price_tjs ?? 0,
    }));
    const { error } = await supabase.from('products').insert(chunk);
    if (error) failed += chunk.length; else created += chunk.length;
    done += chunk.length;
    onProgress?.(done, total);
  }
  const failedUpdates = await runPool(plan.updates, 6, async u => {
    const { error } = await supabase.from('products').update(u.patch).eq('id', u.id);
    return !error;
  }, () => onProgress?.(++done, total));
  return { created, updated: plan.updates.length - failedUpdates, failed: failed + failedUpdates };
}
