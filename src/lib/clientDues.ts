import { supabase } from './supabase';
import { addUp, hasCode, hasName, isArchive, isPay, near, newPayRow, syncBook, type BookLine, type BookRow } from './cashBook';
import { othersOf, whoIs, type Named, type SupplierAccount } from './supplierSums';

// The client has paid for the order, the supplier has not got his money yet: such a sum belongs into «Оплата поставщикам» of «Бухгалтер».
// Its line says how much the supplier must get («Должно быть») and that this money is still to be given to us («Должны дать»). Who gives it is not written.
// «Дали» moves it into «В наличии». Everything is written by the same function of the base as the payouts (cash_book): together or not at all.

export interface Due { /** order|supplier */ id: string; code: string; name: string; sum: number; /** a line that may be this very payment: then it is not ticked */ like: '' | 'table' | 'paid' }
export interface Spot { row: string; line: BookLine }
export interface Dues { /** not in the table yet */ add: Due[]; /** money that is still to be given to us */ wait: Spot[]; /** in the table, but the supplier is already paid past it */ settled: (Spot & { bank: boolean })[] }

const sumOf = (l: BookLine) => Math.max(Number(l.sum_amount) || 0, Number(l.should_be_amount) || 0);

export function duesOf(rows: BookRow[], accounts: SupplierAccount[], saved: Named[]): Dues {
  const open = rows.filter(isPay).flatMap(r => (r.merged_children ?? []).map(line => ({ row: r.id, line }))), paid = rows.filter(isArchive).flatMap(r => r.merged_children ?? []);
  const all = accounts.flatMap(a => a.orders.map(o => {
    const s = whoIs(saved, a.company), names = [a.nick, a.company, ...(s ? othersOf(s) : [])].map(x => x.trim()).filter(Boolean);
    return { id: `${o.id}|${a.key}`, code: o.client || o.number, codes: [o.client, o.number].filter(Boolean), names, name: names[0] ?? '', sum: o.left, total: o.total, o };
  }));
  const ids = new Set(open.map(s => s.line.due).filter(Boolean)), used = new Set<BookLine>(), found = new Set<string>();
  const owed = all.filter(d => d.sum > 0.004 && d.o.clientPaid === 'yes' && !ids.has(d.id)), textOf = (l: BookLine) => `${l.description} ${l.notes}`;
  // One line stands for one order: a client with two orders at the same supplier needs two lines.
  const fits = [(l: BookLine, d: typeof owed[number]) => near(sumOf(l), d.sum) && hasName(textOf(l), d.names), (l: BookLine, d: typeof owed[number]) => near(sumOf(l), d.sum), (l: BookLine, d: typeof owed[number]) => hasName(textOf(l), d.names)];
  for (const fit of fits) for (const d of owed) {
    if (found.has(d.id)) continue;
    const hit = open.find(({ line }) => !line.due && !used.has(line) && d.codes.some(c => hasCode(textOf(line), c)) && fit(line, d));
    if (hit) { used.add(hit.line); found.add(d.id); }
  }
  const alike = (l: BookLine, d: typeof owed[number]) => !l.due && hasCode(textOf(l), d.code);
  const add = owed.filter(d => !found.has(d.id)).map((d): Due => ({ id: d.id, code: d.code, name: d.name, sum: d.sum, like: open.some(({ line }) => alike(line, d)) ? 'table' : paid.some(l => l.due === d.id || (alike(l, d) && (hasName(textOf(l), d.names) || near(sumOf(l), d.sum)))) ? 'paid' : '' }));
  const done = new Map(all.filter(d => d.total > 0 && d.sum <= 0.004).map(d => [d.id, d.o]));
  return {
    add: add.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }) || b.sum - a.sum),
    wait: open.filter(({ line }) => (Number(line.must_give_amount) || 0) > 0.004 && !line.debtors?.length && !(line.due && done.has(line.due) && !line.payout)),
    settled: open.filter(({ line }) => line.due && !line.payout && !line.paid_by && done.has(line.due)).map(s => ({ ...s, bank: done.get(s.line.due!)!.payments.some(p => p.how === 'bank') })),
  };
}

/** The base keeps the same line with its parts in another order. */
const flat = (l: BookLine) => JSON.stringify(Object.entries(l).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))), same = (a: BookLine, b: BookLine) => flat(a) === flat(b);
const fail = () => new Error('Не получилось сохранить. Проверьте интернет и попробуйте ещё раз');
const moved = () => new Error('Эта строка уже изменилась. Закройте окно и откройте ещё раз');

/** Reads the table fresh, changes it and writes; if it was changed in this very moment on another device, once more. */
async function change(owner: string, make: (rows: BookRow[]) => BookRow[]): Promise<void> {
  for (let again = 0; ; again++) {
    const { rows } = await syncBook(owner).catch(() => { throw fail(); }), old = new Map(rows.map(r => [r.id, r])), next = make(rows).map(r => (isArchive(r) ? r : addUp(r)));
    if (!next.length) return;
    const { error } = await supabase.rpc('cash_book', { changes: next.map(r => ({ row: r, was: old.has(r.id) ? { lines: old.get(r.id)!.merged_children ?? null, sum: old.get(r.id)!.sum_amount } : null })), books: [] });
    if (!error) return;
    if (again || !/changed meanwhile/.test(error.message)) throw fail();
  }
}
const now = () => { const d = new Date(), day = d.toLocaleDateString('sv-SE'); return { day, month: day.slice(0, 7), at: d.toISOString(), newId: () => crypto.randomUUID() }; };

export const addDues = (owner: string, list: Due[]) => change(owner, rows => {
  const has = new Set(rows.filter(isPay).flatMap(r => (r.merged_children ?? []).map(l => l.due))), fresh = list.filter(d => !has.has(d.id));
  if (!fresh.length) return [];
  const group = rows.find(isPay) ?? newPayRow(rows, now());
  return [{ ...group, merged_children: [...(group.merged_children ?? []), ...fresh.map((d): BookLine => ({ sum_amount: 0, description: d.code, should_be_amount: d.sum, must_give_amount: d.sum, notes: d.name, due: d.id }))] }];
});
/** Another line instead of this one, in the same place. Also takes «Дали» back. */
export const swapLine = (owner: string, s: Spot, to: BookLine) => change(owner, rows => {
  const r = rows.find(x => x.id === s.row), i = (r?.merged_children ?? []).findIndex(l => same(l, s.line));
  if (!r || i < 0) throw moved();
  return [{ ...r, merged_children: r.merged_children!.map((l, k) => (k === i ? to : l)) }];
});
/** «Дали»: the money is in hand now. */
export const given = (l: BookLine): BookLine => ({ ...l, sum_amount: Math.round(((Number(l.sum_amount) || 0) + (Number(l.must_give_amount) || 0)) * 100) / 100, must_give_amount: 0 });

/** The supplier was paid past the table: his line goes to «Оплачено поставщикам». What is not given to us yet stays, and the cash too when he was paid through the bank. */
export const settle = (owner: string, s: Spot, bank: boolean) => change(owner, rows => {
  const r = rows.find(x => x.id === s.row), i = (r?.merged_children ?? []).findIndex(l => same(l, s.line)), n = now();
  if (!r || i < 0) throw moved();
  const { must_give_amount: must, due, ...l } = s.line, stays = bank ? l.sum_amount : 0, rest: BookLine[] = must || stays ? [{ ...l, sum_amount: stays, should_be_amount: 0, must_give_amount: must }] : [];
  const a = rows.find(isArchive) ?? newPayRow(rows, n, true);
  return [{ ...r, merged_children: r.merged_children!.flatMap((x, k) => (k === i ? rest : [x])) }, { ...a, merged_children: [...(a.merged_children ?? []), { ...l, must_give_amount: 0, due, sum_amount: bank ? 0 : l.sum_amount, paid_at: n.day, from_group: r.merged_title || r.description, from_month: r.month }] }];
});
