import type { DogAction, DogReply } from './dogActions';
import { sizeOf, type DogFile } from './dogFiles';

// Many files in one question: they go to the AI by parts, so each part is read in time, and come back as one
// answer. A part has at most ten files: the server gives back at most ten suppliers for a question. Pure.

export const PART = 10, PART_SIZE = 9_000_000;
export function partsOfFiles(files: DogFile[]): DogFile[][] {
  const out: DogFile[][] = [];
  let size = 0;
  for (const f of files) {
    const n = sizeOf(f);
    if (!out.length || out[out.length - 1].length >= PART || size + n > PART_SIZE) { out.push([]); size = 0; }
    out[out.length - 1].push(f); size += n;
  }
  return out;
}
export const partTask = (text: string, i: number, all: number, from: number, to: number, files: number) => `${text.slice(0, 1700)}\n\n(Всего файлов ${files}, они идут частями. Это часть ${i + 1} из ${all}: файлы ${from}–${to}. Сделай то, о чём прошу, только по ним, остальные разберёшь отдельно.)`;
/** After all parts: one answer out of them, without the files. */
export const wholeTask = (text: string, files: number, all: number) => `Я прислал файлы частями (файлов ${files}, частей ${all}), каждую часть ты уже разобрал: твои ответы по порядку в разговоре выше. Собери из них один общий ответ на мою просьбу. Повторы убери, общие суммы и количества посчитай по всем частям вместе, ничего не добавляй от себя. Моя просьба: «${text.slice(0, 1400)}»`;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const join = (a: string[], b: string[]) => [...a, ...b.filter(x => !a.some(y => same(x, y)))];
/** One order or one supplier read in two parts is one card. */
export function joinActions(list: DogAction[]): DogAction[] {
  const out: DogAction[] = [];
  for (const a of list) {
    const i = out.findIndex(b => b.type === a.type && (JSON.stringify(b) === JSON.stringify(a)
      || (a.type === 'create_supplier' && !!a.card && !!b.card && same(a.card.company, b.card.company))
      || (a.type === 'create_order' && same(a.client, b.client) && a.currency === b.currency && same(a.supplier, b.supplier) && a.zone === b.zone && a.order_type === b.order_type)
      || (a.type === 'order_prices' && a.id === b.id && a.currency === b.currency && same(a.supplier, b.supplier))));
    if (i < 0) { out.push(a); continue; }
    const b = out[i];
    if (JSON.stringify(b) === JSON.stringify(a)) continue;
    if (a.card && b.card) {
      const c = b.card, d = a.card;
      out[i] = { ...b, card: { ...c, nick: c.nick || d.nick, sellers: [...c.sellers, ...d.sellers.filter(s => !c.sellers.some(x => JSON.stringify(x) === JSON.stringify(s)))], places: join(c.places, d.places), address: c.address || d.address, brands: join(c.brands, d.brands), kinds: join(c.kinds, d.kinds), service: c.service || d.service, note: join([c.note ?? ''], [d.note ?? '']).filter(Boolean).join('\n') } };
    } else out[i] = { ...b, lines: [...b.lines, ...a.lines] };
  }
  return out;
}

export interface PartDone { from: number; to: number; names: string[]; reply: DogReply | null }
/** What to tell when there are cards to press: how many, then the words of each part. */
export function joinReplies(done: PartDone[], actions: DogAction[]): string {
  const ok = done.filter(d => d.reply), n = ok.reduce((s, d) => s + d.names.length, 0);
  return [`Разобрал файлов: ${n}. Карточек: ${actions.length}. Проверьте и нажмите «Сделать всё».`, ...ok.filter(d => d.reply!.reply.trim()).flatMap(d => [`## Файлы ${d.from}–${d.to}`, d.reply!.reply.trim()])].join('\n');
}
export const missed = (done: PartDone[]) => { const l = done.filter(d => !d.reply).flatMap(d => d.names); return l.length ? `Не разобрал файлов: ${l.length}. Пришлите их ещё раз: ${l.slice(0, 10).join(', ')}${l.length > 10 ? ` и ещё ${l.length - 10}` : ''}.` : ''; };
