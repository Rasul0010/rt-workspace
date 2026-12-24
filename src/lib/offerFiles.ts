import type { OfferRow } from './offerLists';

// Excel and PDF of a list for a client: number, article, brand, description. No prices, no quantities.

const HEAD = ['#', 'Part Number', 'Brand', 'Description'];
const file = (name: string, end: string) => `${name.replace(/[^\p{L}\d-]+/gu, '_')}-${new Date().toLocaleDateString('en-CA').slice(0, 7)}.${end}`;
export async function offerExcel(name: string, rows: OfferRow[]) {
  const XLSX = await import('xlsx-js-style');
  const ws = XLSX.utils.aoa_to_sheet([HEAD, ...rows.map((r, i) => [i + 1, r.article, r.brand, r.description])]);
  rows.forEach((_, i) => { const c = ws[`B${i + 2}`]; if (c) { c.t = 's'; c.z = '@'; } }); // an article is never a number
  for (const c of ['A1', 'B1', 'C1', 'D1']) ws[c].s = { font: { bold: true }, fill: { fgColor: { rgb: 'EEF2F7' } } };
  ws['!cols'] = [{ wch: 5 }, { wch: 24 }, { wch: 20 }, { wch: 50 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Offer');
  XLSX.writeFile(wb, file(name, 'xlsx'));
}
const safe = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
export async function offerPdf(name: string, rows: OfferRow[]) {
  const [{ default: Pdf }, { default: draw }] = await Promise.all([import('jspdf'), import('html2canvas')]);
  const pdf = new Pdf({ unit: 'mm', format: 'a4' }), PER = 30, pages = Math.max(1, Math.ceil(rows.length / PER));
  const box = document.createElement('div');
  Object.assign(box.style, { position: 'fixed', left: '-9999px', top: '0', width: '794px', background: '#fff' });
  document.body.appendChild(box);
  try {
    for (let p = 0; p < pages; p++) {
      const td = 'padding:7px 10px;border-bottom:1px solid #e6e8ec;overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
      box.innerHTML = `<div style="box-sizing:border-box;width:794px;height:1123px;padding:48px;font:13px Arial,sans-serif;color:#18181b;background:#fff"><div style="font-size:22px;font-weight:700">Product offer</div><div style="margin:4px 0 18px;color:#71717a">${safe(name)} · ${new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}${pages > 1 ? ` · ${p + 1} / ${pages}` : ''}</div>
        <table style="width:100%;border-collapse:collapse;table-layout:fixed"><tr>${HEAD.map((h, i) => `<th style="text-align:left;padding:8px 10px;background:#eef2f7;width:${['6%', '26%', '20%', '48%'][i]}">${h}</th>`).join('')}</tr>${rows.slice(p * PER, (p + 1) * PER).map((r, i) => `<tr>${[String(p * PER + i + 1), r.article, r.brand, r.description].map(c => `<td style="${td}">${safe(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
      const c = await draw(box.firstElementChild as HTMLElement, { scale: 2, backgroundColor: '#ffffff', logging: false });
      if (p) pdf.addPage();
      pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
    }
    pdf.save(file(name, 'pdf'));
  } finally { box.remove(); }
}
