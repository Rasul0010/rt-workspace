import { keeper, keptOf } from '../lib/keep';
import Bones from './Bones';
import { useEffect, useMemo, useRef, useState } from 'react';
import { tr } from '../lib/lang';
import { takeFocus } from '../lib/focus';
import { DateButton } from './MiniCalendar';
import { createPortal } from 'react-dom';
import { SITE_FONTS, getSiteFont, applySiteFont } from '../lib/siteFont';
import {
  CreditCard,
  Flag,
  Store,
  Truck,
  FileText, FilePlus2, Building2, Globe, CalendarClock, Paperclip, Ban, Upload, ExternalLink,
  Inbox,
  LayoutGrid,
  Hash,
  MessageSquare,
  MoreHorizontal,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { supabase, type OrderRequest, type RequestStatus } from '../lib/supabase';
import { mediaLinks } from '../lib/mediaLinks';

interface Props {
  owner: string;
  /** Opens a smeta (not confirmed) or an invoice (confirmed) in its own section. */
  onOpenProforma?: (p: { id: string; confirmed: boolean }) => void;
  /** «Создать смету» with this number (the smeta does not exist yet). */
  onCreateSmeta?: (p: { number: string; clientHint: string; requestId: string }) => void;
}

type StatusConfig = {
  id: RequestStatus;
  label: string;      // short English code (kept as a small caption)
  fullLabel: string;  // main Russian name
  text: string;
  dot: string;
  strip: string;
  soft: string;
  ring: string;
};

// Full class strings so Tailwind generates them. `tagblue` is a real blue
// (the theme's `blue` maps to the grey accent).
const statuses: StatusConfig[] = [
  { id: 'offered', label: 'Offered', fullLabel: 'Предложено', text: 'text-tagblue-600', dot: 'bg-tagblue-500', strip: 'bg-tagblue-500', soft: 'bg-tagblue-50', ring: 'ring-tagblue-300' },
  { id: 'recieved', label: 'Received', fullLabel: 'Получено', text: 'text-amber-600', dot: 'bg-amber-500', strip: 'bg-amber-400', soft: 'bg-amber-50', ring: 'ring-amber-300' },
  { id: 'responsed', label: 'Responsed', fullLabel: 'Ответ дан', text: 'text-violet-600', dot: 'bg-violet-500', strip: 'bg-violet-500', soft: 'bg-violet-50', ring: 'ring-violet-300' },
  { id: 'confirmed', label: 'Confirmed', fullLabel: 'Подтверждено', text: 'text-emerald-600', dot: 'bg-emerald-500', strip: 'bg-emerald-500', soft: 'bg-emerald-50', ring: 'ring-emerald-300' },
];

type CheckKey = 'check_paid' | 'check_suppliers_paid' | 'check_delivered' | 'check_archived' | 'check_marked';

// Visible progress marks on a card. («Корзина» is no longer shown: the trash
// view was removed, so that mark would only hide requests.)
const checkFields: { key: Exclude<CheckKey, 'check_archived' | 'check_marked'>; label: string }[] = [
  { key: 'check_paid', label: 'Оплата от клиента' },
  { key: 'check_suppliers_paid', label: 'Оплата поставщикам' },
  { key: 'check_delivered', label: 'Доставка' },
];

// Extra mark shown only on cards in the «Подтверждено» column.
const markedField = { key: 'check_marked' as const, label: 'Отметить детали заказа' };

// Small icons for the compact marks on CONFIRMED cards (name shows on hover).
const MARK_ICON: Record<Exclude<CheckKey, 'check_archived'>, typeof CreditCard> = {
  check_paid: CreditCard,
  check_suppliers_paid: Store,
  check_delivered: Truck,
  check_marked: Flag,
};

// App notification on the «Напомнить» date (Supabase job rt-push → push function, 9:00 Dubai, daily until moved):
// the text depends on where the request is.
const REMIND_TEXT: Record<string, string> = {
  recieved: 'дай обратную связь клиенту',
  offered: 'возьми обратную связь у клиента',
  cso: 'напомни клиенту оформить заказ',
  responsed: 'возьми обратную связь у клиента',
  confirmed: 'подтверди оплату от клиента',
};

// OFFERED column holds two kinds of requests, each with its own fixed colour:
//  - Offered — we offered it to the client;
//  - CSO — «Customer should order»: the client still has to place the order.
// CSO is stored as status 'cso' (no database change) and lives in the OFFERED column.
const OFFER_KINDS = [
  { id: 'offered' as const, label: 'Offered', title: 'Предложено клиенту', color: '#3b82f6', chip: 'bg-tagblue-50 text-tagblue-700 ring-tagblue-300' },
  { id: 'cso' as const, label: 'CSO', title: 'Customer should order — клиент должен заказать', color: '#f97316', chip: 'bg-orange-50 text-orange-700 ring-orange-300' },
];
// «B2B» view, like GSN. No database change: a B2B request is stored with is_gsn = true and
// this hidden mark at the end of its comment; the page strips it on load and puts it back on save.
const B2B_MARK = ' ⟦B2B⟧';
type ViewMode = 'all' | 'gsn' | 'b2b';
// Same idea for «Срок ответа», «Отказ» and the file count: hidden marks at the end of the
// comment ( ⟦due:2026-12-08⟧, ⟦lost:2026-12-05|Цена⟧, ⟦files:2⟧ ), so no database change is needed.
const MARK_RE = / ⟦(due|lost|files):([^⟧]*)⟧/g;
type RequestMeta = Pick<OrderRequest, 'b2b' | 'due' | 'lost' | 'files'>;
function fromDb(r: OrderRequest): OrderRequest {
  let c = r.comment ?? '';
  const b2b = c.includes(B2B_MARK);
  c = c.split(B2B_MARK).join('');
  let due: string | null = null, lost: OrderRequest['lost'] = null, files = 0;
  c = c.replace(MARK_RE, (_m, k: string, v: string) => {
    if (k === 'due') due = v;
    else if (k === 'lost') { const i = v.indexOf('|'); lost = { at: i < 0 ? v : v.slice(0, i), reason: i < 0 ? '' : v.slice(i + 1) }; }
    else files = Number(v) || 0;
    return '';
  });
  return { ...r, comment: c, b2b, due, lost, files };
}
const noBrackets = (s: string) => s.replace(/[⟦⟧|]/g, ' ').trim();
function toDbComment(comment: string, m: RequestMeta): string {
  return comment
    + (m.due ? ` ⟦due:${m.due}⟧` : '')
    + (m.files ? ` ⟦files:${m.files}⟧` : '')
    + (m.lost ? ` ⟦lost:${m.lost.at}|${noBrackets(m.lost.reason)}⟧` : '')
    + (m.b2b ? B2B_MARK : '');
}
const PAGE_ONLY = ['b2b', 'due', 'lost', 'files'] as const;

// Request files live in the existing public bucket, under requests/<request id>/.
const FILES_BUCKET = 'invoice-photos';
const LOST_REASONS = ['Цена выше, чем у других', 'Нет в наличии', 'Долгий срок поставки', 'Клиент не ответил', 'Клиент передумал'];

/** Local date as YYYY-MM-DD. */
function isoDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function addDays(n: number): string { const d = new Date(); d.setDate(d.getDate() + n); return isoDay(d); }
/** Whole days since a timestamp (local calendar days). */
function daysSince(value: string): number {
  const a = new Date(value); a.setHours(0, 0, 0, 0);
  const b = new Date(); b.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000));
}
const dayLabel = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'день' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'дня' : 'дней');
const shortDate = (iso: string) => iso.slice(8, 10) + '.' + iso.slice(5, 7);

/** Column a status belongs to (CSO lives in OFFERED). */
const columnOf = (s: RequestStatus): RequestStatus => (s === 'cso' ? 'offered' : s);

const colorOptions = [
  { color: '#5b8def', name: 'Синий' },
  { color: '#61b891', name: 'Зелёный' },
];

// Many requests carry the smeta number at the start of the comment
// ("7701 - Torch", "377301-Oil", "486201"). Split it off so it can be shown
// next to the client code; the rest stays as the comment.
function splitLeadingNumber(text: string): { number: string; rest: string } {
  const m = text.match(/^\s*(\d{3,}(?:\/\d+)?)(?:\s*[-–=:]\s*|\s+|$)([\s\S]*)$/);
  return m ? { number: m[1], rest: m[2].trim() } : { number: '', rest: text };
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
}

export default function RequestsPage({ owner, onOpenProforma, onCreateSmeta }: Props) {
  // Smeta number on a request that has no smeta yet.
  const [missingSmeta, setMissingSmeta] = useState<{ number: string; title: string; requestId: string } | null>(null);
  const key = `requests|${owner}`;
  const [requests, setRequests] = useState<OrderRequest[]>(() => keptOf<OrderRequest[]>(key) ?? []);
  // Font of the whole site (applied everywhere — see lib/siteFont.ts)
  const [siteFont, setSiteFont] = useState<string>(getSiteFont);
  useEffect(() => { applySiteFont(siteFont); }, [siteFont]);
  const [loading, setLoading] = useState(() => !keptOf(key));
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newComment, setNewComment] = useState('');
  const [newColor, setNewColor] = useState(''); // must be chosen when creating
  const [saving, setSaving] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [numberEditId, setNumberEditId] = useState<string | null>(null);
  const [colorPickerId, setColorPickerId] = useState<string | null>(null);
  const [createStatus, setCreateStatus] = useState<RequestStatus>('recieved');
  const [viewMode, setViewMode] = useState<ViewMode>('all');
  const [query, setQuery] = useState('');
  const [newDue, setNewDue] = useState('');
  // Filters (рядом с поиском)
  const [clientFilter, setClientFilter] = useState('');
  const [colorFilter, setColorFilter] = useState('');
  // «Срок ответа» editor on a card
  const [dueEditId, setDueEditId] = useState<string | null>(null);
  // «Отказ / потерян»: the request being marked, and the list of lost requests
  const [lostFor, setLostFor] = useState<OrderRequest | null>(null);
  const [lostReason, setLostReason] = useState('');
  const [lostOther, setLostOther] = useState('');
  const [showLost, setShowLost] = useState(false);
  // «Файлы» of one request
  const [filesFor, setFilesFor] = useState<OrderRequest | null>(null);
  const [fileList, setFileList] = useState<{ name: string; path: string; size: number; url?: string }[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Smeta numbers of linked proformas (request.proforma_id → number)
  const [proformaNumbers, setProformaNumbers] = useState<Record<string, string>>(() => keptOf<Record<string, string>>(`${key}|numbers`) ?? {});
  // Whether the DB already has requests.check_marked (migration 20261108120000)
  const [markedSupported, setMarkedSupported] = useState(false);
  // Until that column exists, «Отмечено» is kept in this browser (localStorage)
  // and moved into the database automatically once the column is added.
  const markedKey = `requests_marked_${owner}`;
  const [localMarked, setLocalMarked] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(markedKey) ?? '[]') as string[]); } catch { return new Set(); }
  });
  function saveLocalMarked(next: Set<string>) {
    setLocalMarked(next);
    try { localStorage.setItem(markedKey, JSON.stringify([...next])); } catch { /* storage unavailable */ }
  }
  function isMarked(r: OrderRequest): boolean {
    return markedSupported ? !!r.check_marked : localMarked.has(r.id);
  }

  useEffect(() => {
    supabase.from('requests').select('check_marked').limit(1)
      .then(({ error }) => setMarkedSupported(!error));
  }, []);

  // Column now exists: move marks saved in this browser into the database.
  useEffect(() => {
    if (!markedSupported || localMarked.size === 0) return;
    const ids = [...localMarked];
    void supabase.from('requests').update({ check_marked: true }).in('id', ids).eq('owner', owner)
      .then(({ error }) => {
        if (error) return;
        setRequests(cur => cur.map(r => ids.includes(r.id) ? { ...r, check_marked: true } : r));
        saveLocalMarked(new Set());
      });
  }, [markedSupported]);

  // GSN and B2B both live in the is_gsn rows; the B2B mark tells them apart.
  const isGsn = viewMode !== 'all';
  const isB2b = viewMode === 'b2b';
  const inView = (r: OrderRequest) => r.is_gsn === isGsn && (!isGsn || !!r.b2b === isB2b);

  async function loadRequests(): Promise<void> {
    setLoading(!keptOf(key));
    const k = keeper(key, ['requests']), numbers = keeper(`${key}|numbers`, ['requests', 'proformas']);
    const { data } = await supabase
      .from('requests')
      .select('*')
      .eq('owner', owner)
      .eq('archived', false) // all tabs at once: the tab counts need every request
      .order('sort_order')
      .order('created_at', { ascending: false })
      .limit(1000);
    if (!data && keptOf(key)) return; // no connection: what was seen stays
    if (!k.fresh()) return loadRequests(); // changed by the user meanwhile: this answer is old
    const list = ((data ?? []) as OrderRequest[]).map(fromDb);
    if (data) k.put(list);
    setRequests(list);
    setLoading(false);
    const focus = takeFocus('request');
    if (focus) setTimeout(() => {
      const el = document.getElementById(`req-card-${focus}`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      el.classList.add('ring-4', 'ring-amber-400');
      setTimeout(() => el.classList.remove('ring-4', 'ring-amber-400'), 4000);
    }, 250);
    const ids = [...new Set(((data ?? []) as OrderRequest[]).map(r => r.proforma_id).filter((v): v is string => !!v))];
    if (ids.length) {
      const { data: pf } = await supabase.from('proformas').select('id, number').in('id', ids);
      if (!pf) return;
      const by = Object.fromEntries((pf as { id: string; number: string }[]).map(p => [p.id, p.number]));
      numbers.put(by);
      setProformaNumbers(by);
    } else {
      setProformaNumbers({});
    }
  }

  useEffect(() => {
    void loadRequests();
  }, [owner]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent): void {
      const target = event.target as HTMLElement;
      if (target.closest('[data-menu-trigger]')) return; // the ⋯ button toggles itself
      if (menuRef.current && !menuRef.current.contains(target)) {
        setMenuId(null);
      }
    }
    // The menu floats over the page, so close it when anything scrolls or resizes
    function close(): void { setMenuId(null); }
    if (menuId) {
      document.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('scroll', close, true);
      window.addEventListener('resize', close);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [menuId]);

  async function updateRequest(id: string, values: Partial<OrderRequest>): Promise<string | null> {
    const req = requests.find(r => r.id === id);
    if (!req) return null;
    const merged = { ...req, ...values };
    const dbValues: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(values)) {
      if (k !== 'comment' && !(PAGE_ONLY as readonly string[]).includes(k)) dbValues[k] = v;
    }
    // The comment carries the hidden marks (B2B, срок, отказ, файлы): rebuild it when any of them changes.
    if ('comment' in values || PAGE_ONLY.some(k => k in values)) dbValues.comment = toDbComment(merged.comment ?? '', merged);
    const { error } = await supabase.from('requests').update(dbValues).eq('id', id).eq('owner', owner);
    if (error) return error.message;
    setRequests(current => current.map(request => request.id === id ? { ...request, ...values } : request));
    return null;
  }

  /**
   * «Переместить в NA / B2B» (or back to «Все»). NA and B2B hold only confirmed
   * orders, so a request moved there becomes CONFIRMED.
   */
  async function moveToView(request: OrderRequest, target: ViewMode): Promise<void> {
    const b2b = target === 'b2b';
    const values = {
      is_gsn: target !== 'all',
      status: target === 'all' ? request.status : ('confirmed' as RequestStatus),
    };
    const { error } = await supabase.from('requests')
      .update({ ...values, comment: toDbComment(request.comment ?? '', { ...request, b2b }) })
      .eq('id', request.id).eq('owner', owner);
    if (error) { alert('Не удалось переместить: ' + error.message); return; }
    setRequests(current => current.map(r => r.id === request.id ? { ...r, ...values, b2b } : r));
  }

  /**
   * Smeta number on a request → open that smeta / invoice. Works for linked requests
   * and for a number typed in later, as long as such a smeta exists.
   */
  async function openSmeta(request: OrderRequest, number: string): Promise<void> {
    if (!onOpenProforma) return;
    let found: { id: string; confirmed: boolean } | null = null;
    // A merged order may still be «В процессе»: read its own state.
    const target = async (id: string) => {
      const { data } = await supabase.from('proformas').select('id, confirmed').eq('id', id).maybeSingle();
      return (data as { id: string; confirmed: boolean } | null) ?? { id, confirmed: true };
    };
    if (request.proforma_id) {
      const { data } = await supabase.from('proformas').select('id, confirmed, trashed, merged_into')
        .eq('id', request.proforma_id).maybeSingle();
      const p = data as { id: string; confirmed: boolean; trashed: boolean; merged_into: string | null } | null;
      if (p && !p.trashed) found = p.merged_into ? await target(p.merged_into) : p;
    }
    if (!found && number) {
      const { data } = await supabase.from('proformas').select('id, confirmed, merged_into, created_at')
        .eq('owner', owner).eq('number', number.trim()).eq('trashed', false)
        .order('created_at', { ascending: false }).limit(5);
      const rows = (data ?? []) as { id: string; confirmed: boolean; merged_into: string | null }[];
      const p = rows.find(r => !r.merged_into) ?? rows[0];
      if (p) found = p.merged_into ? await target(p.merged_into) : p;
    }
    if (!found) { setMissingSmeta({ number: number.trim(), title: request.title, requestId: request.id }); return; }
    onOpenProforma(found);
  }

  async function moveRequest(id: string, status: RequestStatus): Promise<void> {
    await updateRequest(id, { status });
    setDraggedId(null);
    setDragOverId(null);
    setDragOverCol(null);
  }

  async function reorderWithinColumn(draggedId: string, targetId: string): Promise<void> {
    const dragged = requests.find(r => r.id === draggedId);
    const target = requests.find(r => r.id === targetId);
    if (!dragged || !target || columnOf(dragged.status) !== columnOf(target.status) || draggedId === targetId) return;

    const colRequests = requests.filter(r => columnOf(r.status) === columnOf(dragged.status)).sort((a, b) => a.sort_order - b.sort_order);
    const draggedIdx = colRequests.findIndex(r => r.id === draggedId);
    const targetIdx = colRequests.findIndex(r => r.id === targetId);
    if (draggedIdx === -1 || targetIdx === -1) return;

    const newOrder = [...colRequests];
    const [moved] = newOrder.splice(draggedIdx, 1);
    newOrder.splice(targetIdx, 0, moved);

    const updates = newOrder.map((r, i) => ({ id: r.id, sort_order: i }));
    const changed = updates.filter(u => {
      const orig = colRequests.find(r => r.id === u.id);
      return orig && orig.sort_order !== u.sort_order;
    });

    await Promise.all(changed.map(u =>
      supabase.from('requests').update({ sort_order: u.sort_order }).eq('id', u.id).eq('owner', owner)
    ));

    setRequests(current => current.map(r => {
      const u = updates.find(x => x.id === r.id);
      return u ? { ...r, sort_order: u.sort_order } : r;
    }));
    setDraggedId(null);
    setDragOverId(null);
    setDragOverCol(null);
  }

  // Deleting asks nothing; a toast offers «Вернуть» for a few seconds instead.
  const [undoRequest, setUndoRequest] = useState<OrderRequest | null>(null);
  useEffect(() => {
    if (!undoRequest) return;
    const t = setTimeout(() => setUndoRequest(null), 6000);
    return () => clearTimeout(t);
  }, [undoRequest]);

  async function deleteRequest(request: OrderRequest): Promise<void> {
    setRequests(current => current.filter(item => item.id !== request.id));
    setMenuId(null);
    setUndoRequest(request);
    await supabase.from('requests').delete().eq('id', request.id).eq('owner', owner);
  }

  async function restoreRequest(request: OrderRequest): Promise<void> {
    setUndoRequest(null);
    // check_marked may only exist on the page (no DB column yet) — don't send it then
    const { check_marked, b2b, due, lost, files, ...rest } = request;
    const row = { ...rest, comment: toDbComment(rest.comment ?? '', { b2b, due, lost, files }) };
    const { data, error: e } = await supabase.from('requests')
      .insert([markedSupported ? { ...row, check_marked: check_marked ?? false } : row]).select().maybeSingle();
    if (e || !data) return;
    const back = { ...fromDb(data as OrderRequest), check_marked };
    setRequests(current => current.some(r => r.id === back.id) ? current : [...current, back]);
  }

  async function toggleManualCheck(request: OrderRequest, key: CheckKey): Promise<void> {
    if (key === 'check_marked' && !markedSupported) {
      const next = new Set(localMarked);
      if (next.has(request.id)) next.delete(request.id); else next.add(request.id);
      saveLocalMarked(next);
      return;
    }
    await updateRequest(request.id, { [key]: !request[key] });
  }

  async function createRequest(): Promise<void> {
    const title = newTitle.trim();
    if (!title || !newColor || saving) return;
    setSaving(true);
    const { data, error } = await supabase.from('requests').insert({
      owner,
      title,
      comment: toDbComment(newComment.trim(), { b2b: isB2b, due: newDue || null }),
      status: createStatus,
      sort_order: 0,
      archived: false,
      is_gsn: isGsn,
      proforma_id: null,
      check_paid: false,
      check_suppliers_paid: false,
      check_delivered: false,
      check_archived: false,
      color: newColor,
    }).select('*').single();
    if (!error && data) {
      setRequests(current => [fromDb(data as OrderRequest), ...current]);
      setNewTitle('');
      setNewComment('');
      setNewDue('');
      setNewColor('');
      setShowCreate(false);
    } else {
      alert('Не удалось создать запрос: ' + (error?.message ?? 'нет ответа от базы. Проверьте интернет и попробуйте ещё раз.'));
    }
    setSaving(false);
  }

  // ── Файлы ──────────────────────────────────────────────────────────────
  const filesDir = (id: string) => `requests/${id}`;
  async function loadFiles(req: OrderRequest): Promise<number> {
    const { data, error } = await supabase.storage.from(FILES_BUCKET).list(filesDir(req.id), { limit: 100, sortBy: { column: 'created_at', order: 'desc' } });
    if (error) { setFileList([]); return 0; }
    const list = (data ?? []).filter(f => f.id).map(f => ({
      path: `${filesDir(req.id)}/${f.name}`,
      name: f.name.replace(/^\d+_/, ''),
      size: Number((f.metadata as { size?: number } | null)?.size ?? 0),
    }));
    const links = await mediaLinks(FILES_BUCKET, list.map(f => f.path)).catch(() => ({} as Record<string, string>));
    setFileList(list.map(f => ({ ...f, url: links[f.path] })));
    return list.length;
  }
  function openFiles(req: OrderRequest): void {
    setFilesFor(req); setFileList(null); setMenuId(null);
    void loadFiles(req).then(n => { if (n !== (req.files ?? 0)) void updateRequest(req.id, { files: n }); });
  }
  async function uploadFiles(list: FileList | null): Promise<void> {
    if (!filesFor || !list?.length) return;
    setUploading(true);
    let failed = '';
    for (const file of Array.from(list)) {
      const safe = file.name.normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_') || 'file';
      const { error } = await supabase.storage.from(FILES_BUCKET)
        .upload(`${filesDir(filesFor.id)}/${Date.now()}_${safe}`, file, { contentType: file.type || undefined });
      if (error) failed = error.message;
    }
    const n = await loadFiles(filesFor);
    await updateRequest(filesFor.id, { files: n });
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (failed) alert('Не удалось загрузить файл: ' + failed);
  }
  async function removeFile(path: string): Promise<void> {
    if (!filesFor) return;
    const { error } = await supabase.storage.from(FILES_BUCKET).remove([path]);
    if (error) { alert('Не удалось удалить файл: ' + error.message); return; }
    const n = await loadFiles(filesFor);
    await updateRequest(filesFor.id, { files: n });
  }

  // ── Отказ / потерян ───────────────────────────────────────────────────
  function askLost(req: OrderRequest): void {
    setMenuId(null); setLostFor(req); setLostReason(''); setLostOther('');
  }
  async function saveLost(): Promise<void> {
    if (!lostFor) return;
    const reason = (lostReason === 'other' ? lostOther : lostReason).trim();
    if (!reason) return;
    const err = await updateRequest(lostFor.id, { lost: { at: isoDay(), reason } });
    if (err) { alert('Не удалось сохранить: ' + err); return; }
    setLostFor(null);
  }
  async function restoreLost(req: OrderRequest): Promise<void> {
    const err = await updateRequest(req.id, { lost: null });
    if (err) alert('Не удалось вернуть: ' + err);
  }

  const visibleRequests = useMemo(() => {
    const q = query.trim().toLowerCase();
    return requests.filter(r =>
      inView(r) && !r.lost &&
      (!clientFilter || r.title.trim() === clientFilter) &&
      (!colorFilter || r.color === colorFilter) &&
      (!q || r.title.toLowerCase().includes(q) || (r.comment ?? '').toLowerCase().includes(q))
    );
  }, [requests, isGsn, isB2b, query, clientFilter, colorFilter]);
  // Clients for the filter: those with requests in this tab.
  const clientOptions = useMemo(
    () => [...new Set(requests.filter(r => inView(r) && !r.lost).map(r => r.title.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru')),
    [requests, isGsn, isB2b], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const lostRequests = useMemo(
    () => requests.filter(r => r.lost).sort((a, b) => (b.lost!.at).localeCompare(a.lost!.at)),
    [requests],
  ); // eslint-disable-line react-hooks/exhaustive-deps

  // Totals: all requests, and per tab (NA and B2B show only confirmed ones).
  const viewCount = {
    all: requests.filter(r => !r.is_gsn && !r.lost).length,
    gsn: requests.filter(r => r.is_gsn && !r.b2b && !r.lost && columnOf(r.status) === 'confirmed').length,
    b2b: requests.filter(r => r.is_gsn && !!r.b2b && !r.lost && columnOf(r.status) === 'confirmed').length,
  };
  // GSN and B2B show only confirmed orders.
  const columns = isGsn
    ? statuses.filter(s => s.id === 'confirmed')
    : statuses;

  function handleColumnDrop(statusId: RequestStatus): void {
    if (!draggedId) return;
    const dragged = requests.find(r => r.id === draggedId);
    if (dragged && columnOf(dragged.status) === statusId && dragOverId && dragOverId !== draggedId) {
      void reorderWithinColumn(draggedId, dragOverId);
    } else if (dragged && columnOf(dragged.status) === statusId) {
      // Dropped back into its own column (e.g. a CSO card into OFFERED): keep its kind.
      setDraggedId(null); setDragOverId(null); setDragOverCol(null);
    } else {
      void moveRequest(draggedId, statusId);
    }
  }

  const inputCls = 'w-full rounded-lg border border-zinc-200 px-3.5 py-2.5 text-sm bg-white outline-none transition-all focus:border-zinc-400 focus:ring-4 focus:ring-zinc-100 placeholder:text-zinc-400';

  return (
    <div className="rt-wall flex h-full min-h-0 flex-col bg-zinc-100/70">
      {missingSmeta && createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-zinc-900/30 p-4" onClick={() => setMissingSmeta(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600"><FileText size={18} /></div>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-zinc-900">{`Сметы ${missingSmeta.number} нет`}</h3>
                <p className="mt-1 text-[13px] text-zinc-500">
                  У запроса «{missingSmeta.title}» указан номер сметы {missingSmeta.number}, но такой сметы на сайте нет
                  (её ещё не создали, номер с опечаткой или смета удалена).
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setMissingSmeta(null)} className="rounded-lg px-4 py-2 text-[13px] font-medium text-zinc-500 hover:bg-zinc-100">Закрыть</button>
              {onCreateSmeta && (
                <button onClick={() => { const m = missingSmeta; setMissingSmeta(null); onCreateSmeta({ number: m.number, clientHint: m.title, requestId: m.requestId }); }}
                  className="flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-[13px] font-semibold text-white hover:bg-zinc-800">
                  <Plus size={14} />Создать смету {missingSmeta.number}
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
      {undoRequest && createPortal(
        <div className="fixed bottom-5 left-1/2 z-[200] flex -translate-x-1/2 items-center gap-3 rounded-xl bg-zinc-900 px-4 py-2.5 text-[13px] text-white shadow-xl">
          <span className="max-w-[60vw] truncate">Запрос «{undoRequest.title}» удалён</span>
          <button onClick={() => void restoreRequest(undoRequest)} className="font-semibold text-amber-300 hover:text-amber-200">Вернуть</button>
        </div>,
        document.body,
      )}
      {/* Toolbar: title, view switch, search, actions — one row */}
      <header className="shrink-0">
        <div className="flex flex-wrap items-center gap-3 px-6 pb-4 pt-6">
          <div className="mr-3 flex items-center">
            <div className="flex items-baseline gap-2">
              <h1 className="text-[26px] font-semibold leading-none tracking-[-0.025em] text-zinc-900">Запросы</h1>
              <span className="relative inline-flex items-center" title="Шрифт всего сайта">
                <span className="text-[11px] text-zinc-300 hover:text-zinc-500 select-none">Аа</span>
                <select value={siteFont} onChange={e => setSiteFont(e.target.value)} aria-label="Шрифт всего сайта"
                  className="absolute inset-0 opacity-0 cursor-pointer w-full">
                  {SITE_FONTS.map(f => <option key={f.name} value={f.name}>{f.label}</option>)}
                </select>
              </span>
            </div>
          </div>

          {/* Segmented: Все / NA */}
          <div className="flex items-center rounded-[10px] bg-black/[0.05] p-[3px]">
            {([
              { id: 'all' as const, label: 'Все', icon: <LayoutGrid size={14} strokeWidth={1.75} /> },
              { id: 'gsn' as const, label: 'NA', icon: <Globe size={14} strokeWidth={1.75} /> },
              { id: 'b2b' as const, label: 'B2B', icon: <Building2 size={14} strokeWidth={1.75} /> },
            ]).map(v => (
              <button key={v.id} onClick={() => setViewMode(v.id)}
                className={`flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[13px] transition-all ${
                  viewMode === v.id ? 'bg-white font-semibold text-zinc-900 shadow-[0_1px_3px_rgb(0_0_0_/_0.1),0_0_0_0.5px_rgb(0_0_0_/_0.04)]' : 'font-medium text-zinc-500 hover:text-zinc-800'
                }`}>
                {v.icon}{v.label}<span className="text-[11px] tabular-nums text-zinc-400">{viewCount[v.id]}</span>
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="relative flex-1 min-w-[180px] max-w-sm">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Поиск по названию или комментарию"
              className="w-full rounded-[10px] border border-transparent bg-black/[0.05] py-2 pl-9 pr-8 text-[13px] outline-none transition-all placeholder:text-zinc-500 focus:border-accent-500 focus:bg-white focus:ring-4 focus:ring-accent-500/15"
            />
            {query && (
              <button onClick={() => setQuery('')} title="Очистить поиск"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700">
                <X size={14} />
              </button>
            )}
          </div>

          {/* Filters: client and colour */}
          <div className="flex items-center gap-2">
            <select value={clientFilter} onChange={e => setClientFilter(e.target.value)} title="Фильтр по клиенту"
              className={`h-9 max-w-[170px] rounded-[10px] border px-2.5 text-[13px] outline-none transition-colors focus:border-accent-500 ${clientFilter ? 'border-accent-500 bg-white font-medium text-zinc-900' : 'border-transparent bg-black/[0.05] text-zinc-600'}`}>
              <option value="">Все клиенты</option>
              {clientOptions.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <div className="flex h-9 items-center gap-1.5 rounded-[10px] bg-black/[0.05] px-2.5" title="Фильтр по цвету">
              {colorOptions.map(c => (
                <button key={c.color} type="button" title={c.name} onClick={() => setColorFilter(f => (f === c.color ? '' : c.color))}
                  className={`h-4 w-4 rounded-full transition-all ${colorFilter === c.color ? 'ring-2 ring-zinc-800 ring-offset-1' : colorFilter ? 'opacity-30 hover:opacity-70' : 'ring-1 ring-black/5 hover:scale-110'}`}
                  style={{ backgroundColor: c.color }} />
              ))}
            </div>
            {(clientFilter || colorFilter) && (
              <button onClick={() => { setClientFilter(''); setColorFilter(''); }}
                className="flex items-center gap-1 text-[12.5px] font-medium text-zinc-500 hover:text-zinc-900">
                <X size={13} />Сбросить
              </button>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <button onClick={() => setShowLost(true)} title="Запросы с отказом и причины"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-black/[0.05] px-3.5 text-[13px] font-medium text-zinc-700 transition-colors hover:bg-black/[0.08] hover:text-zinc-900">
              <Ban size={15} strokeWidth={1.75} />Отказы
              {lostRequests.length > 0 && <span className="text-[12px] font-medium tabular-nums text-zinc-400">{lostRequests.length}</span>}
            </button>
            <button onClick={() => void loadRequests()} title="Обновить"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black/[0.05] text-zinc-600 transition-colors hover:bg-black/[0.08] hover:text-zinc-900">
              <RefreshCw size={15} strokeWidth={1.75} />
            </button>
            <button
              onClick={() => { setCreateStatus(isGsn ? 'confirmed' : 'recieved'); setShowCreate(true); }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent-600 px-4 text-[13px] font-medium text-white transition-colors hover:bg-accent-700"
            >
              <Plus size={15} strokeWidth={2.25} />
              Новый запрос
            </button>
          </div>
        </div>
      </header>

      {/* Board */}
      <main className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden px-6 pb-6 pt-1">
        {loading ? (
          <Bones className="" columns />
        ) : (
          <div
            className={`grid h-full gap-4 ${isGsn ? 'min-w-[320px] grid-cols-1 max-w-3xl mx-auto' : 'min-w-[1040px] grid-cols-4'}`}
          >
            {columns.map(status => {
              const columnRequests = visibleRequests
                .filter(request => columnOf(request.status) === status.id)
                .sort((a, b) => a.sort_order - b.sort_order);
              return (
                <KanbanColumn
                  key={status.id}
                  status={status}
                  requests={columnRequests}
                  draggedId={draggedId}
                  dragOverId={dragOverId}
                  dragOverCol={dragOverCol}
                  menuId={menuId}
                  menuRef={menuRef}
                  editId={editId}
                  numberEditId={numberEditId}
                  colorPickerId={colorPickerId}
                  dueEditId={dueEditId}
                  onSetDueEditId={setDueEditId}
                  onOpenFiles={openFiles}
                  onAskLost={askLost}
                  searching={!!query.trim()}
                  proformaNumbers={proformaNumbers}
                  onOpenSmeta={onOpenProforma ? (req, num) => void openSmeta(req, num) : undefined}
                  onCreateProforma={onCreateSmeta ? req => onCreateSmeta({ number: '', clientHint: req.title, requestId: req.id }) : undefined}
                  isMarked={isMarked}
                  onDragStart={setDraggedId}
                  onDragEnd={() => { setDraggedId(null); setDragOverId(null); setDragOverCol(null); }}
                  onDragOverCard={(id) => { setDragOverId(id); setDragOverCol(status.id); }}
                  onDragOverCol={() => setDragOverCol(status.id)}
                  onDropCol={() => handleColumnDrop(status.id)}
                  onSetMenuId={setMenuId}
                  onSetEditId={setEditId}
                  onSetNumberEditId={setNumberEditId}
                  onSetColorPickerId={setColorPickerId}
                  onUpdateRequest={updateRequest}
                  onToggleCheck={toggleManualCheck}
                  currentView={viewMode}
                  onMoveToView={(req, target) => void moveToView(req, target)}
                  onDeleteRequest={deleteRequest}
                  onAddNew={() => { setCreateStatus(status.id); setShowCreate(true); }}
                />
              );
            })}
          </div>
        )}
      </main>

      {/* Create modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/30 p-4 backdrop-blur-[2px]" onClick={() => setShowCreate(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl" onClick={event => event.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-zinc-100 px-6 pt-5 pb-4">
              <div>
                <h2 className="text-base font-semibold text-zinc-900">Новый запрос</h2>
                <p className="mt-0.5 text-[12.5px] text-zinc-500">Карточка появится в выбранной колонке</p>
              </div>
              <button onClick={() => setShowCreate(false)} title="Закрыть"
                className="-mr-2 -mt-1 rounded-lg p-2 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-4 px-6 py-5">
              <div>
                <label className="mb-2 block text-[12.5px] font-medium text-zinc-600">Статус</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {statuses.map(s => (
                    <button
                      key={s.id}
                      onClick={() => setCreateStatus(s.id)}
                      className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] transition-all ${
                        columnOf(createStatus) === s.id
                          ? `${s.soft} ${s.text} font-semibold ring-1 ${s.ring}`
                          : 'border border-zinc-200 bg-white font-medium text-zinc-600 hover:border-zinc-300'
                      }`}
                    >
                      <span className={`h-2 w-2 rounded-full ${s.dot}`} />
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                {columnOf(createStatus) === 'offered' && (
                  <div className="-mt-1 mb-4 flex gap-1.5">
                    {OFFER_KINDS.map(k => (
                      <button key={k.id} type="button" onClick={() => setCreateStatus(k.id)} title={k.title}
                        className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[13px] transition-all ${
                          createStatus === k.id ? `${k.chip} font-semibold ring-1` : 'border border-zinc-200 bg-white font-medium text-zinc-600 hover:border-zinc-300'
                        }`}>
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: k.color }} />{k.label}
                        {k.id === 'cso' && <span className="text-[11px] font-normal opacity-70">customer should order</span>}
                      </button>
                    ))}
                  </div>
                )}
                <label className="mb-2 block text-[12.5px] font-medium text-zinc-600">Цвет <span className="text-red-500">*</span>{!newColor && <span className="ml-1.5 font-normal text-zinc-400">— выберите цвет</span>}</label>
                <div className="flex flex-wrap gap-1.5">
                  {colorOptions.map(c => (
                    <button
                      key={c.color}
                      type="button"
                      onClick={() => setNewColor(c.color)}
                      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-all ${
                        newColor === c.color
                          ? 'bg-zinc-50 font-semibold text-zinc-900 ring-1 ring-zinc-800'
                          : 'border border-zinc-200 bg-white font-medium text-zinc-600 hover:border-zinc-300'
                      }`}
                    >
                      <span className="h-3 w-3 rounded-full ring-1 ring-black/5" style={{ backgroundColor: c.color }} />
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-zinc-600">Название</label>
                <input
                  autoFocus
                  value={newTitle}
                  onChange={event => setNewTitle(event.target.value)}
                  onKeyDown={event => { if (event.key === 'Enter') void createRequest(); }}
                  placeholder="Например, TJ-176"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-zinc-600">Комментарий</label>
                <textarea
                  value={newComment}
                  onChange={event => setNewComment(event.target.value)}
                  rows={3}
                  placeholder="Дополнительная информация…"
                  className={`${inputCls} resize-none`}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-zinc-600">Напомнить <span className="font-normal text-zinc-400">— необязательно</span></label>
                <div className="flex items-center gap-1.5">
                  {[{ l: '1 день', d: 1 }, { l: '3 дня', d: 3 }, { l: '7 дней', d: 7 }].map(o => (
                    <button key={o.l} type="button" onClick={() => setNewDue(addDays(o.d))}
                      className={`rounded-lg border px-2.5 py-2 text-[12.5px] font-medium transition-colors ${newDue === addDays(o.d) ? 'border-zinc-800 bg-zinc-50 text-zinc-900' : 'border-zinc-200 text-zinc-600 hover:border-zinc-300'}`}>{o.l}</button>
                  ))}
                  {newDue && <button type="button" onClick={() => setNewDue('')} title="Убрать срок" className="p-1 text-zinc-400 hover:text-zinc-700"><X size={14} /></button>}
                </div>
                <div className="mt-2 flex items-start gap-2">
                  <span className="pt-1.5 text-[12px] text-zinc-400">или дата:</span>
                  <DateButton value={newDue || null} onPick={setNewDue} />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-zinc-100 px-6 py-4">
              {(!newColor || !newTitle.trim()) && (
                <span className="mr-auto text-[12.5px] font-medium text-red-500">
                  {!newColor && !newTitle.trim() ? 'Выберите цвет и введите название' : !newColor ? 'Выберите цвет' : 'Введите название'}
                </span>
              )}
              <button onClick={() => setShowCreate(false)} className="rounded-lg border border-zinc-200 px-4 py-2 text-[13px] font-medium text-zinc-600 transition-colors hover:bg-zinc-50">
                Отмена
              </button>
              <button
                onClick={() => void createRequest()}
                disabled={!newTitle.trim() || !newColor || saving}
                title={!newColor ? 'Выберите цвет' : !newTitle.trim() ? 'Введите название' : undefined}
                className="rounded-lg bg-accent-600 px-5 py-2 text-[13px] font-medium text-white shadow-sm transition-all hover:bg-accent-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving ? 'Создание…' : 'Создать'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* «Отказ / потерян»: choose the reason */}
      {lostFor && createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-zinc-900/30 p-4" onClick={() => setLostFor(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="border-b border-zinc-100 px-5 pt-5 pb-4">
              <h2 className="text-base font-semibold text-zinc-900">Отказ / потерян</h2>
              <p className="mt-0.5 text-[12.5px] text-zinc-500">Запрос «{lostFor.title}» уйдёт с доски в «Отказы». Почему?</p>
            </div>
            <div className="space-y-1.5 px-5 py-4">
              {[...LOST_REASONS, 'other'].map(r => (
                <button key={r} type="button" onClick={() => setLostReason(r)}
                  className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13px] transition-colors ${lostReason === r ? 'border-zinc-800 bg-zinc-50 font-semibold text-zinc-900' : 'border-zinc-200 text-zinc-700 hover:border-zinc-300'}`}>
                  <span className={`h-3.5 w-3.5 shrink-0 rounded-full border ${lostReason === r ? 'border-[4px] border-zinc-800' : 'border-zinc-300'}`} />
                  {r === 'other' ? 'Другое' : tr(r)}
                </button>
              ))}
              {lostReason === 'other' && (
                <input autoFocus value={lostOther} onChange={e => setLostOther(e.target.value)} placeholder="Причина…"
                  onKeyDown={e => { if (e.key === 'Enter') void saveLost(); }} className={`${inputCls} py-2`} />
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-100 px-5 py-4">
              <button onClick={() => setLostFor(null)} className="rounded-lg border border-zinc-200 px-4 py-2 text-[13px] font-medium text-zinc-600 hover:bg-zinc-50">Отмена</button>
              <button onClick={() => void saveLost()} disabled={!lostReason || (lostReason === 'other' && !lostOther.trim())}
                className="rounded-lg bg-zinc-900 px-5 py-2 text-[13px] font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40">Отметить отказ</button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* «Отказы»: lost requests with reasons */}
      {showLost && createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-zinc-900/30 p-4" onClick={() => setShowLost(false)}>
          <div className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-zinc-100 px-5 pt-5 pb-4">
              <div>
                <h2 className="text-base font-semibold text-zinc-900">Отказы</h2>
                <p className="mt-0.5 text-[12.5px] text-zinc-500">Запросы, которые не стали заказами, и почему</p>
              </div>
              <button onClick={() => setShowLost(false)} title="Закрыть" className="-mr-2 -mt-1 rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><X size={16} /></button>
            </div>
            {lostRequests.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-b border-zinc-100 px-5 py-3">
                {Object.entries(lostRequests.reduce<Record<string, number>>((acc, r) => { const k = r.lost!.reason || 'Без причины'; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {}))
                  .sort((a, b) => b[1] - a[1])
                  .map(([reason, n]) => (
                    <span key={reason} className="rounded-full bg-zinc-100 px-2.5 py-1 text-[12px] text-zinc-600">{tr(reason)} <span className="font-semibold tabular-nums text-zinc-900">{n}</span></span>
                  ))}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              {lostRequests.length === 0 ? (
                <p className="py-10 text-center text-[13px] text-zinc-400">Отказов пока нет</p>
              ) : lostRequests.map(r => (
                <div key={r.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-zinc-50">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: r.color || '#d4d4d8' }} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13.5px] font-semibold text-zinc-900">{r.title}</span>
                      <span className="shrink-0 text-[11px] tabular-nums text-zinc-400">{shortDate(r.lost!.at)}</span>
                    </div>
                    <p className="truncate text-[12px] text-zinc-500">{tr(r.lost!.reason)}{r.comment ? ` · ${r.comment}` : ''}</p>
                  </div>
                  <button onClick={() => void restoreLost(r)} className="shrink-0 rounded-lg border border-zinc-200 px-2.5 py-1 text-[12px] font-medium text-zinc-600 hover:bg-white hover:text-zinc-900">Вернуть</button>
                </div>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* «Файлы» of a request */}
      {filesFor && createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-zinc-900/30 p-4" onClick={() => setFilesFor(null)}>
          <div className="flex max-h-[80vh] w-full max-w-md flex-col rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-zinc-100 px-5 pt-5 pb-4">
              <div>
                <h2 className="text-base font-semibold text-zinc-900">Файлы</h2>
                <p className="mt-0.5 text-[12.5px] text-zinc-500">Запрос «{filesFor.title}» — фото, PDF и другие файлы</p>
              </div>
              <button onClick={() => setFilesFor(null)} title="Закрыть" className="-mr-2 -mt-1 rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><X size={16} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              {fileList === null ? (
                <div className="flex justify-center py-8"><div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-700" /></div>
              ) : fileList.length === 0 ? (
                <p className="py-8 text-center text-[13px] text-zinc-400">Файлов пока нет</p>
              ) : fileList.map(f => (
                <div key={f.path} className="group/file flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-zinc-50">
                  <Paperclip size={14} className="shrink-0 text-zinc-400" />
                  <a href={f.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-[13px] text-zinc-800 hover:underline">{f.name}</a>
                  {f.size > 0 && <span className="shrink-0 text-[11px] tabular-nums text-zinc-400">{f.size >= 1048576 ? `${(f.size / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(f.size / 1024))} КБ`}</span>}
                  <a href={f.url} target="_blank" rel="noreferrer" title="Открыть" className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"><ExternalLink size={13} /></a>
                  <button onClick={() => void removeFile(f.path)} title="Удалить файл" className="rounded-md p-1 text-zinc-300 hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>
                </div>
              ))}
            </div>
            <div className="border-t border-zinc-100 px-5 py-4">
              <input ref={fileInputRef} type="file" multiple className="hidden" onChange={e => void uploadFiles(e.target.files)} />
              <button onClick={() => fileInputRef.current?.click()} disabled={uploading}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-zinc-300 py-2.5 text-[13px] font-medium text-zinc-600 transition-colors hover:border-zinc-400 hover:bg-zinc-50 hover:text-zinc-900 disabled:opacity-50">
                <Upload size={14} />{uploading ? 'Загрузка…' : 'Добавить файлы'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}


/* ---------- Kanban Column ---------- */

interface KanbanColumnProps {
  status: StatusConfig;
  requests: OrderRequest[];
  draggedId: string | null;
  dragOverId: string | null;
  dragOverCol: string | null;
  menuId: string | null;
  menuRef: React.RefObject<HTMLDivElement>;
  editId: string | null;
  numberEditId: string | null;
  colorPickerId: string | null;
  dueEditId: string | null;
  onSetDueEditId: (id: string | null) => void;
  onOpenFiles: (request: OrderRequest) => void;
  onAskLost: (request: OrderRequest) => void;
  searching: boolean;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onDragOverCard: (id: string) => void;
  onDragOverCol: () => void;
  onDropCol: () => void;
  onSetMenuId: (id: string | null) => void;
  onSetEditId: (id: string | null) => void;
  onSetNumberEditId: (id: string | null) => void;
  onSetColorPickerId: (id: string | null) => void;
  onUpdateRequest: (id: string, values: Partial<OrderRequest>) => unknown;
  onToggleCheck: (request: OrderRequest, key: CheckKey) => void;
  currentView: ViewMode;
  onMoveToView: (request: OrderRequest, target: ViewMode) => void;
  onDeleteRequest: (request: OrderRequest) => void;
  onAddNew: () => void;
  proformaNumbers: Record<string, string>;
  onOpenSmeta?: (request: OrderRequest, number: string) => void;
  /** «Создать проформу»: a new smeta in «Заказы», linked to this request. */
  onCreateProforma?: (request: OrderRequest) => void;
  isMarked: (request: OrderRequest) => boolean;
}

const menuItemCls = 'flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-[7px] text-[13px] text-zinc-800 hover:bg-accent-600 hover:text-white [&:hover_svg]:text-white disabled:cursor-not-allowed disabled:opacity-30';

function KanbanColumn({
  status, requests, draggedId, dragOverId, dragOverCol,
  menuId, menuRef, editId, numberEditId, colorPickerId, dueEditId, onSetDueEditId, onOpenFiles, onAskLost, searching,
  onDragStart, onDragEnd, onDragOverCard, onDragOverCol, onDropCol,
  onSetMenuId, onSetEditId, onSetNumberEditId, onSetColorPickerId,
  onUpdateRequest, onToggleCheck, currentView, onMoveToView,
  onDeleteRequest, onAddNew, proformaNumbers, isMarked, onOpenSmeta, onCreateProforma,
}: KanbanColumnProps) {
  const isActiveCol = dragOverCol === status.id && !!draggedId;
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  return (
    <section
      onDragOver={event => { event.preventDefault(); onDragOverCol(); }}
      onDrop={() => onDropCol()}
      className={`relative flex min-h-0 flex-col overflow-hidden rounded-[20px] bg-black/[0.035] transition-all ${
        isActiveCol ? `ring-2 ${status.ring}` : ''
      }`}
    >

      {/* Column header */}
      <div className="flex shrink-0 items-center justify-between px-4 pb-2.5 pt-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} />
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[14px] font-semibold tracking-[-0.01em] text-zinc-900">{status.label}</span>
            <span className="text-[13px] font-medium tabular-nums text-zinc-400">{requests.length}</span>
            {status.id === 'offered' && requests.some(r => r.status === 'cso') && (
              <span className="rounded-full bg-orange-50 px-1.5 py-px text-[10.5px] font-semibold tabular-nums text-orange-700" title="Customer should order">CSO {requests.filter(r => r.status === 'cso').length}</span>
            )}
          </div>
        </div>
        <button
          onClick={onAddNew}
          title={`Добавить в `}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-all hover:bg-black/[0.06] hover:text-zinc-800"
        >
          <Plus size={14} strokeWidth={2} />
        </button>
      </div>

      {/* Cards */}
      <div className={`min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 pb-2.5 pt-0.5 transition-colors ${isActiveCol ? status.soft : ''}`}>
        <div className="h-0.5" />
        {requests.map(request => {
          const isDragOver = dragOverId === request.id && !!draggedId && draggedId !== request.id;
          // Progress marks are shown only in the «Подтверждено» column
          const marks = status.id === 'confirmed' ? [...checkFields, markedField] : [];
          const markOn = (key: CheckKey) => key === 'check_marked' ? isMarked(request) : !!request[key];
          const linkedNumber = request.proforma_id ? (proformaNumbers[request.proforma_id] ?? '').trim() : '';
          const rawComment = (request.comment ?? '').trim();
          const parsed = splitLeadingNumber(rawComment);
          const smetaNumber = linkedNumber || parsed.number;
          const comment = parsed.number && (!linkedNumber || parsed.number === linkedNumber) ? parsed.rest : rawComment;
          // Smeta number typed via «Добавить номер сметы» is stored at the start of
          // the comment ("377301 - Oil"), the format existing requests already use.
          const saveNumber = (value: string) => {
            const num = value.trim();
            const rest = parsed.number ? parsed.rest : rawComment;
            const next = num ? (rest ? `${num} - ${rest}` : num) : rest;
            if (next !== rawComment) void onUpdateRequest(request.id, { comment: next });
          };
          // Card colour: the chosen colour in every column.
          // «Сколько дней висит» (not in CONFIRMED) and «Срок ответа»
          const age = status.id === 'confirmed' ? 0 : daysSince(request.created_at);
          const today = isoDay();
          const dueState = !request.due ? null : request.due < today ? 'over' : request.due === today ? 'today' : 'later';
          const dueActive = status.id !== 'confirmed' || !request.check_paid ? dueState : null;
          const remindText = REMIND_TEXT[request.status] ?? REMIND_TEXT[status.id] ?? '';
          const cardColor = request.color || '#d4d4d8';
          return (
            <article
              key={request.id}
              id={`req-card-${request.id}`}
              draggable
              onDragStart={() => onDragStart(request.id)}
              onDragEnd={onDragEnd}
              onDragOver={event => { event.preventDefault(); event.stopPropagation(); onDragOverCard(request.id); }}
              className={`group relative cursor-grab overflow-hidden rounded-[12px] border ${status.id === 'offered' && request.status === 'cso' ? 'bg-orange-50' : 'bg-white'} shadow-[0_1px_2px_rgb(0_0_0_/_0.06)] transition-all hover:shadow-[0_4px_14px_rgb(0_0_0_/_0.08)] active:cursor-grabbing ${
                draggedId === request.id ? 'opacity-40 scale-[0.97]' : ''
              } ${isDragOver ? `border-transparent ring-2 ${status.ring}` : dueActive === 'over' ? 'border-red-300 hover:border-red-400' : dueActive === 'today' ? 'border-amber-300 hover:border-amber-400' : 'border-transparent'}`}
            >
              {/* Card colour: a strip on the left (Offered / CSO is shown by the switch on the card) */}
              <span className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: cardColor }} />

              <div className="py-2.5 pl-3.5 pr-2">
                {/* Title row: title · date … delete · menu */}
                <div className="flex items-center gap-1.5">
                  <h3 className="min-w-0 truncate text-[14px] font-semibold leading-tight tracking-[-0.01em] text-zinc-900" title="Код клиента">{request.title}</h3>
                  {smetaNumber && (onOpenSmeta ? (
                    <button type="button" onClick={e => { e.stopPropagation(); onOpenSmeta(request, smetaNumber); }}
                      title={`Открыть смету ${smetaNumber}`}
                      className="shrink-0 rounded bg-zinc-100 px-1.5 py-px font-calibri text-[11.5px] font-medium tabular-nums text-zinc-600 underline decoration-dotted underline-offset-2 hover:bg-zinc-900 hover:text-white hover:no-underline">
                      {smetaNumber}
                    </button>
                  ) : (
                    <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-px font-calibri text-[11.5px] font-medium tabular-nums text-zinc-600" title="Номер сметы">{smetaNumber}</span>
                  ))}
                  <span className="shrink-0 text-[11px] tabular-nums text-zinc-400">{formatDate(request.created_at)}</span>
                  {age >= 1 && (
                    <span title={`Запрос висит ${age} ${dayLabel(age)}`}
                      className={`shrink-0 rounded px-1 py-px text-[10.5px] font-semibold tabular-nums ${age >= 7 ? 'bg-red-50 text-red-600' : age >= 3 ? 'bg-amber-50 text-amber-700' : 'text-zinc-400'}`}>
                      {age} дн.
                    </span>
                  )}
                  {status.id === 'offered' && (
                    <span className="flex shrink-0 overflow-hidden rounded-md ring-1 ring-zinc-200" onClick={e => e.stopPropagation()}>
                      {OFFER_KINDS.map(k => {
                        const on = (request.status === 'cso' ? 'cso' : 'offered') === k.id;
                        return (
                          <button key={k.id} type="button" title={k.title}
                            onClick={() => { if (!on) void onUpdateRequest(request.id, { status: k.id }); }}
                            className={`px-1.5 py-px text-[10.5px] font-semibold transition-colors ${on ? 'text-white' : 'bg-white text-zinc-400 hover:text-zinc-700'}`}
                            style={on ? { backgroundColor: k.color } : undefined}>
                            {k.label}
                          </button>
                        );
                      })}
                    </span>
                  )}
                  <div className="ml-auto flex shrink-0 items-center">
                    <button
                      onClick={() => { onSetMenuId(null); void onDeleteRequest(request); }}
                      title="Удалить запрос"
                      className="rounded-md p-1 text-zinc-300 opacity-0 transition-all hover:bg-red-50 hover:text-red-600 focus:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 size={14} />
                    </button>
                    <div className="relative">
                      <button
                        data-menu-trigger
                        onClick={event => {
                          if (menuId === request.id) { onSetMenuId(null); return; }
                          // Open the menu over the page (not inside the card/column, which clip it).
                          // Near the bottom of the screen it opens upwards.
                          const r = event.currentTarget.getBoundingClientRect();
                          const menuW = 208, menuH = 360, gap = 4;
                          const openUp = r.bottom + gap + menuH > window.innerHeight - 8;
                          setMenuPos({
                            top: openUp ? Math.max(8, r.top - gap - menuH) : r.bottom + gap,
                            left: Math.min(Math.max(8, r.right - menuW), window.innerWidth - menuW - 8),
                          });
                          onSetMenuId(request.id);
                        }}
                        title="Меню"
                        className={`rounded-md p-1 transition-colors ${menuId === request.id ? 'bg-zinc-100 text-zinc-800' : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800'}`}
                      >
                        <MoreHorizontal size={15} />
                      </button>
                      {menuId === request.id && menuPos && createPortal(
                        <div ref={menuRef} style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, width: 208 }}
                          className="z-[100] overflow-hidden rounded-[14px] border border-black/[0.06] bg-white/95 p-1 shadow-xl backdrop-blur-xl">
                          {smetaNumber && onOpenSmeta && (
                            <button onClick={() => { onSetMenuId(null); onOpenSmeta(request, smetaNumber); }} className={menuItemCls}>
                              <FileText size={14} className="text-zinc-400" />Открыть смету {smetaNumber}
                            </button>
                          )}
                          {!smetaNumber && onCreateProforma && (
                            <button onClick={() => { onSetMenuId(null); onCreateProforma(request); }} className={`${menuItemCls} font-medium !text-zinc-900`}>
                              <FilePlus2 size={14} className="text-zinc-500" />Создать проформу
                            </button>
                          )}
                          <button onClick={() => { onSetEditId(request.id); onSetMenuId(null); }} className={menuItemCls}>
                            <MessageSquare size={14} className="text-zinc-400" />Комментарий
                          </button>
                          {!linkedNumber && ( /* any column: add or change the smeta number */
                            <button onClick={() => { onSetNumberEditId(request.id); onSetMenuId(null); }} className={menuItemCls}>
                              <Hash size={14} className="text-zinc-400" />{smetaNumber ? 'Изменить номер сметы' : 'Добавить номер сметы'}
                            </button>
                          )}
                          <button onClick={() => { onSetColorPickerId(request.id); onSetMenuId(null); }} className={menuItemCls}>
                            <Palette size={14} className="text-zinc-400" />Цвет
                          </button>
                          <button onClick={() => { onSetDueEditId(request.id); onSetMenuId(null); }} className={menuItemCls}>
                            <CalendarClock size={14} className="text-zinc-400" />{request.due ? `Напомнить: ${shortDate(request.due)}` : 'Напомнить'}
                          </button>
                          <button onClick={() => onOpenFiles(request)} className={menuItemCls}>
                            <Paperclip size={14} className="text-zinc-400" />Файлы{request.files ? ` (${request.files})` : ''}
                          </button>
                          <div className="my-1 h-px bg-zinc-100" />
                          {/* Order is changed by dragging; the menu moves a request between Все / NA / B2B */}
                          {currentView !== 'gsn' && (
                            <button onClick={() => { onSetMenuId(null); onMoveToView(request, 'gsn'); }} className={menuItemCls}>
                              <Globe size={14} className="text-zinc-400" />Переместить в NA
                            </button>
                          )}
                          {currentView !== 'b2b' && (
                            <button onClick={() => { onSetMenuId(null); onMoveToView(request, 'b2b'); }} className={menuItemCls}>
                              <Building2 size={14} className="text-zinc-400" />Переместить в B2B
                            </button>
                          )}
                          {currentView !== 'all' && (
                            <button onClick={() => { onSetMenuId(null); onMoveToView(request, 'all'); }} className={menuItemCls}>
                              <LayoutGrid size={14} className="text-zinc-400" />Вернуть во «Все»
                            </button>
                          )}
                          <div className="my-1 h-px bg-zinc-100" />
                          <button onClick={() => onAskLost(request)} className={menuItemCls}>
                            <Ban size={14} className="text-zinc-400" />Отказ / потерян
                          </button>
                          <button onClick={() => { onSetMenuId(null); void onDeleteRequest(request); }} className="flex w-full items-center gap-2.5 px-3 py-2 text-[13px] text-red-600 hover:bg-red-50">
                            <Trash2 size={14} />Удалить запрос
                          </button>
                        </div>,
                        document.body,
                      )}
                    </div>
                  </div>
                </div>

                {(
                  <>
                    {/* Comment / editors */}
                    {numberEditId === request.id ? (
                      <div className="mt-1.5 flex items-center gap-1.5 pr-1">
                        <Hash size={13} className="shrink-0 text-zinc-400" />
                        <input
                          autoFocus
                          defaultValue={parsed.number}
                          inputMode="numeric"
                          placeholder="Номер сметы, напр. 377301"
                          onKeyDown={event => {
                            if (event.key === 'Enter') { saveNumber(event.currentTarget.value); onSetNumberEditId(null); }
                            if (event.key === 'Escape') onSetNumberEditId(null); // cancel, nothing saved
                          }}
                          onBlur={event => { saveNumber(event.currentTarget.value); onSetNumberEditId(null); }}
                          className="h-7 min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2 font-calibri text-[12.5px] outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-100"
                        />
                      </div>
                    ) : editId === request.id ? (
                      <textarea
                        autoFocus
                        defaultValue={request.comment ?? ''}
                        onBlur={event => { void onUpdateRequest(request.id, { comment: event.target.value }); onSetEditId(null); }}
                        rows={2}
                        placeholder="Комментарий…"
                        className="mt-1.5 w-full resize-none rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-[12px] outline-none focus:border-zinc-400 focus:bg-white"
                      />
                    ) : dueEditId === request.id ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pr-1">
                        <CalendarClock size={13} className="shrink-0 text-zinc-400" />
                        {[{ l: '1 день', d: 1 }, { l: '3 дня', d: 3 }, { l: '7 дней', d: 7 }].map(o => (
                          <button key={o.l} type="button" onClick={() => { void onUpdateRequest(request.id, { due: addDays(o.d) }); onSetDueEditId(null); }}
                            className={`rounded-md border px-1.5 py-0.5 text-[11.5px] font-medium ${request.due === addDays(o.d) ? 'border-zinc-800 text-zinc-900' : 'border-zinc-200 text-zinc-600 hover:border-zinc-300'}`}>{o.l}</button>
                        ))}
                        {request.due && <button type="button" onClick={() => { void onUpdateRequest(request.id, { due: null }); onSetDueEditId(null); }} className="text-[11.5px] font-medium text-zinc-400 hover:text-red-600">Убрать</button>}
                        <button type="button" onClick={() => onSetDueEditId(null)} className="ml-auto text-[11.5px] font-medium text-zinc-500 hover:text-zinc-800">Готово</button>
                        <div className="flex w-full items-start gap-1.5">
                          <span className="pt-1.5 text-[11.5px] text-zinc-400">или дата:</span>
                          <DateButton value={request.due} onPick={day => { void onUpdateRequest(request.id, { due: day }); onSetDueEditId(null); }} />
                        </div>
                        {remindText && <p className="w-full text-[11px] leading-snug text-zinc-400">Уведомление в 9:00 в этот день: «{remindText}»</p>}
                      </div>
                    ) : colorPickerId === request.id ? (
                      <div className="mt-1.5 flex items-center gap-1.5">
                        {colorOptions.map(c => (
                          <button
                            key={c.color}
                            onClick={() => { void onUpdateRequest(request.id, { color: c.color }); onSetColorPickerId(null); }}
                            title={c.name}
                            className={`h-4 w-4 rounded-full transition-transform hover:scale-110 ${request.color === c.color ? 'ring-2 ring-zinc-800 ring-offset-1' : 'ring-1 ring-black/5'}`}
                            style={{ backgroundColor: c.color }}
                          />
                        ))}
                        <button onClick={() => onSetColorPickerId(null)} className="ml-auto pr-1 text-[11.5px] font-medium text-zinc-500 hover:text-zinc-800">Готово</button>
                      </div>
                    ) : marks.length ? (
                      /* CONFIRMED: comment + compact icon marks on one line */
                      <div className="mt-1 flex items-center gap-1.5 pr-1">
                        <p className="min-w-0 flex-1 truncate text-[12px] leading-snug text-zinc-500">{comment}</p>
                        <div className="flex shrink-0 items-center gap-0.5">
                          {marks.map(field => {
                            const on = markOn(field.key);
                            const Icon = MARK_ICON[field.key];
                            return (
                              <button
                                key={field.key}
                                onClick={() => void onToggleCheck(request, field.key)}
                                aria-label={field.label}
                                aria-pressed={on}
                                className={`group/tip relative flex h-6 w-6 items-center justify-center rounded-md border transition-colors ${
                                  on
                                    ? 'border-emerald-300 bg-emerald-500 text-white'
                                    : 'border-zinc-200 bg-white text-zinc-300 hover:border-zinc-300 hover:text-zinc-600'
                                }`}
                              >
                                <Icon size={12} strokeWidth={2} />
                                <span role="tooltip" className="pointer-events-none absolute bottom-full right-0 z-40 mb-1.5 whitespace-nowrap rounded-md bg-zinc-900 px-2 py-1 text-[11.5px] font-medium text-white opacity-0 shadow-lg transition-opacity duration-100 group-hover/tip:opacity-100">
                                  {field.label}{on && <span className="ml-1 text-emerald-300">✓</span>}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      comment && <p className="mt-0.5 truncate pr-1 text-[12px] leading-snug text-zinc-500">{comment}</p>
                    )}
                    {((request.due && dueEditId !== request.id) || !!request.files) && (
                      <div className="mt-1 flex items-center gap-1.5">
                        {request.due && dueEditId !== request.id && (
                          <button type="button" onClick={() => onSetDueEditId(request.id)} title={`Уведомление: «${remindText}» — нажмите, чтобы изменить`}
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-px text-[11px] font-medium tabular-nums ${
                              !dueActive ? 'bg-zinc-100 text-zinc-500'
                              : dueState === 'over' ? 'bg-red-50 text-red-600'
                              : dueState === 'today' ? 'bg-amber-50 text-amber-700'
                              : 'bg-zinc-100 text-zinc-600'}`}>
                            <CalendarClock size={11} />
                            {dueActive && dueState === 'over' ? `Просрочено · ${shortDate(request.due)}` : dueActive && dueState === 'today' ? 'Напоминание сегодня' : `Напомнить ${shortDate(request.due)}`}
                          </button>
                        )}
                        {!!request.files && (
                          <button type="button" onClick={() => onOpenFiles(request)} title="Файлы запроса"
                            className="inline-flex items-center gap-1 rounded bg-zinc-100 px-1.5 py-px text-[11px] font-medium tabular-nums text-zinc-600 hover:bg-zinc-200">
                            <Paperclip size={11} />{request.files}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </article>
          );
        })}
        {!requests.length && (
          <div className="flex min-h-[140px] flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-white/60 text-center">
            <Inbox size={20} strokeWidth={1.75} className="mb-1.5 text-zinc-300" />
            <p className="text-[12px] font-medium text-zinc-400">{searching ? 'Ничего не найдено' : 'Перетащите сюда'}</p>
          </div>
        )}
      </div>
    </section>
  );
}
