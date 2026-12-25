import { useEffect, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import { boardOf, loadOrderLines, type Board } from '../lib/orderBoard';
import OrderLists from './OrderLists';
import { watchRows } from '../lib/dogLocal';

const num = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

/** Everything about the prices of the order: who is cheaper, totals of every supplier, savings and advice. */
export default function OrderBoard({ id, owner, tick, onAsk }: { id: string; owner: string; /** changes when something may have been written */ tick: string; onAsk: (text: string) => void }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let on = true;
    const load = () => Promise.all([loadOrderLines(id, owner), watchRows(owner).catch(() => null)]).then(([o, past]) => { if (on) { setBoard(boardOf(id, o, past)); setFailed(false); } }, () => { if (on) setFailed(true); });
    void load();
    const again = () => { if (document.visibilityState === 'visible') void load(); }, t = setInterval(again, 15000); // saved in the form beside
    return () => { on = false; clearInterval(t); };
  }, [id, owner, tick]);
  if (failed && !board) return <p className="p-5 text-[13px] text-red-500">Не удалось прочитать заказ. Проверьте интернет.</p>;
  if (!board) return <p className="p-5 text-[13px] text-zinc-500">Считаю…</p>;
  const { totals: t, currency: c, suppliers: s } = board;
  const facts: [string, string, string][] = [
    ['Закуп', num(t.buy), t.without_buy ? `без цены строк: ${t.without_buy}` : c], ['Продажа', num(t.sale), t.without_sale ? `без цены строк: ${t.without_sale}` : c],
    ['Прибыль по товарам', t.profit === null ? '—' : num(t.profit), t.profit === null ? 'заполните цены' : `${c}, без расходов`], ['Наценка', t.margin_percent === null ? '—' : `${num(t.margin_percent)}%`, ''], ['Можно сэкономить', num(board.save), c],
  ];
  const th = 'whitespace-nowrap bg-zinc-50 px-3 py-2 font-medium text-zinc-500', td = 'whitespace-nowrap px-3 py-2 text-right tabular-nums';
  return (
    <div className="p-4 sm:p-5">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        {facts.map(([name, v, sub]) => <div key={name} className="rounded-xl border border-zinc-200 px-3 py-2"><p className="text-[12px] text-zinc-500">{name}</p><p className="text-[17px] font-semibold tabular-nums text-zinc-900">{v}</p><p className="min-h-[16px] text-[11.5px] text-zinc-400">{sub}</p></div>)}
      </div>
      {board.advice.length > 0 && <>
        <h3 className="pb-1.5 pt-4 text-[13px] font-semibold text-zinc-900">Рекомендации</h3>
        <div className="space-y-1.5">{board.advice.map(a => (
          <div key={a.text} className="flex items-center gap-2.5 rounded-xl bg-accent-50 px-3 py-2 text-[13px] text-zinc-800"><Lightbulb size={15} className="shrink-0 text-accent-600" /><span className="min-w-0 flex-1">{a.text}</span>{a.ask && <button type="button" onClick={() => onAsk(a.ask!)} className="h-8 shrink-0 rounded-full bg-accent-600 px-4 text-[14px] font-medium text-white transition active:scale-[0.97] hover:bg-accent-700">Сделать</button>}</div>
        ))}</div>
      </>}
      <h3 className="pb-1.5 pt-4 text-[13px] font-semibold text-zinc-900">Цены поставщиков, {c} за штуку</h3>
      {!board.lines.length ? <p className="text-[13px] text-zinc-500">В заказе пока нет товаров.</p> : (
        <div className="overflow-x-auto rounded-xl border border-zinc-200">
          <table className="w-full border-collapse text-[13px]">
            <thead><tr><th className={`${th} text-left`}>Артикул</th><th className={`${th} text-right`}>Кол-во</th>{s.map(x => <th key={x.name} className={`${th} text-right`}>{x.name}</th>)}<th className={`${th} text-right`}>Закуп, сумма</th><th className={`${th} text-right`}>Продажа</th><th className={`${th} text-right`}>Продажа, сумма</th><th className={`${th} text-right`}>Прибыль</th><th className={`${th} text-right`}>Наценка</th></tr></thead>
            <tbody>
              {board.lines.map((l, i) => (
                <tr key={i} className="border-t border-zinc-100">
                  <td className="whitespace-nowrap px-3 py-2"><span className="font-medium text-zinc-900">{l.name || '—'}</span> <span className="text-zinc-400">{l.brand}</span></td><td className={td}>{num(l.quantity)}</td>
                  {l.cells.map((x, k) => <td key={k} className={`${td} ${x?.best ? 'bg-emerald-50 font-semibold text-emerald-700' : 'text-zinc-700'}`}>{x ? <>{num(x.price)}{x.chosen && <span title="Выбран в заказе"> ✓</span>}</> : <span className="text-zinc-300">—</span>}</td>)}
                  <td className={td}>{l.buy > 0 ? num(l.buy * l.quantity) : '—'}</td><td className={td}>{l.sale > 0 ? num(l.sale) : '—'}</td><td className={td}>{l.sale > 0 ? num(l.sale * l.quantity) : '—'}</td>
                  <td className={`${td} ${l.profit !== null && l.profit < 0 ? 'font-semibold text-red-600' : ''}`}>{l.profit === null ? '—' : num(l.profit)}</td><td className={`${td} ${l.margin !== null && l.margin < 0 ? 'font-semibold text-red-600' : ''}`}>{l.margin === null ? '—' : `${num(l.margin)}%`}</td>
                </tr>
              ))}
              <tr className="border-t border-zinc-200 bg-zinc-50 font-semibold text-zinc-900"><td className="px-3 py-2">Итого</td><td className={td}>{num(board.lines.reduce((n, l) => n + l.quantity, 0))}</td>{s.map(x => <td key={x.name} className={td}>{num(x.total)}{x.lines < board.lines.length && <span className="block text-[11.5px] font-normal text-zinc-400">цен {x.lines} из {board.lines.length}</span>}</td>)}<td className={td}>{num(t.buy)}</td><td /><td className={td}>{num(t.sale)}</td><td className={td}>{t.profit === null ? '—' : num(t.profit)}</td><td className={td}>{t.margin_percent === null ? '—' : `${num(t.margin_percent)}%`}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      <OrderLists id={id} owner={owner} tick={tick} onAsk={onAsk} />
      <p className="pt-2 text-[12px] text-zinc-400">✓ выбран в заказе, зелёный — самая низкая цена. Считается по сохранённому заказу.</p>
    </div>
  );
}
