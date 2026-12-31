import { SOURCES } from './dogWeb';
// Answers of Джорджик as a column: a heading and one row under another. Plain text with marks, so
// the same answer is shown (DogTalk), said aloud, and can be written by the AI:
//   ## Heading
//   - Name | value on the right | line under it | what to do
//   | A | B |   lines like this one under another are a table, the first is its header

export type Block = { kind: 'text'; text: string } | { kind: 'title'; text: string } | { kind: 'table'; rows: string[][] } | { kind: 'row'; name: string; value: string; sub: string; todo: string };
export type Row = [name: string, value?: string, sub?: string, todo?: string];

const cell = (s = '') => s.replace(/[|\n]+/g, ' ').trim();
/** Heading with rows; what does not fit is counted. */
export const column = (title: string, rows: Row[], max = 10) => [
  `## ${cell(title)}`, ...rows.slice(0, max).map(r => `- ${r.map(cell).join(' | ').replace(/(?: \| ?)+$/, '')}`), ...(rows.length > max ? [`И ещё ${rows.length - max}.`] : []),
].join('\n');

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const l of text.split('\n').map(x => x.trim()).filter(Boolean)) {
    if (/^\|.*\|$/.test(l)) {
      const cells = l.slice(1, -1).split('|').map(x => x.trim()), last = out[out.length - 1];
      if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue; // the line under a header
      if (last?.kind === 'table') last.rows.push(cells); else out.push({ kind: 'table', rows: [cells] });
      continue;
    }
    out.push(line(l));
  }
  return out;
}
function line(l: string): Block {
  if (l.startsWith('## ')) return { kind: 'title', text: l.slice(3) };
  if (!l.startsWith('- ')) return { kind: 'text', text: l };
  const [name, value = '', sub = '', todo = ''] = l.slice(2).split('|').map(x => x.trim());
  return { kind: 'row', name, value, sub, todo };
}

const days = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'день' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'дня' : 'дней'}`;
/** For the ear: short phrases, at most max rows under a heading, currencies in words. */
export function phrasesOf(text: string, max = 5): string[] {
  const out: string[] = [];
  let rows = 0, head = '', table = false;
  const parts = blocks(text).filter(b => b.kind === 'title').length;
  const skipped = () => { if (rows > max) out.push(`И ещё ${rows - max}, всё на экране.`); rows = 0; };
  for (const b of blocks(text)) {
    const more = table && b.kind === 'text' && /^И ещё \d+\.$/.test(b.text); table = b.kind === 'table';
    if (more) continue; // the number of all was said with the heading
    if (b.kind === 'title' && b.text === SOURCES) break; // addresses are only read with the eyes
    if (b.kind === 'row') { if (++rows <= max) out.push([[b.name, b.value].filter(Boolean).join(', '), b.sub, b.todo].filter(Boolean).join('. ') + '.'); continue; }
    if (b.kind === 'text' && rows > max && /^И ещё \d+\.$/.test(b.text)) { rows += Number(b.text.match(/\d+/)![0]); continue; }
    skipped();
    if (b.kind === 'title' && / · \d+$/.test(b.text)) { head = b.text.replace(' · ', ': '); continue; }
    if (b.kind === 'table' && head) { // a part of the report: the number and the sum; asked for alone, also its rows
      const [names, ...all] = b.rows, sum = all.filter(r => r[0] === 'Итого').map(r => r[r.length - 1]).join(' и '), list = all.filter(r => r[0] !== 'Итого');
      out.push(`${head}${sum ? `, итого ${sum}` : ''}.`); head = '';
      if (parts <= 2) { for (const r of list.slice(0, max)) out.push(`${r[0]}, ${r.slice(1).map((c, i) => (names[i + 1] === 'Дней' ? days(Number(c)) : c.replace(/[.\s]+$/, ''))).filter(c => c !== '—').join(', ')}.`); if (list.length > max) out.push(`И ещё ${list.length - max}, всё на экране.`); }
      continue;
    }
    if (b.kind === 'table' && b.rows[0][1] === 'Почему') { // «С чего начать»: the first one whole, then who is next
      const [one, ...next] = b.rows.slice(1);
      out.pop(); out.push(`Начните с ${one[0]}: ${one[1]}. ${one[2]}.`, ...(next.length ? [`Потом ${next.slice(0, 2).map(r => r[0]).join(' и ')}.`] : []));
      continue;
    }
    if (b.kind === 'table') { out.push(`Таблица на экране, строк ${b.rows.length - 1}.`); continue; }
    out.push(/[.!?]$/.test(b.text) ? b.text : `${b.text}.`);
  }
  skipped();
  return out.map(s => s.replace(/(\d)[\s\u00a0](?=\d{3}(?!\d))/g, '$1').replace(/\bAED\b/g, 'дирхам').replace(/\bUSD\b/g, 'долларов').replace(/\bTJS\b/g, 'сомони').replace(/[«»]/g, ''));
}
