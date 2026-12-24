// Big tables (price lists of tens of thousands of rows). They do not fit into a question to the AI, so it gets
// the columns with their totals and asks for what it needs; the search and the sums go here over every row.

export type Row = string[];
export interface Table { name: string; columns: string[]; rows: Row[] }
export interface Extra { title: string; columns: string[]; /** key of an article → cells */ rows: Map<string, string[]> }
export interface TableQuery {
  file?: number; find?: string[]; where?: { column: string; op: string; value?: string }[]; article_column?: string; with?: string;
  minus?: { a: string; b: string }; group_by?: string[]; calc?: { fn: string; column?: string }[]; sort?: { column: string; desc?: boolean }; columns?: string[]; limit?: number;
}
export const MAX_ROWS = 100_000;

/** «1 234,50», «$12.5», «1,234.50 AED» → a number; anything else → null */
export function num(v: string): number | null {
  let t = v.replace(/[\s\u00a0\u202f]/g, '').replace(/^(?:AED|USD|TJS|EUR|RUB|CNY|JPY|Dhs?\.?|[$€₽¥])|(?:AED|USD|TJS|EUR|RUB|CNY|JPY|Dhs?\.?|[$€₽¥]|%)$/gi, '');
  if (!/^-?\d[\d.,]*$/.test(t)) return null;
  const comma = t.lastIndexOf(','), dot = t.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) t = comma > dot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (comma >= 0) t = /^-?\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
/** «R457A-0.5», «r457a 050» → R457A050 */
export const keyOf = (v: string) => v.toUpperCase().replace(/(\d)[.,](\d)(?!\d)/g, '$1$20').replace(/[^\p{L}\d]+/gu, '');
const round = (n: number) => Math.round(n * 100) / 100;

/** The row with the names of the columns is one of the first ten: the fullest one without numbers. */
export function asTable(name: string, all: Row[]): Table {
  let head = -1, best = 1;
  all.slice(0, 10).forEach((r, i) => { const words = r.filter(c => c && num(c) === null).length; if (words > best && !r.some(c => num(c) !== null)) { best = words; head = i; } });
  let width = 0;
  for (const r of all) width = Math.max(width, r.length);
  const seen = new Map<string, number>();
  const columns = Array.from({ length: width }, (_, i) => { const n = (head >= 0 ? all[head][i] : '')?.trim() || `Колонка ${i + 1}`, k = (seen.get(n) ?? 0) + 1; seen.set(n, k); return k > 1 ? `${n} (${k})` : n; });
  return { name, columns, rows: all.slice(head + 1) };
}

/** What the AI reads first: every column counted over all rows, and how the rows look. */
export function brief(t: Table) {
  return {
    rows: t.rows.length,
    columns: t.columns.map((name, i) => {
      let filled = 0, numbers = 0, sum = 0, min = Infinity, max = -Infinity;
      const values = new Map<string, number>();
      for (const r of t.rows) {
        const v = r[i];
        if (!v) continue;
        filled++;
        if (values.size < 20000 || values.has(v)) values.set(v, (values.get(v) ?? 0) + 1);
        const n = num(v);
        if (n !== null) { numbers++; sum += n; if (n < min) min = n; if (n > max) max = n; }
      }
      const often = [...values].sort((a, b) => b[1] - a[1]).slice(0, 8);
      return { name, filled, different: values.size >= 20000 ? 'больше 20000' : values.size, ...(numbers > filled * 0.8 && numbers ? { sum: round(sum), min, max, average: round(sum / numbers) } : often[0]?.[1] > 1 ? { often: often.map(([v, n]) => `${v.slice(0, 40)}: ${n}`) } : {}) };
    }),
    first_rows: [...t.rows.slice(0, 6), ...(t.rows.length > 20 ? [t.rows[t.rows.length >> 1], t.rows[t.rows.length - 1]] : [])].map(r => r.map(c => c.slice(0, 80))),
  };
}

export function runQuery(tables: Table[], q: TableQuery, extras: Record<string, Extra> = {}) {
  const t = tables[(q.file ?? 1) - 1];
  if (!t) return { error: `нет такого файла, файлов: ${tables.length}` };
  let columns = t.columns, rows = t.rows;
  const at = (name: string) => { const i = columns.indexOf(name); if (i >= 0) return i; const j = columns.findIndex(c => c.trim().toLowerCase() === String(name).trim().toLowerCase()); if (j < 0) throw new Error(`нет колонки «${name}». Есть: ${columns.join(', ')}`); return j; };
  try {
    if (q.find?.length) {
      const keys = [...new Set(q.find.map(x => keyOf(String(x))).filter(x => x.length > 1))];
      if (!keys.length) return { error: 'искать нечего' };
      const col = q.article_column ? at(q.article_column) : -1, any = new RegExp(keys.join('|'), 'u'); // keys are only letters and digits
      rows = rows.filter(r => { if (col >= 0) { return any.test(keyOf(r[col] ?? '')); } return r.some(c => !!c && any.test(keyOf(c))); });
    }
    const extra = q.with ? extras[q.with] : undefined;
    if (q.with && !extra) return { error: `нет «${q.with}»` };
    if (extra) {
      if (!q.article_column) return { error: 'укажи article_column' };
      const col = at(q.article_column);
      columns = [...columns, ...extra.columns];
      rows = rows.flatMap(r => { const e = extra.rows.get(keyOf(r[col] ?? '')); return e ? [[...Array.from({ length: t.columns.length }, (_, i) => r[i] ?? ''), ...e]] : []; });
    }
    if (q.minus) {
      const a = at(q.minus.a), b = at(q.minus.b), width = columns.length;
      columns = [...columns, 'разница', 'разница %'];
      rows = rows.flatMap(r => { const x = num(r[a] ?? ''), y = num(r[b] ?? ''); return x === null || y === null ? [] : [[...Array.from({ length: width }, (_, i) => r[i] ?? ''), String(round(x - y)), y ? String(round((x / y - 1) * 100)) : '']]; });
    }
    for (const w of q.where ?? []) {
      const i = at(w.column), v = String(w.value ?? ''), n = num(v), low = v.trim().toLowerCase();
      rows = rows.filter(r => {
        const c = r[i] ?? '', x = num(c);
        switch (w.op) {
          case 'empty': return !c; case 'filled': return !!c;
          case 'contains': return c.toLowerCase().includes(low);
          case '=': return x !== null && n !== null ? x === n : c.trim().toLowerCase() === low;
          case '!=': return x !== null && n !== null ? x !== n : c.trim().toLowerCase() !== low;
          case '>': return x !== null && n !== null && x > n; case '<': return x !== null && n !== null && x < n;
          case '>=': return x !== null && n !== null && x >= n; case '<=': return x !== null && n !== null && x <= n;
          default: throw new Error(`нет условия «${w.op}»`);
        }
      });
    }
    const found = rows.length;
    if (q.group_by?.length || q.calc?.length) {
      const by = (q.group_by ?? []).map(at), calc = (q.calc?.length ? q.calc : [{ fn: 'count' }]).map(c => ({ fn: c.fn, i: c.fn === 'count' ? -1 : at(c.column ?? ''), name: c.fn === 'count' ? 'строк' : `${c.fn} ${c.column}` }));
      const groups = new Map<string, { key: Row; n: number; of: { n: number; sum: number; min: number; max: number; set: Set<string> }[] }>();
      if (!by.length) groups.set('', { key: [], n: 0, of: calc.map(() => ({ n: 0, sum: 0, min: Infinity, max: -Infinity, set: new Set() })) });
      for (const r of rows) {
        const key = by.map(i => r[i] ?? ''), k = key.join('\u0001');
        let g = groups.get(k);
        if (!g) { g = { key, n: 0, of: calc.map(() => ({ n: 0, sum: 0, min: Infinity, max: -Infinity, set: new Set() })) }; groups.set(k, g); }
        g.n++;
        calc.forEach((c, j) => { if (c.i < 0) return; const v = r[c.i] ?? '', o = g.of[j]; if (c.fn === 'unique') { if (v) o.set.add(v); return; } const n = num(v); if (n !== null) { o.n++; o.sum += n; if (n < o.min) o.min = n; if (n > o.max) o.max = n; } });
      }
      const value = (fn: string, g: { n: number }, o: { n: number; sum: number; min: number; max: number; set: Set<string> }) => (fn === 'count' ? g.n : fn === 'unique' ? o.set.size : !o.n ? '' : fn === 'sum' ? round(o.sum) : fn === 'avg' ? round(o.sum / o.n) : fn === 'min' ? o.min : fn === 'max' ? o.max : '');
      columns = [...by.map(i => columns[i]), ...calc.map(c => c.name)];
      rows = [...groups.values()].map(g => [...g.key, ...calc.map((c, j) => String(value(c.fn, g, g.of[j])))]);
    }
    const groups = q.group_by?.length ? rows.length : undefined;
    if (q.sort) {
      const i = at(q.sort.column), d = q.sort.desc ? -1 : 1;
      const keyed = rows.map(r => ({ r, n: num(r[i] ?? ''), s: r[i] ?? '' }));
      keyed.sort((a, b) => (a.n !== null && b.n !== null ? (a.n - b.n) * d : a.n !== null ? -1 : b.n !== null ? 1 : a.s < b.s ? -d : a.s > b.s ? d : 0));
      rows = keyed.map(x => x.r);
    }
    const pick = q.columns?.length ? q.columns.map(at) : columns.map((_, i) => i), limit = Math.min(500, Math.max(1, q.limit ?? 50));
    const out: Row[] = [];
    let size = 0;
    for (const r of rows) { if (out.length >= limit) break; const x = pick.map(i => (r[i] ?? '').slice(0, 200)); size += x.join('').length + x.length * 3; if (size > 60000) break; out.push(x); }
    return { found, ...(groups !== undefined ? { groups } : {}), shown: out.length, columns: pick.map(i => columns[i]), rows: out };
  } catch (e) { return { error: (e as Error).message }; }
}

// One text of all rows, packed for the way.
const flat = (c: string) => c.replace(/[\t\r\n]+/g, ' ');
export const toText = (t: Table) => [t.columns, ...t.rows].map(r => r.map(flat).join('\t')).join('\n');
export function fromText(name: string, text: string): Table { const [head, ...rows] = text.split('\n'); return { name, columns: head.split('\t'), rows: rows.map(r => r.split('\t')) }; }
export async function pack(text: string): Promise<string> {
  const b = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
  return btoa(s);
}
/** A packed text may open to anything: it is stopped at the limit. */
export async function unpack(data: string, limit = 60_000_000): Promise<string> {
  const reader = new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(), dec = new TextDecoder(), out: string[] = [];
  let size = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > limit) { void reader.cancel(); throw new Error('table is too big'); } out.push(dec.decode(value, { stream: true })); }
  return out.join('') + dec.decode();
}
