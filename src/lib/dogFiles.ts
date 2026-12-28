// Files and photos for Джорджик: made small in the browser and sent with the question. They are
// not stored anywhere; what he found in them stays in the chat. A big table goes whole (bigTable.ts), a big PDF
// goes as light pictures of its pages, a long one as its words (bigPdf.ts): the size of the file itself does not matter.

import { openPdf } from './bigPdf';
import { asTable, brief, MAX_ROWS, pack, toText } from './bigTable';

export type DogFile = { kind: 'table'; name: string; rows: number; brief: string; data: string } | { kind: 'image'; name: string; media: 'image/jpeg'; data: string } | { kind: 'pdf'; name: string; data: string } | { kind: 'text'; name: string; text: string };
export const MAX_SHEETS = 8;
export const MAX_PARTS = 50; // sheets and files in one question; more than ten go by parts (dogParts.ts)
export const MAX_TOTAL = 60_000_000; // characters in all
export const FILE_TYPES = 'image/*,.pdf,.xlsx,.xls,.csv,.txt';
const SIDE = 1568; // what the AI sees anyway

export const sizeOf = (f: DogFile) => (f.kind === 'text' ? f.text.length : f.data.length);
const base64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(r.error); r.readAsDataURL(b); });

async function photo(file: File): Promise<DogFile> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, SIDE / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return { kind: 'image', name: file.name || 'фото', media: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] };
  } catch { throw new Error(`Не смог открыть фото ${file.name}. Пришлите JPG или PNG`); } finally { URL.revokeObjectURL(url); }
}

const SMALL_ROWS = 600, SMALL = 60_000; // fits into the question itself
async function table(name: string, rows: string[][]): Promise<DogFile> {
  if (rows.length <= SMALL_ROWS) { const text = rows.map(r => r.join('\t')).join('\n'); if (text.length <= SMALL) return { kind: 'text', name, text }; }
  if (rows.length > MAX_ROWS) throw new Error(`${name}: строк ${rows.length.toLocaleString('ru-RU')}, а читаю до ${MAX_ROWS.toLocaleString('ru-RU')}`);
  const t = asTable(name, rows);
  return { kind: 'table', name, rows: t.rows.length, brief: JSON.stringify(brief(t)), data: await pack(toText(t)) };
}

const PLAIN = 6_000_000, PAGES = 40; // a PDF up to this goes as it is; more pages as pictures would cost dollars
const LIGHT = 4_600_000; // bytes of a light PDF, with room for the letters around it

async function pdf(file: File, onStep?: (s: string) => void): Promise<DogFile[]> {
  const whole = async (): Promise<DogFile[]> => [{ kind: 'pdf', name: file.name, data: await base64(file) }];
  let doc;
  try { doc = await openPdf(file); } catch (e) { if (file.size <= PLAIN && !/парол/.test((e as Error).message)) return whole(); throw e; }
  try {
    const all = doc.pages, light = async (pages: number[], name: string, numbered = false): Promise<DogFile> => ({ kind: 'pdf', name, data: await base64(await doc.light(pages, { side: SIDE, limit: LIGHT, numbered, onStep: (n, of) => onStep?.(`Готовлю страницу ${n} из ${of}`) })) });
    if (all <= PAGES) return file.size <= PLAIN ? await whole() : [await light(Array.from({ length: all }, (_, i) => i + 1), file.name)];
    const rows: string[][] = [['Страница', 'Текст']], bare: number[] = [];
    for (let n = 1; n <= all; n++) {
      if (n % 10 === 1) onStep?.(`Читаю страницу ${n} из ${all}`);
      const lines = await doc.words(n);
      if (lines.join('').length < 40) bare.push(n);
      for (const l of lines) for (let i = 0; i < l.length; i += 190) rows.push([String(n), l.slice(i, i + 190)]);
    }
    const out: DogFile[] = rows.length > 1 ? [await table(`${file.name}, текст всех ${all} страниц`, rows)] : [];
    if (bare.length) out.push(await light(bare.slice(0, PAGES), `${file.name}, ${bare.length > PAGES ? `первые ${PAGES} из ${bare.length} страниц` : `страницы (${bare.length})`} без текста`, true));
    return out;
  } finally { doc.close(); }
}

export async function readFile(file: File, onStep?: (s: string) => void): Promise<DogFile[]> {
  if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(file.name)) return [await photo(file)];
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return pdf(file, onStep);
  if (/\.(xlsx?|csv)$/i.test(file.name)) {
    const { readSheets } = await import('./productsExcel');
    const sheets = await readSheets(file).catch(() => { throw new Error(`Не смог прочитать ${file.name}`); });
    if (!sheets.length) throw new Error(`${file.name}: файл пустой`);
    return Promise.all(sheets.slice(0, MAX_SHEETS).map(s => table(sheets.length > 1 ? `${file.name}, лист ${s.name}` : file.name, s.rows)));
  }
  if (/\.txt$/i.test(file.name) || file.type.startsWith('text/')) {
    const text = await file.text();
    return [text.length <= SMALL ? { kind: 'text', name: file.name, text } : await table(file.name, text.split(/\r?\n/).filter(l => l.trim()).map(l => l.split('\t').map(c => c.trim())))];
  }
  throw new Error(`${file.name}: такой файл не читаю. Можно фото, PDF, Excel`);
}
