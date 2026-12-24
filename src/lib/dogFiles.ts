// Files and photos for Джорджик: made small in the browser and sent with the question. They are
// read once and not stored anywhere; what he found in them stays in the chat.

export type DogFile = { kind: 'image'; name: string; media: 'image/jpeg'; data: string } | { kind: 'pdf'; name: string; data: string } | { kind: 'text'; name: string; text: string };
export const MAX_FILES = 5;
export const MAX_TOTAL = 9_000_000; // characters in one question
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

export async function readFile(file: File): Promise<DogFile> {
  if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(file.name)) return photo(file);
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
    if (file.size > 6_000_000) throw new Error(`${file.name}: файл больше 6 МБ`);
    return { kind: 'pdf', name: file.name, data: await base64(file) };
  }
  if (/\.(xlsx?|csv)$/i.test(file.name)) {
    const { readTable } = await import('./productsExcel');
    const rows = await readTable(file).catch(() => { throw new Error(`Не смог прочитать ${file.name}`); });
    return { kind: 'text', name: file.name, text: rows.slice(0, 600).map(r => r.join('\t')).join('\n').slice(0, 60000) + (rows.length > 600 ? `\n(показаны первые 600 строк из ${rows.length})` : '') };
  }
  if (/\.txt$/i.test(file.name) || file.type.startsWith('text/')) return { kind: 'text', name: file.name, text: (await file.text()).slice(0, 60000) };
  throw new Error(`${file.name}: такой файл не читаю. Можно фото, PDF, Excel`);
}
