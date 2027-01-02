import { addUp, hasCode, hasName, isArchive, isPaleRow, isPay, near, newPayRow, PALE_TITLE, syncBook, type BookLine, type BookRow } from './cashBook';
import { askedKey, type AskedMap } from './paymentRequests';
import { supabase } from './supabase';
import { othersOf, whoIs, type Named, type SupplierAccount } from './supplierSums';

// «Поставщики → Оплата»: the supplier was asked to come for his money («Запрошено»). «Бухгалтер» shows it under «Оплата поставщикам» as a pale line that is not counted.
// The tick makes it a real line: its sum is added to «Сумма в наличии». The same tick takes it back.
// It comes by itself with «Запрошено», or by «Отметить в «Бухгалтере»» of the order. The line is worked out from the orders; only what the owner changed in it is kept (the row PALE_TITLE).

/** Who gives the money for it, as in «Кто даст» of the table. */
export interface Giver { amount: number; who: string; since?: string; due?: string; paid?: boolean }
export type Notes = Record<string, { on?: boolean; want?: number; givers: Giver[] }>;
export const notesOf = (rows: Pick<BookRow, 'merged_title' | 'merged_children'>[]): Notes => Object.fromEntries(rows.filter(isPaleRow).flatMap(r => r.merged_children ?? []).filter(l => l.due).map(l => [l.due!, { on: l.on, want: l.want, givers: (l.debtors ?? []) as Giver[] }]));

export interface Pale { /** order|supplier */ id: string; /** the client and the number of the order */ code: string; name: string; sum: number; givers: Giver[]; /** the line of the payout waits without money: the tick fills it */ into?: BookLine; /** something like it is already in «Оплачено поставщикам» */ paid: boolean }

export function paleLines(rows: BookRow[], accounts: SupplierAccount[], saved: Named[], asked: AskedMap, notes: Notes = {}): Pale[] {
  const open = rows.filter(isPay).flatMap(r => r.merged_children ?? []).filter(l => !l.paid_by), paid = rows.filter(isArchive).flatMap(r => r.merged_children ?? []);
  const textOf = (l: BookLine) => `${l.description} ${l.notes}`, sumOf = (l: BookLine) => Math.max(Number(l.sum_amount) || 0, Number(l.should_be_amount) || 0), here = new Set(open.map(l => l.due).filter(Boolean));
  const all = accounts.flatMap(a => a.orders.flatMap(o => {
    const id = askedKey(o.id, a.key), m = asked[id], own = notes[id];
    if (!(own?.on ?? m?.asked) || !(o.left > 0.004) || here.has(id)) return [];
    const s = whoIs(saved, a.company), names = [a.nick, a.company, ...(s ? othersOf(s) : [])].map(x => x.trim()).filter(Boolean), sum = own?.want ?? (m?.asked && m.sum > 0 ? Math.min(m.sum, o.left) : o.left);
    return paid.some(l => l.due === id && sumOf(l) > sum - 1) ? [] : [{ id, code: orderName(o), codes: [o.client, o.number].filter(Boolean), names, name: names[0] ?? '', sum }];
  }));
  // The owner may have written the line himself. One line stands for one order only.
  const used = new Set<BookLine>(), found = new Map<string, BookLine>();
  for (const fit of [(l: BookLine, d: typeof all[number]) => near(sumOf(l), d.sum) && hasName(textOf(l), d.names), (l: BookLine, d: typeof all[number]) => near(sumOf(l), d.sum), (l: BookLine, d: typeof all[number]) => hasName(textOf(l), d.names)])
    for (const d of all) {
      const hit = found.has(d.id) ? undefined : open.find(l => !l.due && !used.has(l) && d.codes.some(c => hasCode(textOf(l), c)) && fit(l, d));
      if (hit) { used.add(hit); found.set(d.id, hit); }
    }
  return all.flatMap((d): Pale[] => {
    const l = found.get(d.id), empty = l && !l.sum_amount && !l.must_give_amount && !l.card_amount && !l.debtors?.length;
    if (l && !empty) return [];
    return [{ id: d.id, code: d.code, name: d.name, sum: d.sum, givers: notes[d.id]?.givers ?? [], ...(l ? { into: l } : {}), paid: paid.some(x => d.codes.some(c => hasCode(textOf(x), c)) && (x.due === d.id || hasName(textOf(x), d.names))) }];
  }).sort((a, b) => b.sum - a.sum);
}

/** «TJ-102 · 9904» */
export const orderName = (o: { client: string; number: string }) => [...new Set([o.client, o.number].map(x => (x ?? '').trim()).filter(Boolean))].join(' · ');
/** The base keeps the parts of a line in another order. */
const flat = (l: BookLine) => JSON.stringify(Object.entries(l).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)));
const fail = () => new Error('Не получилось сохранить. Проверьте интернет и попробуйте ещё раз');

/** Reads the table fresh, changes it and writes, all together or nothing. Once more if another device changed it in this very moment. */
async function change(owner: string, make: (rows: BookRow[]) => BookRow[], read: () => Promise<BookRow[]> = () => syncBook(owner).then(s => s.rows)): Promise<BookRow[]> {
  for (let again = 0; ; again++) {
    const rows = await read().catch(() => { throw fail(); }), next = make(rows), old = new Map(rows.map(r => [r.id, r]));
    if (!next.length) return rows;
    const { error } = await supabase.rpc('cash_book', { changes: next.map(r => ({ row: addUp(r), was: old.has(r.id) ? { lines: old.get(r.id)!.merged_children ?? null, sum: old.get(r.id)!.sum_amount } : null })), books: [] });
    if (!error) return [...rows.filter(r => !next.some(n => n.id === r.id)), ...next];
    if (again || !/changed meanwhile/.test(error.message)) throw fail();
  }
}
const fresh = () => { const d = new Date(); return { month: d.toLocaleDateString('sv-SE').slice(0, 7), at: d.toISOString(), newId: () => crypto.randomUUID() }; };
const PLAIN = { sum_amount: 0, should_be_amount: 0, must_give_amount: 0 };
/** The hidden row with this line changed. */
function noted(rows: BookRow[], id: string, text: { code: string; name: string }, to: (l: BookLine) => BookLine): BookRow {
  const r = rows.find(isPaleRow) ?? { ...newPayRow(rows, fresh()), merged_title: PALE_TITLE, description: 'Ожидаем', position: -1 }, l = r.merged_children ?? [], is = l.find(x => x.due === id) ?? { ...PLAIN, description: text.code, notes: text.name, due: id };
  return { ...r, merged_children: [...l.filter(x => x.due !== id), { ...to(is), ...PLAIN }] };
}
/** The sum, who gives it, shown or not. Touches nothing that is counted. */
export async function saveNote(owner: string, id: string, text: { code: string; name: string }, to: { on?: boolean; want?: number; givers?: Giver[] }): Promise<Notes> {
  const { givers, ...rest } = to;
  return notesOf(await change(owner, rows => [noted(rows, id, text, l => { const { debtors, ...x } = { ...l, ...rest }, list = givers ?? debtors ?? []; return { ...x, ...(list.length ? { debtors: list } : {}) }; })], () => readPale(owner)));
}
const readPale = async (owner: string) => { const { data, error } = await supabase.from('accountant_entries').select('*').eq('owner', owner).eq('merged_title', PALE_TITLE); if (error) throw error; return (data ?? []) as BookRow[]; };
/** For «Поставщики»: what is kept about the pale lines, and which are counted already. */
export async function readMarks(owner: string): Promise<{ notes: Notes; counted: string[] }> {
  const { data, error } = await supabase.from('accountant_entries').select('merged_title, description, merged_children').eq('owner', owner);
  if (error) throw error;
  const rows = (data ?? []) as BookRow[];
  return { notes: notesOf(rows), counted: rows.filter(isPay).flatMap(r => r.merged_children ?? []).flatMap(l => (l.due ? [l.due] : [])) };
}
/** The order is paid to the supplier: nobody has to be reminded of this money any more. */
export const forget = (owner: string, ids: string[]) => change(owner, rows => rows.filter(r => r.merged_children?.some(l => ids.includes(l.due!))).map(r => ({ ...r, merged_children: r.merged_children!.filter(l => !ids.includes(l.due!)) })), () => readPale(owner));

const paidAll = (rows: BookRow[], id: string, paid: boolean): BookRow[] => rows.filter(r => isPaleRow(r) && r.merged_children?.some(l => l.due === id && l.debtors?.length)).map(r => ({ ...r, merged_children: r.merged_children!.map(l => (l.due !== id ? l : { ...l, debtors: (l.debtors as Giver[] ?? []).map(({ paid: _p, ...g }) => { void _p; return paid ? { ...g, paid: true } : g; }) })) }));
/** The tick: the money is here and counts. */
export const countIt = (owner: string, p: Pale) => change(owner, rows => {
  if (rows.some(r => isPay(r) && r.merged_children?.some(l => l.due === p.id))) return []; // ticked on another device
  const gave = p.givers.length ? { debtors: p.givers.map(g => ({ ...g, paid: true })) } : {}, more = paidAll(rows, p.id, true);
  if (p.into) {
    const was = flat(p.into), r = rows.find(x => isPay(x) && x.merged_children?.some(l => flat(l) === was));
    if (!r) throw new Error('Эта строка уже изменилась. Обновите страницу');
    let once = false;
    return [{ ...r, merged_children: r.merged_children!.map(l => (!once && flat(l) === was ? (once = true, { ...l, ...gave, sum_amount: p.sum, due: p.id, due_into: true }) : l)) }, ...more];
  }
  const r = rows.find(isPay) ?? newPayRow(rows, fresh());
  return [{ ...r, merged_children: [...(r.merged_children ?? []), { sum_amount: p.sum, description: p.code, should_be_amount: p.sum, must_give_amount: 0, notes: p.name, due: p.id, ...gave }] }, ...more];
});
/** The tick is taken off: not counted again. */
export const dontCount = (owner: string, line: BookLine) => change(owner, rows => {
  const r = rows.find(x => isPay(x) && x.merged_children?.some(l => l.due === line.due && !l.paid_by));
  if (!r) return [];
  return [{ ...r, merged_children: r.merged_children!.flatMap(l => {
    if (l.due !== line.due || l.paid_by) return [l];
    const { due: _d, due_into: into, debtors: _g, ...rest } = l; void _d; void _g;
    return into || l.payout ? [{ ...rest, sum_amount: 0, must_give_amount: 0, ...(into ? {} : { auto: true }) }] : [];
  }) }, ...paidAll(rows, line.due!, false)];
});
