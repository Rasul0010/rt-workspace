import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PlusCircle, Download, FileText, X } from 'lucide-react';
import { ADD_ROW, GROUP, GROUP_TITLE } from '../lib/sheet';
import { FILE_KINDS, dropUpload, filesOf, onUploads, upload, uploadsNow, linkTo, previews, removeFile, setKind, type SupplierFile } from '../lib/supplierFiles';

const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);

/** Brochures, licences, photos of a saved supplier. Written at once, without «Сохранить» of the card. */
export default function SupplierFiles({ owner, supplier }: { owner: string; supplier: string }) {
  const [files, setFiles] = useState<SupplierFile[] | null>(null);
  const [pics, setPics] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [sure, setSure] = useState('');
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const fail = (e: unknown) => setError((e as Error).message);
  useEffect(() => { let on = true; filesOf(owner, supplier).then(l => { if (on) { setFiles(l); void previews(l).then(p => { if (on) setPics(p); }, () => undefined); } }, e => { if (on) fail(e); }); return () => { on = false; }; }, [owner, supplier]);
  // They go on when the card is closed; a finished one appears in the list.
  const going = useSyncExternalStore(onUploads, uploadsNow).filter(u => u.supplier === supplier), left = going.filter(u => !u.error).length, was = useRef(left);
  useEffect(() => { if (left < was.current) filesOf(owner, supplier).then(l => { setFiles(l); void previews(l).then(setPics, () => undefined); }, fail); was.current = left; }, [left, owner, supplier]);
  const add = (list: File[]) => { if (list.length && files) { setError(''); upload(owner, supplier, list); } };
  // The window is opened before the link is ready, otherwise Safari blocks it.
  function open(f: SupplierFile) { const w = window.open('', '_blank'); if (w) w.opener = null; linkTo(f, false, n => setNote(`Открываю… ${n}%`)).finally(() => setNote('')).then(u => { if (w) w.location.href = u; else window.location.href = u; }, e => { w?.close(); fail(e); }); }
  function save(f: SupplierFile) { linkTo(f, true, n => setNote(`Скачиваю… ${n}%`)).finally(() => setNote('')).then(u => { const a = document.createElement('a'); a.href = u; if (u.startsWith('blob:')) a.download = f.name; a.click(); }, fail); }
  return (
    <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); add([...e.dataTransfer.files]); }} className={over ? 'rounded-2xl ring-2 ring-accent-500' : ''}>
      <h3 className={GROUP_TITLE}>Файлы</h3>
      <div className={GROUP}>
      {going.map(u => (
        <div key={`up${u.id}`} className="flex items-center gap-3 py-2.5 pl-4 pr-3">
          <span className="min-w-0 flex-1"><span className="block truncate text-[15px] text-zinc-900">{u.name}</span>
            {u.error ? <span className="block text-[13px] text-red-600">{u.error}</span> : <span role="progressbar" aria-valuenow={u.done} aria-label={`Загрузка ${u.name}`} className="mt-1.5 block h-1 overflow-hidden rounded-full bg-black/[0.08]"><span className="block h-full rounded-full bg-accent-600 transition-[width] duration-300" style={{ width: `${u.done}%` }} /></span>}</span>
          {u.error ? <button type="button" onClick={() => dropUpload(u.id)} aria-label={`Убрать ${u.name}`} className="shrink-0 rounded-full p-1.5 text-zinc-400"><X size={14} /></button> : <span className="w-10 shrink-0 text-right text-[13px] tabular-nums text-zinc-500">{u.done}%</span>}
        </div>
      ))}
      {(files ?? []).map(f => (
        <div key={f.id} className="flex items-center gap-2 py-2.5 pl-4 pr-3">
          <button type="button" onClick={() => open(f)} title="Открыть" className="flex min-w-0 flex-1 items-center gap-3 text-left">
            {pics[f.id] ? <img src={pics[f.id]} alt="" loading="lazy" decoding="async" className="h-9 w-9 shrink-0 rounded-[10px] object-cover" /> : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-accent-600"><FileText size={18} className="text-white" /></span>}
            <span className="min-w-0"><span className="block truncate text-[15px] text-zinc-900">{f.name}</span><span className="block text-[13px] text-zinc-500">{size(f.size)}</span></span>
          </button>
          <select value={f.kind} aria-label={`Что это: ${f.name}`} onChange={e => { const kind = e.target.value, was = f.kind; setFiles(l => (l ?? []).map(x => (x.id === f.id ? { ...x, kind } : x))); setKind(owner, f.id, kind).catch(x => { setFiles(l => (l ?? []).map(y => (y.id === f.id ? { ...y, kind: was } : y))); fail(x); }); }} className="h-8 max-w-[104px] shrink-0 cursor-pointer rounded-lg border-0 bg-transparent px-1 text-right text-[14px] text-zinc-500 outline-none">{FILE_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
          {sure === f.id ? <button type="button" onClick={() => { setSure(''); removeFile(owner, f).then(() => setFiles(l => (l ?? []).filter(x => x.id !== f.id)), fail); }} className="h-7 shrink-0 rounded-full bg-red-50 px-2.5 text-[12px] font-medium text-red-600">Удалить</button> : <>
            <button type="button" onClick={() => save(f)} title="Скачать" aria-label={`Скачать ${f.name}`} className="shrink-0 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><Download size={14} /></button>
            <button type="button" onClick={() => setSure(f.id)} title="Удалить файл" aria-label={`Удалить файл ${f.name}`} className="shrink-0 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><X size={14} /></button>
          </>}
        </div>
      ))}
      <input ref={picker} type="file" multiple className="hidden" aria-label="Файлы поставщика" onChange={e => { const l = [...(e.target.files ?? [])]; e.target.value = ''; add(l); }} />
      <button type="button" disabled={!files} onClick={() => picker.current?.click()} className={ADD_ROW}><PlusCircle size={20} />Добавить файлы</button>
      </div>
      <p className="px-4 pt-2 text-[13px] text-zinc-500">{note || (left ? 'Карточку можно закрыть, загрузка продолжится.' : 'До 200 МБ каждый.')}</p>
      {error && <p className="px-4 pt-2 text-[13px] text-red-600">{error}</p>}
    </div>
  );
}
