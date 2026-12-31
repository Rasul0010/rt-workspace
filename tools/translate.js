// The site is written in Russian. While it is built, every Russian label is wrapped in __t('…'),
// which shows the English one from src/lib/en.json when English is chosen in «Настройки».
// Not touched: PDF and Excel files, what is written to the base, and what Джорджик says and understands.
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const RU = /[А-Яа-яЁё]/;
const LIBS = /\/src\/lib\/(orderBoard|orderMath|payouts|paySupplier|supplierDelivery|mergeOrders|expenseLabels|supplierFiles|supplierStatement|suppliers|carMakes|priceImport|push|siteFont|theme|auth|whatsapp|viewYear|statsMore|openOrder)\.tsx?$/;
const DOG = /\/(Dog\w+|WatchDog|dogPlays|VoiceCard)\.tsx$/;
/** Kept in the base, compared with it, or read by Джорджик. */
const KEEP = [/⟦/, /\[role=dialog\]/, /^Возьми самые низкие цены$/, /^Компьютер$/, /^ \(приложение\)$/];
const KEEP_IN = /\b(LOST_REASONS|LANGS|PAID_ROW)\b/;
const WRITES = /\.(insert|update|upsert|eq|neq|ilike|like|or|match|rpc|from)$/;
const FILES = /^(export\w*(Excel|Pdf|PDF|List)|drawStamp)$/;
/** Inside a function that makes a file only the messages to the user are translated. */
const TELLS = /^(alert|confirm|set[A-Z]\w*)$/;

export const wants = id => (/\/src\/components\/\w+\.tsx$/.test(id) || /\/src\/App\.tsx$/.test(id) || LIBS.test(id));

const fnName = n => (ts.isFunctionDeclaration(n) && n.name?.text) || ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) && n.parent.name.text) || '';
function kept(node, dog) {
  let told = false, shown = false;
  for (let p = node.parent, c = node; p; c = p, p = p.parent) {
    if (ts.isImportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isTaggedTemplateExpression(p)) return true;
    if (ts.isJsxElement(p) || ts.isJsxAttribute(p) || ts.isJsxFragment(p)) shown = true;
    if (ts.isCallExpression(p) && p.expression !== c) {
      const f = p.expression.getText();
      if (WRITES.test(f)) return true;
      if (/\.(replace|split|test|match|startsWith|endsWith|includes|indexOf)$/.test(f) && dog) return true;
      if (dog && /^(callHim|send)$/.test(f)) return true; // said to Джорджик, he understands Russian
      if (TELLS.test(f)) told = true;
    }
    if (ts.isVariableDeclaration(p) && KEEP_IN.test(p.name.getText())) return true;
    if (FILES.test(fnName(p)) && !told) return true;
  }
  return dog && !shown;
}

/** JSX text the way React shows it: line breaks and the spaces around them go away. */
function jsxText(raw) {
  const lines = raw.split(/\r?\n/);
  return lines.map((l, i) => { let s = l.replace(/\t/g, ' '); if (i) s = s.replace(/^ +/, ''); if (i < lines.length - 1) s = s.replace(/ +$/, ''); return s; }).filter(Boolean).join(' ');
}

/** → { code, keys }: the keys are the texts to translate. */
export function translate(code, id) {
  if (!RU.test(code)) return null;
  const src = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true, id.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const dog = DOG.test(id), keys = [], edits = [];
  /** Джорджик's window is found by this name. */
  const named = (text, node) => text === 'Джорджик' && ts.isJsxAttribute(node.parent);
  const ok = (text, node) => RU.test(text) && !named(text, node) && !KEEP.some(k => k.test(text)) && !kept(node, dog);
  const key = text => { const k = text.replace(/\s+/g, ' ').trim(); keys.push({ key: k, line: src.getLineAndCharacterOfPosition(node0.getStart()).line + 1 }); };
  let node0 = src;
  /** The text of a node with the edits inside it already made. */
  const render = (from, to) => {
    let out = '', at = from;
    for (const e of edits.filter(e => e.from >= from && e.to <= to).sort((a, b) => a.from - b.from)) { out += code.slice(at, e.from) + e.text; at = e.to; }
    return out + code.slice(at, to);
  };
  const put = (from, to, text) => { for (let i = edits.length; i--;) if (edits[i].from >= from && edits[i].to <= to) edits.splice(i, 1); edits.push({ from, to, text }); };
  const lines = (from, to, text) => '\n'.repeat(Math.max(0, code.slice(from, to).split('\n').length - text.split('\n').length));
  (function visit(n) {
    ts.forEachChild(n, visit);
    node0 = n;
    if (ts.isJsxText(n)) {
      const text = jsxText(n.text);
      if (!ok(text, n)) return;
      key(text); const t = `{__t(${JSON.stringify(text)})}`; put(n.pos, n.end, t + lines(n.pos, n.end, t));
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      if (ts.isPropertyAssignment(n.parent) && n.parent.name === n) return;
      const from = n.getStart();
      if (n.text === 'ru-RU') {
        const f = n.parent, call = ts.isCallExpression(f) ? f.getText() : '';
        let file = false; for (let p = f; p; p = p.parent) if (FILES.test(fnName(p))) file = true;
        // «Бухгалтер» reads its own numbers back from the fields: they keep one form.
        if (!file && !dog && !/AccountantPage/.test(id) && /toLocale(Date|Time)?String/.test(call)) put(from, n.end, /month: '(long|short)'|toLocaleString/.test(call) ? '__loc()' : "'ru-RU'");
        return;
      }
      if (!ok(n.text, n)) return;
      key(n.text); const t = `__t(${JSON.stringify(n.text)})`;
      put(from, n.end, (ts.isJsxAttribute(n.parent) ? `{${t}}` : t) + lines(from, n.end, t));
    } else if (ts.isTemplateExpression(n)) {
      const text = n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join('');
      if (!ok(text, n)) return;
      key(text); const t = `__t(${JSON.stringify(text)}, ${n.templateSpans.map(s => render(s.expression.getStart(), s.expression.end)).join(', ')})`;
      put(n.getStart(), n.end, t + lines(n.getStart(), n.end, t));
    }
  })(src);
  if (!edits.length) return null;
  return { code: `import { __t, __loc } from '/src/lib/lang.ts'; ` + render(0, code.length), keys };
}

/** A label without English is shown in Russian; the build names it. */
export default function russianAndEnglish() {
  const en = JSON.parse(readFileSync(new URL('../src/lib/en.json', import.meta.url), 'utf8')), missing = new Set();
  return {
    name: 'rt-translate', enforce: 'pre',
    transform(code, id) {
      const f = id.split('?')[0];
      if (!wants(f)) return null;
      const r = translate(code, f);
      for (const k of r?.keys ?? []) if (!(k.key in en)) missing.add(`${f.split('/').pop()}:${k.line} ${k.key}`);
      return r && { code: r.code, map: null };
    },
    buildEnd() { if (missing.size) this.warn(`No English in src/lib/en.json:\n${[...missing].join('\n')}`); },
  };
}
