import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, Upload, X } from 'lucide-react';
import { MAX_LIST, PRICE_FIELDS, currencyIn, dropList, guess, itemsOf, listsOf, saveList, type Columns, type PriceField, type PriceListHead } from '../lib/priceImport';

const day = (v: string) => new Date(v).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const many = (n: number) => n.toLocaleString('ru-RU');
interface Draft { name: string; rows: string[][]; head: number; map: Columns; currency: string; brand: string }

/** Price lists in the card of a saved supplier. Each is written at once, without «Сохранить» of the card. */
export default function PriceLists({ owner, supplier, onBusy, onBrands }: { owner: string; supplier: string; onBusy: (on: boolean) => void; /** the brands found in a saved list */ onBrands: (brands: string[]) => void }) {
  const [lists, setLists] = useState<PriceListHead[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusyState] = useState(false);
  const [sure, setSure] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const setBusy = (on: boolean) => { setBusyState(on); onBusy(on); };
  useEffect(() => { let on = true; listsOf(owner, supplier).then(l => { if (on) setLists(l); }, e => { if (on) setError((e as Error).message); }); return () => { on = false; }; }, [owner, supplier]);
  async function open(file: File) {
    setError(''); setNote('Читаю файл…'); setBusy(true);
    try {
      const { readSheets, readTable } = await import('../lib/productsExcel');
      const rows = /\.pdf$/i.test(file.name) ? await readTable(file) : (await readSheets(file)).sort((a, b) => b.rows.length - a.rows.length)[0]?.rows ?? [];
      if (!rows.length) throw new Error('В файле нет таблицы');
      if (rows.length > MAX_LIST + 25) throw new Error(`Строк больше ${many(MAX_LIST)}. Разделите файл`);
      const g = guess(rows);
      setDraft({ name: file.name, rows, head: g.head, map: g.map, currency: currencyIn(rows), brand: '' });
    } catch (e) { setError((e as Error).message || 'Не смог прочитать файл'); }
    setNote(''); setBusy(false);
  }
  async function save() {
    if (!draft || busy) return;
    const { items } = itemsOf(draft.rows, draft.head, draft.map, draft.brand);
    if (!items.length) { setError('Не нашёл ни одного артикула. Проверьте колонку «Артикул»'); return; }
    setBusy(true); setError(''); setNote(`Сохраняю 0 из ${many(items.length)}`);
    try { const l = await saveList(owner, supplier, draft.name, draft.currency, items, n => setNote(`Сохраняю ${many(n)} из ${many(items.length)}`)); setLists(x => [l, ...(x ?? [])]); setDraft(null); const n = new Map<string, number>(); for (const i of items) if (i.brand) n.set(i.brand, (n.get(i.brand) ?? 0) + 1); onBrands([...n].sort((a, b) => b[1] - a[1]).slice(0, 40).map(x => x[0])); } catch (e) { setError((e as Error).message); }
    setNote(''); setBusy(false);
  }
  const choose = (i: number, f: PriceField | '') => setDraft(d => d && { ...d, map: d.map.map((x, j) => (j === i ? f : x === f ? '' : x)) });
  const width = draft ? Math.max(...draft.rows.slice(0, 30).map(r => r.length)) : 0;
  const pill = 'h-8 rounded-full px-3.5 text-[13px] font-medium';
  return (
    <div>
      <span className="mb-1 block text-[12.5px] text-zinc-500">Прайс-листы и наличие</span>
      {(lists ?? []).map(l => (
        <div key={l.id} className="flex items-center gap-2.5 border-b border-zinc-100 py-2 last:border-b-0">
          <FileSpreadsheet size={16} className="shrink-0 text-emerald-600" />
          <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-zinc-900">{l.name || 'Прайс-лист'}</span><span className="block text-[12px] text-zinc-500">{day(l.created_at)} · {many(l.rows)} поз. · {l.currency}</span></span>
          {sure === l.id ? <button type="button" disabled={busy} onClick={() => { setSure(''); dropList(owner, l.id).then(() => setLists(x => (x ?? []).filter(y => y.id !== l.id)), e => setError((e as Error).message)); }} className="h-7 shrink-0 rounded-full bg-red-50 px-2.5 text-[12px] font-medium text-red-600">Удалить</button>
            : <button type="button" onClick={() => setSure(l.id)} title="Удалить прайс-лист" aria-label={`Удалить прайс-лист ${l.name}`} className="shrink-0 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><X size={14} /></button>}
        </div>
      ))}
      <input ref={picker} type="file" accept=".xlsx,.xls,.csv,.pdf" className="hidden" aria-label="Файл прайс-листа" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void open(f); }} />
      {!draft && <button type="button" disabled={busy || !lists} onClick={() => picker.current?.click()} className={`${pill} mt-1.5 flex items-center gap-1.5 bg-black/[0.05] text-zinc-700 hover:bg-black/[0.08] disabled:opacity-50`}><Upload size={14} />Загрузить прайс-лист</button>}
      {draft && (
        <div className="mt-2 rounded-xl border border-zinc-200 p-3">
          <p className="truncate text-[13px] font-medium text-zinc-900">{draft.name} <span className="font-normal text-zinc-500">· {many(draft.rows.length - draft.head - 1)} строк</span></p>
          <p className="text-[12px] text-zinc-500">Проверьте, что в какой колонке</p>
          <div className="mt-2 overflow-x-auto">
            <table className="border-collapse text-[12px]">
              <thead><tr>{Array.from({ length: width }, (_, i) => <th key={i} className="pb-1.5 pr-1.5"><select value={draft.map[i] ?? ''} onChange={e => choose(i, e.target.value as PriceField | '')} aria-label={`Колонка ${i + 1}`} className={`h-8 w-full min-w-[104px] rounded-lg border px-1.5 text-[12px] font-medium ${draft.map[i] ? 'border-accent-500 bg-accent-50 text-accent-600' : 'border-zinc-200 bg-white text-zinc-400'}`}><option value="">Не брать</option>{PRICE_FIELDS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select></th>)}</tr></thead>
              <tbody>{draft.rows.slice(Math.max(0, draft.head), Math.max(0, draft.head) + 5).map((r, n) => <tr key={n} className={n === 0 && draft.head >= 0 ? 'text-zinc-400' : 'text-zinc-700'}>{Array.from({ length: width }, (_, i) => <td key={i} className="max-w-[180px] truncate border-t border-zinc-100 py-1 pr-3">{r[i] ?? ''}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {['AED', 'USD', 'TJS'].map(c => <button key={c} type="button" aria-pressed={draft.currency === c} onClick={() => setDraft(d => d && { ...d, currency: c })} className={`${pill} ${draft.currency === c ? 'bg-accent-600 text-white' : 'bg-black/[0.05] text-zinc-700'}`}>{c}</button>)}
            {!draft.map.includes('brand') && <input value={draft.brand} onChange={e => setDraft(d => d && { ...d, brand: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} placeholder="Бренд для всех строк" aria-label="Бренд для всех строк" className="h-8 min-w-0 flex-1 rounded-full bg-black/[0.05] px-3 text-[16px] outline-none sm:text-[13px]" />}
          </div>
          <div className="mt-3 flex justify-end gap-1.5">
            <button type="button" disabled={busy} onClick={() => { setDraft(null); setError(''); }} className={`${pill} bg-black/[0.05] text-zinc-700 disabled:opacity-50`}>Отмена</button>
            <button type="button" disabled={busy || !draft.map.includes('article')} onClick={() => void save()} className={`${pill} bg-accent-600 text-white hover:bg-accent-700 disabled:opacity-40`}>Сохранить прайс-лист</button>
          </div>
        </div>
      )}
      {note && <p role="status" className="mt-2 text-[12.5px] text-zinc-500">{note}</p>}
      {error && <p className="mt-2 text-[12.5px] text-red-600">{error}</p>}
    </div>
  );
}
