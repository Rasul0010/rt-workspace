import { supabase } from './supabase';

// Brochures, licences and photos of a supplier. Kept in a private place: opened by a link that works for ten minutes.

const BUCKET = 'supplier-files';
export const FILE_KINDS = [{ id: 'brochure', label: 'Брошюра' }, { id: 'license', label: 'Лицензия' }, { id: 'photo', label: 'Фото' }, { id: 'card', label: 'Визитка' }, { id: 'other', label: 'Другое' }];
export interface SupplierFile { id: string; kind: string; name: string; path: string; size: number; created_at: string }
export const MAX_FILE = 200 * 1024 * 1024;
const PART = 50 * 1024 * 1024; // the most the free plan of Supabase takes in one piece: a bigger file is kept in parts
const partsOf = (f: { path: string; size: number }) => Array.from({ length: Math.max(1, Math.ceil(f.size / PART)) }, (_, i) => (i ? `${f.path}.${i + 1}` : f.path));
const COLS = 'id, kind, name, path, size, created_at';
const kindOf = (f: File) => /licen[sc]e|лиценз|trade.?lic|\bvat\b|\btrn\b/i.test(f.name) ? 'license' : /card|визит/i.test(f.name) ? 'card' : /brochure|catalog|брошюр|каталог|profile/i.test(f.name) ? 'brochure' : f.type.startsWith('image/') ? 'photo' : 'other';

export async function filesOf(owner: string, supplier: string): Promise<SupplierFile[]> {
  const { data, error } = await supabase.from('supplier_files').select(COLS).eq('owner', owner).eq('supplier_id', supplier).order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error('Не удалось загрузить файлы');
  return (data ?? []) as SupplierFile[];
}
/** One part: with the part already sent, and tried again when the connection breaks. */
export async function sendFile(path: string, body: Blob, type: string, onSent: (bytes: number) => void): Promise<void> {
  for (let n = 1; ; n++) {
    const { data } = await supabase.auth.getSession();
    const status = await new Promise<number>(ok => {
      const x = new XMLHttpRequest(), form = new FormData();
      x.open('POST', `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`);
      x.setRequestHeader('Authorization', `Bearer ${data.session?.access_token ?? ''}`);
      x.setRequestHeader('apikey', import.meta.env.VITE_SUPABASE_ANON_KEY as string);
      x.setRequestHeader('x-upsert', n > 1 ? 'true' : 'false'); // the answer to the first try may have been lost
      form.append('cacheControl', '3600'); form.append('', type ? new Blob([body], { type }) : body);
      x.upload.onprogress = p => onSent(Math.min(p.loaded, body.size));
      x.onload = () => ok(x.status); x.onerror = () => ok(0);
      x.send(form);
    });
    if (status >= 200 && status < 300) { onSent(body.size); return; }
    if (n === 3 || (status >= 400 && status < 500 && status !== 408 && status !== 429)) throw new Error(status === 413 ? 'файл слишком большой' : status ? 'не загрузился. Попробуйте ещё раз' : 'не загрузился. Проверьте интернет');
    onSent(0); await new Promise(r => setTimeout(r, 1500 * n));
  }
}
/** Files that belong to no row any more. */
export const takeAway = (paths: string[]) => supabase.storage.from(BUCKET).remove(paths);
async function addFile(owner: string, supplier: string, file: File, onSent: (bytes: number) => void): Promise<void> {
  if (file.size > MAX_FILE) throw new Error('больше 200 МБ');
  const ext = (file.name.match(/\.([a-z\d]{1,8})$/i)?.[1] ?? 'bin').toLowerCase(), path = `${supplier}/${crypto.randomUUID()}.${ext}`, parts = partsOf({ path, size: file.size });
  const clean = () => supabase.storage.from(BUCKET).remove(parts);
  try { for (const [i, p] of parts.entries()) await sendFile(p, file.slice(i * PART, (i + 1) * PART), file.type, n => onSent(i * PART + n)); } catch (e) { void clean(); throw e; }
  const { error } = await supabase.from('supplier_files').insert([{ owner, supplier_id: supplier, kind: kindOf(file), name: file.name.slice(0, 200), path, size: file.size }]);
  if (error) { await clean(); throw new Error('не сохранился. Попробуйте ещё раз'); }
}

// Files go one after another in the background: the card may be closed meanwhile.
export interface Upload { id: number; supplier: string; name: string; /** 0–100 */ done: number; error: string }
let uploads: Upload[] = [], queue: Promise<void> = Promise.resolve(), last = 0;
const heard = new Set<() => void>();
const change = (l: Upload[]) => { uploads = l; heard.forEach(f => f()); };
const stay = (e: BeforeUnloadEvent) => { e.preventDefault(); };
export const uploadsNow = () => uploads;
export const onUploads = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };
export const dropUpload = (id: number) => change(uploads.filter(u => u.id !== id));
export function upload(owner: string, supplier: string, files: File[]): void {
  const mine = files.map(file => ({ file, u: { id: ++last, supplier, name: file.name, done: 0, error: '' } }));
  change([...uploads, ...mine.map(m => m.u)]);
  addEventListener('beforeunload', stay);
  for (const { file, u } of mine) queue = queue.then(async () => {
    const set = (p: Partial<Upload>) => change(uploads.map(x => (x.id === u.id ? { ...x, ...p } : x)));
    let shown = 0;
    try { await addFile(owner, supplier, file, n => { const done = Math.floor(n / Math.max(1, file.size) * 100); if (done !== shown) { shown = done; set({ done }); } }); dropUpload(u.id); } catch (e) { set({ error: (e as Error).message }); }
    if (!uploads.some(x => !x.error)) removeEventListener('beforeunload', stay);
  });
}
export async function setKind(owner: string, id: string, kind: string): Promise<void> {
  const { error } = await supabase.from('supplier_files').update({ kind }).eq('id', id).eq('owner', owner);
  if (error) throw new Error('Не сохранилось. Попробуйте ещё раз');
}
export async function removeFile(owner: string, f: SupplierFile): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).remove(partsOf(f));
  if (error) throw new Error('Не удалось удалить файл');
  const gone = await supabase.from('supplier_files').delete().eq('id', f.id).eq('owner', owner);
  if (gone.error) throw new Error('Не удалось удалить файл');
}
/** Before the supplier himself is deleted: the rows go with him, the files do not. */
export async function removeAllFiles(owner: string, supplier: string): Promise<void> {
  const l = await filesOf(owner, supplier);
  if (l.length && (await supabase.storage.from(BUCKET).remove(l.flatMap(partsOf))).error) throw new Error('Не удалось удалить файлы поставщика');
}
/** A link to open or to save the file. A file in parts is put together here first. */
export async function linkTo(f: Pick<SupplierFile, 'path' | 'size' | 'name'>, download = false, onStep?: (percent: number) => void): Promise<string> {
  const parts = partsOf(f);
  if (parts.length > 1) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(parts, 3600), got: Blob[] = [];
    for (const [i, d] of (data ?? []).entries()) { onStep?.(Math.round(i / parts.length * 100)); const r = d.signedUrl ? await fetch(d.signedUrl).catch(() => null) : null; if (!r?.ok) break; got.push(await r.blob()); }
    if (got.length !== parts.length) throw new Error('Не удалось открыть файл');
    const url = URL.createObjectURL(new Blob(got, { type: got[0].type }));
    setTimeout(() => URL.revokeObjectURL(url), 600_000);
    return url;
  }
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.path, 600, download ? { download: f.name } : undefined);
  if (error || !data) throw new Error('Не удалось открыть файл');
  return data.signedUrl;
}
export async function previews(l: SupplierFile[]): Promise<Record<string, string>> {
  const pics = l.filter(f => /\.(jpe?g|png|webp|gif)$/i.test(f.path) && f.size < 4_000_000); // a huge photo as a small picture would slow the card down
  if (!pics.length) return {};
  const { data } = await supabase.storage.from(BUCKET).createSignedUrls(pics.map(f => f.path), 3600);
  return Object.fromEntries((data ?? []).flatMap((d, i) => (d.signedUrl ? [[pics[i].id, d.signedUrl]] : [])));
}
