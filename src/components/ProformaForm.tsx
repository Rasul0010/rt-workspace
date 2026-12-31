import { Fragment, useState, useEffect, useRef, useMemo } from 'react';
import { ArrowLeft, Plus, Trash2, Search, X, Check, FileSpreadsheet, FileText as FilePdf, CheckCircle2, CreditCard, Truck, ChevronDown, Filter, GripVertical, Pencil, Layers } from 'lucide-react';
import type * as XLSX from 'xlsx-js-style';
import SupplierInput from './SupplierInput';
import { downloadBlob } from '../lib/download';
import { parseExpenseLabels, serializeExpenseLabels, proformaZone, proformaDeliveryAddress, DELIVERY_ZONES, offerKey, DEFAULT_COST_LABEL, DEFAULT_DELIVERY_LABEL, DEFAULT_DELIVERY_DOC_LABEL, ORDER_TYPES, proformaOrderType, orderTypeLabel, type OrderType } from '../lib/expenseLabels';
import {
  supabase,
  type Proforma,
  type ProformaItem,
  type Product,
  type Currency,
  type DraftItem,
  type SupplierOffer,
  type Client,
  productPriceByCurrency,
  searchProducts,
  productBrandsFor,
  findProductByArticle,
  fetchProductsByIds,
} from '../lib/supabase';
import { takeNewSmeta } from '../lib/openProforma';
import { MessageCircle } from 'lucide-react';
import { openOrderChat, setOpenOrder } from '../lib/openOrder';
import { workOut } from '../lib/orderWork';
import type { DogAction } from '../lib/dogActions';
import { setOrderGroup } from '../lib/orderGroup';
import { splitOrder } from '../lib/mergeOrders';

const CURRENCIES: Currency[] = ['AED', 'USD', 'TJS'];
const TAX_RATE = 5;
let keyCounter = 0;
const nextKey = () => `item-${++keyCounter}`;

// Compact one-line hint under a field: last price / supplier (click = apply).
// One line per supplier in the Cost columns; equal heights keep them level across columns.
const OFFER_LINE = 'h-7 flex items-center gap-1';
const OFFER_BLOCK = 'mt-1.5 pt-1.5 border-t border-dashed border-red-200 space-y-1';
const LAST_HINT_CLS = 'mt-0.5 flex w-full items-center gap-1 rounded px-1 text-[10px] leading-[14px] opacity-80 hover:opacity-100 hover:bg-black/[0.03]';

interface Props {
  proforma?: Proforma;
  onBack: () => void;
  onSaved: () => void;
  onConfirmed?: () => void;
  /** Delete (to the trash) an order that is not confirmed yet. */
  onDelete?: () => void | Promise<void>;
  /** Open already editable (the user pressed «Изменить» before opening). */
  editable?: boolean;
  owner: string;
}

const emptyMeta = () => ({
  number: '',
  client: '',
  client_code: '',
  currency: 'AED' as Currency,
  discount_percent: 0,
  tax_percent: 0,
  notes: '',
  extra_delivery_cost: 0,
  extra_delivery_label: '',
  delivery_label: '' as string,
  extra_cost_on_invoice: true,
  extra_expenses: 0,
  deposit_amount: 0,
  delivery_location: '' as string,
  zone: '' as string,
  orderType: '' as OrderType | '',
  profit_hidden: false,
});

type ColId = 'article' | 'brand' | 'desc' | 'coo' | 'uom' | 'qty' | 'price' | 'total';

// Lines of the smeta: fields have no grey background — the text stands in the row;
// a field shows its frame on hover and turns white while typing.
const ROW_FIELDS_PLAIN = '[&_input]:bg-transparent [&_input]:border-transparent [&_select]:bg-transparent [&_select]:border-transparent [&_textarea]:bg-transparent [&_textarea]:border-transparent [&_input:hover]:border-gray-200 [&_select:hover]:border-gray-200 [&_textarea:hover]:border-gray-200 [&_input:focus]:bg-white [&_input:focus]:border-gray-300 [&_select:focus]:bg-white [&_textarea:focus]:bg-white';

export default function ProformaForm({ proforma, onBack, onSaved, onConfirmed, onDelete, editable, owner }: Props) {
  const [meta, setMeta] = useState(proforma ? {
    number: proforma.number,
    client: proforma.client,
    client_code: proforma.client_code ?? '',
    currency: proforma.currency,
    discount_percent: proforma.discount_percent,
    tax_percent: proforma.tax_percent,
    notes: proforma.notes,
    extra_delivery_cost: proforma.extra_delivery_cost ?? 0,
    extra_delivery_label: parseExpenseLabels(proforma.extra_delivery_label).cost,
    delivery_label: parseExpenseLabels(proforma.extra_delivery_label).delivery,
    extra_cost_on_invoice: proforma.extra_cost_on_invoice ?? true,
    extra_expenses: proforma.extra_expenses ?? 0,
    deposit_amount: proforma.deposit_amount ?? 0,
    // «Delivery location» is filled on the invoice; the smeta only edits «Местоположение» (zone).
    delivery_location: proformaDeliveryAddress(proforma),
    zone: proformaZone(proforma),
    orderType: proformaOrderType(proforma),
    profit_hidden: proforma.profit_hidden ?? false,
  } : emptyMeta());

  const [discountMode, setDiscountMode] = useState<'percent' | 'fixed'>(() => proforma?.discount_mode ?? 'percent');
  const [discountFixed, setDiscountFixed] = useState(proforma?.discount_fixed ?? 0);
  // A new order starts with the tax on; a saved one keeps its own setting.
  const [taxEnabled, setTaxEnabled] = useState(() => proforma ? proforma.tax_percent > 0 : true);
  const [confirmed, setConfirmed] = useState(() => proforma?.confirmed ?? false);
  const [confirming, setConfirming] = useState(false);
  const [deleteAsk, setDeleteAsk] = useState(false);
  // «Разъединить»: an order made by «Объединить» goes back to its source orders
  const [splitAsk, setSplitAsk] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [splitError, setSplitError] = useState('');
  // A new order starts in AED (already chosen); another currency is one click away.
  const [currencyPicked, setCurrencyPicked] = useState(true);
  const [triedSave, setTriedSave] = useState(false);
  // An opened order is read-only; «Изменить» unlocks it. A new one is editable at once.
  const [locked, setLocked] = useState(() => !!proforma && !editable);
  const [deleting, setDeleting] = useState(false);

  const [items, setItems] = useState<DraftItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [clientQuery, setClientQuery] = useState('');
  const [showClientPicker, setShowClientPicker] = useState(false);
  const [query, setQuery] = useState('');
  // Optional brand filter in the product search («1GR» → pick a brand)
  const [searchBrand, setSearchBrand] = useState('');
  const [searchBrands, setSearchBrands] = useState<{ brand: string; count: number }[]>([]);
  const [brandListOpen, setBrandListOpen] = useState(false);
  const [brandQuery, setBrandQuery] = useState('');
  const articleLookupTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [showSearch, setShowSearch] = useState(false);
  const [duplicateWarn, setDuplicateWarn] = useState<Product | null>(null);

  const DEFAULT_COL_ORDER: ColId[] = ['coo', 'brand', 'article', 'desc', 'uom', 'qty', 'price', 'total'];
  const [colOrder, setColOrder] = useState<ColId[]>(() => {
    try {
      const saved = localStorage.getItem('smeta_col_order');
      if (saved) {
        const order = JSON.parse(saved) as ColId[];
        // One-time switch: Brand goes before Part Number (later drags are kept)
        if (!localStorage.getItem('smeta_col_brand_first')) {
          const a = order.indexOf('article'), b = order.indexOf('brand');
          if (a >= 0 && b > a) { order[a] = 'brand'; order[b] = 'article'; }
          localStorage.setItem('smeta_col_order', JSON.stringify(order));
          localStorage.setItem('smeta_col_brand_first', '1');
        }
        // One-time switch: COO goes right before Brand (later drags are kept)
        if (!localStorage.getItem('smeta_col_coo_first')) {
          const c = order.indexOf('coo');
          if (c >= 0) { order.splice(c, 1); const b = order.indexOf('brand'); order.splice(b >= 0 ? b : 0, 0, 'coo'); }
          localStorage.setItem('smeta_col_order', JSON.stringify(order));
          localStorage.setItem('smeta_col_coo_first', '1');
        }
        return order;
      }
    } catch {}
    return DEFAULT_COL_ORDER;
  });
  const isAssistant = owner === 'assistant';
  const [showCost, setShowCost] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [focusedItemKey, setFocusedItemKey] = useState<string | null>(null);
  const [lastPriceInfo, setLastPriceInfo] = useState<{ article: string; price: number; proformaNumber: string; date: string } | null>(null);
  const leaveEditorRef = useRef<() => Promise<void>>(async () => {});
  const insertedIdsRef = useRef<Map<string, string>>(new Map());
  // Rows of this smeta as they were when the editor opened. Save deletes only rows
  // from this set that the user removed — never rows added meanwhile on another
  // device or tab (a stale editor used to wipe them out).
  const loadedIdsRef = useRef<Set<string>>(new Set());
  const [itemsReady, setItemsReady] = useState(false);
  // As saved last: the smeta stays open after «Сохранить», and the other suppliers' prices are read from here.
  const savedLabel = useRef<string | null>(proforma?.extra_delivery_label ?? null);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [rowDragIdx, setRowDragIdx] = useState<number | null>(null);
  const [rowOverIdx, setRowOverIdx] = useState<number | null>(null);
  const [colDragIdx, setColDragIdx] = useState<number | null>(null);
  const [colOverIdx, setColOverIdx] = useState<number | null>(null);

  const searchRef = useRef<HTMLDivElement>(null);
  const isNew = !proforma;

  // Request this new smeta was created from («Создать смету» on a request), if any.
  const fromRequestRef = useRef<string | null>(null);
  useEffect(() => {
    loadClients();
    if (proforma) { loadItems(proforma.id); return; }
    // Opened by «Создать смету» on a request: use its smeta number and client.
    const pre = takeNewSmeta();
    if (!pre) { generateNumber(); return; }
    fromRequestRef.current = pre.requestId ?? null;
    if (pre.number) setMeta(m => ({ ...m, number: pre.number })); else generateNumber();
    if (pre.clientHint) void findClientForRequest(pre.clientHint).then(c => {
      if (c) setMeta(m => ({ ...m, client_code: c.code, client: c.name }));
    });
  }, []);

  /** Request titles are client codes («TJ-154», «NUG (TJ-54)», «ATOL»): find that client. */
  async function findClientForRequest(title: string): Promise<{ code: string; name: string } | null> {
    const t = title.trim();
    const candidates = [...new Set([t, t.split(/[\s(]/)[0], (t.match(/\(([^)]+)\)/) ?? [])[1] ?? ''].map(s => s.trim()).filter(Boolean))];
    for (const code of candidates) {
      const { data } = await supabase.from('clients').select('code, name').eq('owner', owner).ilike('code', code).limit(1);
      const c = (data ?? [])[0] as { code: string; name: string } | undefined;
      if (c) return c;
    }
    return null;
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (locked && e.key !== 'Escape') return; // read-only until «Изменить»
      if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
        e.preventDefault();
        setShowSearch(s => !s);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault();
        setShowSearch(true);
      }
      if (e.shiftKey && e.key === 'L') {
        e.preventDefault();
        setLastPriceInfo(null);
        const item = focusedItemKey ? items.find(i => i._key === focusedItemKey) : null;
        if (item?.article && meta.client_code) lookupLastPrice(item.article, meta.client_code);
        return;
      }
      if (e.key === 'Escape') {
        if (lastPriceInfo) { setLastPriceInfo(null); return; }
        if (showSearch && brandListOpen) { setBrandListOpen(false); return; }
        if (showSearch) { setShowSearch(false); return; }
        if (showClientPicker) { setShowClientPicker(false); return; }
        // Escape never leaves the editor: unsaved rows would be lost by accident.
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSearch, brandListOpen, showClientPicker, focusedItemKey, items, meta.client_code, lastPriceInfo, locked]);

  // Product search runs on the server: only the matching rows are loaded.
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      void searchProducts({ q: query.trim(), brands: searchBrand ? [searchBrand] : [], sort: 'article' }, 0, 49, false).then(res => { if (alive && res) setProducts(res.rows); });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [query, searchBrand]);

  // Brands to choose from: those of the products that match what is typed.
  useEffect(() => {
    if (!showSearch) return;
    let alive = true;
    const t = setTimeout(() => {
      void productBrandsFor(query.trim()).then(list => { if (alive) setSearchBrands(list); });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [query, showSearch]);

  // A new search starts without a brand.
  useEffect(() => { if (!showSearch) { setSearchBrand(''); setBrandListOpen(false); setBrandQuery(''); } }, [showSearch]);

  async function loadClients() {
    const { data } = await supabase.from('clients').select('*').eq('owner', owner).order('name').limit(1000);
    if (data) setClients(data as Client[]);
  }

  async function loadItems(id: string) {
    const storedOffers = parseExpenseLabels(savedLabel.current).offers ?? {};
    const { data } = await supabase.from('proforma_items').select('*').eq('proforma_id', id).eq('owner', owner).order('sort_order');
    if (data) { loadedIdsRef.current = new Set((data as ProformaItem[]).map(i => i.id)); setItemsReady(true); }
    if (data) setItems((data as ProformaItem[]).map(i => ({
      ...i,
      _key: nextKey(),
      purchase_price: i.purchase_price ?? 0,
      supplier: i.supplier ?? '',
      supplier_payment: i.supplier_payment ?? 0,
      purchase_tax_enabled: i.purchase_tax_enabled ?? false,
      supplier_paid: i.supplier_paid ?? false,
      supplier_discount_percent: i.supplier_discount_percent ?? 0,
      supplier_discount_fixed: i.supplier_discount_fixed ?? 0,
      supplier_discount_mode: (i.supplier_discount_mode as 'percent' | 'fixed') ?? 'percent',
      supplier_offers: [],
    })).map((it, idx) => ({ ...it, supplier_offers: storedOffers[offerKey(it.article, idx)] ?? [] })));
  }

  // ── Last sale / purchase price per article — for THIS client only ──
  // Each client has their own prices, so we look only at this client's most
  // recent confirmed, not-trashed smetas/invoices (by client code) that contain
  // the same article. The smeta being edited is excluded. The last PURCHASE is
  // taken only from invoices that are also archived (payment is not required).
  type LastPrice = { price: number; currency: string; number: string; date: string; supplier?: string };
  // Hidden by default (also on a new smeta); shown only after pressing «Последняя цена».
  const [showLastPrices, setShowLastPrices] = useState(false);
  const [lastPrices, setLastPrices] = useState<Record<string, { sale?: LastPrice; purchase?: LastPrice }>>({});
  const articlesKey = useMemo(
    () => [...new Set(items.map(i => i.article.trim()).filter(Boolean))].sort().join('\u0001'),
    [items],
  );
  const lastPricesClient = meta.client_code.trim();
  const needLastPrices = showLastPrices;

  useEffect(() => {
    if (!needLastPrices) return;
    if (!articlesKey || !lastPricesClient) { setLastPrices({}); return; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      type Pf = { id: string; number: string; currency: string; confirmed_at: string | null; created_at: string; paid: boolean; archived: boolean };
      const { data: pfs } = await supabase
        .from('proformas')
        .select('id, number, currency, confirmed_at, created_at, paid, archived')
        .eq('owner', owner)
        .eq('client_code', lastPricesClient)
        .eq('confirmed', true)
        .eq('trashed', false)
        .limit(1000);
      const pfById = new Map(((pfs ?? []) as Pf[]).filter(p => p.id !== proforma?.id).map(p => [p.id, p]));
      if (!pfById.size) { if (!cancelled) setLastPrices({}); return; }

      const articles = articlesKey.split('\u0001');
      const variants = [...new Set(articles.flatMap(a => [a, a.toUpperCase(), a.toLowerCase()]))];
      const { data: rows } = await supabase
        .from('proforma_items')
        .select('article, unit_price, purchase_price, supplier, proforma_id')
        .in('proforma_id', [...pfById.keys()])
        .in('article', variants)
        .limit(5000);
      const when = (p: Pf) => p.confirmed_at ?? p.created_at;
      const sorted = ((rows ?? []) as { article: string; unit_price: number; purchase_price: number | null; supplier: string | null; proforma_id: string }[])
        .filter(r => pfById.has(r.proforma_id))
        .sort((a, b) => when(pfById.get(b.proforma_id)!).localeCompare(when(pfById.get(a.proforma_id)!)));
      const result: Record<string, { sale?: LastPrice; purchase?: LastPrice }> = {};
      for (const r of sorted) {
        const key = r.article.trim().toLowerCase();
        const p = pfById.get(r.proforma_id)!;
        const info = (price: number): LastPrice => ({
          price, currency: p.currency, number: p.number,
          date: new Date(when(p)).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' }),
        });
        const entry = (result[key] ??= {});
        if (!entry.sale && r.unit_price > 0) entry.sale = info(r.unit_price);
        // A purchase counts once the smeta was confirmed into an invoice and moved to the archive
        // (a smeta that was only created, or deleted, is not a real purchase).
        if (!entry.purchase && p.archived && (r.purchase_price ?? 0) > 0) entry.purchase = { ...info(r.purchase_price as number), supplier: (r.supplier ?? '').trim() };
      }
      if (!cancelled) setLastPrices(result);
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [articlesKey, needLastPrices, lastPricesClient, owner, proforma?.id]);

  async function lookupLastPrice(article: string, clientCode: string) {
    const { data: proformaRows } = await supabase
      .from('proformas')
      .select('id, number, confirmed_at')
      .eq('owner', owner)
      .eq('client_code', clientCode)
      .eq('confirmed', true)
      .order('confirmed_at', { ascending: false })
      .limit(50);
    if (!proformaRows || proformaRows.length === 0) return;
    const ids = (proformaRows as { id: string; number: string; confirmed_at: string }[]).map(p => p.id);
    const { data: itemRows } = await supabase
      .from('proforma_items')
      .select('unit_price, proforma_id')
      .in('proforma_id', ids)
      .ilike('article', article)
      .order('proforma_id')
      .limit(50);
    if (!itemRows || itemRows.length === 0) return;
    const typed = itemRows as { unit_price: number; proforma_id: string }[];
    for (const p of proformaRows as { id: string; number: string; confirmed_at: string }[]) {
      const found = typed.find(i => i.proforma_id === p.id);
      if (found) {
        setLastPriceInfo({
          article,
          price: found.unit_price,
          proformaNumber: p.number,
          date: new Date(p.confirmed_at).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }),
        });
        return;
      }
    }
  }

  async function exportSupplierExcel(supplierName: string) {
    const XLSX = await import('xlsx-js-style');
    try {
    const supplierItems = items.filter(i => (i.supplier ?? '').trim() === supplierName);
    const hasTax = supplierItems.some(i => i.purchase_tax_enabled);

    const thin = { style: 'thin', color: { rgb: 'D1D5DB' } };
    const allThin = { top: thin, bottom: thin, left: thin, right: thin };
    const thickBottom = { top: thin, bottom: { style: 'medium', color: { rgb: '9CA3AF' } }, left: thin, right: thin };
    const baseFont = { name: 'Arial', sz: 10 };
    const boldFont = { ...baseFont, bold: true };

    const cell = (v: string | number, s: object): XLSX.CellObject => ({ v, t: typeof v === 'number' ? 'n' : 's', s });
    const hdr = (v: string) => cell(v, { font: { ...boldFont, sz: 9, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '374151' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true }, border: allThin });
    const dc = (v: string | number, align: 'left'|'center'|'right' = 'left', extra: object = {}) =>
      cell(v, { font: baseFont, alignment: { horizontal: align, vertical: 'center', wrapText: true }, border: allThin, ...extra });
    const articleFont = { name: 'Calibri', sz: 10, bold: true, color: { rgb: '111827' } };
    const ac = (v: string) => cell(v, { font: articleFont, alignment: { horizontal: 'center', vertical: 'center' }, border: allThin });

    const NUM = '#,##0.00';
    const aoa: (XLSX.CellObject | null)[][] = [];
    const rowH: { hpt: number }[] = [];
    let r = 0;

    // 8 columns: #, Part Number, Brand, COO, Description, Qty, Unit Price, Amount
    const COLS = 8;

    // Title block
    aoa.push([cell(`Supplier: ${supplierName}`, { font: { name: 'Arial', bold: true, sz: 14 }, alignment: { horizontal: 'left', vertical: 'center' } }), ...Array(COLS - 1).fill(null)]);
    rowH[r++] = { hpt: 26 };
    aoa.push([cell(`Proforma No. ${meta.number}`, { font: { name: 'Arial', sz: 10, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' } }), ...Array(COLS - 1).fill(null)]);
    rowH[r++] = { hpt: 16 };
    const totalQty = supplierItems.reduce((s, i) => s + i.quantity, 0);
    aoa.push([cell(`Total Orders: ${supplierItems.length}`, { font: { name: 'Arial', sz: 10, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' } }), ...Array(COLS - 1).fill(null)]);
    rowH[r++] = { hpt: 16 };
    aoa.push([cell(`Total Purchase Qty: ${totalQty}`, { font: { name: 'Arial', sz: 10, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' } }), ...Array(COLS - 1).fill(null)]);
    rowH[r++] = { hpt: 16 };
    aoa.push(Array(COLS).fill(null)); rowH[r++] = { hpt: 8 };

    aoa.push(['#', 'Part Number', 'Brand', 'COO', 'Description', 'Qty', 'Unit Price', 'Amount'].map(hdr));
    rowH[r++] = { hpt: 22 };

    let subtotal = 0;
    supplierItems.forEach((item, idx) => {
      const price = item.purchase_price;
      const rawSum = item.quantity * price;
      const sDiscMode = item.supplier_discount_mode ?? 'percent';
      const discSum = sDiscMode === 'percent'
        ? rawSum * (1 - (item.supplier_discount_percent ?? 0) / 100)
        : Math.max(0, rawSum - (idx === 0 ? (item.supplier_discount_fixed ?? 0) : 0));
      subtotal += discSum;
      aoa.push([
        dc(idx + 1, 'center'),
        ac(item.article || ''),
        dc(item.brand || '', 'center'),
        dc(item.origin || '', 'center'),
        dc(item.description || ''),
        dc(item.quantity, 'center'),
        dc(price, 'right', { numFmt: NUM }),
        dc(discSum, 'right', { numFmt: NUM }),
      ]);
      rowH[r++] = { hpt: 18 };
    });

    // Spacer
    aoa.push(Array(COLS).fill(null)); rowH[r++] = { hpt: 8 };

    const labelStyle = (color: string) => ({
      font: { ...boldFont, color: { rgb: color } },
      alignment: { horizontal: 'right', vertical: 'center' },
      border: thickBottom,
    });
    const valueStyle = (color: string, bg?: string) => ({
      font: { ...boldFont, sz: 11, color: { rgb: color } },
      alignment: { horizontal: 'right', vertical: 'center' },
      numFmt: NUM,
      border: thickBottom,
      ...(bg ? { fill: { fgColor: { rgb: bg } } } : {}),
    });

    // Total Qty row: shows total quantity in the Qty column (5) with a label in column 6
    const qtyRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
    qtyRow[5] = cell(totalQty, { font: { ...boldFont, sz: 11, color: { rgb: '111827' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: thickBottom });
    qtyRow[6] = cell('Total Qty:', labelStyle('374151'));
    aoa.push(qtyRow); rowH[r++] = { hpt: 20 };

    if (hasTax) {
      const taxableSum = supplierItems.reduce((s, i, idx) => {
        if (!i.purchase_tax_enabled) return s;
        const raw = i.quantity * i.purchase_price;
        const sDiscMode = i.supplier_discount_mode ?? 'percent';
        const disc = sDiscMode === 'percent'
          ? raw * (1 - (i.supplier_discount_percent ?? 0) / 100)
          : Math.max(0, raw - (idx === 0 ? (i.supplier_discount_fixed ?? 0) : 0));
        return s + disc;
      }, 0);
      const taxAmt = taxableSum * (TAX_RATE / 100);
      const totalWithTax = subtotal + taxAmt + (meta.extra_expenses ?? 0);

      const r1: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      r1[6] = cell('Subtotal:', labelStyle('374151'));
      r1[7] = cell(subtotal, { ...valueStyle('111827'), numFmt: NUM } as object);
      aoa.push(r1); rowH[r++] = { hpt: 20 };

      const r2: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      r2[6] = cell(`VAT ${TAX_RATE}%:`, labelStyle('DC2626'));
      r2[7] = cell(taxAmt, { ...valueStyle('DC2626', 'FEF2F2'), numFmt: NUM } as object);
      aoa.push(r2); rowH[r++] = { hpt: 20 };

      if ((meta.extra_expenses ?? 0) > 0) {
        const re: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
        re[6] = cell('Delivery:', labelStyle('374151'));
        re[7] = cell(meta.extra_expenses, { ...valueStyle('111827'), numFmt: NUM } as object);
        aoa.push(re); rowH[r++] = { hpt: 20 };
      }

      const r3: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      r3[6] = cell('Total incl. VAT:', { font: { ...boldFont, sz: 11, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: 'DC2626' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin });
      r3[7] = cell(totalWithTax, { font: { ...boldFont, sz: 12, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: 'DC2626' } }, alignment: { horizontal: 'right', vertical: 'center' }, numFmt: NUM, border: allThin } as object);
      aoa.push(r3); rowH[r++] = { hpt: 24 };
    } else {
      const rt: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      rt[6] = cell('Total:', { font: { ...boldFont, sz: 11, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '374151' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin });
      rt[7] = cell(subtotal, { font: { ...boldFont, sz: 12, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '374151' } }, alignment: { horizontal: 'right', vertical: 'center' }, numFmt: NUM, border: allThin } as object);
      aoa.push(rt); rowH[r++] = { hpt: 24 };
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa as XLSX.CellObject[][]);
    ws['!cols'] = [{ wch: 5 }, { wch: 16 }, { wch: 14 }, { wch: 8 }, { wch: 36 }, { wch: 8 }, { wch: 14 }, { wch: 16 }];
    ws['!rows'] = rowH;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, supplierName.slice(0, 31));
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    downloadBlob(new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${meta.number}_${supplierName}.xlsx`);
    } catch (err) { console.error('Excel export failed:', err); alert('Ошибка экспорта Excel: ' + (err instanceof Error ? err.message : String(err))); }
  }

  async function generateNumber() {
    // Fallback if no client selected — use old PRO- format
    const year = new Date().getFullYear();
    const month = String(new Date().getMonth() + 1).padStart(2, '0');
    const { data } = await supabase.from('proformas').select('number').eq('trashed', false).like('number', `PRO-${year}${month}-%`);
    const prefix = `PRO-${year}${month}-`;
    let maxN = 0;
    for (const p of (data ?? [])) {
      const n = p as { number: string };
      if (n.number.startsWith(prefix)) {
        const num = parseInt(n.number.slice(prefix.length));
        if (!isNaN(num) && num > maxN) maxN = num;
      }
    }
    setMeta(m => ({ ...m, number: `${prefix}${String(maxN + 1).padStart(3, '0')}` }));
  }

  async function generateNumberFromClient(clientCode: string) {
    const { data: client } = await supabase.from('clients').select('phones').eq('code', clientCode).maybeSingle();
    if (!client) return;
    const digits = ((client as { phones: string }).phones || '').replace(/\D/g, '');
    if (digits.length < 2) return;
    const prefix = digits.slice(-2);

    const { data: existing } = await supabase
      .from('proformas')
      .select('number')
      .eq('trashed', false)
      .like('number', `${prefix}%`);

    let maxN = 0;
    for (const p of (existing ?? [])) {
      const num = (p as { number: string }).number;
      if (/^\d{4}$/.test(num) && num.startsWith(prefix)) {
        maxN = Math.max(maxN, parseInt(num.slice(2)));
      }
    }

    const next = `${prefix}${String(maxN + 1).padStart(2, '0')}`;
    setMeta(m => ({ ...m, number: next }));
  }

  // No auto-save: changes are written only by «Сохранить» / «Создать» (or «Подтвердить»).
  // «Назад» just leaves: unsaved changes are discarded.
  async function leaveEditor() {
    onBack();
  }

  function itemId(item: DraftItem): string | undefined {
    return (item as DraftItem & { id?: string }).id || insertedIdsRef.current.get(item._key);
  }
  leaveEditorRef.current = leaveEditor;

  // «Не сохранено» marker next to «Сохранить»
  const snapshot = JSON.stringify([meta, discountMode, discountFixed, taxEnabled, items.map(({ _key, ...rest }) => { void _key; return rest; })]);
  useEffect(() => {
    if (itemsReady && baseline === null) setBaseline(snapshot);
  }, [itemsReady, baseline, snapshot]);
  const dirty = isNew ? items.length > 0 : baseline !== null && snapshot !== baseline;
  useEffect(() => (proforma ? setOpenOrder({ id: proforma.id, client: proforma.client_code ?? '', number: proforma.number ?? '', archived: proforma.archived, confirmed, dirty, apply: locked || !itemsReady || saving ? undefined : a => dogEdit.current(a) }) : undefined), [proforma, confirmed, dirty, locked, itemsReady, saving]);
  // Джорджик's changes go into the open form like typed ones; «Сохранить» stays with the user.
  const dogEdit = useRef<(a: DogAction) => Promise<string>>(async () => '');
  dogEdit.current = async a => {
    const { said, edits, adds } = await workOut(a, meta.currency, items.map(i => ({ key: i._key, article: i.article ?? '', brand: i.brand ?? '', quantity: Number(i.quantity) || 0, unit_price: i.unit_price ?? 0, purchase_price: i.purchase_price ?? 0, supplier: i.supplier ?? '', offers: i.supplier_offers ?? [] })), owner);
    setItems(prev => [
      ...prev.map(i => { const w = edits.get(i._key); return w ? { ...i, quantity: w.quantity, unit_price: w.unit_price, purchase_price: w.purchase_price, supplier: w.supplier, supplier_offers: w.offers } : i; }),
      ...adds.map((n, k): DraftItem => ({ ...n, _key: nextKey(), sort_order: prev.length + k, purchase_tax: 0, supplier_offers: [] })),
    ]);
    return said;
  };

  const subtotal = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  const totalQty = items.reduce((s, i) => s + i.quantity, 0);
  const discountAmt = discountMode === 'percent'
    ? subtotal * meta.discount_percent / 100
    : (discountFixed ?? 0);
  const afterDiscount = subtotal - discountAmt;
  const taxAmt = afterDiscount * (taxEnabled ? TAX_RATE : 0) / 100;
  const extraExpenses = meta.extra_expenses ?? 0;
  const extraDelivery = meta.extra_delivery_cost ?? 0;
  const costLabel = meta.extra_delivery_label.trim() || DEFAULT_COST_LABEL;
  const deliveryLabel = meta.delivery_label.trim() || DEFAULT_DELIVERY_LABEL;
  const deliveryDocLabel = meta.delivery_label.trim() || DEFAULT_DELIVERY_DOC_LABEL;
  const total = afterDiscount + taxAmt + extraExpenses;

  const purchaseSubtotal = items.reduce((s, i) => s + i.quantity * i.purchase_price, 0);
  // Purchase of all lines after supplier discounts: without VAT, and the VAT on top
  const purchase = items.reduce((acc, i, idx) => {
    const base = i.quantity * i.purchase_price;
    const discMode = i.supplier_discount_mode ?? 'percent';
    const hasPreviousSupplierItem = items.slice(0, idx).some(previous => (previous.supplier ?? '').trim() === (i.supplier ?? '').trim());
    const discBase = discMode === 'percent'
      ? base * (1 - (i.supplier_discount_percent ?? 0) / 100)
      : Math.max(0, base - (hasPreviousSupplierItem ? 0 : (i.supplier_discount_fixed ?? 0)));
    const vat = i.purchase_tax_enabled ? discBase * 0.05 : 0;
    acc.net += discBase;
    acc.vat += vat;
    if (!(i.supplier ?? '').trim()) acc.noSupplier += discBase + vat;
    return acc;
  }, { net: 0, vat: 0, noSupplier: 0 });
  const purchaseGoods = purchase.net + purchase.vat;
  const purchaseTotal = purchaseGoods + extraDelivery;
  const profitBeforeExtraDelivery = total - (purchaseTotal - extraDelivery);
  const profit = profitBeforeExtraDelivery - extraDelivery;

  const supplierData = items.reduce((acc, i, idx) => {
    const name = (i.supplier ?? '').trim();
    if (!name) return acc;
    const base = i.quantity * i.purchase_price;
    const discMode = i.supplier_discount_mode ?? 'percent';
    const hasPreviousSupplierItem = items.slice(0, idx).some(previous => (previous.supplier ?? '').trim() === name);
    const discBase = discMode === 'percent'
      ? base * (1 - (i.supplier_discount_percent ?? 0) / 100)
      : Math.max(0, base - (hasPreviousSupplierItem ? 0 : (i.supplier_discount_fixed ?? 0)));
    const cost = discBase * (i.purchase_tax_enabled ? 1.05 : 1);
    if (!acc[name]) acc[name] = { total: 0, paid: true, payment: 0, taxAll: true, taxSome: false, count: 0, discMode: 'percent', discPct: 0, discFixed: 0 };
    acc[name].total += cost;
    acc[name].paid = acc[name].paid && (i.supplier_paid ?? false);
    acc[name].payment += i.supplier_payment ?? 0;
    acc[name].taxAll = acc[name].taxAll && (i.purchase_tax_enabled ?? false);
    acc[name].taxSome = acc[name].taxSome || (i.purchase_tax_enabled ?? false);
    acc[name].count += 1;
    // Track discount mode/values for this supplier (first item sets, uniform assumed)
    if (acc[name].count === 1) {
      acc[name].discMode = discMode;
      acc[name].discPct = i.supplier_discount_percent ?? 0;
      acc[name].discFixed = i.supplier_discount_fixed ?? 0;
    }
    return acc;
  }, {} as Record<string, { total: number; paid: boolean; payment: number; taxAll: boolean; taxSome: boolean; count: number; discMode: 'percent' | 'fixed'; discPct: number; discFixed: number }>);

  // Additional (not chosen) quotes, summed per supplier — shown under «Поставщики»
  const offerSummary = Object.values(items.reduce((acc, i) => {
    (i.supplier_offers ?? []).forEach(o => {
      const name = o.supplier.trim();
      if (!name || !(o.price > 0)) return;
      const k = name.toLowerCase();
      const cur = acc[k] ?? { name, total: 0, count: 0 };
      cur.total += i.quantity * o.price * (i.purchase_tax_enabled ? 1.05 : 1);
      cur.count += 1;
      acc[k] = cur;
    });
    return acc;
  }, {} as Record<string, { name: string; total: number; count: number }>)).sort((x, y) => x.total - y.total);

  const supplierTotals = Object.fromEntries(Object.entries(supplierData).map(([k, v]) => [k, v.total]));

  function toggleSupplierPaid(name: string) {
    const allPaid = supplierData[name]?.paid ?? false;
    setItems(prev => prev.map(i =>
      (i.supplier ?? '').trim() === name ? { ...i, supplier_paid: !allPaid } : i
    ));
  }

  function toggleSupplierTax(name: string) {
    const allTax = supplierData[name]?.taxAll ?? false;
    setItems(prev => prev.map(i =>
      (i.supplier ?? '').trim() === name ? { ...i, purchase_tax_enabled: !allTax } : i
    ));
  }

  function addProduct(p: Product, allowDuplicate = false) {
    const existingIdx = items.findIndex(i => i.article.trim().toLowerCase() === p.article.trim().toLowerCase());
    if (existingIdx >= 0 && !allowDuplicate) {
      setDuplicateWarn(p);
      return;
    }
    const price = productPriceByCurrency(p, meta.currency);
    setItems(prev => [...prev, {
      _key: nextKey(),
      id: '',
      proforma_id: proforma?.id ?? '',
      product_id: p.id,
      brand: p.brand,
      article: p.article,
      description: p.description,
      origin: p.origin,
      uom: p.uom,
      quantity: 1,
      unit_price: price,
      sort_order: prev.length,
      purchase_price: 0,
      supplier: '',
      supplier_payment: 0,
      purchase_tax: 0,
      purchase_tax_enabled: false,
      supplier_paid: false,
      supplier_discount_percent: 0,
      supplier_discount_fixed: 0,
      supplier_discount_mode: 'percent',
      supplier_offers: [],
    }]);
    setShowSearch(false);
    setQuery('');
  }

  function addBlank() {
    setItems(prev => [...prev, {
      _key: nextKey(),
      id: '',
      proforma_id: proforma?.id ?? '',
      product_id: null,
      brand: '',
      article: '',
      description: '',
      origin: '',
      uom: 'PCS',
      quantity: 1,
      unit_price: 0,
      sort_order: prev.length,
      purchase_price: 0,
      supplier: '',
      supplier_payment: 0,
      purchase_tax: 0,
      purchase_tax_enabled: false,
      supplier_paid: false,
      supplier_discount_percent: 0,
      supplier_discount_fixed: 0,
      supplier_discount_mode: 'percent',
      supplier_offers: [],
    }]);
    setShowSearch(false);
  }

  // ── Several supplier prices per line ──
  // The chosen supplier stays in supplier / purchase_price (all totals use it);
  // the other quotes are kept in supplier_offers and saved with the smeta
  // (proformas.extra_delivery_label JSON — no DB change needed).
  /** Extra supplier quotes of every line, stored with the smeta (see expenseLabels.ts). */
  function offersByLine() {
    const map: Record<string, SupplierOffer[]> = {};
    items.forEach((i, idx) => {
      const list = (i.supplier_offers ?? []).filter(o => o.supplier.trim() || o.price > 0);
      if (list.length) map[offerKey(i.article, idx)] = list;
    });
    return map;
  }
  function setOffers(key: string, fn: (offers: SupplierOffer[]) => SupplierOffer[]) {
    setItems(prev => prev.map(i => i._key === key ? { ...i, supplier_offers: fn([...(i.supplier_offers ?? [])]) } : i));
  }
  /** Make quote #oi the chosen one; the current choice goes back into the list. */
  function pickOffer(key: string, oi: number) {
    setItems(prev => prev.map(i => {
      if (i._key !== key) return i;
      const offers = [...(i.supplier_offers ?? [])];
      const chosen = offers[oi];
      if (!chosen) return i;
      offers[oi] = { supplier: i.supplier ?? '', price: i.purchase_price };
      return { ...i, supplier: chosen.supplier, purchase_price: chosen.price, supplier_offers: offers.filter(o => o.supplier.trim() || o.price > 0) };
    }));
  }

  function updateItem(key: string, patch: Partial<DraftItem>) {
    setItems(prev => prev.map(item => (item._key === key ? { ...item, ...patch } : item)));
    if (patch.article === undefined) return;
    // Typed article: look it up on the server (debounced) and fill brand, description and price.
    const typed = patch.article.trim();
    const isDuplicate = !!typed && items.some(i => i._key !== key && i.article.trim().toLowerCase() === typed.toLowerCase());
    clearTimeout(articleLookupTimers.current[key]);
    if (!typed) return;
    articleLookupTimers.current[key] = setTimeout(() => {
      void findProductByArticle(typed).then(matched => {
        if (!matched) return;
        if (isDuplicate) setDuplicateWarn(matched);
        setItems(prev => prev.map(item => {
          if (item._key !== key || item.article.trim().toLowerCase() !== typed.toLowerCase()) return item;
          return {
            ...item,
            brand: matched.brand,
            description: matched.description,
            origin: matched.origin,
            uom: matched.uom,
            unit_price: productPriceByCurrency(matched, meta.currency),
          };
        }));
      });
    }, 300);
  }

  function removeItem(key: string) {
    setItems(prev => prev.filter(item => item._key !== key));
  }

  async function handleCurrencyChange(c: Currency) {
    setMeta(m => ({ ...m, currency: c }));
    const linked = await fetchProductsByIds(items.map(i => i.product_id ?? '').filter(Boolean));
    const byId = new Map(linked.map(p => [p.id, p]));
    setItems(prev =>
      prev.map(item => {
        const p = item.product_id ? byId.get(item.product_id) : undefined;
        if (!p) return item;
        return { ...item, unit_price: productPriceByCurrency(p, c) };
      })
    );
  }

  async function save() {
    // A new order needs client, location, order type and currency before it can be saved.
    if (isNew && missingRequired.length) {
      setTriedSave(true);
      setError('Заполните обязательные поля: ' + missingRequired.join(', '));
      return;
    }
    if (!meta.number.trim()) {
      setError('Заполните номер заказа');
      return;
    }
    // Lines of an existing smeta not loaded yet: saving would write an empty total.
    if (proforma && !itemsReady) {
      setError('Строки заказа ещё загружаются, попробуйте через секунду');
      return;
    }
    setSaving(true);
    setError('');
    // Check for duplicate number
    const { data: duplicates, error: duplicateError } = await supabase
      .from('proformas').select('id').eq('number', meta.number.trim()).eq('trashed', false).limit(1);
    if (duplicateError) {
      setError('Не удалось проверить номер заказа. Попробуйте ещё раз.');
      setSaving(false);
      return;
    }
    const existingNum = (duplicates ?? [])[0] as { id: string } | undefined;
    if (existingNum && (!proforma || existingNum.id !== proforma.id)) {
      setError(`Смета с номером «${meta.number.trim()}» уже существует`);
      setSaving(false);
      return;
    }
    const effectiveDiscountPct = discountMode === 'percent' ? meta.discount_percent : 0;
    const effectiveDiscountFixed = discountMode === 'fixed' ? discountFixed : 0;
    const effectiveTaxPct = taxEnabled ? TAX_RATE : 0;
    const sub = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const discAmt = discountMode === 'percent' ? sub * effectiveDiscountPct / 100 : effectiveDiscountFixed;
    const afterDisc = sub - discAmt;
    const taxAmtCalc = afterDisc * effectiveTaxPct / 100;
    const totalCalc = afterDisc + taxAmtCalc + (meta.extra_expenses ?? 0);

    const proformaPayload = {
      number: meta.number,
      client: meta.client,
      client_code: meta.client_code,
      currency: meta.currency,
      discount_percent: effectiveDiscountPct,
      discount_mode: discountMode,
      discount_fixed: effectiveDiscountFixed,
      tax_percent: effectiveTaxPct,
      purchase_tax_global: items.every(i => i.purchase_tax_enabled),
      notes: meta.notes,
      extra_delivery_cost: meta.extra_delivery_cost,
      extra_delivery_label: serializeExpenseLabels({ cost: meta.extra_delivery_label, delivery: meta.delivery_label, offers: offersByLine(), zone: meta.zone, orderType: meta.orderType }, savedLabel.current),
      extra_cost_on_invoice: true,
      extra_expenses: meta.extra_expenses,
      deposit_amount: meta.deposit_amount,
      delivery_location: meta.delivery_location,
      profit_hidden: meta.profit_hidden,
      total_amount: totalCalc,
    };

    let proformaId = proforma?.id;
    if (proforma) {
      await supabase.from('proformas').update({
        ...proformaPayload,
        updated_at: new Date().toISOString(),
      }).eq('id', proforma.id);
      savedLabel.current = proformaPayload.extra_delivery_label;
    } else {
      const { data, error: insertError } = await supabase.from('proformas').insert([{
        ...proformaPayload,
        confirmed: false,
        paid: false,
        delivered: false,
        archived: false,
        trashed: false,
        owner,
      }]).select().maybeSingle();
      if (insertError || !data) {
        setError('Ошибка создания заказа');
        setSaving(false);
        return;
      }
      proformaId = (data as Proforma).id;

      const requestTitle = meta.client_code || meta.number;
      if (fromRequestRef.current) {
        // Created from a request («Создать смету»): link that request instead of adding a second one.
        await supabase.from('requests').update({ proforma_id: proformaId }).eq('id', fromRequestRef.current).eq('owner', owner);
      } else await supabase.from('requests').insert([{
        title: requestTitle,
        comment: meta.client_code ? meta.number : '',
        status: 'recieved',
        sort_order: 0,
        owner,
        proforma_id: proformaId,
        archived: false,
        check_paid: false,
        check_suppliers_paid: false,
        check_delivered: false,
        check_archived: false,
        color: '#5b8def',
      }]);
    }

    if (proformaId) {
      const existingIds = items.map(itemId).filter((id): id is string => !!id);
      if (proforma) {
        const toDelete = [...loadedIdsRef.current].filter(id => !existingIds.includes(id));
        if (toDelete.length > 0) {
          await supabase.from('proforma_items').delete().in('id', toDelete);
        }
      }

      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const itemPayload = {
          article: item.article,
          brand: item.brand,
          description: item.description,
          origin: item.origin,
          uom: item.uom,
          quantity: item.quantity,
          unit_price: item.unit_price,
          sort_order: idx,
          purchase_price: item.purchase_price,
          supplier: item.supplier,
          supplier_payment: item.supplier_payment,
          purchase_tax_enabled: item.purchase_tax_enabled,
          supplier_paid: item.supplier_paid,
          supplier_discount_percent: item.supplier_discount_percent ?? 0,
          supplier_discount_fixed: item.supplier_discount_fixed ?? 0,
          supplier_discount_mode: item.supplier_discount_mode ?? 'percent',
          product_id: item.product_id,
        };
        const existingId = itemId(item);
        if (existingId) {
          await supabase.from('proforma_items').update(itemPayload).eq('id', existingId);
        } else {
          await supabase.from('proforma_items').insert([{ ...itemPayload, proforma_id: proformaId, owner }]);
        }
      }
    }

    // Order type decides the tab: NA / B2B Order → its request goes to NA / B2B in «Запросы»,
    // Cash Order → back to «Все». Only when the type was changed.
    if (proformaId && meta.orderType && meta.orderType !== proformaOrderType(proforma)) {
      const target = meta.orderType === 'na' ? 'gsn' : meta.orderType === 'b2b' ? 'b2b' : 'all';
      const err = await setOrderGroup(owner, { id: proformaId, number: meta.number.trim(), client_code: meta.client_code.trim() }, target);
      if (err) alert('Заказ сохранён, но запрос не перемещён: ' + err);
    }

    // An existing smeta stays open after «Сохранить»: back to read mode, so «Подтвердить» shows again.
    if (proforma && proformaId && !editable && !confirmed) {
      await loadItems(proformaId);
      setBaseline(null);
      setLocked(true);
      setSaving(false);
      return;
    }
    setSaving(false);
    onSaved();
  }

  async function confirmProforma() {
    if (!proforma?.id) { await save(); return; }
    // Lines not loaded yet: the total would be counted as an empty smeta.
    if (!itemsReady) { setError('Строки заказа ещё загружаются, попробуйте через секунду'); return; }
    setConfirming(true);
    const effectiveDiscountPct = discountMode === 'percent' ? meta.discount_percent : 0;
    const effectiveDiscountFixed = discountMode === 'fixed' ? discountFixed : 0;
    const effectiveTaxPct = taxEnabled ? TAX_RATE : 0;
    const sub = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const discAmt = discountMode === 'percent' ? sub * effectiveDiscountPct / 100 : effectiveDiscountFixed;
    const afterDisc = sub - discAmt;
    const taxAmtCalc = afterDisc * effectiveTaxPct / 100;
    const totalCalc = afterDisc + taxAmtCalc + (meta.extra_expenses ?? 0);

    const { error: confirmError } = await supabase.from('proformas').update({
      number: meta.number,
      client: meta.client,
      client_code: meta.client_code,
      currency: meta.currency,
      discount_percent: effectiveDiscountPct,
      discount_mode: discountMode,
      discount_fixed: effectiveDiscountFixed,
      tax_percent: effectiveTaxPct,
      purchase_tax_global: items.every(i => i.purchase_tax_enabled),
      notes: meta.notes,
      extra_delivery_cost: meta.extra_delivery_cost,
      extra_delivery_label: serializeExpenseLabels({ cost: meta.extra_delivery_label, delivery: meta.delivery_label, offers: offersByLine(), zone: meta.zone, orderType: meta.orderType }, savedLabel.current),
      extra_cost_on_invoice: true,
      extra_expenses: meta.extra_expenses,
      deposit_amount: meta.deposit_amount,
      delivery_location: meta.delivery_location,
      profit_hidden: meta.profit_hidden,
      total_amount: totalCalc,
      confirmed: true,
      confirmed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq('id', proforma.id);
    if (confirmError) {
      setError('Не удалось подтвердить заказ. Попробуйте ещё раз.');
      setConfirming(false);
      return;
    }

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const itemPayload = {
        article: item.article, brand: item.brand, description: item.description,
        origin: item.origin, uom: item.uom, quantity: item.quantity,
        unit_price: item.unit_price, sort_order: idx,
        purchase_price: item.purchase_price, supplier: item.supplier,
        supplier_payment: item.supplier_payment, purchase_tax_enabled: item.purchase_tax_enabled,
        supplier_paid: item.supplier_paid,
        supplier_discount_percent: item.supplier_discount_percent ?? 0,
        supplier_discount_fixed: item.supplier_discount_fixed ?? 0,
        supplier_discount_mode: item.supplier_discount_mode ?? 'percent',
        product_id: item.product_id,
      };
      const existingId = itemId(item);
      if (existingId) {
        await supabase.from('proforma_items').update(itemPayload).eq('id', existingId);
      } else {
        await supabase.from('proforma_items').insert([{ ...itemPayload, proforma_id: proforma.id, owner }]);
      }
    }

    setConfirmed(true);
    setConfirming(false);

    // Create accounting entry in client's ledger
    if (meta.client_code) {
      const { data: clientData } = await supabase
        .from('clients').select('id').eq('code', meta.client_code).maybeSingle();
      if (clientData) {
        await supabase.from('client_transactions').upsert([{
          client_id: (clientData as { id: string }).id,
          proforma_id: proforma.id,
          date: new Date().toISOString().slice(0, 10),
          amount: totalCalc,
          details: `Счёт ${meta.number}`,
          owner,
        }], { onConflict: 'proforma_id' });
      }
    }

    // Move the linked request card to CONFIRMED
    await supabase.from('requests')
      .update({ status: 'confirmed', updated_at: new Date().toISOString() })
      .eq('proforma_id', proforma.id)
      .eq('archived', false);

    onConfirmed?.();
  }

  const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  async function exportExcel() {
    const XLSX = await import('xlsx-js-style');
    try {
    const date = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const COLS = 9;
    const thin = { style: 'thin', color: { rgb: 'D1D5DB' } };
    const med  = { style: 'medium', color: { rgb: '374151' } };
    const allThin = { top: thin, bottom: thin, left: thin, right: thin };
    const allMed  = { top: med, bottom: med, left: med, right: med };
    const baseFont = { name: 'Arial', sz: 10 };
    const boldFont = { ...baseFont, bold: true };
    const articleFont = { name: 'Calibri', sz: 10, bold: true, color: { rgb: '1F2937' } };
    const cell = (v: string | number, s: object): XLSX.CellObject => ({ v, t: typeof v === 'number' ? 'n' : 's', s });
    const hdrCell = (v: string) => cell(v, {
      font: { ...boldFont, sz: 9, color: { rgb: '6B7280' } },
      fill: { fgColor: { rgb: 'F3F4F6' } },
      alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
      border: allThin,
    });
    const dataCell = (v: string | number, align: 'left' | 'center' | 'right' = 'left') => cell(v, {
      font: baseFont,
      alignment: { horizontal: align, vertical: 'center', wrapText: true },
      border: allThin,
    });
    const boldData = (v: string | number, align: 'left' | 'center' | 'right' = 'left') => cell(v, {
      font: boldFont,
      alignment: { horizontal: align, vertical: 'center' },
      border: allThin,
    });
    const labelCell = (v: string) => cell(v, {
      font: { ...boldFont, sz: 9, color: { rgb: '9CA3AF' } },
      alignment: { horizontal: 'right', vertical: 'center' },
      fill: { fgColor: { rgb: 'F9FAFB' } },
      border: allThin,
    });
    const totalCell = (v: number) => cell(v, {
      font: { ...boldFont, sz: 11, color: { rgb: '111827' } },
      alignment: { horizontal: 'right', vertical: 'center' },
      fill: { fgColor: { rgb: 'F3F4F6' } },
      border: allMed,
      numFmt: '#,##0.00',
    } as object);

    const aoa: (XLSX.CellObject | null)[][] = [];
    const merges: XLSX.Range[] = [];
    const rowH: { hpt: number }[] = [];
    let r = 0;

    aoa.push([
      cell(confirmed ? 'INVOICE' : 'PROFORMA', { font: { name: 'Arial', bold: true, sz: 16, color: { rgb: '111827' } }, alignment: { horizontal: 'left', vertical: 'center' } }),
      null, null, null, null, null,
      cell(`№ ${meta.number}`, { font: { name: 'Arial', bold: true, sz: 13, color: { rgb: '374151' } }, alignment: { horizontal: 'right', vertical: 'center' } }),
      null, null,
    ]);
    merges.push({ s: { r, c: 0 }, e: { r, c: 5 } });
    merges.push({ s: { r, c: 6 }, e: { r, c: 8 } });
    rowH[r] = { hpt: 28 }; r++;

    aoa.push([
      cell(`Дата: ${date}`, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' } }),
      null, null, null, null, null,
      cell(`Валюта: ${meta.currency}${meta.orderType ? `  ·  ${orderTypeLabel(meta.orderType)}` : ''}`, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'right', vertical: 'center' } }),
      null, null,
    ]);
    merges.push({ s: { r, c: 0 }, e: { r, c: 5 } });
    merges.push({ s: { r, c: 6 }, e: { r, c: 8 } });
    rowH[r] = { hpt: 16 }; r++;

    if (meta.client_code) {
      aoa.push([cell(`КК: ${meta.client_code}${meta.zone ? `  ·  ${meta.zone}` : ''}`, { font: { ...boldFont, sz: 11 }, alignment: { horizontal: 'left', vertical: 'center' }, fill: { fgColor: { rgb: 'F9FAFB' } } }), null, null, null, null, null, null, null, null]);
      merges.push({ s: { r, c: 0 }, e: { r, c: 8 } });
      rowH[r] = { hpt: 20 }; r++;
    }

    if (meta.zone && !meta.client_code) {
      aoa.push([cell(`${meta.zone}`, { font: { ...baseFont, sz: 10, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' }, fill: { fgColor: { rgb: 'F9FAFB' } } }), null, null, null, null, null, null, null, null]);
      merges.push({ s: { r, c: 0 }, e: { r, c: 8 } });
      rowH[r] = { hpt: 16 }; r++;
    }

    aoa.push(Array(COLS).fill(null)); rowH[r] = { hpt: 6 }; r++;
    aoa.push(['№', 'BRAND', 'COO', 'PART NUMBER', 'DESCRIPTION', 'QTY', 'UOM', 'PRICE', 'TOTAL'].map(h => hdrCell(h)));
    rowH[r] = { hpt: 22 }; r++;

    items.forEach((item, idx) => {
      const rowFill = idx % 2 !== 0 ? { fill: { fgColor: { rgb: 'F3F4F6' } } } : {};
      const dc = (v: string | number, align: 'left'|'center'|'right' = 'left') => cell(v, { font: baseFont, alignment: { horizontal: align, vertical: 'center', wrapText: true }, border: allThin, ...rowFill });
      const bd = (v: string | number, align: 'left'|'center'|'right' = 'left') => cell(v, { font: boldFont, alignment: { horizontal: align, vertical: 'center' }, border: allThin, ...rowFill });
      const ac2 = (v: string) => cell(v, { font: { ...articleFont, color: { rgb: '1F2937' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: allThin, ...rowFill });
      aoa.push([
        dc(idx + 1, 'center'),
        bd(item.brand || '', 'center'),
        dc(item.origin || '', 'center'),
        ac2(item.article || ''),
        dc(item.description || ''),
        dc(item.quantity, 'center'),
        dc(item.uom || '', 'center'),
        dc(item.unit_price, 'right'),
        dc(+(item.quantity * item.unit_price).toFixed(2), 'right'),
      ]);
      rowH[r] = { hpt: 18 }; r++;
    });

    aoa.push(Array(COLS).fill(null)); rowH[r] = { hpt: 6 }; r++;

    const qtyRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
    qtyRow[4] = cell('Total QTY:', { font: { ...boldFont, sz: 9, color: { rgb: '6B7280' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin });
    qtyRow[5] = cell(totalQty, { font: { ...boldFont, sz: 10 }, alignment: { horizontal: 'center', vertical: 'center' }, border: allThin });
    aoa.push(qtyRow); rowH[r] = { hpt: 16 }; r++;

    const sumRow = (label: string, value: number, highlight = false) => {
      const row: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      row[7] = highlight ? labelCell(label) : cell(label, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin });
      row[8] = highlight ? totalCell(value) : cell(value, { font: boldFont, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin, numFmt: '#,##0.00' } as object);
      return row;
    };

    aoa.push(sumRow('Subtotal:', +subtotal.toFixed(2))); rowH[r] = { hpt: 16 }; r++;
    if (discountAmt > 0) {
      const discLabel = discountMode === 'fixed' ? 'Discount:' : `Discount ${meta.discount_percent}%:`;
      aoa.push(sumRow(discLabel, +(-discountAmt).toFixed(2))); rowH[r] = { hpt: 16 }; r++;
    }
    if (taxAmt > 0) { aoa.push(sumRow(`VAT ${TAX_RATE}%:`, +taxAmt.toFixed(2))); rowH[r] = { hpt: 16 }; r++; }
    if (extraExpenses > 0) { aoa.push(sumRow(`${deliveryDocLabel}:`, +extraExpenses.toFixed(2))); rowH[r] = { hpt: 16 }; r++; }
    aoa.push(sumRow('TOTAL:', +total.toFixed(2), true)); rowH[r] = { hpt: 22 }; r++;
    if (meta.deposit_amount > 0) {
      const depositRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      depositRow[7] = cell('Deposit:', { font: { ...baseFont, color: { rgb: '2563EB' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin });
      depositRow[8] = cell(+(-meta.deposit_amount).toFixed(2), { font: { ...boldFont, color: { rgb: '2563EB' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin, numFmt: '#,##0.00' } as object);
      aoa.push(depositRow); rowH[r] = { hpt: 16 }; r++;
      const balRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      balRow[7] = labelCell('Balance Due:');
      balRow[8] = totalCell(+Math.max(0, total - meta.deposit_amount).toFixed(2));
      aoa.push(balRow); rowH[r] = { hpt: 22 }; r++;
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa as XLSX.CellObject[][]);
    ws['!cols'] = [{ wch: 5 }, { wch: 16 }, { wch: 9 }, { wch: 17 }, { wch: 31 }, { wch: 7 }, { wch: 7 }, { wch: 13 }, { wch: 14 }];
    ws['!rows'] = rowH;
    ws['!merges'] = merges;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, meta.number || (confirmed ? 'Invoice' : 'Proforma'));
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    downloadBlob(new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${meta.number || (confirmed ? 'invoice' : 'proforma')}.xlsx`);
    } catch (err) { console.error('Excel export failed:', err); alert('Ошибка экспорта Excel: ' + (err instanceof Error ? err.message : String(err))); }
  }

  async function exportPdf() {
    const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
    const date = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    document.getElementById('proforma-pdf-render')?.remove();
    const container = document.createElement('div');
    container.id = 'proforma-pdf-render';

    // Minimal, professional proforma: white page, thin hairlines, rounded
    // frames, no filled bands. Inline styles so html2canvas renders it the
    // same everywhere.
    const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const ink = '#1f2937', muted = '#9ca3af', sub = '#6b7280', line = '#eceef1', frame = '#e5e7eb';
    const fileName = `${meta.number || (confirmed ? 'invoice' : 'proforma')}.pdf`;
    const font = "'Golos Text','Helvetica Neue',Arial,sans-serif";
    try { await Promise.all(['400', '500', '600', '700'].map(w => document.fonts.load(`${w} 10px "Golos Text"`))); } catch { /* fallback font */ }
    const num = 'font-variant-numeric:tabular-nums;white-space:nowrap;';
    const label = `font-size:7px;font-weight:500;letter-spacing:.12em;text-transform:uppercase;color:${muted};`;
    const td = `padding:8px 10px;border-top:1px solid ${line};vertical-align:middle;line-height:1.35;border-left:1px solid #e2e5e9;`;
    const th = `padding:9px 6px;${label}color:${ink};font-weight:600;vertical-align:middle;border-left:1px solid #dfe2e6;`;
    const cur = esc(meta.currency);

    const rows = items.map((item, idx) => `
      <tr data-keep style="background:${idx % 2 ? '#f3f4f6' : '#fff'};">
        <td style="${td}border-left:none;text-align:center;color:${muted};${num}">${idx + 1}</td>
        <td style="${td}">
          <div style="font-size:8.5px;font-weight:600;color:${ink};">${esc(item.brand) || '—'}</div>
          ${item.origin ? `<div style="font-size:7.5px;color:${muted};margin-top:2px;">${esc(item.origin)}</div>` : ''}
        </td>
        <td style="${td}font-size:9px;font-weight:600;letter-spacing:.02em;color:${ink};white-space:nowrap;">${esc(item.article)}</td>
        <td style="${td}font-size:8.5px;color:${sub};">${esc(item.description)}</td>
        <td style="${td}text-align:center;color:${ink};${num}">${item.quantity}</td>
        <td style="${td}text-align:center;color:${muted};font-size:7.5px;">${esc(item.uom)}</td>
        <td style="${td}padding:8px 6px;text-align:right;font-weight:600;color:${ink};${num}">${fmt(item.unit_price)}</td>
        <td style="${td}text-align:right;color:${sub};${num}">${fmt(item.quantity * item.unit_price)}</td>
      </tr>`).join('');

    const sumRow = (name: string, value: string) =>
      `<tr><td style="padding:3px 0;font-size:8.5px;color:${sub};">${name}</td><td style="padding:3px 0;font-size:8.5px;text-align:right;color:${ink};${num}">${value}</td></tr>`;

    container.innerHTML = `
      <div style="font-family:${font};font-size:9px;color:${ink};padding:40px 40px 32px;width:680px;background:#fff;box-sizing:border-box;">

        <!-- Header -->
        <div style="display:flex;align-items:center;gap:14px;">
          <div>
            <div style="font-size:24px;font-weight:500;letter-spacing:-.01em;line-height:1;color:${ink};">${confirmed ? 'Invoice' : 'Proforma'}</div>
          </div>
        </div>

        <!-- Details box: client (left) · number / date / currency (right) -->
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin:24px 0 18px;border:1px solid ${frame};border-radius:12px;padding:14px 16px;">
          <div style="min-width:0;">
            <div style="${label}">Bill to</div>
            <div style="font-size:20px;font-weight:600;letter-spacing:-.01em;line-height:1.1;margin-top:6px;">${esc(meta.client_code) || '—'}</div>
            ${meta.client ? `<div style="font-size:9px;color:${sub};margin-top:2px;">${esc(meta.client)}</div>` : ''}
          </div>
          <!-- Details: neat label / value list, aligned -->
          <table style="border-collapse:collapse;">
            ${[
              ['No.', `<span style="font-weight:600;white-space:nowrap;">${esc(meta.number)}</span>`],
              ['Date', `<span style="${num}">${date}</span>`],
              ...(meta.zone ? [['Location', esc(meta.zone)]] : []),
              ...(meta.orderType ? [['Order type', `<span style="font-weight:600;">${esc(orderTypeLabel(meta.orderType))}</span>`]] : []),
            ].map(([k, v]) => `
            <tr>
              <td style="${label}padding:3px 18px 3px 0;text-align:left;vertical-align:middle;">${k}</td>
              <td style="font-size:10px;color:${ink};padding:3px 0;text-align:right;vertical-align:middle;">${v}</td>
            </tr>`).join('')}
          </table>
        </div>

        <!-- Items -->
        <div style="border:1px solid ${frame};border-radius:12px;overflow:hidden;">
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:8.5px;">
            <colgroup>
              <col style="width:26px;"><col style="width:76px;"><col style="width:108px;"><col><col style="width:34px;">
              <col style="width:36px;"><col style="width:58px;"><col style="width:74px;">
            </colgroup>
            <thead><tr style="background:#eceef1;">
              <th style="${th}border-left:none;text-align:center;">#</th>
              <th style="${th}text-align:center;">Brand</th>
              <th style="${th}text-align:center;">Part Number</th>
              <th style="${th}text-align:center;">Description</th>
              <th style="${th}text-align:center;">Qty</th>
              <th style="${th}text-align:center;">UOM</th>
              <th style="${th}text-align:center;">Price</th>
              <th style="${th}text-align:center;">Amount</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>

        <!-- Totals -->
        <div data-keep style="display:flex;justify-content:space-between;align-items:flex-start;gap:24px;margin-top:16px;">
          <div style="display:flex;gap:22px;padding-top:6px;">
            <div><div style="${label}">Items</div><div style="font-size:10px;font-weight:600;margin-top:4px;">${items.length}</div></div>
            <div><div style="${label}">Quantity</div><div style="font-size:10px;font-weight:600;margin-top:4px;">${totalQty}</div></div>
          </div>
          <div style="width:240px;border:1px solid ${frame};border-radius:12px;padding:12px 14px;overflow:hidden;">
            <table style="width:100%;border-collapse:collapse;">
              ${sumRow('Subtotal', `${fmt(subtotal)} ${cur}`)}
              ${discountAmt > 0 ? sumRow(discountMode === 'fixed' ? 'Discount' : `Discount ${meta.discount_percent}%`, `− ${fmt(discountAmt)} ${cur}`) : ''}
              ${taxAmt > 0 ? sumRow(`VAT ${TAX_RATE}%`, `+ ${fmt(taxAmt)} ${cur}`) : ''}
              ${extraExpenses > 0 ? sumRow(esc(deliveryDocLabel), `+ ${fmt(extraExpenses)} ${cur}`) : ''}
            </table>
            ${meta.deposit_amount > 0 ? `
            <div style="display:flex;justify-content:space-between;align-items:baseline;border-top:1px solid ${frame};padding-top:9px;margin-top:8px;">
              <span style="${label}color:${sub};">Total</span>
              <span style="font-size:11px;font-weight:600;${num}">${fmt(total)} <span style="font-size:9px;font-weight:500;color:${sub};">${cur}</span></span>
            </div>
            <table style="width:100%;border-collapse:collapse;margin-top:4px;">
              ${sumRow('Deposit paid', `− ${fmt(meta.deposit_amount)} ${cur}`)}
            </table>
            <div style="display:flex;justify-content:space-between;align-items:baseline;background:#f3f4f6;border-top:1px solid ${frame};padding:10px 14px;margin:8px -14px -12px;border-radius:0 0 11px 11px;">
              <span style="${label}color:${sub};">Balance due</span>
              <span style="font-size:15px;font-weight:600;${num}">${fmt(Math.max(0, total - meta.deposit_amount))} <span style="font-size:9px;font-weight:500;color:${sub};">${cur}</span></span>
            </div>` : `
            <div style="display:flex;justify-content:space-between;align-items:baseline;background:#f3f4f6;border-top:1px solid ${frame};padding:10px 14px;margin:8px -14px -12px;border-radius:0 0 11px 11px;">
              <span style="${label}color:${sub};">Total</span>
              <span style="font-size:15px;font-weight:600;${num}">${fmt(total)} <span style="font-size:9px;font-weight:500;color:${sub};">${cur}</span></span>
            </div>`}
          </div>
        </div>

        ${meta.notes ? `
        <div data-keep style="margin-top:18px;border:1px solid ${frame};border-radius:10px;padding:10px 14px;">
          <div style="${label}">Notes</div>
          <div style="font-size:8.5px;color:${sub};margin-top:4px;white-space:pre-wrap;">${esc(meta.notes)}</div>
        </div>` : ''}

        <!-- Footer -->
        <div data-keep data-tail style="margin-top:30px;display:flex;justify-content:space-between;font-size:7.5px;color:${muted};">
          <span>Thank you for your business.</span>
        </div>
      </div>`;

    Object.assign(container.style, { position: 'fixed', left: '-9999px', top: '0', width: '680px', background: '#f5f5f5', zIndex: '-1' });
    container.classList.add('rt-classic'); document.body.appendChild(container);
    try {
      const root = container.firstElementChild as HTMLElement;
      // Blocks that must never be cut between pages (table rows, totals box,
      // notes, footer). Positions are in CSS px relative to the document top.
      const rootTop = root.getBoundingClientRect().top;
      const keep = [...root.querySelectorAll<HTMLElement>('[data-keep]')].map(el => {
        const r = el.getBoundingClientRect();
        return { top: r.top - rootTop, bottom: r.bottom - rootTop, tail: el.hasAttribute('data-tail') };
      });

      const canvas = await html2canvas(root, { scale: 4, useCORS: true, backgroundColor: '#fff', logging: false });
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const cssW = root.offsetWidth;
      const cssH = root.offsetHeight;
      const pxPerCss = canvas.width / cssW;     // canvas px per CSS px
      const mmPerCss = pageW / cssW;            // PDF mm per CSS px
      const pageCss = pageH / mmPerCss;         // page height in CSS px
      const contTopCss = 28;                    // top margin on continuation pages

      let start = 0;
      let page = 0;
      while (start < cssH - 1) {
        // Don't start a new page just for the footer line.
        if (page > 0) {
          const rest = keep.filter(b => b.bottom > start + 1);
          if (rest.length && rest.every(b => b.tail)) break;
        }
        const offset = page === 0 ? 0 : contTopCss;
        let end = Math.min(cssH, start + pageCss - offset);
        if (end < cssH) {
          // If a block would be cut, end the page just above it — the whole block
          // (e.g. the totals box) then starts on the next page.
          const cut = keep.filter(b => b.top < end && b.bottom > end && b.top > start + 1);
          if (cut.length) end = Math.min(...cut.map(b => b.top)) - 2;
        }
        const sliceH = Math.max(1, Math.round((end - start) * pxPerCss));
        const slice = document.createElement('canvas');
        slice.width = canvas.width;
        slice.height = sliceH;
        const ctx = slice.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, slice.width, slice.height);
          ctx.drawImage(canvas, 0, Math.round(start * pxPerCss), canvas.width, sliceH, 0, 0, canvas.width, sliceH);
        }
        if (page > 0) pdf.addPage();
        pdf.addImage(slice.toDataURL('image/png'), 'PNG', 0, offset * mmPerCss, pageW, (end - start) * mmPerCss);
        start = end;
        page++;
      }
      const pdfBlob = pdf.output('blob');
      downloadBlob(pdfBlob, fileName);
    } catch (err) { console.error('PDF export failed:', err); alert('Ошибка экспорта PDF: ' + (err instanceof Error ? err.message : String(err))); }
    finally { container.remove(); }
  }

  const filteredProducts = products;

  const filteredClients = clientQuery.trim()
    ? clients.filter(c =>
        c.name.toLowerCase().includes(clientQuery.toLowerCase()) ||
        c.code.toLowerCase().includes(clientQuery.toLowerCase())
      )
    : clients.slice(0, 30);

  const colMeta: Record<ColId, { label: string; align: 'left' | 'center' | 'right'; width: number }> = {
    article:  { label: 'Part Number',  align: 'left',   width: 160 },
    brand:    { label: 'Brand',        align: 'left',   width: 140 },
    desc:     { label: 'Описание',     align: 'left',   width: 280 },
    coo:      { label: 'COO',          align: 'left',   width: 110 },
    uom:      { label: 'UOM',          align: 'center', width: 72  },
    qty:      { label: 'QTY',          align: 'center', width: 90  },
    price:    { label: 'Цена',         align: 'right',  width: 130 },
    total:    { label: 'Итого',        align: 'right',  width: 120 },
  };

  function handleColDragStart(idx: number) { setColDragIdx(idx); }
  function handleColDragOver(idx: number) { if (colDragIdx !== null && colDragIdx !== idx) setColOverIdx(idx); }
  function handleColDrop() {
    if (colDragIdx !== null && colOverIdx !== null && colDragIdx !== colOverIdx) {
      const newOrder = [...colOrder];
      const [moved] = newOrder.splice(colDragIdx, 1);
      newOrder.splice(colOverIdx, 0, moved);
      setColOrder(newOrder);
      localStorage.setItem('smeta_col_order', JSON.stringify(newOrder));
    }
    setColDragIdx(null);
    setColOverIdx(null);
  }

  function handleRowDragStart(idx: number) { if (!locked) setRowDragIdx(idx); }
  function handleRowDragOver(idx: number) { if (rowDragIdx !== null && rowDragIdx !== idx) setRowOverIdx(idx); }
  function handleRowDrop() {
    if (rowDragIdx !== null && rowOverIdx !== null && rowDragIdx !== rowOverIdx) {
      const newItems = [...items];
      const [moved] = newItems.splice(rowDragIdx, 1);
      newItems.splice(rowOverIdx, 0, moved);
      setItems(newItems);
    }
    setRowDragIdx(null);
    setRowOverIdx(null);
  }

  // Required for a new order; after a failed «Создать» the empty ones get a red frame.
  const missingRequired = [
    !meta.client_code.trim() && 'Код клиента',
    !meta.zone && 'Местоположение',
    !meta.orderType && 'Тип заказа',
    !currencyPicked && 'Валюта',
  ].filter((v): v is string => !!v);
  const needs = (name: string) => isNew && triedSave && missingRequired.includes(name);
  const redCls = ' ring-2 ring-red-400 border-red-300 rounded-xl';
  const inputCls = 'w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-800 placeholder-gray-300 focus:outline-none focus:ring-2 focus:ring-gray-800 focus:border-transparent transition-all bg-white';
  const metaLabelCls = 'block text-[11px] font-medium text-gray-500 mb-1.5';
  const metaInputCls = 'w-full h-[38px] px-3 rounded-xl border border-gray-200 text-sm text-gray-800 placeholder-gray-300 bg-white focus:outline-none focus:ring-2 focus:ring-gray-800 focus:border-transparent transition-all';
  const clientDisplayName = meta.client_code.trim()
    ? (meta.client?.trim() || clients.find(c => c.code.toLowerCase() === meta.client_code.trim().toLowerCase())?.name || '')
    : '';

  return (
    <div className="flex flex-col h-full bg-gray-50 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100 bg-white flex-shrink-0">
        <button onClick={() => void leaveEditor()} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900 transition-colors">
          <ArrowLeft size={16} />Назад
        </button>
        <div className="flex items-center gap-2">
          {!isNew && !confirmed && (proforma?.merged_from?.length ?? 0) > 1 && (
            <button onClick={() => { setSplitError(''); setSplitAsk(true); }} title="Вернуть заказы, из которых собран этот"
              className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-all">
              <Layers size={13} />Разъединить
            </button>
          )}
          {!isNew && !confirmed && onDelete && (
            <button onClick={() => setDeleteAsk(true)} title="Удалить заказ"
              className="flex items-center gap-1.5 text-xs font-semibold text-red-600 border border-red-200 px-3 py-1.5 rounded-lg hover:bg-red-50 transition-all">
              <Trash2 size={13} />Удалить
            </button>
          )}
          {proforma && !isAssistant && (
            <button type="button" onClick={() => openOrderChat({ id: proforma.id, client: proforma.client_code ?? '', number: proforma.number ?? '', archived: proforma.archived, confirmed: proforma.confirmed })} title="Чат с Джорджиком по этому заказу"
              className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-all">
              <MessageCircle size={13} />Чат
            </button>
          )}
          <button onClick={exportExcel} title="Excel"
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-emerald-600 transition-colors">
            <FileSpreadsheet size={16} />
          </button>
          <button onClick={() => void exportPdf()} title="PDF"
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-red-500 transition-colors">
            <FilePdf size={16} />
          </button>
          {/* Not while editing: save the changes first, then confirm */}
          {!isNew && !confirmed && locked && (
            <button onClick={confirmProforma} disabled={confirming || !itemsReady}
              className="flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-500 border border-emerald-500 px-3 py-1.5 rounded-lg hover:bg-emerald-600 transition-all disabled:opacity-50">
              <CheckCircle2 size={13} />{confirming ? 'Подтверждение...' : 'Подтвердить'}
            </button>
          )}
          {confirmed && (
            <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg">
              <CheckCircle2 size={13} />Подтверждено
            </span>
          )}
          {locked ? (
            <button onClick={() => setLocked(false)}
              className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 bg-gray-100 border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-200 transition-all">
              <Pencil size={12} />Изменить
            </button>
          ) : (
            <>
              {dirty && !saving && (
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg">Не сохранено</span>
              )}
              <button onClick={save} disabled={saving}
                className="flex items-center gap-1.5 text-xs font-semibold text-white bg-accent-600 px-4 py-1.5 rounded-lg hover:bg-accent-700 transition-all disabled:opacity-50">
                {saving ? 'Сохранение...' : isNew ? 'Создать' : 'Сохранить'}
              </button>
            </>
          )}

        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
      {/* An opened order is read-only until «Изменить» */}
      <fieldset disabled={locked} className="min-w-0 border-0 p-0 m-0">
        <div className="w-full px-5 py-5 space-y-4">
          {error && <div className="text-xs text-red-500 bg-red-50 border border-red-100 px-3 py-2 rounded-xl">{error}</div>}

          {/* Meta form: identity row + terms & costs strip */}
          <div className="bg-white rounded-2xl border border-gray-900 shadow-sm overflow-hidden">
            <div className="px-6 pt-5 pb-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-x-5 gap-y-4">
              <div className="lg:col-span-3">
                <label className={metaLabelCls}>Код клиента</label>
                <div className="relative">
                  <input value={meta.client_code} onChange={e => setMeta(m => ({ ...m, client_code: e.target.value }))}
                    onBlur={() => {
                      if (isNew && meta.client_code) {
                        const matched = clients.find(c => c.code.toLowerCase() === meta.client_code.toLowerCase());
                        if (matched) generateNumberFromClient(matched.code);
                      }
                    }}
                    onFocus={() => setShowClientPicker(true)}
                    className={`${metaInputCls} font-semibold pr-8${needs('Код клиента') ? redCls : ''}`} placeholder="КК-001" />
                  {/* Client name, shown faintly on the same line after the code */}
                  {clientDisplayName && (
                    <span className="pointer-events-none absolute inset-y-0 right-8 flex items-center max-w-[60%]">
                      <span className="truncate text-xs font-normal text-gray-400">{clientDisplayName}</span>
                    </span>
                  )}
                  {meta.client_code && (
                    <button type="button" onClick={() => setMeta(m => ({ ...m, client_code: '', client: '' }))}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
              <div className="lg:col-span-2">
                <label className={metaLabelCls}>Номер заказа</label>
                <input value={meta.number} onChange={e => setMeta(m => ({ ...m, number: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(); } }}
                  className={`${metaInputCls} font-semibold tabular-nums`} placeholder="PRO-001" />
              </div>
              <div className="lg:col-span-2">
                <label className={metaLabelCls}>Валюта</label>
                <div className={`flex p-1 rounded-xl bg-gray-100${needs('Валюта') ? redCls : ''}`}>
                  {CURRENCIES.map(c => (
                    <button key={c} type="button" onClick={() => { setCurrencyPicked(true); void handleCurrencyChange(c); }}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        currencyPicked && meta.currency === c ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
                      }`}>{c}</button>
                  ))}
                </div>
              </div>
              <div className="lg:col-span-2">
                <label className={metaLabelCls}>Местоположение</label>
                <select
                  value={meta.zone}
                  onChange={e => setMeta(m => ({ ...m, zone: e.target.value }))}
                  className={`${metaInputCls}${needs('Местоположение') ? redCls : ''}`}>
                  <option value="">— Не выбрано —</option>
                  {DELIVERY_ZONES.map(z => <option key={z} value={z}>{z}</option>)}
                </select>
              </div>
              <div className="lg:col-span-3">
                <label className={metaLabelCls}>Тип заказа</label>
                <div className={`flex p-1 rounded-xl bg-gray-100${needs('Тип заказа') ? redCls : ''}`}>
                  {ORDER_TYPES.map(t => (
                    <button key={t.id} type="button" onClick={() => setMeta(m => ({ ...m, orderType: m.orderType === t.id ? '' : t.id }))}
                      className={`flex-1 py-1.5 rounded-lg text-center text-xs font-semibold whitespace-nowrap transition-all ${
                        meta.orderType === t.id ? `ring-1 shadow-sm ${t.tone}` : 'text-gray-400 hover:text-gray-700'
                      }`}>{t.label}</button>
                  ))}
                </div>
              </div>
            </div>
            {/* Terms & costs */}
            <div className="px-6 py-4 bg-gray-50/70 border-t border-gray-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-x-5 gap-y-4">
                <div>
                  <label className={metaLabelCls}>Скидка</label>
                  <div className="flex items-center gap-1.5">
                    <div className="flex p-0.5 rounded-lg bg-gray-200/70 flex-shrink-0">
                      <button type="button" onClick={() => setDiscountMode('percent')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all ${discountMode === 'percent' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>%</button>
                      <button type="button" onClick={() => setDiscountMode('fixed')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all ${discountMode === 'fixed' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>фикс</button>
                    </div>
                    {discountMode === 'percent' ? (
                      <input type="number" min="0" max="100" step="0.1"
                        value={meta.discount_percent === 0 ? '' : meta.discount_percent}
                        onChange={e => setMeta(m => ({ ...m, discount_percent: parseFloat(e.target.value) || 0 }))}
                        placeholder="0" className={`${metaInputCls} text-right tabular-nums`} />
                    ) : (
                      <input type="number" min="0" step="0.01"
                        value={discountFixed === 0 ? '' : discountFixed}
                        onChange={e => setDiscountFixed(parseFloat(e.target.value) || 0)}
                        placeholder="0.00" className={`${metaInputCls} text-right tabular-nums`} />
                    )}
                  </div>
                </div>

                {([
                  { key: 'deposit_amount', labelKey: null, def: 'Депозит клиента', hint: '' },
                  { key: 'extra_delivery_cost', labelKey: 'extra_delivery_label', def: DEFAULT_COST_LABEL, hint: 'Название видно только на сайте, в документ не попадает' },
                  { key: 'extra_expenses', labelKey: 'delivery_label', def: DEFAULT_DELIVERY_LABEL, hint: 'Это название будет в документе и PDF' },
                ] as const).map(({ key, labelKey, def, hint }) => (
                  <div key={key}>
                    {labelKey ? (
                      <label className="group flex items-center gap-1 mb-1.5" title={`Нажмите, чтобы изменить название. ${hint}`}>
                        <input value={meta[labelKey]}
                          onChange={e => { const v = e.target.value; setMeta(m => ({ ...m, [labelKey]: v })); }}
                          placeholder="Название"
                          className="min-w-0 flex-1 bg-transparent p-0 text-[11px] font-medium text-gray-500 placeholder-gray-500 border-0 border-b border-dashed border-transparent group-hover:border-gray-300 focus:border-gray-500 focus:text-gray-800 focus:outline-none focus:ring-0" />
                        <Pencil size={10} className="flex-shrink-0 text-gray-300 group-hover:text-gray-500" />
                      </label>
                    ) : (
                      <label className={metaLabelCls}>{def}</label>
                    )}
                    <div className="relative">
                      <input type="number" min="0" step="0.01"
                        value={meta[key] === 0 ? '' : meta[key]}
                        onChange={e => { const v = parseFloat(e.target.value) || 0; setMeta(m => ({ ...m, [key]: v })); }}
                        placeholder="0.00" className={`${metaInputCls} text-right tabular-nums pr-12`} />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-gray-400">{meta.currency}</span>
                    </div>
                    {key === 'extra_delivery_cost' && <div className="mt-1 text-[10px] text-gray-400">Видно только на сайте</div>}
                    {key === 'extra_expenses' && <div className="mt-1 text-[10px] text-gray-400">Видно клиенту в документе</div>}
                  </div>
                ))}

                <div>
                  <label className={metaLabelCls}>Налог {TAX_RATE}%</label>
                  <button type="button" role="switch" aria-checked={taxEnabled} onClick={() => setTaxEnabled(v => !v)}
                    className={`w-full h-[38px] flex items-center justify-between px-3 rounded-xl border transition-all ${taxEnabled ? 'bg-white border-gray-300' : 'bg-white border-gray-200 hover:border-gray-300'}`}>
                    <span className={`text-sm ${taxEnabled ? 'text-gray-900 font-semibold' : 'text-gray-400'}`}>{taxEnabled ? 'Включён' : 'Выключен'}</span>
                    <span className={`relative w-8 h-[18px] rounded-full transition-colors ${taxEnabled ? 'bg-gray-800' : 'bg-gray-300'}`}>
                      <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all ${taxEnabled ? 'left-[16px]' : 'left-[2px]'}`} />
                    </span>
                  </button>
                </div>

              </div>
            </div>
          </div>

          {/* Items table */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <span className="text-sm font-bold text-gray-900">Позиции</span>
                {items.length > 0 && <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full font-semibold">{items.length}</span>}
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setShowCost(v => !v)}
                    className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${showCost ? 'bg-red-50 border-red-200 text-red-500' : 'bg-gray-100 border-gray-200 text-gray-400 hover:text-gray-600'}`}>
                    {showCost ? 'Hide' : 'Cost'}
                  </button>
                <button type="button" onClick={() => setShowLastPrices(v => !v)}
                  title={lastPricesClient
                    ? `Показать последнюю цену продажи и закупа для клиента ${lastPricesClient}`
                    : 'Последняя цена продажи и закупа — укажите код клиента'}
                  className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${showLastPrices ? 'bg-amber-50 border-amber-200 text-amber-700' : 'bg-gray-100 border-gray-200 text-gray-400 hover:text-gray-600'}`}>
                  Последняя цена
                </button>
                {showLastPrices && !lastPricesClient && (
                  <span className="text-[11px] text-gray-400">укажите код клиента</span>
                )}
                <button onClick={() => setShowSearch(true)}
                  className="flex items-center gap-1.5 text-xs font-medium bg-accent-600 text-white px-3 py-1.5 rounded-xl hover:bg-accent-700 transition-all">
                  <Plus size={13} />Добавить
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm" style={{ minWidth: showCost ? 1200 : 600 }}>
                <thead>
                  <tr className="border-b-2 border-gray-200 bg-gray-100">
                    <th className="w-8 px-3 py-3" />
                    <th className="w-12 px-2 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-gray-500">№</th>
                    {colOrder.map((col, idx) => (
                      <th key={col}
                        draggable
                        onDragStart={() => handleColDragStart(idx)}
                        onDragOver={e => { e.preventDefault(); handleColDragOver(idx); }}
                        onDrop={handleColDrop}
                        onDragEnd={() => { setColDragIdx(null); setColOverIdx(null); }}
                        className={`px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-500 cursor-grab select-none ${
                          colMeta[col].align === 'right' ? 'text-right' : colMeta[col].align === 'center' ? 'text-center' : 'text-left'
                        } ${colDragIdx === idx ? 'opacity-50' : ''} ${colOverIdx === idx ? 'bg-blue-50' : ''}`}
                        style={{ width: colMeta[col].width, minWidth: colMeta[col].width }}>
                        <span className="flex items-center gap-1">
                          <GripVertical size={10} className="text-gray-400 flex-shrink-0" />
                          {colMeta[col].label}
                        </span>
                      </th>
                    ))}
                    {showCost && (
                      <>
                        <th className="px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-red-500 text-right border-l border-red-100" style={{ width: 150, minWidth: 150 }}>Cost</th>
                        <th className="px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-red-500 text-right" style={{ width: 140, minWidth: 140 }}>Total cost</th>
                        <th className="px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-red-500 text-left" style={{ width: 120, minWidth: 120 }}>Supplier</th>
                        <th className="px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-emerald-600 text-right border-l border-emerald-100" style={{ width: 120, minWidth: 120 }}>Profit</th>
                      </>
                    )}
                    <th className="w-12" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, idx) => {
                    const sellTotal = item.quantity * item.unit_price;
                    const costRaw = item.quantity * item.purchase_price;
                    const sDiscMode = item.supplier_discount_mode ?? 'percent';
                    const hasPreviousSupplierItem = items.slice(0, idx).some(previous => (previous.supplier ?? '').trim() === (item.supplier ?? '').trim());
                    const costBase = sDiscMode === 'percent'
                      ? costRaw * (1 - (item.supplier_discount_percent ?? 0) / 100)
                      : Math.max(0, costRaw - (hasPreviousSupplierItem ? 0 : (item.supplier_discount_fixed ?? 0)));
                    const costTotal = costBase * (item.purchase_tax_enabled ? 1.05 : 1);
                    const itemProfit = sellTotal - costTotal;
                    const isRowDragging = rowDragIdx === idx;
                    const isRowOver = rowOverIdx === idx && rowDragIdx !== idx;
                    const offers = item.supplier_offers ?? [];
                    const offerPrices = [item.purchase_price, ...offers.map(o => o.price)].filter(p => p > 0);
                    const minOffer = offerPrices.length > 1 ? Math.min(...offerPrices) : null;
                    const costAlign = offers.length ? 'align-top' : 'align-middle';
                    const isMin = (p: number) => minOffer !== null && p > 0 && p === minOffer;
                    // Alternative quote: same qty and VAT setting as the chosen supplier
                    const offerTotal = (o: SupplierOffer) => item.quantity * o.price * (item.purchase_tax_enabled ? 1.05 : 1);
                    return (
                      <Fragment key={item._key}>
                      <tr
                        className={`group border-b border-gray-200 last:border-0 transition-colors ${ROW_FIELDS_PLAIN} ${
                          isRowDragging ? 'opacity-40' : isRowOver ? 'bg-blue-50' : idx % 2 ? 'bg-gray-100 hover:bg-gray-200/60' : 'bg-white hover:bg-gray-50/70'
                        }`}>
                        <td className="px-2 py-1 align-middle">
                          <div
                            draggable
                            onDragStart={() => handleRowDragStart(idx)}
                            onDragOver={e => { e.preventDefault(); handleRowDragOver(idx); }}
                            onDrop={handleRowDrop}
                            onDragEnd={() => { setRowDragIdx(null); setRowOverIdx(null); }}
                            className="cursor-grab text-gray-300 hover:text-gray-500 flex items-center justify-center">
                            <GripVertical size={14} />
                          </div>
                        </td>
                        <td className="w-12 px-2 py-1 align-middle text-center text-xs font-bold text-gray-500 tabular-nums">{idx + 1}</td>
                        {colOrder.map(col => {
                          switch (col) {
                            case 'article': return (
                              <td key="article" className="px-3 py-1 align-middle">
                                <input type="text" value={item.article}
                                  onChange={e => updateItem(item._key, { article: e.target.value })}
                                  onFocus={() => setFocusedItemKey(item._key)}
                                  className="w-full font-bold text-gray-800 text-xs bg-gray-100 border border-gray-100 rounded-md py-0.5 px-2 focus:outline-none focus:ring-1 focus:ring-gray-400"
                                  style={{ fontFamily: "'Golos Text', system-ui, sans-serif", letterSpacing: '-0.01em' }}
                                  placeholder="SKU" />
                              </td>
                            );
                            case 'brand': return (
                              <td key="brand" className="px-3 py-1 align-middle">
                                <input type="text" value={item.brand}
                                  onChange={e => updateItem(item._key, { brand: e.target.value })}
                                  className="w-full text-xs text-gray-700 bg-gray-100 border border-gray-100 rounded-md py-0.5 px-2 focus:outline-none focus:ring-1 focus:ring-gray-400"
                                  placeholder="Brand" />
                              </td>
                            );
                            case 'desc': return (
                              <td key="desc" className="px-3 py-1 align-middle">
                                <input type="text" value={item.description}
                                  onChange={e => updateItem(item._key, { description: e.target.value })}
                                  className="w-full text-xs text-gray-600 bg-gray-100 border border-gray-100 rounded-md py-0.5 px-2 focus:outline-none focus:ring-1 focus:ring-gray-400"
                                  placeholder="Описание" />
                              </td>
                            );
                            case 'coo': return (
                              <td key="coo" className="px-3 py-1 align-middle">
                                <input type="text" value={item.origin}
                                  onChange={e => updateItem(item._key, { origin: e.target.value })}
                                  className="w-full text-xs text-gray-500 bg-gray-100 border border-gray-100 rounded-md py-0.5 px-2 focus:outline-none focus:ring-1 focus:ring-gray-400"
                                  placeholder="CN" />
                              </td>
                            );
                            case 'uom': return (
                              <td key="uom" className="px-3 py-1 align-middle">
                                <select value={item.uom} onChange={e => updateItem(item._key, { uom: e.target.value })}
                                  className="w-full text-xs text-center text-gray-700 bg-gray-100 border border-gray-100 rounded-md py-0.5 px-1 focus:outline-none focus:ring-1 focus:ring-gray-400">
                                  <option>PCS</option><option>CTN</option><option>SET</option>
                                </select>
                              </td>
                            );
                            case 'qty': return (
                              <td key="qty" className="px-3 py-1 align-middle">
                                <input type="number" min="0" step="1"
                                  value={item.quantity === 0 ? '' : item.quantity}
                                  onFocus={e => e.target.select()}
                                  onChange={e => updateItem(item._key, { quantity: parseFloat(e.target.value) || 0 })}
                                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                                  className="w-full font-bold text-gray-800 text-xs text-center bg-gray-100 border border-gray-100 rounded-md py-0.5 focus:outline-none focus:ring-1 focus:ring-gray-400" />
                              </td>
                            );
                            case 'price': return (
                              <td key="price" className="px-3 py-1 align-middle">
                                <input type="number" min="0" step="0.01"
                                  value={item.unit_price === 0 ? '' : item.unit_price}
                                  onFocus={e => e.target.select()}
                                  onChange={e => updateItem(item._key, { unit_price: parseFloat(e.target.value) || 0 })}
                                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                                  className="w-full font-semibold text-gray-800 text-xs text-right bg-gray-100 border border-gray-100 rounded-md py-0.5 px-2 focus:outline-none focus:ring-1 focus:ring-gray-400" />
                                {showLastPrices && item.article.trim() && (() => {
                                  const lp = lastPrices[item.article.trim().toLowerCase()];
                                  if (!lastPricesClient || !lp?.sale) return null;
                                  return (
                                    <button type="button" onClick={() => updateItem(item._key, { unit_price: lp.sale!.price })}
                                      title={`Последняя продажа клиенту ${lastPricesClient}: ${fmt(lp.sale.price)}, смета №${lp.sale.number} от ${lp.sale.date}. Нажмите, чтобы подставить.`}
                                      className={LAST_HINT_CLS + ' justify-end text-emerald-600'}>
                                      ↺ <span className="tabular-nums">{fmt(lp.sale.price)}</span>
                                    </button>
                                  );
                                })()}
                              </td>
                            );
                            case 'total': return (
                              <td key="total" className="px-3 py-1 align-middle text-right">
                                <span className="font-bold text-gray-900 text-xs tabular-nums">{fmt(sellTotal)}</span>
                              </td>
                            );
                            default: return null;
                          }
                        })}
                        {showCost && (
                          <>
                            {/* Cost / Total cost / Supplier / Profit: one line per supplier, the same
                                height in every column, so a quote reads straight across. Line 1 = chosen. */}
                            <td className={`px-3 py-1 ${costAlign} ${idx % 2 ? 'bg-red-100/70' : 'bg-red-50/60'} border-l border-red-100`}>
                              <div className={OFFER_LINE}>
                                {offers.length > 0 && (
                                  <span title="Выбранный поставщик" className="flex-shrink-0 w-4 h-4 rounded-full border-2 border-red-600 bg-white flex items-center justify-center">
                                    <span className="w-2 h-2 rounded-full bg-red-600" />
                                  </span>
                                )}
                                <input type="number" min="0" step="0.01"
                                  value={item.purchase_price === 0 ? '' : item.purchase_price}
                                  onChange={e => updateItem(item._key, { purchase_price: parseFloat(e.target.value) || 0 })}
                                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                                  placeholder="0.00"
                                  className={`w-full h-6 font-semibold text-red-700 text-xs text-right bg-red-100/80 border rounded-md px-2 focus:outline-none focus:ring-1 focus:ring-red-300 placeholder-red-200 ${isMin(item.purchase_price) ? 'border-emerald-500' : 'border-red-100'}`} />
                              </div>
                              {offers.length > 0 && (
                                <div className={OFFER_BLOCK + ' -mx-3 px-3'}>
                                  {offers.map((o, oi) => (
                                    <div key={oi} className={OFFER_LINE}>
                                      <button type="button" onClick={() => pickOffer(item._key, oi)}
                                        disabled={!o.supplier.trim() && o.price <= 0}
                                        title={`Выбрать ${o.supplier || 'этого поставщика'} для сметы`}
                                        className="flex-shrink-0 w-4 h-4 rounded-full border-2 border-red-300 bg-white hover:border-red-600 hover:bg-red-100 disabled:opacity-40" />
                                      <input type="number" min="0" step="0.01" value={o.price === 0 ? '' : o.price} placeholder="0.00"
                                        onFocus={e => e.target.select()}
                                        onChange={e => { const v = parseFloat(e.target.value) || 0; setOffers(item._key, l => { l[oi] = { ...l[oi], price: v }; return l; }); }}
                                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                                        className={`w-full h-6 text-xs text-right text-gray-600 bg-white border rounded-md px-2 focus:outline-none focus:ring-1 focus:ring-red-300 placeholder-gray-300 ${isMin(o.price) ? 'border-emerald-500' : 'border-gray-200'}`} />
                                    </div>
                                  ))}
                                </div>
                              )}
                              {showLastPrices && item.article.trim() && lastPricesClient && (() => {
                                const lpp = lastPrices[item.article.trim().toLowerCase()]?.purchase;
                                return lpp ? (
                                  <button type="button"
                                    onClick={() => updateItem(item._key, { purchase_price: lpp.price })}
                                    title={`Последний закуп для клиента ${lastPricesClient}: ${fmt(lpp.price)}, ${lpp.date}, смета №${lpp.number}. Нажмите, чтобы подставить.`}
                                    className={LAST_HINT_CLS + ' justify-end text-red-600'}>
                                    ↺ <span className="tabular-nums">{fmt(lpp.price)}</span><span className="tabular-nums text-gray-400">· {lpp.date.slice(0, 5)}</span>
                                  </button>
                                ) : null;
                              })()}
                            </td>
                            <td className={`px-2 py-1 ${costAlign} ${idx % 2 ? 'bg-red-100/70' : 'bg-red-50/60'} text-right`}>
                              <div className={OFFER_LINE + ' justify-end'}>
                                <span className="tabular-nums text-xs font-semibold text-red-600">{fmt(costTotal)}</span>
                              </div>
                              {offers.length > 0 && (
                                <div className={OFFER_BLOCK + ' -mx-2 px-2'}>
                                  {offers.map((o, oi) => (
                                    <div key={oi} className={OFFER_LINE + ' justify-end'}>
                                      <span className={`tabular-nums text-xs ${isMin(o.price) ? 'text-emerald-600 font-semibold' : 'text-gray-500'}`}>{o.price > 0 ? fmt(offerTotal(o)) : '—'}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className={`relative px-3 py-1 ${costAlign} ${idx % 2 ? 'bg-red-100/70' : 'bg-red-50/60'}`}>
                              <div className={OFFER_LINE}>
                                <SupplierInput owner={owner} value={item.supplier}
                                  onChange={v => updateItem(item._key, { supplier: v })}
                                  className="w-full min-w-0 h-6 text-xs font-semibold text-red-600 bg-red-100/60 border border-red-100 rounded-md px-2 focus:outline-none focus:ring-1 focus:ring-red-300 placeholder-red-200" />
                                {/* «+» right after the supplier: add another supplier's price */}
                                <button type="button" onClick={() => setOffers(item._key, l => [...l, { supplier: '', price: 0 }])}
                                  title="Добавить второго поставщика" aria-label="Добавить второго поставщика"
                                  className="flex-shrink-0 w-3 text-red-400 hover:text-red-600"><Plus size={12} /></button>
                              </div>
                              {offers.length > 0 && (
                                <div className={OFFER_BLOCK + ' -mx-3 px-3'}>
                                  {offers.map((o, oi) => (
                                    <div key={oi} className={OFFER_LINE}>
                                      <SupplierInput owner={owner} value={o.supplier} label="Другой поставщик"
                                        onChange={v => { setOffers(item._key, l => { l[oi] = { ...l[oi], supplier: v }; return l; }); }}
                                        className="w-full min-w-0 h-6 text-xs text-gray-600 bg-white border border-gray-200 rounded-md px-2 focus:outline-none focus:ring-1 focus:ring-red-300 placeholder-gray-300" />
                                      <button type="button" onClick={() => setOffers(item._key, l => l.filter((_, j) => j !== oi))}
                                        title="Удалить вариант" className="flex-shrink-0 w-3 text-gray-300 hover:text-red-600"><X size={12} /></button>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {showLastPrices && item.article.trim() && lastPricesClient && (() => {
                                const lpp = lastPrices[item.article.trim().toLowerCase()]?.purchase;
                                return lpp?.supplier ? (
                                  <button type="button" onClick={() => updateItem(item._key, { supplier: lpp.supplier! })}
                                    title={`Последний поставщик для клиента ${lastPricesClient}: ${lpp.supplier}, ${lpp.date}, смета №${lpp.number}. Нажмите, чтобы подставить.`}
                                    className={LAST_HINT_CLS + ' text-red-600'}>
                                    ↺ <span className="truncate">{lpp.supplier}</span>
                                  </button>
                                ) : null;
                              })()}
                            </td>
                            <td className={`px-2 py-1 ${costAlign} text-right tabular-nums text-xs border-l border-emerald-100`}>
                              <div className={OFFER_LINE + ` justify-end font-bold ${itemProfit >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>{fmt(itemProfit)}</div>
                              {offers.length > 0 && (
                                <div className={OFFER_BLOCK + ' -mx-2 px-2'}>
                                  {offers.map((o, oi) => {
                                    const p = sellTotal - offerTotal(o);
                                    return (
                                      <div key={oi} className={OFFER_LINE + ` justify-end ${o.price > 0 ? (p >= 0 ? 'text-emerald-600/70' : 'text-red-400') : 'text-gray-300'}`}>
                                        {o.price > 0 ? fmt(p) : '—'}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          </>
                        )}
                        <td className="px-2 py-1 align-middle">
                          <button onClick={() => removeItem(item._key)}
                            className="w-6 h-6 flex items-center justify-center rounded-lg text-gray-300 hover:text-red-400 hover:bg-red-50 transition-all">
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                      </Fragment>
                    );
                  })}
                  {items.length === 0 && (
                    <tr>
                      <td colSpan={colOrder.length + (showCost ? 7 : 3)} className="px-6 py-10 text-center text-sm text-gray-400">
                        Нет позиций. Нажмите «Добавить» или Ctrl+N / ⌘N.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Totals */}
            {items.length > 0 && (
              <div className="px-6 py-5 border-t border-gray-100 flex items-start justify-between gap-4 flex-wrap">
                <div className="text-xs text-gray-400 space-y-1">
                  <div>Total QTY: <span className="font-bold text-gray-700 font-pro">{totalQty}</span></div>
                  {showCost && purchaseSubtotal > 0 && (
                    <div>Purchase QTY: <span className="font-bold text-red-600 font-pro">{totalQty}</span></div>
                  )}
                </div>
                <div className="min-w-[260px] space-y-2 border-t border-gray-100 pt-3">
                  <div className="flex justify-between text-sm text-gray-500">
                    <span>Subtotal</span>
                    <span className="tabular-nums font-medium font-pro">{fmt(subtotal)} {meta.currency}</span>
                  </div>
                  {discountAmt > 0 && (
                    <div className="flex justify-between text-sm text-gray-500">
                      <span>{discountMode === 'fixed' ? 'Discount' : `Discount ${meta.discount_percent}%`}</span>
                      <span className="tabular-nums text-red-500 font-medium font-pro">− {fmt(discountAmt)} {meta.currency}</span>
                    </div>
                  )}
                  {taxAmt > 0 && (
                    <div className="flex justify-between text-sm text-gray-500">
                      <span>VAT {TAX_RATE}%</span>
                      <span className="tabular-nums font-medium font-pro">+ {fmt(taxAmt)} {meta.currency}</span>
                    </div>
                  )}
                  {extraDelivery > 0 && (
                    <div className="flex justify-between text-sm text-red-500">
                      <span>{costLabel}</span>
                      <span className="tabular-nums font-medium font-pro">− {fmt(extraDelivery)} {meta.currency}</span>
                    </div>
                  )}
                  {extraExpenses > 0 && (
                    <div className="flex justify-between text-sm text-gray-500">
                      <span>{deliveryLabel}</span>
                      <span className="tabular-nums font-medium font-pro">+ {fmt(extraExpenses)} {meta.currency}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-black text-gray-900 border-t-2 border-gray-900 pt-3">
                    <span>Amount</span>
                    <span className="tabular-nums font-pro">{fmt(total)} {meta.currency}</span>
                  </div>
                  {meta.deposit_amount > 0 && (
                    <>
                      <div className="flex justify-between text-sm text-amber-600">
                        <span>Депозит</span>
                        <span className="tabular-nums font-medium font-pro">− {fmt(meta.deposit_amount)} {meta.currency}</span>
                      </div>
                      <div className="flex justify-between text-sm font-bold text-gray-900">
                        <span>Остаток</span>
                        <span className="tabular-nums font-pro">{fmt(Math.max(0, total - meta.deposit_amount))} {meta.currency}</span>
                      </div>
                    </>
                  )}
                  {showCost && purchaseSubtotal > 0 && (
                    <>
                      <div className={`flex justify-between text-sm font-bold border-t border-gray-100 pt-2 ${profit >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                        <span>Прибыль</span>
                        <span className="tabular-nums font-pro">
                          {fmt(profit)} {meta.currency}
                          {total > 0 && <span className="ml-1 text-xs opacity-70">({(profit / total * 100).toFixed(1)}%)</span>}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Supplier totals */}
            {showCost && Object.keys(supplierData).length > 0 && (
              <div className="px-6 pb-5 border-t border-red-50">
                <p className="text-xs font-bold text-red-400 uppercase tracking-wider mb-2 mt-3">Поставщики</p>
                <div className="space-y-1.5">
                  {Object.entries(supplierData).map(([name, data]) => (
                    <div key={name} className="flex items-center gap-2 rounded-xl px-3 py-2 bg-red-50/60 border border-red-100">
                      <button
                        type="button"
                        onClick={() => toggleSupplierPaid(name)}
                        className={`flex-shrink-0 w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${data.paid ? 'bg-red-400 border-red-400' : 'bg-white border-red-300 hover:border-red-400'}`}>
                        {data.paid && <Check size={11} className="text-white" strokeWidth={3} />}
                      </button>
                      <span className="font-medium text-sm flex-1 text-red-600 truncate">{name}</span>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <div className="flex rounded-lg border border-red-200 overflow-hidden flex-shrink-0">
                          <button type="button" onClick={() => setItems(prev => prev.map(i => (i.supplier ?? '').trim() === name ? { ...i, supplier_discount_mode: 'percent' } : i))}
                            className={`px-1.5 py-1 text-[10px] font-bold transition-all ${data.discMode === 'percent' ? 'bg-red-500 text-white' : 'bg-white text-red-400 hover:bg-red-50'}`}>%</button>
                          <button type="button" onClick={() => setItems(prev => prev.map(i => (i.supplier ?? '').trim() === name ? { ...i, supplier_discount_mode: 'fixed' } : i))}
                            className={`px-1.5 py-1 text-[10px] font-bold transition-all ${data.discMode === 'fixed' ? 'bg-red-500 text-white' : 'bg-white text-red-400 hover:bg-red-50'}`}>фикс</button>
                        </div>
                        {data.discMode === 'percent' ? (
                          <input type="number" min="0" max="100" step="0.1"
                            value={data.discPct === 0 ? '' : data.discPct}
                            onChange={e => { const v = parseFloat(e.target.value) || 0; setItems(prev => prev.map(i => (i.supplier ?? '').trim() === name ? { ...i, supplier_discount_percent: v } : i)); }}
                            placeholder="0" className="w-12 px-1 py-1 text-[11px] text-center rounded-lg border border-red-200 focus:outline-none focus:ring-1 focus:ring-red-400 tabular-nums" />
                        ) : (
                          <input type="number" min="0" step="0.01"
                            value={data.discFixed === 0 ? '' : data.discFixed}
                            onChange={e => { const v = parseFloat(e.target.value) || 0; setItems(prev => prev.map(i => (i.supplier ?? '').trim() === name ? { ...i, supplier_discount_fixed: v } : i)); }}
                            placeholder="0" className="w-16 px-1 py-1 text-[11px] text-center rounded-lg border border-red-200 focus:outline-none focus:ring-1 focus:ring-red-400 tabular-nums" />
                        )}
                      </div>
                      <span className="text-xs text-gray-400 tabular-nums flex-shrink-0">
                        {data.count}шт
                      </span>
                      {data.payment > 0 && (
                        <span className="text-xs text-gray-400 tabular-nums flex-shrink-0">
                          опл.<span className="font-semibold text-gray-600">{fmt(data.payment)}</span>
                        </span>
                      )}
                      <span className={`tabular-nums text-sm font-bold font-pro text-red-600 flex-shrink-0 ${data.paid ? 'line-through decoration-red-400' : ''}`}>{fmt(data.total)} {meta.currency}</span>
                      <button
                        type="button"
                        onClick={() => toggleSupplierTax(name)}
                        title="НДС поставщика"
                        className={`flex-shrink-0 text-[10px] font-bold px-2 py-1 rounded-lg border transition-all leading-none ${
                          data.taxAll
                            ? 'bg-red-500 text-white border-red-500'
                            : data.taxSome
                              ? 'bg-red-100 text-red-500 border-red-300'
                              : 'bg-white text-red-300 border-red-200 hover:border-red-400 hover:text-red-500'
                        }`}>
                        НДС {TAX_RATE}%
                      </button>
                      <button
                        type="button"
                        onClick={() => exportSupplierExcel(name)}
                        title="Экспорт в Excel"
                        className="flex-shrink-0 p-1 rounded-lg text-red-300 hover:text-emerald-600 hover:bg-emerald-50 transition-colors">
                        <FileSpreadsheet size={14} />
                      </button>
                    </div>
                  ))}
                </div>
                {/* Total purchase: every supplier, discounts and VAT included */}
                <div className="mt-2 flex items-center justify-between gap-3 flex-wrap rounded-xl px-3 py-2.5 bg-red-50 border border-red-200">
                  <div>
                    <div className="text-sm font-bold text-red-600">Общий закуп{purchase.vat > 0 ? ` с НДС ${TAX_RATE}%` : ''}</div>
                    {purchase.vat > 0 && (
                      <div className="text-xs text-gray-500 tabular-nums">Без НДС {fmt(purchase.net)} · НДС {fmt(purchase.vat)}</div>
                    )}
                    {purchase.noSupplier > 0 && (
                      <div className="text-xs text-gray-500 tabular-nums">В том числе без поставщика: {fmt(purchase.noSupplier)}</div>
                    )}
                  </div>
                  <span className="tabular-nums text-base font-black font-pro text-red-600">{fmt(purchaseGoods)} {meta.currency}</span>
                </div>
                {offerSummary.length > 0 && (
                  <>
                    <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2 mt-4">Дополнительные варианты · не выбраны</p>
                    <div className="space-y-1.5">
                      {offerSummary.map(o => (
                        <div key={o.name} className="flex items-center gap-2 rounded-xl px-3 py-2 bg-white border border-dashed border-gray-300">
                          <span className="flex-shrink-0 w-4 h-4 rounded-full border-2 border-gray-300" />
                          <span className="font-medium text-sm flex-1 text-gray-600 truncate">{o.name}</span>
                          <span className="text-xs text-gray-400 tabular-nums flex-shrink-0">{o.count} поз.</span>
                          <span className="tabular-nums text-sm font-bold font-pro text-gray-600 flex-shrink-0">{fmt(o.total)} {meta.currency}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Purchase tax toggle */}
            <div className="px-6 pb-5 flex items-center gap-3">
              <button type="button" onClick={() => {
                const allOn = items.every(i => i.purchase_tax_enabled);
                setItems(prev => prev.map(i => ({ ...i, purchase_tax_enabled: !allOn })));
              }}
                className={`flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-xl border transition-all ${
                  items.length > 0 && items.every(i => i.purchase_tax_enabled)
                    ? 'bg-red-500 text-white border-red-500'
                    : items.some(i => i.purchase_tax_enabled)
                      ? 'bg-red-100 text-red-600 border-red-300'
                      : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'
                }`}>
                <CreditCard size={12} />
                {items.length > 0 && items.every(i => i.purchase_tax_enabled)
                  ? `Снять НДС ${TAX_RATE}% со всех`
                  : `НДС ${TAX_RATE}% для всех`}
              </button>
            </div>

          </div>

        </div>
      </fieldset>
      </div>

      {/* Shift+L last price popup */}
      {lastPriceInfo && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[60] bg-accent-600 text-white rounded-2xl shadow-2xl px-5 py-4 flex items-center gap-4 min-w-[280px]">
          <div className="flex-1">
            <p className="text-xs text-gray-400 mb-0.5">Последняя цена продажи</p>
            <p className="text-xs font-bold text-gray-300 font-calibri">{lastPriceInfo.article}</p>
            <p className="text-xl font-black tabular-nums mt-1">{fmt(lastPriceInfo.price)} <span className="text-sm font-semibold text-gray-400">{meta.currency}</span></p>
            <p className="text-xs text-gray-500 mt-0.5">{lastPriceInfo.proformaNumber} · {lastPriceInfo.date}</p>
          </div>
          <button onClick={() => setLastPriceInfo(null)} className="text-gray-500 hover:text-gray-300 transition-colors p-1"><X size={16} /></button>
        </div>
      )}

      {/* Duplicate article warning modal */}
      {duplicateWarn && (
        <div className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setDuplicateWarn(null)}>
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-6" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-bold text-gray-900">Артикул уже добавлен</h3>
            <p className="mt-2 text-sm text-gray-500">
              Артикул «{duplicateWarn.article}» уже есть в списке. Добавить его ещё раз?
            </p>
            <div className="flex gap-2 mt-6">
              <button type="button" onClick={() => setDuplicateWarn(null)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">
                Отмена
              </button>
              <button type="button" onClick={() => {
                const product = duplicateWarn;
                setDuplicateWarn(null);
                addProduct(product, true);
              }}
                className="flex-1 py-2.5 rounded-xl bg-accent-600 text-sm font-semibold text-white hover:bg-accent-700 transition-all">
                Всё равно добавить
              </button>
            </div>
          </div>
        </div>
      )}

      {showSearch && (
        <div className="fixed inset-0 z-50 flex" onClick={() => setShowSearch(false)}>
          <div className="ml-auto w-full max-w-sm bg-white h-full shadow-2xl flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100">
              <div className="flex-1 relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input ref={el => { (searchRef as React.MutableRefObject<HTMLInputElement | null>).current = el; if (!brandListOpen) el?.focus(); }}
                  type="text" value={query} onChange={e => setQuery(e.target.value)}
                  placeholder="Артикул, бренд, описание..."
                  className="w-full pl-9 pr-4 py-2.5 bg-gray-100 rounded-xl text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-300" />
              </div>
              <button onClick={() => setShowSearch(false)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400"><X size={16} /></button>
            </div>
            {/* Brand filter: optional. A button; the list opens on click. */}
            <div className="relative px-5 py-2 border-b border-gray-100 flex items-center gap-2">
              <button onClick={() => { setBrandQuery(''); setBrandListOpen(o => !o); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${searchBrand ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-400'}`}>
                <Filter size={12} />{searchBrand || 'Бренд'}
                <ChevronDown size={12} className={`transition-transform ${brandListOpen ? 'rotate-180' : ''}`} />
              </button>
              {searchBrand && (
                <button onClick={() => { setSearchBrand(''); setBrandListOpen(false); }} title="Все бренды"
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-gray-400 hover:text-gray-800 hover:bg-gray-100">
                  <X size={12} />Сбросить
                </button>
              )}
              {!searchBrand && <span className="text-[11px] text-gray-400">необязательно</span>}

              {brandListOpen && (
                <div className="absolute left-5 right-5 top-full z-10 mt-1 rounded-xl border border-gray-200 bg-white shadow-xl overflow-hidden">
                  <div className="p-2 border-b border-gray-100">
                    <input autoFocus type="text" value={brandQuery} onChange={e => setBrandQuery(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          const first = searchBrands.find(b => b.brand.toLowerCase().includes(brandQuery.trim().toLowerCase()));
                          if (first) { setSearchBrand(first.brand); setBrandListOpen(false); }
                        }
                      }}
                      placeholder="Найти бренд…"
                      className="w-full px-3 py-2 bg-gray-100 rounded-lg text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-300" />
                  </div>
                  <div className="max-h-64 overflow-y-auto py-1">
                    <button onClick={() => { setSearchBrand(''); setBrandListOpen(false); }}
                      className={`w-full flex items-center justify-between px-3 py-2 text-sm hover:bg-gray-50 ${!searchBrand ? 'font-bold text-gray-900' : 'text-gray-600'}`}>
                      Все бренды{!searchBrand && <Check size={14} />}
                    </button>
                    {(() => {
                      const list = searchBrands.filter(b => b.brand.toLowerCase().includes(brandQuery.trim().toLowerCase()));
                      if (!list.length) return <div className="px-3 py-4 text-center text-xs text-gray-400">{searchBrands.length ? 'Бренд не найден' : 'Загрузка…'}</div>;
                      return list.map(b => (
                        <button key={b.brand} onClick={() => { setSearchBrand(b.brand); setBrandListOpen(false); }}
                          className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-gray-50 ${searchBrand === b.brand ? 'font-bold text-gray-900 bg-gray-50' : 'text-gray-700'}`}>
                          <span className="truncate">{b.brand}</span>
                          <span className="flex items-center gap-2 flex-shrink-0">
                            <span className="text-xs text-gray-400 tabular-nums">{b.count}</span>
                            {searchBrand === b.brand && <Check size={14} />}
                          </span>
                        </button>
                      ));
                    })()}
                  </div>
                </div>
              )}
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-2 space-y-0.5">
              <button onClick={addBlank}
                className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-gray-50 transition-colors flex items-center gap-2 text-sm text-gray-500 border border-dashed border-gray-200 mb-2">
                <Plus size={14} />Пустая строка
              </button>
              {filteredProducts.map(p => (
                <button key={p.id} onClick={() => addProduct(p)}
                  className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-gray-50 transition-colors">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-bold text-gray-900 font-calibri">{p.article}</span>
                    {p.brand && <span className="text-xs text-gray-400">{p.brand}</span>}
                  </div>
                  {p.description && <p className="text-xs text-gray-500 truncate mt-0.5">{p.description}</p>}
                  <div className="flex items-center gap-2 mt-0.5">
                    {p.price_aed > 0 && <span className="text-xs font-semibold text-gray-600">{p.price_aed} AED</span>}
                    {p.price_usd > 0 && <span className="text-xs font-semibold text-gray-600">{p.price_usd} USD</span>}
                    {p.price_tjs > 0 && <span className="text-xs font-semibold text-gray-600">{p.price_tjs} TJS</span>}
                  </div>
                </button>
              ))}
              {filteredProducts.length === 0 && query && (
                <div className="text-center py-10 text-sm text-gray-400">Ничего не найдено</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Client picker */}
      {showClientPicker && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-end" onClick={() => setShowClientPicker(false)}>
          <div className="bg-white rounded-t-2xl w-full max-w-md mx-auto max-h-[60vh] flex flex-col shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100">
              <div className="flex-1 relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input type="text" value={clientQuery} onChange={e => setClientQuery(e.target.value)}
                  placeholder="Поиск клиента..."
                  autoFocus
                  className="w-full pl-9 pr-4 py-2 bg-gray-100 rounded-xl text-sm text-gray-700 placeholder-gray-400 focus:outline-none" />
              </div>
              <button onClick={() => setShowClientPicker(false)} className="p-1 rounded-lg hover:bg-gray-100 text-gray-400"><X size={16} /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-2 space-y-0.5">
              {filteredClients.map(c => (
                <button key={c.id} onClick={() => {
                  setMeta(m => ({ ...m, client_code: c.code, client: c.name }));
                  setShowClientPicker(false);
                  setClientQuery('');
                  if (isNew) generateNumberFromClient(c.code);
                }}
                  className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-gray-50 transition-colors">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-gray-900 font-calibri tracking-widest">{c.code}</span>
                    <span className="text-xs text-gray-400">{c.name}</span>
                  </div>
                  {c.country && <p className="text-xs text-gray-400 mt-0.5 ml-0.5">{c.country}</p>}
                </button>
              ))}
              {filteredClients.length === 0 && <div className="text-center py-8 text-sm text-gray-400">Клиенты не найдены</div>}
            </div>
          </div>
        </div>
      )}

      {/* Confirm status bar */}
      {confirmed && (
        <div className="flex-shrink-0 flex items-center justify-center gap-2 py-2 bg-emerald-50 border-t border-emerald-200 text-xs font-semibold text-emerald-600">
          <CheckCircle2 size={13} />Заказ подтверждён
          <button onClick={() => void leaveEditor()} className="ml-2 underline underline-offset-2 hover:text-emerald-800">← Вернуться</button>
        </div>
      )}

      {/* «Разъединить заказ?» */}
      {splitAsk && proforma && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/40 p-4" onClick={() => !splitting && setSplitAsk(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="mb-2 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gray-100 text-gray-700"><Layers size={18} /></div>
              <h3 className="text-base font-semibold text-gray-900">Разъединить заказ {proforma.number}?</h3>
            </div>
            <p className="mb-4 text-sm text-gray-500">Вернутся {proforma.merged_from?.length} исходных заказа в том виде, в каком были до объединения. Этот заказ уйдёт в корзину — изменения в нём не перейдут в исходные.</p>
            {splitError && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{splitError}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setSplitAsk(false)} disabled={splitting}
                className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">Отмена</button>
              <button disabled={splitting} onClick={async () => {
                setSplitting(true);
                const err = await splitOrder(owner, { id: proforma.id, merged_from: proforma.merged_from, confirmed });
                setSplitting(false);
                if (err) { setSplitError(err); return; }
                setSplitAsk(false);
                onSaved();
              }}
                className="rounded-xl bg-gray-900 px-4 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-50">{splitting ? 'Разъединение…' : 'Разъединить'}</button>
            </div>
          </div>
        </div>
      )}

      {/* «Удалить заказ?» — Удалить / Отмена */}
      {deleteAsk && onDelete && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/40 p-4" onClick={() => !deleting && setDeleteAsk(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="mb-2 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-50 text-red-600"><Trash2 size={18} /></div>
              <h3 className="text-base font-semibold text-gray-900">Удалить заказ {proforma?.number}?</h3>
            </div>
            <p className="mb-5 text-sm text-gray-500">Заказ попадёт в корзину, оттуда его можно восстановить.</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setDeleteAsk(false)} disabled={deleting}
                className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">Отмена</button>
              <button onClick={async () => { setDeleting(true); try { await onDelete(); } finally { setDeleting(false); setDeleteAsk(false); } }} disabled={deleting}
                className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">{deleting ? 'Удаление…' : 'Удалить'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
