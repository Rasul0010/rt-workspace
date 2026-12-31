import { keeper, keptOf } from '../lib/keep';
import Bones from './Bones';
import { useState, useEffect, useRef, useMemo } from 'react';
import { takeFocus } from '../lib/focus';
import { createPortal } from 'react-dom';
import { Plus, Search, Package, X, Tag, Hash, Globe, Layers, DollarSign, Trash2, Copy, Filter, Check, Upload, Download } from 'lucide-react';
import {
  supabase, searchProducts, countProducts, findProductByArticle, productFacets, fetchProductsByIds,
  type Product, type NewProduct, type ProductFacets, type ProductQuery, type Currency,
} from '../lib/supabase';
import {
  normKey, runPool, fetchAllProducts, exportProductsExcel, planImport, applyImport, readTable, guessColumns, rowsFromTable, IMPORT_FIELDS,
  type ImportPlan, type ParsedFile, type ColumnMap, type ImportField,
} from '../lib/productsExcel';

const PAGE = 200;
const SORT_KEY = 'products_sort';
const CUR_KEY = 'products_currency';
const CURRENCIES: Currency[] = ['AED', 'USD', 'TJS'];
const PRICE_KEYS = { AED: 'price_aed', USD: 'price_usd', TJS: 'price_tjs' } as const;
/** A price older than this is shown as stale. */
const STALE_DAYS = 90;

type BulkKind = 'price' | 'brand' | 'origin' | 'delete';

interface SaleRow {
  quantity: number;
  unit_price: number;
  number: string;
  client: string;
  client_code: string;
  currency: string;
  date: string;
  confirmed: boolean;
}

type ImportState =
  | { stage: 'busy'; text: string }
  | { stage: 'map'; file: string; table: string[][]; head: number; map: ColumnMap }
  | { stage: 'preview'; file: string; parsed: ParsedFile; plan: ImportPlan }
  | { stage: 'done'; created: number; updated: number; failed: number }
  | { stage: 'error'; text: string };

const round2 = (n: number) => Math.round(n * 100) / 100;
const shortDate = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
};
const daysSince = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);

const EMPTY_FORM: NewProduct = {
  brand: '',
  article: '',
  description: '',
  origin: '',
  uom: 'PCS',
  price: 0,
  price_aed: 0,
  price_usd: 0,
  price_tjs: 0,
};

export default function ProductsPage({ owner, hideDelete }: { owner: string; hideDelete?: boolean }) {
  // Only the rows on screen are loaded; search, filters and counts run on the server.
  type Seen = { f: string; rows: Product[]; total: number };
  const [products, setProducts] = useState<Product[]>(() => keptOf<Seen>('products')?.rows ?? []);
  const [total, setTotal] = useState(() => keptOf<Seen>('products')?.total ?? 0);
  const [loading, setLoading] = useState(() => !keptOf('products'));
  const [loadingMore, setLoadingMore] = useState(false);
  const [kpi, setKpi] = useState(() => keptOf<{ all: number; noPrice: number }>('products|kpi') ?? { all: 0, noPrice: 0 });
  const [cur, setCur] = useState<Currency>(() => {
    try { const s = localStorage.getItem(CUR_KEY); if (s === 'AED' || s === 'USD' || s === 'TJS') return s; } catch { /* ignore */ }
    return 'AED';
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [editPrice, setEditPrice] = useState<{ id: string; value: string } | null>(null);
  const [dupMode, setDupMode] = useState(false);
  const [dupRows, setDupRows] = useState<Product[] | null>(null);
  const [bulk, setBulk] = useState<BulkKind | null>(null);
  const [bulkValue, setBulkValue] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [sales, setSales] = useState<SaleRow[] | null>(null);
  const [imp, setImp] = useState<ImportState | null>(null);
  const [exporting, setExporting] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const dupModeRef = useRef(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<() => void>(() => {});
  const [facets, setFacets] = useState<ProductFacets>(() => keptOf<ProductFacets>('products|facets') ?? { brands: [], origins: [] });
  const [articleTaken, setArticleTaken] = useState(false);
  const [justCreatedProduct, setJustCreatedProduct] = useState<Product | null>(null);
  const [search, setSearch] = useState('');
  useEffect(() => { const a = takeFocus('product'); if (a) setSearch(a); }, []); // shown by the dog
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const requestId = useRef(0);
  const [brandFilter, setBrandFilter] = useState<string[]>([]);
  const [showBrandPicker, setShowBrandPicker] = useState(false);
  const [brandSearch, setBrandSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState<Product | null>(null);
  const [form, setForm] = useState<NewProduct>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  function askDelete(p: Product) { setDeleteError(''); setDeleteTarget(p); }
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null);
  const [justCreatedForm, setJustCreatedForm] = useState<NewProduct | null>(null);
  const [originFilter, setOriginFilter] = useState('');
  const [onlyNoPrice, setOnlyNoPrice] = useState(false);
  // Brand A–Z by default so older hand-made products are not buried under big catalogue imports.
  const [sortBy, setSortBy] = useState<'new' | 'article' | 'brand'>(() => {
    try { const s = localStorage.getItem(SORT_KEY); if (s === 'new' || s === 'article' || s === 'brand') return s; } catch { /* ignore */ }
    return 'brand';
  });
  const searchRef = useRef<HTMLInputElement>(null);
  const saveProductRef = useRef<() => void>(() => {});

  const filters: ProductQuery = useMemo(
    () => ({ q: debouncedSearch, brands: brandFilter, origin: originFilter, onlyNoPrice, sort: sortBy }),
    [debouncedSearch, brandFilter, originFilter, onlyNoPrice, sortBy],
  );

  useEffect(() => { saveProductRef.current = saveProduct; });

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => { try { localStorage.setItem(SORT_KEY, sortBy); } catch { /* ignore */ } }, [sortBy]);

  useEffect(() => { try { localStorage.setItem(CUR_KEY, cur); } catch { /* ignore */ } }, [cur]);

  // First page again whenever the filters change
  useEffect(() => { setPicked(new Set()); void fetchProducts(); }, [filters]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void loadStats(); }, []);

  // The next rows load by themselves when the end of the list comes close.
  useEffect(() => { loadMoreRef.current = () => { void loadMore(); }; });
  const hasMore = !dupMode && products.length < total;
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) loadMoreRef.current(); }, { rootMargin: '1200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, products.length]);

  useEffect(() => {
    dupModeRef.current = dupMode;
    setPicked(new Set());
    if (dupMode) void loadDups(); else setDupRows(null);
  }, [dupMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sales history of the product opened in the form
  useEffect(() => {
    setSales(null);
    const id = selected?.id;
    if (!showForm || !id) return;
    let alive = true;
    void supabase.from('proforma_items')
      .select('quantity, unit_price, proformas(number, client, client_code, currency, created_at, confirmed, trashed, merged_into)')
      .eq('product_id', id)
      .then(({ data }) => {
        if (!alive) return;
        type Row = { quantity: number; unit_price: number; proformas: { number: string; client: string; client_code: string; currency: string; created_at: string; confirmed: boolean; trashed: boolean; merged_into: string | null } | null };
        const rows = ((data ?? []) as unknown as Row[])
          .filter(r => r.proformas && !r.proformas.trashed && !r.proformas.merged_into)
          .map(r => ({
            quantity: Number(r.quantity) || 0, unit_price: Number(r.unit_price) || 0,
            number: r.proformas!.number, client: r.proformas!.client, client_code: r.proformas!.client_code,
            currency: r.proformas!.currency, date: r.proformas!.created_at, confirmed: r.proformas!.confirmed,
          }))
          .sort((a, b) => b.date.localeCompare(a.date));
        setSales(rows);
      });
    return () => { alive = false; };
  }, [showForm, selected?.id]);

  // Warn about a duplicate article while typing in the form
  useEffect(() => {
    if (!showForm || selected) { setArticleTaken(false); return; }
    const a = form.article.trim();
    if (!a) { setArticleTaken(false); return; }
    let alive = true;
    const t = setTimeout(() => { void findProductByArticle(a).then(p => { if (alive) setArticleTaken(!!p); }); }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [form.article, showForm, selected]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.key === 'Escape') {
        if (deleteTarget) { if (!deleting) setDeleteTarget(null); return; }
        if (bulk) { if (!bulkBusy) setBulk(null); return; }
        if (imp) { if (imp.stage !== 'busy') setImp(null); return; }
        if (showForm) { closeForm(); }
      }
      if (e.key === 'Enter' && showForm && !deleteTarget && !(e.target as HTMLElement).matches('textarea, select, button')) {
        e.preventDefault();
        saveProductRef.current();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showForm, deleteTarget, deleting, bulk, bulkBusy, imp]);

  async function fetchProducts() {
    const id = ++requestId.current;
    // The list as it opens is kept; a search or a filter always waits for its answer.
    const f = JSON.stringify(filters), plain = !filters.q && !filters.brands?.length && !filters.origin && !filters.onlyNoPrice, k = keeper('products', ['products']), seen = keptOf<Seen>('products');
    setLoading(!(plain && seen?.f === f));
    const res = await searchProducts(filters, 0, PAGE - 1);
    if (id !== requestId.current) return; // a newer search already started
    if (res) { setProducts(res.rows); setTotal(res.total); if (plain) k.put({ f, rows: res.rows, total: res.total }); }
    setLoading(false);
  }

  async function loadMore() {
    if (loadingMore || loading || products.length >= total) return;
    const id = requestId.current;
    setLoadingMore(true);
    const res = await searchProducts(filters, products.length, products.length + PAGE - 1);
    if (id === requestId.current && res) {
      setProducts(prev => {
        const seen = new Set(prev.map(p => p.id));
        return [...prev, ...res.rows.filter(p => !seen.has(p.id))];
      });
      setTotal(res.total);
    }
    setLoadingMore(false);
  }

  async function loadStats() {
    // Counts first (fast); the brand list may take a little longer.
    const kf = keeper('products|facets', ['products']), kk = keeper('products|kpi', ['products']);
    const facetsReady = productFacets().then(x => { setFacets(x); if (x.brands.length) kf.put(x); });
    const [all, noPriceN] = await Promise.all([countProducts(), countProducts({ onlyNoPrice: true })]);
    setKpi({ all, noPrice: noPriceN });
    if (all) kk.put({ all, noPrice: noPriceN });
    await facetsReady;
  }

  /** Products whose article occurs more than once (ignoring case and stray spaces). */
  async function loadDups() {
    setDupRows(null);
    const count = await countProducts();
    const STEP = 1000;
    const pages = await Promise.all(Array.from({ length: Math.ceil(count / STEP) }, (_, i) =>
      supabase.from('products').select('id,article').order('id').range(i * STEP, i * STEP + STEP - 1)
        .then(r => (r.data ?? []) as { id: string; article: string }[])));
    const groups = new Map<string, string[]>();
    pages.flat().forEach(r => {
      const k = normKey(r.article);
      if (!k) return;
      groups.set(k, [...(groups.get(k) ?? []), r.id]);
    });
    const ids = [...groups.values()].filter(g => g.length > 1).flat();
    const rows = await fetchProductsByIds(ids);
    rows.sort((a, b) => normKey(a.article).localeCompare(normKey(b.article)) || normKey(a.brand).localeCompare(normKey(b.brand)));
    if (dupModeRef.current) setDupRows(rows);
  }

  async function refreshAll() {
    await Promise.all([fetchProducts(), loadStats(), dupModeRef.current ? loadDups() : Promise.resolve()]);
  }

  function patchLocal(id: string, patch: Partial<Product>) {
    const apply = (p: Product) => (p.id === id ? { ...p, ...patch } : p);
    setProducts(prev => prev.map(apply));
    setDupRows(prev => (prev ? prev.map(apply) : prev));
    setJustCreatedProduct(prev => (prev ? apply(prev) : prev));
  }

  /** Saves the price typed straight into the table row. */
  async function commitPrice(p: Product) {
    const edit = editPrice;
    if (!edit || edit.id !== p.id) return;
    setEditPrice(null);
    const key = PRICE_KEYS[cur];
    const value = round2(Math.max(0, parseFloat(edit.value.replace(',', '.')) || 0));
    if (Math.abs(value - Number(p[key] ?? 0)) < 0.005) return;
    const updated_at = new Date().toISOString();
    const { error } = await supabase.from('products').update({ [key]: value, updated_at }).eq('id', p.id);
    if (error) { alert('Не удалось сохранить цену: ' + error.message); return; }
    patchLocal(p.id, { [key]: value, updated_at } as Partial<Product>);
    void countProducts({ onlyNoPrice: true }).then(n => setKpi(k => ({ ...k, noPrice: n })));
  }

  function togglePick(id: string) {
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function applyBulk(rows: Product[]) {
    if (!bulk || !rows.length) return;
    const ids = rows.map(p => p.id);
    setBulkBusy(true);
    let failed = 0;
    if (bulk === 'price') {
      const pct = parseFloat(bulkValue.replace(',', '.'));
      if (!isFinite(pct) || pct === 0 || pct <= -100) { setBulkBusy(false); return; }
      const key = PRICE_KEYS[cur];
      const updated_at = new Date().toISOString();
      failed = await runPool(rows.filter(p => Number(p[key]) > 0), 6, async p => {
        const { error } = await supabase.from('products').update({ [key]: round2(Number(p[key]) * (1 + pct / 100)), updated_at }).eq('id', p.id);
        return !error;
      });
    } else {
      const value = bulkValue.trim();
      if (bulk !== 'delete' && !value) { setBulkBusy(false); return; }
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const { error } = bulk === 'delete'
          ? await supabase.from('products').delete().in('id', chunk)
          : await supabase.from('products').update({ [bulk]: value }).in('id', chunk);
        if (error) failed += chunk.length;
      }
      if (bulk === 'delete' && justCreatedId && ids.includes(justCreatedId)) {
        setJustCreatedId(null); setJustCreatedProduct(null); setJustCreatedForm(null);
      }
    }
    await refreshAll();
    setBulkBusy(false);
    setBulk(null);
    setPicked(new Set());
    if (failed) alert(`Не удалось ${bulk === 'delete' ? 'удалить' : 'изменить'} ${failed} из ${ids.length} товаров. Попробуйте ещё раз.`);
  }

  async function exportExcel() {
    if (exporting) return;
    setExporting('Загрузка…');
    const rows = dupModeRef.current
      ? (dupRows ?? [])
      : await fetchAllProducts(filters, (n, t) => setExporting(`${n.toLocaleString('ru-RU')} из ${t.toLocaleString('ru-RU')}`));
    setExporting('');
    if (!rows) { alert('Не удалось загрузить товары для экспорта. Проверьте интернет и попробуйте ещё раз.'); return; }
    exportProductsExcel(rows);
  }

  async function onImportFile(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    setImp({ stage: 'busy', text: 'Чтение файла…' });
    try {
      const table = await readTable(file);
      if (!table.length) { setImp({ stage: 'error', text: 'В файле не найдено ни одной строки с текстом.' }); return; }
      const { head, map } = guessColumns(table);
      // Step 1: the user says which column is what (or «не добавлять»).
      setImp({ stage: 'map', file: file.name, table, head, map });
    } catch (e) {
      setImp({ stage: 'error', text: e instanceof Error ? e.message : 'Не удалось прочитать файл.' });
    }
  }

  /** Step 2: build products from the chosen columns and compare them with the catalogue. */
  async function confirmMapping(file: string, table: string[][], head: number, map: ColumnMap) {
    const parsed = rowsFromTable(table, head, map);
    if (!parsed.rows.length) { setImp({ stage: 'error', text: 'Нет строк с артикулом в выбранной колонке.' }); return; }
    setImp({ stage: 'busy', text: 'Сверка с каталогом…' });
    try {
      const plan = await planImport(parsed.rows, (d, t) => setImp({ stage: 'busy', text: `Сверка с каталогом: ${d.toLocaleString('ru-RU')} из ${t.toLocaleString('ru-RU')}` }));
      setImp({ stage: 'preview', file, parsed, plan });
    } catch (e) {
      setImp({ stage: 'error', text: e instanceof Error ? e.message : 'Не удалось сверить с каталогом.' });
    }
  }

  async function runImport(plan: ImportPlan) {
    setImp({ stage: 'busy', text: 'Импорт…' });
    const res = await applyImport(plan, (d, t) => setImp({ stage: 'busy', text: `Импорт: ${d.toLocaleString('ru-RU')} из ${t.toLocaleString('ru-RU')}` }));
    await refreshAll();
    setImp({ stage: 'done', ...res });
  }

  async function saveProduct() {
    setSaving(true);
    setFormError('');

    if (selected) {
      // updated_at is the date of the price, so it moves only when a price changes.
      const priceChanged = CURRENCIES.some(c => Math.abs(Number(form[PRICE_KEYS[c]] ?? 0) - Number(selected[PRICE_KEYS[c]] ?? 0)) > 0.004);
      const { error } = await supabase
        .from('products')
        .update(priceChanged ? { ...form, updated_at: new Date().toISOString() } : { ...form })
        .eq('id', selected.id);
      if (error) { setFormError('Ошибка сохранения'); setSaving(false); return; }
      if (justCreatedProduct?.id === selected.id) setJustCreatedProduct({ ...justCreatedProduct, ...form });
      await refreshAll();
      closeForm();
    } else {
      const { data: inserted, error } = await supabase.from('products').insert([{ ...form }]).select().maybeSingle();
      if (error) { setFormError('Ошибка сохранения'); setSaving(false); return; }
      const savedForm = { ...form };
      await refreshAll();
      setSearch('');
      closeForm();
      if (inserted) {
        setJustCreatedId((inserted as Product).id);
        setJustCreatedProduct(inserted as Product);
        setJustCreatedForm(savedForm);
      }
    }

    setSaving(false);
  }

  async function deleteProduct(id: string) {
    setDeleting(true);
    setDeleteError('');
    // .select() returns the deleted row: none back means nothing was deleted (e.g. signed out)
    const { data, error } = await supabase.from('products').delete().eq('id', id).select('id');
    if (error || !data?.length) {
      setDeleteError(error ? 'Не удалось удалить: ' + error.message : 'Товар не удалён. Обновите страницу и войдите заново.');
      setDeleting(false);
      return;
    }
    await refreshAll();
    setDeleting(false);
    setDeleteTarget(null);
    setPicked(prev => { const next = new Set(prev); next.delete(id); return next; });
    if (selected?.id === id) closeForm();
    if (justCreatedId === id) {
      setJustCreatedId(null);
      setJustCreatedProduct(null);
      setJustCreatedForm(null);
    }
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setSelected(null);
    setFormError('');
    setJustCreatedId(null);
    setJustCreatedProduct(null);
    setJustCreatedForm(null);
    setShowForm(true);
  }

  function duplicateProduct(p: Product, e: React.MouseEvent) {
    e.stopPropagation();
    setForm({
      brand: p.brand,
      article: p.article + '-COPY',
      description: p.description,
      origin: p.origin,
      uom: p.uom,
      price: p.price,
      price_aed: p.price_aed,
      price_usd: p.price_usd,
      price_tjs: p.price_tjs,
    });
    setSelected(null);
    setFormError('');
    setJustCreatedId(null);
    setJustCreatedProduct(null);
    setJustCreatedForm(null);
    setShowForm(true);
  }

  function openEdit(p: Product) {
    setForm({
      brand: p.brand,
      article: p.article,
      description: p.description,
      origin: p.origin,
      uom: p.uom,
      price: p.price,
      price_aed: p.price_aed ?? 0,
      price_usd: p.price_usd ?? 0,
      price_tjs: p.price_tjs ?? 0,
    });
    setSelected(p);
    setFormError('');
    setShowForm(true);
  }

  // An opened product offers «Удалить»; «Сохранить» takes its place once something is edited.
  const formChanged = !!selected && (Object.keys(form) as (keyof typeof form)[])
    .some(k => String(form[k] || '') !== String(selected[k as keyof Product] || ''));

  function closeForm() {
    setShowForm(false);
    setSelected(null);
    setForm(EMPTY_FORM);
    setFormError('');
  }

  const brands = useMemo(
    () => Array.from(new Set(facets.brands.map(b => b.brand).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [facets]
  );

  const brandCounts = useMemo(() => {
    const m: Record<string, number> = {};
    facets.brands.forEach(b => { m[b.brand] = (m[b.brand] ?? 0) + b.count; });
    return m;
  }, [facets]);

  const filteredBrands = useMemo(() => {
    const q = brandSearch.toLowerCase();
    return brands.filter(b => b.toLowerCase().includes(q));
  }, [brands, brandSearch]);

  const groupedBrands = useMemo(() => {
    const groups: Record<string, string[]> = {};
    filteredBrands.forEach(b => {
      const letter = b[0]?.toUpperCase() ?? '#';
      if (!groups[letter]) groups[letter] = [];
      groups[letter].push(b);
    });
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredBrands]);

  const origins = useMemo(
    () => [...facets.origins].sort((a, b) => a.localeCompare(b)),
    [facets]
  );
  const noPriceCount = kpi.noPrice;

  // The server already filtered and sorted; a just-created product is always shown first.
  const base = dupMode ? (dupRows ?? []) : products;
  const dupWords = dupMode ? search.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
  const visible = base.filter(p => (dupMode
    ? dupWords.every(w => `${p.article} ${p.brand} ${p.description}`.toLowerCase().includes(w))
    : p.id !== justCreatedProduct?.id));
  if (justCreatedProduct && !dupMode) visible.unshift(justCreatedProduct);
  const shownTotal = dupMode ? base.length : total;
  const listLoading = dupMode ? dupRows === null : loading && products.length === 0;
  const priceCell = (v: number, locale: string) => (v > 0 ? Number(v).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
  const filtersActive = !!search || brandFilter.length > 0 || !!originFilter || onlyNoPrice || dupMode;
  const priceKey = PRICE_KEYS[cur];
  const pickedRows = visible.filter(p => picked.has(p.id));
  const allPicked = visible.length > 0 && pickedRows.length === visible.length;
  const grid = 'grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[58px_170px_minmax(0,1fr)_130px_90px_44px_104px_74px_56px]';

  return (
    <div className="rt-wall flex flex-col h-full bg-zinc-100 font-pro">
      {/* Header */}
      <div className="shrink-0 px-5 sm:px-8 pt-6 pb-5">
        <div className="mx-auto max-w-[1340px]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-[26px] font-semibold leading-none tracking-[-0.025em] text-zinc-900">Товары</h2>
              <p className="mt-1.5 text-[13px] text-zinc-500">Каталог артикулов, брендов и цен</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,.pdf" className="hidden" onChange={e => void onImportFile(e.target.files?.[0])} />
              <button onClick={() => fileRef.current?.click()}
                className="flex h-9 items-center justify-center gap-1.5 rounded-full bg-black/[0.05] px-3.5 text-[13px] font-medium text-zinc-700 transition-colors hover:bg-black/[0.08]">
                <Download size={14} />Импорт
              </button>
              <button onClick={() => void exportExcel()} disabled={!!exporting}
                className="flex h-9 items-center justify-center gap-1.5 rounded-full bg-black/[0.05] px-3.5 text-[13px] font-medium text-zinc-700 transition-colors hover:bg-black/[0.08] disabled:opacity-60">
                <Upload size={14} />{exporting || 'Экспорт'}
              </button>
              <button onClick={openCreate}
                className="flex h-9 items-center justify-center gap-1.5 rounded-full bg-accent-600 px-4 text-[13px] font-medium text-white transition-colors hover:bg-accent-700">
                <Plus size={14} />Создать товар
              </button>
            </div>
          </div>

          {/* KPI */}
          <div className="mt-5 grid grid-cols-2 gap-3 lg:max-w-xl">
            <Kpi label="Товаров" value={kpi.all.toLocaleString('ru-RU')} hint={filtersActive ? `${shownTotal.toLocaleString('ru-RU')} по фильтру` : 'в каталоге'} />
            <Kpi label="Без цены" value={noPriceCount.toLocaleString('ru-RU')}
              hint={onlyNoPrice ? 'показаны только они — нажмите, чтобы снять' : noPriceCount ? 'нажмите, чтобы показать' : 'у всех товаров есть цена'}
              tone={noPriceCount ? 'amber' : 'green'} active={onlyNoPrice}
              onClick={noPriceCount || onlyNoPrice ? () => { setDupMode(false); setOnlyNoPrice(v => !v); } : undefined} />
          </div>

          {/* Search + filters */}
          <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1 max-w-xl">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input ref={searchRef} type="text" value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Поиск по артикулу, бренду, описанию...  (Ctrl+F)"
                className="w-full rounded-[10px] border border-transparent bg-black/[0.05] py-2 pl-10 pr-20 text-[13px] text-zinc-900 placeholder-zinc-500 outline-none transition-all focus:border-accent-500 focus:bg-white focus:ring-4 focus:ring-accent-500/15" />
              {search && <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 hover:text-slate-800">Очистить</button>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {brands.length > 0 && (
                <button onClick={() => { setBrandSearch(''); setShowBrandPicker(true); }}
                  className={`flex h-9 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition-colors ${brandFilter.length > 0 ? 'bg-zinc-900 text-white' : 'bg-black/[0.05] text-zinc-700 hover:bg-black/[0.08]'}`}>
                  <Filter size={13} />
                  {brandFilter.length === 0 ? 'Бренд' : brandFilter.length === 1 ? brandFilter[0] : `${brandFilter.length} бренда`}
                  {brandFilter.length > 0 && (
                    <span onClick={e => { e.stopPropagation(); setBrandFilter([]); }}
                      className="ml-0.5 -mr-0.5 w-4 h-4 flex items-center justify-center rounded-full bg-white/20 hover:bg-white/30"><X size={10} /></span>
                  )}
                </button>
              )}
              {origins.length > 0 && (
                <select value={originFilter} onChange={e => setOriginFilter(e.target.value)}
                  className={`h-9 rounded-[10px] border border-transparent px-3 text-[13px] font-medium focus:outline-none ${originFilter ? 'bg-zinc-900 text-white' : 'bg-black/[0.05] text-zinc-700'}`}>
                  <option value="">Страна (COO)</option>
                  {origins.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              )}
              <button onClick={() => setDupMode(v => !v)} title="Товары с одинаковым артикулом"
                className={`flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors ${dupMode ? 'bg-zinc-900 text-white' : 'bg-black/[0.05] text-zinc-700 hover:bg-black/[0.08]'}`}>
                <Copy size={12} />Дубли{dupMode && dupRows ? ` · ${dupRows.length}` : ''}
              </button>
              <select value={sortBy} onChange={e => setSortBy(e.target.value as typeof sortBy)}
                className="h-9 rounded-[10px] border border-transparent bg-black/[0.05] px-3 text-[13px] font-medium text-zinc-700 focus:outline-none focus:border-accent-500">
                <option value="new">Сначала новые</option>
                <option value="article">Артикул А–Я</option>
                <option value="brand">Бренд А–Я</option>
              </select>
              <div className="flex rounded-[10px] bg-black/[0.05] p-[3px]" title="Валюта цены в таблице">
                {CURRENCIES.map(c => (
                  <button key={c} onClick={() => { setEditPrice(null); setCur(c); }}
                    className={`rounded-[8px] px-2.5 py-1.5 text-[12.5px] font-medium transition-all ${cur === c ? 'bg-white text-zinc-900 shadow-[0_1px_3px_rgb(0_0_0_/_0.1),0_0_0_0.5px_rgb(0_0_0_/_0.04)]' : 'text-zinc-500 hover:text-zinc-800'}`}>{c}</button>
                ))}
              </div>
              {filtersActive && (
                <button onClick={() => { setSearch(''); setBrandFilter([]); setOriginFilter(''); setOnlyNoPrice(false); setDupMode(false); }}
                  className="text-xs font-semibold text-slate-400 hover:text-slate-900 px-1">Сбросить</button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-y-auto px-4 pb-8 pt-1 sm:px-8">
        {listLoading ? (
          <div>
            <Bones className="mb-3" rows={8} />
            {dupMode && <p className="text-xs text-slate-400">Ищу одинаковые артикулы во всём каталоге…</p>}
          </div>
        ) : visible.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center justify-center py-20 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-300 shadow-sm"><Package size={23} /></div>
            <p className="text-sm font-bold text-slate-700">{dupMode ? 'Дублей нет' : filtersActive ? 'Ничего не найдено' : 'Пока нет товаров'}</p>
            {!filtersActive && (
              <button onClick={openCreate} className="mt-3 text-sm font-semibold text-zinc-900 underline underline-offset-2 hover:text-zinc-700">Создать первый товар</button>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-[1340px]">
            {pickedRows.length > 0 && (
              <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-slate-900 px-4 py-2.5 text-white shadow-lg">
                <span className="mr-2 text-xs font-bold">Выбрано: {pickedRows.length}</span>
                {([['price', `Цена ${cur}, %`], ['brand', 'Бренд'], ['origin', 'Страна']] as [BulkKind, string][]).map(([k, label]) => (
                  <button key={k} onClick={() => { setBulkValue(''); setBulk(k); }}
                    className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20">{label}</button>
                ))}
                {!hideDelete && (
                  <button onClick={() => { setBulkValue(''); setBulk('delete'); }}
                    className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500 hover:text-white">Удалить</button>
                )}
                <button onClick={() => setPicked(new Set())} className="ml-auto text-xs font-semibold text-white/60 hover:text-white">Снять выбор</button>
              </div>
            )}
            <div className="overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)]">
              <div className={`hidden md:grid ${grid} items-center gap-3 px-5 py-3 text-[12px] font-medium text-zinc-400`}>
                <span className="flex items-center justify-end gap-2">
                  №
                  <span role="checkbox" aria-checked={allPicked} title={allPicked ? 'Снять выбор' : 'Выбрать все на экране'}
                    onClick={() => setPicked(allPicked ? new Set() : new Set(visible.map(p => p.id)))}
                    className={`flex h-4 w-4 cursor-pointer items-center justify-center rounded border ${allPicked ? 'border-slate-900 bg-slate-900' : 'border-slate-300 bg-white hover:border-slate-500'}`}>
                    {allPicked && <Check size={11} className="text-white" />}
                  </span>
                </span>
                <span>Part Number</span><span>Описание</span><span>Бренд</span><span>COO</span><span className="text-center">UOM</span>
                <span className="text-right">Цена, {cur}</span><span className="text-right">Цена от</span><span />
              </div>
              {visible.map((p, i) => {
                const isNew = justCreatedId === p.id;
                const isPicked = picked.has(p.id);
                const price = Number(p[priceKey] ?? 0);
                const hasPrice = p.price_aed > 0 || p.price_usd > 0 || p.price_tjs > 0;
                const age = hasPrice ? daysSince(p.updated_at) : 0;
                const stale = hasPrice && age > STALE_DAYS;
                const editing = editPrice?.id === p.id;
                return (
                  <div key={p.id} onClick={() => openEdit(p)} role="button"
                    className={`group grid ${grid} items-center gap-x-3 gap-y-0.5 px-5 py-2 border-t border-zinc-100 cursor-pointer transition-colors ${isNew ? 'bg-emerald-50 hover:bg-emerald-100/60' : isPicked ? 'bg-accent-50' : 'hover:bg-zinc-50'}`}>
                    <div className="hidden md:flex items-center justify-end gap-2">
                      <span className="text-[11px] tabular-nums text-slate-400">{i + 1}</span>
                      <span role="checkbox" aria-checked={isPicked} onClick={e => { e.stopPropagation(); togglePick(p.id); }}
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${isPicked ? 'border-slate-900 bg-slate-900' : 'border-slate-300 bg-white hover:border-slate-500'}`}>
                        {isPicked && <Check size={11} className="text-white" />}
                      </span>
                    </div>
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-[15px] font-extrabold text-slate-900 truncate" style={{ fontFamily: "'Golos Text', system-ui, sans-serif" }}>{p.article || '—'}</span>
                      {isNew && <span className="text-[9px] font-bold text-emerald-700 bg-emerald-100 border border-emerald-300 px-1.5 py-0.5 rounded-full">СОЗДАН</span>}
                    </div>
                    {/* mobile: price and actions on the right */}
                    <div className="md:hidden flex items-center gap-1">
                      <span className="text-right text-xs font-semibold tabular-nums text-slate-700">
                        {price > 0 ? `${priceCell(price, 'en-US')} ${cur}` : p.price_aed > 0 ? `${priceCell(p.price_aed, 'en-US')} AED` : p.price_usd > 0 ? `${priceCell(p.price_usd, 'en-US')} USD` : p.price_tjs > 0 ? `${priceCell(p.price_tjs, 'en-US')} TJS` : <span className="text-amber-600">без цены</span>}
                      </span>
                      <button onClick={e => duplicateProduct(p, e)} aria-label="Дублировать" className="p-1.5 rounded-lg text-slate-400"><Copy size={14} /></button>
                      {!hideDelete && (
                        <button onClick={e => { e.stopPropagation(); askDelete(p); }} aria-label="Удалить" className="p-1.5 rounded-lg text-slate-400"><Trash2 size={14} /></button>
                      )}
                    </div>
                    <span className="col-span-2 md:col-span-1 text-xs text-slate-500 truncate" title={p.description}>
                      <span className="md:hidden font-semibold text-slate-700">{[p.brand, p.origin].filter(Boolean).join(' · ')}{p.description ? ' — ' : ''}</span>{p.description || <span className="text-slate-300">—</span>}
                    </span>
                    <span className="hidden md:block text-xs font-semibold text-slate-700 truncate">{p.brand || '—'}</span>
                    <span className="hidden md:block text-xs text-slate-500 truncate">{p.origin || '—'}</span>
                    <span className="hidden md:block text-center"><span className="text-[10px] font-bold text-slate-500 bg-slate-200/70 px-1.5 py-0.5 rounded">{p.uom}</span></span>
                    <div className="hidden md:block text-right" onClick={e => { e.stopPropagation(); if (!editing) setEditPrice({ id: p.id, value: price > 0 ? String(price) : '' }); }}>
                      {editing ? (
                        <input autoFocus type="text" inputMode="decimal" value={editPrice.value}
                          onChange={e => setEditPrice({ id: p.id, value: e.target.value })}
                          onFocus={e => e.target.select()}
                          onBlur={() => void commitPrice(p)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                            if (e.key === 'Escape') { e.stopPropagation(); setEditPrice(null); }
                          }}
                          className="w-full rounded-md border border-slate-900 bg-white px-1.5 py-0.5 text-right text-sm font-semibold tabular-nums text-slate-900 outline-none" />
                      ) : (
                        <span title="Нажмите, чтобы изменить цену"
                          className={`inline-block w-full rounded-md px-1.5 py-0.5 text-sm tabular-nums cursor-text hover:bg-white hover:ring-1 hover:ring-slate-300 ${price > 0 ? 'font-semibold text-slate-900' : 'text-slate-300'}`}>
                          {price > 0 ? priceCell(price, 'en-US') : '—'}
                        </span>
                      )}
                    </div>
                    <span className="hidden md:block text-right text-[11px] tabular-nums"
                      title={hasPrice ? (stale ? `Цена не менялась ${age} дн.` : 'Дата последнего изменения цены') : undefined}>
                      {hasPrice
                        ? <span className={stale ? 'rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-700' : 'text-slate-400'}>{shortDate(p.updated_at)}</span>
                        : <span className="text-slate-300">—</span>}
                    </span>
                    <div className="hidden md:flex items-center justify-end gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button onClick={e => duplicateProduct(p, e)} title="Дублировать"
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-white transition-all"><Copy size={14} /></button>
                      {!hideDelete && (
                        <button onClick={e => { e.stopPropagation(); askDelete(p); }} title="Удалить"
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-white transition-all"><Trash2 size={14} /></button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between px-1 pt-3 text-xs text-slate-400">
              <span>Показано {visible.length.toLocaleString('ru-RU')} из {shownTotal.toLocaleString('ru-RU')}</span>
              {hasMore && <span>{loadingMore ? 'Загрузка…' : 'Листайте вниз — остальные подгрузятся сами'}</span>}
            </div>
            {hasMore && <div ref={moreRef} className="h-px" />}
          </div>
        )}
      </div>

      {/* Bulk action */}
      {bulk && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-center justify-center p-4" onClick={() => { if (!bulkBusy) setBulk(null); }}>
          <div className="bg-white rounded-2xl p-5 w-full max-w-sm shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-slate-900">
              {bulk === 'price' ? `Изменить цену ${cur}` : bulk === 'brand' ? 'Изменить бренд' : bulk === 'origin' ? 'Изменить страну' : 'Удалить товары?'}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {bulk === 'price'
                ? `Выбрано ${pickedRows.length}, из них с ценой ${cur}: ${pickedRows.filter(p => Number(p[priceKey]) > 0).length}. Введите процент: 10 — поднять на 10%, -5 — снизить на 5%.`
                : bulk === 'delete'
                  ? `Будет удалено товаров: ${pickedRows.length}. Восстановить их нельзя.`
                  : `Новое значение получат выбранные товары: ${pickedRows.length}.`}
            </p>
            {bulk !== 'delete' && (
              <>
                <input autoFocus type="text" value={bulkValue} onChange={e => setBulkValue(e.target.value)}
                  inputMode={bulk === 'price' ? 'decimal' : 'text'}
                  list={bulk === 'brand' ? 'product-brands-bulk' : bulk === 'origin' ? 'product-origins-bulk' : undefined}
                  onKeyDown={e => { if (e.key === 'Enter') void applyBulk(pickedRows); }}
                  placeholder={bulk === 'price' ? 'Например, 10 или -5' : bulk === 'brand' ? 'Бренд' : 'Страна'}
                  className={`${inputCls} mt-3`} />
                <datalist id="product-brands-bulk">{brands.map(b => <option key={b} value={b} />)}</datalist>
                <datalist id="product-origins-bulk">{origins.map(o => <option key={o} value={o} />)}</datalist>
              </>
            )}
            <div className="flex gap-2 mt-4">
              <button onClick={() => setBulk(null)} disabled={bulkBusy}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-colors disabled:opacity-60">Отмена</button>
              <button onClick={() => void applyBulk(pickedRows)} disabled={bulkBusy || (bulk !== 'delete' && !bulkValue.trim())}
                className={`flex-1 py-2.5 rounded-xl text-sm font-semibold text-white transition-colors disabled:opacity-50 ${bulk === 'delete' ? 'bg-rose-500 hover:bg-rose-600' : 'bg-slate-900 hover:bg-slate-800'}`}>
                {bulk === 'delete' ? (bulkBusy ? 'Удаление…' : 'Удалить') : bulkBusy ? 'Сохранение…' : 'Применить'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Excel import */}
      {imp && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-center justify-center p-4" onClick={() => { if (imp.stage !== 'busy') setImp(null); }}>
          <div className={`bg-white rounded-2xl p-5 w-full shadow-2xl ${imp.stage === 'map' ? 'max-w-5xl' : 'max-w-md'}`} onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-slate-900">{imp.stage === 'map' ? 'Импорт товаров · какая колонка что означает' : 'Импорт товаров'}</h3>
            {imp.stage === 'map' && (() => {
              const { table, head, map, file } = imp;
              const width = Math.max(...table.map(r => r.length));
              const sample = table.slice(head + 1, head + 9);
              const setField = (i: number, field: ImportField | '') => setImp({ ...imp, map: Array.from({ length: width }, (_, j) => j === i ? field : (field && map[j] === field ? '' : (map[j] ?? ''))) });
              const hasArticle = map.includes('article');
              return (
                <>
                  <p className="text-xs text-slate-400 mt-1 truncate">{file} · строк: {table.length.toLocaleString('ru-RU')} · колонок: {width}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span>Заголовки в строке:</span>
                    <select value={head} onChange={e => { const h = Number(e.target.value); setImp({ ...imp, head: h }); }}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-slate-400">
                      <option value={-1}>нет заголовков</option>
                      {table.slice(0, 15).map((r, i) => <option key={i} value={i}>{i + 1}: {r.filter(Boolean).slice(0, 3).join(' · ').slice(0, 40)}</option>)}
                    </select>
                    <span className="text-slate-400">Для каждой колонки выберите, что это, или «Не добавлять».</span>
                  </div>
                  <div className="mt-3 max-h-[55vh] overflow-auto rounded-xl border border-slate-200">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-50">
                        <tr>
                          {Array.from({ length: width }, (_, i) => (
                            <th key={i} className="min-w-[130px] border-b border-slate-200 px-2 py-2 text-left align-top font-normal">
                              <select value={map[i] ?? ''} onChange={e => setField(i, e.target.value as ImportField | '')}
                                className={`w-full rounded-lg border px-2 py-1.5 text-xs font-semibold outline-none ${map[i] ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-slate-200 bg-white text-slate-400'}`}>
                                <option value="">Не добавлять</option>
                                {IMPORT_FIELDS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                              </select>
                              <div className="mt-1.5 truncate text-[11px] font-semibold text-slate-500" title={head >= 0 ? table[head][i] : undefined}>
                                {head >= 0 ? (table[head][i] || `Колонка ${i + 1}`) : `Колонка ${i + 1}`}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sample.map((r, ri) => (
                          <tr key={ri} className="border-t border-slate-100">
                            {Array.from({ length: width }, (_, i) => (
                              <td key={i} className={`max-w-[220px] truncate px-2 py-1.5 ${map[i] ? 'text-slate-800' : 'text-slate-300'}`} title={r[i]}>{r[i] || ''}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!hasArticle && <p className="mt-2 text-xs text-amber-600">Выберите колонку «Артикул» — по ней товар ищется в каталоге.</p>}
                  <div className="flex gap-2 mt-4">
                    <button onClick={() => setImp(null)}
                      className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-colors">Отмена</button>
                    <button onClick={() => void confirmMapping(file, table, head, map)} disabled={!hasArticle}
                      className="flex-1 py-2.5 rounded-xl bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 transition-colors disabled:opacity-40">Далее</button>
                  </div>
                </>
              );
            })()}
            {imp.stage === 'busy' && (
              <div className="flex items-center gap-3 py-6">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-slate-200 border-t-zinc-900" />
                <span className="text-sm text-slate-600">{imp.text}</span>
              </div>
            )}
            {imp.stage === 'error' && <p className="mt-3 text-xs text-rose-600 bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl">{imp.text}</p>}
            {imp.stage === 'preview' && (
              <>
                <p className="text-xs text-slate-400 mt-1 truncate">{imp.file} · колонки: {imp.parsed.columns.join(', ')}</p>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  {([['Новых', imp.plan.creates.length], ['Обновится', imp.plan.updates.length], ['Без изменений', imp.plan.same]] as [string, number][]).map(([l, n]) => (
                    <div key={l} className="rounded-xl bg-slate-100 px-2 py-3">
                      <div className="text-lg font-bold tabular-nums text-slate-900">{n.toLocaleString('ru-RU')}</div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{l}</div>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-slate-500">
                  Товар ищется по артикулу и бренду. Пустые ячейки ничего не стирают.
                  {imp.plan.priceUpdates > 0 && ` Цена изменится у ${imp.plan.priceUpdates.toLocaleString('ru-RU')}.`}
                  {imp.parsed.skipped > 0 && ` Пропущено строк без артикула: ${imp.parsed.skipped}.`}
                </p>
              </>
            )}
            {imp.stage === 'done' && (
              <p className="mt-3 text-sm text-slate-700">
                Создано: <b>{imp.created.toLocaleString('ru-RU')}</b> · обновлено: <b>{imp.updated.toLocaleString('ru-RU')}</b>
                {imp.failed > 0 && <span className="text-rose-600"> · не удалось: <b>{imp.failed.toLocaleString('ru-RU')}</b></span>}
              </p>
            )}
            {imp.stage !== 'busy' && imp.stage !== 'map' && (
              <div className="flex gap-2 mt-5">
                <button onClick={() => setImp(null)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-colors">
                  {imp.stage === 'preview' ? 'Отмена' : 'Закрыть'}
                </button>
                {imp.stage === 'preview' && (
                  <button onClick={() => void runImport(imp.plan)} disabled={imp.plan.creates.length + imp.plan.updates.length === 0}
                    className="flex-1 py-2.5 rounded-xl bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 transition-colors disabled:opacity-50">Импортировать</button>
                )}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Brand Picker Modal */}
      {showBrandPicker && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-end sm:items-center justify-center" onClick={() => setShowBrandPicker(false)}>
          <div className="bg-white w-full sm:max-w-md sm:rounded-2xl rounded-t-2xl max-h-[80vh] flex flex-col shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Filter size={16} className="text-slate-600" />
                <h3 className="text-sm font-bold text-slate-900">Выбрать бренд</h3>
              </div>
              <button onClick={() => setShowBrandPicker(false)} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-slate-100 transition-colors">
                <X size={16} className="text-slate-400" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-200">
              <div className="relative">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={brandSearch}
                  onChange={e => setBrandSearch(e.target.value)}
                  placeholder="Поиск бренда..."
                  autoFocus
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm text-slate-800 placeholder-slate-400 outline-none transition-all focus:border-zinc-900 focus:bg-white focus:ring-4 focus:ring-blue-50"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              {brandFilter.length > 0 && (
                <button
                  onClick={() => setBrandFilter([])}
                  className="w-full flex items-center justify-between px-5 py-3 hover:bg-slate-50 transition-colors border-b border-slate-100 sticky top-0 bg-white z-10"
                >
                  <span className="text-sm font-semibold text-rose-500 flex items-center gap-1.5">
                    <X size={14} /> Снять выделение
                  </span>
                  <span className="text-xs text-slate-400 font-medium">{brandFilter.length} выбрано</span>
                </button>
              )}

              {groupedBrands.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-400">Бренд не найден</div>
              ) : (
                groupedBrands.map(([letter, groupBrands]) => (
                  <div key={letter}>
                    <div className="px-5 py-1.5 text-[10px] font-bold text-slate-300 uppercase tracking-widest bg-slate-50 sticky top-0">{letter}</div>
                    {groupBrands.map(b => {
                      const checked = brandFilter.includes(b);
                      return (
                        <button
                          key={b}
                          onClick={() => setBrandFilter(prev => prev.includes(b) ? prev.filter(x => x !== b) : [...prev, b])}
                          className={`w-full flex items-center justify-between px-5 py-3 hover:bg-slate-50 transition-colors ${checked ? 'bg-slate-50' : ''}`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-all ${checked ? 'bg-accent-600 border-accent-600' : 'border-slate-300'}`}>
                              {checked && <Check size={11} className="text-white" />}
                            </span>
                            <span className={`text-sm truncate ${checked ? 'font-bold text-slate-900' : 'font-medium text-slate-700'}`}>{b}</span>
                          </div>
                          <span className="text-xs text-slate-400 font-medium flex-shrink-0 ml-2">{brandCounts[b] ?? 0}</span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Product form — centred dialog */}
      {showForm && !deleteTarget && createPortal(
        <div className="fixed inset-0 z-[9998] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-0 sm:p-4" onClick={closeForm}>
          <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-bold text-slate-900">{selected ? 'Редактировать товар' : 'Новый товар'}</h3>
                {selected && <p className="text-xs text-slate-400 mt-0.5" style={{ fontFamily: "'Golos Text', system-ui, sans-serif" }}>{selected.article}</p>}
              </div>
              <button onClick={closeForm} className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors"><X size={18} className="text-slate-500" /></button>
            </div>

            <div className="px-6 py-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-4">
              <Field icon={<Hash size={13} />} label="Part Number">
                <input type="text" value={form.article} autoFocus={!selected}
                  onChange={e => setForm(f => ({ ...f, article: e.target.value }))}
                  placeholder="SKU-001" className={`${inputCls} font-semibold`} style={{ fontFamily: "'Golos Text', system-ui, sans-serif" }} />
                {!selected && form.article.trim() && articleTaken && (
                  <p className="mt-1.5 text-[11px] text-amber-600">Такой артикул уже есть — будет создан дубликат</p>
                )}
              </Field>

              <Field icon={<Tag size={13} />} label="Brand">
                <input type="text" value={form.brand} list="product-brands"
                  onChange={e => setForm(f => ({ ...f, brand: e.target.value }))}
                  placeholder="Например, TOYOTA GENUINE" className={inputCls} />
                <datalist id="product-brands">{brands.map(b => <option key={b} value={b} />)}</datalist>
              </Field>

              <div className="sm:col-span-2">
                <Field icon={<Layers size={13} />} label="Description">
                  <textarea value={form.description} rows={2}
                    onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                    placeholder="Краткое описание товара" className={inputCls + ' resize-none'} />
                </Field>
              </div>

              <Field icon={<Globe size={13} />} label="COO (страна производства)">
                <input type="text" value={form.origin} list="product-origins"
                  onChange={e => setForm(f => ({ ...f, origin: e.target.value }))}
                  placeholder="Japan, China..." className={inputCls} />
                <datalist id="product-origins">{origins.map(o => <option key={o} value={o} />)}</datalist>
              </Field>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">UOM</label>
                <div className="flex p-1 rounded-xl bg-slate-100">
                  {(['PCS', 'CTN', 'SET'] as const).map(u => (
                    <button key={u} type="button" onClick={() => setForm(f => ({ ...f, uom: u }))}
                      className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-all ${form.uom === u ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{u}</button>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                  <DollarSign size={13} className="text-slate-400" />Цены
                </label>
                <div className="grid grid-cols-3 gap-3">
                  {([
                    { key: 'price_aed', label: 'AED' },
                    { key: 'price_usd', label: 'USD' },
                    { key: 'price_tjs', label: 'TJS' },
                  ] as const).map(({ key, label }) => (
                    <div key={key} className="relative">
                      <input type="number" min="0" step="0.01"
                        value={form[key] === 0 ? '' : form[key]}
                        onChange={e => setForm(f => ({ ...f, [key]: parseFloat(e.target.value) || 0 }))}
                        placeholder="0.00" className={`${inputCls} text-right tabular-nums pr-12`} />
                      <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">{label}</span>
                    </div>
                  ))}
                </div>
              </div>

              {selected && (
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">Продажи</label>
                  {sales === null ? (
                    <p className="text-xs text-slate-400">Загрузка…</p>
                  ) : sales.length === 0 ? (
                    <p className="text-xs text-slate-400">Этот товар ещё не продавался.</p>
                  ) : (
                    <div className="rounded-xl border border-slate-200 overflow-hidden">
                      <div className="bg-slate-100 px-3 py-2 text-xs text-slate-600">
                        Заказов: <b className="text-slate-900">{sales.length}</b> · всего <b className="text-slate-900">{sales.reduce((n, r) => n + r.quantity, 0).toLocaleString('ru-RU')}</b> {form.uom}
                        {' · '}последняя цена <b className="text-slate-900">{priceCell(sales[0].unit_price, 'en-US') || '0.00'} {sales[0].currency}</b>
                      </div>
                      {sales.slice(0, 6).map((r, k) => (
                        <div key={k} className="grid grid-cols-[62px_minmax(0,1fr)_auto_auto] items-center gap-3 border-t border-slate-100 px-3 py-1.5 text-xs">
                          <span className="tabular-nums text-slate-400">{shortDate(r.date)}</span>
                          <span className="truncate"><b className="text-slate-900">{r.client_code}</b> <span className="text-slate-500">{r.client}</span>{!r.confirmed && <span className="ml-1.5 text-[10px] text-slate-400">не подтверждён</span>}</span>
                          <span className="tabular-nums text-slate-500">{r.quantity.toLocaleString('ru-RU')} шт</span>
                          <span className="tabular-nums font-semibold text-slate-900">{priceCell(r.unit_price, 'en-US') || '0.00'} {r.currency}</span>
                        </div>
                      ))}
                      {sales.length > 6 && <div className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400">{`и ещё ${sales.length - 6}`}</div>}
                    </div>
                  )}
                </div>
              )}

              {formError && (
                <p className="sm:col-span-2 text-rose-600 text-xs bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl">{formError}</p>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200">
              <span className="hidden sm:block text-[11px] text-slate-400">{selected && !formChanged ? 'Esc — закрыть' : 'Enter — сохранить · Esc — закрыть'}</span>
              <div className="flex gap-2 ml-auto">
                <button onClick={closeForm} className="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50">Отмена</button>
                {selected && !hideDelete && !formChanged && !saving ? (
                  <button onClick={() => askDelete(selected)}
                    className="px-5 py-2.5 rounded-xl bg-rose-500 text-white text-sm font-bold hover:bg-rose-600 transition-all">Удалить</button>
                ) : (
                  <button onClick={saveProduct} disabled={saving}
                    className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 transition-all disabled:opacity-60">
                    {saving ? 'Сохранение...' : selected ? 'Сохранить' : 'Создать товар'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Delete confirmation */}
      {deleteTarget && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-5 w-full max-w-sm shadow-2xl">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 flex items-center justify-center flex-shrink-0">
                <Trash2 size={18} className="text-rose-500" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Удалить товар?</h3>
                <p className="text-xs text-slate-500 mt-0.5">«{deleteTarget.article}» будет удалён без возможности восстановления.</p>
              </div>
            </div>
            {deleteError && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-600">{deleteError}</p>}
            <div className="flex gap-2 mt-4">
              <button onClick={() => setDeleteTarget(null)} disabled={deleting}
                className="disabled:opacity-60 flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-colors">
                Отмена
              </button>
              <button onClick={() => void deleteProduct(deleteTarget.id)} disabled={deleting}
                className="disabled:opacity-60 flex-1 py-2.5 rounded-xl bg-rose-500 text-sm font-semibold text-white hover:bg-rose-600 transition-colors">
                {deleting ? 'Удаление…' : 'Удалить'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
}

const inputCls =
  'w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-4 focus:ring-blue-50 focus:border-zinc-900 focus:bg-white transition-all';

function Field({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
        <span className="text-slate-400">{icon}</span>
        {label}
      </label>
      {children}
    </div>
  );
}

function Kpi({ label, value, hint, tone, active, onClick }: { label: string; value: string; hint?: string; tone?: 'amber' | 'green'; active?: boolean; onClick?: () => void }) {
  return (
    <div onClick={onClick} role={onClick ? 'button' : undefined}
      className={`min-w-0 rounded-[18px] bg-white px-5 py-4 shadow-[0_1px_2px_rgb(0_0_0_/_0.05),0_0_0_0.5px_rgb(0_0_0_/_0.04)] ${active ? 'ring-2 ring-accent-500' : ''} ${onClick ? 'cursor-pointer transition-shadow hover:shadow-[0_6px_20px_rgb(0_0_0_/_0.08)]' : ''}`}>
      <div className="text-[13px] font-medium text-zinc-500">{label}</div>
      <div className={`mt-1 text-[24px] font-semibold tracking-[-0.02em] tabular-nums ${tone === 'amber' ? 'text-amber-600' : tone === 'green' ? 'text-emerald-700' : 'text-slate-900'}`}>{value}</div>
      {hint && <div className="mt-0.5 truncate text-[12px] text-zinc-400">{hint}</div>}
    </div>
  );
}
