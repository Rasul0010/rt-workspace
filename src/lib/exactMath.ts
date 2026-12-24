// Exact arithmetic for Джорджик: the AI writes what to count as {{=12*3.5+40}}, here it is counted.

/** Result of an expression with + − * / ( ) and %, or null when it is not one. */
export function count(expr: string): number | null {
  const s = expr.replace(/[\s\u00a0\u202f_]/g, '').replace(/[×х]/g, '*').replace(/[÷:]/g, '/').replace(/[−–—]/g, '-').replace(/,/g, '.');
  if (!s || !/^[\d.+\-*/()%]+$/.test(s)) return null;
  let i = 0, bad = false;
  const atom = (): number => {
    if (s[i] === '-') { i++; return -atom(); }
    if (s[i] === '+') { i++; return atom(); }
    let v: number;
    if (s[i] === '(') { i++; v = sum(); if (s[i] !== ')') bad = true; i++; }
    else { const m = /^(?:\d+\.?\d*|\.\d+)/.exec(s.slice(i)); if (!m) { bad = true; i++; return 0; } v = Number(m[0]); i += m[0].length; }
    while (s[i] === '%') { v /= 100; i++; }
    return v;
  };
  const product = (): number => { let v = atom(); while (s[i] === '*' || s[i] === '/') { const op = s[i++], b = atom(); v = op === '*' ? v * b : v / b; } return v; };
  const sum = (): number => { let v = product(); while (s[i] === '+' || s[i] === '-') { const op = s[i++], b = product(); v = op === '+' ? v + b : v - b; } return v; };
  const v = sum();
  if (bad || i < s.length || !Number.isFinite(v)) return null;
  return Math.round((v + Math.sign(v) * 1e-9) * 100) / 100;
}
/** Puts the results into a text. One that is still being written is cut off before the unfinished sum. */
export function fillMath(text: string): string {
  const out = text.replace(/\{\{=([^{}]*)\}\}/g, (_m, e: string) => { const v = count(e); return v === null ? '?' : v.toLocaleString('ru-RU', { maximumFractionDigits: 2 }); });
  const open = out.search(/\{(?:\{[^}]*\}?)?$/);
  return open < 0 ? out : out.slice(0, open);
}
