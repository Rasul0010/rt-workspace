// Daily: the «Бухгалтер» table as Excel → Telegram (same file as the «Excel» button).
// Usage: node scripts/accountant-telegram.cjs [--dry <out.xlsx>]
// Reads Supabase keys from ./.env and the bot from ~/.claude/scheduled-tasks/rt-received-requests/telegram.env.
// Never prints the token. Changes nothing in the database (read only).
const fs = require('fs');
const path = require('path');
const os = require('os');
const XLSX = require('xlsx-js-style');

function readEnv(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const ROOT = path.join(__dirname, '..');
const env = readEnv(path.join(ROOT, '.env'));
// After the database lock-down the public key can no longer read data; the bots use
// the private service key from a local file that never goes to GitHub.
const SVC_FILE = path.join(os.homedir(), '.claude/scheduled-tasks/rt-received-requests/supabase-service.env');
const DB_KEY = (fs.existsSync(SVC_FILE) && readEnv(SVC_FILE).SUPABASE_SERVICE_KEY) || env.VITE_SUPABASE_ANON_KEY;
const PAID_ARCHIVE_TITLE = '⟦Оплачено поставщикам⟧';
const DEBTORS_MARK = '\n⟦кто даст⟧';
const CARD_MARK = '\n⟦карты⟧';
const COLORS = { blue: 'BFDBFE', cyan: 'A5F3FC', emerald: 'A7F3D0', amber: 'FDE68A', orange: 'FED7AA', red: 'FECACA', pink: 'FBCFE8', violet: 'DDD6FE', gray: 'D4D4D8' };

const fmt = n => (Math.round(n * 100) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const cleanDebtors = v => Array.isArray(v) ? v.map(d => ({ amount: Number(d?.amount) || 0, who: String(d?.who ?? '').trim(), paid: !!d?.paid, since: d?.since })).filter(d => d.amount > 0 || d.who) : [];
function splitNotes(notes) {
  let raw = notes ?? '';
  let debtors = [];
  const i = raw.indexOf(DEBTORS_MARK);
  if (i >= 0) {
    try { debtors = cleanDebtors(JSON.parse(raw.slice(i + DEBTORS_MARK.length))); } catch { /* ignore */ }
    raw = raw.slice(0, i);
  }
  let card = 0;
  const k = raw.indexOf(CARD_MARK);
  if (k >= 0) { card = Number(raw.slice(k + CARD_MARK.length)) || 0; raw = raw.slice(0, k); }
  return { text: raw, debtors, card };
}
// «На картах» — not part of «Сумма в наличии».
const cardOf = e => e.merged_children?.length ? e.merged_children.reduce((s, c) => s + (Number(c.card_amount) || 0), 0) : splitNotes(e.notes).card;
const sinceLabel = s => s ? `с ${s.slice(8, 10)}.${s.slice(5, 7)}` : '';
const debtorsText = list => list.map(d => `${fmt(d.amount)} — ${d.who || '?'}${d.since ? ` ${sinceLabel(d.since)}` : ''}${d.paid ? ' (оплатил)' : ''}`).join(', ');

async function main() {
  const dryIdx = process.argv.indexOf('--dry');
  const res = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/accountant_entries?owner=eq.admin&select=*&order=position.asc,created_at.asc`, {
    headers: { apikey: DB_KEY, Authorization: `Bearer ${DB_KEY}` },
  });
  if (!res.ok) throw new Error(`база не ответила: ${res.status}`);
  const all = await res.json();
  const rows0 = all.filter(e => e.merged_title !== PAID_ARCHIVE_TITLE);
  const rows = [...rows0.filter(r => r.is_pinned), ...rows0.filter(r => !r.is_pinned)];

  const border = c => ({ top: { style: 'thin', color: { rgb: c } }, bottom: { style: 'thin', color: { rgb: c } }, left: { style: 'thin', color: { rgb: c } }, right: { style: 'thin', color: { rgb: c } } });
  const head = { font: { bold: true, sz: 11, color: { rgb: 'FFFFFF' } }, fill: { patternType: 'solid', fgColor: { rgb: '1F2937' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: border('D1D5DB') };
  const base = { font: { sz: 11 }, alignment: { horizontal: 'center', vertical: 'center' }, border: border('F3F4F6') };
  const total = { font: { bold: true, sz: 12 }, alignment: { horizontal: 'center', vertical: 'center' }, fill: { patternType: 'solid', fgColor: { rgb: 'F3F4F6' } }, border: { top: { style: 'medium', color: { rgb: 'D1D5DB' } }, bottom: { style: 'thin', color: { rgb: 'D1D5DB' } } } };
  const child = { ...base, font: { sz: 10, color: { rgb: '71717A' } } };
  const cell = (v, s) => ({ v, t: typeof v === 'number' ? 'n' : 's', s });

  const aoa = [['Сумма в наличии', 'На картах', 'Детали', 'Восстановить', 'Должно быть', 'Должны дать', 'Доп. информация'].map(h => cell(h, head))];
  for (const e of rows) {
    const col = e.row_color && COLORS[e.row_color];
    const s = col ? { ...base, fill: { patternType: 'solid', fgColor: { rgb: col } } } : base;
    const n = splitNotes(e.notes);
    aoa.push([cell(e.sum_amount, s), cell(cardOf(e), s), cell(e.merged_title || e.description || '', s), cell(e.sum_amount - e.should_be_amount, s), cell(e.should_be_amount, s), cell(e.must_give_amount ?? 0, s),
      cell([n.text, n.debtors.length ? `Кто даст: ${debtorsText(n.debtors)}` : ''].filter(Boolean).join(' · '), s)]);
    for (const c of e.merged_children ?? []) {
      const d = cleanDebtors(c.debtors);
      aoa.push([cell(c.sum_amount, child), cell(Number(c.card_amount) || 0, child), cell(`↳ ${c.description}`, child), cell(c.sum_amount - c.should_be_amount, child), cell(c.should_be_amount, child), cell(c.must_give_amount, child),
        cell([c.notes, d.length ? `Кто даст: ${debtorsText(d)}` : ''].filter(Boolean).join(' · '), child)]);
    }
  }
  const sum = rows.reduce((a, e) => a + e.sum_amount, 0);
  const should = rows.reduce((a, e) => a + e.should_be_amount, 0);
  const give = rows.reduce((a, e) => a + (e.must_give_amount ?? 0), 0);
  const cards = rows.reduce((a, e) => a + cardOf(e), 0);
  aoa.push([cell(sum, total), cell(cards, total), cell('', total), cell(sum - should, total), cell(should, total), cell(give, total), cell('', total)]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 18 }, { wch: 14 }, { wch: 30 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 20 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Бухгалтер');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });

  const d = new Date();
  const day = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
  const name = `Бухгалтер_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.xlsx`;
  const caption = `📊 Бухгалтер · ${day}\nВ наличии: ${fmt(sum)} AED\nНа картах: ${fmt(cards)} AED\nВосстановить: ${sum - should >= 0 ? '+' : ''}${fmt(sum - should)} AED\nДолжно быть: ${fmt(should)} AED\nДолжны дать: ${fmt(give)} AED\nЗаписей: ${rows.length}`;

  if (dryIdx >= 0) {
    fs.writeFileSync(process.argv[dryIdx + 1], buf);
    console.log(caption);
    return;
  }
  const tg = readEnv(path.join(os.homedir(), '.claude/scheduled-tasks/rt-received-requests/telegram.env'));
  const form = new FormData();
  form.append('chat_id', tg.TG_CHAT_ID);
  form.append('caption', caption);
  form.append('document', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
  const r = await fetch(`https://api.telegram.org/bot${tg.TG_TOKEN}/sendDocument`, { method: 'POST', body: form });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram не принял файл: ${j.description || r.status}`);
  console.log(`Отправлено: ${name}`);
}

main().catch(e => { console.error('Ошибка: ' + (e && e.message ? e.message : e)); process.exit(1); });
