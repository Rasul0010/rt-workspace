import * as XLSX from 'xlsx-js-style';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { downloadBlob } from './download';
import { goodsOf, money, showDay, totalsOf, type StatementOrder } from './supplierStatement';

// PDF and Excel of a supplier's statement, for all orders or for one. They look like the
// statement of a client. No client code of its own, no sale price and no profit is in them.

export interface StatementFile { supplier: string; company: string; currency: string; period: string; orders: StatementOrder[]; /** one order: its parts instead of the list of orders */ single?: boolean }
const today = () => { const d = new Date(); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`; };
const nameOf = (f: StatementFile) => `Statement_${f.supplier}_${f.single ? f.orders[0].number : today()}`.replace(/[\\/:*?"<>|\s]+/g, '_');
const oldFirst = (f: StatementFile) => [...f.orders].reverse();

export async function statementPdf(f: StatementFile): Promise<void> {
  const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ink = '#1f2937', muted = '#9ca3af', sub = '#6b7280', line = '#eceef1', frame = '#e5e7eb';
  try { await Promise.all(['400', '500', '600', '700'].map(w => document.fonts.load(`${w} 10px "Golos Text"`))); } catch { /* fallback */ }
  const num = 'font-variant-numeric:tabular-nums;white-space:nowrap;';
  const label = `font-size:7px;font-weight:500;letter-spacing:.12em;text-transform:uppercase;color:${muted};`;
  const t = totalsOf(f.orders), cur = esc(f.currency), one = f.single ? f.orders[0] : null;
  type Col = { name: string; w?: number; right?: boolean; bold?: boolean };
  const cols: Col[] = one
    ? [{ name: 'No.', w: 34 }, { name: 'Part number', w: 112, bold: true }, { name: 'Brand', w: 78 }, { name: 'Description' }, { name: 'Qty', w: 44, right: true }, { name: 'Price', w: 74, right: true }, { name: 'Amount', w: 84, right: true, bold: true }]
    : [{ name: 'Date', w: 72 }, { name: 'Order No.', bold: true }, { name: 'Items', w: 48, right: true }, { name: 'Amount', w: 96, right: true }, { name: 'Paid', w: 96, right: true }, { name: 'Balance', w: 96, right: true, bold: true }];
  const rows = one
    ? one.lines.map((l, i) => [String(i + 1), l.article, l.brand, l.description, String(l.quantity), money(l.price), money(l.sum)])
    : oldFirst(f).map(o => [showDay(o.date), o.number, String(o.lines.length), money(o.total), o.paid ? money(o.paid) : '', money(o.left)]);
  const side = (i: number) => (i ? 'border-left:1px solid #e2e5e9;' : '');
  const body = rows.map((r, n) => `<tr data-keep style="background:${n % 2 ? '#f3f4f6' : '#fff'};">${r.map((v, i) => `<td style="padding:7px 8px;border-top:1px solid ${line};${side(i)}vertical-align:middle;line-height:1.35;font-size:8.5px;overflow-wrap:anywhere;color:${cols[i].name === 'Paid' ? '#15803d' : ink};${cols[i].bold ? 'font-weight:600;' : ''}${cols[i].right ? `text-align:right;${num}` : ''}">${esc(v) || '—'}</td>`).join('')}</tr>`).join('');
  const sum = (name: string, value: string) => `<tr><td style="padding:3px 0;font-size:8.5px;color:${sub};">${name}</td><td style="padding:3px 0;font-size:8.5px;text-align:right;color:${ink};${num}">${value} ${cur}</td></tr>`;
  const facts = [['Statement date', today()], ...(one ? [['Order No.', one.number], ['Order date', showDay(one.date)]] : [['Period', f.period], ['Orders', String(t.orders)]]), ['Currency', f.currency]];
  const box = document.createElement('div');
  box.innerHTML = `
    <div style="font-family:'Golos Text','Helvetica Neue',Arial,sans-serif;font-size:9px;color:${ink};padding:40px 40px 32px;width:680px;background:#fff;box-sizing:border-box;">
      <div style="font-size:24px;font-weight:500;letter-spacing:-.01em;line-height:1;">${one ? 'Order Statement' : 'Supplier Statement'}</div>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin:24px 0 18px;border:1px solid ${frame};border-radius:12px;padding:14px 16px;">
        <div style="min-width:0;"><div style="${label}">Supplier</div><div style="font-size:18px;font-weight:600;letter-spacing:-.01em;line-height:1.2;margin-top:6px;overflow-wrap:anywhere;">${esc(f.company)}</div></div>
        <table style="border-collapse:collapse;flex-shrink:0;">${facts.map(([k, v]) => `<tr><td style="${label}padding:3px 18px 3px 0;vertical-align:middle;white-space:nowrap;">${k}</td><td style="font-size:10px;padding:3px 0;text-align:right;vertical-align:middle;white-space:nowrap;">${esc(v)}</td></tr>`).join('')}</table>
      </div>
      <div style="border:1px solid ${frame};border-radius:12px;overflow:hidden;">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;"><colgroup>${cols.map(c => `<col${c.w ? ` style="width:${c.w}px;"` : ''}>`).join('')}</colgroup>
          <thead><tr style="background:#eceef1;">${cols.map((c, i) => `<th style="padding:9px 8px;${label}color:${ink};font-weight:600;vertical-align:middle;${side(i)}text-align:${c.right ? 'right' : 'left'};">${c.name}</th>`).join('')}</tr></thead>
          <tbody>${body}</tbody></table>
      </div>
      <div data-keep style="display:flex;justify-content:flex-end;margin-top:16px;">
        <div style="width:250px;border:1px solid ${frame};border-radius:12px;padding:12px 14px;overflow:hidden;">
          <table style="width:100%;border-collapse:collapse;">${t.discount || t.vat ? sum('Goods', money(t.goods)) : ''}${t.discount ? sum('Discount', `− ${money(t.discount)}`) : ''}${t.vat ? sum('VAT 5%', money(t.vat)) : ''}${sum('Total purchased', money(t.total))}${sum('Total paid', t.paid ? `− ${money(t.paid)}` : money(0))}</table>
          <div style="display:flex;justify-content:space-between;align-items:baseline;background:#f3f4f6;border-top:1px solid ${frame};padding:10px 14px;margin:8px -14px -12px;border-radius:0 0 11px 11px;"><span style="${label}color:${sub};">Balance due</span><span style="font-size:15px;font-weight:600;${num}">${money(t.left)} <span style="font-size:9px;font-weight:500;color:${sub};">${cur}</span></span></div>
        </div>
      </div>
      <div data-keep data-tail style="margin-top:30px;padding-top:10px;border-top:1px solid ${line};display:flex;justify-content:space-between;font-size:7.5px;color:${muted};"><span>Please review this statement and contact us if anything does not match your records.</span><span>${today()}</span></div>
    </div>`;
  Object.assign(box.style, { position: 'fixed', left: '-9999px', top: '0', width: '680px', background: '#fff', zIndex: '-1' });
  box.classList.add('rt-classic'); document.body.appendChild(box);
  // html2canvas finds the text line with an inline picture; the site makes pictures blocks and the text would sit low.
  const inline = document.createElement('style'); inline.textContent = 'body > div > img { display: inline !important; }'; document.head.appendChild(inline);
  try {
    const root = box.firstElementChild as HTMLElement, top = root.getBoundingClientRect().top;
    const keep = [...root.querySelectorAll<HTMLElement>('[data-keep]')].map(el => { const r = el.getBoundingClientRect(); return { top: r.top - top, bottom: r.bottom - top, tail: el.hasAttribute('data-tail') }; });
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' }), pageW = pdf.internal.pageSize.getWidth();
    const w = root.offsetWidth, h = root.offsetHeight, mm = pageW / w, pageH = pdf.internal.pageSize.getHeight() / mm;
    // Each page is drawn by itself: one picture of a long statement would be larger than a browser can hold.
    for (let start = 0, page = 0; start < h - 1; page++) {
      if (page) { const rest = keep.filter(b => b.bottom > start + 1); if (rest.length && rest.every(b => b.tail)) break; }
      const space = page ? 28 : 0;
      let end = Math.min(h, start + pageH - space);
      if (end < h) { const cut = keep.filter(b => b.top < end && b.bottom > end && b.top > start + 1); if (cut.length) end = Math.min(...cut.map(b => b.top)); }
      const canvas = await html2canvas(root, { scale: 3, backgroundColor: '#fff', logging: false, y: start, height: end - start });
      if (page) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, space * mm, pageW, (end - start) * mm);
      start = end;
    }
    downloadBlob(pdf.output('blob'), `${nameOf(f)}.pdf`);
  } finally { box.remove(); inline.remove(); }
}

export function statementExcel(f: StatementFile): void {
  const thin = { style: 'thin', color: { rgb: 'E5E7EB' } }, border = { top: thin, bottom: thin, left: thin, right: thin }, font = { name: 'Arial', sz: 10, color: { rgb: '1F2937' } };
  type Cell = XLSX.CellObject | null;
  const c = (v: string | number, s: object = {}): Cell => ({ v, t: typeof v === 'number' ? 'n' : 's', s: { font, ...s } } as XLSX.CellObject);
  const cell = (v: string | number, bold = false) => c(v, { font: { ...font, bold }, border, ...(typeof v === 'number' ? { numFmt: Number.isInteger(v) ? '#,##0' : '#,##0.00' } : {}) });
  const cash = (v: number, bold = false) => c(v, { font: { ...font, bold }, border, numFmt: '#,##0.00' });
  const head = (l: string[]) => l.map(h => c(h, { font: { ...font, bold: true, sz: 9 }, fill: { fgColor: { rgb: 'ECEEF1' } }, border, alignment: { horizontal: 'center' } }));
  const t = totalsOf(f.orders), one = f.single ? f.orders[0] : null, wb = XLSX.utils.book_new();
  const add = (name: string, rows: Cell[][], widths: number[]) => { const ws = XLSX.utils.aoa_to_sheet(rows as XLSX.CellObject[][]); ws['!cols'] = widths.map(wch => ({ wch })); XLSX.utils.book_append_sheet(wb, ws, name); };
  const top: Cell[][] = [[c(one ? 'ORDER STATEMENT' : 'SUPPLIER STATEMENT', { font: { ...font, bold: true, sz: 14 } })], [c(`Supplier: ${f.company}`)], [c(one ? `Order No. ${one.number}, ${showDay(one.date)}` : `Period: ${f.period}`)], [c(`Currency: ${f.currency}`)], []];
  const end = (n: number): Cell[][] => {
    const row = (name: string, v: number, bold = false): Cell[] => [...Array<Cell>(n - 2).fill(null), cell(name, bold), cash(v, bold)];
    return [[], ...(t.discount || t.vat ? [row('Goods', t.goods)] : []), ...(t.discount ? [row('Discount', -t.discount)] : []), ...(t.vat ? [row('VAT 5%', t.vat)] : []), row('Total purchased', t.total, true), row('Total paid', t.paid), row('Balance due', t.left, true)];
  };
  if (one) add('Statement', [...top, head(['No.', 'Part number', 'Brand', 'Description', 'Qty', 'Price', 'Amount']), ...one.lines.map((l, i) => [cell(i + 1), cell(l.article, true), cell(l.brand), cell(l.description), cell(l.quantity), cash(l.price), cash(l.sum)]), ...end(7)], [6, 20, 14, 34, 8, 18, 14]);
  else {
    add('Statement', [...top, head(['Date', 'Order No.', 'Items', 'Amount', 'Paid', 'Balance']), ...oldFirst(f).map(o => [cell(showDay(o.date)), cell(o.number, true), cell(o.lines.length), cash(o.total), cash(o.paid), cash(o.left, true)]), ...end(6)], [12, 20, 8, 14, 18, 14]);
    add('Lines', [head(['Date', 'Order No.', 'Part number', 'Brand', 'Description', 'Qty', 'Price', 'Amount', 'With discount and VAT']), ...oldFirst(f).flatMap(o => o.lines.map(l => [cell(showDay(o.date)), cell(o.number), cell(l.article, true), cell(l.brand), cell(l.description), cell(l.quantity), cash(l.price), cash(l.sum), cash(l.total)]))], [12, 18, 20, 14, 34, 8, 12, 14, 22]);
    add('Parts', [head(['Part number', 'Brand', 'Qty', 'Orders', 'Last price', 'Lowest', 'Highest', 'Total']), ...goodsOf(f.orders).map(g => [cell(g.article, true), cell(g.brand), cell(g.quantity), cell(g.orders), cash(g.last), cash(g.min), cash(g.max), cash(g.total, true)])], [20, 14, 8, 8, 12, 12, 12, 14]);
  }
  downloadBlob(new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${nameOf(f)}.xlsx`);
}
