import { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { toEn } from '../lib/dogEn';
import { watchRows } from '../lib/dogLocal';
import { forSuppliers, offerLists, type Offer, type OfferRow } from '../lib/offerLists';
import { offerExcel, offerPdf } from '../lib/offerFiles';

/** Lists for the clients: articles they take most, without prices and quantities; Excel or PDF for each. */
export default function DogOffers({ owner }: { owner: string }) {
  const [list, setList] = useState<Offer[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let on = true;
    watchRows(owner).then(d => { if (on) setList(offerLists(d)); }, () => { if (on) setNote('Не удалось прочитать заказы. Проверьте интернет'); });
    return () => { on = false; };
  }, [owner]);
  async function save(name: string, rows: OfferRow[], pdf: boolean) {
    setNote(''); setBusy(name + pdf);
    try { await (pdf ? offerPdf : offerExcel)(name, rows); } catch { setNote('Файл не сохранился. Попробуйте ещё раз'); }
    setBusy('');
  }
  const line = (name: string, title: string, sub: string, rows: OfferRow[]) => (
    <div key={name} className="flex items-center gap-1.5 px-4 py-2">
      <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium leading-snug text-zinc-900">{title}</span><span className="block text-[13px] leading-snug text-zinc-500">{sub}</span></span>
      <button type="button" disabled={!!busy} onClick={() => void save(name, rows, false)} aria-label={`Excel: ${title}`} className="flex h-8 items-center gap-1 rounded-full bg-zinc-100 px-3 text-[12.5px] font-medium text-zinc-700 hover:bg-zinc-200 disabled:opacity-50"><FileSpreadsheet size={14} />Excel</button>
      <button type="button" disabled={!!busy} onClick={() => void save(name, rows, true)} aria-label={`PDF: ${title}`} className="flex h-8 items-center gap-1 rounded-full bg-zinc-100 px-3 text-[12.5px] font-medium text-zinc-700 hover:bg-zinc-200 disabled:opacity-50"><FileText size={14} />{busy === `${name}true` ? '…' : 'PDF'}</button>
    </div>
  );
  const all = list ? forSuppliers(list) : [];
  return (
    <div className="min-h-[25vh] flex-1 overflow-y-auto pb-2">
      {note && <p className="px-4 pt-3 text-[12.5px] text-red-500">{toEn(note)}</p>}
      {!list && !note && <p className="px-4 pt-3 text-[13px] text-zinc-500">Составляю…</p>}
      {list && !list.length && <p className="px-4 pt-3 text-[13px] text-zinc-500">Подтверждённых заказов пока нет.</p>}
      {list && list.length > 0 && <>
        <p className="px-4 pt-3 text-[13px] text-zinc-500">Только артикулы, без цен и количества. Сначала то, что клиент берёт чаще, потом ходовое у других.</p>
        <h3 className="px-4 pb-1.5 pt-4 text-[13px] font-semibold text-zinc-500">Запросить у поставщиков</h3>
        {line('suppliers', 'Все артикулы вместе', `Артикулов: ${all.length}`, all)}
        <h3 className="px-4 pb-1.5 pt-4 text-[13px] font-semibold text-zinc-500">Предложить клиентам <span className="font-normal text-zinc-400">{list.length}</span></h3>
        {list.map(o => line(o.client, o.client, `Брал раньше: ${o.own}${o.rows.length > o.own ? `, ходовых: ${o.rows.length - o.own}` : ''}`, o.rows))}
      </>}
    </div>
  );
}
