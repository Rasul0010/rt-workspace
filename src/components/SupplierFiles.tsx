import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Upload, X } from 'lucide-react';
import { FILE_KINDS, addFile, filesOf, linkTo, previews, removeFile, setKind, type SupplierFile } from '../lib/supplierFiles';

const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);

/** Brochures, licences, photos of a saved supplier. Written at once, without «Сохранить» of the card. */
export default function SupplierFiles({ owner, supplier, onBusy }: { owner: string; supplier: string; onBusy: (on: boolean) => void }) {
  const [files, setFiles] = useState<SupplierFile[] | null>(null);
  const [pics, setPics] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [sure, setSure] = useState('');
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const fail = (e: unknown) => setError((e as Error).message);
  useEffect(() => { let on = true; filesOf(owner, supplier).then(l => { if (on) { setFiles(l); void previews(l).then(p => { if (on) setPics(p); }, () => undefined); } }, e => { if (on) fail(e); }); return () => { on = false; }; }, [owner, supplier]);
  async function add(list: File[]) {
    if (!list.length || note || !files) return;
    setError(''); onBusy(true);
    const bad: string[] = [];
    for (const [i, f] of list.entries()) {
      setNote(`Загружаю ${i + 1} из ${list.length}`);
      try { const x = await addFile(owner, supplier, f, s => setNote(s)); setFiles(l => [x, ...(l ?? [])]); void previews([x]).then(p => setPics(o => ({ ...o, ...p })), () => undefined); } catch (e) { bad.push((e as Error).message); }
    }
    setNote(''); onBusy(false); setError(bad.join('. '));
  }
  // The window is opened before the link is ready, otherwise Safari blocks it.
  function open(f: SupplierFile) { const w = window.open('', '_blank'); if (w) w.opener = null; linkTo(f).then(u => { if (w) w.location.href = u; else window.location.href = u; }, e => { w?.close(); fail(e); }); }
  function save(f: SupplierFile) { linkTo(f, true).then(u => { const a = document.createElement('a'); a.href = u; a.click(); }, fail); }
  return (
    <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files]); }} className={over ? 'rounded-xl ring-2 ring-accent-500 ring-offset-4' : ''}>
      <span className="mb-1 block text-[12.5px] text-zinc-500">Файлы: брошюра, лицензия, фото. До 50 МБ, PDF больше сожму сам</span>
      {(files ?? []).map(f => (
        <div key={f.id} className="flex items-center gap-2.5 border-b border-zinc-100 py-2 last:border-b-0">
          <button type="button" onClick={() => open(f)} title="Открыть" className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
            {pics[f.id] ? <img src={pics[f.id]} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover" /> : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-zinc-100"><FileText size={16} className="text-zinc-500" /></span>}
            <span className="min-w-0"><span className="block truncate text-[13px] text-zinc-900">{f.name}</span><span className="block text-[12px] text-zinc-500">{size(f.size)}</span></span>
          </button>
          <select value={f.kind} aria-label={`Что это: ${f.name}`} onChange={e => { const kind = e.target.value, was = f.kind; setFiles(l => (l ?? []).map(x => (x.id === f.id ? { ...x, kind } : x))); setKind(owner, f.id, kind).catch(x => { setFiles(l => (l ?? []).map(y => (y.id === f.id ? { ...y, kind: was } : y))); fail(x); }); }} className="h-8 shrink-0 rounded-lg border border-zinc-200 bg-white px-1.5 text-[12.5px] text-zinc-700">{FILE_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
          {sure === f.id ? <button type="button" onClick={() => { setSure(''); removeFile(owner, f).then(() => setFiles(l => (l ?? []).filter(x => x.id !== f.id)), fail); }} className="h-7 shrink-0 rounded-full bg-red-50 px-2.5 text-[12px] font-medium text-red-600">Удалить</button> : <>
            <button type="button" onClick={() => save(f)} title="Скачать" aria-label={`Скачать ${f.name}`} className="shrink-0 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><Download size={14} /></button>
            <button type="button" onClick={() => setSure(f.id)} title="Удалить файл" aria-label={`Удалить файл ${f.name}`} className="shrink-0 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><X size={14} /></button>
          </>}
        </div>
      ))}
      <input ref={picker} type="file" multiple className="hidden" aria-label="Файлы поставщика" onChange={e => { const l = [...(e.target.files ?? [])]; e.target.value = ''; void add(l); }} />
      <button type="button" disabled={!!note || !files} onClick={() => picker.current?.click()} className="mt-1.5 flex h-8 items-center gap-1.5 rounded-full bg-black/[0.05] px-3.5 text-[13px] font-medium text-zinc-700 hover:bg-black/[0.08] disabled:opacity-50"><Upload size={14} />{note || 'Добавить файлы'}</button>
      {error && <p className="mt-2 text-[12.5px] text-red-600">{error}</p>}
    </div>
  );
}
