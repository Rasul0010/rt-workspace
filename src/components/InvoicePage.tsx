import Bones from './Bones';
import { useState, useEffect, useRef, useMemo } from 'react';
import { lang } from '../lib/lang';
import { createPortal } from 'react-dom';
import {
  Receipt, ChevronRight, X, FileSpreadsheet, FileText as FilePdf,
  Pencil, Truck, CreditCard, Archive, ArchiveRestore, Search,
  Camera, Download, Trash2, ImageOff, Plus as PlusIcon, RotateCcw, Trash,
  Copy, ChevronUp, ChevronDown, Check, AlertTriangle, Package, Save, Play,
  Layers, ChevronLeft, MousePointerClick,
} from 'lucide-react';
import type * as XLSX from 'xlsx-js-style';
import SupplierInput from './SupplierInput';
import AskPayment, { AskNotes } from './AskPayment';
import { useOrderDues } from '../lib/useOrderDues';
import { askedDay } from '../lib/paymentRequests';
import { downloadBlob } from '../lib/download';
import { useMediaLinks } from '../lib/mediaLinks';
import { setOrderGroup } from '../lib/orderGroup';
import { joinSupParts, parseExpenseLabels, serializeExpenseLabels, invoicePayment, partialPayments, partialPaid, supplierPaidDate, supplierPaidHow, offerKey, PAID_HOW, type PaidHow, type PartPayment, type ExpenseLabels, proformaZone, proformaDeliveryAddress, DELIVERY_ZONES, ORDER_TYPES, proformaOrderType, orderTypeLabel, DEFAULT_COST_LABEL, DEFAULT_DELIVERY_LABEL, DEFAULT_DELIVERY_DOC_LABEL } from '../lib/expenseLabels';
import { spread } from '../lib/supplierSums';
import { supabase, type Proforma, type ProformaItem, type Client } from '../lib/supabase';
import { takeOpenProforma, takeOpenArchive } from '../lib/openProforma';
import { openOrderChat, setOpenOrder } from '../lib/openOrder';
import { MessageCircle } from 'lucide-react';
import ProformaForm from './ProformaForm';

interface InvoicePhoto {
  id: string;
  proforma_id: string;
  storage_path: string;
  filename: string;
  created_at: string;
}

interface InvoiceVideo {
  id: string;
  proforma_id: string;
  storage_path: string;
  filename: string;
  created_at: string;
}

type View = 'list' | 'archive' | 'detail' | 'edit' | 'trash';

interface MergeSmeta extends Proforma {
  _itemCount: number;
  _total: number;
}

const TAX_RATE = 5;
// «Оплата поставщикам»: Оплачено · Поставщик · Скидка · Кол-во · Сумма · НДС · Excel
/** Min widths of the invoice table columns when Cost is shown (the table scrolls sideways, like the smeta). */
const INV_COL_MIN: Record<string, number> = {
  number: 40, brand: 190, article: 150, description: 320, qty: 70, uom: 70, price: 110, total: 120,
  cost: 120, costTotal: 130, supplier: 140, profit: 120,
};
const SUP_COLS = 'md:grid-cols-[140px_minmax(0,1fr)_76px_142px_76px_130px_126px_96px_24px]';
/** «1 позиция», «4 позиции», «5 позиций». */
function positionsLabel(n: number): string {
  const m10 = n % 10, m100 = n % 100;
  const w = m10 === 1 && m100 !== 11 ? 'позиция' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'позиции' : 'позиций';
  return `${n} ${n !== 1 && lang === 'en' ? 'позиций' : w}`;
}
// Editable cell of the invoice table (edit mode): looks like plain text, no border or spinners
const CELL_IN = 'w-full bg-transparent border-0 p-0 m-0 [font:inherit] [color:inherit] [letter-spacing:inherit] placeholder-gray-300 rounded-sm outline-none focus:outline-none focus:ring-0 focus:bg-amber-50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
/** Price cell in edit mode: shows 27.00 like the plain table, the raw number while typing. */
function MoneyCell({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value ? value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
  return (
    <input inputMode="decimal" value={shown} placeholder="0.00"
      onFocus={() => setText(value ? String(value) : '')}
      onBlur={() => setText(null)}
      onChange={e => { setText(e.target.value); const n = parseFloat(e.target.value.replace(',', '.')); onChange(isNaN(n) ? 0 : n); }}
      className={`${CELL_IN} text-right`} />
  );
}
const invLabelCls = 'block text-[11px] font-medium text-gray-500 mb-1.5';
const invInputCls = 'w-full h-[38px] px-3 rounded-xl border border-gray-200 text-sm text-gray-800 placeholder-gray-300 bg-white focus:outline-none focus:ring-2 focus:ring-gray-800 focus:border-transparent transition-all disabled:bg-gray-50 disabled:text-gray-800 disabled:opacity-100 disabled:cursor-default';
const currencySymbol: Record<string, string> = { USD: '$', AED: 'د.إ', EUR: '€', GBP: '£' };
export default function InvoicePage({ owner, role, onReturn }: { owner: string; role: 'admin' | 'assistant'; onReturn?: () => void }) {
  // Opened from another section (e.g. «Запросы»): «Закрыть» goes back there.
  const [openedFromOutside, setOpenedFromOutside] = useState(false);
  // The open order is read-only until «Изменить»: payment, delivery, return, type, files…
  const [unlocked, setUnlocked] = useState(false);
  const locked = !unlocked;
  // «Изменить» → every change on the page is a draft; «Сохранить» writes it all,
  // leaving without «Сохранить» drops it. editOrig = the order and lines as saved.
  const [editOrig, setEditOrig] = useState<{ sel: Proforma; items: ProformaItem[] } | null>(null);
  const [proformas, setProformas] = useState<Proforma[]>([]);
  const [archived, setArchived] = useState<Proforma[]>([]);
  const [trashed, setTrashed] = useState<Proforma[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>('list');
  const [selected, setSelected] = useState<Proforma | null>(null);
  const [items, setItems] = useState<ProformaItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [showCost, setShowCost] = useState(false);
  // «Hide profit» was removed: profit is shown only together with the cost («Show»)
  const hideProfit = false;
  const [hoveredColumn, setHoveredColumn] = useState<string | null>(null);
  const canShowCost = role === 'admin' && showCost;
  const dueOf = useOrderDues(owner, selected, items, role === 'admin' && view === 'detail');
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [returnConfirm, setReturnConfirm] = useState(false);
  const [returnChoice, setReturnChoice] = useState(false);
  const [delivery, setDelivery] = useState({ date: '', location: '', zone: '', type: '', qty: '', deliverer: '' });
  const [savingDelivery, setSavingDelivery] = useState(false);
  const [photos, setPhotos] = useState<InvoicePhoto[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<InvoicePhoto | null>(null);
  const [videos, setVideos] = useState<InvoiceVideo[]>([]);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [lightboxVideo, setLightboxVideo] = useState<InvoiceVideo | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [duplicating, setDuplicating] = useState(false);
  const [paidDate, setPaidDate] = useState('');
  const [deliveredDate, setDeliveredDate] = useState('');
  const [editingDeliveredDate, setEditingDeliveredDate] = useState(false);
  const [depositAmount, setDepositAmount] = useState(0);
  const [savingDeposit, setSavingDeposit] = useState(false);
  const [discountMode, setDiscountMode] = useState<'percent' | 'fixed'>('percent');
  const [discountPercent, setDiscountPercent] = useState(0);
  const [discountFixed, setDiscountFixed] = useState(0);
  const [taxEnabled, setTaxEnabled] = useState(false);
  const [extraDeliveryCost, setExtraDeliveryCost] = useState(0);
  const [extraDeliveryLabel, setExtraDeliveryLabel] = useState('');
  const [deliveryLabelVal, setDeliveryLabelVal] = useState('');
  const [extraExpensesVal, setExtraExpensesVal] = useState(0);
  const [notesVal, setNotesVal] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [editingNumber, setEditingNumber] = useState(false);
  const [numberVal, setNumberVal] = useState('');
  const [savingNumber, setSavingNumber] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const saveDeliveryRef = useRef<() => void>(() => {});

  const [showMerge, setShowMerge] = useState(false);
  const [mergeClients, setMergeClients] = useState<Client[]>([]);
  const [mergeSelectedClient, setMergeSelectedClient] = useState<Client | null>(null);
  const [mergeSmetas, setMergeSmetas] = useState<MergeSmeta[]>([]);
  const [mergeSelectedIds, setMergeSelectedIds] = useState<Set<string>>(new Set());
  const [mergeLoading, setMergeLoading] = useState(false);
  const [mergeCreating, setMergeCreating] = useState(false);
  const [mergeClientSearch, setMergeClientSearch] = useState('');

  useEffect(() => { fetchAll(); }, []);
  // Opened from another section (e.g. the smeta number on a request): show that invoice.
  const openInitRef = useRef(false);
  useEffect(() => {
    // Once per mount (React dev mode runs effects twice; the request is read only once)
    if (openInitRef.current) return;
    openInitRef.current = true;
    const id = takeOpenProforma();
    const archive = takeOpenArchive();
    if (!id) {
      if (archive) setView('archive');
      // Nothing to open: the old card list is not used any more — back to «Заказы»
      else if (onReturn) onReturn();
      return;
    }
    void supabase.from('proformas').select('*').eq('id', id).maybeSingle()
      .then(({ data }) => { if (data) { setOpenedFromOutside(true); setView('detail'); void openDetail(data as Proforma); } });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { saveDeliveryRef.current = saveDelivery; });
  // Leaving an order or the archive goes back to the combined «Заказы» table, not to the old card list.
  const prevViewRef = useRef(view);
  useEffect(() => {
    const prev = prevViewRef.current;
    prevViewRef.current = view;
    if (view === 'list' && prev !== 'list' && onReturn) { setOpenedFromOutside(false); onReturn(); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault();
        if (view === 'list' || view === 'archive') {
          searchRef.current?.focus();
          searchRef.current?.select();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (lightboxPhoto) { setLightboxPhoto(null); return; }
    if (lightboxVideo) { setLightboxVideo(null); return; }
        if (view === 'detail' && unlocked) return; // editing: leave only with «Закрыть» / «Отмена»
        if (view === 'detail' || view === 'edit') setView(selected?.archived ? 'archive' : 'list');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, lightboxPhoto, lightboxVideo, selected, unlocked]);
  useEffect(() => (view === 'detail' && selected ? setOpenOrder({ id: selected.id, client: selected.client_code ?? '', number: selected.number ?? '', archived: selected.archived, confirmed: true, dirty: unlocked }) : undefined), [view, selected, unlocked]);

  async function fetchAll() {
    setLoading(true);
    const { data } = await supabase
      .from('proformas').select('*').eq('confirmed', true)
      .eq('owner', owner)
      .order('sort_order')
      .order('confirmed_at', { ascending: false });
    if (data) {
      const all = data as Proforma[];
      setProformas(all.filter(p => !p.archived && !p.trashed));
      setArchived(all.filter(p => p.archived && !p.trashed));
      setTrashed(all.filter(p => p.trashed));
    }
    setLoading(false);
  }

  async function openMergeModal() {
    setShowMerge(true);
    setMergeSelectedClient(null);
    setMergeSelectedIds(new Set());
    setMergeSmetas([]);
    setMergeClientSearch('');
    setMergeLoading(true);
    const { data } = await supabase.from('clients').select('*').eq('owner', owner).order('name').limit(1000);
    if (data) setMergeClients(data as Client[]);
    setMergeLoading(false);
  }

  async function selectMergeClient(client: Client) {
    setMergeSelectedClient(client);
    setMergeSelectedIds(new Set());
    setMergeLoading(true);
    const { data: smetas } = await supabase
      .from('proformas').select('*')
      .eq('confirmed', false)
      .eq('trashed', false)
      .eq('owner', owner)
      .eq('client_code', client.code)
      .order('created_at', { ascending: false });
    if (smetas) {
      const enriched = await Promise.all((smetas as Proforma[]).map(async p => {
        const { data: itemsData } = await supabase
          .from('proforma_items').select('quantity, unit_price')
          .eq('proforma_id', p.id).eq('owner', owner);
        const itemCount = (itemsData ?? []).length;
        const total = (itemsData ?? []).reduce((s, i) => s + (i as { quantity: number; unit_price: number }).quantity * (i as { quantity: number; unit_price: number }).unit_price, 0);
        return { ...p, _itemCount: itemCount, _total: total } as MergeSmeta;
      }));
      setMergeSmetas(enriched);
    } else {
      setMergeSmetas([]);
    }
    setMergeLoading(false);
  }

  function toggleMergeSmeta(id: string) {
    setMergeSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function createMergedInvoice() {
    if (!mergeSelectedClient || mergeSelectedIds.size === 0) return;
    setMergeCreating(true);

    const selectedSmetas = mergeSmetas.filter(s => mergeSelectedIds.has(s.id));
    const firstCurrency = selectedSmetas[0]?.currency ?? 'AED';

    let allItems: ProformaItem[] = [];
    for (const s of selectedSmetas) {
      const { data: itemsData } = await supabase
        .from('proforma_items').select('*')
        .eq('proforma_id', s.id).eq('owner', owner)
        .order('sort_order');
      if (itemsData) allItems = allItems.concat(itemsData as ProformaItem[]);
    }

    const sub = allItems.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    // The tax of the chosen smetas goes on into the invoice
    const taxPct = selectedSmetas.some(s => (s.tax_percent ?? 0) > 0) ? TAX_RATE : 0;

    // Build number from selected smeta numbers: first full + /suffix for each subsequent
    const smetaNums = selectedSmetas.map(s => s.number ?? '');
    let newNumber: string;
    if (smetaNums.length === 0) {
      newNumber = 'INV';
    } else if (smetaNums.length === 1) {
      newNumber = smetaNums[0];
    } else {
      const first = smetaNums[0];
      const suffixes = smetaNums.slice(1).map(n => {
        let i = 0;
        while (i < first.length && i < n.length && first[i] === n[i]) i++;
        return n.slice(i) || n;
      });
      newNumber = first + '/' + suffixes.join('/');
    }

    const parts = joinSupParts(selectedSmetas.map(s => s.extra_delivery_label));
    const { data: newProforma } = await supabase.from('proformas').insert([{
      number: newNumber,
      client: mergeSelectedClient.name,
      client_code: mergeSelectedClient.code,
      currency: firstCurrency,
      discount_percent: 0,
      discount_mode: 'percent',
      discount_fixed: 0,
      tax_percent: taxPct,
      purchase_tax_global: false,
      total_amount: sub * (1 + taxPct / 100),
      notes: '',
      confirmed: true,
      confirmed_at: new Date().toISOString(),
      extra_delivery_cost: 0,
      extra_delivery_label: parts ? serializeExpenseLabels({ cost: '', delivery: '', supParts: parts }) : null,
      extra_cost_on_invoice: true,
      extra_expenses: 0,
      deposit_amount: 0,
      paid: false,
      delivered: false,
      archived: false,
      trashed: false,
      merged_from: selectedSmetas.map(s => s.id),
      owner,
    }]).select().maybeSingle();

    if (newProforma) {
      const newId = (newProforma as Proforma).id;
      if (allItems.length > 0) {
        const newItems = allItems.map((item, idx) => ({
          article: item.article,
          brand: item.brand,
          description: item.description,
          origin: item.origin,
          uom: item.uom,
          quantity: item.quantity,
          unit_price: item.unit_price,
          sort_order: idx,
          purchase_price: item.purchase_price ?? 0,
          supplier: item.supplier ?? '',
          supplier_payment: item.supplier_payment ?? 0,
          purchase_tax_enabled: item.purchase_tax_enabled ?? false,
          supplier_paid: item.supplier_paid ?? false,
          supplier_discount_percent: item.supplier_discount_percent ?? 0,
          supplier_discount_fixed: item.supplier_discount_fixed ?? 0,
          supplier_discount_mode: item.supplier_discount_mode ?? 'percent',
          product_id: item.product_id,
          proforma_id: newId,
          owner,
        }));
        await supabase.from('proforma_items').insert(newItems);
      }

      if (mergeSelectedClient.code) {
        const { data: clientData } = await supabase
          .from('clients').select('id').eq('code', mergeSelectedClient.code).maybeSingle();
        if (clientData) {
          await supabase.from('client_transactions').upsert([{
            client_id: (clientData as { id: string }).id,
            proforma_id: newId,
            date: new Date().toISOString().slice(0, 10),
            amount: sub,
            details: `Счёт ${newNumber}`,
            owner,
          }], { onConflict: 'proforma_id' });
        }
      }

      await supabase.from('requests')
        .update({ status: 'confirmed', updated_at: new Date().toISOString() })
        .eq('proforma_id', newId).eq('archived', false);

      // Mark source smetas as merged (hide from Smeta section, keep for potential restore)
      for (const s of selectedSmetas) {
        await supabase.from('proformas').update({ merged_into: newId }).eq('id', s.id);
      }
    }

    setMergeCreating(false);
    setShowMerge(false);
    await fetchAll();
    if (newProforma) openDetail(newProforma as Proforma);
  }

  async function returnToDetail(id: string) {
    await fetchAll();
    const { data } = await supabase.from('proformas').select('*').eq('id', id).maybeSingle();
    setView('detail');
    if (data) await openDetail(data as Proforma);
  }

  async function openDetail(p: Proforma) {
    setUnlocked(false);
    setEditOrig(null);
    setSelected(p);
    setDelivery({
      date: p.delivery_date ?? '',
      location: proformaDeliveryAddress(p), // «Delivery location» — typed by hand, empty until filled
      zone: proformaZone(p),                 // «Местоположение»
      type: p.delivery_type ?? '',
      qty: p.delivery_qty ?? '',
      deliverer: p.deliverer ?? '',
    });
    setPaidDate(p.paid_at ? new Date(p.paid_at).toLocaleDateString('en-CA') : new Date().toISOString().slice(0, 10));
    setDeliveredDate(p.delivered_at ? new Date(p.delivered_at).toLocaleDateString('en-CA') : new Date().toISOString().slice(0, 10));
    setShowPartForm(false);
    setEditingDeliveredDate(false);
    setEditingNumber(false);
    setNumberVal(p.number);
    setDepositAmount(p.deposit_amount ?? 0);
    setDiscountMode(p.discount_mode ?? 'percent');
    setDiscountPercent(p.discount_percent ?? 0);
    setDiscountFixed(p.discount_fixed ?? 0);
    setTaxEnabled((p.tax_percent ?? 0) > 0);
    setExtraDeliveryCost(p.extra_delivery_cost ?? 0);
    setExtraDeliveryLabel(parseExpenseLabels(p.extra_delivery_label).cost);
    setDeliveryLabelVal(parseExpenseLabels(p.extra_delivery_label).delivery);
    setExtraExpensesVal(p.extra_expenses ?? 0);
    setNotesVal(p.notes ?? '');
    setView('detail');
    setLoadingItems(true);
    const media = Promise.all([
      supabase.from('invoice_photos').select('*').eq('proforma_id', p.id).eq('owner', owner).order('created_at'),
      supabase.from('invoice_videos').select('*').eq('proforma_id', p.id).eq('owner', owner).order('created_at'),
    ]);
    const { data } = await supabase.from('proforma_items').select('*').eq('proforma_id', p.id).eq('owner', owner).order('sort_order');
    if (data) setItems(data as ProformaItem[]);
    setLoadingItems(false);
    const [{ data: photoData }, { data: videoData }] = await media;
    if (photoData) setPhotos(photoData as InvoicePhoto[]);
    else setPhotos([]);
    if (videoData) setVideos(videoData as InvoiceVideo[]);
    else setVideos([]);
  }

  const photoLinks = useMediaLinks('invoice-photos', photos.map(p => p.storage_path));
  const videoLinks = useMediaLinks('invoice-videos', videos.map(v => v.storage_path));

  // Supabase free plan: one file up to 50 MB (bigger uploads fail with «Payload too large»).
  const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
  const fmtMb = (b: number) => `${(b / 1024 / 1024).toFixed(b >= 10 * 1024 * 1024 ? 0 : 1)} МБ`;

  async function uploadPhotos(files: FileList | File[]) {
    if (!selected || photos.length >= 10) return;
    setUploadingPhoto(true);
    const remaining = 10 - photos.length;
    const toUpload = Array.from(files).slice(0, remaining);
    const failed: string[] = [];
    for (const file of toUpload) {
      if (file.size > MAX_UPLOAD_BYTES) { failed.push(`${file.name} — ${fmtMb(file.size)}, больше ${fmtMb(MAX_UPLOAD_BYTES)}`); continue; }
      const path = `${selected.id}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error } = await supabase.storage.from('invoice-photos').upload(path, file, { contentType: file.type || undefined });
      if (error) { failed.push(`${file.name} — ${error.message}`); continue; }
      const { data, error: rowError } = await supabase.from('invoice_photos').insert([{
        proforma_id: selected.id, storage_path: path, filename: file.name, owner,
      }]).select().maybeSingle();
      if (rowError || !data) { failed.push(`${file.name} — ${rowError?.message ?? 'не сохранено'}`); continue; }
      setPhotos(prev => [...prev, data as InvoicePhoto]);
    }
    setUploadingPhoto(false);
    if (failed.length) alert(`Не загружено фото:\n${failed.join('\n')}`);
  }

  async function deletePhoto(photo: InvoicePhoto) {
    await supabase.storage.from('invoice-photos').remove([photo.storage_path]);
    await supabase.from('invoice_photos').delete().eq('id', photo.id);
    setPhotos(prev => prev.filter(p => p.id !== photo.id));
    if (lightboxPhoto?.id === photo.id) setLightboxPhoto(null);
  }

  async function deleteVideo(video: InvoiceVideo) {
    await supabase.storage.from('invoice-videos').remove([video.storage_path]);
    await supabase.from('invoice_videos').delete().eq('id', video.id);
    setVideos(prev => prev.filter(v => v.id !== video.id));
    if (lightboxVideo?.id === video.id) setLightboxVideo(null);
  }

  // Photos and videos share one upload button: files are split by type.
  const [downloadingAll, setDownloadingAll] = useState(false);
  const uploadingMedia = uploadingPhoto || uploadingVideo;
  const canAddMedia = photos.length < 10;

  async function uploadMedia(files: FileList | File[]) {
    const list = Array.from(files);
    // Some browsers give no MIME type for .mov / .heic etc.: fall back to the extension.
    const ext = (f: File) => (f.name.split('.').pop() ?? '').toLowerCase();
    const isVideo = (f: File) => f.type.startsWith('video/') || (!f.type && ['mp4', 'mov', 'm4v', '3gp', 'avi', 'mkv', 'webm'].includes(ext(f)));
    const isImage = (f: File) => f.type.startsWith('image/') || (!f.type && ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif'].includes(ext(f)));
    const images = list.filter(isImage);
    const vids = list.filter(f => !isImage(f) && isVideo(f));
    const skipped = list.filter(f => !isImage(f) && !isVideo(f));
    if (images.length) await uploadPhotos(images);
    // Only photos are uploaded now.
    if (vids.length) alert(`Видео не загружаются — только фото:\n${vids.map(f => f.name).join('\n')}`);
    if (skipped.length) alert(`Не загружено (это не фото):\n${skipped.map(f => f.name).join('\n')}`);
  }

  // Save one stored photo/video to the computer (a real download, not a new tab).
  async function downloadMedia(bucket: 'invoice-photos' | 'invoice-videos', path: string, filename: string) {
    try {
      const { data, error } = await supabase.storage.from(bucket).download(path);
      if (error || !data) throw error ?? new Error('empty file');
      downloadBlob(data, filename || path.split('/').pop() || 'file');
    } catch (err) {
      alert('Не удалось скачать файл: ' + (err instanceof Error ? err.message : String(err)));
    }
  }

  async function downloadAllMedia() {
    if (downloadingAll) return;
    setDownloadingAll(true);
    try {
      for (const p of photos) await downloadMedia('invoice-photos', p.storage_path, p.filename);
      for (const v of videos) await downloadMedia('invoice-videos', v.storage_path, v.filename);
    } finally {
      setDownloadingAll(false);
    }
  }

  // Deletes all accounting entries for an invoice.
  // Handles both old entries (proforma_id=null, matched by details text) and new ones.
  async function deleteAccountingEntries(proformaId: string, invoiceNumber: string, clientCode: string | null | undefined) {
    // Delete entries linked by proforma_id (new entries)
    await supabase.from('client_transactions').delete().eq('proforma_id', proformaId);
    // Also delete old entries that have proforma_id=null but match by client+details
    if (clientCode) {
      const { data: cd } = await supabase.from('clients').select('id').eq('code', clientCode).maybeSingle();
      if (cd) {
        await supabase.from('client_transactions').delete()
          .eq('client_id', (cd as { id: string }).id)
          .ilike('details', `%счёту ${invoiceNumber}`);
      }
    }
  }

  async function syncRequestCheck(check: 'check_paid' | 'check_delivered' | 'check_suppliers_paid' | 'check_archived', value: boolean, proformaId: string): Promise<void> {
    await supabase.from('requests').update({ [check]: value, updated_at: new Date().toISOString() }).eq('proforma_id', proformaId).eq('owner', owner).eq('archived', false);
  }

  async function toggleStatus(field: 'paid' | 'delivered') {
    if (!selected || locked) return;
    const newVal = !selected[field];
    const today = new Date().toISOString().slice(0, 10);
    const dateField = field === 'paid' ? 'paid_at' : 'delivered_at';
    draftSel({ [field]: newVal, [dateField]: newVal ? new Date(today + 'T00:00:00').toISOString() : null } as Partial<Proforma>);
    if (field === 'paid' && newVal) setPaidDate(today);
    if (field === 'delivered' && newVal) setDeliveredDate(today);
  }

  // Draft changes of the open order (written by «Сохранить»)
  function draftSel(patch: Partial<Proforma>) {
    setSelected(cur => (cur ? { ...cur, ...patch } : cur));
  }
  // ── Change of the order currency (edit mode) ──
  // to = new currency, rate = how much of it one unit of the current currency is,
  // withCost = also convert purchase prices (else only the selling prices).
  const [curChange, setCurChange] = useState<{ to: Proforma['currency']; rate: string; withCost: boolean } | null>(null);
  function applyCurrencyChange() {
    if (!selected || !curChange) return;
    const r = parseFloat(curChange.rate.replace(',', '.'));
    if (!(r > 0)) return;
    const k = (n: number | null | undefined) => Math.round((n ?? 0) * r * 100) / 100;
    const withCost = curChange.withCost;
    setItems(prev => prev.map(i => ({
      ...i,
      unit_price: k(i.unit_price),
      ...(withCost ? { purchase_price: k(i.purchase_price), supplier_discount_fixed: k(i.supplier_discount_fixed) } : {}),
    })));
    // Amounts the client sees / pays are in the order currency too
    setDiscountFixed(v => k(v));
    setExtraExpensesVal(v => k(v));
    setDepositAmount(v => k(v));
    if (withCost) setExtraDeliveryCost(v => k(v));
    const lab = parseExpenseLabels(selected.extra_delivery_label);
    const patch: Partial<ExpenseLabels> = {};
    if (lab.paid !== undefined) patch.paid = k(lab.paid);
    if (withCost && lab.supParts) patch.supParts = Object.fromEntries(Object.entries(lab.supParts).map(([n, l]) => [n, l.map(p => ({ ...p, a: k(p.a) }))]));
    if (lab.payments?.length) patch.payments = lab.payments.map(p => ({ ...p, a: k(p.a) }));
    if (withCost && lab.offers) patch.offers = Object.fromEntries(Object.entries(lab.offers).map(([key, list]) => [key, list.map(o => ({ ...o, price: k(o.price) }))]));
    draftSel({ currency: curChange.to, extra_delivery_label: serializeExpenseLabels({ ...lab, ...patch }) });
    setCurChange(null);
  }

  function draftLabel(patch: Partial<ExpenseLabels>) {
    setSelected(cur => (cur ? { ...cur, extra_delivery_label: serializeExpenseLabels({ ...parseExpenseLabels(cur.extra_delivery_label), ...patch }) } : cur));
  }

  // ── Amount received when marked «Оплачено» ──
  // Default: the invoice amount (total − deposit). «Другая сумма» may be more:
  // the difference stays as the client's credit in the Statement of Account.
  // null = not typed: the field shows the invoice amount.
  const [customPaidInput, setCustomPaidInput] = useState<string | null>(null);
  const [savingPaidAmount, setSavingPaidAmount] = useState(false);
  useEffect(() => {
    const custom = parseExpenseLabels(selected?.extra_delivery_label).paid;
    // Keep what is being typed («12.» stays) while it matches the stored amount.
    setCustomPaidInput(prev => {
      const p = prev === null ? NaN : parseFloat(prev.replace(',', '.'));
      if (custom !== undefined && !isNaN(p) && Math.abs(p - custom) < 0.005) return prev;
      if (custom === undefined && prev !== null && (prev.trim() === '' || isNaN(p))) return prev;
      return custom !== undefined ? String(custom) : null;
    });
  }, [selected?.id, selected?.extra_delivery_label]);

  /** amount = null → back to the invoice amount. */
  // Order type from the header switch: Cash Sales / NA / B2B. Saved at once; the request
  // moves with it (NA / B2B in «Запросы», Cash → «Все»).
  const [savingOrderType, setSavingOrderType] = useState(false);
  async function saveOrderType(type: 'cash' | 'na' | 'b2b') {
    if (!selected || locked || proformaOrderType(selected) === type) return;
    draftLabel({ orderType: type });
  }

  // ── «Частичная оплата»: payments before the invoice is fully paid ──
  const [partAmount, setPartAmount] = useState('');
  // Part-payment fields are shown after «+ Частичная оплата».
  const [showPartForm, setShowPartForm] = useState(false);
  const [partDate, setPartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [savingPart, setSavingPart] = useState(false);
  async function savePartPayments(next: PartPayment[]) {
    if (!selected || locked) return;
    draftLabel({ payments: next });
    setPartAmount('');
  }

  async function savePaidAmount(amount: number | null) {
    if (!selected || locked) return;
    draftLabel({ paid: amount && amount > 0 ? amount : 0 });
  }

  async function handleStatusToggle(field: 'paid' | 'delivered') {
    if (!selected || locked) return;
    const activating = !selected[field];
    await toggleStatus(field);
    if (field === 'delivered') setEditingDeliveredDate(activating);
  }

  async function toggleArchive() {
    if (!selected) return;
    const base = editOrig?.sel ?? selected; // unsaved changes are dropped
    const newVal = !base.archived;
    await supabase.from('proformas').update({ archived: newVal }).eq('id', base.id);
    await syncRequestCheck('check_archived', newVal, base.id);
    const updated = { ...base, archived: newVal };
    setEditOrig(null);
    setUnlocked(false);
    setSelected(updated);
    if (newVal) {
      setProformas(prev => prev.filter(p => p.id !== selected.id));
      setArchived(prev => [updated, ...prev]);
    } else {
      setArchived(prev => prev.filter(p => p.id !== selected.id));
      setProformas(prev => [updated, ...prev]);
    }
    setView(newVal ? 'archive' : 'list');
  }

  async function returnToSmeta() {
    if (!selected) return;
    // If this was a merged invoice, show choice dialog
    if (selected.merged_from && selected.merged_from.length > 1) {
      setReturnConfirm(false);
      setReturnChoice(true);
      return;
    }
    await doReturnToSmeta();
  }

  async function doReturnToSmeta() {
    if (!selected) return;
    const { error } = await supabase.from('proformas')
      .update({ confirmed: false, confirmed_at: null, paid: false, delivered: false, paid_at: null, delivered_at: null, archived: false })
      .eq('id', selected.id);
    if (error) { alert('Не удалось вернуть заказ в процесс: ' + error.message); return; }
    // The invoice line in the client's account is made at confirmation (and again on the next one).
    await supabase.from('client_transactions').delete().eq('proforma_id', selected.id);
    await supabase.from('requests')
      .update({ status: 'recieved', updated_at: new Date().toISOString() })
      .eq('proforma_id', selected.id)
      .eq('archived', false);
    setProformas(prev => prev.filter(p => p.id !== selected.id));
    setArchived(prev => prev.filter(p => p.id !== selected.id));
    setReturnConfirm(false);
    setReturnChoice(false);
    setSelected(null);
    setView('list');
    // Opened from «Заказы»: go back there, where it now shows as «В процессе».
    if (openedFromOutside && onReturn) { setOpenedFromOutside(false); onReturn(); }
  }

  // Return merged invoice as a single smeta (keep as one, just unconfirm)
  async function returnAsOneSmeta() {
    await doReturnToSmeta();
    await fetchAll();
  }

  // Return merged invoice back into multiple separate smetas
  async function returnAsMultipleSmetas() {
    if (!selected || !selected.merged_from) { await doReturnToSmeta(); return; }

    // Unconfirm the merged invoice and delete it
    await supabase.from('client_transactions').delete().eq('proforma_id', selected.id);
    await supabase.from('proforma_items').delete().eq('proforma_id', selected.id);
    await supabase.from('requests')
      .update({ status: 'recieved', updated_at: new Date().toISOString() })
      .eq('proforma_id', selected.id)
      .eq('archived', false);
    await supabase.from('proformas').delete().eq('id', selected.id);

    // Restore original smetas: unconfirm them and clear merged_into
    for (const srcId of selected.merged_from) {
      await supabase.from('proformas')
        .update({ merged_into: null, confirmed: false, confirmed_at: null, paid: false, delivered: false })
        .eq('id', srcId);
      // Restore their request status
      await supabase.from('requests')
        .update({ status: 'recieved', updated_at: new Date().toISOString() })
        .eq('proforma_id', srcId)
        .eq('archived', false);
    }

    setProformas(prev => prev.filter(p => p.id !== selected.id));
    setArchived(prev => prev.filter(p => p.id !== selected.id));
    setReturnConfirm(false);
    setReturnChoice(false);
    setSelected(null);
    setView('list');
    await fetchAll();
    if (openedFromOutside && onReturn) { setOpenedFromOutside(false); onReturn(); }
  }

  async function trashInvoice(id: string) {
    // Remove accounting entry when trashing (both old and new style entries)
    const proforma = [...proformas, ...archived].find(x => x.id === id);
    if (proforma) {
      await deleteAccountingEntries(id, proforma.number, proforma.client_code);
    } else {
      await supabase.from('client_transactions').delete().eq('proforma_id', id);
    }
    await supabase.from('requests').update({ archived: true, updated_at: new Date().toISOString() }).eq('proforma_id', id);
    await supabase.from('proformas').update({ trashed: true }).eq('id', id);
    const p = [...proformas, ...archived].find(x => x.id === id);
    setProformas(prev => prev.filter(x => x.id !== id));
    setArchived(prev => prev.filter(x => x.id !== id));
    if (p) setTrashed(prev => [{ ...p, trashed: true }, ...prev]);
    setDeleteConfirm(false);
    setView('list');
  }

  async function restoreFromTrash(id: string) {
    await supabase.from('proformas').update({ trashed: false }).eq('id', id);
    await supabase.from('requests').update({ archived: false, updated_at: new Date().toISOString() }).eq('proforma_id', id);
    const p = trashed.find(x => x.id === id);
    setTrashed(prev => prev.filter(x => x.id !== id));
    if (p) {
      const restored = { ...p, trashed: false };
      if (restored.archived) setArchived(prev => [restored, ...prev]);
      else setProformas(prev => [restored, ...prev]);
    }
  }

  async function permanentDeleteInvoice(id: string) {
    const proforma = trashed.find(x => x.id === id);
    if (proforma) {
      await deleteAccountingEntries(id, proforma.number, proforma.client_code);
    } else {
      await supabase.from('client_transactions').delete().eq('proforma_id', id);
    }
    const { data: photoRows } = await supabase.from('invoice_photos').select('storage_path').eq('proforma_id', id).eq('owner', owner);
    if (photoRows && photoRows.length > 0) {
      await supabase.storage.from('invoice-photos').remove(photoRows.map(r => r.storage_path));
    }
    await supabase.from('invoice_photos').delete().eq('proforma_id', id);
    const { data: videoRows } = await supabase.from('invoice_videos').select('storage_path').eq('proforma_id', id).eq('owner', owner);
    if (videoRows && videoRows.length > 0) {
      await supabase.storage.from('invoice-videos').remove(videoRows.map(r => r.storage_path));
    }
    await supabase.from('invoice_videos').delete().eq('proforma_id', id);
    await supabase.from('proforma_items').delete().eq('proforma_id', id);
    await supabase.from('requests').delete().eq('proforma_id', id);
    await supabase.from('proformas').delete().eq('id', id);
    setTrashed(prev => prev.filter(x => x.id !== id));
    if (selected?.id === id) { setSelected(null); setView('trash'); }
  }

  const [clearTrashConfirm, setClearTrashConfirm] = useState(false);
  const [clearingTrash, setClearingTrash] = useState(false);

  async function clearAllTrash() {
    setClearingTrash(true);
    for (const p of trashed) {
      await deleteAccountingEntries(p.id, p.number, p.client_code);
      const { data: photoRows } = await supabase.from('invoice_photos').select('storage_path').eq('proforma_id', p.id).eq('owner', owner);
      if (photoRows && photoRows.length > 0) {
        await supabase.storage.from('invoice-photos').remove(photoRows.map(r => r.storage_path));
      }
      await supabase.from('invoice_photos').delete().eq('proforma_id', p.id);
      const { data: videoRows } = await supabase.from('invoice_videos').select('storage_path').eq('proforma_id', p.id).eq('owner', owner);
      if (videoRows && videoRows.length > 0) {
        await supabase.storage.from('invoice-videos').remove(videoRows.map(r => r.storage_path));
      }
      await supabase.from('invoice_videos').delete().eq('proforma_id', p.id);
      await supabase.from('proforma_items').delete().eq('proforma_id', p.id);
      await supabase.from('requests').delete().eq('proforma_id', p.id);
      await supabase.from('proformas').delete().eq('id', p.id);
    }
    setTrashed([]);
    setClearingTrash(false);
    setClearTrashConfirm(false);
  }

  async function duplicateInvoice() {
    if (!selected || duplicating) return;
    setDuplicating(true);
    // Strip any /N suffix to get the base number, then find next available /N
    const baseNumber = selected.number.replace(/\/\d+$/, '');
    const { data: existing } = await supabase
      .from('proformas').select('number').like('number', `${baseNumber}/%`);
    let maxN = 1;
    for (const p of (existing ?? [])) {
      const match = (p as { number: string }).number.match(/\/(\d+)$/);
      if (match) maxN = Math.max(maxN, parseInt(match[1]));
    }
    const newNumber = `${baseNumber}/${maxN + 1}`;
    // A part given to a supplier belongs to this order, not to its copy.
    const own = parseExpenseLabels(selected.extra_delivery_label), parts = own.supParts;
    const { data: newProforma } = await supabase.from('proformas').insert([{
      number: newNumber,
      client: selected.client,
      client_code: selected.client_code,
      currency: selected.currency,
      discount_percent: selected.discount_percent,
      discount_mode: selected.discount_mode,
      discount_fixed: selected.discount_fixed,
      tax_percent: selected.tax_percent,
      purchase_tax_global: selected.purchase_tax_global,
      total_amount: selected.total_amount,
      notes: selected.notes,
      confirmed: selected.confirmed,
      confirmed_at: selected.confirmed ? new Date().toISOString() : null,
      extra_delivery_cost: selected.extra_delivery_cost,
      extra_delivery_label: parts ? serializeExpenseLabels({ ...own, supParts: {} }) : selected.extra_delivery_label,
      extra_cost_on_invoice: selected.extra_cost_on_invoice ?? true,
      deposit_amount: selected.deposit_amount,
      paid: false,
      delivered: false,
      archived: false,
      trashed: false,
      owner,
    }]).select().maybeSingle();
    if (newProforma) {
      // Copy items
      const { data: srcItems } = await supabase.from('proforma_items').select('*').eq('proforma_id', selected.id).eq('owner', owner).order('sort_order');
      if (srcItems && srcItems.length > 0) {
        const newItems = (srcItems as ProformaItem[]).map(({ id: _id, proforma_id: _pid, created_at: _ca, ...rest }) => ({
          ...rest, ...(parts?.[(rest.supplier ?? '').trim()] ? { supplier_payment: 0 } : {}),
          proforma_id: (newProforma as Proforma).id,
          owner,
        }));
        await supabase.from('proforma_items').insert(newItems);
      }
      await fetchAll();
      openDetail(newProforma as Proforma);
    }
    setDuplicating(false);
  }

  async function saveDeposit() {
    if (!selected) return;
    setSavingDeposit(true);
    await supabase.from('proformas').update({ deposit_amount: depositAmount }).eq('id', selected.id);
    const updated = { ...selected, deposit_amount: depositAmount };
    setSelected(updated);
    setProformas(prev => prev.map(p => p.id === selected.id ? updated : p));
    setArchived(prev => prev.map(p => p.id === selected.id ? updated : p));
    setSavingDeposit(false);
  }

  async function saveDelivery() {
    if (!selected) return;
    setSavingDelivery(true);
    const zoneLabel = serializeExpenseLabels({ ...parseExpenseLabels(selected.extra_delivery_label), zone: delivery.zone });
    await supabase.from('proformas').update({
      delivery_date: delivery.date,
      delivery_location: delivery.location,
      delivery_type: delivery.type,
      delivery_qty: delivery.qty,
      deliverer: delivery.deliverer,
      extra_delivery_label: zoneLabel,
    }).eq('id', selected.id);
    const updated = {
      ...selected,
      extra_delivery_label: zoneLabel,
      delivery_date: delivery.date,
      delivery_location: delivery.location,
      delivery_type: delivery.type,
      delivery_qty: delivery.qty,
      deliverer: delivery.deliverer,
    };
    setProformas(prev => prev.map(p => p.id === selected.id ? updated : p));
    setArchived(prev => prev.map(p => p.id === selected.id ? updated : p));
    setSelected(updated);
    setSavingDelivery(false);
  }

  const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtDate = (s: string) => new Date(s).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });

  async function moveInvoice(p: Proforma, dir: 'up' | 'down', inArchive: boolean) {
    const list = inArchive ? archived : proformas;
    const idx = list.findIndex(x => x.id === p.id);
    const targetIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const newList = [...list];
    [newList[idx], newList[targetIdx]] = [newList[targetIdx], newList[idx]];
    if (inArchive) setArchived(newList); else setProformas(newList);
    for (let i = 0; i < newList.length; i++) {
      await supabase.from('proformas').update({ sort_order: i }).eq('id', newList[i].id);
    }
  }

  async function saveDateStamp(field: 'paid_at' | 'delivered_at', dateStr: string) {
    if (!selected || locked) return;
    draftSel({ [field]: dateStr ? new Date(dateStr + 'T00:00:00').toISOString() : null } as Partial<Proforma>);
  }

  const subtotal = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  const totalQty = items.reduce((s, i) => s + i.quantity, 0);
  const discountAmt = discountMode === 'fixed' ? discountFixed : subtotal * discountPercent / 100;
  const afterDiscount = subtotal - discountAmt;
  const taxAmt = afterDiscount * (taxEnabled ? TAX_RATE : 0) / 100;
  const extraExpenses = extraExpensesVal;
  const extraDelivery = extraDeliveryCost;
  const costLabel = extraDeliveryLabel.trim() || DEFAULT_COST_LABEL;
  const deliveryLabel = deliveryLabelVal.trim() || DEFAULT_DELIVERY_LABEL;
  const deliveryDocLabel = deliveryLabelVal.trim() || DEFAULT_DELIVERY_DOC_LABEL;
  const total = afterDiscount + taxAmt + extraExpenses;
  const purchaseSubtotal = items.reduce((s, i) => s + i.quantity * (i.purchase_price ?? 0), 0);
  const purchaseTotal = items.reduce((s, i, idx) => {
    const base = i.quantity * (i.purchase_price ?? 0);
    const discMode = i.supplier_discount_mode ?? 'percent';
    const hasPrev = items.slice(0, idx).some(p => (p.supplier ?? '').trim() === (i.supplier ?? '').trim());
    const discBase = discMode === 'percent'
      ? base * (1 - (i.supplier_discount_percent ?? 0) / 100)
      : Math.max(0, base - (hasPrev ? 0 : (i.supplier_discount_fixed ?? 0)));
    return s + discBase * (i.purchase_tax_enabled ? 1.05 : 1);
  }, 0) + extraDelivery;
  const profitBeforeExtraDelivery = total - (purchaseTotal - extraDelivery);
  const profit = profitBeforeExtraDelivery - extraDelivery;

  const supplierData = items.reduce((acc, i, idx) => {
    const name = (i.supplier ?? '').trim();
    if (!name) return acc;
    const base = i.quantity * (i.purchase_price ?? 0);
    const discMode = i.supplier_discount_mode ?? 'percent';
    const hasPrev = items.slice(0, idx).some(p => (p.supplier ?? '').trim() === name);
    const discBase = discMode === 'percent'
      ? base * (1 - (i.supplier_discount_percent ?? 0) / 100)
      : Math.max(0, base - (hasPrev ? 0 : (i.supplier_discount_fixed ?? 0)));
    const cost = discBase * (i.purchase_tax_enabled ? 1.05 : 1);
    if (!acc[name]) acc[name] = { total: 0, paid: true, payment: 0, count: 0, taxAll: true, taxSome: false, discMode: 'percent', discPct: 0, discFixed: 0 };
    acc[name].total += cost;
    acc[name].paid = acc[name].paid && (i.supplier_paid ?? false);
    acc[name].payment += i.supplier_payment ?? 0;
    acc[name].count += 1;
    acc[name].taxAll = acc[name].taxAll && (i.purchase_tax_enabled ?? false);
    acc[name].taxSome = acc[name].taxSome || (i.purchase_tax_enabled ?? false);
    if (acc[name].count === 1) {
      acc[name].discMode = discMode;
      acc[name].discPct = i.supplier_discount_percent ?? 0;
      acc[name].discFixed = i.supplier_discount_fixed ?? 0;
    }
    return acc;
  }, {} as Record<string, { total: number; paid: boolean; payment: number; count: number; taxAll: boolean; taxSome: boolean; discMode: 'percent' | 'fixed'; discPct: number; discFixed: number }>);

  // Date a supplier was paid, kept in extra_delivery_label (supPaid); '' removes it.
  async function saveSupplierPaidDate(name: string, date: string) {
    if (!selected || locked) return;
    setSelected(cur => {
      if (!cur) return cur;
      const l = parseExpenseLabels(cur.extra_delivery_label);
      const dates = { ...(l.supPaid ?? {}) };
      if (date) dates[name] = date; else delete dates[name];
      return { ...cur, extra_delivery_label: serializeExpenseLabels({ ...l, supPaid: dates }) };
    });
  }
  // How a supplier was paid (supHow in the same place); '' removes it.
  function saveSupplierPaidHow(name: string, how: PaidHow | '') {
    if (!selected || locked) return;
    setSelected(cur => {
      if (!cur) return cur;
      const l = parseExpenseLabels(cur.extra_delivery_label), hows = { ...(l.supHow ?? {}) };
      if (how) hows[name] = how; else delete hows[name];
      return { ...cur, extra_delivery_label: serializeExpenseLabels({ ...l, supHow: hows }) };
    });
  }

  /** Parts given to the supplier before the whole sum. Taken off here, they are laid on his lines again with «Сохранить». */
  const partsOf = (name: string) => parseExpenseLabels(selected?.extra_delivery_label).supParts?.[name] ?? [];
  const partPaid = (name: string) => Math.min(supplierData[name]?.total ?? 0, partsOf(name).reduce((n, p) => n + p.a, 0));
  function dropPart(name: string, i: number) {
    if (!selected || locked) return;
    const all = { ...(parseExpenseLabels(selected.extra_delivery_label).supParts ?? {}) }, left = (all[name] ?? []).filter((_, k) => k !== i);
    if (left.length) all[name] = left; else delete all[name];
    draftLabel({ supParts: all });
  }
  async function toggleSupplierPaid(name: string) {
    if (locked) return;
    const newVal = !(supplierData[name]?.paid ?? false);
    setItems(prev => prev.map(i => (i.supplier ?? '').trim() === name ? { ...i, supplier_paid: newVal } : i));
    // Paid today (the date can be changed in the row); unmarking removes it.
    await saveSupplierPaidDate(name, newVal ? new Date().toLocaleDateString('sv-SE') : '');
    if (!newVal) saveSupplierPaidHow(name, '');
  }

  async function toggleSupplierTax(name: string) {
    if (locked) return;
    const newVal = !(supplierData[name]?.taxAll ?? false);
    setItems(prev => prev.map(i => (i.supplier ?? '').trim() === name ? { ...i, purchase_tax_enabled: newVal } : i));
  }

  async function updateSupplierDiscount(name: string, mode: 'percent' | 'fixed', value: number) {
    if (locked) return;
    setItems(prev => prev.map(i =>
      (i.supplier ?? '').trim() === name
        ? { ...i, supplier_discount_mode: mode, supplier_discount_percent: mode === 'percent' ? value : 0, supplier_discount_fixed: mode === 'fixed' ? value : 0 }
        : i
    ));
  }

  async function togglePurchaseTaxAll() {
    if (locked) return;
    const newVal = !(items.length > 0 && items.every(i => i.purchase_tax_enabled));
    setItems(prev => prev.map(i => ({ ...i, purchase_tax_enabled: newVal })));
  }

  // ── Lines of the order, edited right in the invoice table ──
  const isNewItem = (i: ProformaItem) => i.id.startsWith('new-');
  function addItem() {
    if (!selected || locked) return;
    setItems(prev => [...prev, {
      id: `new-${Date.now()}-${prev.length}`, proforma_id: selected.id, product_id: null,
      article: '', brand: '', description: '', origin: '', uom: 'PCS', quantity: 1, unit_price: 0, sort_order: prev.length,
      purchase_price: 0, supplier: '', supplier_payment: 0, purchase_tax: 0, purchase_tax_enabled: false, supplier_paid: false,
      supplier_discount_percent: 0, supplier_discount_fixed: 0, supplier_discount_mode: 'percent', created_at: new Date().toISOString(),
    } as ProformaItem]);
  }
  /** Another supplier for a line. The payment, discount and VAT belong to a supplier, not to the line: they come from his other lines here, else he is not paid yet. */
  function changeSupplier(idx: number, name: string, price?: number) {
    const n = name.trim();
    setItems(prev => prev.map((x, j) => {
      if (j !== idx) return x;
      const same = (i?: ProformaItem) => (i && n && (i.supplier ?? '').trim() === n ? i : undefined);
      const of = same(prev.find((i, k) => k !== idx && same(i))) ?? same(editOrig?.items.find(i => i.id === x.id));
      return { ...x, supplier: name, ...(price !== undefined ? { purchase_price: price } : {}), ...(of
        ? { supplier_paid: of.supplier_paid, purchase_tax_enabled: of.purchase_tax_enabled, supplier_discount_mode: of.supplier_discount_mode, supplier_discount_percent: of.supplier_discount_percent, supplier_discount_fixed: of.supplier_discount_fixed }
        : { supplier_paid: false, supplier_discount_percent: 0, supplier_discount_fixed: 0 }) };
    }));
  }
  /** Takes a price saved in the smeta for this line; the present supplier takes its place among the saved ones. */
  function takeOffer(idx: number, oi: number) {
    const item = items[idx];
    if (!selected || locked || !item) return;
    const l = parseExpenseLabels(selected.extra_delivery_label), key = offerKey(item.article, idx), list = [...(l.offers?.[key] ?? [])], chosen = list[oi];
    if (!chosen) return;
    list[oi] = { supplier: item.supplier ?? '', price: item.purchase_price ?? 0 };
    setSelected({ ...selected, extra_delivery_label: serializeExpenseLabels({ ...l, offers: { ...l.offers, [key]: list.filter(o => o.supplier.trim() || o.price > 0) } }) });
    changeSupplier(idx, chosen.supplier, chosen.price);
  }
  // Columns of a line written by «Сохранить»
  function itemRow(i: ProformaItem, idx: number) {
    return {
      article: (i.article ?? '').trim(), brand: (i.brand ?? '').trim(), description: (i.description ?? '').trim(), origin: (i.origin ?? '').trim(),
      uom: i.uom || 'PCS', quantity: Number(i.quantity) || 0, unit_price: Number(i.unit_price) || 0, sort_order: idx,
      purchase_price: Number(i.purchase_price) || 0, supplier: (i.supplier ?? '').trim(),
      purchase_tax_enabled: !!i.purchase_tax_enabled, supplier_paid: !!i.supplier_paid,
      supplier_discount_mode: i.supplier_discount_mode ?? 'percent', supplier_discount_percent: i.supplier_discount_percent ?? 0, supplier_discount_fixed: i.supplier_discount_fixed ?? 0,
      product_id: i.product_id ?? null,
    };
  }

  function startEdit() {
    if (!selected || loadingItems) return;
    setEditOrig({ sel: selected, items });
    setUnlocked(true);
  }
  // «Отмена»: back to the order as saved
  function cancelEdit() {
    if (editOrig) void openDetail(editOrig.sel);
    else { setUnlocked(false); }
  }

  async function saveNumber() {
    if (!selected) return;
    const trimmed = numberVal.trim();
    if (!trimmed) return;
    setSavingNumber(true);
    await supabase.from('proformas').update({
      number: trimmed,
      updated_at: new Date().toISOString(),
    }).eq('id', selected.id);

    const updated = { ...selected, number: trimmed };
    setSelected(updated);
    setProformas(prev => prev.map(p => p.id === selected.id ? updated : p));
    setArchived(prev => prev.map(p => p.id === selected.id ? updated : p));
    setEditingNumber(false);
    setSavingNumber(false);
  }

  // One «Сохранить» for the whole details card: number, settings, deposit and
  // delivery are written in a single update so the local state stays consistent.
  const [savingInvoiceDetails, setSavingInvoiceDetails] = useState(false);
  async function saveInvoiceDetails() {
    if (!selected || !editOrig || savingInvoiceDetails) return;
    // Lines not loaded yet: the total would be counted as an empty invoice.
    if (loadingItems) { alert('Строки счёта ещё загружаются, попробуйте через секунду'); return; }
    if (!numberVal.trim()) { alert('Заполните номер заказа'); return; }
    setSavingInvoiceDetails(true);
    try {
      const o = editOrig.sel;
      const now = new Date().toISOString();
      // New lines left empty are dropped
      const lines = items.filter(i => !isNewItem(i) || (i.article ?? '').trim() || (i.description ?? '').trim() || Number(i.unit_price) > 0);

      // 1) Lines: removed, new, changed
      const keep = new Set(lines.map(i => i.id));
      for (const i of editOrig.items.filter(x => !keep.has(x.id))) {
        const { error } = await supabase.from('proforma_items').delete().eq('id', i.id);
        if (error) throw error;
      }
      // The parts given to a supplier follow his lines: a line may be new, gone or cheaper now.
      const partsNow = parseExpenseLabels(selected.extra_delivery_label).supParts ?? {}, partsWere = parseExpenseLabels(o.extra_delivery_label).supParts ?? {}, got = new Map<string, number>();
      for (const n of new Set([...Object.keys(partsNow), ...Object.keys(partsWere)])) {
        const his = lines.filter(i => (i.supplier ?? '').trim() === n);
        if (his.some(i => i.supplier_paid)) continue;
        for (const x of spread(his.map((i, k) => ({ ...i, supplier_payment: 0, sort_order: k })), () => true, (partsNow[n] ?? []).reduce((s, p) => s + p.a, 0))) got.set(x.id, x.now);
      }
      const before = new Map(editOrig.items.map(i => [i.id, i]));
      const saved: ProformaItem[] = [];
      for (const [idx, it] of lines.entries()) {
        const row = { ...itemRow(it, idx), ...(got.has(it.id) ? { supplier_payment: got.get(it.id)! } : {}) };
        if (isNewItem(it)) {
          const { data, error } = await supabase.from('proforma_items')
            .insert([{ supplier_payment: 0, ...row, purchase_tax: 0, proforma_id: o.id, owner }]).select('*').single();
          if (error) throw error;
          saved.push({ ...it, ...row, ...((data as Partial<ProformaItem> | null) ?? {}) });
        } else {
          const prev = before.get(it.id);
          if (!prev || JSON.stringify({ ...itemRow(prev, idx), ...(got.has(it.id) ? { supplier_payment: prev.supplier_payment ?? 0 } : {}) }) !== JSON.stringify(row)) {
            const { error } = await supabase.from('proforma_items').update(row).eq('id', it.id);
            if (error) throw error;
          }
          saved.push({ ...it, ...row });
        }
      }

      // 2) The order: details, delivery, payments, order type
      const effectiveDiscountPct = discountMode === 'percent' ? discountPercent : 0;
      const effectiveDiscountFixed = discountMode === 'fixed' ? discountFixed : 0;
      const effectiveTaxPct = taxEnabled ? TAX_RATE : 0;
      const sub = saved.reduce((t, i) => t + i.quantity * i.unit_price, 0);
      const discAmt = discountMode === 'percent' ? sub * effectiveDiscountPct / 100 : effectiveDiscountFixed;
      const afterDisc = sub - discAmt;
      const totalCalc = afterDisc + afterDisc * effectiveTaxPct / 100 + extraExpensesVal;
      const fields = {
        number: numberVal.trim(),
        currency: selected.currency,
        discount_percent: effectiveDiscountPct,
        discount_mode: discountMode,
        discount_fixed: effectiveDiscountFixed,
        tax_percent: effectiveTaxPct,
        extra_delivery_cost: extraDeliveryCost,
        extra_delivery_label: serializeExpenseLabels({ ...parseExpenseLabels(selected.extra_delivery_label), cost: extraDeliveryLabel, delivery: deliveryLabelVal, zone: delivery.zone }),
        extra_cost_on_invoice: true,
        extra_expenses: extraExpensesVal,
        notes: notesVal,
        profit_hidden: hideProfit,
        total_amount: totalCalc,
        deposit_amount: depositAmount,
        delivery_date: delivery.date,
        delivery_location: delivery.location,
        delivery_type: delivery.type,
        delivery_qty: delivery.qty,
        deliverer: delivery.deliverer,
        paid: !!selected.paid,
        paid_at: selected.paid_at ?? null,
        delivered: !!selected.delivered,
        delivered_at: selected.delivered_at ?? null,
      };
      const { error } = await supabase.from('proformas').update({ ...fields, updated_at: now }).eq('id', o.id);
      if (error) throw error;
      const updated: Proforma = { ...selected, ...fields };

      // 3) What follows from it: request checkmarks, the client's account, the request's tab
      if (!!o.paid !== fields.paid) await syncRequestCheck('check_paid', fields.paid, o.id);
      if (!!o.delivered !== fields.delivered) await syncRequestCheck('check_delivered', fields.delivered, o.id);
      const allSupPaid = (list: ProformaItem[]) => { const w = list.filter(i => (i.supplier ?? '').trim()); return w.length > 0 && w.every(i => i.supplier_paid); };
      if (allSupPaid(editOrig.items) !== allSupPaid(saved)) await syncRequestCheck('check_suppliers_paid', allSupPaid(saved), o.id);
      if (!!o.paid !== fields.paid || o.number !== fields.number || Math.abs((o.total_amount ?? 0) - totalCalc) > 0.004) {
        await supabase.from('client_transactions')
          .update({ amount: totalCalc, details: `Счёт ${fields.number}${fields.paid ? ' (оплачен)' : ''}` })
          .eq('proforma_id', o.id);
      }
      const newType = proformaOrderType(updated);
      if (newType && newType !== proformaOrderType(o)) {
        const err = await setOrderGroup(owner, updated, newType === 'na' ? 'gsn' : newType === 'b2b' ? 'b2b' : 'all');
        if (err) alert('Заказ сохранён, но запрос не перемещён: ' + err);
      }

      setSelected(updated);
      setItems(saved);
      setProformas(prev => prev.map(p => p.id === o.id ? updated : p));
      setArchived(prev => prev.map(p => p.id === o.id ? updated : p));
      setEditOrig(null);
      setUnlocked(false);
    } catch (e) {
      alert('Не удалось сохранить: ' + ((e as { message?: string })?.message ?? String(e)));
    } finally {
      setSavingInvoiceDetails(false);
    }
  }

  async function saveSettings() {
    if (!selected) return;
    if (loadingItems) { alert('Строки счёта ещё загружаются, попробуйте через секунду'); return; }
    setSavingSettings(true);
    const effectiveDiscountPct = discountMode === 'percent' ? discountPercent : 0;
    const effectiveDiscountFixed = discountMode === 'fixed' ? discountFixed : 0;
    const effectiveTaxPct = taxEnabled ? TAX_RATE : 0;
    const sub = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const discAmt = discountMode === 'percent' ? sub * effectiveDiscountPct / 100 : effectiveDiscountFixed;
    const afterDisc = sub - discAmt;
    const taxAmtCalc = afterDisc * effectiveTaxPct / 100;
    const totalCalc = afterDisc + taxAmtCalc + extraExpensesVal;

    await supabase.from('proformas').update({
      discount_percent: effectiveDiscountPct,
      discount_mode: discountMode,
      discount_fixed: effectiveDiscountFixed,
      tax_percent: effectiveTaxPct,
      extra_delivery_cost: extraDeliveryCost,
      extra_delivery_label: serializeExpenseLabels({ cost: extraDeliveryLabel, delivery: deliveryLabelVal, zone: delivery.zone }, selected.extra_delivery_label),
      extra_cost_on_invoice: true,
      extra_expenses: extraExpensesVal,
      notes: notesVal,
      profit_hidden: hideProfit,
      total_amount: totalCalc,
      updated_at: new Date().toISOString(),
    }).eq('id', selected.id);

    const updated: Proforma = {
      ...selected,
      discount_percent: effectiveDiscountPct,
      discount_mode: discountMode,
      discount_fixed: effectiveDiscountFixed,
      tax_percent: effectiveTaxPct,
      extra_delivery_cost: extraDeliveryCost,
      extra_delivery_label: serializeExpenseLabels({ cost: extraDeliveryLabel, delivery: deliveryLabelVal, zone: delivery.zone }, selected.extra_delivery_label),
      extra_cost_on_invoice: true,
      extra_expenses: extraExpensesVal,
      notes: notesVal,
      profit_hidden: hideProfit,
      total_amount: totalCalc,
    };
    setSelected(updated);
    setProformas(prev => prev.map(p => p.id === selected.id ? updated : p));
    setArchived(prev => prev.map(p => p.id === selected.id ? updated : p));
    setSavingSettings(false);
  }

  async function exportExcel() {
    const XLSX = await import('xlsx-js-style');
    if (!selected) return;
    try {
    const date = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const COLS = 9;

    const thin = { style: 'thin', color: { rgb: 'D1D5DB' } };
    const med  = { style: 'medium', color: { rgb: '374151' } };
    const allThin = { top: thin, bottom: thin, left: thin, right: thin };
    const allMed  = { top: med,  bottom: med,  left: med,  right: med  };
    const baseFont = { name: 'Arial', sz: 10 };
    const boldFont = { ...baseFont, bold: true };
    const articleFont = { name: 'Calibri', sz: 10, bold: true, color: { rgb: '111827' } };

    const cell = (v: string | number, s: object): XLSX.CellObject => ({ v, t: typeof v === 'number' ? 'n' : 's', s });

    const hdrCell = (v: string) => cell(v, {
      font: { ...boldFont, sz: 9, color: { rgb: '6B7280' } },
      fill: { fgColor: { rgb: 'F3F4F6' } },
      alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
      border: allThin,
    });
    const dataCell = (v: string | number, align: 'left'|'center'|'right' = 'left') => cell(v, {
      font: baseFont,
      alignment: { horizontal: align, vertical: 'center', wrapText: true },
      border: allThin,
    });
    const boldData = (v: string | number, align: 'left'|'center'|'right' = 'left') => cell(v, {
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
      cell('INVOICE', { font: { name: 'Arial', bold: true, sz: 16, color: { rgb: '111827' } }, alignment: { horizontal: 'left', vertical: 'center' } }),
      null, null, null, null, null,
      cell(`№ ${selected.number}`, { font: { name: 'Arial', bold: true, sz: 13, color: { rgb: '374151' } }, alignment: { horizontal: 'right', vertical: 'center' } }),
      null, null,
    ]);
    merges.push({ s: { r, c: 0 }, e: { r, c: 5 } });
    merges.push({ s: { r, c: 6 }, e: { r, c: 8 } });
    rowH[r] = { hpt: 28 }; r++;

    aoa.push([
      cell(`Дата: ${date}`, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' } }),
      null, null, null, null, null,
      cell(`Валюта: ${selected.currency}${proformaOrderType(selected) ? `  ·  ${orderTypeLabel(proformaOrderType(selected))}` : ''}`, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'right', vertical: 'center' } }),
      null, null,
    ]);
    merges.push({ s: { r, c: 0 }, e: { r, c: 5 } });
    merges.push({ s: { r, c: 6 }, e: { r, c: 8 } });
    rowH[r] = { hpt: 16 }; r++;

    aoa.push([
      cell(`КК: ${selected.client_code || '—'}${selected.delivery_location ? `  ·  ${selected.delivery_location}` : ''}`, { font: { ...boldFont, sz: 11 }, alignment: { horizontal: 'left', vertical: 'center' }, fill: { fgColor: { rgb: 'F9FAFB' } }, border: { bottom: { style: 'thin', color: { rgb: 'E5E7EB' } } } }),
      null, null, null, null, null, null, null, null,
    ]);
    merges.push({ s: { r, c: 0 }, e: { r, c: 8 } });
    rowH[r] = { hpt: 20 }; r++;

    const deliveryInfo = [
      delivery.date ? `Delivery date: ${new Date(delivery.date + 'T00:00:00').toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })}` : '',
      delivery.location ? `Delivery location: ${delivery.location}` : '',
      delivery.type ? `Type of delivery: ${delivery.type}` : '',
      delivery.qty ? `QTY: ${delivery.qty}` : '',
    ].filter(Boolean);
    if (deliveryInfo.length) {
      aoa.push([ cell(deliveryInfo.join('  ·  '), { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' }, fill: { fgColor: { rgb: 'F9FAFB' } } }), null, null, null, null, null, null, null, null ]);
      merges.push({ s: { r, c: 0 }, e: { r, c: 8 } });
      rowH[r] = { hpt: 16 }; r++;
    }

    aoa.push(Array(COLS).fill(null)); rowH[r] = { hpt: 6 }; r++;

    aoa.push(['№','BRAND','COO','PART NUMBER','DESCRIPTION','QTY','UOM','PRICE','TOTAL'].map(h => hdrCell(h)));
    rowH[r] = { hpt: 22 }; r++;

    items.forEach((item, idx) => {
      const rowFill = idx % 2 !== 0 ? { fill: { fgColor: { rgb: 'F3F4F6' } } } : {};
      const dc = (v: string | number, align: 'left'|'center'|'right' = 'left') => cell(v, { font: baseFont, alignment: { horizontal: align, vertical: 'center', wrapText: true }, border: allThin, ...rowFill });
      const bd = (v: string | number, align: 'left'|'center'|'right' = 'left') => cell(v, { font: boldFont, alignment: { horizontal: align, vertical: 'center' }, border: allThin, ...rowFill });
      const ac = (v: string) => cell(v, { font: articleFont, alignment: { horizontal: 'center', vertical: 'center' }, border: allThin, ...rowFill });
      aoa.push([
        dc(idx + 1, 'center'),
        bd(item.brand || '', 'center'),
        dc(item.origin || '', 'center'),
        ac(item.article || ''),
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
    qtyRow[5] = cell(items.reduce((s, i) => s + i.quantity, 0), { font: { ...boldFont, sz: 10 }, alignment: { horizontal: 'center', vertical: 'center' }, border: allThin });
    aoa.push(qtyRow); rowH[r] = { hpt: 16 }; r++;

    const sumRow = (label: string, value: number, highlight = false) => {
      const row: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      row[7] = highlight ? labelCell(label) : cell(label, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin });
      row[8] = highlight ? totalCell(value) : cell(value, { font: boldFont, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin, numFmt: '#,##0.00' } as object);
      return row;
    };

    aoa.push(sumRow('Subtotal:', +subtotal.toFixed(2))); rowH[r] = { hpt: 16 }; r++;
    if (discountAmt > 0) {
      const discLabel = selected.discount_mode === 'fixed' ? 'Discount:' : `Discount ${selected.discount_percent}%:`;
      aoa.push(sumRow(discLabel, +(-discountAmt).toFixed(2))); rowH[r] = { hpt: 16 }; r++;
    }
    if (taxAmt > 0) { aoa.push(sumRow(`VAT ${selected.tax_percent}%:`, +taxAmt.toFixed(2))); rowH[r] = { hpt: 16 }; r++; }
    if (extraExpenses > 0) { aoa.push(sumRow(`${deliveryDocLabel}:`, +extraExpenses.toFixed(2))); rowH[r] = { hpt: 16 }; r++; }
    aoa.push(sumRow('TOTAL:', +total.toFixed(2), true)); rowH[r] = { hpt: 22 }; r++;

    const xPart = selected.paid ? 0 : partialPaid(selected);
    if ((selected.deposit_amount ?? 0) > 0 || xPart > 0) {
      if (xPart > 0) {
        const pRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
        pRow[7] = cell('Paid:', { font: { ...baseFont, color: { rgb: '2563EB' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin });
        pRow[8] = cell(+(-xPart).toFixed(2), { font: { ...boldFont, color: { rgb: '2563EB' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin, numFmt: '#,##0.00' } as object);
        aoa.push(pRow); rowH[r] = { hpt: 18 }; r++;
      }
      const depRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      depRow[7] = cell('Deposit:', { font: { ...baseFont, color: { rgb: '2563EB' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin });
      depRow[8] = cell(+(-(selected.deposit_amount ?? 0)).toFixed(2), { font: { ...boldFont, color: { rgb: '2563EB' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin, numFmt: '#,##0.00' } as object);
      if ((selected.deposit_amount ?? 0) > 0) { aoa.push(depRow); rowH[r] = { hpt: 18 }; r++; }
      const balRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      balRow[7] = cell('Balance Due:', { font: { ...boldFont, sz: 11, color: { rgb: '2563EB' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allMed, fill: { fgColor: { rgb: 'EFF6FF' } } });
      balRow[8] = totalCell(+Math.max(0, total - (selected.deposit_amount ?? 0) - xPart).toFixed(2));
      (balRow[8] as XLSX.CellObject).s = { ...(balRow[8] as XLSX.CellObject).s, font: { ...boldFont, sz: 11, color: { rgb: '2563EB' } }, fill: { fgColor: { rgb: 'EFF6FF' } } };
      aoa.push(balRow); rowH[r] = { hpt: 22 }; r++;
    }

    if (selected.paid || selected.delivered) {
      aoa.push(Array(COLS).fill(null)); rowH[r] = { hpt: 8 }; r++;
      const sStyle = (color: string, bg: string) => ({
        font: { name: 'Arial', bold: true, sz: 14, color: { rgb: color } },
        fill: { fgColor: { rgb: bg } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: { top: { style: 'medium', color: { rgb: color } }, bottom: { style: 'medium', color: { rgb: color } }, left: { style: 'medium', color: { rgb: color } }, right: { style: 'medium', color: { rgb: color } } },
      });
      const stampRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      let col = 0;
      if (selected.paid) { stampRow[col] = cell('  PAID  ', sStyle('1A6B3A', 'DCFCE7')); merges.push({ s: { r, c: col }, e: { r, c: col + 1 } }); col += 3; }
      if (selected.delivered) { stampRow[col] = cell('  DELIVERED  ', sStyle('1E3A8A', 'DBEAFE')); merges.push({ s: { r, c: col }, e: { r, c: col + 2 } }); }
      aoa.push(stampRow); rowH[r] = { hpt: 28 }; r++;
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa as XLSX.CellObject[][]);
    ws['!cols'] = [{ wch: 5 }, { wch: 13 }, { wch: 9 }, { wch: 17 }, { wch: 34 }, { wch: 7 }, { wch: 7 }, { wch: 13 }, { wch: 14 }];
    ws['!rows'] = rowH;
    ws['!merges'] = merges;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, selected.number);
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    downloadBlob(new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${selected.number}.xlsx`);
    } catch (err) { console.error('Excel export failed:', err); alert('Ошибка экспорта Excel: ' + (err instanceof Error ? err.message : String(err))); }
  }

  async function exportPdf() {
    const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
    if (!selected) return;
    const fmtD = (d: string | null | undefined) => {
      if (!d) return '';
      const dt = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T00:00:00') : new Date(d);
      return isNaN(dt.getTime()) ? '' : dt.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    };
    const invoiceDate = fmtD(selected.confirmed_at) || fmtD(new Date().toISOString());
    document.getElementById('invoice-pdf-render')?.remove();
    const container = document.createElement('div');
    container.id = 'invoice-pdf-render';

    // Same visual language as the smeta PDF (white page, hairlines, rounded
    // frames, grey header row, zebra rows), plus invoice-only parts: payment /
    // delivery status and a delivery details block.
    const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const ink = '#1f2937', muted = '#9ca3af', sub = '#6b7280', line = '#eceef1', frame = '#e5e7eb';
    const font = "'Golos Text','Helvetica Neue',Arial,sans-serif";
    try { await Promise.all(['400', '500', '600', '700'].map(w => document.fonts.load(`${w} 10px "Golos Text"`))); } catch { /* fallback font */ }
    const num = 'font-variant-numeric:tabular-nums;white-space:nowrap;';
    const label = `font-size:7px;font-weight:500;letter-spacing:.12em;text-transform:uppercase;color:${muted};`;
    const td = `padding:8px 10px;border-top:1px solid ${line};vertical-align:middle;line-height:1.35;border-left:1px solid #e2e5e9;`;
    const th = `padding:9px 6px;${label}color:${ink};font-weight:600;vertical-align:middle;border-left:1px solid #dfe2e6;`;
    const cur = esc(selected.currency);
    const deposit = selected.deposit_amount ?? 0;
    const partPaid = selected.paid ? 0 : partialPaid(selected);

    // Top-right chip only for unpaid invoices; paid / delivered get stamps next to the totals,
    // so they always stay on the page where the invoice ends.
    const chip = (text: string, color: string, bg: string, border: string) =>
      `<span style="display:inline-block;font-size:7.5px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:${color};background:${bg};border:1px solid ${border};border-radius:999px;padding:4px 10px;white-space:nowrap;">${text}</span>`;
    const chips = selected.paid ? '' : chip(deposit > 0 || partPaid > 0 ? 'Partially paid' : 'Unpaid', '#b45309', '#fffbeb', '#fde68a');
    const seals = [
      selected.paid ? `<div data-stamp="paid" style="width:${PDF_STAMP_W}px;height:${PDF_STAMP_H}px;"></div>` : '',
      selected.delivered ? `<div data-stamp="delivered" style="width:${PDF_STAMP_W}px;height:${PDF_STAMP_H}px;"></div>` : '',
    ].filter(Boolean).join('');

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
    const band = (name: string, value: number) => `
            <div style="display:flex;justify-content:space-between;align-items:baseline;background:#f3f4f6;border-top:1px solid ${frame};padding:10px 14px;margin:8px -14px -12px;border-radius:0 0 11px 11px;">
              <span style="${label}color:${sub};">${name}</span>
              <span style="font-size:15px;font-weight:600;${num}">${fmt(value)} <span style="font-size:9px;font-weight:500;color:${sub};">${cur}</span></span>
            </div>`;

    const deliveryInfo = [
      ['Location', selected.delivery_location],
      ['Type of delivery', selected.delivery_type],
      ['Packages / QTY', selected.delivery_qty],
    ].filter(([, v]) => v && String(v).trim());

    container.innerHTML = `
      <div style="font-family:${font};font-size:9px;color:${ink};padding:40px 40px 32px;width:680px;background:#fff;box-sizing:border-box;">

        <!-- Header: title (left) · status (right) -->
        <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;">
          <div style="font-size:24px;font-weight:500;letter-spacing:-.01em;line-height:1;color:${ink};">Invoice</div>
          <div>${chips}</div>
        </div>

        <!-- Details box: client (left) · number / date / location (right) -->
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin:24px 0 18px;border:1px solid ${frame};border-radius:12px;padding:14px 16px;">
          <div style="min-width:0;">
            <div style="${label}">Bill to</div>
            <div style="font-size:20px;font-weight:600;letter-spacing:-.01em;line-height:1.1;margin-top:6px;">${esc(selected.client_code) || '—'}</div>
            ${selected.client ? `<div style="font-size:9px;color:${sub};margin-top:2px;">${esc(selected.client)}</div>` : ''}
          </div>
          <table style="border-collapse:collapse;">
            ${[
              ['Invoice No.', `<span style="font-weight:600;white-space:nowrap;">${esc(selected.number)}</span>`],
              ['Date', `<span style="${num}">${invoiceDate}</span>`],
              ...(proformaOrderType(selected) ? [['Order type', `<span style="font-weight:600;">${esc(orderTypeLabel(proformaOrderType(selected)))}</span>`]] : []),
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
          <div>
            <div style="display:flex;gap:22px;padding-top:6px;">
            <div><div style="${label}">Items</div><div style="font-size:10px;font-weight:600;margin-top:4px;">${items.length}</div></div>
            <div><div style="${label}">Quantity</div><div style="font-size:10px;font-weight:600;margin-top:4px;">${totalQty}</div></div>
          </div>
            ${seals ? `<div style="display:flex;gap:10px;margin-top:16px;margin-left:-6px;">${seals}</div>` : ''}
          </div>
          <div style="width:240px;border:1px solid ${frame};border-radius:12px;padding:12px 14px;overflow:hidden;">
            <table style="width:100%;border-collapse:collapse;">
              ${sumRow('Subtotal', `${fmt(subtotal)} ${cur}`)}
              ${discountAmt > 0 ? sumRow(selected.discount_mode === 'fixed' ? 'Discount' : `Discount ${selected.discount_percent}%`, `− ${fmt(discountAmt)} ${cur}`) : ''}
              ${taxAmt > 0 ? sumRow(`VAT ${selected.tax_percent}%`, `+ ${fmt(taxAmt)} ${cur}`) : ''}
              ${extraExpenses > 0 ? sumRow(esc(deliveryDocLabel), `+ ${fmt(extraExpenses)} ${cur}`) : ''}
            </table>
            ${deposit > 0 || partPaid > 0 ? `
            <div style="display:flex;justify-content:space-between;align-items:baseline;border-top:1px solid ${frame};padding-top:9px;margin-top:8px;">
              <span style="${label}color:${sub};">Total</span>
              <span style="font-size:11px;font-weight:600;${num}">${fmt(total)} <span style="font-size:9px;font-weight:500;color:${sub};">${cur}</span></span>
            </div>
            <table style="width:100%;border-collapse:collapse;margin-top:4px;">
              ${deposit > 0 ? sumRow('Deposit paid', `− ${fmt(deposit)} ${cur}`) : ''}
              ${partPaid > 0 ? sumRow('Paid', `− ${fmt(partPaid)} ${cur}`) : ''}
            </table>
            ${band(selected.paid ? 'Balance' : 'Balance due', Math.max(0, total - deposit - partPaid))}` : band('Total', total)}
          </div>
        </div>

        ${deliveryInfo.length ? `
        <!-- Delivery details -->
        <div data-keep style="margin-top:18px;border:1px solid ${frame};border-radius:12px;overflow:hidden;">
          <div style="background:#f3f4f6;padding:8px 16px;border-bottom:1px solid ${frame};${label}color:${sub};">Delivery details</div>
          <div style="display:flex;padding:12px 16px;gap:0;">
            ${deliveryInfo.map(([k, v], i) => `
            <div style="flex:1;min-width:0;${i ? `padding-left:16px;border-left:1px solid ${frame};` : ''}${i < deliveryInfo.length - 1 ? 'padding-right:16px;' : ''}">
              <div style="${label}">${k}</div>
              <div style="font-size:10px;color:${ink};margin-top:5px;word-break:break-word;">${esc(v)}</div>
            </div>`).join('')}
          </div>
        </div>` : ''}

        ${selected.notes ? `
        <div data-keep style="margin-top:18px;border:1px solid ${frame};border-radius:10px;padding:10px 14px;">
          <div style="${label}">Notes</div>
          <div style="font-size:8.5px;color:${sub};margin-top:4px;white-space:pre-wrap;">${esc(selected.notes)}</div>
        </div>` : ''}

        <!-- Footer -->
        <div data-keep data-tail style="margin-top:30px;padding-top:10px;border-top:1px solid ${line};display:flex;justify-content:space-between;font-size:7.5px;color:${muted};">
          <span>Thank you for your business.</span>
          <span>Invoice ${esc(selected.number)}</span>
        </div>
      </div>`;

    Object.assign(container.style, { position: 'fixed', left: '-9999px', top: '0', width: '680px', background: '#f5f5f5', zIndex: '-1' });
    container.classList.add('rt-classic'); document.body.appendChild(container);
    try {
      const root = container.firstElementChild as HTMLElement;
      // Blocks that must never be cut between pages (rows, totals, delivery,
      // notes, footer). Positions are in CSS px relative to the document top.
      const rootTop = root.getBoundingClientRect().top;
      const rootLeft = root.getBoundingClientRect().left;
      const keep = [...root.querySelectorAll<HTMLElement>('[data-keep]')].map(el => {
        const r = el.getBoundingClientRect();
        return { top: r.top - rootTop, bottom: r.bottom - rootTop, tail: el.hasAttribute('data-tail') };
      });

      const canvas = await html2canvas(root, { scale: 4, useCORS: true, backgroundColor: '#fff', logging: false });
      // Stamps are drawn straight onto the page canvas (see drawStamp).
      {
        const k = canvas.width / root.offsetWidth;
        const cctx = canvas.getContext('2d');
        cctx?.save();
        cctx?.setTransform(1, 0, 0, 1, 0, 0); // html2canvas leaves its own scale on the context
        root.querySelectorAll<HTMLElement>('[data-stamp]').forEach(el => {
          const r = el.getBoundingClientRect();
          const kind = el.dataset.stamp === 'delivered' ? 'delivered' : 'paid';
          const d = kind === 'paid' ? paidDate : deliveredDate;
          const st = drawStamp(kind, fmtSealDate(d), selected.number, k);
          cctx?.drawImage(st, (r.left - rootLeft) * k, (r.top - rootTop) * k, r.width * k, r.height * k);
        });
        cctx?.restore();
      }
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const cssW = root.offsetWidth;
      const cssH = root.offsetHeight;
      const pxPerCss = canvas.width / cssW;
      const mmPerCss = pageW / cssW;
      const pageCss = pageH / mmPerCss;
      const contTopCss = 28;

      let start = 0;
      let page = 0;
      while (start < cssH - 1) {
        if (page > 0) {
          const rest = keep.filter(b => b.bottom > start + 1);
          if (rest.length && rest.every(b => b.tail)) break;
        }
        const offset = page === 0 ? 0 : contTopCss;
        let end = Math.min(cssH, start + pageCss - offset);
        if (end < cssH) {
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
      downloadBlob(pdf.output('blob'), `${selected.number}.pdf`);
    } catch (err) { console.error('PDF export failed:', err); alert('Ошибка экспорта PDF: ' + (err instanceof Error ? err.message : String(err))); }
    finally { container.remove(); }
  }

  // ── Packing list values (PDF and Excel) ──
  // Date: the «Доставлено» date entered in the order (older orders may have only delivery_date).
  function packingDate(): string {
    const d = (selected?.delivered && selected.delivered_at) || selected?.delivery_date;
    return d ? fmtDate(d) : '—';
  }
  // Packages as typed, unit in capitals: «130 ctn» → «130 CTN»; a bare number means cartons.
  function packingPackages(): string {
    const q = delivery.qty.trim();
    if (!q) return '—';
    return /^\d+$/.test(q) ? `${q} CTN` : q.replace(/\b(ctns?|pcs|sets?)\b/gi, u => u.toUpperCase());
  }
  // Total quantity with its unit: «130 CTN», or «100 PCS + 5 SET» when units are mixed.
  function packingTotal(): string {
    const by = new Map<string, number>();
    items.forEach(i => { const u = i.uom || 'PCS'; by.set(u, (by.get(u) ?? 0) + i.quantity); });
    return [...by].map(([u, n]) => `${n} ${u}`).join(' + ') || '0';
  }

  async function exportPackingExcel() {
    const XLSX = await import('xlsx-js-style');
    if (!selected) return;
    try {
    const date = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const COLS = 9;
    const thin = { style: 'thin', color: { rgb: 'D1D5DB' } };
    const med  = { style: 'medium', color: { rgb: '374151' } };
    const allThin = { top: thin, bottom: thin, left: thin, right: thin };
    const allMed  = { top: med, bottom: med, left: med, right: med };
    const baseFont = { name: 'Arial', sz: 10 };
    const boldFont = { ...baseFont, bold: true };
    const articleFont = { name: 'Calibri', sz: 10, bold: true, color: { rgb: '111827' } };
    const NUM = '#,##0.00';
    const cell = (v: string | number, s: object): XLSX.CellObject => ({ v, t: typeof v === 'number' ? 'n' : 's', s });
    const hdrCell = (v: string) => cell(v, {
      font: { ...boldFont, sz: 9, color: { rgb: '6B7280' } },
      fill: { fgColor: { rgb: 'F3F4F6' } },
      alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
      border: allThin,
    });
    const totalCell = (v: number) => cell(v, {
      font: { ...boldFont, sz: 11, color: { rgb: '111827' } },
      alignment: { horizontal: 'right', vertical: 'center' },
      fill: { fgColor: { rgb: 'F3F4F6' } },
      border: allMed, numFmt: NUM,
    } as object);
    const sumRow = (label: string, value: number, isTotal = false) => {
      const row: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      row[6] = cell(label, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin, ...(isTotal ? { fill: { fgColor: { rgb: 'F3F4F6' } } } : {}) });
      row[7] = isTotal ? totalCell(value) : cell(value, { font: boldFont, alignment: { horizontal: 'right', vertical: 'center' }, border: allThin, numFmt: NUM } as object);
      return row;
    };
    const aoa: (XLSX.CellObject | null)[][] = [];
    const merges: XLSX.Range[] = [];
    const rowH: { hpt: number }[] = [];
    let r = 0;

    aoa.push([
      cell('PACKING LIST', { font: { name: 'Arial', bold: true, sz: 16, color: { rgb: '111827' } }, alignment: { horizontal: 'left', vertical: 'center' } }),
      null, null, null, null,
      cell(`№ ${selected.number}`, { font: { name: 'Arial', bold: true, sz: 13, color: { rgb: '374151' } }, alignment: { horizontal: 'right', vertical: 'center' } }),
      null, null, null,
    ]);
    merges.push({ s: { r, c: 0 }, e: { r, c: 5 } });
    merges.push({ s: { r, c: 6 }, e: { r, c: 8 } });
    rowH[r] = { hpt: 28 }; r++;

    aoa.push([
      cell(`Дата: ${date}`, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' } }),
      null, null, null, null,
      cell(`КК: ${selected.client_code || '—'}`, { font: { ...baseFont, color: { rgb: '6B7280' } }, alignment: { horizontal: 'right', vertical: 'center' } }),
      null, null, null,
    ]);
    merges.push({ s: { r, c: 0 }, e: { r, c: 5 } });
    merges.push({ s: { r, c: 6 }, e: { r, c: 8 } });
    rowH[r] = { hpt: 16 }; r++;

    if (selected.client) {
      aoa.push([
        cell(selected.client, { font: { ...boldFont, sz: 11, color: { rgb: '374151' } }, alignment: { horizontal: 'left', vertical: 'center' } }),
        ...Array(COLS - 1).fill(null),
      ]);
      merges.push({ s: { r, c: 0 }, e: { r, c: COLS - 1 } });
      rowH[r] = { hpt: 16 }; r++;
    }

    aoa.push(Array(COLS).fill(null)); rowH[r] = { hpt: 6 }; r++;

    const plLabelFill = { fgColor: { rgb: 'D3E6DA' } };
    const plValueFill = { fgColor: { rgb: 'E2EFE6' } };
    const plBorder = { style: 'thin', color: { rgb: '8DB7A0' } };
    const plAllBorder = { top: plBorder, bottom: plBorder, left: plBorder, right: plBorder };
    aoa.push([cell('ДЕТАЛИ ЗАКАЗА / ORDER DETAILS', { font: { ...boldFont, sz: 13, color: { rgb: '14532D' } }, alignment: { horizontal: 'center', vertical: 'center' }, fill: plLabelFill, border: { bottom: { style: 'medium', color: { rgb: '2F6B4F' } } } }), ...Array(COLS - 1).fill(null)]);
    merges.push({ s: { r, c: 0 }, e: { r, c: COLS - 1 } });
    rowH[r] = { hpt: 26 }; r++;

    // Big order details: places / boxes first, then the rest
    // Box marking = client code, biggest line
    {
      const row: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      const mFill = { fgColor: { rgb: 'FFFFFF' } };
      const mBorder = { style: 'medium', color: { rgb: '111827' } };
      const mAll = { top: mBorder, bottom: mBorder, left: mBorder, right: mBorder };
      row[0] = cell('Маркировка коробок · Box marking', { font: { ...boldFont, sz: 12, color: { rgb: '111827' } }, alignment: { horizontal: 'center', vertical: 'center' }, fill: mFill, border: mAll });
      row[4] = cell(selected.client_code || '—', { font: { name: 'Arial', bold: true, sz: 24, color: { rgb: '111827' } }, alignment: { horizontal: 'center', vertical: 'center' }, fill: mFill, border: mAll });
      merges.push({ s: { r, c: 0 }, e: { r, c: 3 } });
      merges.push({ s: { r, c: 4 }, e: { r, c: COLS - 1 } });
      aoa.push(row); rowH[r] = { hpt: 40 }; r++;
    }
    const details: [string, string, boolean][] = [
      ['Мест / коробок · Packages', packingPackages(), true],
      ['Позиций · Line items', String(items.length), true],
      ['Всего · Total QTY', packingTotal(), true],
      ['Дата доставки · Delivery date', packingDate(), false],
      ['Тип доставки · Delivery type', selected.delivery_type || '—', false],
      ['Местоположение · Zone', proformaZone(selected) || '—', false],
      ['Адрес / ТК · Delivery location', proformaDeliveryAddress(selected) || '—', false],
    ];

    details.forEach(([label, value, big]) => {
      const row: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      row[0] = cell(label, { font: { ...boldFont, sz: 11, color: { rgb: '374151' } }, alignment: { horizontal: 'center', vertical: 'center' }, fill: plLabelFill, border: plAllBorder });
      row[4] = cell(value, { font: { ...boldFont, sz: big ? 16 : 12, color: { rgb: '111827' } }, alignment: { horizontal: 'center', vertical: 'center' }, fill: plValueFill, border: plAllBorder });
      merges.push({ s: { r, c: 0 }, e: { r, c: 3 } });
      merges.push({ s: { r, c: 4 }, e: { r, c: COLS - 1 } });
      aoa.push(row); rowH[r] = { hpt: big ? 28 : 22 }; r++;
    });

    aoa.push(Array(COLS).fill(null)); rowH[r] = { hpt: 8 }; r++;

    aoa.push(['№', 'BRAND', 'COO', 'PART NUMBER', 'DESCRIPTION', 'QTY', 'UOM', 'PRICE', 'TOTAL'].map(h => hdrCell(h)));
    rowH[r] = { hpt: 22 }; r++;

    items.forEach((item, idx) => {
      const rowFill = idx % 2 !== 0 ? { fill: { fgColor: { rgb: 'F3F4F6' } } } : {};
      const dc = (v: string | number, align: 'left'|'center'|'right' = 'left', extra: object = {}) => cell(v, { font: baseFont, alignment: { horizontal: align, vertical: 'center', wrapText: true }, border: allThin, ...rowFill, ...extra });
      const bd = (v: string | number, align: 'left'|'center'|'right' = 'left') => cell(v, { font: boldFont, alignment: { horizontal: align, vertical: 'center' }, border: allThin, ...rowFill });
      const ac2 = (v: string) => cell(v, { font: { ...articleFont, color: { rgb: '1F2937' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: allThin, ...rowFill });
      const sellTotal = item.quantity * item.unit_price;
      aoa.push([
        dc(idx + 1, 'center'),
        bd(item.brand || '', 'center'),
        dc(item.origin || '', 'center'),
        ac2(item.article || ''),
        dc(item.description || ''),
        dc(item.quantity, 'center'),
        dc(item.uom || '', 'center'),
        dc(item.unit_price, 'right', { numFmt: NUM }),
        dc(+sellTotal.toFixed(2), 'right', { numFmt: NUM }),
      ]);
      rowH[r] = { hpt: 20 }; r++;
    });

    aoa.push(Array(COLS).fill(null)); rowH[r] = { hpt: 6 }; r++;

    const qtyRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
    qtyRow[4] = cell('Total QTY:', { font: { ...boldFont, sz: 9, color: { rgb: '6B7280' } }, alignment: { horizontal: 'right', vertical: 'center' }, border: allMed });
    qtyRow[5] = cell(totalQty, { font: { ...boldFont, sz: 11, color: { rgb: '111827' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: allMed });
    aoa.push(qtyRow); rowH[r] = { hpt: 22 }; r++;

    aoa.push(sumRow('Subtotal:', +subtotal.toFixed(2))); rowH[r] = { hpt: 18 }; r++;
    if (discountAmt > 0) {
      const discLabel = selected.discount_mode === 'fixed' ? 'Discount:' : `Discount ${selected.discount_percent}%:`;
      aoa.push(sumRow(discLabel, +(-discountAmt).toFixed(2))); rowH[r] = { hpt: 18 }; r++;
    }
    if (taxAmt > 0) {
      aoa.push(sumRow(`VAT ${selected.tax_percent}%:`, +taxAmt.toFixed(2))); rowH[r] = { hpt: 18 }; r++;
    }
    if (extraExpenses > 0) {
      aoa.push(sumRow(`${deliveryLabel}:`, +extraExpenses.toFixed(2))); rowH[r] = { hpt: 18 }; r++;
    }
    aoa.push(sumRow('TOTAL:', +total.toFixed(2), true)); rowH[r] = { hpt: 24 }; r++;

    if ((selected.deposit_amount ?? 0) > 0) {
      aoa.push(sumRow('Депозит:', +(selected.deposit_amount ?? 0).toFixed(2))); rowH[r] = { hpt: 18 }; r++;
      aoa.push(sumRow('Остаток:', +Math.max(0, total - (selected.deposit_amount ?? 0)).toFixed(2))); rowH[r] = { hpt: 18 }; r++;
    }

    if (selected.paid || selected.delivered) {
      aoa.push(Array(COLS).fill(null)); rowH[r] = { hpt: 8 }; r++;
      const stampText = [selected.paid ? 'PAID' : '', selected.delivered ? 'DELIVERED' : ''].filter(Boolean).join('   ·   ');
      const stampRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      stampRow[3] = cell(`  ${stampText}  `, {
        font: { name: 'Arial', bold: true, sz: 14, color: { rgb: selected.paid ? '15803D' : '1D4ED8' } },
        alignment: { horizontal: 'center', vertical: 'center' },
        fill: { fgColor: { rgb: selected.paid ? 'F0FDF4' : 'EFF6FF' } },
        border: { top: { style: 'medium', color: { rgb: selected.paid ? '15803D' : '1D4ED8' } }, bottom: { style: 'medium', color: { rgb: selected.paid ? '15803D' : '1D4ED8' } }, left: { style: 'medium', color: { rgb: selected.paid ? '15803D' : '1D4ED8' } }, right: { style: 'medium', color: { rgb: selected.paid ? '15803D' : '1D4ED8' } } },
      } as object);
      merges.push({ s: { r, c: 3 }, e: { r, c: 6 } });
      aoa.push(stampRow); rowH[r] = { hpt: 30 }; r++;
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa as XLSX.CellObject[][]);
    ws['!cols'] = [{ wch: 5 }, { wch: 13 }, { wch: 9 }, { wch: 17 }, { wch: 34 }, { wch: 8 }, { wch: 8 }, { wch: 13 }, { wch: 14 }];
    ws['!rows'] = rowH;
    ws['!merges'] = merges;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'PL');
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    downloadBlob(new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `PL_${selected.client_code || 'CLIENT'}.xlsx`);
    } catch (err) { console.error('Excel export failed:', err); alert('Ошибка экспорта Excel: ' + (err instanceof Error ? err.message : String(err))); }
  }

  async function exportPackingPdf() {
    const esc = (v: string | null | undefined) => (v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
    if (!selected) return;
    const date = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    document.getElementById('pl-pdf-render')?.remove();
    const container = document.createElement('div');
    container.id = 'pl-pdf-render';

    const rows = items.map((item, idx) => `
      <tr style="height:32px;background:${idx % 2 !== 0 ? '#f3f4f6' : '#ffffff'};">
        <td class="ctr">${idx + 1}</td><td class="ctr">${esc(item.brand || '')}</td><td class="ctr">${esc(item.origin || '')}</td>
        <td class="ctr mono">${esc(item.article || '')}</td><td class="desc">${esc(item.description || '')}</td>
        <td class="ctr">${item.quantity}</td><td class="ctr">${esc(item.uom || '')}</td>
      </tr>`).join('');

    const deliveryDate = packingDate();
    // Big tiles: places / boxes, line items, total pieces
    const bigTile = (label: string, value: string) => `
      <div style="flex:1;background:#fff;border:1px solid #8db7a0;border-radius:8px;padding:12px 14px;text-align:center;">
        <div style="font-size:11px;font-weight:700;color:#14532d;text-transform:uppercase;letter-spacing:.05em;">${label}</div>
        <div style="font-size:${value.length > 10 ? 20 : 34}px;font-weight:900;color:#111827;line-height:1.25;margin-top:2px;padding-bottom:8px;font-variant-numeric:tabular-nums;">${esc(value || '—')}</div>
      </div>`;
    const smallTile = (label: string, value: string) => `
      <div style="flex:1;background:#fff;border:1px solid #8db7a0;border-radius:8px;padding:10px 12px;text-align:center;">
        <div style="font-size:10px;font-weight:700;color:#4b5563;white-space:nowrap;">${label}</div>
        <div style="font-size:16px;font-weight:800;color:#111827;margin-top:3px;padding-bottom:4px;word-break:break-word;">${esc(value || '—')}</div>
      </div>`;

    container.innerHTML = `
      <div style="font-family:'Arial','Helvetica Neue',Helvetica,sans-serif;font-size:8px;color:#111;padding:30px;width:900px;background:#fff;box-sizing:border-box;">
        <div style="text-align:center;margin-bottom:20px;padding-bottom:14px;border-bottom:2px solid #111;">
          <div style="font-size:36px;font-weight:900;letter-spacing:0.18em;color:#111;line-height:1.2;padding-bottom:10px;font-family:'Calibri',sans-serif;">PACKING LIST</div>
          <div style="font-size:12px;font-weight:700;color:#555;margin-top:3px;font-family:'Calibri',sans-serif;">${esc(selected.number)}</div>
          <div style="display:flex;justify-content:space-between;margin-top:12px;font-size:9px;">
            <div><span style="color:#888;font-weight:500;">КК: </span><span style="font-weight:700;">${esc(selected.client_code || '—')}</span></div>
            <div><span style="color:#888;font-weight:500;">Date: </span><span style="font-weight:700;">${date}</span></div>
          </div>
        </div>

        <div style="margin-bottom:20px;padding:16px 18px;background:#dcebe1;border:1.5px solid #2f6b4f;border-radius:10px;">
          <div style="font-size:15px;font-weight:900;text-transform:uppercase;letter-spacing:.06em;color:#14532d;margin-bottom:12px;text-align:center;">Детали заказа / Order Details</div>
          <div style="text-align:center;background:#fff;border:2.5px solid #111827;border-radius:8px;padding:12px 18px 16px;margin-bottom:12px;">
            <div style="font-size:13px;font-weight:900;color:#111827;text-transform:uppercase;letter-spacing:.06em;">Маркировка коробок · Box marking <span style="font-weight:600;color:#6b7280;text-transform:none;letter-spacing:0;">— код клиента</span></div>
            <div style="font-size:52px;font-weight:900;color:#111827;line-height:1.25;letter-spacing:.04em;margin-top:0;padding-bottom:14px;">${esc(selected.client_code || '—')}</div>
          </div>
          <div style="display:flex;gap:12px;margin-bottom:12px;">
            ${bigTile('Мест / коробок · Packages', packingPackages())}
            ${bigTile('Позиций · Line items', String(items.length))}
            ${bigTile('Всего · Total QTY', packingTotal())}
          </div>
          <div style="display:flex;gap:12px;">
            ${smallTile('Дата доставки · Delivery date', deliveryDate)}
            ${smallTile('Тип доставки · Delivery type', selected.delivery_type ?? '')}
            ${smallTile('Местоположение · Zone', proformaZone(selected))}
            ${smallTile('Адрес / ТК · Delivery location', proformaDeliveryAddress(selected))}
          </div>
        </div>

        <table style="width:100%;border-collapse:collapse;">
          <thead><tr style="border-bottom:1.5px solid #111;background:#f3f4f6;">
            <th style="width:22px;text-align:center;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;padding:6px 3px 8px;color:#333;border-right:1px solid #e0e0e0;">№</th>
            <th style="width:58px;text-align:center;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;padding:6px 3px 8px;color:#333;border-right:1px solid #e0e0e0;">Brand</th>
            <th style="width:42px;text-align:center;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;padding:6px 3px 8px;color:#333;border-right:1px solid #e0e0e0;">COO</th>
            <th style="width:96px;text-align:center;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;padding:6px 3px 8px;color:#333;border-right:1px solid #e0e0e0;">Part Number</th>
            <th style="text-align:center;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;padding:6px 3px 8px;color:#333;border-right:1px solid #e0e0e0;">Description</th>
            <th style="width:34px;text-align:center;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;padding:6px 3px 8px;color:#333;border-right:1px solid #e0e0e0;">QTY</th>
            <th style="width:34px;text-align:center;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;padding:6px 3px 8px;color:#333;">UOM</th>
          </tr></thead>
          <tbody>${rows
            .replace(/class="ctr mono"/g, 'style="text-align:center;font-family:\'Calibri\',sans-serif;font-size:9px;font-weight:700;color:#111827;padding:5px 3px;vertical-align:middle;height:32px;line-height:1.2;border-right:1px solid #ebebeb;border-bottom:1px solid #ebebeb;white-space:nowrap;letter-spacing:0.02em;"')
            .replace(/class="ctr"/g, 'style="text-align:center;font-variant-numeric:tabular-nums;padding:5px 3px;vertical-align:middle;border-right:1px solid #ebebeb;border-bottom:1px solid #ebebeb;white-space:nowrap;"')
            .replace(/class="desc"/g, 'style="text-align:center;padding:5px 3px;vertical-align:middle;border-right:1px solid #ebebeb;border-bottom:1px solid #ebebeb;word-break:break-word;font-size:8px;line-height:1.3;"')}</tbody>
        </table>
        <div style="margin-top:18px;display:flex;justify-content:space-between;align-items:flex-end;">
          <div style="font-size:9px;color:#888;">
            <span style="font-weight:700;text-transform:uppercase;letter-spacing:.05em;">Total QTY:</span>
            <span style="font-weight:800;color:#111;margin-left:6px;">${packingTotal()}</span>
          </div>
          ${(selected.deposit_amount ?? 0) > 0 ? `<table style="min-width:220px;border-top:1px solid #ddd;margin-top:8px;">
            <tr><td style="font-size:12px;font-weight:800;color:#666;padding-right:20px;padding-top:4px;">Amount</td><td style="font-size:12px;font-weight:800;text-align:right;font-variant-numeric:tabular-nums;padding-top:4px;">${fmt(total)} ${selected.currency}</td></tr>
            <tr><td style="color:#2563eb;font-size:9px;font-weight:500;padding-right:20px;padding-top:3px;padding-bottom:3px;">Deposit</td><td style="text-align:right;font-variant-numeric:tabular-nums;font-weight:600;font-size:9px;color:#2563eb;">− ${fmt(selected.deposit_amount ?? 0)} ${selected.currency}</td></tr>
            <tr><td style="font-size:11px;font-weight:800;border-top:1.5px dashed #2563eb;color:#2563eb;padding-right:20px;padding-top:4px;padding-bottom:2px;">Balance Due</td><td style="font-size:11px;font-weight:800;border-top:1.5px dashed #2563eb;text-align:right;font-variant-numeric:tabular-nums;color:#2563eb;padding-top:4px;padding-bottom:2px;">${fmt(Math.max(0, total - (selected.deposit_amount ?? 0)))} ${selected.currency}</td></tr>
          </table>` : ''}
        </div>
      </div>`;

    Object.assign(container.style, { position: 'fixed', left: '-9999px', top: '0', width: '900px', background: '#fff', zIndex: '-1' });
    container.classList.add('rt-classic'); document.body.appendChild(container);
    try {
      const canvas = await html2canvas(container.firstElementChild as HTMLElement, { scale: 2, useCORS: true, backgroundColor: '#fff', logging: false });
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const imgH = (canvas.height * pageW) / canvas.width;
      let yOffset = 0; let remaining = imgH;
      while (remaining > 0) { pdf.addImage(imgData, 'PNG', 0, -yOffset, pageW, imgH); remaining -= pageH; yOffset += pageH; if (remaining > 0) pdf.addPage(); }
      const pdfBlob = pdf.output('blob');
      downloadBlob(pdfBlob, `PL_${selected.client_code || 'CLIENT'}.pdf`);
    } catch (err) { console.error('PDF export failed:', err); alert('Ошибка экспорта PDF: ' + (err instanceof Error ? err.message : String(err))); }
    finally { container.remove(); }
  }

  async function exportSupplierExcel(supplierName: string) {
    const XLSX = await import('xlsx-js-style');
    if (!selected) return;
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
    const COLS = 8;

    aoa.push([cell(`Supplier: ${supplierName}`, { font: { name: 'Arial', bold: true, sz: 14 }, alignment: { horizontal: 'left', vertical: 'center' } }), ...Array(COLS - 1).fill(null)]);
    rowH[r++] = { hpt: 26 };
    aoa.push([cell(`Invoice No. ${selected.number}`, { font: { name: 'Arial', sz: 10, color: { rgb: '6B7280' } }, alignment: { horizontal: 'left', vertical: 'center' } }), ...Array(COLS - 1).fill(null)]);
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
      const price = item.purchase_price ?? 0;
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

    aoa.push(Array(COLS).fill(null)); rowH[r++] = { hpt: 8 };

    const labelStyle = (color: string) => ({ font: { ...boldFont, color: { rgb: color } }, alignment: { horizontal: 'right', vertical: 'center' }, border: thickBottom });
    const valueStyle = (color: string, bg?: string) => ({ font: { ...boldFont, sz: 11, color: { rgb: color } }, alignment: { horizontal: 'right', vertical: 'center' }, numFmt: NUM, border: thickBottom, ...(bg ? { fill: { fgColor: { rgb: bg } } } : {}) });

    const qtyRow: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
    qtyRow[5] = cell(totalQty, { font: { ...boldFont, sz: 11, color: { rgb: '111827' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: thickBottom });
    qtyRow[6] = cell('Total Qty:', labelStyle('374151'));
    aoa.push(qtyRow); rowH[r++] = { hpt: 20 };

    if (hasTax) {
      const taxableSum = supplierItems.reduce((s, i, idx) => {
        if (!i.purchase_tax_enabled) return s;
        const raw = i.quantity * (i.purchase_price ?? 0);
        const sDiscMode = i.supplier_discount_mode ?? 'percent';
        const disc = sDiscMode === 'percent'
          ? raw * (1 - (i.supplier_discount_percent ?? 0) / 100)
          : Math.max(0, raw - (idx === 0 ? (i.supplier_discount_fixed ?? 0) : 0));
        return s + disc;
      }, 0);
      const taxAmt = taxableSum * (TAX_RATE / 100);
      const totalWithTax = subtotal + taxAmt;

      const r1: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      r1[6] = cell('Subtotal:', labelStyle('374151'));
      r1[7] = cell(subtotal, { ...valueStyle('111827'), numFmt: NUM } as object);
      aoa.push(r1); rowH[r++] = { hpt: 20 };

      const r2: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      r2[6] = cell(`VAT ${TAX_RATE}%:`, labelStyle('DC2626'));
      r2[7] = cell(taxAmt, { ...valueStyle('DC2626', 'FEF2F2'), numFmt: NUM } as object);
      aoa.push(r2); rowH[r++] = { hpt: 20 };

      const r3: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      r3[6] = cell('TOTAL:', labelStyle('111827'));
      r3[7] = cell(totalWithTax, { ...valueStyle('111827', 'F3F4F6'), numFmt: NUM } as object);
      aoa.push(r3); rowH[r++] = { hpt: 22 };
    } else {
      const r1: (XLSX.CellObject | null)[] = Array(COLS).fill(null);
      r1[6] = cell('TOTAL:', labelStyle('111827'));
      r1[7] = cell(subtotal, { ...valueStyle('111827', 'F3F4F6'), numFmt: NUM } as object);
      aoa.push(r1); rowH[r++] = { hpt: 22 };
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa as XLSX.CellObject[][]);
    ws['!cols'] = [{ wch: 5 }, { wch: 17 }, { wch: 13 }, { wch: 9 }, { wch: 34 }, { wch: 7 }, { wch: 13 }, { wch: 14 }];
    ws['!rows'] = rowH;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, supplierName.slice(0, 31));
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    downloadBlob(new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${selected.number}_${supplierName}.xlsx`);
    } catch (err) { console.error('Supplier Excel export failed:', err); alert('Ошибка экспорта Excel: ' + (err instanceof Error ? err.message : String(err))); }
  }

  // ── Shared list renderer ──────────────────────────────────────────────
  function InvoiceList({ list, title, isArchive }: { list: Proforma[]; title: string; isArchive?: boolean }) {
    const filtered = searchQ.trim()
      ? list.filter(p => p.number.toLowerCase().includes(searchQ.toLowerCase()) || (p.client_code ?? '').toLowerCase().includes(searchQ.toLowerCase()))
      : list;
    const unpaidCount = filtered.filter(p => !p.paid).length;
    const undeliveredCount = filtered.filter(p => !p.delivered).length;
    return (
      <div className="flex flex-col h-full bg-slate-50 font-pro">
        <div className="shrink-0 bg-white border-b border-slate-200 px-5 sm:px-8 pt-6 pb-5">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-3">
              {isArchive && (
                <button onClick={() => setView('list')} aria-label="Вернуться к счетам"
                  className="mt-1 flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-slate-400 hover:text-slate-800 transition-colors">
                  <ChevronLeft size={15} />
                </button>
              )}
              <div>
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-50 text-accent-600 ring-1 ring-accent-100">
                    {isArchive ? <Archive size={18} /> : <Receipt size={18} />}
                  </div>
                  <div>
                    <h2 className="mt-0.5 text-xl font-semibold tracking-tight text-slate-900">{title}</h2>
                  </div>
                  <span className="ml-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold tabular-nums text-slate-500">{list.length}</span>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                  <span><strong className="text-slate-700">{filtered.length}</strong> показано</span>
                  {!isArchive && <span><strong className="text-slate-700">{unpaidCount}</strong> ожидают оплаты</span>}
                  {!isArchive && <span><strong className="text-slate-700">{undeliveredCount}</strong> ожидают доставки</span>}
                  {filtered.length > 0 && (
                    <span className="text-slate-500">Общая сумма:{' '}
                      {Object.entries(filtered.reduce<Record<string, number>>((acc, p) => {
                        acc[p.currency] = (acc[p.currency] ?? 0) + (p.total_amount ?? 0);
                        return acc;
                      }, {})).map(([cur, sum], i) => (
                        <strong key={cur} className="text-slate-900 tabular-nums">{i > 0 ? ' · ' : ''}{fmt(sum)} {cur}</strong>
                      ))}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 self-end lg:self-start">
              {!isArchive && (
                <>
                  <button onClick={() => setView('archive')} title="Архив"
                    className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-500 hover:border-slate-400 hover:text-slate-900 transition-all">
                    <Archive size={14} />Архив {archived.length > 0 && <span className="text-slate-400">{archived.length}</span>}
                  </button>
                  <button onClick={() => setView('trash')} title="Корзина"
                    className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-400 hover:border-red-300 hover:bg-red-50 hover:text-red-600 transition-all">
                    <Trash size={14} />{trashed.length > 0 && trashed.length}
                  </button>
                  <button onClick={openMergeModal}
                    className="flex items-center gap-1.5 rounded-xl bg-accent-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-accent-700 transition-all">
                    <PlusIcon size={14} />Создать счёт
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="relative mt-5 max-w-2xl">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input ref={searchRef} value={searchQ} onChange={e => setSearchQ(e.target.value)}
              placeholder="Поиск по номеру или коду клиента..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm text-slate-800 placeholder-slate-400 outline-none transition-all focus:border-zinc-900 focus:bg-white focus:ring-4 focus:ring-blue-50" />
            {searchQ && <button onClick={() => setSearchQ('')} aria-label="Очистить поиск" className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 hover:text-slate-800">Очистить</button>}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-8">
          {loading ? (
            <Bones className="" rows={8} />
          ) : list.length === 0 ? (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center py-20 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-300 shadow-sm">{isArchive ? <Archive size={23} /> : <Receipt size={23} />}</div>
              <p className="text-sm font-bold text-slate-700">{isArchive ? 'Архив пуст' : 'Нет счетов'}</p>
              {!isArchive && <p className="mt-1 text-xs text-slate-400">Подтвердите смету в разделе «Смета», чтобы она появилась здесь</p>}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">По вашему запросу ничего не найдено</div>
          ) : (
            <div className="mx-auto max-w-[1240px]">
              <div className="mb-2 hidden grid-cols-[150px_minmax(0,1fr)_170px_24px] items-center gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 shadow-sm sm:grid">
                <span>Клиент</span><span>Счёт и статус</span><span className="text-right">Сумма</span><span />
              </div>
              <div className="space-y-1.5">
                {filtered.map(p => {
                  const pSubtotal = p.total_amount;
                  const sym = currencySymbol[p.currency] ?? p.currency;
                  return (
                    <div key={p.id} className="group relative rounded-xl border border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md">
                      <button onClick={() => openDetail(p)} className="grid w-full grid-cols-1 items-center gap-2 px-4 py-2.5 text-left transition-colors hover:bg-slate-50 sm:grid-cols-[150px_minmax(0,1fr)_170px_24px] sm:gap-3 sm:px-5">
                        <div className="flex items-center gap-2 sm:block">
                          <span className="flex h-7 min-w-7 items-center justify-center rounded-lg bg-slate-100 px-2 font-pro text-[11px] font-black tracking-widest text-slate-800 uppercase">{p.client_code || '—'}</span>
                          <span className="text-xs text-slate-400 sm:hidden">Клиент</span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-pro text-sm font-extrabold text-slate-900">{p.number}</span>
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-slate-500">{p.currency}</span>
                            {p.paid && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold text-emerald-700">ОПЛАЧЕНО</span>}
                            {p.delivered && <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[9px] font-bold text-blue-700">ДОСТАВЛЕНО</span>}
                            {(p.deposit_amount ?? 0) > 0 && <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[9px] font-bold text-amber-700">ДЕПОЗИТ</span>}
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-400">{p.confirmed_at ? fmtDate(p.confirmed_at) : fmtDate(p.created_at)}</div>
                        </div>
                        <div className="flex items-center justify-between sm:block sm:text-right">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 sm:hidden">Сумма</span>
                          <span className="font-pro text-sm font-black tabular-nums text-slate-900">{pSubtotal > 0 ? fmt(pSubtotal) : '—'} <span className="text-[10px] font-bold text-slate-400">{sym}</span></span>
                        </div>
                        <ChevronRight size={16} className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-300 transition-colors group-hover:text-zinc-900 sm:static sm:translate-y-0" />
                      </button>
                      <div className="absolute left-1 top-1/2 z-10 flex -translate-y-1/2 flex-col rounded-lg border border-slate-200 bg-white shadow-sm opacity-70 transition-opacity group-hover:opacity-100">
                        <button onClick={e => { e.stopPropagation(); moveInvoice(p, 'up', !!isArchive); }} title="Переместить выше" aria-label="Переместить выше" className="rounded-t-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-zinc-900"><ChevronUp size={13} /></button>
                        <button onClick={e => { e.stopPropagation(); moveInvoice(p, 'down', !!isArchive); }} title="Переместить ниже" aria-label="Переместить ниже" className="rounded-b-lg border-t border-slate-100 p-1.5 text-slate-400 hover:bg-slate-100 hover:text-zinc-900"><ChevronDown size={13} /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (showMerge) return createPortal(
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 flex-shrink-0">
          <div className="flex items-center gap-2">
            {!mergeSelectedClient ? (
              <h3 className="text-sm font-bold text-gray-900">Создать счёт из смет</h3>
            ) : (
              <button onClick={() => { setMergeSelectedClient(null); setMergeSmetas([]); setMergeSelectedIds(new Set()); }}
                className="flex items-center gap-1 text-sm font-bold text-gray-900">
                <ChevronLeft size={16} />{mergeSelectedClient.name}
              </button>
            )}
          </div>
          <button onClick={() => setShowMerge(false)} className="p-1 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-700 transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {mergeLoading ? (
            <div className="flex items-center justify-center py-12">
              <div className="w-6 h-6 border-2 border-gray-300 border-t-gray-700 rounded-full animate-spin" />
            </div>
          ) : !mergeSelectedClient ? (
            mergeClients.length === 0 ? (
              <p className="text-center text-sm text-gray-400 py-12">Нет клиентов</p>
            ) : (
              <>
                <div className="relative mb-3">
                  <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                  <input
                    value={mergeClientSearch}
                    onChange={e => setMergeClientSearch(e.target.value)}
                    placeholder="Поиск клиента..."
                    className="w-full pl-10 pr-3 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent transition-all bg-white"
                  />
                </div>
                <div className="space-y-2">
                  {mergeClients
                    .filter(c => {
                      const q = mergeClientSearch.toLowerCase().trim();
                      if (!q) return true;
                      return (c.code ?? '').toLowerCase().includes(q) || c.name.toLowerCase().includes(q);
                    })
                    .map(c => (
                    <button key={c.id} onClick={() => selectMergeClient(c)}
                      className="w-full flex items-center justify-between bg-white border border-gray-100 rounded-xl px-4 py-3 hover:border-gray-300 hover:shadow-sm transition-all text-left">
                      <div>
                        {c.code && <p className="text-base font-black tracking-widest uppercase text-gray-900 font-pro leading-tight">{c.code}</p>}
                        <p className="text-xs text-gray-400 mt-0.5">{c.name}</p>
                      </div>
                      <ChevronRight size={16} className="text-gray-300" />
                    </button>
                  ))}
                </div>
              </>
            )
          ) : mergeSmetas.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="w-14 h-14 rounded-2xl bg-gray-100 flex items-center justify-center mb-3">
                <Layers size={24} className="text-gray-300" />
              </div>
              <p className="text-sm text-gray-400">У этого клиента нет неподтверждённых смет</p>
            </div>
          ) : (
            <div className="space-y-2">
              {mergeSmetas.map(s => {
                const checked = mergeSelectedIds.has(s.id);
                return (
                  <button key={s.id} onClick={() => toggleMergeSmeta(s.id)}
                    className={`w-full flex items-center gap-3 rounded-xl px-4 py-3 border transition-all text-left ${checked ? 'border-gray-900 bg-gray-50' : 'border-gray-100 hover:border-gray-300'}`}>
                    <div className={`flex-shrink-0 w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${checked ? 'bg-accent-600 border-accent-600' : 'bg-white border-gray-300'}`}>
                      {checked && <Check size={12} className="text-white" strokeWidth={3} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="text-xs font-bold tracking-widest uppercase text-gray-400">PROFORMA</span>
                        <span className="text-sm font-extrabold text-gray-900 font-pro bg-gray-100 px-2 py-0.5 rounded-md">{s.number}</span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-gray-400">
                        <span>{s._itemCount} поз.</span>
                        <span className="font-semibold text-gray-600 tabular-nums">{fmt(s._total)} {s.currency}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {mergeSelectedClient && mergeSmetas.length > 0 && (
          <div className="px-5 py-4 border-t border-gray-100 flex items-center justify-between gap-3 flex-shrink-0">
            <div className="text-xs text-gray-500">
              Выбрано: <span className="font-bold text-gray-900">{mergeSelectedIds.size}</span> из {mergeSmetas.length}
            </div>
            <button onClick={createMergedInvoice} disabled={mergeSelectedIds.size === 0 || mergeCreating}
              className="flex items-center gap-1.5 text-sm font-semibold bg-accent-600 text-white px-5 py-2.5 rounded-xl hover:bg-accent-700 transition-all disabled:opacity-40">
              {mergeCreating ? <span className="w-4 h-4 border-2 border-gray-400 border-t-white rounded-full animate-spin" /> : <Check size={15} />}
              {mergeCreating ? 'Создание...' : 'Создать счёт'}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );

  if (view === 'list') return <InvoiceList list={proformas} title="Счёт" />;
  if (view === 'archive') return <InvoiceList list={archived} title="Архив" isArchive />;

  if (view === 'trash') return (
    <div className="flex flex-col h-full font-pro">
      <div className="px-5 pt-6 pb-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button onClick={() => setView('list')} className="text-sm text-gray-400 hover:text-gray-700 transition-colors">← Счёт</button>
            <h2 className="text-xl font-extrabold text-gray-900 tracking-tight">Корзина</h2>
            {trashed.length > 0 && <span className="text-xs text-gray-500 bg-gray-100 border border-gray-200 px-2.5 py-1 rounded-full font-semibold">{trashed.length}</span>}
          </div>
          {trashed.length > 0 && (
            <button
              onClick={() => setClearTrashConfirm(true)}
              disabled={clearingTrash}
              className="flex items-center gap-1.5 text-xs font-semibold text-red-500 bg-red-50 border border-red-200 px-3 py-1.5 rounded-lg hover:bg-red-100 transition-all disabled:opacity-50">
              {clearingTrash ? <span className="w-3 h-3 border-2 border-red-300 border-t-red-500 rounded-full animate-spin" /> : <AlertTriangle size={13} />}
              Очистить всё
            </button>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 pb-5 space-y-2">
        {trashed.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-center">
            <div className="w-14 h-14 rounded-2xl bg-gray-100 flex items-center justify-center mb-4">
              <Trash size={24} className="text-gray-300" />
            </div>
            <p className="text-sm text-gray-400">Корзина пуста</p>
          </div>
        ) : trashed.map(p => (
          <div key={p.id} className="bg-white border border-gray-100 rounded-xl px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="text-[10px] font-bold tracking-[0.15em] uppercase text-gray-400">INVOICE</span>
                  <span className="text-base font-extrabold font-pro text-gray-900 bg-gray-100 px-2 py-0.5 rounded-md">{p.number}</span>
                </div>
                {p.client_code && <p className="text-xs font-bold text-gray-600 font-pro tracking-widest">{p.client_code}</p>}
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button onClick={() => restoreFromTrash(p.id)}
                  className="flex items-center gap-1 text-xs font-semibold text-gray-500 border border-gray-200 px-2.5 py-1.5 rounded-lg hover:border-gray-400 hover:text-gray-700 transition-all">
                  <RotateCcw size={11} />Восстановить
                </button>
                <button onClick={() => { if (confirm(`Удалить «${p.number}» навсегда?`)) permanentDeleteInvoice(p.id); }}
                  className="flex items-center gap-1 text-xs font-semibold text-red-500 border border-red-200 px-2.5 py-1.5 rounded-lg hover:bg-red-50 transition-all">
                  <Trash2 size={11} />Навсегда
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {clearTrashConfirm && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-5 w-full max-w-sm shadow-2xl">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
                <AlertTriangle size={18} className="text-red-500" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-gray-900">Очистить корзину?</h3>
                <p className="text-xs text-gray-500 mt-0.5">Все {trashed.length} счетов будут удалены навсегда.</p>
              </div>
            </div>
            <div className="flex gap-2 mt-4">
              <button onClick={() => setClearTrashConfirm(false)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">
                Отмена
              </button>
              <button onClick={clearAllTrash}
                className="flex-1 py-2.5 rounded-xl bg-red-500 text-sm font-semibold text-white hover:bg-red-600 transition-colors">
                Удалить всё
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );

  // ── Edit ──────────────────────────────────────────────────────────────
  if (view === 'edit' && selected) {
    return createPortal(
      <div className="fixed inset-0 z-50 bg-white flex flex-col">
        <ProformaForm
          proforma={selected}
          editable
          owner={owner}
          onBack={() => void returnToDetail(selected.id)}
          onSaved={() => void returnToDetail(selected.id)}
        />
      </div>,
      document.body
    ) as React.ReactElement;
  }

  // ── Detail ────────────────────────────────────────────────────────────
  const canArchive = !!selected;
  // «Не оплачено / Оплачено» switch of the client payment card.
  const paidToggleBtn = (
    <button type="button" onClick={() => void handleStatusToggle('paid')} title="Оплата от клиента"
      className={`h-[30px] flex items-center gap-1.5 px-3 rounded-lg border text-xs font-semibold transition-all ${selected?.paid ? 'bg-emerald-500 border-emerald-500 text-white shadow-sm' : 'bg-white border-gray-200 text-gray-500 hover:border-emerald-300 hover:text-emerald-600'}`}>
      <CreditCard size={13} />{selected?.paid ? 'Оплачено' : 'Не оплачено'}
    </button>
  );

  // Client payment in one line: «Не оплачено / Оплачено», then (when paid) date and amount.
  // Amount defaults to the invoice amount; another amount → over / under payment.
  const renderClientPay = () => {
    if (!selected) return null;
    const label = <span className="text-[11px] font-medium text-gray-500 whitespace-nowrap">Оплата от клиента</span>;
    if (!selected.paid) return <div className="flex items-center gap-2">{label}{paidToggleBtn}</div>;
    const invoiceDue = Math.max(0, (selected.total_amount ?? 0) - Math.min(selected.deposit_amount ?? 0, Math.max(selected.total_amount ?? 0, 0)) - partialPaid(selected));
    const isCustom = parseExpenseLabels(selected.extra_delivery_label).paid !== undefined;
    const diff = invoicePayment(selected) - invoiceDue;
    const cur = selected.currency;
    const shown = customPaidInput ?? String(Math.round(invoiceDue * 100) / 100);
    const onAmount = (v: string) => {
      setCustomPaidInput(v);
      const n = parseFloat(v.replace(',', '.'));
      if (isNaN(n) || n <= 0 || Math.abs(n - invoiceDue) < 0.005) void savePaidAmount(null);
      else void savePaidAmount(n);
    };
    return (
      <div className="flex items-center gap-2 flex-wrap justify-end">
        {label}
        {paidToggleBtn}
        <input type="date" lang="ru" value={paidDate} title="Дата оплаты"
          onChange={e => { setPaidDate(e.target.value); void saveDateStamp('paid_at', e.target.value); }}
          className="h-[30px] w-[130px] px-2 rounded-lg border border-gray-200 bg-white text-xs text-gray-700 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-400" />
        <div className="relative" title="Сумма оплаты. По умолчанию — сумма счёта, можно вписать другую">
          <input type="text" inputMode="decimal" value={shown} placeholder="0.00"
            onChange={e => onAmount(e.target.value)}
            className="h-[30px] w-32 pl-2 pr-10 rounded-lg border border-gray-200 bg-white text-xs font-bold text-right tabular-nums text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-400" />
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-gray-400">{cur}</span>
        </div>
        {isCustom && Math.abs(diff) > 0.004 && (
          <span className={`text-[11px] font-medium whitespace-nowrap ${diff > 0 ? 'text-emerald-700' : 'text-amber-700'}`}
            title={diff > 0 ? 'Останется в балансе клиента' : 'Останется долгом клиента'}>
            {diff > 0 ? `Переплата ${fmt(diff)}` : `Недоплата ${fmt(-diff)}`}
          </span>
        )}
      </div>
    );
  };
  // With the supplier card on screen the client payment sits in its header line.
  // While the costs are hidden: how many of the unpaid suppliers were already asked, without names and sums.
  const waitingSup = canShowCost ? [] : Object.keys(supplierData).map(dueOf).filter(d => d !== null), askedSup = waitingSup.filter(d => d.asked).length;
  const hasSupCard = canShowCost && Object.keys(supplierData).length > 0;

  return createPortal(
    <div className="fixed inset-0 z-[50] bg-white flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-y-2.5 px-4 sm:px-6 py-3.5 border-b border-gray-100 flex-shrink-0 bg-white">
        <button onClick={() => {
            // Leaving without «Сохранить»: the changes are not saved
            setUnlocked(false);
            setEditOrig(null);
            if (openedFromOutside && onReturn) { setOpenedFromOutside(false); onReturn(); return; }
            setView(selected?.archived ? 'archive' : 'list');
          }}
          className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900 transition-colors">
          <X size={16} />Закрыть
        </button>
        <span className="text-base font-bold text-gray-900 tracking-wide font-pro">
          INVOICE <span className="font-pro font-extrabold text-lg text-zinc-900">{selected?.number}</span>
        </span>
        <div className="flex w-full flex-wrap items-center justify-end gap-1.5 sm:w-auto">
          {selected && role === 'admin' && (
            <button type="button" onClick={() => openOrderChat({ id: selected.id, client: selected.client_code ?? '', number: selected.number ?? '', archived: selected.archived, confirmed: selected.confirmed })} title="Чат с Джорджиком по этому заказу"
              className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-all">
              <MessageCircle size={13} />Чат
            </button>
          )}
          <button onClick={exportExcel} title="Excel"
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-emerald-600 transition-colors">
            <FileSpreadsheet size={16} />
          </button>
          <button onClick={exportPdf} title="PDF"
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-red-500 transition-colors">
            <FilePdf size={16} />
          </button>
          <div className="w-px h-5 bg-gray-200 mx-0.5" />
          <button onClick={exportPackingExcel} title="Packing List — Excel"
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-emerald-600 transition-colors">
            <Package size={16} />
          </button>
          <button onClick={exportPackingPdf} title="Packing List — PDF"
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-red-500 transition-colors">
            <Package size={16} className="text-red-400" />
          </button>
          <button onClick={duplicateInvoice} disabled={duplicating} title="Дублировать"
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-blue-500 transition-colors disabled:opacity-40">
            {duplicating ? <span className="w-4 h-4 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin inline-block" /> : <Copy size={16} />}
          </button>
          {canArchive && (
            <button type="button" onClick={() => void toggleArchive()} title={selected?.archived ? 'Вернуть заказ из архива' : 'Отправить заказ в архив'}
              className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-all ${selected?.archived ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`}>
              {selected?.archived ? <><ArchiveRestore size={12} />Из архива</> : <><Archive size={12} />В архив</>}
            </button>
          )}
          {locked ? (
            <button onClick={startEdit} disabled={loadingItems} title="Изменить заказ: позиции, детали, доставка, оплата…"
              className="flex items-center gap-1.5 text-xs font-semibold text-white bg-gray-900 border border-gray-900 px-3 py-1.5 rounded-lg hover:bg-gray-800 transition-all">
              <Pencil size={12} />Изменить
            </button>
          ) : (
            <>
              <button onClick={() => setReturnConfirm(true)} title="Снять подтверждение: заказ снова станет «В процессе»"
                className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 bg-white border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-all">
                <RotateCcw size={12} />Вернуть в процесс
              </button>
              <button onClick={() => setDeleteConfirm(true)} title="Удалить заказ"
                className="p-1.5 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-500 transition-colors">
                <Trash2 size={15} />
              </button>
              <button onClick={cancelEdit} disabled={savingInvoiceDetails} title="Выйти без сохранения"
                className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 bg-white border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-all disabled:opacity-50">
                Отмена
              </button>
              <button onClick={() => void saveInvoiceDetails()} disabled={savingInvoiceDetails} title="Сохранить все изменения"
                className="flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 border border-emerald-600 px-3 py-1.5 rounded-lg hover:bg-emerald-700 transition-all disabled:opacity-60">
                {savingInvoiceDetails ? <span className="w-3 h-3 border-2 border-emerald-200 border-t-white rounded-full animate-spin" /> : <Save size={12} />}
                {savingInvoiceDetails ? 'Сохранение...' : 'Сохранить'}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto bg-gray-50">
        <div className="w-full max-w-[1440px] mx-auto px-6 lg:px-10 py-8 space-y-5">

          {/* Invoice details — same layout as the smeta: identity row + terms & costs strip */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-900 overflow-hidden">
            <div className="px-6 py-4 min-h-[61px] flex items-center justify-between gap-3 flex-wrap border-b border-gray-100 bg-gray-100/70">
              <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Детали заказа</div>
              {!locked && <span className="text-[11px] font-medium text-amber-700">Изменения сохранятся после «Сохранить»</span>}
            </div>
            {/* Order details are read-only here; change them via «Изменить» at the top */}
            <fieldset disabled={locked} className="min-w-0 border-0 p-0 m-0" title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : undefined}>
            <div className="px-6 pt-5 pb-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-x-5 gap-y-4">
              <div className="lg:col-span-3">
                <label className={invLabelCls}>Код клиента</label>
                <div className={`${invInputCls} flex items-center justify-between gap-3 bg-gray-50 cursor-default`} title="Код клиента счёта не меняется">
                  <span className="font-semibold truncate">{selected?.client_code || '—'}</span>
                  {selected?.client && <span className="truncate text-xs font-normal text-gray-400">{selected.client}</span>}
                </div>
              </div>
              <div className="lg:col-span-2">
                <label className={invLabelCls}>Номер заказа</label>
                <input value={numberVal} onChange={e => setNumberVal(e.target.value)}
                  className={`${invInputCls} font-semibold tabular-nums`} placeholder="PRO-001" />
              </div>
              <div className="lg:col-span-2">
                <label className={invLabelCls}>Валюта</label>
                <div className="flex p-1 rounded-xl bg-gray-100" title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : 'Сменить валюту — цены пересчитаются по курсу'}>
                  {(['AED', 'USD', 'TJS'] as const).map(c => (
                    <button key={c} type="button"
                      onClick={() => { if (selected && c !== selected.currency) setCurChange({ to: c, rate: '', withCost: false }); }}
                      className={`flex-1 py-1.5 rounded-lg text-center text-xs font-semibold transition-all ${selected?.currency === c ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400 hover:text-gray-700'}`}>{c}</button>
                  ))}
                </div>
              </div>
              <div className="lg:col-span-2">
                <label className={invLabelCls}>Местоположение</label>
                <select value={delivery.zone} onChange={e => setDelivery(d => ({ ...d, zone: e.target.value }))} className={invInputCls}>
                  <option value="">— Не выбрано —</option>
                  {DELIVERY_ZONES.map(z => <option key={z} value={z}>{z}</option>)}
                </select>
              </div>
              <div className="lg:col-span-3">
                <label className={invLabelCls}>Тип заказа</label>
                <div className="flex p-1 rounded-xl bg-gray-100">
                  {ORDER_TYPES.map(t => (
                    <button key={t.id} type="button" onClick={() => void saveOrderType(t.id)}
                      className={`flex-1 py-1.5 rounded-lg text-center text-xs font-semibold whitespace-nowrap ${proformaOrderType(selected) === t.id ? `ring-1 shadow-sm ${t.tone}` : 'text-gray-400 enabled:hover:text-gray-700'}`}>{t.label}</button>
                  ))}
                </div>
              </div>
            </div>

            {/* Terms & costs */}
            <div className="px-6 py-4 bg-gray-50/70 border-t border-gray-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-x-5 gap-y-4">
                <div>
                  <label className={invLabelCls}>Скидка</label>
                  <div className="flex items-center gap-1.5">
                    <div className="flex p-0.5 rounded-lg bg-gray-200/70 flex-shrink-0">
                      <button type="button" onClick={() => setDiscountMode('percent')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all ${discountMode === 'percent' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>%</button>
                      <button type="button" onClick={() => setDiscountMode('fixed')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all ${discountMode === 'fixed' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>фикс</button>
                    </div>
                    {discountMode === 'percent' ? (
                      <input type="number" min="0" max="100" step="0.1"
                        value={discountPercent === 0 ? '' : discountPercent}
                        onChange={e => setDiscountPercent(parseFloat(e.target.value) || 0)}
                        placeholder="0" className={`${invInputCls} text-right tabular-nums`} />
                    ) : (
                      <input type="number" min="0" step="0.01"
                        value={discountFixed === 0 ? '' : discountFixed}
                        onChange={e => setDiscountFixed(parseFloat(e.target.value) || 0)}
                        placeholder="0.00" className={`${invInputCls} text-right tabular-nums`} />
                    )}
                  </div>
                </div>

                <div>
                  <label className={invLabelCls}>Депозит клиента</label>
                  <div className="relative">
                    <input type="number" min="0" step="0.01"
                      value={depositAmount === 0 ? '' : depositAmount}
                      onChange={e => setDepositAmount(parseFloat(e.target.value) || 0)}
                      placeholder="0.00" className={`${invInputCls} text-right tabular-nums pr-12`} />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-gray-400">{selected?.currency}</span>
                  </div>
                  {depositAmount > 0 && (
                    <div className="mt-1 text-[10px] text-gray-400">Остаток: {fmt(Math.max(0, total - depositAmount))} {selected?.currency}</div>
                  )}
                </div>

                <div>
                  <label className="group flex items-center gap-1 mb-1.5" title="Нажмите, чтобы изменить название. Видно только на сайте, в счёт не попадает">
                    <input value={extraDeliveryLabel} onChange={e => setExtraDeliveryLabel(e.target.value)} placeholder="Название"
                      className="min-w-0 flex-1 bg-transparent p-0 text-[11px] font-medium text-gray-500 placeholder-gray-500 border-0 border-b border-dashed border-transparent group-hover:border-gray-300 focus:border-gray-500 focus:text-gray-800 focus:outline-none focus:ring-0" />
                    <Pencil size={10} className="flex-shrink-0 text-gray-300 group-hover:text-gray-500" />
                  </label>
                  <div className="relative">
                    <input type="number" min="0" step="0.01"
                      value={extraDeliveryCost === 0 ? '' : extraDeliveryCost}
                      onChange={e => setExtraDeliveryCost(parseFloat(e.target.value) || 0)}
                      placeholder="0.00" className={`${invInputCls} text-right tabular-nums pr-12`} />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-gray-400">{selected?.currency}</span>
                  </div>
                  <div className="mt-1 text-[10px] text-gray-400">Видно только на сайте</div>
                </div>

                <div>
                  <label className="group flex items-center gap-1 mb-1.5" title="Нажмите, чтобы изменить название. Это название будет в счёте и PDF">
                    <input value={deliveryLabelVal} onChange={e => setDeliveryLabelVal(e.target.value)} placeholder="Название"
                      className="min-w-0 flex-1 bg-transparent p-0 text-[11px] font-medium text-gray-500 placeholder-gray-500 border-0 border-b border-dashed border-transparent group-hover:border-gray-300 focus:border-gray-500 focus:text-gray-800 focus:outline-none focus:ring-0" />
                    <Pencil size={10} className="flex-shrink-0 text-gray-300 group-hover:text-gray-500" />
                  </label>
                  <div className="relative">
                    <input type="number" min="0" step="0.01"
                      value={extraExpensesVal === 0 ? '' : extraExpensesVal}
                      onChange={e => setExtraExpensesVal(parseFloat(e.target.value) || 0)}
                      placeholder="0.00" className={`${invInputCls} text-right tabular-nums pr-12`} />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-gray-400">{selected?.currency}</span>
                  </div>
                  <div className="mt-1 text-[10px] text-gray-400">Видно клиенту в счёте</div>
                </div>

                <div>
                  <label className={invLabelCls}>Налог {TAX_RATE}%</label>
                  <button type="button" role="switch" aria-checked={taxEnabled} onClick={() => setTaxEnabled(v => !v)}
                    className={`w-full h-[38px] flex items-center justify-between px-3 rounded-xl border transition-all bg-white ${taxEnabled ? 'border-gray-300' : 'border-gray-200 hover:border-gray-300'}`}>
                    <span className={`text-sm ${taxEnabled ? 'text-gray-900 font-semibold' : 'text-gray-400'}`}>{taxEnabled ? 'Включён' : 'Выключен'}</span>
                    <span className={`relative w-8 h-[18px] rounded-full transition-colors ${taxEnabled ? 'bg-gray-800' : 'bg-gray-300'}`}>
                      <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all ${taxEnabled ? 'left-[16px]' : 'left-[2px]'}`} />
                    </span>
                  </button>
                </div>
              </div>
            </div>
            </fieldset>
          </div>

          {/* Delivery details — separate card */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-900 overflow-hidden">
            <div className="px-6 py-4 flex items-center justify-between border-b border-gray-100 bg-gray-100/70">
              <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Детали доставки</div>

            </div>
            <div className="px-6 py-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_150px_150px_220px_auto] gap-x-5 gap-y-4">
              <div>
                <label className={invLabelCls}>Delivery location</label>
                <input value={delivery.location} disabled={locked} onChange={e => setDelivery(d => ({ ...d, location: e.target.value }))}
                  placeholder="Транспортная компания" className={invInputCls} />
              </div>
              <div>
                <label className={invLabelCls}>Type of delivery</label>
                <input value={delivery.type} disabled={locked} onChange={e => setDelivery(d => ({ ...d, type: e.target.value }))}
                  placeholder="Air / Sea / Road..." className={invInputCls} />
              </div>
              <div>
                <label className={invLabelCls}>QTY</label>
                <input value={delivery.qty} disabled={locked} onChange={e => setDelivery(d => ({ ...d, qty: e.target.value }))}
                  placeholder="0" className={invInputCls} />
              </div>
              {/* «Delivered by» — who delivered (name, phone, car…). Site only: not in the proforma, invoice, PDF or Excel */}
              <div title="Видно только на сайте — в проформу и счёт не попадает">
                <label className={invLabelCls}>Delivered by</label>
                <SupplierInput owner={owner} value={delivery.deliverer} disabled={locked} label="Delivered by" onChange={v => setDelivery(d => ({ ...d, deliverer: v }))} className={invInputCls} />
              </div>
              {/* «Доставлено» — saved at once (no «Сохранить» needed), locked until «Изменить» */}
              <div>
                <label className={invLabelCls}>Доставлено</label>
                <div className="flex items-center gap-2 flex-wrap" title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : undefined}>
                  <button type="button" onClick={() => void handleStatusToggle('delivered')} disabled={locked}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-semibold transition-all disabled:cursor-not-allowed ${selected?.delivered ? 'bg-blue-500 border-blue-500 text-white shadow-sm' : 'bg-white border-gray-200 text-gray-500 hover:border-blue-300 hover:text-blue-900'}`}>
                    <Truck size={15} />{selected?.delivered ? 'Доставлено' : 'Не доставлено'}
                  </button>
                  {selected?.delivered && (editingDeliveredDate ? <input autoFocus type="date" lang="ru" value={deliveredDate} disabled={locked}
                    onChange={e => { setDeliveredDate(e.target.value); void saveDateStamp('delivered_at', e.target.value); }}
                    className="px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-400" />
                    : <button type="button" disabled={locked} onClick={() => setEditingDeliveredDate(true)} className="text-xs font-medium text-blue-600 hover:text-blue-800 disabled:text-gray-400 disabled:cursor-not-allowed">{selected.delivered_at ? fmtDate(selected.delivered_at) : 'Изменить дату'}</button>)}
                </div>
              </div>
            </div>
          </div>

          {/* Client payment — own card only when there is no supplier card (else it is in that card's header) */}
          {!hasSupCard && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-900 overflow-hidden">
            <fieldset disabled={locked} title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : undefined} className={`min-w-0 border-0 p-0 m-0 ${locked ? '[&_button]:cursor-not-allowed' : ''}`}>
            <div className="px-6 py-3 min-h-[48px] flex items-center justify-end gap-3 flex-wrap bg-gray-100/70">
              {/* a link and not a button: it opens also while the order is locked */}
              {askedSup > 0 && <a href="#" onClick={e => { e.preventDefault(); setShowCost(true); }} title="Показать поставщиков"
                className="mr-auto inline-flex items-center gap-1.5 rounded-full bg-accent-50 px-3 py-1.5 text-xs font-medium text-accent-700 hover:bg-accent-100">
                <Check size={13} strokeWidth={3} className="shrink-0" /><span>Запрошено у поставщиков: {askedSup} из {waitingSup.length}</span></a>}
              {renderClientPay()}
            </div>
            </fieldset>
          </div>
          )}

          {/* Supplier payments — separate card: mark each supplier as paid */}
          {hasSupCard && (() => {
            const sup = Object.values(supplierData);
            const paidN = sup.filter(x => x.paid).length;
            const toPay = Object.entries(supplierData).filter(([, x]) => !x.paid).reduce((t, [n, x]) => t + x.total - partPaid(n), 0);
            const supTotal = sup.reduce((t, x) => t + x.total, 0);
            const supPaidSum = supTotal - toPay;
            const allTax = items.length > 0 && items.every(i => i.purchase_tax_enabled);
            const someTax = items.some(i => i.purchase_tax_enabled);
            return (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-900">{/* not clipped: the menu of WhatsApp opens over the edge */}
            <div className="px-6 py-4 min-h-[61px] flex items-center justify-between gap-3 flex-wrap rounded-t-2xl border-b border-gray-100 bg-gray-100/70">
              <div className="flex min-w-0 items-center gap-3 flex-wrap">
                <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Оплата</div>
                {/* One line: total for all suppliers · paid · left to pay */}
                <span className="text-[11px] text-gray-400 md:whitespace-nowrap">
                  Всего <span className="font-semibold tabular-nums text-gray-700">{fmt(supTotal)} {selected?.currency}</span>
                  {' · '}Оплачено <span className="font-semibold tabular-nums text-emerald-700">{fmt(supPaidSum)} {selected?.currency}</span> <span className="text-gray-400">({paidN} из {sup.length})</span>
                  {' · '}Осталось <span className={`font-semibold tabular-nums ${toPay > 0 ? 'text-red-600' : 'text-gray-700'}`}>{fmt(toPay)} {selected?.currency}</span>
                </span>
              </div>
              <fieldset disabled={locked} title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : undefined}
                className={`ml-auto min-w-0 m-0 px-3 py-1.5 rounded-xl border border-gray-300 bg-white ${locked ? '[&_button]:cursor-not-allowed' : ''}`}>
                {/* Client payment: its own frame inside the card header */}
                {renderClientPay()}
              </fieldset>
            </div>
            <div className={`px-6 py-4 ${locked ? '[&_button:disabled]:cursor-not-allowed' : ''}`} title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : undefined}>
              <div className={`hidden md:grid ${SUP_COLS} gap-3 px-3 pb-2 text-[11px] font-medium text-gray-500`}>
                <span>Сумма</span><span>Поставщик</span><span>Позиции</span><span>Скидка</span>{/* Double-click: VAT for all suppliers on / off */}
                <span onDoubleClick={() => { if (!locked) togglePurchaseTaxAll(); }}
                  title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : allTax ? `Двойной клик — снять НДС ${TAX_RATE}% со всех` : `Двойной клик — НДС ${TAX_RATE}% для всех`}
                  className={`justify-self-center inline-flex items-center gap-1 px-1.5 py-0.5 -my-0.5 rounded-md border select-none transition-colors ${locked ? 'border-transparent' : 'border-gray-200 bg-white cursor-pointer hover:border-gray-400 hover:text-gray-900'}`}>
                  НДС {TAX_RATE}%{!locked && <MousePointerClick size={11} className="text-gray-400" />}
                </span><span>Дата оплаты</span><span>Способ</span><span>Оплачено</span><span />
              </div>
              <div className="rounded-xl border border-gray-200 divide-y divide-gray-200 [&>*:first-child]:rounded-t-xl [&>*:last-child]:rounded-b-xl">
                {/* Every other supplier lightly grey, so the lines are easy to tell apart */}
                <AskNotes />
                {Object.entries(supplierData).map(([name, data], si) => { const due = dueOf(name), asked = due?.asked; return (
                  <div key={name} className={`flex flex-wrap items-center gap-3 px-3 py-2.5 md:grid ${SUP_COLS} ${si % 2 ? 'bg-gray-100' : 'bg-white'}`}>
                    <button type="button" onClick={() => toggleSupplierPaid(name)} disabled={locked}
                      title={data.paid ? 'Оплачено — нажать, чтобы снять' : 'Не оплачено — нажать, чтобы отметить'}
                      className="md:order-8 flex items-center gap-2 text-xs font-semibold">
                      <span className={`flex-shrink-0 w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${data.paid ? 'bg-emerald-500 border-emerald-500' : 'bg-white border-gray-300'}`}>
                        {data.paid && <Check size={11} className="text-white" strokeWidth={3} />}
                      </span>
                      <span className={data.paid ? 'text-emerald-700' : 'text-gray-400'}>{data.paid ? 'Оплачено' : 'Нет'}</span>
                    </button>
                    {data.paid ? (
                      <input type="date" lang="ru" value={supplierPaidDate(selected, name)} disabled={locked}
                        onChange={e => void saveSupplierPaidDate(name, e.target.value)} title="Дата оплаты поставщику"
                        className="md:order-6 h-[30px] w-[130px] px-2 rounded-lg border border-gray-200 bg-white text-xs text-gray-700 tabular-nums focus:outline-none focus:ring-2 focus:ring-gray-800 disabled:bg-gray-50 disabled:border-transparent disabled:px-0" />
                    ) : <span className="md:order-6 text-xs text-gray-300">—</span>}
                    {data.paid ? (
                      <select value={supplierPaidHow(selected, name)} disabled={locked} onChange={e => saveSupplierPaidHow(name, e.target.value as PaidHow | '')}
                        aria-label={`Способ оплаты ${name}`} title="Как оплатили поставщику"
                        className={`md:order-7 h-[30px] w-[126px] px-1.5 rounded-lg border border-gray-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-gray-800 disabled:bg-gray-50 disabled:border-transparent ${supplierPaidHow(selected, name) ? 'text-gray-700' : 'text-gray-400'}`}>
                        <option value="">Не указан</option>
                        {PAID_HOW.map(h => <option key={h.id} value={h.id}>{h.label}</option>)}
                      </select>
                    ) : <span className="hidden md:block md:order-7 text-xs text-gray-300">—</span>}
                    {/* Not paid yet: the supplier is sent how to receive the money, as in «Поставщики → Оплата» */}
                    <div className={`${due ? 'order-first basis-full md:basis-auto' : ''} md:order-2 flex min-w-0 items-center gap-2`}>
                      <div className="min-w-0 flex-1">
                        <span className="block font-medium text-sm text-gray-800 truncate">{name}</span>
                        {asked && <span className="flex flex-wrap items-center gap-x-1 text-xs text-emerald-700"><Check size={12} strokeWidth={3} className="shrink-0" /><span className="whitespace-nowrap">Запрошено {askedDay(asked.at)}{Math.abs(asked.sum - due.left) > 0.004 && `: ${asked.sum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</span>
                          {!locked && <button type="button" onClick={() => due.mark(false)} aria-label={`Убрать отметку «Запрошено» у ${name}`} className="px-1 py-0.5 text-gray-400 hover:text-gray-700">Убрать</button>}</span>}
                        {partsOf(name).map((p, i) => <span key={i} className="flex flex-wrap items-center gap-x-1 text-xs text-gray-500"><span className="tabular-nums">{`Часть ${fmt(p.a)} · ${p.h === 'bank' ? 'Bank Transfer' : 'Cash'} · ${p.d.split('-').reverse().join('.')}`}</span>{!locked && !data.paid && <button type="button" onClick={() => dropPart(name, i)} aria-label={`Убрать часть оплаты ${i + 1} у ${name}`} className="px-1 py-0.5 text-gray-400 hover:text-gray-700">Убрать</button>}</span>)}
                      </div>
                      {due && !locked && <AskPayment small supplier={due.supplier} sum={due.left} order={due.code} asked={!!asked} onAsked={sum => due.mark(true, sum)} />}
                    </div>
                    <div className="md:order-4 flex items-center gap-1">
                      <div className="flex p-0.5 rounded-lg bg-gray-100 flex-shrink-0">
                        <button type="button" onClick={() => updateSupplierDiscount(name, 'percent', data.discPct)} disabled={locked}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all ${data.discMode === 'percent' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>%</button>
                        <button type="button" onClick={() => updateSupplierDiscount(name, 'fixed', data.discFixed)} disabled={locked}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all ${data.discMode === 'fixed' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>фикс</button>
                      </div>
                      {data.discMode === 'percent' ? (
                        <input type="number" min="0" max="100" step="0.1" value={data.discPct === 0 ? '' : data.discPct}
                          disabled={locked} onChange={e => { const v = parseFloat(e.target.value) || 0; updateSupplierDiscount(name, 'percent', v); }}
                          placeholder="0" className="w-14 h-[30px] px-2 text-xs text-right rounded-lg border border-gray-200 tabular-nums focus:outline-none focus:ring-2 focus:ring-gray-800 disabled:bg-gray-50" />
                      ) : (
                        <input type="number" min="0" step="0.01" value={data.discFixed === 0 ? '' : data.discFixed}
                          disabled={locked} onChange={e => { const v = parseFloat(e.target.value) || 0; updateSupplierDiscount(name, 'fixed', v); }}
                          placeholder="0" className="w-16 h-[30px] px-2 text-xs text-right rounded-lg border border-gray-200 tabular-nums focus:outline-none focus:ring-2 focus:ring-gray-800 disabled:bg-gray-50" />
                      )}
                    </div>
                    <span className="md:order-3 text-sm text-gray-500 tabular-nums">{positionsLabel(data.count)}</span>
                    <span className={`md:order-1 tabular-nums text-sm font-semibold font-pro ${data.paid ? 'text-gray-400 line-through' : 'text-gray-900'}`}>{fmt(data.total)} {selected?.currency}</span>
                    <div className="md:order-5 md:flex md:justify-center">
                      <button type="button" onClick={() => toggleSupplierTax(name)} disabled={locked} title="НДС поставщика"
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border transition-all ${data.taxAll ? 'bg-gray-900 text-white border-gray-900' : data.taxSome ? 'bg-gray-100 text-gray-700 border-gray-300' : 'bg-white text-gray-400 border-gray-200 hover:border-gray-300'}`}>
                        {data.taxAll ? 'Есть' : data.taxSome ? 'Частично' : 'Нет'}
                      </button>
                    </div>
                    <button type="button" onClick={() => exportSupplierExcel(name)} title="Экспорт в Excel"
                      className="md:order-9 md:justify-self-end p-1 rounded-lg text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors">
                      <FileSpreadsheet size={14} />
                    </button>
                  </div>
                ); })}
              </div>
            </div>
          </div>
            );
          })()}

          {/* Invoice card */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">

            <div className="px-8 lg:px-12 py-8 lg:py-10 border-b border-gray-100 flex items-start justify-between gap-8">
              <div>
                <div className="text-5xl lg:text-6xl font-black tracking-[0.2em] leading-none text-gray-900 mb-4 select-none font-pro">INVOICE</div>
                {editingNumber ? (
                  <div className="flex items-center gap-2">
                    <input autoFocus type="text" value={numberVal}
                      onChange={e => setNumberVal(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') saveNumber(); if (e.key === 'Escape') setEditingNumber(false); }}
                      className="text-lg font-bold font-pro tracking-wide text-gray-900 border-b-2 border-gray-300 focus:border-gray-900 outline-none bg-transparent px-1 py-0.5" />
                    <button onClick={saveNumber} disabled={savingNumber}
                      className="flex items-center gap-1 text-xs font-semibold bg-accent-600 text-white px-2.5 py-1.5 rounded-lg hover:bg-accent-700 transition-all disabled:opacity-50">
                      {savingNumber ? <span className="w-3 h-3 border-2 border-gray-400 border-t-white rounded-full animate-spin" /> : <Check size={12} />}
                      OK
                    </button>
                    <button onClick={() => { setEditingNumber(false); setNumberVal(selected.number); }}
                      className="text-xs font-medium text-gray-400 hover:text-gray-600 transition-colors">
                      Отмена
                    </button>
                  </div>
                ) : (
                  <span className="text-lg font-bold text-gray-400 font-pro tracking-wide">{selected?.number}</span>
                )}
              </div>
              <div className="text-right pt-1">
                <div className="text-lg font-extrabold text-gray-900 leading-tight">{selected?.client_code || '—'}</div>
                <div className="text-base font-semibold text-gray-500 mt-1">{selected?.client || '—'}</div>
                <div className="text-sm text-gray-400 mt-2">{selected?.confirmed_at ? fmtDate(selected.confirmed_at) : '—'}</div>
              </div>
            </div>

            {/* Items */}
            <div className="px-8 py-6">
              {loadingItems ? (
                <div className="flex items-center justify-center py-12">
                  <div className="w-6 h-6 border-2 border-gray-300 border-t-gray-700 rounded-full animate-spin" />
                </div>
              ) : (
                <>
                  <div className="flex justify-end mb-3">
                    {role === 'admin' && (
                    <button onClick={() => setShowCost(v => !v)}
                      className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${showCost ? 'bg-red-50 border-red-200 text-red-500 hover:bg-red-100' : 'bg-gray-100 border-gray-200 text-gray-400 hover:text-gray-600'}`}>
                      {showCost ? 'Hide' : 'Show'}
                    </button>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="text-xs" style={canShowCost
                      ? { width: `calc(100% + ${hideProfit ? 390 : 510}px)`, minWidth: hideProfit ? 1460 : 1580 }
                      : { width: '100%', minWidth: 760 }}>
                      <thead>
                        <tr className="border-b border-gray-200 bg-gray-100">
                          {[
                            ['number', '#'], ['brand', 'Brand / COO'], ['article', 'Part Number'], ['description', 'Description'],
                            ['qty', 'QTY'], ['uom', 'UOM'], ['price', 'Price'], ['total', 'Total'],
                          ].map(([key, label]) => (
                            <th key={key} onMouseEnter={() => setHoveredColumn(key)} onMouseLeave={() => setHoveredColumn(null)}
                              style={{ minWidth: INV_COL_MIN[key] }}
                              className={`text-[10px] font-bold uppercase tracking-wider text-gray-500 px-2 py-2 transition-colors ${hoveredColumn === key ? 'bg-gray-200' : ''} ${key === 'number' ? 'text-left w-10' : key === 'article' ? 'text-left w-36' : key === 'brand' ? 'text-left w-48' : key === 'description' ? 'text-left' : ['qty', 'uom'].includes(key) ? 'text-center w-16' : 'text-right w-28'}`}>{label}</th>
                          ))}
                          {canShowCost && <>
                            {['cost', 'costTotal', 'supplier', ...(hideProfit ? [] : ['profit'])].map(key => (
                              <th key={key} onMouseEnter={() => setHoveredColumn(key)} onMouseLeave={() => setHoveredColumn(null)}
                                style={{ minWidth: INV_COL_MIN[key] }}
                                className={`text-[10px] font-bold uppercase tracking-wider py-2 px-2 transition-colors ${hoveredColumn === key ? 'bg-gray-200' : ''} ${key === 'cost' ? 'text-right text-red-500 w-28 border-l border-red-100' : key === 'costTotal' ? 'text-right text-red-500 w-28' : key === 'supplier' ? 'text-left text-red-500 w-32' : 'text-right text-emerald-600 w-28 border-l border-emerald-100'}`}>{key === 'cost' ? 'Cost' : key === 'costTotal' ? 'Total cost' : key === 'supplier' ? 'Supplier' : 'Profit'}</th>
                            ))}
                          </>}
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item, idx) => {
                          const sellTotal = item.quantity * item.unit_price;
                          const costTotal = item.quantity * (item.purchase_price ?? 0);
                          const itemProfit = sellTotal - costTotal;
                          // Supplier columns: same stripe, a little redder
                          const redBg = idx % 2 ? 'bg-red-100/70' : 'bg-red-50/60';
                          const cellClass = (key: string, extra = '') => `${extra} transition-colors ${hoveredColumn === key ? 'bg-gray-100' : ''}`;
                          if (!locked) {
                            // Same look as the read-only row: the text itself is editable (click a cell to change it)
                            const set = (patch: Partial<ProformaItem>) => setItems(prev => prev.map((x, j) => j === idx ? { ...x, ...patch } : x));
                            const num = (v: string) => { const n = parseFloat(v.replace(',', '.')); return isNaN(n) ? 0 : n; };
                            const uoms = Array.from(new Set(['PCS', 'CTN', 'SET', item.uom].filter(Boolean)));
                            return (
                              <tr key={item.id} className={`group border-b border-gray-200 last:border-0 transition-colors ${idx % 2 ? 'bg-gray-100 hover:bg-gray-200/60' : 'bg-white hover:bg-gray-50'}`}>
                                <td className="py-1.5 px-3 text-xs text-gray-400 tabular-nums">
                                  <span className="group-hover:hidden">{idx + 1}</span>
                                  <button type="button" onClick={() => setItems(prev => prev.filter((_, j) => j !== idx))} title="Удалить позицию"
                                    className="hidden group-hover:inline-flex -ml-1 p-0.5 rounded text-gray-400 hover:text-red-500"><Trash2 size={13} /></button>
                                </td>
                                <td className="py-1.5 px-3 text-xs text-gray-500">
                                  <span className="flex items-center gap-1">
                                    <input value={item.brand ?? ''} onChange={e => set({ brand: e.target.value })} placeholder="Brand" className={`${CELL_IN} min-w-0 flex-1`} />
                                    <span className="text-gray-300">·</span>
                                    <input value={item.origin ?? ''} onChange={e => set({ origin: e.target.value })} placeholder="COO" className={`${CELL_IN} min-w-0 flex-1`} />
                                  </span>
                                </td>
                                <td className="py-1.5 px-3 text-xs font-bold text-gray-800" style={{ fontFamily: "'Golos Text', system-ui, sans-serif", letterSpacing: '-0.01em' }}>
                                  <input value={item.article ?? ''} onChange={e => set({ article: e.target.value })} placeholder="Part number" className={CELL_IN} />
                                </td>
                                <td className="py-1.5 px-3 text-sm text-gray-600 max-w-0"><input value={item.description ?? ''} onChange={e => set({ description: e.target.value })} placeholder="Description" title={item.description ?? ''} className={`${CELL_IN} truncate`} /></td>
                                <td className="py-1.5 px-3 text-center text-sm tabular-nums text-gray-700"><input type="number" min="0" step="any" value={item.quantity === 0 ? '' : item.quantity} onChange={e => set({ quantity: num(e.target.value) })} placeholder="0" className={`${CELL_IN} text-center`} /></td>
                                <td className="py-1.5 px-3 text-center text-sm text-gray-500">
                                  <select value={item.uom || 'PCS'} onChange={e => set({ uom: e.target.value })} className={`${CELL_IN} !appearance-none bg-none text-center cursor-pointer`}>{uoms.map(u => <option key={u} value={u}>{u}</option>)}</select>
                                </td>
                                <td className="py-1.5 px-3 text-right text-sm tabular-nums text-gray-600"><MoneyCell value={item.unit_price} onChange={v => set({ unit_price: v })} /></td>
                                <td className="py-1.5 px-3 text-right text-sm tabular-nums font-bold text-gray-900">{fmt(sellTotal)}</td>
                                {canShowCost && <>
                                  <td className={`py-1.5 px-3 text-right text-sm tabular-nums text-red-600 ${redBg} border-l border-red-100`}><MoneyCell value={item.purchase_price ?? 0} onChange={v => set({ purchase_price: v })} /></td>
                                  <td className={`py-1.5 px-3 text-right text-sm tabular-nums text-red-600 ${redBg}`}>{fmt(costTotal)}</td>
                                  <td className={`py-1.5 px-3 text-left border-l border-red-100 ${redBg}`}>
                                    <SupplierInput owner={owner} value={item.supplier ?? ''} onChange={v => changeSupplier(idx, v)} className={`${CELL_IN} min-h-[24px] cursor-pointer`} />
                                    {(parseExpenseLabels(selected?.extra_delivery_label ?? null).offers?.[offerKey(item.article, idx)] ?? []).map((o, oi) => (
                                      <button key={oi} type="button" onClick={() => takeOffer(idx, oi)} title="Взять у этого поставщика по этой цене" className="mt-1 flex min-h-[24px] w-full items-center justify-between gap-2 text-left text-xs text-accent-600">
                                        <span className="truncate">{o.supplier || '—'}</span><span className="tabular-nums">{fmt(o.price)}</span>
                                      </button>
                                    ))}
                                  </td>
                                  {!hideProfit && (
                                    <td className={`py-1.5 px-3 text-right text-sm tabular-nums font-bold border-l border-emerald-100 ${itemProfit >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>{fmt(itemProfit)}</td>
                                  )}
                                </>}
                              </tr>
                            );
                          }
                          return (
                            <tr key={item.id} className={`border-b border-gray-200 last:border-0 transition-colors ${idx % 2 ? 'bg-gray-100 hover:bg-gray-200/60' : 'bg-white hover:bg-gray-50'}`}>
                              <td onMouseEnter={() => setHoveredColumn('number')} className={cellClass('number', 'py-1.5 px-3 text-xs text-gray-400 tabular-nums')}>{idx + 1}</td>
                              <td onMouseEnter={() => setHoveredColumn('brand')} className={cellClass('brand', 'py-1.5 px-3 text-xs text-gray-500 whitespace-nowrap truncate max-w-0')} title={[item.brand, item.origin].filter(Boolean).join(' · ')}>{[item.brand, item.origin].filter(Boolean).join(' · ') || '—'}</td>
                              <td onMouseEnter={() => setHoveredColumn('article')} className={cellClass('article', 'py-1.5 px-3 text-xs font-bold text-gray-800 whitespace-nowrap truncate max-w-0')} title={item.article} style={{ fontFamily: "'Golos Text', system-ui, sans-serif", letterSpacing: '-0.01em' }}>{item.article}</td>
                              <td onMouseEnter={() => setHoveredColumn('description')} className={cellClass('description', 'py-1.5 px-3 text-sm text-gray-600 whitespace-nowrap truncate max-w-0')} title={item.description}>{item.description}</td>
                              <td onMouseEnter={() => setHoveredColumn('qty')} className={cellClass('qty', 'py-1.5 px-3 text-center text-sm tabular-nums text-gray-700')}>{item.quantity}</td>
                              <td onMouseEnter={() => setHoveredColumn('uom')} className={cellClass('uom', 'py-1.5 px-3 text-center text-sm text-gray-500')}>{item.uom}</td>
                              <td onMouseEnter={() => setHoveredColumn('price')} className={cellClass('price', 'py-1.5 px-3 text-right text-sm tabular-nums text-gray-600')}>{fmt(item.unit_price)}</td>
                              <td onMouseEnter={() => setHoveredColumn('total')} className={cellClass('total', 'py-1.5 px-3 text-right text-sm tabular-nums font-bold text-gray-900')}>{fmt(sellTotal)}</td>
                              {canShowCost && <>
                                <td onMouseEnter={() => setHoveredColumn('cost')} className={cellClass('cost', `py-1.5 px-3 text-right text-sm tabular-nums text-red-600 ${redBg} border-l border-red-100`)}>{fmt(item.purchase_price ?? 0)}</td>
                                <td onMouseEnter={() => setHoveredColumn('costTotal')} className={cellClass('costTotal', `py-1.5 px-3 text-right text-sm tabular-nums text-red-600 ${redBg}`)}>{fmt(costTotal)}</td>
                                <td onMouseEnter={() => setHoveredColumn('supplier')} className={cellClass('supplier', `py-1.5 px-3 text-left border-l border-red-100 ${redBg}`)}>{item.supplier || '—'}</td>
                                {!hideProfit && (
                                  <td onMouseEnter={() => setHoveredColumn('profit')} className={cellClass('profit', `py-1.5 px-3 text-right text-sm tabular-nums font-bold border-l border-emerald-100 ${itemProfit >= 0 ? 'text-emerald-600' : 'text-red-500'}`)}>{fmt(itemProfit)}</td>
                                )}
                              </>}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {!locked && (
                    <button type="button" onClick={addItem}
                      className="mt-2 flex items-center gap-1 text-xs font-medium text-gray-400 hover:text-gray-700 transition-colors">
                      <PlusIcon size={13} />Добавить позицию
                    </button>
                  )}

                  {/* Totals */}
                  <div className="flex justify-between items-start mt-6 gap-4">
                    <div className="text-sm text-gray-400 pt-4">
                      <div>Total QTY: <span className="font-bold text-gray-700 font-pro">{totalQty}</span></div>
                    </div>
                    <div className="min-w-[260px] space-y-2 border-t border-gray-100 pt-4">
                      <div className="flex justify-between text-sm text-gray-500">
                        <span>Subtotal</span>
                        <span className="tabular-nums font-medium font-pro">{fmt(subtotal)} {selected?.currency}</span>
                      </div>
                      {discountAmt > 0 && (
                        <div className="flex justify-between text-sm text-gray-500">
                          <span>{discountMode === 'fixed' ? 'Discount' : `Discount ${discountPercent}%`}</span>
                          <span className="tabular-nums text-red-500 font-medium font-pro">− {fmt(discountAmt)} {selected?.currency}</span>
                        </div>
                      )}
                      {taxAmt > 0 && (
                        <div className="flex justify-between text-sm text-gray-500">
                          <span>VAT {TAX_RATE}%</span>
                          <span className="tabular-nums font-medium font-pro">+ {fmt(taxAmt)} {selected?.currency}</span>
                        </div>
                      )}
                      {extraExpenses > 0 && (
                        <div className="flex justify-between text-sm text-gray-500">
                          <span>{deliveryLabel}</span>
                          <span className="tabular-nums font-medium font-pro">+ {fmt(extraExpenses)} {selected?.currency}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-base font-black text-gray-900 border-t border-gray-200 pt-3">
                        <span>Amount</span>
                        <span className="tabular-nums font-pro">{fmt(total)} {selected?.currency}</span>
                      </div>
                      {(selected?.deposit_amount ?? 0) > 0 && (
                        <>
                          <div className="flex justify-between text-sm text-amber-600">
                            <span>Депозит</span>
                            <span className="tabular-nums font-medium font-pro">− {fmt(selected?.deposit_amount ?? 0)} {selected?.currency}</span>
                          </div>
                          <div className="flex justify-between text-sm font-bold text-gray-900">
                            <span>Остаток</span>
                            <span className="tabular-nums font-pro">{fmt(Math.max(0, total - (selected?.deposit_amount ?? 0)))} {selected?.currency}</span>
                          </div>
                        </>
                      )}
                      {canShowCost && purchaseSubtotal > 0 && (
                        <>
                          <div className={`flex justify-between text-sm font-bold ${extraDelivery > 0 ? 'pt-1' : 'border-t border-gray-100 pt-2'} ${profit >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                            <span>Прибыль</span>
                            <span className="tabular-nums font-pro">
                              {fmt(profit)} {selected?.currency}
                              {total > 0 && <span className="ml-1 text-xs opacity-70">({(profit / total * 100).toFixed(1)}%)</span>}
                            </span>
                          </div>
                        </>
                      )}
                      {canShowCost && purchaseSubtotal > 0 && (
                        <>
                          <div className="flex justify-between text-sm text-red-500 border-t border-gray-100 pt-2">
                            <span>Purchase subtotal</span>
                            <span className="tabular-nums font-medium font-pro">{fmt(purchaseSubtotal)} {selected?.currency}</span>
                          </div>
                          {extraDelivery > 0 && (
                            <div className="flex justify-between text-sm text-red-500">
                              <span>{costLabel}</span>
                              <span className="tabular-nums font-medium font-pro">+ {fmt(extraDelivery)} {selected?.currency}</span>
                            </div>
                          )}
                          <div className="flex justify-between text-sm font-bold text-red-600">
                            <span>Purchase total</span>
                            <span className="tabular-nums font-pro">{fmt(purchaseTotal)} {selected?.currency}</span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

          </div>

          {/* Photos (videos are no longer uploaded: Supabase free plan caps a file at 50 MB; old videos are still shown) */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="px-8 py-5 border-b border-gray-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Camera size={16} className="text-gray-400" />
                <h3 className="text-sm font-bold text-gray-900">Фото</h3>
                {(photos.length > 0 || videos.length > 0) && (
                  <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full font-semibold">{photos.length}/10</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {(photos.length > 0 || videos.length > 0) && (
                  <button onClick={() => void downloadAllMedia()} disabled={downloadingAll}
                    className="flex items-center gap-1.5 text-xs font-semibold border border-gray-200 text-gray-600 px-3 py-1.5 rounded-xl hover:border-gray-400 hover:text-gray-900 transition-all disabled:opacity-50">
                    {downloadingAll ? <span className="w-3 h-3 border border-gray-400 border-t-transparent rounded-full animate-spin" /> : <Download size={12} />}
                    Скачать все
                  </button>
                )}
                {canAddMedia && (
                  <button onClick={() => fileInputRef.current?.click()} disabled={uploadingMedia || locked} title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : undefined}
                    className="flex items-center gap-1.5 text-xs font-semibold bg-accent-600 text-white px-3 py-1.5 rounded-xl hover:bg-accent-700 transition-all disabled:opacity-50">
                    {uploadingMedia ? <span className="w-3 h-3 border border-white border-t-transparent rounded-full animate-spin" /> : <PlusIcon size={12} />}
                    Добавить
                  </button>
                )}
              </div>
              <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden"
                onChange={e => { if (e.target.files) { void uploadMedia(e.target.files); e.target.value = ''; } }} />
            </div>
            <div className="px-8 py-6"
              onDragOver={e => { e.preventDefault(); setIsDraggingOver(true); }}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDraggingOver(false); }}
              onDrop={e => {
                e.preventDefault(); setIsDraggingOver(false);
                const files = e.dataTransfer.files;
                if (files && files.length > 0) void uploadMedia(files);
              }}>
              {isDraggingOver && (
                <div className="border-2 border-dashed border-blue-400 bg-blue-50 rounded-xl py-10 flex flex-col items-center gap-2 text-blue-500 mb-3">
                  <Camera size={24} /><span className="text-sm font-semibold">Отпустите для загрузки</span>
                </div>
              )}
              {photos.length === 0 && videos.length === 0 ? (
                <button onClick={() => fileInputRef.current?.click()} disabled={locked} title={locked ? 'Чтобы изменить — нажмите «Изменить» вверху' : undefined}
                  className="w-full border-2 border-dashed border-gray-200 rounded-xl py-10 flex flex-col items-center gap-2 text-gray-400 hover:border-gray-400 hover:text-gray-600 transition-all">
                  <ImageOff size={24} /><span className="text-sm font-medium">Нажмите или перетащите фото сюда</span>
                  <span className="text-xs">До 10 фото</span>
                </button>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                  {photos.map(photo => (
                    <div key={photo.id} className="relative group aspect-square rounded-xl overflow-hidden bg-gray-100 cursor-pointer"
                      onClick={() => setLightboxPhoto(photo)}>
                      {photoLinks[photo.storage_path] && <img src={photoLinks[photo.storage_path]} alt={photo.filename}
                        className="w-full h-full object-cover transition-transform group-hover:scale-105" />}
                      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-all flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100">
                        <button onClick={e => { e.stopPropagation(); void downloadMedia('invoice-photos', photo.storage_path, photo.filename); }}
                          title="Скачать" className="w-7 h-7 rounded-full bg-white text-gray-800 flex items-center justify-center hover:bg-gray-100 transition-colors">
                          <Download size={12} />
                        </button>
                        <button disabled={locked} onClick={e => { e.stopPropagation(); deletePhoto(photo); }}
                          title="Удалить" className="w-7 h-7 rounded-full bg-red-500 text-white flex items-center justify-center hover:bg-red-600 transition-colors">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                  {videos.map(video => (
                    <div key={video.id} className="relative group aspect-square rounded-xl overflow-hidden bg-gray-900 cursor-pointer"
                      onClick={() => setLightboxVideo(video)}>
                      <video src={videoLinks[video.storage_path]} className="w-full h-full object-cover" muted preload="metadata" />
                      <div className="absolute inset-0 bg-black/20 flex items-center justify-center group-hover:opacity-0 transition-opacity">
                        <div className="w-9 h-9 rounded-full bg-white/80 flex items-center justify-center">
                          <Play size={16} className="text-gray-800 ml-0.5" fill="currentColor" />
                        </div>
                      </div>
                      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-all flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100">
                        <button onClick={e => { e.stopPropagation(); void downloadMedia('invoice-videos', video.storage_path, video.filename); }}
                          title="Скачать" className="w-7 h-7 rounded-full bg-white text-gray-800 flex items-center justify-center hover:bg-gray-100 transition-colors">
                          <Download size={12} />
                        </button>
                        <button onClick={e => { e.stopPropagation(); deleteVideo(video); }}
                          title="Удалить" className="w-7 h-7 rounded-full bg-red-500 text-white flex items-center justify-center hover:bg-red-600 transition-colors">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                  {canAddMedia && (
                    <button onClick={() => fileInputRef.current?.click()}
                      className="aspect-square rounded-xl border-2 border-dashed border-gray-200 flex items-center justify-center text-gray-400 hover:border-gray-400 hover:text-gray-600 transition-all">
                      <PlusIcon size={20} />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          {/* Stamps — at the very bottom of the invoice */}
          {(selected?.paid || selected?.delivered) && (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-8 py-8 flex items-center justify-center gap-10 flex-wrap">
              {selected?.paid && <Stamp kind="paid" date={paidDate} invoiceNo={selected.number} />}
              {selected?.delivered && <Stamp kind="delivered" date={deliveredDate} invoiceNo={selected.number} />}
            </div>
          )}


        </div>
      </div>

      {/* Lightbox */}
      {lightboxPhoto && (
        <div className="fixed inset-0 z-[100] bg-black/90 flex flex-col" onClick={() => setLightboxPhoto(null)}>
          <div className="flex items-center justify-between px-4 py-3 flex-shrink-0" onClick={e => e.stopPropagation()}>
            <span className="text-white text-sm font-medium truncate max-w-[70%]">{lightboxPhoto.filename}</span>
            <div className="flex items-center gap-2">
              <button onClick={() => void downloadMedia('invoice-photos', lightboxPhoto.storage_path, lightboxPhoto.filename)}
                className="flex items-center gap-1.5 text-xs font-semibold bg-white text-gray-900 px-3 py-1.5 rounded-xl hover:bg-gray-100 transition-colors">
                <Download size={13} />Скачать
              </button>
              <button onClick={() => setLightboxPhoto(null)} className="p-1.5 rounded-xl bg-white/10 text-white hover:bg-white/20 transition-colors">
                <X size={18} />
              </button>
            </div>
          </div>
          <div className="flex-1 flex items-center justify-center p-4" onClick={e => e.stopPropagation()}>
            <img src={photoLinks[lightboxPhoto.storage_path]} alt={lightboxPhoto.filename}
              className="max-w-full max-h-full object-contain rounded-lg" />
          </div>
          <div className="flex gap-2 justify-center px-4 py-3 flex-shrink-0 overflow-x-auto" onClick={e => e.stopPropagation()}>
            {photos.map(p => (
              <button key={p.id} onClick={() => setLightboxPhoto(p)}
                className={`w-12 h-12 rounded-lg overflow-hidden flex-shrink-0 border-2 transition-all ${lightboxPhoto.id === p.id ? 'border-white' : 'border-transparent opacity-60 hover:opacity-100'}`}>
                <img src={photoLinks[p.storage_path]} alt={p.filename} className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Video Lightbox */}
      {lightboxVideo && (
        <div className="fixed inset-0 z-[100] bg-black/95 flex flex-col" onClick={() => setLightboxVideo(null)}>
          <div className="flex items-center justify-between px-4 py-3 flex-shrink-0" onClick={e => e.stopPropagation()}>
            <span className="text-white text-sm font-medium truncate max-w-[70%]">{lightboxVideo.filename}</span>
            <div className="flex items-center gap-2">
              <button onClick={() => void downloadMedia('invoice-videos', lightboxVideo.storage_path, lightboxVideo.filename)}
                className="flex items-center gap-1.5 text-xs font-semibold bg-white text-gray-900 px-3 py-1.5 rounded-xl hover:bg-gray-100 transition-colors">
                <Download size={13} />Скачать
              </button>
              <button onClick={() => setLightboxVideo(null)} className="p-1.5 rounded-xl bg-white/10 text-white hover:bg-white/20 transition-colors">
                <X size={18} />
              </button>
            </div>
          </div>
          <div className="flex-1 flex items-center justify-center p-4" onClick={e => e.stopPropagation()}>
            <video src={videoLinks[lightboxVideo.storage_path]} controls autoPlay className="max-w-full max-h-full rounded-lg" />
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {deleteConfirm && selected && (
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-end justify-center p-4">
          <div className="bg-white rounded-2xl p-5 w-full max-w-sm shadow-2xl">
            <h3 className="text-sm font-bold text-gray-900 mb-1">Переместить в корзину?</h3>
            <p className="text-xs text-gray-500 mb-4">«{selected.number}» будет перемещён в корзину. Запись в бухгалтерии клиента будет удалена.</p>
            <div className="flex gap-2">
              <button onClick={() => setDeleteConfirm(false)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">
                Отмена
              </button>
              <button onClick={() => trashInvoice(selected.id)}
                className="flex-1 py-2.5 rounded-xl bg-red-500 text-sm font-semibold text-white hover:bg-red-600 transition-colors">
                В корзину
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Return to Smeta confirmation */}
      {curChange && selected && (() => {
        const r = parseFloat(curChange.rate.replace(',', '.'));
        const ok = r > 0;
        const sample = items.find(i => i.unit_price > 0);
        return (
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-center justify-center p-4" onClick={() => setCurChange(null)}>
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-gray-900 mb-1">Сменить валюту: {selected.currency} → {curChange.to}</h3>
            <p className="text-xs text-gray-500 mb-4">Укажите курс — цены пересчитаются автоматически.</p>
            <label className="block text-[11px] font-medium text-gray-500 mb-1.5">Курс</label>
            <div className="flex items-center gap-2 mb-4 text-sm text-gray-700">
              <span className="whitespace-nowrap font-semibold">1 {selected.currency} =</span>
              <input autoFocus type="text" inputMode="decimal" value={curChange.rate} placeholder="0.00"
                onChange={e => setCurChange(c => c && { ...c, rate: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter' && ok) applyCurrencyChange(); if (e.key === 'Escape') setCurChange(null); }}
                className="w-32 h-[38px] px-3 rounded-xl border border-gray-200 text-sm font-bold text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-gray-800" />
              <span className="font-semibold">{curChange.to}</span>
            </div>
            <div className="flex flex-col gap-2 mb-4 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="radio" name="cur-scope" checked={!curChange.withCost} onChange={() => setCurChange(c => c && { ...c, withCost: false })} className="accent-gray-900" />
                <span className="text-gray-700">Только цены продажи</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="radio" name="cur-scope" checked={curChange.withCost} onChange={() => setCurChange(c => c && { ...c, withCost: true })} className="accent-gray-900" />
                <span className="text-gray-700">Цены продажи и закупки</span>
              </label>
            </div>
            {ok && sample && (
              <p className="text-xs text-gray-500 mb-4">
                Пример: {sample.article || 'позиция'} — {fmt(sample.unit_price)} {selected.currency} → <span className="font-semibold text-gray-800">{fmt(Math.round(sample.unit_price * r * 100) / 100)} {curChange.to}</span>
              </p>
            )}
            <p className="text-[11px] text-gray-400 mb-4">Изменения сохранятся после «Сохранить».</p>
            <div className="flex gap-2">
              <button onClick={() => setCurChange(null)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">Отмена</button>
              <button onClick={applyCurrencyChange} disabled={!ok}
                className="flex-1 py-2.5 rounded-xl bg-gray-900 text-sm font-semibold text-white hover:bg-gray-800 transition-colors disabled:opacity-40">Пересчитать</button>
            </div>
          </div>
        </div>
        );
      })()}

      {returnConfirm && selected && (
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center">
            <div className="w-12 h-12 rounded-full bg-blue-50 flex items-center justify-center mx-auto mb-4">
              <RotateCcw size={22} className="text-blue-500" />
            </div>
            <h3 className="text-sm font-bold text-gray-900 mb-1">Вернуть заказ в процесс?</h3>
            <p className="text-xs text-gray-500 mb-5">Заказ «{selected.number}» снова станет «В процессе» — его можно будет менять и подтвердить заново. Отметки «Оплачено» и «Доставлено» снимутся, счёт уйдёт из баланса клиента до нового подтверждения. Частичные оплаты сохранятся.</p>
            <div className="flex gap-2">
              <button onClick={() => setReturnConfirm(false)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">
                Отмена
              </button>
              <button onClick={returnToSmeta}
                className="flex-1 py-2.5 rounded-xl bg-blue-500 text-sm font-semibold text-white hover:bg-blue-600 transition-colors">
                Вернуть
              </button>
            </div>
          </div>
        </div>
      )}

      {returnChoice && selected && (
        <div className="fixed inset-0 z-[9999] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center">
            <div className="w-12 h-12 rounded-full bg-blue-50 flex items-center justify-center mx-auto mb-4">
              <RotateCcw size={22} className="text-blue-500" />
            </div>
            <h3 className="text-sm font-bold text-gray-900 mb-1">Вернуть заказ в процесс</h3>
            <p className="text-xs text-gray-500 mb-5">Заказ «{selected.number}» собран из {selected.merged_from?.length} заказов. Как вернуть?</p>
            <div className="space-y-2">
              <button onClick={returnAsOneSmeta}
                className="w-full py-2.5 rounded-xl bg-blue-500 text-sm font-semibold text-white hover:bg-blue-600 transition-colors">
                Одним заказом
              </button>
              <button onClick={returnAsMultipleSmetas}
                className="w-full py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">
                Отдельными заказами ({selected.merged_from?.length})
              </button>
              <button onClick={() => setReturnChoice(false)}
                className="w-full py-2 rounded-xl text-xs font-medium text-gray-400 hover:text-gray-600 transition-colors">
                Отмена
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  ) as React.ReactElement;
}

// The same stamp drawn with the Canvas API — used in the PDF, where
// html2canvas misplaces rotated text. Box size in CSS px: STAMP_W × STAMP_H.
const STAMP_W = 180, STAMP_H = 124;
// Size of a stamp in the invoice PDF (drawn scaled into this box, next to the totals).
const PDF_STAMP_W = 150, PDF_STAMP_H = 103;
function drawStamp(kind: 'paid' | 'delivered', dateText: string, invoiceNo: string, px: number): HTMLCanvasElement {
  const color = kind === 'paid' ? '#166534' : '#1e3a8a';
  const top = kind === 'paid' ? 'PAYMENT RECEIVED' : 'GOODS DELIVERED';
  const label = kind === 'paid' ? 'PAID' : 'DELIVERED';
  const tilt = 0; // stamps stand straight
  const font = "'Helvetica Neue',Helvetica,Arial,sans-serif";
  const c = document.createElement('canvas');
  c.width = Math.round(STAMP_W * px); c.height = Math.round(STAMP_H * px);
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.scale(px, px);
  ctx.translate(STAMP_W / 2, STAMP_H / 2);
  ctx.rotate((tilt * Math.PI) / 180);
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = color; ctx.fillStyle = color;
  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.stroke();
  };
  const w = 156, h = 100;
  ctx.lineWidth = 2.6; rr(-w / 2, -h / 2, w, h, 9);
  ctx.lineWidth = 0.8; rr(-w / 2 + 4.5, -h / 2 + 4.5, w - 9, h - 9, 6);
  // text with letter spacing (manual, works in every browser)
  const spaced = (text: string, y: number, size: number, weight: number, spacing: number) => {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const chars = [...text];
    const widths = chars.map(ch => ctx.measureText(ch).width);
    const total = widths.reduce((s, x) => s + x, 0) + spacing * (chars.length - 1);
    let x = -total / 2;
    chars.forEach((ch, i) => { ctx.fillText(ch, x, y); x += widths[i] + spacing; });
  };
  spaced(top, -h / 2 + 17, 6.8, 700, 2.4);
  spaced(label, -5, label.length > 6 ? 19 : 25, 800, label.length > 6 ? 2.4 : 3.4);
  // divider: two hairlines with a small diamond in the middle
  ctx.lineWidth = 0.8;
  ctx.beginPath(); ctx.moveTo(-50, 12); ctx.lineTo(-6, 12); ctx.moveTo(6, 12); ctx.lineTo(50, 12); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 9); ctx.lineTo(3, 12); ctx.lineTo(0, 15); ctx.lineTo(-3, 12); ctx.closePath(); ctx.fill();
  spaced(dateText, 25, 10.5, 700, 0.8);
  if (invoiceNo) spaced(`INVOICE NO. ${invoiceNo}`, 38, 6.3, 600, 1.8);
  return c;
}

function fmtSealDate(dateProp?: string) {
  return dateProp
    ? new Date(dateProp + 'T00:00:00').toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function Stamp({ kind, date, invoiceNo }: { kind: 'paid' | 'delivered'; color?: string; date?: string; invoiceNo: string }) {
  // Same drawing as in the PDF, so the site and the document match exactly.
  const src = useMemo(() => drawStamp(kind, fmtSealDate(date), invoiceNo, 3).toDataURL('image/png'), [kind, date, invoiceNo]);
  return (
    <img src={src} alt={`${kind} ${fmtSealDate(date)}`} width={STAMP_W} height={STAMP_H} className="select-none" draggable={false} />
  );
}

