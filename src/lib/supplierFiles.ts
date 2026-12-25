import { openPdf } from './bigPdf';
import { supabase } from './supabase';

// Brochures, licences and photos of a supplier. Kept in a private place: opened by a link that works for ten minutes.

const BUCKET = 'supplier-files';
export const FILE_KINDS = [{ id: 'brochure', label: 'Брошюра' }, { id: 'license', label: 'Лицензия' }, { id: 'photo', label: 'Фото' }, { id: 'card', label: 'Визитка' }, { id: 'other', label: 'Другое' }];
export interface SupplierFile { id: string; kind: string; name: string; path: string; size: number; created_at: string }
export const MAX_FILE = 50 * 1024 * 1024; // the most the free plan of Supabase takes; a bigger PDF is made lighter
const COLS = 'id, kind, name, path, size, created_at';
const kindOf = (f: File) => /licen[sc]e|лиценз|trade.?lic|\bvat\b|\btrn\b/i.test(f.name) ? 'license' : /card|визит/i.test(f.name) ? 'card' : /brochure|catalog|брошюр|каталог|profile/i.test(f.name) ? 'brochure' : f.type.startsWith('image/') ? 'photo' : 'other';

export async function filesOf(owner: string, supplier: string): Promise<SupplierFile[]> {
  const { data, error } = await supabase.from('supplier_files').select(COLS).eq('owner', owner).eq('supplier_id', supplier).order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error('Не удалось загрузить файлы');
  return (data ?? []) as SupplierFile[];
}
async function lighter(file: File, onStep?: (s: string) => void): Promise<File> {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new Error(`${file.name}: файл больше 50 МБ. Сжать сам могу только PDF`);
  const doc = await openPdf(file);
  try {
    const b = await doc.light(Array.from({ length: doc.pages }, (_, i) => i + 1), { side: 2000, limit: MAX_FILE * 0.9, onStep: (n, all) => onStep?.(`Сжимаю: страница ${n} из ${all}`) });
    if (b.size > MAX_FILE) throw new Error(`${file.name}: слишком много страниц, разделите файл`);
    return new File([b], file.name, { type: 'application/pdf' });
  } finally { doc.close(); }
}
export async function addFile(owner: string, supplier: string, given: File, onStep?: (s: string) => void): Promise<SupplierFile> {
  const file = given.size > MAX_FILE ? await lighter(given, onStep) : given;
  const ext = (file.name.match(/\.([a-z\d]{1,8})$/i)?.[1] ?? 'bin').toLowerCase(), path = `${supplier}/${crypto.randomUUID()}.${ext}`;
  const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
  if (up.error) throw new Error(`${file.name}: не загрузился. Проверьте интернет`);
  const { data, error } = await supabase.from('supplier_files').insert([{ owner, supplier_id: supplier, kind: kindOf(file), name: file.name.slice(0, 200), path, size: file.size }]).select(COLS).single();
  if (error) { await supabase.storage.from(BUCKET).remove([path]); throw new Error(`${file.name}: не сохранился. Попробуйте ещё раз`); }
  return data as SupplierFile;
}
export async function setKind(owner: string, id: string, kind: string): Promise<void> {
  const { error } = await supabase.from('supplier_files').update({ kind }).eq('id', id).eq('owner', owner);
  if (error) throw new Error('Не сохранилось. Попробуйте ещё раз');
}
export async function removeFile(owner: string, f: SupplierFile): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).remove([f.path]);
  if (error) throw new Error('Не удалось удалить файл');
  const gone = await supabase.from('supplier_files').delete().eq('id', f.id).eq('owner', owner);
  if (gone.error) throw new Error('Не удалось удалить файл');
}
/** Before the supplier himself is deleted: the rows go with him, the files do not. */
export async function removeAllFiles(owner: string, supplier: string): Promise<void> {
  const l = await filesOf(owner, supplier);
  if (l.length && (await supabase.storage.from(BUCKET).remove(l.map(f => f.path))).error) throw new Error('Не удалось удалить файлы поставщика');
}
export async function linkTo(f: SupplierFile, download = false): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.path, 600, download ? { download: f.name } : undefined);
  if (error || !data) throw new Error('Не удалось открыть файл');
  return data.signedUrl;
}
export async function previews(l: SupplierFile[]): Promise<Record<string, string>> {
  const pics = l.filter(f => /\.(jpe?g|png|webp|gif)$/i.test(f.path));
  if (!pics.length) return {};
  const { data } = await supabase.storage.from(BUCKET).createSignedUrls(pics.map(f => f.path), 3600);
  return Object.fromEntries((data ?? []).flatMap((d, i) => (d.signedUrl ? [[pics[i].id, d.signedUrl]] : [])));
}
