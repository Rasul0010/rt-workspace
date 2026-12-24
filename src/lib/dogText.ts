// Answers of Джорджик as a column: a heading and one row under another. Plain text with marks, so
// the same answer is shown (DogTalk), said aloud, and can be written by the AI:
//   ## Heading
//   - Name | value on the right | line under it | what to do

export type Block = { kind: 'text'; text: string } | { kind: 'title'; text: string } | { kind: 'row'; name: string; value: string; sub: string; todo: string };
export type Row = [name: string, value?: string, sub?: string, todo?: string];

const cell = (s = '') => s.replace(/[|\n]+/g, ' ').trim();
/** Heading with rows; what does not fit is counted. */
export const column = (title: string, rows: Row[], max = 10) => [
  `## ${cell(title)}`, ...rows.slice(0, max).map(r => `- ${r.map(cell).join(' | ').replace(/(?: \| ?)+$/, '')}`), ...(rows.length > max ? [`И ещё ${rows.length - max}.`] : []),
].join('\n');

export function blocks(text: string): Block[] {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map((l): Block => {
    if (l.startsWith('## ')) return { kind: 'title', text: l.slice(3) };
    if (!l.startsWith('- ')) return { kind: 'text', text: l };
    const [name, value = '', sub = '', todo = ''] = l.slice(2).split('|').map(x => x.trim());
    return { kind: 'row', name, value, sub, todo };
  });
}

/** For the ear: short phrases, at most 5 rows under a heading, currencies in words. */
export function phrasesOf(text: string): string[] {
  const out: string[] = [];
  let rows = 0;
  const skipped = () => { if (rows > 5) out.push(`И ещё ${rows - 5}, всё на экране.`); rows = 0; };
  for (const b of blocks(text)) {
    if (b.kind === 'row') { if (++rows <= 5) out.push([[b.name, b.value].filter(Boolean).join(', '), b.sub, b.todo].filter(Boolean).join('. ') + '.'); continue; }
    if (b.kind === 'text' && rows > 5 && /^И ещё \d+\.$/.test(b.text)) { rows += Number(b.text.match(/\d+/)![0]); continue; }
    skipped();
    out.push(/[.!?]$/.test(b.text) ? b.text : `${b.text}.`);
  }
  skipped();
  return out.map(s => s.replace(/(\d)[\s\u00a0](?=\d{3}(?!\d))/g, '$1').replace(/\bAED\b/g, 'дирхам').replace(/\bUSD\b/g, 'долларов').replace(/\bTJS\b/g, 'сомони').replace(/[«»]/g, ''));
}
