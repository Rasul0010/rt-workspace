import { supabase } from './supabase';
import { othersOf, type Supplier } from './suppliers';
import { supplierKey } from './supplierSums';

// «Бухгалтер» and the account of the bookkeeper show one and the same cash: the table says whose it is, his account how much of it there is.
// «На картах» is never his. What is sent to him in «Поставщики → Выплаты» is linked to its line in «Оплата поставщикам»;
// when he has given the money, the line goes to «Оплачено поставщикам» and the cash becomes less. Everything else he took or gave is put into «Касса бухгалтера».
// The base (supabase/cash-book.sql) writes the lines and the mark `book` of the payout together, or nothing.

export interface BookLine {
  sum_amount: number; description: string; should_be_amount: number; must_give_amount: number; notes: string; card_amount?: number; debtors?: unknown[];
  paid_at?: string; from_group?: string; from_month?: string;
  /** the order and the supplier of a ticked pale line, see src/lib/askedMoney.ts; due_into: the line was there before the tick */ due?: string; due_into?: boolean; /** some of those who give have brought their part, the rest is still pale */ due_part?: boolean;
  /** it left with «Оплатил» of the order, so it comes back when the payment is cancelled; kept: who gives, put aside meanwhile */ settled?: boolean; kept?: unknown[];
  /** only in the hidden row of the pale lines: shown or taken away by hand, and the sum the owner wrote himself */ on?: boolean; want?: number;
  /** the order is paid to the supplier: what is left of it here. Less than nothing: given out of other money; more: the cash stayed, the bank has paid. Who still owes is in debtors */ closed?: boolean;
  /** in «Оплачено поставщикам», see settled() in askedMoney.ts: how and how much was paid, and the line before the payment */ how?: string; gave?: number; from?: BookLine;
  /** only in the hidden row: paid to the supplier before the line was touched here, so it has nothing to do with this cash */ past?: number;
  /** the order and the supplier of a payout of the bookkeeper: «Оплатил» must not take the same money again */ order?: string;
  /** the payout that waits at the bookkeeper for this line */ payout?: string;
  /** made from the payout, not by hand */ auto?: boolean;
  /** the payout that has already changed the cash through this line */ paid_by?: string;
  /** how the line was before it was paid: for «Отменить» of the bookkeeper */ was?: { sum: number; should: number; auto?: boolean; part?: boolean };
}
export interface BookRow {
  id: string; month: string; sum_amount: number; description: string; restore_amount: number; should_be_amount: number; must_give_amount: number; notes: string; position: number;
  is_pinned: boolean; row_color: string | null; created_at: string; merged_title?: string | null; merged_children?: BookLine[] | null;
}
export interface BookPayout {
  id: string; sum: number; kind: 'out' | 'in' | 'own' | 'card' | 'note'; name: string; note: string; done_at: string | null; off_at: string | null; failed: string; book: '' | 'line' | 'done';
  /** the order and every name of the supplier; empty for a payout without an order */ codes: string[]; names: string[]; /** askedKey of the order and the supplier */ order?: string;
}
export interface BookChange { rows: BookRow[]; books: { id: string; book: BookPayout['book'] }[] }

export const PAID_ARCHIVE_TITLE = '⟦Оплачено поставщикам⟧';
/** What the owner changed in the pale lines (src/lib/askedMoney.ts). Every sum of this row is 0, so it is never in the cash; the page never shows it as a row. */
export const PALE_TITLE = '⟦Ожидаем⟧';
export const isPaleRow = (r: { merged_title?: string | null }) => r.merged_title === PALE_TITLE;
const PAID_ROW = 'Оплачено поставщикам', PAY_ROW = 'Оплата поставщикам', CASH_ROW = 'Касса бухгалтера'; // kept in the base, the same in both languages
export const isArchive = (r: BookRow) => r.merged_title === PAID_ARCHIVE_TITLE, isPay = (r: BookRow) => !isArchive(r) && /поставщ/i.test(r.merged_title || r.description || '');
const isCash = (r: BookRow) => r.merged_title === CASH_ROW;
const cents = (n: number) => Math.round(n * 100) / 100;
export const near = (a: number, b: number) => Math.abs(a - b) < 1; // in the table sums are written without fils

/** «Balbek» and «BAALBECK» are one name: only the consonants are compared. */
const bones = (w: string) => w.toUpperCase().replace(/[CQ]/g, 'K').replace(/[^A-ZА-Я0-9]/g, '').replace(/[AEIOUYАЕЁИОУЫЭЮЯЙ]/g, '').replace(/(.)\1+/g, '$1');
const words = (s: string) => s.toUpperCase().split(/[^A-ZА-ЯЁ0-9]+/).filter(Boolean);
/** «TJ-10» is found in «Заказ: TJ 10», never in «TJ-102». */
export function hasCode(text: string, code: string) {
  const parts = words(code);
  return parts.length > 0 && new RegExp(`(?<![A-ZА-Я0-9])${parts.join('[\\s\\-_.]*')}(?![A-ZА-Я0-9])`, 'i').test(text.toUpperCase());
}
export const hasName = (text: string, names: string[]) => { const t = words(text); return names.some(n => { const first = words(n)[0]; if (!first) return false; const b = bones(first); return t.some(w => w === first || (b.length > 2 && bones(w) === b)); }); };

const newRow = (title: string, description: string, position: number, color: string | null, now: { month: string; newId: () => string; at: string }): BookRow => ({ id: now.newId(), month: now.month, sum_amount: 0, description, restore_amount: 0, should_be_amount: 0, must_give_amount: 0, notes: '', position, is_pinned: false, row_color: color, created_at: now.at, merged_title: title, merged_children: [] });
const lastPlace = (rows: BookRow[]) => Math.max(-1, ...rows.filter(r => !isArchive(r)).map(r => r.position)) + 1;
/** «Оплата поставщикам», when the table has none yet. */
export const newPayRow = (rows: BookRow[], now: { month: string; newId: () => string; at: string }) => newRow(PAY_ROW, PAY_ROW, lastPlace(rows), null, now);
/** «Оплачено поставщикам», when nothing was paid yet. */
export const newArchiveRow = (now: { month: string; newId: () => string; at: string }) => newRow(PAID_ARCHIVE_TITLE, PAID_ROW, 100000, 'gray', now);
/** The sums of a group are those of its lines. */
export function addUp(r: BookRow): BookRow {
  const sum = (f: (l: BookLine) => number) => cents((r.merged_children ?? []).reduce((n, l) => n + (Number(f(l)) || 0), 0)), inHand = sum(l => l.sum_amount), should = sum(l => l.should_be_amount);
  return { ...r, sum_amount: inHand, should_be_amount: should, must_give_amount: sum(l => l.must_give_amount), restore_amount: cents(inHand - should) };
}

/** How much the cash changes when it is done. */
const signed = (p: BookPayout) => (p.kind === 'in' || p.kind === 'card' ? p.sum : p.kind === 'note' ? 0 : -p.sum);

/** What has to change in the table. null: everything is already in its place. Nothing is written here. */
export function planBook(rows: BookRow[], payouts: BookPayout[], now: { day: string; month: string; newId: () => string; at: string }): BookChange | null {
  const list: BookRow[] = rows.map(r => ({ ...r, merged_children: r.merged_children ? r.merged_children.map(c => ({ ...c })) : r.merged_children })), touched = new Set<string>(), books = new Map<string, BookPayout['book']>();
  const mark = (p: BookPayout, book: BookPayout['book']) => { if (p.book !== book) books.set(p.id, book); };
  const make = (title: string, description: string, position: number, color: string | null): BookRow => { const r = newRow(title, description, position, color, now); list.push(r); return r; };
  const last = () => lastPlace(list);
  const pay = () => list.find(isPay) ?? make(PAY_ROW, PAY_ROW, last(), null), cash = () => list.find(isCash) ?? make(CASH_ROW, CASH_ROW, last(), null), archive = () => list.find(isArchive) ?? make(PAID_ARCHIVE_TITLE, PAID_ROW, 100000, 'gray');
  const set = (r: BookRow, lines: BookLine[]) => { r.merged_children = lines; touched.add(r.id); };
  const add = (r: BookRow, l: BookLine) => set(r, [...(r.merged_children ?? []), l]);
  const linkOf = (id: string) => { for (const r of list) { if (isArchive(r)) continue; const i = (r.merged_children ?? []).findIndex(c => c.payout === id); if (i >= 0) return { r, i, l: r.merged_children![i] }; } return null; };
  const titleOf = (p: BookPayout) => p.codes[0] ?? '', whoOf = (p: BookPayout) => p.names[0] ?? p.name;
  const free = (p: BookPayout) => {
    let best: { r: BookRow; i: number; l: BookLine } | null = null, top = 0;
    for (const r of list.filter(isPay)) (r.merged_children ?? []).forEach((l, i) => {
      if (l.payout || l.paid_by || l.closed) return;
      const text = `${l.description} ${l.notes}`;
      if (!p.codes.some(c => hasCode(text, c))) return;
      const score = (hasName(text, p.names) ? 2 : 0) + (near(Math.max(l.sum_amount, l.should_be_amount), p.sum) ? 1 : 0);
      if (score > top) { top = score; best = { r, i, l }; }
    });
    return best as { r: BookRow; i: number; l: BookLine } | null;
  };
  const undone = (p: BookPayout) => { // he took «выдано» back: the cash returns, the line too
    let back: BookLine | null = null;
    for (const r of list) {
      const mine = (r.merged_children ?? []).filter(c => c.paid_by === p.id);
      if (!mine.length) continue;
      const was = isArchive(r) ? mine[0] : null;
      if (was) { const { paid_at: _a, from_group: _g, from_month: _m, paid_by: _p, was: w, order: _o, ...rest } = was; void _o; void _a; void _g; void _m; void _p; back = { ...rest, sum_amount: w?.sum ?? was.sum_amount, should_be_amount: w?.should ?? was.should_be_amount, ...(w?.auto ? { auto: true } : {}) }; }
      set(r, (r.merged_children ?? []).filter(c => c.paid_by !== p.id));
    }
    if (back) add(pay(), p.off_at ? back : { ...back, payout: p.id });
  };
  const cashNow = () => list.reduce((s, r) => s + (isArchive(r) ? 0 : r.merged_children?.length || touched.has(r.id) ? (r.merged_children ?? []).reduce((n, c) => n + (Number(c.sum_amount) || 0), 0) : r.sum_amount), 0);
  /** Whatever was found in the table, the cash changes by exactly the sum of the payout. */
  const even = (p: BookPayout, before: number, delta: number, l: Pick<BookLine, 'description' | 'notes'>, r: () => BookRow) => { const miss = cents(delta - (cashNow() - before)); if (Math.abs(miss) >= 1) add(r(), { ...l, sum_amount: miss, should_be_amount: 0, must_give_amount: 0, paid_by: p.id }); };

  for (const p of payouts) { // undone first
    if (p.book !== 'done' || (p.done_at && !p.off_at)) continue;
    const before = cashNow(); undone(p); even(p, before, -signed(p), { description: titleOf(p) || p.name, notes: whoOf(p) }, cash); mark(p, p.off_at ? '' : p.kind === 'out' && p.codes.length ? 'line' : '');
  }
  for (const p of payouts) { // given, taken, withdrawn
    if (!p.done_at || p.off_at || p.book === 'done') continue;
    mark(p, 'done');
    if (p.kind === 'note') continue;
    const before = cashNow();
    if (p.kind !== 'out' || !p.codes.length) {
      const what = p.kind === 'card' ? 'Снято с карты' : p.kind === 'own' ? 'Бухгалтеру лично' : p.kind === 'in' ? `Получено: ${p.name || '?'}` : `Выдано: ${p.name || '?'}`;
      add(cash(), { sum_amount: signed(p), description: what, should_be_amount: 0, must_give_amount: 0, notes: p.note, paid_by: p.id, ...(p.kind === 'card' ? { card_amount: -p.sum } : {}) });
      continue;
    }
    const hit = linkOf(p.id) ?? free(p), group = hit?.r ?? pay(), line = hit?.l ?? { sum_amount: 0, description: titleOf(p), should_be_amount: p.sum, must_give_amount: 0, notes: whoOf(p), auto: true };
    const { payout: _p, auto, ...plain } = line, whole = Math.max(line.sum_amount, line.should_be_amount) < p.sum + 1;
    void _p;
    if (hit) set(group, (group.merged_children ?? []).flatMap((c, i) => (i !== hit.i ? [c] : whole ? [] : [{ ...plain, ...(auto ? { auto } : {}), sum_amount: cents(c.sum_amount - Math.min(Math.max(c.sum_amount, 0), p.sum)), should_be_amount: cents(Math.max(0, c.should_be_amount - p.sum)) }])));
    add(archive(), { ...(whole ? plain : { description: line.description, notes: line.notes, must_give_amount: 0 }), sum_amount: p.sum, should_be_amount: p.sum, paid_at: now.day, from_group: group.merged_title || group.description, from_month: group.month, paid_by: p.id, ...(p.order ? { order: p.order } : {}),
      was: whole ? { sum: line.sum_amount, should: line.should_be_amount, ...(auto ? { auto } : {}) } : { sum: Math.min(Math.max(line.sum_amount, 0), p.sum), should: p.sum, part: true } });
    even(p, before, -p.sum, { description: `${line.description} · из других денег`, notes: line.notes }, () => group);
  }
  const open = payouts.filter(p => !p.done_at && !p.off_at && p.kind === 'out' && p.codes.length), ids = new Set(open.map(p => p.id));
  for (const r of list) { // cancelled or replaced by another sum
    if (isArchive(r) || !(r.merged_children ?? []).some(c => c.payout && !ids.has(c.payout))) continue;
    set(r, (r.merged_children ?? []).flatMap(c => { if (!c.payout || ids.has(c.payout)) return [c]; if (c.auto && !c.sum_amount) return []; const { payout: _p, auto: _a, ...rest } = c; void _p; void _a; return [rest]; }));
  }
  for (const p of open) { // waits at the bookkeeper
    if (linkOf(p.id)) { mark(p, 'line'); continue; }
    if (books.get(p.id) !== 'line' && p.book === 'line') continue; // the owner has deleted the line himself
    const hit = free(p);
    if (hit) set(hit.r, hit.r.merged_children!.map((c, i) => (i === hit.i ? { ...c, payout: p.id } : c)));
    else add(pay(), { sum_amount: 0, description: titleOf(p), should_be_amount: p.sum, must_give_amount: 0, notes: whoOf(p), payout: p.id, auto: true });
    mark(p, 'line');
  }
  if (!touched.size && !books.size) return null;
  for (const r of list) if (touched.has(r.id) && !isArchive(r)) {
    Object.assign(r, addUp(r));
  }
  return { rows: list.filter(r => touched.has(r.id) && !(isCash(r) && !(r.merged_children ?? []).length && !rows.some(x => x.id === r.id))), books: [...books].map(([id, book]) => ({ id, book })) };
}

const COLS = 'id, proforma_id, sum, kind, name, note, done_at, off_at, failed, book, supplier, proformas (client_code, number)';
/** Open payouts, and those the table does not know yet. null: cash-book.sql is not run in the base. */
async function loadPayouts(owner: string): Promise<BookPayout[] | null> {
  const { data, error } = await supabase.from('payouts').select(COLS).eq('owner', owner).or('and(off_at.is.null,done_at.is.null),and(off_at.is.null,book.neq.done),and(off_at.not.is.null,book.eq.done)').order('sent_at').limit(1000);
  if (error) { if (error.code === '42703' || error.code === '42P01' || error.code === 'PGRST205') return null; throw error; }
  const saved = new Map<string, Supplier>(), refs = [...new Set((data ?? []).map(p => p.supplier as string | null).filter((x): x is string => !!x && /^[\da-f-]{36}$/i.test(x)))];
  if (refs.length) { const s = await supabase.from('suppliers').select('id, company, nick, kinds').in('id', refs); if (s.error) throw s.error; (s.data ?? []).forEach(x => saved.set(x.id as string, x as unknown as Supplier)); }
  return (data ?? []).map(p => {
    const o = p.proformas as unknown as { client_code: string | null; number: string | null } | null, s = p.supplier ? saved.get(p.supplier) : undefined;
    return { ...(p.proforma_id && p.supplier ? { order: `${p.proforma_id}|${s ? supplierKey(s.company, [s]) : p.supplier}` } : {}), id: p.id, sum: Number(p.sum), kind: p.kind, name: p.name ?? '', note: p.note ?? '', done_at: p.done_at, off_at: p.off_at, failed: p.failed ?? '', book: p.book, codes: [o?.client_code, o?.number].map(x => (x ?? '').trim()).filter(Boolean), names: s ? [s.nick, s.company, ...othersOf(s)].map(x => (x ?? '').trim()).filter(Boolean) : p.supplier ? [p.supplier] : [] } as BookPayout;
  });
}
export interface Synced { rows: BookRow[]; /** what waits at the bookkeeper now */ open: BookPayout[]; /** false: cash-book.sql is not run yet */ on: boolean }
/** Reads the table and the payouts, puts into the table what the bookkeeper has done, and gives back both as they are now. */
export async function syncBook(owner: string): Promise<Synced> {
  const [t, payouts] = await Promise.all([supabase.from('accountant_entries').select('*').eq('owner', owner).order('position').order('created_at'), loadPayouts(owner)]);
  if (t.error) throw t.error;
  const rows = (t.data ?? []) as BookRow[];
  if (!payouts) return { rows, open: [], on: false };
  const open = payouts.filter(p => !p.done_at && !p.off_at && p.kind !== 'note'), d = new Date(), day = d.toLocaleDateString('sv-SE');
  const plan = planBook(rows, payouts, { day, month: day.slice(0, 7), newId: () => crypto.randomUUID(), at: d.toISOString() });
  if (!plan) return { rows, open, on: true };
  const old = new Map(rows.map(r => [r.id, r]));
  const { error } = await supabase.rpc('cash_book', { changes: plan.rows.map(r => ({ row: r, was: old.has(r.id) ? { lines: old.get(r.id)!.merged_children ?? null, sum: old.get(r.id)!.sum_amount } : null })), books: plan.books });
  if (error) throw error;
  const fresh = new Map(plan.rows.map(r => [r.id, r]));
  return { rows: [...rows.map(r => fresh.get(r.id) ?? r), ...plan.rows.filter(r => !old.has(r.id))], open, on: true };
}
