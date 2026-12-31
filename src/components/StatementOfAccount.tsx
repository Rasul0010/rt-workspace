import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, FileText, FileSpreadsheet, ScrollText } from 'lucide-react';
import type * as XLSX from 'xlsx-js-style';
import { supabase, type Client, type Proforma } from '../lib/supabase';
import { downloadBlob } from '../lib/download';
import { invoicePayment, partialPayments } from '../lib/expenseLabels';

// Statement of Account for one client: every invoice (debit) and every payment
// (credit) with a running balance.
//  - Invoices: confirmed, not trashed smetas/invoices of this client code.
//  - Payments: the invoice deposit, the rest of the invoice when it is marked
//    «Оплачено» (on the payment date), and manual entries from the client's
//    «Бухгалтерия» that are not about one of these invoices.

interface ClientTx {
  id: string;
  proforma_id?: string | null;
  date: string;
  amount: number;
  details: string;
  created_at: string;
}

interface Entry {
  key: string;
  date: string;      // YYYY-MM-DD
  order: number;     // keeps invoice → deposit → payment order on the same day
  description: string;
  ref: string;
  debit: number;
  credit: number;
  currency: string;
}

const day = (d: string | null | undefined) => (d ? d.slice(0, 10) : '');
const fmtDate = (d: string) => (d ? d.split('-').reverse().join('.') : '—');
const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);

export default function StatementOfAccount({ client, owner, onClose, year }: { client: Client; owner: string; onClose: () => void; year?: number }) {
  // Opens on the chosen year: earlier years become the opening balance.
  const thisYear = new Date().getFullYear();
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [currency, setCurrency] = useState('');
  const [from, setFrom] = useState(year ? `${year}-01-01` : '');
  const [to, setTo] = useState(year && year < thisYear ? `${year}-12-31` : '');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [{ data: pf }, { data: tx }] = await Promise.all([
        supabase.from('proformas')
          .select('id, number, currency, total_amount, deposit_amount, paid, paid_at, confirmed_at, created_at, extra_delivery_label')
          .eq('owner', owner).eq('client_code', client.code).eq('confirmed', true).eq('trashed', false),
        supabase.from('client_transactions').select('id, proforma_id, date, amount, details, created_at')
          .eq('owner', owner).eq('client_id', client.id),
      ]);
      if (cancelled) return;
      const invoices = (pf ?? []) as Pick<Proforma, 'id' | 'number' | 'currency' | 'total_amount' | 'deposit_amount' | 'paid' | 'paid_at' | 'confirmed_at' | 'created_at' | 'extra_delivery_label'>[];
      const list: Entry[] = [];
      const curCount: Record<string, number> = {};
      for (const p of invoices) {
        const cur = p.currency || 'AED';
        curCount[cur] = (curCount[cur] ?? 0) + 1;
        const invDate = day(p.confirmed_at) || day(p.created_at);
        const total = p.total_amount ?? 0;
        const deposit = Math.min(p.deposit_amount ?? 0, total > 0 ? total : Infinity);
        list.push({ key: `inv-${p.id}`, date: invDate, order: 0, description: 'Invoice', ref: p.number, debit: total, credit: 0, currency: cur });
        if (deposit > 0) {
          list.push({ key: `dep-${p.id}`, date: invDate, order: 1, description: 'Deposit received', ref: p.number, debit: 0, credit: deposit, currency: cur });
        }
        // «Частичная оплата»: each payment on its own date
        partialPayments(p).forEach((x, i) => {
          list.push({ key: `part-${p.id}-${i}`, date: x.d, order: 2, description: 'Partial payment received', ref: p.number, debit: 0, credit: x.a, currency: cur });
        });
        if (p.paid) {
          // The amount actually received (may be more than the invoice: the extra
          // stays as the client's credit and lowers the running balance).
          const received = invoicePayment(p);
          if (received > 0) list.push({ key: `pay-${p.id}`, date: day(p.paid_at) || invDate, order: 2, description: 'Payment received', ref: p.number, debit: 0, credit: received, currency: cur });
        }
      }
      const mainCur = Object.entries(curCount).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'AED';
      // Manual entries that are not about one of the invoices above.
      const ids = new Set(invoices.map(p => p.id));
      const numbers = invoices.map(p => p.number).filter(Boolean);
      const mentionsInvoice = (text: string) =>
        numbers.some(n => new RegExp(`(^|[^0-9A-Za-z])${n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}([^0-9A-Za-z]|$)`).test(text));
      for (const t of (tx ?? []) as ClientTx[]) {
        if ((t.proforma_id && ids.has(t.proforma_id)) || mentionsInvoice(t.details || '')) continue;
        if (!t.amount) continue;
        list.push({
          key: `tx-${t.id}`, date: day(t.date), order: 3,
          description: t.details?.trim() || (t.amount > 0 ? 'Payment received' : 'Charge'),
          ref: '', debit: t.amount < 0 ? -t.amount : 0, credit: t.amount > 0 ? t.amount : 0, currency: mainCur,
        });
      }
      list.sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref) || a.order - b.order);
      setEntries(list);
      setCurrency(c => c || mainCur);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [client.id, client.code, owner]);

  const currencies = useMemo(() => [...new Set(entries.map(e => e.currency))], [entries]);

  const view = useMemo(() => {
    const inCur = entries.filter(e => e.currency === currency);
    const before = from ? inCur.filter(e => e.date < from) : [];
    const opening = before.reduce((s, e) => s + e.debit - e.credit, 0);
    const rows = inCur.filter(e => (!from || e.date >= from) && (!to || e.date <= to));
    let bal = opening;
    const withBalance = rows.map(e => { bal += e.debit - e.credit; return { ...e, balance: bal }; });
    const debit = rows.reduce((s, e) => s + e.debit, 0);
    const credit = rows.reduce((s, e) => s + e.credit, 0);
    return { opening, rows: withBalance, debit, credit, closing: opening + debit - credit, hasOpening: !!from };
  }, [entries, currency, from, to]);

  const periodText = from || to ? `${from ? fmtDate(from) : 'Start'} — ${to ? fmtDate(to) : fmtDate(today())}` : `All time — ${fmtDate(today())}`;
  const fileBase = `Statement_${client.code}_${(to || today()).split('-').reverse().join('.')}`;

  async function exportPdf() {
    const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
    if (exporting) return;
    setExporting(true);
    const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const ink = '#1f2937', muted = '#9ca3af', sub = '#6b7280', line = '#eceef1', frame = '#e5e7eb';
    const font = "'Golos Text','Helvetica Neue',Arial,sans-serif";
    try { await Promise.all(['400', '500', '600', '700'].map(w => document.fonts.load(`${w} 10px "Golos Text"`))); } catch { /* fallback */ }
    const num = 'font-variant-numeric:tabular-nums;white-space:nowrap;';
    const label = `font-size:7px;font-weight:500;letter-spacing:.12em;text-transform:uppercase;color:${muted};`;
    const td = `padding:7px 10px;border-top:1px solid ${line};vertical-align:middle;line-height:1.35;border-left:1px solid #e2e5e9;font-size:8.5px;`;
    const th = `padding:9px 8px;${label}color:${ink};font-weight:600;vertical-align:middle;border-left:1px solid #dfe2e6;`;
    const cur = esc(currency);
    const money = (n: number) => (n ? fmt(n) : '');
    const rowsHtml = [
      ...(view.hasOpening ? [`
      <tr data-keep style="background:#fff;">
        <td style="${td}border-left:none;text-align:center;color:${sub};${num}">${fmtDate(from)}</td>
        <td style="${td}font-weight:600;color:${ink};" colspan="2">Opening balance</td>
        <td style="${td}"></td><td style="${td}"></td>
        <td style="${td}text-align:right;font-weight:600;color:${ink};${num}">${fmt(view.opening)}</td>
      </tr>`] : []),
      ...view.rows.map((e, i) => `
      <tr data-keep style="background:${(i + (view.hasOpening ? 1 : 0)) % 2 ? '#f3f4f6' : '#fff'};">
        <td style="${td}border-left:none;text-align:center;color:${sub};${num}">${fmtDate(e.date)}</td>
        <td style="${td}color:${ink};">${esc(e.description)}</td>
        <td style="${td}font-weight:600;color:${ink};white-space:nowrap;">${esc(e.ref) || '—'}</td>
        <td style="${td}text-align:right;color:${ink};${num}">${money(e.debit)}</td>
        <td style="${td}text-align:right;color:#15803d;${num}">${money(e.credit)}</td>
        <td style="${td}text-align:right;font-weight:600;color:${ink};${num}">${fmt(e.balance)}</td>
      </tr>`),
    ].join('');
    const sumRow = (name: string, value: string) =>
      `<tr><td style="padding:3px 0;font-size:8.5px;color:${sub};">${name}</td><td style="padding:3px 0;font-size:8.5px;text-align:right;color:${ink};${num}">${value}</td></tr>`;
    const closingLabel = view.closing > 0.004 ? 'Balance due' : view.closing < -0.004 ? 'Credit balance' : 'Balance';

    const container = document.createElement('div');
    container.innerHTML = `
      <div style="font-family:${font};font-size:9px;color:${ink};padding:40px 40px 32px;width:680px;background:#fff;box-sizing:border-box;">
        <div style="font-size:24px;font-weight:500;letter-spacing:-.01em;line-height:1;color:${ink};">Statement of Account</div>

        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin:24px 0 18px;border:1px solid ${frame};border-radius:12px;padding:14px 16px;">
          <div style="min-width:0;">
            <div style="${label}">Client</div>
            <div style="font-size:20px;font-weight:600;letter-spacing:-.01em;line-height:1.1;margin-top:6px;">${esc(client.code)}</div>
            ${client.name ? `<div style="font-size:9px;color:${sub};margin-top:2px;">${esc(client.name)}</div>` : ''}
          </div>
          <table style="border-collapse:collapse;">
            ${[
              ['Statement date', fmtDate(today())],
              ['Period', esc(periodText)],
              ['Currency', cur],
            ].map(([k, v]) => `
            <tr>
              <td style="${label}padding:3px 18px 3px 0;text-align:left;vertical-align:middle;">${k}</td>
              <td style="font-size:10px;color:${ink};padding:3px 0;text-align:right;vertical-align:middle;white-space:nowrap;">${v}</td>
            </tr>`).join('')}
          </table>
        </div>

        <div style="border:1px solid ${frame};border-radius:12px;overflow:hidden;">
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
            <colgroup>
              <col style="width:70px;"><col><col style="width:84px;"><col style="width:86px;"><col style="width:86px;"><col style="width:92px;">
            </colgroup>
            <thead><tr style="background:#eceef1;">
              <th style="${th}border-left:none;text-align:center;">Date</th>
              <th style="${th}text-align:left;">Description</th>
              <th style="${th}text-align:left;">Invoice No.</th>
              <th style="${th}text-align:right;">Debit</th>
              <th style="${th}text-align:right;">Credit</th>
              <th style="${th}text-align:right;">Balance</th>
            </tr></thead>
            <tbody>${rowsHtml || `<tr><td colspan="6" style="${td}border-left:none;text-align:center;color:${muted};padding:18px;">No transactions in this period</td></tr>`}</tbody>
          </table>
        </div>

        <div data-keep style="display:flex;justify-content:flex-end;margin-top:16px;">
          <div style="width:250px;border:1px solid ${frame};border-radius:12px;padding:12px 14px;overflow:hidden;">
            <table style="width:100%;border-collapse:collapse;">
              ${view.hasOpening ? sumRow('Opening balance', `${fmt(view.opening)} ${cur}`) : ''}
              ${sumRow('Total invoiced', `${fmt(view.debit)} ${cur}`)}
              ${sumRow('Total paid', `− ${fmt(view.credit)} ${cur}`)}
            </table>
            <div style="display:flex;justify-content:space-between;align-items:baseline;background:#f3f4f6;border-top:1px solid ${frame};padding:10px 14px;margin:8px -14px -12px;border-radius:0 0 11px 11px;">
              <span style="${label}color:${sub};">${closingLabel}</span>
              <span style="font-size:15px;font-weight:600;${num}">${fmt(Math.abs(view.closing))} <span style="font-size:9px;font-weight:500;color:${sub};">${cur}</span></span>
            </div>
          </div>
        </div>

        <div data-keep data-tail style="margin-top:30px;padding-top:10px;border-top:1px solid ${line};display:flex;justify-content:space-between;font-size:7.5px;color:${muted};">
          <span>Please review this statement and contact us if anything does not match your records.</span>
          <span>${esc(client.code)} · ${fmtDate(today())}</span>
        </div>
      </div>`;
    Object.assign(container.style, { position: 'fixed', left: '-9999px', top: '0', width: '680px', background: '#fff', zIndex: '-1' });
    container.classList.add('rt-classic'); document.body.appendChild(container);
    try {
      const root = container.firstElementChild as HTMLElement;
      const rootTop = root.getBoundingClientRect().top;
      const keep = [...root.querySelectorAll<HTMLElement>('[data-keep]')].map(el => {
        const r = el.getBoundingClientRect();
        return { top: r.top - rootTop, bottom: r.bottom - rootTop, tail: el.hasAttribute('data-tail') };
      });
      const canvas = await html2canvas(root, { scale: 4, useCORS: true, backgroundColor: '#fff', logging: false });
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const cssW = root.offsetWidth, cssH = root.offsetHeight;
      const pxPerCss = canvas.width / cssW, mmPerCss = pageW / cssW, pageCss = pageH / mmPerCss, contTop = 28;
      let start = 0, page = 0;
      while (start < cssH - 1) {
        if (page > 0) {
          const rest = keep.filter(b => b.bottom > start + 1);
          if (rest.length && rest.every(b => b.tail)) break;
        }
        const offset = page === 0 ? 0 : contTop;
        let end = Math.min(cssH, start + pageCss - offset);
        if (end < cssH) {
          const cut = keep.filter(b => b.top < end && b.bottom > end && b.top > start + 1);
          if (cut.length) end = Math.min(...cut.map(b => b.top)) - 2;
        }
        const sliceH = Math.max(1, Math.round((end - start) * pxPerCss));
        const slice = document.createElement('canvas');
        slice.width = canvas.width; slice.height = sliceH;
        const ctx = slice.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, slice.width, slice.height);
          ctx.drawImage(canvas, 0, Math.round(start * pxPerCss), canvas.width, sliceH, 0, 0, canvas.width, sliceH);
        }
        if (page > 0) pdf.addPage();
        pdf.addImage(slice.toDataURL('image/png'), 'PNG', 0, offset * mmPerCss, pageW, (end - start) * mmPerCss);
        start = end; page++;
      }
      downloadBlob(pdf.output('blob'), `${fileBase}.pdf`);
    } catch (err) {
      console.error('Statement PDF failed:', err);
      alert('Ошибка экспорта PDF: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      container.remove();
      setExporting(false);
    }
  }

  async function exportExcel() {
    const XLSX = await import('xlsx-js-style');
    try {
      const thin = { style: 'thin', color: { rgb: 'E5E7EB' } };
      const border = { top: thin, bottom: thin, left: thin, right: thin };
      const base = { name: 'Arial', sz: 10, color: { rgb: '1F2937' } };
      const head = { font: { ...base, bold: true, sz: 9, color: { rgb: '374151' } }, fill: { fgColor: { rgb: 'ECEEF1' } }, border, alignment: { horizontal: 'center', vertical: 'center' } };
      const c = (v: string | number, s: object): XLSX.CellObject => ({ v, t: typeof v === 'number' ? 'n' : 's', s } as XLSX.CellObject);
      const numS = (bold = false, color = '1F2937') => ({ font: { ...base, bold, color: { rgb: color } }, border, numFmt: '#,##0.00', alignment: { horizontal: 'right' } });
      const txt = (bold = false) => ({ font: { ...base, bold }, border });
      const aoa: (XLSX.CellObject | null)[][] = [
        [c('STATEMENT OF ACCOUNT', { font: { ...base, bold: true, sz: 14 } })],
        [c(`Client: ${client.code}${client.name ? ' — ' + client.name : ''}`, { font: base })],
        [c(`Period: ${periodText}`, { font: { ...base, color: { rgb: '6B7280' } } })],
        [c(`Currency: ${currency}`, { font: { ...base, color: { rgb: '6B7280' } } })],
        [],
        ['Date', 'Description', 'Invoice No.', 'Debit', 'Credit', 'Balance'].map(h => c(h, head)),
      ];
      if (view.hasOpening) aoa.push([c(fmtDate(from), txt()), c('Opening balance', txt(true)), c('', txt()), c('', txt()), c('', txt()), c(+view.opening.toFixed(2), numS(true))]);
      for (const e of view.rows) {
        aoa.push([
          c(fmtDate(e.date), txt()), c(e.description, txt()), c(e.ref || '—', txt(true)),
          e.debit ? c(+e.debit.toFixed(2), numS()) : c('', txt()),
          e.credit ? c(+e.credit.toFixed(2), numS(false, '15803D')) : c('', txt()),
          c(+e.balance.toFixed(2), numS(true)),
        ]);
      }
      aoa.push([]);
      if (view.hasOpening) aoa.push([null, null, null, null, c('Opening balance', txt()), c(+view.opening.toFixed(2), numS())]);
      aoa.push([null, null, null, null, c('Total invoiced', txt()), c(+view.debit.toFixed(2), numS())]);
      aoa.push([null, null, null, null, c('Total paid', txt()), c(+view.credit.toFixed(2), numS(false, '15803D'))]);
      aoa.push([null, null, null, null, c(view.closing >= 0 ? 'Balance due' : 'Credit balance', txt(true)), c(+Math.abs(view.closing).toFixed(2), numS(true))]);
      const ws = XLSX.utils.aoa_to_sheet(aoa as XLSX.CellObject[][]);
      ws['!cols'] = [{ wch: 12 }, { wch: 34 }, { wch: 16 }, { wch: 14 }, { wch: 16 }, { wch: 16 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Statement');
      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
      downloadBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${fileBase}.xlsx`);
    } catch (err) {
      console.error('Statement Excel failed:', err);
      alert('Ошибка экспорта Excel: ' + (err instanceof Error ? err.message : String(err)));
    }
  }

  const dateInput = 'h-9 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-slate-800 focus:border-transparent';

  return createPortal(
    <div className="fixed inset-0 z-[60] bg-slate-50 font-pro flex flex-col">
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-white flex-shrink-0">
        <button onClick={onClose} className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 transition-colors">
          <X size={16} />Закрыть
        </button>
        <span className="text-sm font-bold text-slate-900 tracking-wide">Statement of Account · {client.code}</span>
        <div className="flex items-center gap-1.5">
          <button onClick={exportExcel} disabled={loading} title="Excel"
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-emerald-600 transition-colors disabled:opacity-40">
            <FileSpreadsheet size={16} />
          </button>
          <button onClick={() => void exportPdf()} disabled={loading || exporting} title="PDF"
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-red-500 transition-colors disabled:opacity-40">
            <FileText size={16} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-4">
          {/* Filters */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm px-5 py-4 flex flex-wrap items-end gap-4">
            <div className="flex items-center gap-3 mr-auto min-w-0">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white flex-shrink-0"><ScrollText size={18} /></div>
              <div className="min-w-0">
                <div className="text-base font-bold text-slate-900">{client.code}</div>
                {client.name && <div className="text-xs text-slate-500 truncate">{client.name}</div>}
              </div>
            </div>
            <label className="text-[11px] font-medium text-slate-500">С
              <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} className={`${dateInput} block mt-1`} />
            </label>
            <label className="text-[11px] font-medium text-slate-500">По
              <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} className={`${dateInput} block mt-1`} />
            </label>
            {(from || to) && (
              <button onClick={() => { setFrom(''); setTo(''); }} className="h-9 px-3 text-xs font-semibold text-slate-500 hover:text-slate-900">Весь период</button>
            )}
            {currencies.length > 1 && (
              <div className="flex p-1 rounded-xl bg-slate-100">
                {currencies.map(c => (
                  <button key={c} onClick={() => setCurrency(c)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${currency === c ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>{c}</button>
                ))}
              </div>
            )}
          </div>

          {/* Summary */}
          <div className={`grid gap-3 ${view.hasOpening ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'}`}>
            {view.hasOpening && <SummaryCard label="Начальное сальдо" value={view.opening} cur={currency} />}
            <SummaryCard label="Выставлено счетов" value={view.debit} cur={currency} />
            <SummaryCard label="Оплачено" value={view.credit} cur={currency} tone="green" />
            <SummaryCard label={view.closing >= 0 ? 'Остаток к оплате' : 'Переплата'} value={Math.abs(view.closing)} cur={currency} strong />
          </div>

          {/* Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center h-32"><div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-200 border-t-slate-900" /></div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" style={{ minWidth: 720 }}>
                  <thead>
                    <tr className="bg-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                      <th className="px-4 py-3 text-left w-28">Дата</th>
                      <th className="px-4 py-3 text-left">Описание</th>
                      <th className="px-4 py-3 text-left w-32">Счёт №</th>
                      <th className="px-4 py-3 text-right w-36">Debit</th>
                      <th className="px-4 py-3 text-right w-36">Credit</th>
                      <th className="px-4 py-3 text-right w-36">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.hasOpening && (
                      <tr className="border-t border-slate-100 bg-slate-50/60">
                        <td className="px-4 py-2.5 tabular-nums text-slate-500">{fmtDate(from)}</td>
                        <td className="px-4 py-2.5 font-semibold text-slate-800" colSpan={4}>Начальное сальдо</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-slate-900">{fmt(view.opening)}</td>
                      </tr>
                    )}
                    {view.rows.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">Нет счетов и оплат за этот период</td></tr>
                    ) : view.rows.map((e, i) => (
                      <tr key={e.key} className={`border-t border-slate-100 ${i % 2 ? 'bg-slate-50/60' : ''}`}>
                        <td className="px-4 py-2.5 tabular-nums text-slate-500">{fmtDate(e.date)}</td>
                        <td className="px-4 py-2.5 text-slate-800">{e.description}</td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{e.ref || '—'}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-800">{e.debit ? fmt(e.debit) : ''}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">{e.credit ? fmt(e.credit) : ''}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-slate-900">{fmt(e.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-400 px-1">
            Debit — выставленные счета, Credit — оплаты (депозит, оплата по счёту, оплаты из «Бухгалтерии» клиента). Balance — сколько клиент должен.
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SummaryCard({ label, value, cur, tone, strong }: { label: string; value: number; cur: string; tone?: 'green'; strong?: boolean }) {
  return (
    <div className={`rounded-2xl border px-4 py-3 ${strong ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-slate-200'}`}>
      <div className={`text-[10px] font-bold uppercase tracking-wider ${strong ? 'text-slate-300' : 'text-slate-400'}`}>{label}</div>
      <div className={`mt-1 text-lg font-bold tabular-nums ${strong ? 'text-white' : tone === 'green' ? 'text-emerald-700' : 'text-slate-900'}`}>
        {fmt(value)} <span className={`text-xs font-medium ${strong ? 'text-slate-300' : 'text-slate-400'}`}>{cur}</span>
      </div>
    </div>
  );
}
