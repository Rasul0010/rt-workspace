import { addUp, hasCode, hasName, isArchive, isPaleRow, isPay, near, newArchiveRow, newPayRow, PALE_TITLE, syncBook, type BookLine, type BookRow } from './cashBook';
import { askedKey, type AskedMap } from './paymentRequests';
import { supabase } from './supabase';
import { othersOf, whoIs, type Named, type SupplierAccount } from './supplierSums';

// «Поставщики → Оплата»: the supplier was asked to come for his money («Запрошено»). «Бухгалтер» shows it under «Оплата поставщикам» as a pale line that is not counted.
// The tick makes it a real line: its sum is added to «Сумма в наличии». The same tick takes it back.
// As everything in the table, it is changed only in «Изменить» and written with «Сохранить»: counted, uncounted and withNote give the changed rows and write nothing.
// It comes by itself with «Запрошено», or by «Отметить в «Бухгалтере»» of the order. The line is worked out from the orders; only what the owner changed in it is kept (the row PALE_TITLE).
// With several people who give, each one has a tick of his own: what he brought counts, the rest stays pale. When the order is paid to the supplier, the line leaves for «Оплачено поставщикам» by itself (settleBook).

/** Who gives the money for it, as in «Кто даст» of the table. */
export interface Giver { amount: number; who: string; since?: string; due?: string; paid?: boolean }
export type Notes = Record<string, { on?: boolean; want?: number; givers: Giver[] }>;
export const notesOf = (rows: Pick<BookRow, 'merged_title' | 'merged_children'>[]): Notes => Object.fromEntries(rows.filter(isPaleRow).flatMap(r => r.merged_children ?? []).filter(l => l.due && !l.settled).map(l => [l.due!, { on: l.on, want: l.want, givers: (l.debtors ?? []) as Giver[] }]));

export interface Pale { /** order|supplier */ id: string; /** the client and the number of the order */ code: string; name: string; /** still to come */ sum: number; /** the whole sum */ want: number; /** already counted */ got: number; givers: Giver[]; /** the line of the payout waits without money: the tick fills it */ into?: BookLine; /** something like it is already in «Оплачено поставщикам» */ paid: boolean }

export function paleLines(rows: BookRow[], accounts: SupplierAccount[], saved: Named[], asked: AskedMap, notes: Notes = {}): Pale[] {
  const open = rows.filter(isPay).flatMap(r => r.merged_children ?? []).filter(l => !l.paid_by), paid = rows.filter(isArchive).flatMap(r => r.merged_children ?? []);
  const textOf = (l: BookLine) => `${l.description} ${l.notes}`, sumOf = (l: BookLine) => Math.max(Number(l.sum_amount) || 0, Number(l.should_be_amount) || 0), here = new Map(open.filter(l => l.due).map(l => [l.due!, l]));
  const all = accounts.flatMap(a => a.orders.flatMap(o => {
    const id = askedKey(o.id, a.key), m = asked[id], own = notes[id];
    if (!(own?.on ?? m?.asked) || !(o.left > 0.004) || (here.has(id) && !here.get(id)!.due_part)) return [];
    const s = whoIs(saved, a.company), names = [a.nick, a.company, ...(s ? othersOf(s) : [])].map(x => x.trim()).filter(Boolean), sum = own?.want ?? (m?.asked && m.sum > 0 ? Math.min(m.sum, o.left) : o.left);
    const got = here.has(id) ? Number(here.get(id)!.sum_amount) || 0 : null, rest = cents(Math.max(0, sum - (got ?? 0)));
    if (got !== null && !(rest > 0.004) && !own?.givers.some(g => !g.paid)) return [];
    return got === null && paid.some(l => l.due === id && sumOf(l) > sum - 1) ? [] : [{ id, code: orderName(o), codes: [o.client, o.number].filter(Boolean), names, name: names[0] ?? '', sum, rest, got }];
  }));
  // The owner may have written the line himself. One line stands for one order only.
  const used = new Set<BookLine>(), found = new Map<string, BookLine>();
  for (const fit of [(l: BookLine, d: typeof all[number]) => near(sumOf(l), d.sum) && hasName(textOf(l), d.names), (l: BookLine, d: typeof all[number]) => near(sumOf(l), d.sum), (l: BookLine, d: typeof all[number]) => hasName(textOf(l), d.names)])
    for (const d of all) {
      if (d.got !== null) continue;
      const hit = found.has(d.id) ? undefined : open.find(l => !l.due && !used.has(l) && d.codes.some(c => hasCode(textOf(l), c)) && fit(l, d));
      if (hit) { used.add(hit); found.set(d.id, hit); }
    }
  return all.flatMap((d): Pale[] => {
    const l = found.get(d.id), empty = l && !l.sum_amount && !l.must_give_amount && !l.card_amount && !l.debtors?.length;
    if (l && !empty) return [];
    return [{ id: d.id, code: d.code, name: d.name, sum: d.rest, want: d.sum, got: d.got ?? 0, givers: notes[d.id]?.givers ?? [], ...(l ? { into: l } : {}), paid: d.got === null && paid.some(x => d.codes.some(c => hasCode(textOf(x), c)) && (x.due === d.id || hasName(textOf(x), d.names))) }];
  }).sort((a, b) => b.sum - a.sum);
}

/** «TJ-102 · 9904» */
export const orderName = (o: { client: string; number: string }) => [...new Set([o.client, o.number].map(x => (x ?? '').trim()).filter(Boolean))].join(' · ');
const cents = (n: number) => Math.round(n * 100) / 100;
/** The base keeps the parts of a line in another order. */
const flat = (l: BookLine) => JSON.stringify(Object.entries(l).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)));
const fail = () => new Error('Не получилось сохранить. Проверьте интернет и попробуйте ещё раз');

/** Reads the table fresh, changes it and writes, all together or nothing. Once more if another device changed it in this very moment. */
async function change(owner: string, make: (rows: BookRow[]) => BookRow[], read: () => Promise<BookRow[]> = () => syncBook(owner).then(s => s.rows)): Promise<BookRow[]> {
  for (let again = 0; ; again++) {
    const rows = await read().catch(() => { throw fail(); }), next = make(rows), old = new Map(rows.map(r => [r.id, r]));
    if (!next.length) return rows;
    const { error } = await supabase.rpc('cash_book', { changes: next.map(r => ({ row: isArchive(r) ? r : addUp(r), was: old.has(r.id) ? { lines: old.get(r.id)!.merged_children ?? null, sum: old.get(r.id)!.sum_amount } : null })), books: [] });
    if (!error) return [...rows.filter(r => !next.some(n => n.id === r.id)), ...next];
    if (again || !/changed meanwhile/.test(error.message)) throw fail();
  }
}
const fresh = () => { const d = new Date(); return { month: d.toLocaleDateString('sv-SE').slice(0, 7), at: d.toISOString(), newId: () => crypto.randomUUID() }; };
const PLAIN = { sum_amount: 0, should_be_amount: 0, must_give_amount: 0 };
const newPaleRow = (rows: BookRow[], now: ReturnType<typeof fresh>): BookRow => ({ ...newPayRow(rows, now), merged_title: PALE_TITLE, description: 'Ожидаем', position: -1 });
/** The hidden row with this line changed. */
function noted(rows: BookRow[], id: string, text: { code: string; name: string }, to: (l: BookLine) => BookLine): BookRow {
  const r = rows.find(isPaleRow) ?? newPaleRow(rows, fresh()), l = r.merged_children ?? [], is = l.find(x => x.due === id && !x.settled) ?? { ...PLAIN, description: text.code, notes: text.name, due: id };
  return { ...r, merged_children: [...l.filter(x => x.due !== id), { ...to(is), ...PLAIN }] };
}
export interface NoteChange { on?: boolean; want?: number; givers?: Giver[] }
/** The sum, who gives it, shown or not. Touches nothing that is counted. */
export function withNote(rows: BookRow[], id: string, text: { code: string; name: string }, to: NoteChange): BookRow[] {
  const { givers, ...rest } = to;
  return [noted(rows, id, text, l => { const { debtors, ...x } = { ...l, ...rest }, list = givers ?? debtors ?? []; return { ...x, ...(list.length ? { debtors: list } : {}) }; })];
}
/** The same, written at once: for «Отметить бухгалтеру». */
export const saveNote = async (owner: string, id: string, text: { code: string; name: string }, to: NoteChange): Promise<Notes> => notesOf(await change(owner, rows => withNote(rows, id, text, to), () => readPale(owner)));
const readPale = async (owner: string) => { const { data, error } = await supabase.from('accountant_entries').select('*').eq('owner', owner).eq('merged_title', PALE_TITLE); if (error) throw error; return (data ?? []) as BookRow[]; };
/** For «Поставщики»: what is kept about the pale lines, and which are counted already. */
export async function readMarks(owner: string): Promise<{ notes: Notes; counted: string[] }> {
  const { data, error } = await supabase.from('accountant_entries').select('merged_title, description, merged_children').eq('owner', owner);
  if (error) throw error;
  const rows = (data ?? []) as BookRow[];
  return { notes: notesOf(rows), counted: rows.filter(isPay).flatMap(r => r.merged_children ?? []).flatMap(l => (l.due ? [l.due] : [])) };
}
type Giving = (g: Giver, i: number) => boolean;
/** Who has brought his part, in the kept pale line. */
const gaveIn = (rows: BookRow[], id: string, paid: Giving): BookRow[] => rows.filter(r => isPaleRow(r) && r.merged_children?.some(l => l.due === id && l.debtors?.length)).map(r => ({ ...r, merged_children: r.merged_children!.map(l => (l.due !== id ? l : { ...l, debtors: (l.debtors as Giver[] ?? []).map(({ paid: _p, ...g }, i) => { void _p; return paid({ ...g, ...(_p ? { paid: true } : {}) }, i) ? { ...g, paid: true } : g; }) })) }));
const gone = () => new Error('Эта строка уже изменилась. Обновите страницу');
/** The tick: the money is here and counts. Of everyone, or of one of those who give. */
export function counted(rows: BookRow[], p: Pale, one?: number): BookRow[] {
  const old = rows.filter(isPay).flatMap(r => r.merged_children ?? []).find(l => l.due === p.id && !l.paid_by);
  if (old && !old.due_part) return [];
  const list = notesOf(rows)[p.id]?.givers ?? [], was = old?.sum_amount ?? 0;
  if (one !== undefined) { const g = list[one], seen = p.givers[one]; if (!g || g.who !== seen?.who || g.amount !== seen.amount) throw gone(); if (g.paid) return []; }
  const brought: Giving = (g, i) => one === undefined || i === one || !!g.paid, debtors = list.filter(brought).map(g => ({ ...g, paid: true }));
  const sum = one === undefined ? Math.max(p.want, was) : cents(was + list[one].amount), part = one !== undefined && (sum < p.want - 0.004 || !list.every(brought));
  const to = (l: BookLine): BookLine => { const { due_part: _q, debtors: _d, ...x } = l; void _q; void _d; return { ...x, sum_amount: sum, ...(l.due_into ? {} : { should_be_amount: sum }), ...(debtors.length ? { debtors } : {}), ...(part ? { due_part: true } : {}) }; }, more = gaveIn(rows, p.id, brought);
  if (old) { const r = rows.find(x => x.merged_children?.includes(old))!; return [{ ...r, merged_children: r.merged_children!.map(l => (l === old ? to(l) : l)) }, ...more].map(addUp); }
  if (p.into) {
    const mine = flat(p.into), r = rows.find(x => isPay(x) && x.merged_children?.some(l => flat(l) === mine));
    if (!r) throw gone();
    let once = false;
    return [{ ...r, merged_children: r.merged_children!.map(l => (!once && flat(l) === mine ? (once = true, to({ ...l, due: p.id, due_into: true })) : l)) }, ...more].map(addUp);
  }
  const r = rows.find(isPay) ?? newPayRow(rows, fresh());
  return [{ ...r, merged_children: [...(r.merged_children ?? []), to({ ...PLAIN, description: p.code, notes: p.name, due: p.id })] }, ...more].map(addUp);
}
/** The line as it was before the first tick; nothing, when the tick has made it. */
const untouched = (l: BookLine): BookLine[] => {
  const { due: _d, due_into: into, due_part: _q, debtors: _g, ...rest } = l; void _d; void _q; void _g;
  return into || l.payout ? [{ ...rest, sum_amount: 0, must_give_amount: 0, ...(into ? {} : { auto: true }) }] : [];
};
/** The tick is taken off: not counted again. Of the whole line, or of one of those who gave. */
export function uncounted(rows: BookRow[], id: string, one?: number): BookRow[] {
  const r = rows.find(x => isPay(x) && x.merged_children?.some(l => l.due === id && !l.paid_by));
  if (!r) return [];
  const list = notesOf(rows)[id]?.givers ?? [], g = one === undefined ? undefined : list[one];
  if (one !== undefined && !g?.paid) return [];
  const still: Giving = (x, i) => one !== undefined && i !== one && !!x.paid, left = list.filter(still);
  return [{ ...r, merged_children: r.merged_children!.flatMap(l => {
    if (l.due !== id || l.paid_by) return [l];
    const sum = g ? cents(l.sum_amount - g.amount) : 0;
    return !g || !left.length || !(sum > 0.004) ? untouched(l) : [{ ...l, sum_amount: sum, ...(l.due_into ? {} : { should_be_amount: sum }), debtors: left, due_part: true }];
  }) }, ...gaveIn(rows, id, still)].map(addUp);
}

/** Paid whole to the supplier, and nothing paid yet. */
const stateOf = (accounts: SupplierAccount[]) => { const paid = new Map<string, string>(), open = new Set<string>(); for (const a of accounts) for (const o of a.orders) { const id = askedKey(o.id, a.key); if (o.total > 0 && !(o.left > 0.004)) paid.set(id, o.paidOn); else if (o.left > 0.004 && !(o.paid > 0.004)) open.add(id); } return { paid, open }; };
/** «Оплатил» is pressed (or the payment cancelled), and the table does not know it yet. null: nothing to do. */
export function settled(rows: BookRow[], accounts: SupplierAccount[], now = fresh()): BookRow[] | null {
  const { paid, open } = stateOf(accounts), list = rows.map(r => ({ ...r })), touched = new Set<BookRow>();
  const lines = (r: BookRow, l: BookLine[]) => { r.merged_children = l; touched.add(r); }, place = (of: (r: BookRow) => boolean, make: () => BookRow) => { let r = list.find(of); if (!r) { r = make(); list.push(r); } return r; };
  const leaves = (l: BookLine) => !!l.due && !l.paid_by && !l.payout && paid.has(l.due), returns = (l: BookLine) => !!l.settled && !!l.due && open.has(l.due);
  const out = list.filter(isPay).flatMap(r => (r.merged_children ?? []).filter(leaves).map(l => ({ r, l }))), back = list.filter(isArchive).flatMap(r => (r.merged_children ?? []).filter(returns));
  for (const r of list) if (isPay(r) && r.merged_children?.some(leaves)) lines(r, r.merged_children.filter(l => !leaves(l))); else if (isArchive(r) && r.merged_children?.some(returns)) lines(r, r.merged_children.filter(l => !returns(l)));
  if (out.length) { const a = place(isArchive, () => newArchiveRow(now)); lines(a, [...(a.merged_children ?? []), ...out.map(({ r, l }) => ({ ...l, paid_at: paid.get(l.due!) || now.at.slice(0, 10), from_group: r.merged_title || r.description, from_month: r.month, settled: true}))]); }
  if (back.length) {
    const p = place(isPay, () => newPayRow(list, now));
    lines(p, [...(p.merged_children ?? []), ...back.map(({ paid_at: _a, from_group: _g, from_month: _m, settled: _s, ...l }) => { void _a; void _g; void _m; void _s; return l; })]);
  }
  // Nobody has to be reminded of this money any more: who gives is put aside, where the reminders do not look, until the payment is cancelled.
  const waits = new Set(list.filter(isPay).flatMap(r => r.merged_children ?? []).map(l => l.due)), old = (l: BookLine) => !!l.due && !l.settled && paid.has(l.due) && !waits.has(l.due);
  for (const r of list) if (isPaleRow(r) && r.merged_children?.some(l => old(l) || returns(l))) lines(r, r.merged_children.map(l => {
    if (returns(l)) { const { settled: _s, kept, ...x } = l; void _s; return { ...x, ...(kept?.length ? { debtors: kept } : {}) }; }
    if (!old(l)) return l;
    const { debtors, ...x } = l; return { ...x, settled: true, ...(debtors?.length ? { kept: debtors } : {}) };
  }));
  return touched.size ? [...touched] : null;
}
/** Puts into the table what was paid in «Поставщики», or cancelled there. true: something was written. */
export async function settleBook(owner: string, accounts: SupplierAccount[]): Promise<boolean> {
  const { data, error } = await supabase.from('accountant_entries').select('*').eq('owner', owner);
  if (error || !settled((data ?? []) as BookRow[], accounts)) return false;
  await change(owner, rows => settled(rows, accounts) ?? []);
  return true;
}
