import { addUp, hasCode, hasName, isArchive, isPaleRow, isPay, near, newArchiveRow, newPayRow, PALE_TITLE, syncBook, type BookLine, type BookRow } from './cashBook';
import { askedKey, type AskedMap } from './paymentRequests';
import { supabase } from './supabase';
import { othersOf, whoIs, type Named, type StatementOrder, type SupplierAccount } from './supplierSums';

// «Поставщики → Оплата»: the supplier was asked to come for his money («Запрошено»). «Бухгалтер» shows it under «Оплата поставщикам» as a pale line that is not counted.
// The tick makes it a real line: its sum is added to «Сумма в наличии». The same tick takes it back.
// As everything in the table, it is changed only in «Изменить» and written with «Сохранить»: counted, uncounted and withNote give the changed rows and write nothing.
// It comes by itself with «Запрошено», or by «Отметить в «Бухгалтере»» of the order. The line is worked out from the orders; only what the owner changed in it is kept (the row PALE_TITLE).
// With several people who give, each one has a tick of his own: what he brought counts, the rest stays pale. When the order is paid to the supplier, the line leaves for «Оплачено поставщикам» by itself (settleBook).
// «Оплатил» with Cash takes the sum out of the cash, with Bank Transfer the cash stays here as a line of its own. A part takes only that part. Who has not given yet stays in «Должны дать».

/** Who gives the money for it, as in «Кто даст» of the table. */
export interface Giver { amount: number; who: string; since?: string; due?: string; paid?: boolean }
export type Notes = Record<string, { on?: boolean; want?: number; past?: number; givers: Giver[] }>;
export const notesOf = (rows: Pick<BookRow, 'merged_title' | 'merged_children'>[]): Notes => Object.fromEntries(rows.filter(isPaleRow).flatMap(r => r.merged_children ?? []).filter(l => l.due && !l.settled).map(l => [l.due!, { on: l.on, want: l.want, past: l.past, givers: (l.debtors ?? []) as Giver[] }]));

export interface Pale { /** order|supplier */ id: string; /** the client and the number of the order */ code: string; name: string; /** still to come */ sum: number; /** the whole sum */ want: number; /** already counted */ got: number; givers: Giver[]; /** the line of the payout waits without money: the tick fills it */ into?: BookLine; /** paid to the supplier before anything was marked here */ past?: number; /** something like it is already in «Оплачено поставщикам» */ paid: boolean }

export function paleLines(rows: BookRow[], accounts: SupplierAccount[], saved: Named[], asked: AskedMap, notes: Notes = {}): Pale[] {
  const open = rows.filter(isPay).flatMap(r => r.merged_children ?? []).filter(l => !l.paid_by && !l.closed), paid = rows.filter(isArchive).flatMap(r => r.merged_children ?? []);
  const textOf = (l: BookLine) => `${l.description} ${l.notes}`, sumOf = (l: BookLine) => Math.max(Number(l.sum_amount) || 0, Number(l.should_be_amount) || 0), here = new Map(open.filter(l => l.due).map(l => [l.due!, l]));
  const all = accounts.flatMap(a => a.orders.flatMap(o => {
    const id = askedKey(o.id, a.key), m = asked[id], own = notes[id];
    const spent = spentOf(rows, id), part = spent.paid, wait = !!own?.givers.some(g => !g.paid);
    if (!((own?.on ?? m?.asked) || (part > 0 && wait)) || !(o.left > 0.004) || (here.has(id) && !here.get(id)!.due_part)) return [];
    const s = whoIs(saved, a.company), names = [a.nick, a.company, ...(s ? othersOf(s) : [])].map(x => x.trim()).filter(Boolean), ask = m?.asked && m.sum > 0 ? Math.min(m.sum, o.left) : m?.asked || !part ? o.left : 0, sum = own?.want && own.want > part + 0.004 ? own.want : cents(part + ask);
    const got = here.has(id) || spent.is ? cents((Number(here.get(id)?.sum_amount) || 0) + spent.cash) : null, past = got === null && !own?.givers.length ? cents(Math.max(0, paysOf(o).reduce((n, p) => n + p.sum, 0) - otherOf(rows, id))) : 0, rest = cents(Math.max(0, sum - (got ?? 0)));
    if (got !== null && !(rest > 0.004) && !wait) return [];
    return got === null && paid.some(l => l.due === id && sumOf(l) > sum - 1) ? [] : [{ id, code: orderName(o), codes: [o.client, o.number].filter(Boolean), names, name: names[0] ?? '', sum, rest, got, past }];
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
    return [{ id: d.id, code: d.code, name: d.name, sum: d.rest, want: d.sum, got: d.got ?? 0, givers: notes[d.id]?.givers ?? [], ...(l ? { into: l } : {}), ...(d.past > 0.004 ? { past: d.past } : {}), paid: d.got === null && paid.some(x => d.codes.some(c => hasCode(textOf(x), c)) && (x.due === d.id || hasName(textOf(x), d.names))) }];
  }).sort((a, b) => b.sum - a.sum);
}

/** What «Оплатил» has already taken through the table for an order that is still open. is: anything at all; paid: to the supplier; cash: out of the money here. */
const spentOf = (rows: BookRow[], id: string) => { const l = archiveOf(rows).filter(x => x.due === id && x.settled && x.gave !== undefined && !x.closed); return { is: l.length > 0, paid: cents(l.reduce((n, x) => n + x.gave!, 0)), cash: cashOf(l) }; };
const archiveOf = (rows: BookRow[]) => rows.filter(isArchive).flatMap(r => r.merged_children ?? []), cashOf = (l: BookLine[]) => cents(l.reduce((n, x) => n + (x.how === 'bank' ? 0 : Number(x.sum_amount) || 0), 0));
/** Given by the bookkeeper, or moved to «Оплачено поставщикам» by hand: the table knows it already. */
const otherOf = (rows: BookRow[], id: string) => cents(archiveOf(rows).filter(l => !l.settled && (l.order === id || l.due === id)).reduce((n, l) => n + (Number(l.sum_amount) || 0), 0));
/** The payments to the supplier. An order of the archive that nobody marked is one without a way. */
const paysOf = (o: StatementOrder) => o.payments.map(p => ({ on: p.on, how: p.how as string, sum: p.sum }));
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
  const r = rows.find(isPaleRow) ?? newPaleRow(rows, fresh()), l = r.merged_children ?? [], is = l.find(x => x.due === id && !x.settled) ?? { ...PLAIN, description: text.code, notes: text.name, due: id, ...(l.find(x => x.due === id)?.past ? { past: l.find(x => x.due === id)!.past } : {}) };
  return { ...r, merged_children: [...l.filter(x => x.due !== id), { ...to(is), ...PLAIN }] };
}
export interface NoteChange { on?: boolean; want?: number; past?: number; givers?: Giver[] }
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
  return { notes: notesOf(rows), counted: rows.filter(isPay).flatMap(r => r.merged_children ?? []).flatMap(l => (l.due && !l.closed ? [l.due] : [])) };
}
type Giving = (g: Giver, i: number) => boolean;
/** Who has brought his part, in the kept pale line. */
const gaveIn = (rows: BookRow[], id: string, paid: Giving): BookRow[] => rows.filter(r => isPaleRow(r) && r.merged_children?.some(l => l.due === id && l.debtors?.length)).map(r => ({ ...r, merged_children: r.merged_children!.map(l => (l.due !== id ? l : { ...l, debtors: (l.debtors as Giver[] ?? []).map(({ paid: _p, ...g }, i) => { void _p; return paid({ ...g, ...(_p ? { paid: true } : {}) }, i) ? { ...g, paid: true } : g; }) })) }));
const gone = () => new Error('Эта строка уже изменилась. Обновите страницу');
/** The tick: the money is here and counts. Of everyone, or of one of those who give. */
export function counted(rows: BookRow[], p: Pale, one?: number): BookRow[] {
  const old = rows.filter(isPay).flatMap(r => r.merged_children ?? []).find(l => l.due === p.id && !l.paid_by && !l.closed), spent = spentOf(rows, p.id).cash;
  if (old && !old.due_part) return [];
  const list = notesOf(rows)[p.id]?.givers ?? [], was = cents((old?.sum_amount ?? 0) + spent);
  if (one !== undefined) { const g = list[one], seen = p.givers[one]; if (!g || g.who !== seen?.who || g.amount !== seen.amount) throw gone(); if (g.paid) return []; }
  const brought: Giving = (g, i) => one === undefined || i === one || !!g.paid, debtors = list.filter(brought).map(g => ({ ...g, paid: true }));
  const sum = one === undefined ? Math.max(p.want, was) : cents(was + list[one].amount), part = one !== undefined && (sum < p.want - 0.004 || !list.every(brought));
  const to = (l: BookLine): BookLine => { const { due_part: _q, debtors: _d, ...x } = l; void _q; void _d; return { ...x, sum_amount: cents(sum - spent), ...(l.due_into ? {} : { should_be_amount: cents(Math.max(0, sum - spent)) }), ...(debtors.length ? { debtors } : {}), ...(part ? { due_part: true } : {}) }; }, more = p.past ? withNote(rows, p.id, p, { past: p.past }) : gaveIn(rows, p.id, brought);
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
  const mine = (l: BookLine) => l.due === id && !l.paid_by && !l.closed, spent = spentOf(rows, id).cash, kept = rows.filter(isPaleRow).flatMap(x => x.merged_children ?? []).find(l => l.due === id);
  let r = rows.find(x => isPay(x) && x.merged_children?.some(mine));
  // All of it is already at the supplier: the line is not here, but it can still be taken back.
  if (!r && spent > 0.004) { const p = rows.find(isPay) ?? newPayRow(rows, fresh()); r = { ...p, merged_children: [...(p.merged_children ?? []), { ...PLAIN, description: kept?.description ?? '', notes: kept?.notes ?? '', due: id }] }; }
  if (!r) return [];
  const list = notesOf(rows)[id]?.givers ?? [], g = one === undefined ? undefined : list[one];
  if (one !== undefined && !g?.paid) return [];
  const still: Giving = (x, i) => one !== undefined && i !== one && !!x.paid, left = list.filter(still);
  return [{ ...r, merged_children: r.merged_children!.flatMap(l => {
    if (!mine(l)) return [l];
    const sum = g ? cents(l.sum_amount - g.amount) : -spent;
    if (spent > 0.004) { const { debtors: _d, ...x } = l; void _d; return Math.abs(sum) < 0.005 ? [] : [{ ...x, sum_amount: sum, should_be_amount: Math.max(0, sum), ...(left.length ? { debtors: left } : {}), due_part: true }]; }
    return !g || !left.length || !(sum > 0.004) ? untouched(l) : [{ ...l, sum_amount: sum, ...(l.due_into ? {} : { should_be_amount: sum }), debtors: left, due_part: true }];
  }) }, ...gaveIn(rows, id, still)].map(addUp);
}

type Paid = { on: string; how: string; sum: number };
const wayOf = (l: { how?: string; sum: number }[]) => l.map(p => `${p.how || ''}:${Math.round(p.sum * 100)}`).sort().join();
/** Without what has nothing to do with this cash: paid before the line was touched, or given by the bookkeeper. */
function newPays(pays: Paid[], past: number, other: number): Paid[] {
  const cut = (l: Paid[], n: number, of: (p: Paid) => boolean) => l.flatMap(p => { if (!of(p) || !(n > 0.004)) return [p]; const x = Math.min(n, p.sum); n = cents(n - x); return p.sum - x > 0.004 ? [{ ...p, sum: cents(p.sum - x) }] : []; });
  return cut(cut(pays, past, () => true), other, p => p.how !== 'bank');
}
/** One who owed has brought the money: it is in the cash, and he owes nothing. When nobody owes and nothing is left, the line goes. */
export function debtPaid(rows: BookRow[], id: string, one: number): BookRow[] {
  const r = rows.find(x => isPay(x) && x.merged_children?.some(l => l.due === id && l.closed)), l = r?.merged_children!.find(x => x.due === id && x.closed), g = (l?.debtors as Giver[] | undefined)?.[one];
  if (!r || !l || !g || g.paid) return [];
  const debtors = (l.debtors as Giver[]).map((x, i) => (i === one ? { ...x, paid: true } : x)), sum = cents(l.sum_amount + g.amount), must = cents(debtors.reduce((n, x) => n + (x.paid ? 0 : x.amount), 0));
  const to: BookLine[] = Math.abs(sum) < 1 && !must ? [] : [{ ...l, sum_amount: sum, should_be_amount: Math.max(0, sum), must_give_amount: must, debtors }];
  return [addUp({ ...r, merged_children: r.merged_children!.flatMap(x => (x === l ? to : [x])) })];
}
/** A payment is taken back in the table by hand: it is not taken again by itself. */
export const letGo = (rows: BookRow[], l: BookLine): BookRow[] => (l.settled && l.gave !== undefined && l.due ? rows.filter(r => isPaleRow(r) && r.merged_children?.some(x => x.due === l.due)).map(r => ({ ...r, merged_children: r.merged_children!.map(x => (x.due === l.due ? { ...x, past: cents((x.past ?? 0) + l.gave!) } : x)) })) : []);

/** «Оплатил» is pressed (whole or a part), or the payment cancelled, and the table does not know it yet. null: nothing to do.
 *  What was collected for an order is always its lines here plus the cash that has left through it, so any payment can be put in or taken out again. */
export function settled(rows: BookRow[], accounts: SupplierAccount[], now = fresh()): BookRow[] | null {
  const list = rows.map(r => ({ ...r })), touched = new Set<BookRow>();
  const lines = (r: BookRow, l: BookLine[]) => { r.merged_children = l; touched.add(r); }, place = (of: (r: BookRow) => boolean, make: () => BookRow) => { let r = list.find(of); if (!r) { r = make(); list.push(r); } return r; };
  const all = (of: (r: BookRow) => boolean, is: (l: BookLine) => boolean) => list.filter(of).flatMap(r => (r.merged_children ?? []).filter(is).map(l => ({ r, l })));
  for (const a of accounts) for (const o of a.orders) {
    const id = askedKey(o.id, a.key), mine = all(isPay, l => l.due === id && !l.paid_by), arch = all(isArchive, l => l.due === id && !!l.settled).map(x => x.l), note = all(isPaleRow, l => l.due === id)[0]?.l;
    if (!mine.length && !arch.length && !note) continue;
    if (mine.some(x => x.l.payout)) continue; // the bookkeeper gives it
    const full = o.total > 0 && !(o.left > 0.004), pays = paysOf(o), putNote = (l: BookLine) => { const r = place(isPaleRow, () => newPaleRow(list, now)); lines(r, [...(r.merged_children ?? []).filter(x => x.due !== id), l]); };
    const known = ((note?.settled ? note.kept : note?.debtors) ?? []) as Giver[];
    if (!mine.length && !arch.length && !known.length) { // nobody has touched it: only the mark is put aside, until the payment is cancelled
      if (full && !note!.settled) putNote({ ...note!, settled: true }); else if (note!.settled && !pays.length) { const { settled: _s, ...x } = note!; void _s; putNote(x); }
      continue;
    }
    if (arch.some(l => l.gave === undefined) && pays.length) continue; // put there before parts were known: it stands for the whole order
    const want = newPays(pays, note?.past ?? 0, otherOf(list, id)), same = wayOf(want) === wayOf(arch.map(l => ({ how: l.how, sum: l.gave ?? -1 })));
    const shut = mine.find(x => x.l.closed)?.l, wasClosed = !!shut || !!note?.settled || arch.some(l => l.closed), sum = (l: { sum: number }[]) => l.reduce((n, p) => n + p.sum, 0);
    if (same && (wasClosed || !full)) continue;
    const closed = full || (wasClosed && sum(want) >= sum(arch.map(l => ({ sum: l.gave ?? 0 }))) - 0.004);
    const line = mine.find(x => !x.l.closed)?.l, from = arch.find(l => l.from)?.from ?? (arch.some(l => l.gave === undefined) ? oldLine(arch[0]) : line), group = mine[0]?.r ?? list.find(isPay);
    let got = cents(mine.reduce((n, x) => n + (Number(x.l.sum_amount) || 0), 0) + cashOf(arch));
    if (from && !want.length && Math.abs(from.sum_amount - got) < 1) got = from.sum_amount;
    // Who was in the line of the debt and is not there any more has paid.
    const givers = known.map(g => { if (g.paid || !note?.settled) return g; const is = (shut?.debtors as Giver[] | undefined)?.find(x => x.who === g.who && x.amount === g.amount); return shut ? { ...g, ...(is?.paid ? { paid: true } : {}) } : { ...g, paid: true }; });
    const owe = givers.filter(g => !g.paid && g.amount > 0), text = { description: from?.description ?? note?.description ?? orderName(o), notes: from?.notes ?? note?.notes ?? (a.nick.trim() || a.company) };
    const cash = sum(want.filter(p => p.how === 'cash'));
    let free = Math.max(0, got - cash);
    const given = want.map((p): BookLine => { const took = p.how ? p.sum : Math.min(p.sum, free); if (!p.how) free -= took; return { ...PLAIN, ...text, sum_amount: cents(took), should_be_amount: p.sum, paid_at: p.on || now.at.slice(0, 10), from_group: group?.merged_title || group?.description || '', from_month: group?.month ?? now.month, due: id, settled: true, how: p.how, gave: p.sum, ...(closed ? { closed: true } : {}), ...(from ? { from } : {}) }; });
    const rest = cents(got - cashOf(given)), must = cents(owe.reduce((n, g) => n + g.amount, 0));
    let next: BookLine[] = [];
    if (closed) next = Math.abs(rest) < 1 && !must ? [] : [{ ...PLAIN, ...text, due: id, closed: true, sum_amount: Math.abs(rest) < 1 ? 0 : rest, should_be_amount: Math.abs(rest) < 1 ? 0 : Math.max(0, rest), must_give_amount: must, ...(owe.length ? { debtors: owe } : {}) }];
    else if (from && !want.length && from.sum_amount === got) next = [from];
    else if (Math.abs(rest) > 0.004) {
      const { due_part: _q, debtors: _d, due_into: into, ...x } = from ?? { ...PLAIN, ...text, due: id }, brought = givers.filter(g => g.paid); void _q; void _d;
      next = [{ ...x, sum_amount: rest, should_be_amount: into && !want.length ? from!.should_be_amount : Math.max(0, rest), ...(into && !want.length ? { due_into: true } : {}), ...(brought.length ? { debtors: brought } : {}), ...(!from || from.due_part || owe.length ? { due_part: true } : {}) }];
    }
    const at = mine[0]?.l;
    if (at) { for (const r of new Set(mine.map(x => x.r))) lines(r, r.merged_children!.flatMap(l => (l === at ? next : mine.some(x => x.l === l) ? [] : [l]))); }
    else if (next.length) { const r = place(isPay, () => newPayRow(list, now)); lines(r, [...(r.merged_children ?? []), ...next]); }
    if (arch.length || given.length) { const r = place(isArchive, () => newArchiveRow(now)); for (const x of list) if (isArchive(x) && x.merged_children?.some(l => arch.includes(l))) lines(x, x.merged_children.filter(l => !arch.includes(l))); lines(r, [...(r.merged_children ?? []), ...given]); }
    // While the order is open who gives is in the hidden row; after that in the line of the debt, where the reminders find them.
    if (note || closed) { const { settled: _s, kept: _k, debtors: _d, ...x } = note ?? { ...PLAIN, ...text, due: id }; void _s; void _k; void _d; putNote({ ...x, ...(closed ? { settled: true, ...(givers.length ? { kept: givers } : {}) } : givers.length ? { debtors: givers } : {}) }); }
  }
  return touched.size ? [...touched] : null;
}
/** A line put aside before the parts were known. */
const oldLine = ({ paid_at: _a, from_group: _g, from_month: _m, settled: _s, ...l }: BookLine): BookLine => { void _a; void _g; void _m; void _s; return l; };
/** Puts into the table what was paid in «Поставщики», or cancelled there. true: something was written. */
export async function settleBook(owner: string, accounts: SupplierAccount[]): Promise<boolean> {
  const { data, error } = await supabase.from('accountant_entries').select('*').eq('owner', owner);
  if (error || !settled((data ?? []) as BookRow[], accounts)) return false;
  await change(owner, rows => settled(rows, accounts) ?? []);
  return true;
}
