import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, Fragment } from 'react';
import { takeFocus } from '../lib/focus';
import { DateButton } from './MiniCalendar';
import { Plus, Trash2, Check, X, Pin, Lock, Unlock, GripVertical, FileSpreadsheet, Palette, Combine, AlertTriangle, ChevronRight, Calculator, Wallet, TrendingDown, ArrowDownLeft, TrendingUp, Eye, EyeOff, Search, Undo2, CreditCard } from 'lucide-react';
import type * as XLSX from 'xlsx-js-style';
import { supabase } from '../lib/supabase';
import { isPaleRow, syncBook, type BookLine, type BookPayout, type BookRow } from '../lib/cashBook';
import { CountTick, Owing, PaleRows, useAskedLines } from './AskedLines';
import { counted, debtPaid, letGo, notesOf, uncounted, withNote } from '../lib/askedMoney';
import { failName } from '../lib/payouts';
import { usePayer } from '../lib/payerSwitch';
import { downloadBlob } from '../lib/download';
import { monthKey } from '../lib/profit';
import { fetchProfitData, buildMonthlyTotals, buildCombinedMonthlyTotals, monthNetProfit, currenciesOf, onlyCurrency } from '../lib/monthlyProfit';

interface MergedChild {
  sum_amount: number;
  description: string;
  should_be_amount: number;
  must_give_amount: number;
  notes: string;
  debtors?: Debtor[];
  card_amount?: number;  // «На картах» of this line
  // Only in the «Оплачено поставщикам» archive:
  paid_at?: string;      // YYYY-MM-DD, set automatically when «Оплачено» is pressed
  from_group?: string;   // the group it was paid from («Оплата поставщикам»)
  from_month?: string;
  due?: string;          // a ticked pale line, see src/lib/askedMoney.ts
  due_into?: boolean;
  settled?: boolean;     // it left with «Оплатил» in «Поставщики»
  kept?: unknown;
  closed?: boolean;      // the order is paid to the supplier: what is left of it here
  how?: string;
  gave?: number;
  from?: unknown;
  order?: string;
  // The link with the account of the bookkeeper, see src/lib/cashBook.ts:
  payout?: string;       // waits at him
  auto?: boolean;        // made from the payout
  paid_by?: string;      // he has given the money
  was?: { sum: number; should: number; auto?: boolean; part?: boolean };
}

// «Оплачено поставщикам»: a hidden row (not in the table, not in totals) whose
// merged_children are the supplier payments that were marked «Оплачено».
const PAID_ARCHIVE_TITLE = '⟦Оплачено поставщикам⟧';
const PAID_ROW = 'Оплачено поставщикам'; // kept in the base, the same in both languages
const isPaidArchive = (e: { merged_title?: string | null }) => e.merged_title === PAID_ARCHIVE_TITLE;
/** Groups whose lines are supplier payments (they get the «Оплачено» button). */
const isSupplierGroup = (e: { merged_title?: string | null; description?: string }) =>
  !isPaidArchive(e) && /поставщ/i.test(e.merged_title || e.description || '');
/** A group row: has lines, or is a supplier-payments group (kept even when all its lines are paid). */
const isGroupRow = (e: { merged_children?: unknown[] | null; merged_title?: string | null; description?: string }) =>
  Array.isArray(e.merged_children) && (e.merged_children.length > 0 || isSupplierGroup(e));
const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// «Кто даст»: several people can cover one line («1 000 — Али», «2 000 — Вали»).
// Lines inside a group keep the list in merged_children[i].debtors; a top-level row
// keeps it at the end of its notes after DEBTORS_MARK (no database change needed).
// When a line has such a list, «Должны дать» = the sum of the list.
// due: the day the person promised to give (YYYY-MM-DD). On that day (9:00 Dubai) Supabase sends an
// app notification, then once a day until «Оплатил» is ticked or the date is moved.
interface Debtor { amount: number; who: string; paid?: boolean; since?: string; due?: string }
const DEBTORS_MARK = '\n⟦кто даст⟧';
// «На картах»: money on cards, shown apart and NOT counted in «Сумма в наличии».
// A top-level row keeps it in its notes after CARD_MARK; a line in a group keeps it in merged_children[i].card_amount.
const CARD_MARK = '\n⟦карты⟧';
function splitNotes(notes: string | null | undefined): { text: string; debtors: Debtor[]; card: number } {
  let raw = notes ?? '';
  let debtors: Debtor[] = [];
  const i = raw.indexOf(DEBTORS_MARK);
  if (i >= 0) {
    try { debtors = cleanDebtors(JSON.parse(raw.slice(i + DEBTORS_MARK.length))); } catch { /* broken list: ignore */ }
    raw = raw.slice(0, i);
  }
  let card = 0;
  const k = raw.indexOf(CARD_MARK);
  if (k >= 0) { card = Number(raw.slice(k + CARD_MARK.length)) || 0; raw = raw.slice(0, k); }
  return { text: raw, debtors, card };
}
function joinNotes(text: string, debtors: Debtor[], card = 0): string {
  const list = cleanDebtors(debtors);
  return `${text}${card ? `${CARD_MARK}${card}` : ''}${list.length ? `${DEBTORS_MARK}${JSON.stringify(list)}` : ''}`;
}
function cleanDebtors(v: unknown): Debtor[] {
  return Array.isArray(v)
    ? v.map(d => ({ amount: Number((d as Debtor)?.amount) || 0, who: String((d as Debtor)?.who ?? '').trim(), ...((d as Debtor)?.paid ? { paid: true } : {}), ...(typeof (d as Debtor)?.since === 'string' && (d as Debtor).since ? { since: (d as Debtor).since } : {}), ...(typeof (d as Debtor)?.due === 'string' && (d as Debtor).due ? { due: (d as Debtor).due } : {}) })).filter(d => d.amount > 0 || d.who)
    : [];
}
/** Still to be given: people who have not paid yet. This is the line's «Должны дать». */
const debtorsDue = (list: Debtor[]) => list.reduce((s, d) => s + (d.paid ? 0 : d.amount), 0);
/** Change of «В наличии» when the «Кто даст» list is saved: new ticks add, removed ticks subtract, deleted paid people change nothing. */
function draftPaidDelta(draft: { amount: string; paid: boolean; orig?: number }[], old: Debtor[]): number {
  const nowPaid = draft.reduce((s, d) => s + (d.paid ? parseNum(d.amount) : 0), 0);
  const keptPaid = draft.reduce((s, d) => s + (d.orig !== undefined && old[d.orig]?.paid ? old[d.orig].amount : 0), 0);
  return nowPaid - keptPaid;
}
/** «с 12.12» — the day the person was added to «Кто даст». */
const sinceLabel = (since?: string) => since ? `с ${since.slice(8, 10)}.${since.slice(5, 7)}` : '';
/** «до 15.12» — the promised day. */
const dueLabel = (due?: string) => due ? `до ${due.slice(8, 10)}.${due.slice(5, 7)}` : '';
const debtorsText = (list: Debtor[]) => list.map(d => `${fmt(d.amount)} — ${d.who || '?'}${d.due ? ` ${dueLabel(d.due)}` : ''}${d.since ? ` ${sinceLabel(d.since)}` : ''}${d.paid ? ' (оплатил)' : ''}`).join(', ');
/** The «кто даст» list of a top-level row or of line #childIndex in its group. */
function lineDebtors(e: AccountantEntry, childIndex: number | null): Debtor[] {
  return childIndex === null ? splitNotes(e.notes).debtors : cleanDebtors(e.merged_children?.[childIndex]?.debtors);
}

/** «На картах» of a row: a group sums its lines. */
function cardOf(e: { notes?: string | null; merged_children?: MergedChild[] | null }): number {
  return e.merged_children?.length ? e.merged_children.reduce((s, c) => s + (Number(c.card_amount) || 0), 0) : splitNotes(e.notes).card;
}

interface AccountantEntry {
  id: string;
  month: string;
  sum_amount: number;
  description: string;
  restore_amount: number;
  should_be_amount: number;
  must_give_amount: number;
  notes: string;
  position: number;
  is_pinned: boolean;
  row_color: string | null;
  created_at: string;
  merged_title?: string | null;
  merged_children?: MergedChild[] | null;
}

interface EditState {
  id: string | null;
  sum_amount: string;
  card_amount: string;
  description: string;
  restore_amount: string;
  should_be_amount: string;
  must_give_amount: string;
  notes: string;
  row_color: string;
}

const COLOR_OPTIONS = [
  { key: '', label: 'Нет', bg: 'bg-white', border: 'border-slate-300' },
  { key: 'blue', label: 'Синий', bg: 'bg-tagblue-400', border: 'border-tagblue-500' },
  { key: 'cyan', label: 'Бирюзовый', bg: 'bg-cyan-400', border: 'border-cyan-500' },
  { key: 'emerald', label: 'Изумруд', bg: 'bg-emerald-400', border: 'border-emerald-500' },
  { key: 'amber', label: 'Жёлтый', bg: 'bg-amber-400', border: 'border-amber-500' },
  { key: 'orange', label: 'Оранжевый', bg: 'bg-orange-400', border: 'border-orange-500' },
  { key: 'red', label: 'Красный', bg: 'bg-rose-400', border: 'border-rose-500' },
  { key: 'pink', label: 'Розовый', bg: 'bg-pink-400', border: 'border-pink-500' },
  { key: 'violet', label: 'Фиолетовый', bg: 'bg-violet-400', border: 'border-violet-500' },
  { key: 'gray', label: 'Серый', bg: 'bg-slate-300', border: 'border-slate-500' },
];

function rowBg(color: string | null) {
  // Rows are separate cards (table uses border-spacing), so background and the
  // coloured left strip are painted on the cells, not on the <tr>.
  switch (color) {
    case 'blue': return '[&>td]:bg-tagblue-100/70 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-tagblue-400';
    case 'cyan': return '[&>td]:bg-cyan-100/70 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-cyan-400';
    case 'emerald': return '[&>td]:bg-emerald-100/70 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-emerald-400';
    case 'amber': return '[&>td]:bg-amber-100/70 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-amber-400';
    case 'orange': return '[&>td]:bg-orange-100/70 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-orange-400';
    case 'red': return '[&>td]:bg-rose-100/70 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-rose-400';
    case 'pink': return '[&>td]:bg-pink-100/70 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-pink-400';
    case 'violet': return '[&>td]:bg-violet-100/70 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-violet-400';
    case 'gray': return '[&>td]:bg-slate-200 [&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-slate-400';
    default: return '[&>td]:bg-slate-50 hover:[&>td]:bg-slate-100';
  }
}

type BreakdownKind = 'card' | 'restore' | 'should' | 'mustGive';
interface BreakdownItem {
  id: string;
  label: string;
  note: string;
  amount: number;
  children: { label: string; amount: number }[];
}
const BREAKDOWN_TITLES: Record<BreakdownKind, { title: string; sub: string }> = {
  card: { title: 'На картах', sub: 'Чьи деньги на картах и для чего. В «Сумму в наличии» не входят' },
  restore: { title: 'Восстановить', sub: 'Кому и сколько нужно восстановить' },
  should: { title: 'Должно быть', sub: 'Сколько должно быть по каждой строке' },
  mustGive: { title: 'Должны дать', sub: 'Кто и сколько должен дать' },
};

// Card look for a table row: border around the row, rounded ends.
const ROW_CARD = '[&>td]:border-y [&>td]:border-black/[0.06] [&>td:first-child]:border-l [&>td:first-child]:rounded-l-[12px] [&>td:last-child]:border-r [&>td:last-child]:rounded-r-[12px] [&>td+td]:border-l [&>td+td]:border-l-black/[0.05] [&>td]:text-center';

function textColor(color: string | null, fallback: string) {
  return fallback;
}

function fmt(n: number) {
  return n.toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function fmtSigned(n: number) {
  return `${n > 0 ? '+' : ''}${fmt(n)}`;
}

// Display currency of the «Бухгалтер» section: UAE dirham
const CURRENCY = 'AED';
function Cur() {
  return <span className="ml-1 text-[11px] font-medium text-slate-400 tracking-normal">{CURRENCY}</span>;
}

function monthLabel(key: string) {
  return key.split('-').reverse().join('.');
}

// Amount fields work as a small calculator: «1200+350-50» → 1500 (also × ÷ x * / and brackets).
function calcExpr(src: string): number | null {
  const t = src.replace(/\s/g, '').replace(/,/g, '.').replace(/[×xхX]/g, '*').replace(/[÷:]/g, '/').replace(/[−–]/g, '-');
  if (!t || !/^[-+*/().0-9]+$/.test(t)) return null;
  let i = 0;
  const num = (): number => {
    if (t[i] === '(') { i++; const v = sum(); if (t[i] !== ')') throw 0; i++; return v; }
    if (t[i] === '-') { i++; return -num(); }
    if (t[i] === '+') { i++; return num(); }
    const m = /^\d*\.?\d+|^\d+\.?/.exec(t.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const prod = (): number => { let v = num(); while (t[i] === '*' || t[i] === '/') { const op = t[i++]; const r = num(); v = op === '*' ? v * r : v / r; } return v; };
  const sum = (): number => { let v = prod(); while (t[i] === '+' || t[i] === '-') { const op = t[i++]; const r = prod(); v = op === '+' ? v + r : v - r; } return v; };
  try { const v = sum(); return i === t.length && isFinite(v) ? Math.round(v * 100) / 100 : null; } catch { return null; }
}
/** True when the field holds a calculation (not just a number). */
const isCalc = (s: string) => /\d\s*[-+*/×÷xхX:]\s*[\d(]/.test(String(s ?? ''));
function parseNum(s: string): number {
  const c = calcExpr(String(s ?? ''));
  if (c !== null) return c;
  const n = parseFloat(String(s ?? '').replace(/\s/g, '').replace(/,/g, '.'));
  return isNaN(n) ? 0 : n;
}

const DEFAULT_WIDTHS: Record<string, number> = {
  sum: 130, card: 110, desc: 220, restore: 110, should: 120, mustGive: 120, notes: 180,
};

const inputCls = 'w-full text-center text-xs px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:bg-white focus:ring-4 focus:ring-blue-50 transition-all placeholder:text-slate-400';

/** «Должны дать» cell: the total and, under it, who gives how much. */
function DebtorsCell({ amount, debtors, small, canAdd }: { amount: number; debtors: Debtor[]; small?: boolean; canAdd?: boolean }) {
  if (!amount && !debtors.length) {
    return canAdd
      ? <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-blue-600"><Plus size={11} />кто даст</span>
      : <span className="text-slate-300">—</span>;
  }
  return (
    <span className="inline-flex flex-col items-center leading-tight">
      <span className={`${small ? 'text-xs font-normal' : 'text-[13px] font-medium'} ${debtors.length ? 'text-blue-600 underline decoration-dotted underline-offset-2' : small ? 'text-slate-600' : 'text-slate-700'} tabular-nums`}
        title={debtors.length ? debtors.map(d => `${fmt(d.amount)} — ${d.who || '?'}${d.due ? ` ${dueLabel(d.due)}` : ''}${d.since ? ` ${sinceLabel(d.since)}` : ''}${d.paid ? ' ✓' : ''}`).join('\n') : undefined}>{fmt(amount)}</span>

    </span>
  );
}

/** The cash in the account of the bookkeeper: the same number as «Сумма в наличии», what he has to give and what is left then. */
function CashStrip({ cash, waits, onPayouts }: { cash: number; waits: BookPayout[]; onPayouts?: () => void }) {
  const give = waits.filter(p => p.kind === 'out' || p.kind === 'own'), take = waits.filter(p => p.kind === 'in' || p.kind === 'card'), all = (l: BookPayout[]) => l.reduce((n, p) => n + p.sum, 0), left = cash - all(give) + all(take), bad = waits.filter(p => p.failed);
  const part = (name: string, n: number, more = '', tone = 'text-white') => <div className="min-w-0"><p className="text-[12.5px] leading-tight text-white/65">{name}</p><p className={`mt-0.5 text-[17px] font-semibold leading-tight tabular-nums sm:mt-1 sm:text-[20px] tracking-tight ${tone}`}>{fmt(n)}<span className="ml-1 text-[11px] font-medium text-white/55">{CURRENCY}</span></p>{more && <p className="mt-0.5 text-[11.5px] text-white/55">{more}</p>}</div>;
  const count = (n: number) => (n ? `${n} ${'чел.'}` : '');
  return (
    <section aria-label="Касса бухгалтера" className="shrink-0 px-5 sm:px-8 pt-3">
      <div className="rounded-[18px] bg-accent-700 px-4 py-3.5 text-white sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="text-[14.5px] font-semibold tracking-tight">Касса бухгалтера <span className="hidden font-normal text-white/60 sm:inline">· только наличные, как в его аккаунте</span></p>
          {onPayouts && <button type="button" onClick={onPayouts} className="-my-1 flex items-center gap-0.5 rounded-full py-1 text-[13px] font-medium text-white/85 transition hover:text-white">Открыть «Выплаты»<ChevronRight size={15} /></button>}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 sm:mt-3 sm:grid-cols-4">
          {part('В наличии', cash, '', 'text-[#f6d98b]')}{part('Нужно выдать', all(give), count(give.length))}{part('Нужно получить', all(take), count(take.length))}{part('Останется', left, left < 0 ? 'Не хватит денег' : '', left < 0 ? 'text-[#ffb4a8]' : 'text-white')}
        </div>
        {bad.length > 0 && <p role="status" className="mt-2.5 flex items-start gap-2 border-t border-white/15 pt-2.5 text-[13px] leading-snug"><AlertTriangle size={15} className="mt-0.5 shrink-0 text-[#ffb4a8]" /><span className="min-w-0"><span>Не выдано:</span> {bad.map((p, i) => <Fragment key={p.id}>{i > 0 && ', '}{[p.names[0] ?? p.name, p.codes[0]].filter(Boolean).join(' · ')} (<span>{failName(p.failed)}</span>)</Fragment>)}</span></p>}
      </div>
    </section>
  );
}
/** Where the payment of this line is now. */
function LineState({ p }: { p?: BookPayout }) {
  const c = 'mb-1 inline-block whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium ';
  return p?.failed ? <span title={failName(p.failed)} className={c + 'bg-rose-100 text-rose-700'}>Не выдано</span> : p ? <span title="Бухгалтер видит эту выплату в своём аккаунте" className={c + 'bg-accent-600 text-white'}>У бухгалтера</span> : <span title="Отправьте в «Поставщики → Оплата»" className={c + 'bg-black/[0.05] text-slate-500'}>Не отправлено</span>;
}

export default function AccountantPage({ onBack, owner, onPayouts }: { onBack?: () => void; owner: string; /** «Поставщики → Выплаты» */ onPayouts?: () => void }) {
  // What waits in the account of the bookkeeper; null = not known.
  const noPayer = usePayer() === 'off';
  const [waits, setWaits] = useState<BookPayout[] | null>(null), [linkLost, setLinkLost] = useState(false);
  const syncing = useRef(false);
  const [entries, setEntries] = useState<AccountantEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [editState, setEditState] = useState<EditState | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [colWidths, setColWidths] = useState<Record<string, number>>(DEFAULT_WIDTHS);
  const descRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLInputElement>(null);
  const [editColorOpen, setEditColorOpen] = useState(false);
  useEffect(() => { setEditColorOpen(false); }, [editState?.id]);
  const [fabOpen, setFabOpen] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [showColorPickerFor, setShowColorPickerFor] = useState<string | null>(null);
  const snapshotRef = useRef<AccountantEntry[]>([]);
  const saveFailedRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [mergeSelection, setMergeSelection] = useState<Set<string>>(new Set());
  const [mergeDialog, setMergeDialog] = useState<{ name: string } | null>(null);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [addChildFor, setAddChildFor] = useState<string | null>(null);
  const [addChildState, setAddChildState] = useState({ sum_amount: '', card_amount: '', description: '', should_be_amount: '', must_give_amount: '', notes: '' });
  const [editChildFor, setEditChildFor] = useState<{ parentId: string; childIndex: number } | null>(null);
  const [editChildState, setEditChildState] = useState({ sum_amount: '', card_amount: '', description: '', should_be_amount: '', must_give_amount: '', notes: '' });
  useEffect(() => { fetchAll(); }, []);

  // Calculator fields: when the cursor leaves «1200+350», the field shows «1550».
  useEffect(() => {
    function onBlur(e: FocusEvent) {
      const el = e.target as HTMLInputElement | null;
      if (!el || el.tagName !== 'INPUT' || !el.hasAttribute('data-calc') || !isCalc(el.value)) return;
      const v = calcExpr(el.value);
      if (v === null) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.addEventListener('focusout', onBlur, true);
    return () => document.removeEventListener('focusout', onBlur, true);
  }, []);

  // «Отменить» for 10 seconds after a change made in «Изменить» (before «Сохранить»).
  const [undo, setUndo] = useState<{ label: string; entries: AccountantEntry[]; hidden: AccountantEntry[] } | null>(null);
  const undoTimer = useRef<number | undefined>(undefined);
  function pushUndo(label: string) {
    setUndo({ label, entries: entries.map(e => ({ ...e })), hidden });
    window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndo(null), 10000);
  }
  function clearUndo() { window.clearTimeout(undoTimer.current); setUndo(null); }
  function doUndo() {
    if (!undo || !editMode) return;
    setEntries(undo.entries); setHidden(undo.hidden);
    setEditState(null);
    clearUndo();
  }
  useEffect(() => {
    if (!undo) return;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Monthly profit, the same figure as the «Прибыль» card in «Бухгалтерия»
  const [profitByMonth, setProfitByMonth] = useState<Record<string, number>>({});
  const [profitCurrency, setProfitCurrency] = useState('AED');
  const [profitLoaded, setProfitLoaded] = useState(false);
  // «Глазок»: hide/show the profit. Can only be switched in «Изменить» mode; kept on «Сохранить», reverted on «Отменить».
  const profitHiddenKey = `accountant_profit_hidden_${owner}`;
  const [profitHidden, setProfitHidden] = useState<boolean>(() => {
    try { return localStorage.getItem(profitHiddenKey) === '1'; } catch { return false; }
  });
  const profitHiddenSnapshot = useRef(false);
  useEffect(() => {
    let cancelled = false;
    function loadProfit() {
      fetchProfitData(owner).then(raw => {
        if (cancelled) return;
        if (raw) {
          // One currency only (the most used one): different currencies are never added together.
          const mainCurrency = currenciesOf(raw)[0] ?? 'AED';
          const data = onlyCurrency(raw, mainCurrency);
          const combined = buildCombinedMonthlyTotals(data.proformas, data.extraProfits, buildMonthlyTotals(data.astProformas));
          const map: Record<string, number> = {};
          for (const [k, t] of Object.entries(combined)) map[k] = monthNetProfit(t);
          setProfitByMonth(map);
          setProfitCurrency(mainCurrency);
        }
        setProfitLoaded(true);
      });
    }
    loadProfit();
    // Stay in sync with «Оплачено» clicks made elsewhere (another tab/device):
    // reload whenever the page becomes visible again.
    function onVisible() { if (document.visibilityState === 'visible') loadProfit(); }
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [owner]);

  useEffect(() => {
    if (!editMode) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [editMode]);

  /** What the owner changed in the pale lines lives in a row of its own, never among the others. */
  const [hidden, setHidden] = useState<AccountantEntry[]>([]), notes = useMemo(() => notesOf(hidden as BookRow[]), [hidden]);
  const shown = (rows: AccountantEntry[]) => { setHidden(rows.filter(isPaleRow)); return rows.filter(r => !isPaleRow(r)); };
  /** The rows, with everything the bookkeeper has done meanwhile already in them. */
  async function readAll(): Promise<AccountantEntry[]> {
    syncing.current = true;
    try {
      const s = await syncBook(owner).catch(() => syncBook(owner)); // changed in this very moment on another device: once more
      setWaits(s.on ? s.open : null); setLinkLost(false);
      return shown(s.rows as BookRow[] as AccountantEntry[]);
    } catch {
      setLinkLost(true);
      const { data } = await supabase.from('accountant_entries').select('*').eq('owner', owner).order('position').order('created_at');
      return shown((data as AccountantEntry[]) ?? []);
    } finally { syncing.current = false; }
  }
  async function fetchAll() {
    setLoading(true);
    const rows = await readAll();
    setEntries(rows);

    const now = monthKey(new Date().toISOString());
    const months = [...new Set(rows.filter(e => !isPaidArchive(e)).map(e => e.month))].sort((a, b) => b.localeCompare(a));
    const current = months.includes(now) ? now : (months[0] ?? now);
    const focus = takeFocus('debt'); // from a notification: "<entry id>" or "<entry id>:<line index>"
    const hit = focus ? rows.find(e => e.id === focus.split(':')[0]) : undefined;
    setSelectedMonth(hit ? hit.month : current);
    if (hit) focusDebt.current = focus;
    setLoading(false);
  }
  const focusDebt = useRef<string | null>(null);
  useEffect(() => {
    const f = focusDebt.current;
    if (!f || loading) return;
    focusDebt.current = null;
    const [id, idx] = f.split(':');
    openDebtors(id, idx === undefined || idx === '' ? null : Number(idx));
  }, [entries, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const monthEntries = useMemo(() => {
    const rows = entries
      .filter(e => !isPaidArchive(e)) // one table: rows are not split by month
      .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
    const pinned = rows.filter(r => r.is_pinned);
    const rest = rows.filter(r => !r.is_pinned);
    return [...pinned, ...rest];
  }, [entries, selectedMonth]);

  // Search in the table: name, note, «Кто даст» names, lines of groups, amounts.
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const searchHit = useMemo(() => {
    const hit = new Set<string>(); const open = new Set<string>();
    if (!q) return { hit, open };
    const has = (...v: unknown[]) => v.some(x => x !== null && x !== undefined && String(x).toLowerCase().includes(q));
    for (const e of monthEntries) {
      const own = has(e.description, e.merged_title, splitNotes(e.notes).text, e.sum_amount, cardOf(e) || null, e.should_be_amount, e.must_give_amount,
        ...splitNotes(e.notes).debtors.map(d => d.who));
      const child = (e.merged_children ?? []).some(c => has(c.description, c.notes, c.sum_amount, c.card_amount, c.should_be_amount, c.must_give_amount, ...cleanDebtors(c.debtors).map(d => d.who)));
      if (own || child) hit.add(e.id);
      if (child) open.add(e.id);
    }
    return { hit, open };
  }, [q, monthEntries]);
  const shownEntries = q ? monthEntries.filter(e => searchHit.hit.has(e.id)) : monthEntries;

  function persistPositions(ordered: AccountantEntry[]) {
    const posMap = Object.fromEntries(ordered.map((e, i) => [e.id, i]));
    setEntries(prev => prev.map(e => posMap[e.id] !== undefined ? { ...e, position: posMap[e.id] } : e));
    if (!editMode) Promise.all(ordered.map((e, i) => supabase.from('accountant_entries').update({ position: i }).eq('id', e.id)));
  }

  const totals = useMemo(() => {
    // Every row counts, whatever its colour: the colour is only a mark.
    const sumTotal = monthEntries.reduce((s, e) => s + e.sum_amount, 0);
    const cardTotal = monthEntries.reduce((s, e) => s + cardOf(e), 0);
    const shouldBeTotal = monthEntries.reduce((s, e) => s + e.should_be_amount, 0);
    const mustGiveTotal = monthEntries.reduce((s, e) => s + (e.must_give_amount ?? 0), 0);
    const restoreTotal = sumTotal - shouldBeTotal;
    return { sumTotal, cardTotal, restoreTotal, shouldBeTotal, mustGiveTotal };
  }, [monthEntries]);

  // How much of the shortage («Восстановить») is covered by «Должны дать» on the same lines.
  const restoreCover = useMemo(() => {
    let short = 0, cover = 0;
    for (const e of monthEntries) {
      const lines = e.merged_children?.length ? e.merged_children : [e];
      for (const l of lines) {
        const d = l.sum_amount - l.should_be_amount;
        if (d < 0) { short += -d; cover += Math.min(-d, l.must_give_amount ?? 0); }
      }
    }
    return { short, cover, left: short - cover };
  }, [monthEntries]);

  // ── «Кто даст» dialog for one line ──

  const [debtorsFor, setDebtorsFor] = useState<{ entryId: string; childIndex: number | null } | null>(null);
  const [debtorsDraft, setDebtorsDraft] = useState<{ amount: string; who: string; paid: boolean; orig?: number; since?: string; due?: string }[]>([]);
  const [savingDebtors, setSavingDebtors] = useState(false);
  // The bookkeeper works at the same time: looked at once a minute and when the page is opened again, never while something is being changed.
  const calm = useRef(false);
  calm.current = !loading && !editMode && !editState && !debtorsFor && waits !== null;
  useEffect(() => {
    const f = () => { if (document.visibilityState !== 'visible' || !calm.current || syncing.current) return; void readAll().then(rows => { if (calm.current && rows.length) setEntries(rows); }); };
    const t = setInterval(f, 60000); document.addEventListener('visibilitychange', f);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); };
  }, [owner]); // eslint-disable-line react-hooks/exhaustive-deps

  // Suppliers who were asked to come for their money: pale lines under «Оплата поставщикам», counted when ticked.
  const payRow = entries.find(e => isSupplierGroup(e));
  // Somebody still owes, or the cash stayed after a bank transfer: this must be seen without opening the group.
  const left = payRow?.merged_children?.filter(c => c.closed).length ?? 0, payId = payRow?.id;
  useEffect(() => { if (left && payId) setExpandedRows(s => new Set(s).add(payId)); }, [left, payId]);
  const pale = useAskedLines(owner, entries as BookRow[], notes, waits !== null, editMode || !!editState, async () => { const rows = await readAll(); if (!rows.length) return; setEntries(rows); const g = rows.find(e => isSupplierGroup(e)); if (g) setExpandedRows(s => new Set(s).add(g.id)); });
  /** A change of the pale lines stays on the screen until «Сохранить», as every other one. */
  function draftPale(label: string, make: (rows: BookRow[]) => BookRow[]) {
    if (!editMode || editState) return;
    let next: AccountantEntry[];
    try { next = make([...entries, ...hidden] as BookRow[]) as AccountantEntry[]; } catch (e) { alert((e as Error).message); return; }
    if (!next.length) return;
    pushUndo(label);
    const put = (old: AccountantEntry[], of: AccountantEntry[]) => [...old.map(e => of.find(n => n.id === e.id) ?? e), ...of.filter(n => !old.some(e => e.id === n.id))], rows = next.filter(r => !isPaleRow(r));
    setEntries(put(entries, rows)); setHidden(put(hidden, next.filter(isPaleRow)));
    if (rows.length) setExpandedRows(s => new Set([...s, ...rows.map(r => r.id)]));
  }
  const paleRows = <PaleRows list={pale} edit={editMode && !editState} fmt={fmt} onSave={(p, to) => draftPale('Строка изменена', rows => withNote(rows, p.id, p, { ...to, ...(p.past ? { past: p.past } : {}) }))}
    onCount={(p, one) => draftPale('Галочка изменена', rows => (one !== undefined && p.givers[one].paid ? uncounted(rows, p.id, one) : counted(rows, p, one)))} />;

  function openDebtors(entryId: string, childIndex: number | null) {
    const e = entries.find(x => x.id === entryId);
    if (!e) return;
    const list = lineDebtors(e, childIndex);
    const manual = childIndex === null ? (e.must_give_amount ?? 0) : (e.merged_children?.[childIndex]?.must_give_amount ?? 0);
    setDebtorsDraft(list.length
      ? list.map((d, i) => ({ amount: d.amount ? String(d.amount) : '', who: d.who, paid: !!d.paid, orig: i, since: d.since, due: d.due }))
      : editMode ? [{ amount: manual ? String(manual) : '', who: '', paid: false }] : []);
    setDebtorsFor({ entryId, childIndex });
  }
  async function saveDebtors() {
    if (!debtorsFor || !editMode) return; // changes only in «Изменить»
    const e = entries.find(x => x.id === debtorsFor.entryId);
    if (!e) return;
    const list = cleanDebtors(debtorsDraft.map(d => ({ amount: parseNum(d.amount), who: d.who, paid: d.paid, since: d.since || todayISO(), due: d.due || undefined })));
    // «Оплатил»: that money is now in hand, so «В наличии» grows by it (and shrinks back if the tick is removed).
    // Removing a person who already paid from the list does not take the money back out.
    const paidDelta = draftPaidDelta(debtorsDraft, lineDebtors(e, debtorsFor.childIndex));
    setSavingDebtors(true);
    try {
      let updated: AccountantEntry;
      if (debtorsFor.childIndex === null) {
        const { text, card } = splitNotes(e.notes);
        const sum = e.sum_amount + paidDelta;
        updated = { ...e, notes: joinNotes(text, list, card), sum_amount: sum, restore_amount: sum - e.should_be_amount,
          must_give_amount: list.length ? debtorsDue(list) : (lineDebtors(e, null).length ? 0 : e.must_give_amount) };
      } else {
        const children = (e.merged_children ?? []).map((c, i) => {
          if (i !== debtorsFor.childIndex) return c;
          const { debtors: _old, ...rest } = c;
          void _old;
          const hadList = cleanDebtors(c.debtors).length > 0;
          return { ...rest, ...(list.length ? { debtors: list } : {}), sum_amount: c.sum_amount + paidDelta, ...(c.closed ? { should_be_amount: Math.max(0, c.sum_amount + paidDelta) } : {}),
            must_give_amount: list.length ? debtorsDue(list) : (hadList ? 0 : c.must_give_amount) };
        });
        const sum = children.reduce((s, c) => s + c.sum_amount, 0);
        const should = children.reduce((s, c) => s + c.should_be_amount, 0);
        updated = { ...e, merged_children: children, sum_amount: sum, restore_amount: sum - should,
          must_give_amount: children.reduce((s, c) => s + (c.must_give_amount ?? 0), 0) };
      }
      pushUndo('«Кто даст» изменено');
      setEntries(prev => prev.map(x => x.id === e.id ? updated : x));
      if (!editMode) {
        const { error } = await supabase.from('accountant_entries').update({
          notes: updated.notes, must_give_amount: updated.must_give_amount, merged_children: updated.merged_children ?? null,
          sum_amount: updated.sum_amount, restore_amount: updated.restore_amount,
        }).eq('id', e.id);
        if (error) { alert('Не удалось сохранить: ' + error.message); setEntries(prev => prev.map(x => x.id === e.id ? e : x)); return; }
      }
      setDebtorsFor(null);
    } finally {
      setSavingDebtors(false);
    }
  }

  // ── «Оплачено» for supplier payments → archive «Оплачено поставщикам» ──
  const paidArchive = entries.find(isPaidArchive) ?? null;
  const paidItems = useMemo(() => (paidArchive?.merged_children ?? [])
    .map((c, i) => ({ ...c, _i: i }))
    .sort((a, b) => (b.paid_at ?? '').localeCompare(a.paid_at ?? '') || b._i - a._i), [paidArchive]);
  const [showPaidArchive, setShowPaidArchive] = useState(false);

  /** Recalculate a group row from its lines. */
  function withChildren(parent: AccountantEntry, children: MergedChild[]): AccountantEntry {
    const sum = children.reduce((s, c) => s + (Number(c.sum_amount) || 0), 0);
    const should = children.reduce((s, c) => s + (Number(c.should_be_amount) || 0), 0);
    return { ...parent, merged_children: children.length || isSupplierGroup(parent) ? children : null, sum_amount: sum, should_be_amount: should,
      must_give_amount: children.reduce((s, c) => s + (Number(c.must_give_amount) || 0), 0), restore_amount: sum - should };
  }

  function markSupplierPaid(parentId: string, childIndex: number) {
    if (!editMode) return; // changes only in «Изменить», saved with «Сохранить»
    const parent = entries.find(e => e.id === parentId);
    const child = parent?.merged_children?.[childIndex];
    if (!parent || !child) return;
    const item: MergedChild = { ...child, paid_at: todayISO(), from_group: parent.merged_title || parent.description, from_month: parent.month };
    const updatedParent = withChildren(parent, parent.merged_children!.filter((_, i) => i !== childIndex));
    pushUndo('Отмечено «Оплачено»');
    setEntries(prev => {
      let next = prev.map(e => e.id === parent.id ? updatedParent : e);
      const arch = next.find(isPaidArchive);
      if (arch) {
        next = next.map(e => e.id === arch.id ? { ...arch, merged_children: [...(arch.merged_children ?? []), item] } : e);
      } else {
        next = [...next, {
          id: crypto.randomUUID(), created_at: new Date().toISOString(), month: parent.month,
          description: PAID_ROW, merged_title: PAID_ARCHIVE_TITLE, merged_children: [item],
          sum_amount: 0, should_be_amount: 0, must_give_amount: 0, restore_amount: 0,
          notes: '', position: 100000, is_pinned: false, row_color: 'gray',
        }];
      }
      return next;
    });
  }

  /** Undo a payment: the line goes back into its group. */
  function returnSupplierPayment(index: number) {
    if (!editMode || !paidArchive) return;
    const item = paidArchive.merged_children?.[index];
    if (!item) return;
    const { paid_at: _p, from_group: _g, from_month: _m, paid_by: _b, was: _w, payout: _o, settled, kept: _k, due, closed: _c, how, gave, from: _f, order: _r, ...rest1 } = item, rest0 = { ...rest1, ...(how === 'bank' ? { sum_amount: 0 } : how === '' ? { should_be_amount: rest1.sum_amount } : {}) }, line: MergedChild = settled || !due ? rest0 : { ...rest0, due }; // taken back by hand: it does not follow its order any more
    void _k; void _c; void _f; void _r; void gave;
    void _p; void _m; void _b; void _w; void _o;
    const fromMonth = item.from_month ?? selectedMonth;
    const target = entries.find(e => !isPaidArchive(e) && isGroupRow(e) && e.month === fromMonth && (e.merged_title || e.description) === _g)
      ?? entries.find(e => isSupplierGroup(e) && e.month === fromMonth)
      ?? entries.find(e => isSupplierGroup(e) && e.month === selectedMonth);
    if (!target) { alert('Не нашёл группу «Оплата поставщикам», куда вернуть эту строку.'); return; }
    const rest = (paidArchive.merged_children ?? []).filter((_, i) => i !== index);
    pushUndo('Оплата возвращена в группу');
    const free = letGo(hidden as BookRow[], item as BookLine) as AccountantEntry[]; if (free.length) setHidden(free);
    setEntries(prev => prev.map(e => e.id === target.id
      ? withChildren(target, [...(target.merged_children ?? []), line])
      : e.id === paidArchive.id ? { ...paidArchive, merged_children: rest.length ? rest : [] } : e));
    if (target.month !== selectedMonth) setSelectedMonth(target.month);
  }

  const monthCount = useMemo(() => {
    return monthEntries.length;
  }, [monthEntries]);

  // ── Breakdown popup for «На картах» / «Восстановить» / «Должно быть» / «Должны дать» ──
  // Uses the same rows as the totals (every row, whatever its colour), so the
  // popup total always equals the number on the card.
  const [breakdown, setBreakdown] = useState<BreakdownKind | null>(null);
  const breakdownItems = useMemo((): BreakdownItem[] => {
    if (!breakdown) return [];
    if (breakdown === 'card') return monthEntries.map(e => ({
      id: e.id, label: (e.merged_title || e.description || '').trim() || '—', note: splitNotes(e.notes).text.trim(), amount: cardOf(e),
      children: (e.merged_children ?? []).map(c => ({ label: [c.description?.trim() || '—', splitNotes(c.notes).text.trim()].filter(Boolean).join(' · '), amount: Number(c.card_amount) || 0 })).filter(c => c.amount !== 0),
    })).filter(i => i.amount !== 0).sort((a, b) => b.amount - a.amount);
    const valueOf = (v: { sum_amount: number; should_be_amount: number; must_give_amount?: number | null }) =>
      breakdown === 'restore' ? v.sum_amount - v.should_be_amount
        : breakdown === 'should' ? v.should_be_amount
          : (v.must_give_amount ?? 0);
    return monthEntries
      .map(e => ({
        id: e.id,
        label: (e.merged_title || e.description || '').trim() || '—',
        note: (() => {
          const text = splitNotes(e.notes).text.trim();
          const all = [...splitNotes(e.notes).debtors, ...(e.merged_children ?? []).flatMap(c => cleanDebtors(c.debtors))].filter(d => !d.paid);
          if (!all.length || breakdown === 'should') return text;
          return [text, `дадут: ${debtorsText(all)}`].filter(Boolean).join(' · ');
        })(),
        amount: valueOf(e),
        children: breakdown === 'mustGive'
          ? [
              ...splitNotes(e.notes).debtors.filter(d => !d.paid).map(d => ({ label: [d.who || '?', sinceLabel(d.since)].filter(Boolean).join(' · '), amount: d.amount })),
              ...(e.merged_children ?? []).flatMap(c => {
                const list = cleanDebtors(c.debtors).filter(d => !d.paid);
                return cleanDebtors(c.debtors).length
                  ? list.map(d => ({ label: [d.who || '?', c.description?.trim() || '—', sinceLabel(d.since)].filter(Boolean).join(' · '), amount: d.amount }))
                  : [{ label: c.description?.trim() || '—', amount: c.must_give_amount ?? 0 }];
              }),
            ].filter(c => c.amount !== 0)
          : (e.merged_children ?? [])
            .map(c => ({ label: c.description?.trim() || '—', amount: valueOf(c) }))
            .filter(c => c.amount !== 0),
      }))
      .filter(i => i.amount !== 0);
  }, [breakdown, monthEntries]);

  useEffect(() => {
    if (!breakdown) return;
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setBreakdown(null); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [breakdown]);

  function startAdd(force = false) {
    if (!editMode && !force) return;
    setEditState({ id: null, sum_amount: '', card_amount: '', description: '', restore_amount: '', should_be_amount: '', must_give_amount: '', notes: '', row_color: '' });
    setTimeout(() => descRef.current?.focus(), 50);
  }

  function startEdit(e: AccountantEntry, force = false) {
    if (!editMode && !force) return;
    setEditState({
      id: e.id,
      sum_amount: e.sum_amount === 0 ? '' : String(e.sum_amount),
      card_amount: splitNotes(e.notes).card ? String(splitNotes(e.notes).card) : '',
      description: e.description,
      restore_amount: '',
      should_be_amount: e.should_be_amount === 0 ? '' : String(e.should_be_amount),
      must_give_amount: (e.must_give_amount ?? 0) === 0 ? '' : String(e.must_give_amount),
      notes: splitNotes(e.notes).text,
      row_color: e.row_color ?? '',
    });
  }

  async function saveEdit() {
    if (!editState || !selectedMonth) return;
    if (editMode) pushUndo(editState.id ? 'Строка изменена' : 'Строка добавлена');

    const editing = editState.id ? entries.find(e => e.id === editState.id) : undefined;
    // A group's amounts are the sums of its lines; only its name, note and colour are edited here.
    const group = editing && isGroupRow(editing) ? editing : null;
    const sumAmt = group ? group.sum_amount : parseNum(editState.sum_amount);
    const shouldBeAmt = group ? group.should_be_amount : parseNum(editState.should_be_amount);
    const keptDebtors = editState.id ? splitNotes(editing?.notes).debtors : [];
    const mustGiveAmt = group ? (group.must_give_amount ?? 0) : keptDebtors.length ? debtorsDue(keptDebtors) : parseNum(editState.must_give_amount);
    const payload = {
      month: editing?.month ?? selectedMonth,
      sum_amount: sumAmt,
      description: editState.description.trim(),
      restore_amount: sumAmt - shouldBeAmt,
      should_be_amount: shouldBeAmt,
      must_give_amount: mustGiveAmt,
      notes: joinNotes(editState.notes.trim(), keptDebtors, group ? 0 : parseNum(editState.card_amount)),
      row_color: editState.row_color || null,
      position: editState.id ? (entries.find(e => e.id === editState.id)?.position ?? 0) : monthEntries.length,
      is_pinned: editState.id
        ? (entries.find(e => e.id === editState.id)?.is_pinned ?? false)
        : false,
    };
    if (editState.id) {
      if (editMode) {
        setEntries(prev => prev.map(e => e.id === editState.id ? { ...e, ...payload } : e));
      } else {
        const { data } = await supabase.from('accountant_entries').update(payload).eq('id', editState.id).select().single();
        if (data) setEntries(prev => prev.map(e => e.id === editState.id ? (data as AccountantEntry) : e));
      }
    } else {
      const newId = crypto.randomUUID();
      const newEntry: AccountantEntry = { id: newId, created_at: new Date().toISOString(), ...payload };
      if (editMode) {
        setEntries(prev => [...prev, newEntry]);
      } else {
        const { data } = await supabase.from('accountant_entries').insert({ ...payload, owner }).select().single();
        if (data) setEntries(prev => [...prev, data as AccountantEntry]);
      }
    }
    setEditState(null);
  }

  async function togglePin(entry: AccountantEntry) {
    if (!editMode) return;
    const newVal = !entry.is_pinned;
    if (newVal) {
      const pinnedCount = entries.filter(e => e.month === entry.month && e.is_pinned).length;
      if (pinnedCount >= 10) return;
    }
    pushUndo(newVal ? 'Строка закреплена' : 'Строка откреплена');
    setEntries(prev => prev.map(e => e.id === entry.id ? { ...e, is_pinned: newVal } : e));
    if (!editMode) await supabase.from('accountant_entries').update({ is_pinned: newVal }).eq('id', entry.id);
  }

  async function deleteEntry(id: string) {
    if (!editMode) return;
    pushUndo('Строка удалена');
    setDeleting(id);
    setEntries(prev => prev.filter(e => e.id !== id));
    if (!editMode) await supabase.from('accountant_entries').delete().eq('id', id);
    setDeleting(null);
  }

  function moveEntry(entry: AccountantEntry, dir: 'up' | 'down') {
    if (!editMode) return;
    const idx = monthEntries.findIndex(e => e.id === entry.id);
    if (idx === -1) return;
    const targetIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= monthEntries.length) return;
    const reordered = [...monthEntries];
    [reordered[idx], reordered[targetIdx]] = [reordered[targetIdx], reordered[idx]];
    captureRowPositions();
    persistPositions(reordered);
  }

  // ── Smooth manual reordering (edit mode only) ──
  // Rows are dragged by the handle with the pointer; the list reorders live as
  // the pointer passes the middle of a neighbouring row, and every row glides
  // to its new place (FLIP animation). Changes stay local until «Сохранить».
  const [dragId, setDragId] = useState<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const prevRowTops = useRef<Map<string, number> | null>(null);
  const monthEntriesRef = useRef(monthEntries);
  monthEntriesRef.current = monthEntries;

  function captureRowPositions() {
    const tops = new Map<string, number>();
    rowRefs.current.forEach((el, id) => tops.set(id, el.getBoundingClientRect().top));
    prevRowTops.current = tops;
  }

  useLayoutEffect(() => {
    const prev = prevRowTops.current;
    if (!prev) return;
    prevRowTops.current = null;
    rowRefs.current.forEach((el, id) => {
      const before = prev.get(id);
      if (before === undefined) return;
      const dy = before - el.getBoundingClientRect().top;
      if (!dy) return;
      el.style.transition = 'none';
      el.style.transform = `translateY(${dy}px)`;
      requestAnimationFrame(() => {
        el.style.transition = 'transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)';
        el.style.transform = '';
      });
    });
  }, [monthEntries]);

  function startRowDrag(e: React.PointerEvent, id: string) {
    if (!editMode || e.button !== 0 || q) return;
    e.preventDefault();
    setExpandedRows(new Set()); // collapse merged rows so only main rows move
    setDragId(id);
    const prevSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'grabbing';

    function onMove(ev: PointerEvent) {
      const list = monthEntriesRef.current;
      const from = list.findIndex(x => x.id === id);
      if (from === -1) return;
      const dragged = list[from];
      const others = list.filter(x => x.id !== id);
      // New index = how many other rows have their middle above the pointer
      let target = 0;
      for (const o of others) {
        const el = rowRefs.current.get(o.id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (ev.clientY > r.top + r.height / 2) target++;
      }
      // Pinned rows always stay on top: keep the row inside its own group
      const pinnedOthers = others.filter(x => x.is_pinned).length;
      target = dragged.is_pinned ? Math.min(target, pinnedOthers) : Math.max(target, pinnedOthers);
      if (target === from) return;
      const next = [...others];
      next.splice(target, 0, dragged);
      captureRowPositions();
      persistPositions(next);
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = prevCursor;
      setDragId(null);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function enterEditMode() {
    // Already editing: keep the original snapshot, otherwise new rows would be
    // treated as existing (never inserted) and deleted rows never removed.
    if (editMode || syncing.current) return;
    profitHiddenSnapshot.current = profitHidden;
    snapshotRef.current = [...entries, ...hidden].map(e => ({ ...e }));
    setEditMode(true);
    setEditState(null);
    setMergeSelection(new Set());
  }

  function cancelEditMode() {
    // After a failed save part of it may already be in the database: show what is really there.
    if (saveFailedRef.current) { saveFailedRef.current = false; snapshotRef.current = []; setEditMode(false); setEditState(null); setMergeSelection(new Set()); fetchAll(); return; }
    setProfitHidden(profitHiddenSnapshot.current);
    setEntries(shown(snapshotRef.current.map(e => ({ ...e }))));
    snapshotRef.current = [];
    setEditMode(false);
    setEditState(null);
    setMergeSelection(new Set());
    clearUndo();
  }

  async function saveAllAndExit() {
    // A row or dialog still open would be lost: ask to finish it first.
    if (editState || debtorsFor || addChildFor || editChildFor || mergeDialog) {
      alert('Сначала закончите открытую правку: подтвердите её (✓ или Enter) или закройте, потом нажмите «Сохранить».');
      return;
    }
    setSaving(true);
    try {
      try { localStorage.setItem(profitHiddenKey, profitHidden ? '1' : '0'); } catch { /* storage unavailable */ }
      const snap = new Map(snapshotRef.current.map(e => [e.id, e]));
      const currentIds = new Set([...entries, ...hidden].map(e => e.id)), all = [...entries, ...hidden];
      const fields = (e: AccountantEntry) => ({
        month: e.month, sum_amount: e.sum_amount, description: e.description,
        restore_amount: e.restore_amount, should_be_amount: e.should_be_amount,
        must_give_amount: e.must_give_amount, notes: e.notes, row_color: e.row_color,
        position: e.position, is_pinned: e.is_pinned,
        merged_title: e.merged_title ?? null, merged_children: e.merged_children ?? null,
      });

      const toDelete = [...snap.keys()].filter(id => !currentIds.has(id));
      // Only rows that really changed are written, so edits made on another device are not overwritten.
      const toUpdate = all.filter(e => snap.has(e.id) && JSON.stringify(fields(e)) !== JSON.stringify(fields(snap.get(e.id)!)));
      const toInsert = all.filter(e => !snap.has(e.id));

      // The bookkeeper may have given money meanwhile: his lines must not be overwritten with the old ones.
      if (toUpdate.length || toDelete.length) {
        const ids = [...toUpdate.map(e => e.id), ...toDelete], { data: live, error } = await supabase.from('accountant_entries').select('id, sum_amount, merged_children').in('id', ids);
        if (error) throw new Error(error.message);
        if ((live ?? []).some(r => { const s = snap.get(r.id as string); return !s || r.sum_amount !== s.sum_amount || JSON.stringify(r.merged_children ?? null) !== JSON.stringify(s.merged_children ?? null); })) {
          alert('Пока вы меняли таблицу, она изменилась: новая выплата бухгалтера или отметка в «Поставщиках». Запомните свои изменения, нажмите «Отменить» и внесите их ещё раз.');
          saveFailedRef.current = true; return;
        }
      }
      // Writes first; rows are deleted only after every write succeeded, so a failure never loses money.
      // upsert makes a second «Сохранить» after a failure safe.
      const writes = await Promise.all([
        ...toUpdate.map(e => supabase.from('accountant_entries').update(fields(e)).eq('id', e.id)),
        ...toInsert.map(e => supabase.from('accountant_entries').upsert({ id: e.id, owner, ...fields(e) }, { onConflict: 'id' })),
      ]);
      const writeError = writes.find(r => r.error)?.error;
      if (writeError) throw new Error(writeError.message);
      const deletes = await Promise.all(toDelete.map(id => supabase.from('accountant_entries').delete().eq('id', id)));
      const deleteError = deletes.find(r => r.error)?.error;
      if (deleteError) throw new Error(deleteError.message);

      saveFailedRef.current = false;
      snapshotRef.current = [];
      clearUndo();
      setEditMode(false);
      setEditState(null);
      fetchAll();
    } catch (err) {
      saveFailedRef.current = true;
      alert('Не удалось сохранить: ' + (err instanceof Error ? err.message : 'нет ответа от базы') +
        '\n\nИзменения остались на экране. Проверьте интернет и нажмите «Сохранить» ещё раз.');
    } finally {
      setSaving(false);
    }
  }

  async function changeRowColor(id: string, color: string) {
    if (!editMode) return;
    const colorVal = color || null;
    pushUndo('Цвет изменён');
    setEntries(prev => prev.map(e => e.id === id ? { ...e, row_color: colorVal } : e));
    if (!editMode) await supabase.from('accountant_entries').update({ row_color: colorVal }).eq('id', id);
    setShowColorPickerFor(null);
  }

  function toggleMergeSelect(id: string) {
    setMergeSelection(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function openMergeDialog() {
    if (mergeSelection.size < 2) return;
    setMergeDialog({ name: '' });
  }

  async function confirmMerge() {
    if (!editMode) return;
    if (!mergeDialog || mergeSelection.size < 2 || !selectedMonth) return;
    const toMerge = monthEntries.filter(e => mergeSelection.has(e.id));
    if (toMerge.length < 2) return;
    const keepId = toMerge[0].id;
    // A group brings its own lines (with their «Кто даст» lists); a plain row becomes one line.
    const children: MergedChild[] = toMerge.flatMap(e => (e.merged_children?.length
      ? e.merged_children.map(c => ({ ...c }))
      : [{
          sum_amount: e.sum_amount,
          description: e.description,
          should_be_amount: e.should_be_amount,
          must_give_amount: e.must_give_amount ?? 0,
          notes: splitNotes(e.notes).text,
          ...(splitNotes(e.notes).debtors.length ? { debtors: splitNotes(e.notes).debtors } : {}),
          ...(splitNotes(e.notes).card ? { card_amount: splitNotes(e.notes).card } : {}),
        }]));
    const supplierTitle = toMerge.find(e => isSupplierGroup(e));
    const title = mergeDialog.name.trim() || (supplierTitle ? (supplierTitle.merged_title || supplierTitle.description) : '');
    const merged: AccountantEntry = withChildren({
      ...toMerge[0],
      description: title || toMerge.map(e => e.merged_title || e.description).filter(Boolean).join(' + '),
      notes: '',
      merged_title: title || null,
    }, children);
    const removeIds = toMerge.slice(1).map(e => e.id);
    pushUndo('Строки объединены');
    setEntries(prev => {
      const filtered = prev.filter(e => !removeIds.includes(e.id));
      return filtered.map(e => e.id === keepId ? merged : e);
    });
    if (editMode) {
      // changes will be saved on "Сохранить"
    } else {
      await supabase.from('accountant_entries').update({
        sum_amount: merged.sum_amount, should_be_amount: merged.should_be_amount,
        must_give_amount: merged.must_give_amount, restore_amount: merged.restore_amount,
        description: merged.description, notes: merged.notes,
        merged_title: merged.merged_title, merged_children: merged.merged_children,
      }).eq('id', keepId);
      await Promise.all(removeIds.map(id => supabase.from('accountant_entries').delete().eq('id', id)));
    }
    setMergeSelection(new Set());
    setMergeDialog(null);
  }

  function toggleExpand(id: string) {
    setExpandedRows(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function openAddChild(entryId: string) {
    if (!editMode) return;
    setAddChildFor(entryId);
    setAddChildState({ sum_amount: '', card_amount: '', description: '', should_be_amount: '', must_give_amount: '', notes: '' });
  }

  function openEditChild(parentId: string, childIndex: number) {
    if (!editMode) return;
    const parent = entries.find(e => e.id === parentId);
    if (!parent || !parent.merged_children) return;
    const child = parent.merged_children[childIndex];
    if (!child) return;
    setEditChildFor({ parentId, childIndex });
    setEditChildState({
      sum_amount: String(child.sum_amount),
      card_amount: child.card_amount ? String(child.card_amount) : '',
      description: child.description,
      should_be_amount: String(child.should_be_amount),
      must_give_amount: String(child.must_give_amount),
      notes: child.notes,
    });
  }

  async function confirmEditChild() {
    if (!editMode) return;
    if (!editChildFor) return;
    const parent = entries.find(e => e.id === editChildFor.parentId);
    if (!parent || !parent.merged_children) return;
    const updatedChildren = parent.merged_children.map((c, i) =>
      i === editChildFor.childIndex
        ? {
            ...c,
            sum_amount: parseNum(editChildState.sum_amount),
            card_amount: parseNum(editChildState.card_amount) || undefined,
            description: editChildState.description.trim(),
            should_be_amount: parseNum(editChildState.should_be_amount),
            must_give_amount: cleanDebtors(c.debtors).length ? debtorsDue(cleanDebtors(c.debtors)) : parseNum(editChildState.must_give_amount),
            notes: editChildState.notes.trim(),
          }
        : c
    );
    const updated = withChildren(parent, updatedChildren);
    pushUndo('Линия изменена');
    setEntries(prev => prev.map(e => e.id === parent.id ? updated : e));
    setEditChildFor(null);
  }

  async function deleteChild(parentId: string, childIndex: number) {
    if (!editMode) return;
    const parent = entries.find(e => e.id === parentId);
    if (!parent || !parent.merged_children) return;
    const updatedChildren = parent.merged_children.filter((_, i) => i !== childIndex);
    const updated = withChildren(parent, updatedChildren);
    pushUndo('Линия удалена');
    setEntries(prev => prev.map(e => e.id === parent.id ? updated : e));
  }

  async function confirmAddChild() {
    if (!editMode) return;
    if (!addChildFor) return;
    const parent = entries.find(e => e.id === addChildFor);
    if (!parent || !parent.merged_children) return;
    const newChild: MergedChild = {
      sum_amount: parseNum(addChildState.sum_amount),
      ...(parseNum(addChildState.card_amount) ? { card_amount: parseNum(addChildState.card_amount) } : {}),
      description: addChildState.description.trim(),
      should_be_amount: parseNum(addChildState.should_be_amount),
      must_give_amount: parseNum(addChildState.must_give_amount),
      notes: addChildState.notes.trim(),
    };
    const updatedChildren = [...parent.merged_children, newChild];
    pushUndo('Линия добавлена');
    const updated = withChildren(parent, updatedChildren);
    setEntries(prev => prev.map(e => e.id === parent.id ? updated : e));
    setExpandedRows(prev => new Set(prev).add(parent.id));
    setAddChildFor(null);
  }

  const EXCEL_COLORS: Record<string, string> = {
    blue: 'BFDBFE', cyan: 'A5F3FC', emerald: 'A7F3D0',
    amber: 'FDE68A', orange: 'FED7AA', red: 'FECACA', pink: 'FBCFE8',
    violet: 'DDD6FE', gray: 'D4D4D8',
  };

  async function exportExcel() {
    const XLSX = await import('xlsx-js-style');
    if (monthEntries.length === 0) return;
    const headerStyle: XLSX.CellObject['s'] = {
      font: { bold: true, sz: 11, color: { rgb: 'FFFFFF' } },
      fill: { patternType: 'solid', fgColor: { rgb: '1F2937' } },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: { top: { style: 'thin', color: { rgb: 'D1D5DB' } }, bottom: { style: 'thin', color: { rgb: 'D1D5DB' } }, left: { style: 'thin', color: { rgb: 'D1D5DB' } }, right: { style: 'thin', color: { rgb: 'D1D5DB' } } },
    };
    const cell = (v: string | number, s?: XLSX.CellObject['s']): XLSX.CellObject => ({ v, t: typeof v === 'number' ? 'n' : 's', s: s ?? {} });
    const numStyle: XLSX.CellObject['s'] = { font: { sz: 11 }, alignment: { horizontal: 'center', vertical: 'center' }, border: { top: { style: 'thin', color: { rgb: 'F3F4F6' } }, bottom: { style: 'thin', color: { rgb: 'F3F4F6' } }, left: { style: 'thin', color: { rgb: 'F3F4F6' } }, right: { style: 'thin', color: { rgb: 'F3F4F6' } } } };
    const txtStyle: XLSX.CellObject['s'] = { font: { sz: 11 }, alignment: { horizontal: 'center', vertical: 'center' }, border: { top: { style: 'thin', color: { rgb: 'F3F4F6' } }, bottom: { style: 'thin', color: { rgb: 'F3F4F6' } }, left: { style: 'thin', color: { rgb: 'F3F4F6' } }, right: { style: 'thin', color: { rgb: 'F3F4F6' } } } };
    const totalStyle: XLSX.CellObject['s'] = { font: { bold: true, sz: 12 }, alignment: { horizontal: 'center', vertical: 'center' }, fill: { patternType: 'solid', fgColor: { rgb: 'F3F4F6' } }, border: { top: { style: 'medium', color: { rgb: 'D1D5DB' } }, bottom: { style: 'thin', color: { rgb: 'D1D5DB' } } } };

    const aoa: (XLSX.CellObject | null)[][] = [];
    aoa.push([
      cell('Сумма в наличии', headerStyle), cell('На картах', headerStyle), cell('Детали', headerStyle), cell('Восстановить', headerStyle),
      cell('Должно быть', headerStyle), cell('Должны дать', headerStyle), cell('Доп. информация', headerStyle),
    ]);
    for (const e of monthEntries) {
      const restore = e.sum_amount - e.should_be_amount;
      const rowColor = e.row_color && EXCEL_COLORS[e.row_color] ? EXCEL_COLORS[e.row_color] : null;
      const rs: XLSX.CellObject['s'] = rowColor ? { ...txtStyle, fill: { patternType: 'solid', fgColor: { rgb: rowColor } } } : txtStyle;
      const rns: XLSX.CellObject['s'] = rowColor ? { ...numStyle, fill: { patternType: 'solid', fgColor: { rgb: rowColor } } } : numStyle;
      aoa.push([
        cell(e.sum_amount, rns), cell(cardOf(e), rns), cell(e.description, rs), cell(restore, rns),
        cell(e.should_be_amount, rns), cell(e.must_give_amount ?? 0, rns), cell([splitNotes(e.notes).text, splitNotes(e.notes).debtors.length ? `Кто даст: ${debtorsText(splitNotes(e.notes).debtors)}` : ''].filter(Boolean).join(' · '), rs),
      ]);
      if (e.merged_children && e.merged_children.length > 0) {
        const childStyle: XLSX.CellObject['s'] = { ...txtStyle, font: { sz: 10, color: { rgb: '71717A' } } };
        const childNumStyle: XLSX.CellObject['s'] = { ...numStyle, font: { sz: 10, color: { rgb: '71717A' } } };
        for (const c of e.merged_children) {
          const cRestore = c.sum_amount - c.should_be_amount;
          aoa.push([
            cell(c.sum_amount, childNumStyle), cell(Number(c.card_amount) || 0, childNumStyle), cell(`↳ ${c.description}`, childStyle), cell(cRestore, childNumStyle),
            cell(c.should_be_amount, childNumStyle), cell(c.must_give_amount, childNumStyle), cell([c.notes, cleanDebtors(c.debtors).length ? `Кто даст: ${debtorsText(cleanDebtors(c.debtors))}` : ''].filter(Boolean).join(' · '), childStyle),
          ]);
        }
      }
    }
    const sumTotal = monthEntries.reduce((s, e) => s + e.sum_amount, 0);
    const cardTotal = monthEntries.reduce((s, e) => s + cardOf(e), 0);
    const shouldBeTotal = monthEntries.reduce((s, e) => s + e.should_be_amount, 0);
    const restoreTotal = sumTotal - shouldBeTotal;
    const mustGiveTotal = monthEntries.reduce((s, e) => s + (e.must_give_amount ?? 0), 0);
    aoa.push([
      cell(sumTotal, totalStyle), cell(monthEntries.reduce((s, e) => s + cardOf(e), 0), totalStyle), cell('', totalStyle), cell(restoreTotal, totalStyle),
      cell(shouldBeTotal, totalStyle), cell(mustGiveTotal, totalStyle), cell('', totalStyle),
    ]);

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 18 }, { wch: 14 }, { wch: 30 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 20 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Бухгалтер');
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    downloadBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Бухгалтер_${todayISO()}.xlsx`);
  }

  const startResize = useCallback((col: string, e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = colWidths[col];
    function onMove(me: MouseEvent) {
      setColWidths(prev => ({ ...prev, [col]: Math.max(60, startW + me.clientX - startX) }));
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [colWidths]);

  function ColHeader({ col, label, className = '' }: { col: string; label: string; className?: string }) {
    return (
      <th
        className={`relative text-center px-3 py-3 text-[12px] font-medium text-zinc-500 select-none ${className}`}
        style={{ width: colWidths[col], minWidth: colWidths[col] }}
      >
        {label}
        <div
          onMouseDown={ev => startResize(col, ev)}
          className="absolute right-0 top-0 h-full w-2 cursor-col-resize flex items-center justify-center group"
        >
          <div className="w-0.5 h-4 bg-slate-200 rounded group-hover:bg-slate-400 transition-colors" />
        </div>
      </th>
    );
  }

  if (loading) return (
    <div className="flex-1 flex items-center justify-center bg-slate-50">
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-200 border-t-zinc-900" />
    </div>
  );

  return (
    <div className="rt-wall flex-1 flex flex-col overflow-hidden bg-zinc-100 font-pro">
      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        {/* Top bar */}
        <div className="shrink-0 px-5 sm:px-8 pt-6 pb-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-[26px] font-semibold leading-none tracking-[-0.025em] text-zinc-900">Бухгалтер</h2>
                  {editMode && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[11px] font-medium">Редактирование</span>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[13px] text-zinc-500">
                  <span>{monthCount} записей</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto [&>*]:shrink-0 [&>*]:whitespace-nowrap">
              <button onClick={enterEditMode}
                className={`flex h-9 items-center gap-1.5 px-3.5 rounded-full text-[13px] font-medium transition-colors ${
                  editMode ? 'bg-amber-100 text-amber-800' : 'bg-black/[0.05] hover:bg-black/[0.08] text-zinc-700'
                }`}>
                <Unlock size={13} />
                <span>Изменить</span>
              </button>
              {editMode && (
                <button onClick={saveAllAndExit} disabled={saving}
                  className="flex h-9 items-center gap-1.5 px-4 rounded-full bg-accent-600 text-[13px] font-medium text-white hover:bg-accent-700 transition-colors disabled:opacity-50">
                  <Lock size={13} />
                  <span>{saving ? 'Сохранение...' : 'Сохранить'}</span>
                </button>
              )}
              {editMode && (
                <button onClick={cancelEditMode} disabled={saving}
                  className="flex h-9 items-center gap-1.5 px-3.5 rounded-full bg-black/[0.05] text-[13px] font-medium text-zinc-700 hover:bg-black/[0.08] transition-colors disabled:opacity-50">
                  <X size={13} />
                  <span>Отменить</span>
                </button>
              )}
              {editMode && mergeSelection.size >= 2 && (
                <button onClick={openMergeDialog}
                  className="flex h-9 items-center gap-1.5 px-3.5 rounded-full bg-zinc-900 text-[13px] font-medium text-white hover:bg-zinc-800 transition-colors">
                  <Combine size={13} />
                  <span>Объединить ({mergeSelection.size})</span>
                </button>
              )}
              <label className="flex h-9 items-center gap-1.5 px-3 rounded-[10px] bg-black/[0.05] focus-within:bg-white focus-within:ring-4 focus-within:ring-accent-500/15 text-zinc-500">
                <Search size={13} />
                <input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setSearch(''); }}
                  placeholder="Поиск" className="w-28 sm:w-40 bg-transparent outline-none text-[13px] text-zinc-900 placeholder:text-zinc-500 !shadow-none" />
                {search && <button onClick={() => setSearch('')} title="Очистить" className="text-slate-400 hover:text-slate-700"><X size={12} /></button>}
              </label>
              <button onClick={() => setShowPaidArchive(true)} title="Оплаченные поставщикам суммы"
                className="flex h-9 items-center gap-1.5 px-3.5 rounded-full bg-black/[0.05] hover:bg-black/[0.08] text-zinc-700 text-[13px] font-medium transition-colors">
                <Check size={13} />
                <span className="hidden sm:inline">Оплачено поставщикам</span>
                {paidItems.length > 0 && <span className="text-[12px] font-medium tabular-nums text-zinc-400">{paidItems.length}</span>}
              </button>
              <button onClick={exportExcel}
                className="flex h-9 items-center gap-1.5 px-3.5 rounded-full bg-black/[0.05] hover:bg-black/[0.08] text-[13px] font-medium text-zinc-700 transition-colors">
                <FileSpreadsheet size={13} />
                <span className="hidden sm:inline">Excel</span>
              </button>
            </div>
          </div>
        </div>

        {/* Stat cards */}
        {selectedMonth && (
          <div className="px-5 sm:px-8 pt-4 shrink-0">
            {/* One row of five cards. On narrower screens they get compact (no icons/arrows, smaller numbers) instead of wrapping. */}
            <div className="flex gap-2 xl:gap-3 overflow-x-auto pb-1 [&>*]:flex-1 [&>*]:basis-0 [&>*]:min-w-[100px] [&>*]:shrink [&>*]:!px-2.5 [&>*]:!py-3 xl:[&>*]:!p-4 [&_.w-10]:hidden xl:[&_.w-10]:flex [&_.lucide-chevron-right]:hidden xl:[&_.lucide-chevron-right]:block [&_.text-xl]:!text-[17px] xl:[&_.text-xl]:!text-xl">
              <div className="bg-white rounded-[18px] p-4 flex items-center gap-3 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
                <div className="w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center flex-shrink-0">
                  <Wallet size={17} strokeWidth={1.75} className="text-zinc-700" />
                </div>
                <div className="min-w-0">
                  <p className="text-[12.5px] font-medium text-zinc-500 leading-tight" title="Все строки, включая серые">Сумма в наличии</p>
                  <p className="text-xl font-semibold tracking-tight text-slate-900 tabular-nums leading-snug">{fmt(totals.sumTotal)}<Cur /></p>
                </div>
              </div>
              <button type="button" onClick={() => setBreakdown('card')} title="Показать, чьи деньги на картах"
                className="group text-left bg-white rounded-[18px] p-4 flex items-center gap-3 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)] hover:shadow-[0_6px_20px_rgb(0_0_0_/_0.08)] transition-shadow">
                <div className="w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center flex-shrink-0">
                  <CreditCard size={17} strokeWidth={1.75} className="text-zinc-700" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-medium text-zinc-500 leading-tight">На картах</p>
                  <p className="text-xl font-semibold tracking-tight text-slate-700 tabular-nums leading-snug">{fmt(totals.cardTotal)}<Cur /></p>
                </div>
                <ChevronRight size={16} className="text-slate-300 group-hover:text-slate-500 transition-colors flex-shrink-0" />
              </button>
              <button type="button" onClick={() => setBreakdown('restore')} title="Показать, кому восстановить"
                className={`group text-left bg-white rounded-[18px] p-4 flex items-center gap-3 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)] hover:shadow-[0_6px_20px_rgb(0_0_0_/_0.08)] transition-shadow`}>
                <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${totals.restoreTotal < 0 ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'}`}>
                  <TrendingDown size={17} strokeWidth={1.75} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-medium text-zinc-500 leading-tight">Восстановить</p>
                  <p className={`text-xl font-semibold tracking-tight tabular-nums leading-snug ${totals.restoreTotal < 0 ? 'text-rose-500' : 'text-emerald-600'}`}>{fmtSigned(totals.restoreTotal)}<Cur /></p>
                  {restoreCover.cover > 0 && (
                    <p className="text-[11px] text-slate-500 tabular-nums leading-tight mt-0.5">
                      дадут <span className="font-semibold text-blue-600">{fmt(restoreCover.cover)}</span> · осталось <span className="font-semibold text-rose-500">{fmt(restoreCover.left)}</span>
                    </p>
                  )}
                </div>
                <ChevronRight size={16} className="text-slate-300 group-hover:text-slate-500 transition-colors flex-shrink-0" />
              </button>
              <button type="button" onClick={() => setBreakdown('should')} title="Показать по строкам"
                className="group text-left bg-white rounded-[18px] p-4 flex items-center gap-3 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)] hover:shadow-[0_6px_20px_rgb(0_0_0_/_0.08)] transition-shadow">
                <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center flex-shrink-0">
                  <Check size={18} className="text-slate-600" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-medium text-zinc-500 leading-tight">Должно быть</p>
                  <p className="text-xl font-semibold tracking-tight text-slate-700 tabular-nums leading-snug">{fmt(totals.shouldBeTotal)}<Cur /></p>
                </div>
                <ChevronRight size={16} className="text-slate-300 group-hover:text-slate-500 transition-colors flex-shrink-0" />
              </button>
              <button type="button" onClick={() => setBreakdown('mustGive')} title="Показать, кто должен дать"
                className="group text-left bg-white rounded-[18px] p-4 flex items-center gap-3 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)] hover:shadow-[0_6px_20px_rgb(0_0_0_/_0.08)] transition-shadow">
                <div className="w-10 h-10 rounded-full bg-blue-50 flex items-center justify-center flex-shrink-0">
                  <ArrowDownLeft size={18} className="text-blue-500" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-medium text-zinc-500 leading-tight">Должны дать</p>
                  <p className="text-xl font-semibold tracking-tight text-slate-700 tabular-nums leading-snug">{fmt(totals.mustGiveTotal)}<Cur /></p>
                </div>
                <ChevronRight size={16} className="text-slate-300 group-hover:text-slate-500 transition-colors flex-shrink-0" />
              </button>
              {(() => {
                // Always the current calendar month (November → November, December → December)
                const profitMonth = monthKey(new Date().toISOString());
                const profit = profitByMonth[profitMonth] ?? 0;
                const positive = profit >= 0;
                return (
                  <div className={`bg-white rounded-[18px] p-4 flex items-center gap-3 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]`}
                    title="Та же чистая прибыль (после расходов), что в разделе «Бухгалтерия»">
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${profitHidden ? 'bg-slate-100 text-slate-500' : positive ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                      <TrendingUp size={17} strokeWidth={1.75} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-medium text-zinc-500 leading-tight">Прибыль · {monthLabel(profitMonth)}</p>
                      <p className={`text-xl font-semibold tracking-tight tabular-nums leading-snug ${profitHidden ? 'text-slate-400' : positive ? 'text-emerald-600' : 'text-rose-500'}`}>
                        {profitHidden
                          ? <span className="tracking-widest">••••••</span>
                          : profitLoaded
                            ? <>{fmt(profit)} <span className="text-[11px] font-semibold text-slate-400">{profitCurrency}</span></>
                            : <span className="text-slate-300">…</span>}
                      </p>
                      {/* Каусар: 1 % of the month's profit (recalculated with the profit) */}
                      {profitLoaded && (
                        <p className="text-[11.5px] text-slate-500 tabular-nums leading-tight mt-0.5" title="1 % от прибыли за месяц">
                          Каусар (1%):{' '}
                          <span className="font-semibold text-slate-700">{profitHidden ? '••••' : <>{fmt(Math.round(profit) / 100)} {profitCurrency}</>}</span>
                        </p>
                      )}
                    </div>
                    {editMode && (
                      <button
                        onClick={() => setProfitHidden(h => !h)}
                        title={profitHidden ? 'Показать прибыль' : 'Скрыть прибыль'}
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors flex-shrink-0">
                        {profitHidden ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {selectedMonth && waits && !noPayer && <CashStrip cash={totals.sumTotal} waits={waits} onPayouts={onPayouts} />}
        {linkLost && <p role="status" className="shrink-0 px-5 sm:px-8 pt-3 text-[13px] text-amber-700">Не получилось связаться с «Выплатами». Таблица показана без последних выплат бухгалтера</p>}

        {/* Table */}
        <div className="flex-1 overflow-auto px-5 sm:px-8 pb-8 pt-4">
          {selectedMonth && (
            <div className="rounded-[20px] bg-black/[0.035] px-2 pb-1.5">
              <div>
                <table className="w-full border-separate border-spacing-y-1.5" style={{ minWidth: 600, tableLayout: 'fixed' }}>
                  <thead>
                    <tr>
                      <th className="w-10 px-1 text-center text-[11.5px] font-medium text-slate-600 py-3">{editMode ? '☐' : '№'}</th>
                      <ColHeader col="sum" label="Сумма в наличии" />
                      <ColHeader col="card" label="На картах" />
                      <ColHeader col="desc" label="Детали" />
                      <ColHeader col="restore" label="Восстановить" />
                      <ColHeader col="should" label="Должно быть" />
                      <ColHeader col="mustGive" label="Должны дать" />
                      <ColHeader col="notes" label="Доп. информация" />
                      <th className="w-24" />
                    </tr>
                  </thead>
                  <tbody>
                    {shownEntries.map((entry) => {
                      const idx = monthEntries.indexOf(entry);
                      const isPinned = entry.is_pinned;
                      const isEditing = editState?.id === entry.id;
                      const isExpanded = expandedRows.has(entry.id);
                      return (
                        <Fragment key={entry.id}>
                        <tr
                          ref={el => { if (el) rowRefs.current.set(entry.id, el); else rowRefs.current.delete(entry.id); }}
                          tabIndex={0}
                          onKeyDown={e => {
                            if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                              e.preventDefault();
                              moveEntry(entry, e.key === 'ArrowUp' ? 'up' : 'down');
                            }
                          }}
                          className={`group focus:outline-none ${ROW_CARD} ${
                            isEditing ? '[&>td]:bg-amber-50 [&>td]:!border-amber-300' : rowBg(entry.row_color)
                          } ${mergeSelection.has(entry.id) ? '[&>td]:!bg-tagblue-50 [&>td]:!border-tagblue-400' : ''} ${
                            dragId === entry.id ? 'relative z-10 [&>td]:!bg-white [&>td]:!border-slate-400 [&>td]:shadow-md' : ''
                          }`}>
                          {isEditing ? (
                            <>
                              <td className="px-1 py-2 text-center text-[11px] font-normal text-slate-400 tabular-nums">{idx + 1}</td>
                              <td className="px-2 py-2">
                                <input type="text" inputMode="decimal" data-calc value={isGroupRow(entry) ? String(entry.sum_amount) : editState.sum_amount} disabled={isGroupRow(entry)} title={isGroupRow(entry) ? 'Сумма группы считается из её линий — меняйте линии' : undefined}
                                  onChange={e => setEditState(s => s && ({ ...s, sum_amount: e.target.value }))}
                                  onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                                  className={inputCls}
                                  placeholder="0" />
                              </td>
                              <td className="px-2 py-2">
                                <input ref={cardRef} type="text" inputMode="decimal" data-calc value={isGroupRow(entry) ? String(cardOf(entry)) : editState.card_amount} disabled={isGroupRow(entry)} title={isGroupRow(entry) ? 'Сумма группы считается из её линий — меняйте линии' : 'Не входит в «Сумму в наличии»'}
                                  onChange={e => setEditState(s => s && ({ ...s, card_amount: e.target.value }))}
                                  onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                                  className={inputCls}
                                  placeholder="0" />
                              </td>
                              <td className="px-2 py-2">
                                <input ref={descRef} type="text" value={editState.description}
                                  onChange={e => setEditState(s => s && ({ ...s, description: e.target.value }))}
                                  onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                                  className={inputCls}
                                  placeholder="Описание" />
                              </td>
                              <td className="px-3 py-2">
                                <span className="text-xs font-bold text-blue-500 tabular-nums">
                                  {fmtSigned(isGroupRow(entry) ? entry.sum_amount - entry.should_be_amount : parseNum(editState.sum_amount) - parseNum(editState.should_be_amount))}
                                </span>
                              </td>
                              <td className="px-2 py-2">
                                <input type="text" inputMode="decimal" data-calc value={isGroupRow(entry) ? String(entry.should_be_amount) : editState.should_be_amount} disabled={isGroupRow(entry)} title={isGroupRow(entry) ? 'Сумма группы считается из её линий — меняйте линии' : undefined}
                                  onChange={e => setEditState(s => s && ({ ...s, should_be_amount: e.target.value }))}
                                  onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                                  className={inputCls}
                                  placeholder="0" />
                              </td>
                              <td className="px-2 py-2">
                                <input type="text" inputMode="decimal" data-calc value={isGroupRow(entry) ? String(entry.must_give_amount ?? 0) : editState.must_give_amount} disabled={isGroupRow(entry)} title={isGroupRow(entry) ? 'Сумма группы считается из её линий — меняйте линии' : undefined}
                                  onChange={e => setEditState(s => s && ({ ...s, must_give_amount: e.target.value }))}
                                  onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                                  className={inputCls}
                                  placeholder="0" />
                              </td>
                              <td className="px-2 py-2">
                                <input type="text" value={editState.notes}
                                  onChange={e => setEditState(s => s && ({ ...s, notes: e.target.value }))}
                                  onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                                  className={inputCls}
                                  placeholder="Примечание" />
                              </td>
                              <td className="px-2 py-2">
                                <div className="flex items-center gap-1">
                                  <button onClick={saveEdit}
                                    className="w-6 h-6 flex items-center justify-center rounded-lg bg-accent-600 text-white hover:bg-accent-700 transition-colors">
                                    <Check size={11} />
                                  </button>
                                  <button onClick={() => setEditState(null)}
                                    className="w-6 h-6 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
                                    <X size={11} />
                                  </button>
                                  <div className="relative">
                                    <button type="button" onClick={() => setEditColorOpen(o => !o)} title="Цвет строки"
                                      className={`w-5 h-5 rounded-full border-2 ${COLOR_OPTIONS.find(c => c.key === editState.row_color)?.bg ?? 'bg-white'} ${COLOR_OPTIONS.find(c => c.key === editState.row_color)?.border ?? 'border-slate-300'}`} />
                                    {editColorOpen && (
                                      <div className="absolute right-0 top-7 z-30 bg-white border border-slate-200 rounded-xl shadow-lg p-2 grid grid-cols-5 gap-1.5 w-[168px]">
                                        {COLOR_OPTIONS.map(c => (
                                          <button key={c.key} type="button" title={c.label}
                                            onClick={() => { setEditState(s => s && ({ ...s, row_color: c.key })); setEditColorOpen(false); }}
                                            className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${c.bg} ${editState.row_color === c.key ? 'border-zinc-900 scale-110 shadow-sm' : c.border}`}>
                                            {editState.row_color === c.key && <Check size={10} className="text-white drop-shadow" strokeWidth={4} />}
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-1 py-3.5" onClick={e => e.stopPropagation()}>
                                <div className="flex items-center gap-1">
                                  {editMode && (
                                    <input type="checkbox" checked={mergeSelection.has(entry.id)}
                                      onChange={() => toggleMergeSelect(entry.id)}
                                      className="w-3.5 h-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-700 cursor-pointer" />
                                  )}
                                  {editMode ? (
                                    <div
                                      onPointerDown={e => startRowDrag(e, entry.id)}
                                      style={{ touchAction: 'none' }}
                                      className={`rounded-md flex items-center justify-center w-6 h-7 transition-colors ${
                                        dragId === entry.id ? 'cursor-grabbing bg-slate-200 text-slate-700' : 'cursor-grab text-slate-400 hover:bg-slate-200 hover:text-slate-700'
                                      }`}
                                      title="Потяните вверх или вниз (или Alt+↑/↓)"
                                    >
                                      <GripVertical size={15} />
                                    </div>
                                  ) : (
                                    <div className="flex items-center justify-center w-6 h-6">
                                      <span className="text-[11px] font-normal text-slate-400 tabular-nums">{idx + 1}</span>
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3.5" onClick={() => editMode && startEdit(entry)} style={{ cursor: editMode ? 'pointer' : 'default' }}>
                                <span className={`text-[13px] font-semibold tabular-nums ${textColor(entry.row_color, 'text-slate-900')}`}>
                                  {entry.sum_amount === 0 ? <span className={isPinned ? 'text-emerald-300' : 'text-slate-300'}>—</span> : fmt(entry.sum_amount)}
                                </span>
                              </td>
                              <td className={`px-3 py-3.5 ${isGroupRow(entry) ? '' : 'cursor-pointer group/card'}`}
                                onClick={() => {
                                  if (isGroupRow(entry)) { if (editMode) startEdit(entry); return; }
                                  if (syncing.current) return; // a moment: the newest rows are coming
                                  if (!editMode) enterEditMode();
                                  startEdit(entry, true);
                                  setTimeout(() => { cardRef.current?.focus(); cardRef.current?.select(); }, 60);
                                }}
                                title={isGroupRow(entry) ? 'Сумма группы — из её линий' : 'Нажмите, чтобы указать сумму на карте'}>
                                {cardOf(entry)
                                  ? <span className="text-[13px] font-medium tabular-nums text-slate-600">{fmt(cardOf(entry))}</span>
                                  : isGroupRow(entry)
                                    ? <span className="text-slate-300">—</span>
                                    : <><span className="text-slate-300 group-hover/card:hidden">—</span><span className="hidden group-hover/card:inline-flex items-center gap-1 text-[11px] font-medium text-slate-500"><Plus size={11} />на карту</span></>}
                              </td>
                              <td className="px-3 py-3.5" onClick={() => editMode && startEdit(entry)} style={{ cursor: editMode ? 'pointer' : 'default' }}>
                                <span className={`text-[13px] font-normal ${textColor(entry.row_color, 'text-slate-800')}`}>
                                  {isGroupRow(entry) ? (
                                    <span className="flex items-center justify-center gap-1.5">                                      <button onClick={(e) => { e.stopPropagation(); toggleExpand(entry.id); }}
                                        className="flex items-center justify-center w-5 h-5 rounded hover:bg-slate-200 transition-colors flex-shrink-0">
                                        <ChevronRight size={13} className={`text-slate-500 transition-transform ${expandedRows.has(entry.id) ? 'rotate-90' : ''}`} />
                                      </button>
                                      <span className="font-semibold text-slate-900">{entry.merged_title || entry.description || <span className="text-slate-300">—</span>}</span>
                                      <span className="text-[10.5px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-full tabular-nums">{entry.merged_children?.length ?? 0}</span>
                                    </span>
                                  ) : (
                                    entry.description || <span className="text-slate-300">—</span>
                                  )}
                                </span>
                              </td>
                              <td className="px-3 py-3.5" onClick={() => editMode && startEdit(entry)} style={{ cursor: editMode ? 'pointer' : 'default' }}>
                                {(() => {
                                  const diff = entry.sum_amount - entry.should_be_amount;
                                  return Math.abs(diff) >= 0.005
                                    ? <span className="text-[13px] font-medium tabular-nums text-rose-600">{fmtSigned(diff)}</span>
                                    : <span className="text-slate-300">—</span>;
                                })()}
                              </td>
                              <td className="px-3 py-3.5" onClick={() => editMode && startEdit(entry)} style={{ cursor: editMode ? 'pointer' : 'default' }}>
                                <span className={`text-[13px] font-medium tabular-nums ${textColor(entry.row_color, 'text-slate-700')}`}>
                                  {entry.should_be_amount === 0 ? <span className="text-slate-300">—</span> : fmt(entry.should_be_amount)}
                                </span>
                              </td>
                              <td className="px-3 py-3.5"
                                onClick={e => {
                                  if (isGroupRow(entry)) return;
                                  if (!editMode && lineDebtors(entry, null).length === 0) { if (editMode) startEdit(entry); return; }
                                  e.stopPropagation(); openDebtors(entry.id, null);
                                }}
                                style={{ cursor: !isGroupRow(entry) && (editMode || lineDebtors(entry, null).length) ? 'pointer' : 'default' }}
                                title={isGroupRow(entry) ? undefined : editMode ? 'Кто даст — добавить или изменить' : lineDebtors(entry, null).length ? 'Кто даст — подробнее' : undefined}>
                                <DebtorsCell amount={entry.must_give_amount ?? 0} debtors={isGroupRow(entry) ? [] : lineDebtors(entry, null)} canAdd={editMode && !isGroupRow(entry)} />
                              </td>
                              <td className="px-3 py-3.5" onClick={() => editMode && startEdit(entry)} style={{ cursor: editMode ? 'pointer' : 'default' }}>
                                <span className="text-xs text-slate-500">{splitNotes(entry.notes).text || <span className="text-slate-200">—</span>}</span>
                              </td>
                              <td className="px-2 py-3.5" onClick={e => e.stopPropagation()}>
                                {editMode ? (
                                  <div className="relative flex items-center justify-center gap-0.5 h-5">
                                    <button onClick={() => togglePin(entry)}
                                      title={isPinned ? 'Открепить' : 'Закрепить вверху'}
                                      className={`w-5 h-5 flex items-center justify-center rounded transition-colors ${
                                        isPinned ? 'text-emerald-500 hover:text-emerald-700' : 'text-slate-200 hover:text-slate-500'
                                      }`}>
                                      <Pin size={10} />
                                    </button>
                                    <button onClick={() => setShowColorPickerFor(showColorPickerFor === entry.id ? null : entry.id)}
                                      title="Цвет строки"
                                      className={`w-5 h-5 flex items-center justify-center rounded transition-all ${
                                        entry.row_color ? 'text-slate-600 hover:bg-slate-200' : 'text-slate-200 hover:text-slate-500 hover:bg-slate-100'
                                      }`}>
                                      <Palette size={12} />
                                    </button>
                                    <button onClick={() => deleteEntry(entry.id)} disabled={deleting === entry.id}
                                      className="w-5 h-5 flex items-center justify-center rounded text-slate-200 hover:text-rose-400 transition-colors">
                                      <Trash2 size={10} />
                                    </button>
                                    {showColorPickerFor === entry.id && (
                                      <div className="absolute right-0 top-7 z-20 bg-white border border-slate-200 rounded-xl shadow-lg p-2.5 flex flex-wrap gap-1.5 w-52">
                                        {COLOR_OPTIONS.map(c => (
                                          <button key={c.key}
                                            title={c.label}
                                            onClick={() => changeRowColor(entry.id, c.key)}
                                            className={`w-7 h-7 rounded-full border-2 flex items-center justify-center transition-all ${c.bg} ${entry.row_color === c.key ? 'border-zinc-900 scale-110 shadow-sm' : c.border}`}>
                                            {entry.row_color === c.key && <Check size={12} className="text-white drop-shadow" strokeWidth={4} />}
                                          </button>
                                        ))}
                                        <button onClick={() => setShowColorPickerFor(null)}
                                          className="w-7 h-7 flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-all">
                                          <X size={12} />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  /* View mode: read-only, nothing can be changed until «Изменить» is pressed */
                                  <div className="flex items-center justify-end h-5">
                                    {isPinned && (
                                      <span title="Закреплено" className="w-5 h-5 flex items-center justify-center text-emerald-500">
                                        <Pin size={11} />
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                            </>
                          )}
                        </tr>
                        {isGroupRow(entry) && (expandedRows.has(entry.id) || searchHit.open.has(entry.id)) && (
                          <>
                          {(entry.merged_children ?? []).map((child, ci) => (
                            <tr key={`${entry.id}-child-${ci}`} className={`group/child ${ROW_CARD} [&>td]:bg-slate-100`}>
                              <td className="px-1 py-2.5 text-center text-[9px] font-medium text-slate-300 tabular-nums">{child.due && !child.closed && !child.paid_by && isSupplierGroup(entry) ? <CountTick on disabled={!editMode || !!editState} label={`Не считать ${child.description}, ${child.notes}`} onPress={() => draftPale('Галочка изменена', rows => uncounted(rows, child.due!))} /> : '↳'}</td>
                              <td className="px-3 py-2.5">
                                <span className="text-xs font-normal tabular-nums text-slate-600">{child.sum_amount === 0 ? <span className="text-slate-300">—</span> : fmt(child.sum_amount)}</span>
                                {child.closed && <Owing list={cleanDebtors(child.debtors)} about={child.description} edit={editMode && !editState} fmt={fmt} look="mt-1 sm:hidden" onPaid={i => draftPale('Галочка изменена', rows => debtPaid(rows, child.due!, i))} />}
                              </td>
                              <td className="px-3 py-2.5">
                                {child.card_amount ? <span className="text-xs font-normal tabular-nums text-slate-500">{fmt(child.card_amount)}</span> : <span className="text-slate-300">—</span>}
                              </td>
                              <td className="px-3 py-2.5">
                                <span className="text-xs text-slate-700">{child.description || <span className="text-slate-300">—</span>}</span>
                                {child.closed && <span className="block text-[11.5px] leading-tight text-zinc-500">{child.sum_amount > 0 ? 'Поставщику оплачено, деньги остались' : child.must_give_amount > 0 ? 'Поставщику оплачено, долг остался' : 'Оплачено из других денег'}</span>}
                              </td>
                              <td className="px-3 py-2.5">
                                {(() => {
                                  const diff = child.sum_amount - child.should_be_amount;
                                  return Math.abs(diff) >= 0.005
                                    ? <span className="text-xs font-normal tabular-nums text-rose-500">{fmtSigned(diff)}</span>
                                    : <span className="text-slate-300">—</span>;
                                })()}
                              </td>
                              <td className="px-3 py-2.5">
                                <span className="text-xs font-normal tabular-nums text-slate-500">{child.should_be_amount === 0 ? <span className="text-slate-300">—</span> : fmt(child.should_be_amount)}</span>
                              </td>
                              <td className={`px-3 py-2.5 ${editMode || cleanDebtors(child.debtors).length ? 'cursor-pointer' : ''}`}
                                onClick={e => { if (!editMode && cleanDebtors(child.debtors).length === 0) return; e.stopPropagation(); openDebtors(entry.id, ci); }}
                                title={editMode ? 'Кто даст — добавить или изменить' : cleanDebtors(child.debtors).length ? 'Кто даст — подробнее' : undefined}>
                                {child.closed && cleanDebtors(child.debtors).some(d => !d.paid) ? <Owing list={cleanDebtors(child.debtors)} about={child.description} edit={editMode && !editState} fmt={fmt} look="" onPaid={i => draftPale('Галочка изменена', rows => debtPaid(rows, child.due!, i))} /> : <DebtorsCell amount={child.must_give_amount} debtors={cleanDebtors(child.debtors)} small canAdd={editMode} />}
                              </td>
                              <td className="px-3 py-2.5">
                                <span className="text-[10px] text-slate-400">{child.notes || <span className="text-slate-200">—</span>}</span>
                              </td>
                              <td className="px-2 py-2.5">
                                {noPayer && editMode && child.payout && waits?.some(p => p.id === child.payout) && <span className="mb-1 block text-[10.5px] text-slate-500">Отметьте оплату в «Поставщики → Оплата»</span>}
                                {waits && !noPayer && isSupplierGroup(entry) && !child.paid_by && !child.closed && <LineState p={child.payout ? waits.find(p => p.id === child.payout) : undefined} />}
                                {editMode && isSupplierGroup(entry) && !(child.payout && waits?.some(p => p.id === child.payout)) && !child.paid_by && !child.closed && (
                                  <button onClick={() => markSupplierPaid(entry.id, ci)} title="Отметить оплату поставщику: строка уйдёт в «Оплачено поставщикам» с сегодняшней датой"
                                    className="mb-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-semibold hover:bg-emerald-100 whitespace-nowrap">
                                    <Check size={10} />Оплачено
                                  </button>
                                )}
                                {editMode && (
                                <div className="flex items-center justify-end gap-0.5 opacity-0 group-hover/child:opacity-100 transition-opacity">
                                  <button onClick={() => openEditChild(entry.id, ci)}
                                    title="Изменить"
                                    className="w-5 h-5 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-all">
                                    <Unlock size={10} />
                                  </button>
                                  <button onClick={() => deleteChild(entry.id, ci)}
                                    title="Удалить"
                                    className="w-5 h-5 flex items-center justify-center rounded text-slate-300 hover:text-rose-400 transition-all">
                                    <Trash2 size={9} />
                                  </button>
                                </div>
                                )}
                              </td>
                            </tr>
                          ))}
                          {editMode && (
                          <tr key={`${entry.id}-add-child`}>
                            <td colSpan={9} className="px-3 py-2">
                              <button onClick={() => openAddChild(entry.id)}
                                className="flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors">
                                <Plus size={11} />
                                <span>Добавить линию</span>
                              </button>
                            </td>
                          </tr>
                          )}
                          </>
                        )}
                        {entry.id === payRow?.id && !q && paleRows}
                        </Fragment>
                      );
                    })}
                    {!q && !shownEntries.some(e => e.id === payRow?.id) && paleRows}

                    {/* New row form */}
                    {editState?.id === null && (
                      <tr className={`${ROW_CARD} [&>td]:bg-emerald-50 [&>td]:!border-emerald-200`}>
                        <td className="px-1 py-2 text-center text-[11px] font-normal text-slate-400 tabular-nums">{monthEntries.length + 1}</td>
                        <td className="px-2 py-2">
                          <input type="text" inputMode="decimal" data-calc value={editState.sum_amount}
                            onChange={e => setEditState(s => s && ({ ...s, sum_amount: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                            className={inputCls}
                            placeholder="0" />
                        </td>
                        <td className="px-2 py-2">
                          <input type="text" inputMode="decimal" data-calc value={editState.card_amount} title="Не входит в «Сумму в наличии»"
                            onChange={e => setEditState(s => s && ({ ...s, card_amount: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                            className={inputCls}
                            placeholder="0" />
                        </td>
                        <td className="px-2 py-2">
                          <input ref={descRef} type="text" value={editState.description}
                            onChange={e => setEditState(s => s && ({ ...s, description: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                            className={inputCls}
                            placeholder="Описание" />
                        </td>
                        <td className="px-3 py-2">
                          <span className="text-xs font-bold text-blue-500 tabular-nums">
                            {fmtSigned(parseNum(editState.sum_amount) - parseNum(editState.should_be_amount))}
                          </span>
                        </td>
                        <td className="px-2 py-2">
                          <input type="text" inputMode="decimal" data-calc value={editState.should_be_amount}
                            onChange={e => setEditState(s => s && ({ ...s, should_be_amount: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                            className={inputCls}
                            placeholder="0" />
                        </td>
                        <td className="px-2 py-2">
                          <input type="text" inputMode="decimal" data-calc value={editState.must_give_amount}
                            onChange={e => setEditState(s => s && ({ ...s, must_give_amount: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                            className={inputCls}
                            placeholder="0" />
                        </td>
                        <td className="px-2 py-2">
                          <input type="text" value={editState.notes}
                            onChange={e => setEditState(s => s && ({ ...s, notes: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(); }}
                            className={inputCls}
                            placeholder="Примечание" />
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-1">
                            <button onClick={saveEdit}
                              className="w-6 h-6 flex items-center justify-center rounded-lg bg-accent-600 text-white hover:bg-accent-700 transition-colors">
                              <Check size={11} />
                            </button>
                            <button onClick={() => setEditState(null)}
                              className="w-6 h-6 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
                              <X size={11} />
                            </button>
                            <div className="relative">
                              <button type="button" onClick={() => setEditColorOpen(o => !o)} title="Цвет строки"
                                className={`w-5 h-5 rounded-full border-2 ${COLOR_OPTIONS.find(c => c.key === editState.row_color)?.bg ?? 'bg-white'} ${COLOR_OPTIONS.find(c => c.key === editState.row_color)?.border ?? 'border-slate-300'}`} />
                              {editColorOpen && (
                                <div className="absolute right-0 top-7 z-30 bg-white border border-slate-200 rounded-xl shadow-lg p-2 grid grid-cols-5 gap-1.5 w-[168px]">
                                  {COLOR_OPTIONS.map(c => (
                                    <button key={c.key} type="button" title={c.label}
                                      onClick={() => { setEditState(s => s && ({ ...s, row_color: c.key })); setEditColorOpen(false); }}
                                      className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${c.bg} ${editState.row_color === c.key ? 'border-zinc-900 scale-110 shadow-sm' : c.border}`}>
                                      {editState.row_color === c.key && <Check size={10} className="text-white drop-shadow" strokeWidth={4} />}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}

                    {q && shownEntries.length === 0 && (
                      <tr><td colSpan={9} className="py-6 text-center text-sm text-slate-400">Ничего не найдено</td></tr>
                    )}

                    {/* «+ Новая запись» */}
                    {editState?.id !== null && !q && (
                      <tr>
                        <td colSpan={9} className="px-0.5">
                          <button onClick={async () => { if (!editMode) enterEditMode(); else if (editState) await saveEdit(); startAdd(true); }}
                            title={editMode ? 'Добавить строку' : 'Добавить строку (включит «Изменить»)'}
                            className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-dashed border-slate-400/70 text-[12.5px] font-medium text-slate-500 hover:border-slate-600 hover:text-slate-800 hover:bg-white/70 transition-colors">
                            <Plus size={13} />Новая запись
                          </button>
                        </td>
                      </tr>
                    )}

                    {/* Totals row — stays visible at the bottom while scrolling */}
                    {monthEntries.length > 0 && (
                      <tr className={`${ROW_CARD} [&>td]:bg-slate-200 [&>td]:!border-slate-400 [&>td]:sticky [&>td]:bottom-0 [&>td]:z-[5] [&>td]:shadow-[0_-6px_12px_-8px_rgba(15,23,42,0.25)]`}>
                        <td className="px-1 py-3.5" />
                        <td className="px-3 py-3.5">
                          <span className="text-[15px] font-semibold text-slate-800 tabular-nums">{fmt(totals.sumTotal)}<Cur /></span>
                        </td>
                        <td className="px-3 py-3.5">
                          <span className="text-[15px] font-semibold text-slate-600 tabular-nums">{fmt(totals.cardTotal)}<Cur /></span>
                        </td>
                        <td className="px-3 py-3.5">
                          <span className="text-[11.5px] font-medium text-slate-500">{q ? `Итого всех ${monthCount} · найдено ${shownEntries.length}` : `${monthCount} записей`}</span>
                        </td>
                        <td className="px-3 py-3.5">
                          <span className={`text-[15px] font-semibold tabular-nums ${totals.restoreTotal < 0 ? 'text-rose-500' : 'text-emerald-600'}`}>{fmtSigned(totals.restoreTotal)}<Cur /></span>
                        </td>
                        <td className="px-3 py-3.5">
                          <span className="text-[15px] font-semibold text-slate-800 tabular-nums">{fmt(totals.shouldBeTotal)}<Cur /></span>
                        </td>
                        <td className="px-3 py-3.5">
                          <span className="text-[15px] font-semibold text-slate-800 tabular-nums">{fmt(totals.mustGiveTotal)}<Cur /></span>
                        </td>
                        <td className="px-3 py-3.5" colSpan={2} />
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {monthEntries.length === 0 && editState === null && (
                <div className="px-4 py-16 text-center">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 flex items-center justify-center mb-3">
                    <Calculator size={24} className="text-slate-300" />
                  </div>
                  <p className="text-sm font-semibold text-slate-400">Нет записей</p>
                  <p className="text-xs text-slate-300 mt-1">
                    {editMode ? 'Нажмите + чтобы добавить первую запись' : 'Нажмите «Изменить», чтобы добавить первую запись'}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Breakdown popup: who / how much (read-only) */}
        {showPaidArchive && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4" onClick={() => setShowPaidArchive(false)}>
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={ev => ev.stopPropagation()}>
              <div className="flex items-start justify-between px-5 pt-5 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900"><Check size={16} className="text-emerald-600" />Оплачено поставщикам</h3>
                  <p className="text-[12.5px] text-slate-500 mt-0.5">Строки из «Оплата поставщикам», отмеченные «Оплачено». Что выдал бухгалтер, попадает сюда само.</p>
                </div>
                <button onClick={() => setShowPaidArchive(false)} title="Закрыть" className="w-8 h-8 -mr-1.5 -mt-1 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"><X size={16} /></button>
              </div>
              <div className="flex-1 overflow-y-auto">
                {paidItems.length === 0 ? (
                  <p className="px-5 py-12 text-center text-sm text-slate-400">Пока ничего не оплачено. В режиме «Изменить» нажмите «Оплачено» у строки в «Оплата поставщикам».</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr className="[&>th]:px-3 [&>th]:py-2.5 [&>th]:border-b [&>th]:border-slate-200 [&>th]:text-center">
                        <th>Дата оплаты</th><th>Поставщик</th><th>Заказ</th><th>Сумма</th>{editMode && <th />}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paidItems.map(it => (
                        <tr key={it._i} className="[&>td]:px-3 [&>td]:py-2.5 [&>td]:text-center">
                          <td className="tabular-nums text-slate-600">{it.paid_at ? it.paid_at.split('-').reverse().join('.') : '—'}</td>
                          <td className="font-medium text-slate-900">{it.notes || '—'}{it.paid_by && <span className="block text-[11.5px] font-normal text-accent-700">выдал бухгалтер</span>}{it.how && <span className="block text-[11.5px] font-normal text-slate-500">{it.how === 'bank' ? 'Bank Transfer' : 'Cash'}</span>}</td>
                          <td className="text-slate-700">{it.description || '—'}</td>
                          <td className="font-semibold tabular-nums text-emerald-700">{fmt(it.sum_amount || it.should_be_amount)}<Cur /></td>
                          {editMode && (
                            <td>
                              <button onClick={() => returnSupplierPayment(it._i)} title="Отменить оплату: вернуть строку в «Оплата поставщикам»"
                                className="px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50">Вернуть</button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="flex items-center justify-between px-5 py-3.5 border-t border-slate-200">
                <span className="text-[13px] text-slate-500">Итого · {paidItems.length} {paidItems.length === 1 ? 'оплата' : paidItems.length < 5 ? 'оплаты' : 'оплат'}</span>
                <span className="text-base font-semibold tabular-nums text-emerald-700">{fmt(paidItems.reduce((s, it) => s + (it.sum_amount || it.should_be_amount), 0))}<Cur /></span>
              </div>
              {editMode && paidItems.length > 0 && <p className="px-5 pb-3 -mt-1 text-[11.5px] text-slate-400">Изменения сохранятся кнопкой «Сохранить» вверху.</p>}
            </div>
          </div>
        )}

        {debtorsFor && (() => {
          const e = entries.find(x => x.id === debtorsFor.entryId);
          if (!e) return null;
          const line = debtorsFor.childIndex === null ? e : e.merged_children?.[debtorsFor.childIndex];
          if (!line) return null;
          // Live: ticked «Оплатил» money is already in hand.
          const draftPaid = debtorsDraft.reduce((s, d) => s + (d.paid ? parseNum(d.amount) : 0), 0);
          const inHand = line.sum_amount + draftPaidDelta(debtorsDraft, lineDebtors(e, debtorsFor.childIndex));
          const shortage = Math.max(0, line.should_be_amount - inHand);
          const given = debtorsDraft.reduce((s, d) => s + (d.paid ? 0 : parseNum(d.amount)), 0);
          const left = shortage - given;
          const people = [...new Set(entries.flatMap(x => [...splitNotes(x.notes).debtors, ...(x.merged_children ?? []).flatMap(c => cleanDebtors(c.debtors))]).map(d => d.who).filter(Boolean))];
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4" onClick={() => !savingDebtors && setDebtorsFor(null)}>
              <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col" onClick={ev => ev.stopPropagation()}>
                <div className="flex items-start justify-between px-5 pt-5 pb-4 border-b border-slate-200">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-slate-900">Кто даст</h3>
                    <p className="text-[12.5px] text-slate-500 mt-0.5 truncate">{(debtorsFor.childIndex === null ? (e.merged_title || e.description) : line.description) || '—'}</p>
                  </div>
                  <button onClick={() => setDebtorsFor(null)} title="Закрыть" className="w-8 h-8 -mr-1.5 -mt-1 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"><X size={16} /></button>
                </div>
                <div className="px-5 py-3 grid grid-cols-3 gap-2 text-center border-b border-slate-100 bg-slate-50/70">
                  <div><p className="text-[11px] text-slate-500">В наличии</p><p className="text-sm font-semibold tabular-nums text-slate-900">{fmt(inHand)}</p>{draftPaid > 0 && <p className="text-[10.5px] text-emerald-600 tabular-nums">вкл. оплачено {fmt(draftPaid)}</p>}</div>
                  <div><p className="text-[11px] text-slate-500">Должно быть</p><p className="text-sm font-semibold tabular-nums text-slate-700">{fmt(line.should_be_amount)}</p></div>
                  <div><p className="text-[11px] text-slate-500">Не хватает</p><p className={`text-sm font-semibold tabular-nums ${shortage > 0 ? 'text-rose-600' : 'text-slate-400'}`}>{shortage > 0 ? fmt(shortage) : '—'}</p></div>
                </div>
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2">
                  {!editMode ? (
                    <>
                      {debtorsDraft.length === 0 && <p className="py-4 text-center text-sm text-slate-400">Пока никто не указан</p>}
                      {debtorsDraft.map((d, i) => (
                        <div key={i} className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-slate-50">
                          <span className="text-sm text-slate-800 truncate">{d.who || '?'}{d.due && !d.paid && <span className={`ml-2 text-[11px] font-semibold ${d.due < todayISO() ? 'text-rose-600' : d.due === todayISO() ? 'text-amber-600' : 'text-slate-500'}`}>{dueLabel(d.due)}</span>}{d.since && <span className="ml-2 text-[11px] text-slate-400">{sinceLabel(d.since)}</span>}{d.paid && <span className="ml-2 text-[11px] font-semibold text-emerald-600">✓ оплатил</span>}</span>
                          <span className={`text-sm font-semibold tabular-nums ${d.paid ? 'text-emerald-600 line-through decoration-emerald-300' : 'text-blue-600'}`}>{fmt(parseNum(d.amount))}</span>
                        </div>
                      ))}
                      <p className="pt-1 text-[11.5px] text-slate-400 text-center">Изменить список можно в режиме «Изменить».</p>
                    </>
                  ) : (<>
                  <div className="grid grid-cols-[100px_1fr_74px_32px] gap-2 text-[11px] font-medium text-slate-500 px-0.5"><span>Сумма</span><span>Кто даст</span><span className="text-center">Оплатил</span><span /></div>
                  {debtorsDraft.map((d, i) => (
                    <div key={i} className={`grid grid-cols-[100px_1fr_74px_32px] gap-2 items-center rounded-lg ${d.paid ? 'bg-emerald-50' : ''}`}>
                      <input type="text" inputMode="decimal" data-calc value={d.amount} placeholder="0" autoFocus={i === debtorsDraft.length - 1}
                        onChange={ev => setDebtorsDraft(list => list.map((x, j) => j === i ? { ...x, amount: ev.target.value } : x))}
                        className={inputCls} />
                      <input type="text" value={d.who} placeholder="Имя" list="acc-debtor-people"
                        onChange={ev => setDebtorsDraft(list => list.map((x, j) => j === i ? { ...x, who: ev.target.value } : x))}
                        onKeyDown={ev => { if (ev.key === 'Enter') void saveDebtors(); }}
                        className={`${inputCls} !text-left`} />
                      <label className="flex items-center justify-center gap-1 cursor-pointer select-none" title="Отметьте, когда человек отдал деньги: сумма добавится к «В наличии»">
                        <input type="checkbox" checked={d.paid}
                          onChange={ev => setDebtorsDraft(list => list.map((x, j) => j === i ? { ...x, paid: ev.target.checked } : x))}
                          className="w-4 h-4 accent-emerald-600" />
                        {d.paid && <Check size={13} className="text-emerald-600" />}
                      </label>
                      <button onClick={() => setDebtorsDraft(list => list.filter((_, j) => j !== i))} title="Убрать"
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"><Trash2 size={14} /></button>
                      <div className="col-start-2 col-span-3 -mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10.5px] text-slate-500">Срок:</span>
                        <DateButton value={d.due} placeholder="добавить срок" className="order-last w-full sm:order-none sm:w-auto"
                          onPick={day => setDebtorsDraft(list => list.map((x, j) => j === i ? { ...x, due: day } : x))} />
                        {d.due && <button type="button" onClick={() => setDebtorsDraft(list => list.map((x, j) => j === i ? { ...x, due: undefined } : x))} className="text-[10.5px] text-slate-400 hover:text-rose-600">убрать</button>}
                        {d.since && <span className="ml-auto text-[10.5px] text-slate-400">добавлен {sinceLabel(d.since).replace('с ', '')}</span>}
                      </div>
                    </div>
                  ))}
                  <datalist id="acc-debtor-people">{people.map(p => <option key={p} value={p} />)}</datalist>
                  <button onClick={() => setDebtorsDraft(list => [...list, { amount: left > 0 ? String(Math.round(left * 100) / 100) : '', who: '', paid: false }])}
                    className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg border border-dashed border-slate-300 text-xs font-semibold text-slate-500 hover:border-slate-500 hover:text-slate-800">
                    <Plus size={13} />Добавить, кто ещё даст
                  </button>
                  </>)}
                </div>
                <div className="px-5 py-3.5 border-t border-slate-200 space-y-3">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-slate-500">Ещё дадут</span>
                    <span className="font-semibold tabular-nums text-blue-600">{fmt(given)}<Cur /></span>
                  </div>
                  {draftPaid > 0 && (
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-slate-500">Уже оплатили (в наличии)</span>
                      <span className="font-semibold tabular-nums text-emerald-600">{fmt(draftPaid)}<Cur /></span>
                    </div>
                  )}
                  {(shortage > 0 || line.should_be_amount > line.sum_amount) && (
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-slate-500">{left > 0 ? 'Ещё не хватает' : left < 0 ? 'Больше, чем не хватает' : 'Не хватает'}</span>
                      <span className={`font-semibold tabular-nums ${left > 0 ? 'text-rose-600' : left < 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{left === 0 ? '✓ закрыто' : fmt(Math.abs(left))}{left !== 0 && <Cur />}</span>
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setDebtorsFor(null)} disabled={savingDebtors} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500 hover:bg-slate-100">{editMode ? 'Отмена' : 'Закрыть'}</button>
                    {editMode && <button onClick={() => void saveDebtors()} disabled={savingDebtors} className="px-4 py-2 rounded-lg bg-zinc-900 text-white text-sm font-semibold hover:bg-zinc-800 disabled:opacity-50">{savingDebtors ? 'Сохранение…' : 'Готово'}</button>}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {breakdown && (() => {
          const total = breakdownItems.reduce((s, i) => s + i.amount, 0);
          const signed = breakdown === 'restore';
          const amountCls = (n: number) => signed ? (n < 0 ? 'text-rose-600' : 'text-emerald-600') : 'text-slate-900';
          const show = (n: number) => signed ? fmtSigned(n) : fmt(n);
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4"
              onClick={() => setBreakdown(null)}>
              <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col"
                onClick={e => e.stopPropagation()}>
                <div className="flex items-start justify-between px-5 pt-5 pb-4 border-b border-slate-200">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">{BREAKDOWN_TITLES[breakdown].title}</h3>
                    <p className="text-[12.5px] text-slate-500 mt-0.5">
                      {BREAKDOWN_TITLES[breakdown].sub}
                    </p>
                  </div>
                  <button onClick={() => setBreakdown(null)} title="Закрыть"
                    className="w-8 h-8 -mr-1.5 -mt-1 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
                    <X size={16} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-2 bg-slate-50/70">
                  {breakdownItems.length === 0 ? (
                    <p className="px-3 py-10 text-center text-sm text-slate-400">Нет сумм за этот месяц</p>
                  ) : (
                    <div className="space-y-1.5">
                      {breakdownItems.map(item => (
                        <div key={item.id} className="rounded-lg border border-slate-200 bg-white">
                          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                            <div className="min-w-0">
                              <p className="text-[13px] font-medium text-slate-800 truncate">{item.label}</p>
                              {item.note && <p className={`text-[11.5px] text-slate-400 ${breakdown === 'card' ? 'whitespace-pre-line break-words' : 'truncate'}`}>{item.note}</p>}
                            </div>
                            <span className={`text-[13.5px] font-semibold tabular-nums flex-shrink-0 ${amountCls(item.amount)}`}>{show(item.amount)}</span>
                          </div>
                          {item.children.length > 0 && (
                            <div className="border-t border-slate-100 px-3.5 py-2 space-y-1">
                              {item.children.map((c, ci) => (
                                <div key={ci} className="flex items-center justify-between gap-3">
                                  <span className={`text-[12px] text-slate-500 ${breakdown === 'card' ? 'min-w-0 break-words' : 'truncate'}`}>↳ {c.label}</span>
                                  <span className={`text-[12px] tabular-nums flex-shrink-0 ${signed ? amountCls(c.amount) : 'text-slate-600'}`}>{show(c.amount)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between px-5 py-3.5 border-t border-slate-200">
                  <span className="text-[13px] text-slate-500">Итого · {breakdownItems.length} {breakdownItems.length === 1 ? 'строка' : breakdownItems.length < 5 ? 'строки' : 'строк'}</span>
                  <span className={`text-base font-semibold tabular-nums ${amountCls(total)}`}>{show(total)}<Cur /></span>
                </div>
              </div>
            </div>
          );
        })()}

        {/* «Отменить» after a change */}
        {undo && editMode && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] flex items-center gap-3 pl-4 pr-1.5 py-1.5 rounded-xl bg-zinc-900 text-white shadow-xl">
            <span className="text-[13px]">{undo.label}</span>
            <button onClick={doUndo} title="Отменить (Cmd+Z)"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[13px] font-semibold">
              <Undo2 size={13} />Отменить
            </button>
            <button onClick={clearUndo} title="Закрыть" className="w-7 h-7 flex items-center justify-center rounded-lg text-white/50 hover:text-white"><X size={13} /></button>
          </div>
        )}

        {/* FAB */}
        {selectedMonth && editMode && !editState && (
          <div className="absolute bottom-20 right-4 z-10 flex flex-col items-end gap-2">
            <button onClick={() => setFabOpen(v => !v)}
              className="w-7 h-7 bg-white border border-slate-200 text-slate-400 rounded-full shadow-sm flex items-center justify-center hover:text-slate-700 hover:border-slate-300 transition-all"
              title={fabOpen ? 'Скрыть кнопку' : 'Показать кнопку'}>
              {fabOpen ? <X size={14} /> : <Plus size={14} />}
            </button>
            {fabOpen && (
              <button onClick={() => startAdd()}
                className="w-12 h-12 bg-accent-600 text-white rounded-2xl shadow-lg flex items-center justify-center hover:bg-accent-700 transition-all">
                <Plus size={20} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Edit child dialog */}
      {editChildFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm" onClick={() => setEditChildFor(null)}>
          <div className="bg-white rounded-2xl shadow-2xl p-6 w-96 max-w-[90vw]" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-semibold text-slate-900 mb-1">Изменить линию</h3>
            <p className="text-xs text-slate-400 mb-5">Редактирование под-линии в объединённой строке</p>
            <div className="grid grid-cols-2 gap-3 mb-5">
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Сумма в наличии</label>
                <input type="text" inputMode="decimal" data-calc value={editChildState.sum_amount}
                  onChange={e => setEditChildState(s => ({ ...s, sum_amount: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="0" />
              </div>
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">На картах</label>
                <input type="text" inputMode="decimal" data-calc value={editChildState.card_amount}
                  onChange={e => setEditChildState(s => ({ ...s, card_amount: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="0" />
              </div>
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Должно быть</label>
                <input type="text" inputMode="decimal" data-calc value={editChildState.should_be_amount}
                  onChange={e => setEditChildState(s => ({ ...s, should_be_amount: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="0" />
              </div>
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Детали</label>
                <input type="text" value={editChildState.description}
                  onChange={e => setEditChildState(s => ({ ...s, description: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="Описание" />
              </div>
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Должны дать</label>
                <input type="text" inputMode="decimal" data-calc value={editChildState.must_give_amount}
                  onChange={e => setEditChildState(s => ({ ...s, must_give_amount: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="0" />
              </div>
              <div className="col-span-2">
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Доп. информация</label>
                <input type="text" value={editChildState.notes}
                  onChange={e => setEditChildState(s => ({ ...s, notes: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="Примечание" />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button onClick={() => setEditChildFor(null)}
                className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[13px] font-medium transition-colors">
                Отмена
              </button>
              <button onClick={confirmEditChild}
                className="px-4 py-2 rounded-xl bg-accent-600 hover:bg-accent-700 text-white text-[13px] font-medium transition-colors shadow-sm">
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add child dialog */}
      {addChildFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm" onClick={() => setAddChildFor(null)}>
          <div className="bg-white rounded-2xl shadow-2xl p-6 w-96 max-w-[90vw]" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-semibold text-slate-900 mb-1">Добавить линию</h3>
            <p className="text-xs text-slate-400 mb-5">Новая под-линия в объединённой строке</p>
            <div className="grid grid-cols-2 gap-3 mb-5">
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Сумма в наличии</label>
                <input type="text" inputMode="decimal" data-calc value={addChildState.sum_amount}
                  onChange={e => setAddChildState(s => ({ ...s, sum_amount: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="0" />
              </div>
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">На картах</label>
                <input type="text" inputMode="decimal" data-calc value={addChildState.card_amount}
                  onChange={e => setAddChildState(s => ({ ...s, card_amount: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="0" />
              </div>
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Должно быть</label>
                <input type="text" inputMode="decimal" data-calc value={addChildState.should_be_amount}
                  onChange={e => setAddChildState(s => ({ ...s, should_be_amount: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="0" />
              </div>
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Детали</label>
                <input type="text" value={addChildState.description}
                  onChange={e => setAddChildState(s => ({ ...s, description: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="Описание" />
              </div>
              <div>
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Должны дать</label>
                <input type="text" inputMode="decimal" data-calc value={addChildState.must_give_amount}
                  onChange={e => setAddChildState(s => ({ ...s, must_give_amount: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="0" />
              </div>
              <div className="col-span-2">
                <label className="text-[11.5px] font-medium text-slate-500 mb-1.5 block">Доп. информация</label>
                <input type="text" value={addChildState.notes}
                  onChange={e => setAddChildState(s => ({ ...s, notes: e.target.value }))}
                  className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all"
                  placeholder="Примечание" />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button onClick={() => setAddChildFor(null)}
                className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[13px] font-medium transition-colors">
                Отмена
              </button>
              <button onClick={confirmAddChild}
                className="px-4 py-2 rounded-xl bg-accent-600 hover:bg-accent-700 text-white text-[13px] font-medium transition-colors shadow-sm">
                Добавить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Merge dialog */}
      {mergeDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm" onClick={() => setMergeDialog(null)}>
          <div className="bg-white rounded-2xl shadow-2xl p-6 w-96 max-w-[90vw]" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-semibold text-slate-900 mb-1">Объединить строки</h3>
            <p className="text-xs text-slate-400 mb-5">Введите название для объединённой строки</p>
            <input
              type="text"
              value={mergeDialog.name}
              autoFocus
              onChange={e => setMergeDialog(s => s ? { ...s, name: e.target.value } : s)}
              onKeyDown={e => { if (e.key === 'Enter') confirmMerge(); if (e.key === 'Escape') setMergeDialog(null); }}
              className="w-full text-sm px-3 py-2.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-zinc-900 focus:ring-4 focus:ring-blue-50 transition-all mb-5"
              placeholder="Введите название..."
            />
            <div className="flex items-center justify-end gap-2">
              <button onClick={() => setMergeDialog(null)}
                className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[13px] font-medium transition-colors">
                Отмена
              </button>
              <button onClick={confirmMerge}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium transition-colors shadow-sm">
                Объединить
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
