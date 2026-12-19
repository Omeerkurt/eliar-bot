import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Package,
  Plus,
  Minus,
  Search,
  BookOpen,
  Upload,
  Download,
  Pencil,
  Trash2,
  History,
  ArrowUpDown,
  AlertTriangle,
  MoreVertical,
  X,
} from 'lucide-react';
import { Modal } from './Modal.tsx';
import { EmptyState } from './EmptyState.tsx';
import { api } from '../lib/api.ts';
import {
  STOCK_CATEGORIES,
  STOCK_UNITS,
  createRequestId,
  type CatalogItem,
  type StockCategory,
  type StockItem,
  type StockMovement,
  type StockUnit,
} from '../lib/types.ts';
import { formatTashkentDateTime } from '../lib/timezone.ts';
import {
  downloadStockImportTemplate,
  parseStockImportFile,
  type ImportedStockDraft,
} from '../lib/excel.ts';
import { triggerHaptic } from '../lib/telegram.ts';

interface StockTabProps {
  stocks: StockItem[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'warning', text: string) => void;
  autoOpenAdd?: boolean;
  onAutoOpenHandled?: () => void;
}

type FilterCategory = 'Tümü' | StockCategory | 'Stokta Bulunmayan';
type SortMode = 'name' | 'quantity_asc' | 'quantity_desc' | 'updated';

const FILTER_TABS: Array<{ key: FilterCategory; short: string; full: string }> = [
  { key: 'Tümü', short: 'Tümü', full: 'Tümü' },
  { key: 'Mekatronik', short: 'Mekatr.', full: 'Mekatronik' },
  { key: 'Elektronik', short: 'Elektr.', full: 'Elektronik' },
  { key: 'Kontrolörler', short: 'Kontrol', full: 'Kontrolörler' },
  { key: 'Stokta Bulunmayan', short: 'Yok', full: 'Stokta Yok' },
];

const CATEGORY_TEXT_COLOR: Record<StockCategory, string> = {
  Kontrolörler: 'text-emerald-700 dark:text-emerald-400',
  Mekatronik: 'text-[#0057B8] dark:text-[#2B8CFF]',
  Elektronik: 'text-amber-700 dark:text-amber-400',
};

const MOVEMENT_LABELS: Record<StockMovement['type'], string> = {
  CREATE: 'İlk Kayıt',
  IN: 'Stok Girişi',
  OUT: 'Stok Düşümü',
  EDIT: 'Düzenleme',
  SALE: 'Satış Düşümü',
  SALE_RETURN: 'Satış İadesi',
  WORK_ORDER: 'İş Emri Düşümü',
  WORK_ORDER_RETURN: 'İş Emri İadesi',
  IMPORT: 'Toplu İçe Aktarım',
  ARCHIVE: 'Arşivlendi',
};

export function StockTab({
  stocks,
  loading,
  onRefresh,
  onToast,
  autoOpenAdd,
  onAutoOpenHandled,
}: StockTabProps) {
  const [activeCategory, setActiveCategory] = useState<FilterCategory>('Tümü');
  const [search, setSearch] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('updated');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);

  // Form Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingStock, setEditingStock] = useState<StockItem | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<StockCategory>('Mekatronik');
  const [quantity, setQuantity] = useState('0');
  const [minStock, setMinStock] = useState('1');
  const [unit, setUnit] = useState<StockUnit>('Adet');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');

  // Quick Deduction / Entry Modal
  const [adjustStock, setAdjustStock] = useState<StockItem | null>(null);
  const [adjustDirection, setAdjustDirection] = useState<'IN' | 'OUT'>('OUT');
  const [adjustAmount, setAdjustAmount] = useState('1');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustNotes, setAdjustNotes] = useState('');
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustError, setAdjustError] = useState('');

  // Delete / Archive Modal
  const [deleteTarget, setDeleteTarget] = useState<StockItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Detail & History Modal
  const [detailStock, setDetailStock] = useState<StockItem | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(false);

  // Katalogda Ara Modal
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogCategory, setCatalogCategory] = useState<'Tümü' | StockCategory>('Tümü');
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [catalogTotal, setCatalogTotal] = useState<number | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogAnimKey, setCatalogAnimKey] = useState(0);
  const [catalogLocation, setCatalogLocation] = useState('A-01');
  const [catalogBusyId, setCatalogBusyId] = useState<string | null>(null);
  const catalogReqSeqRef = useRef(0);

  // Toplu İçe Aktarma Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importDrafts, setImportDrafts] = useState<ImportedStockDraft[]>([]);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const summary = useMemo(() => {
    const totalItems = stocks.length;
    const totalQty = stocks.reduce((acc, s) => acc + s.quantity, 0);
    const zeroCount = stocks.filter((s) => s.quantity === 0).length;
    const lowCount = stocks.filter((s) => s.quantity > 0 && s.quantity <= s.minStock).length;
    return {
      totalItems,
      totalQty,
      zeroCount,
      lowCount,
    };
  }, [stocks]);

  const filteredStocks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = stocks.filter((s) => {
      if (activeCategory === 'Stokta Bulunmayan') {
        if (s.quantity !== 0) return false;
      } else if (activeCategory !== 'Tümü') {
        if (s.category !== activeCategory) return false;
      }
      if (!q) return true;
      return (
        s.code.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q) ||
        s.notes.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortMode === 'name') return a.name.localeCompare(b.name, 'tr');
      if (sortMode === 'quantity_asc') return a.quantity - b.quantity;
      if (sortMode === 'quantity_desc') return b.quantity - a.quantity;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [stocks, activeCategory, search, sortMode]);

  const openCreateModal = () => {
    setEditingStock(null);
    setCode('');
    setName('');
    setCategory('Mekatronik');
    setQuantity('0');
    setMinStock('1');
    setUnit('Adet');
    setLocation('');
    setNotes('');
    setFormError('');
    setFormOpen(true);
  };

  useEffect(() => {
    if (autoOpenAdd) {
      openCreateModal();
      onAutoOpenHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenAdd]);

  const openEditModal = (item: StockItem) => {
    setEditingStock(item);
    setCode(item.code);
    setName(item.name);
    setCategory(item.category);
    setQuantity(String(item.quantity));
    setMinStock(String(item.minStock));
    setUnit(item.unit);
    setLocation(item.location);
    setNotes(item.notes);
    setFormError('');
    setFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const upperCode = code.trim().toUpperCase();
    if (!upperCode) {
      setFormError('Ürün kodu zorunludur.');
      return;
    }
    if (!name.trim()) {
      setFormError('Parça adı zorunludur.');
      return;
    }
    if (!location.trim()) {
      setFormError('Raf / dolap konumu zorunludur.');
      return;
    }
    const qtyNum = Number(quantity);
    const minNum = Number(minStock);
    if (!Number.isInteger(qtyNum) || qtyNum < 0) {
      setFormError('Adet 0 veya daha büyük tam sayı olmalıdır.');
      return;
    }
    if (!Number.isInteger(minNum) || minNum < 0) {
      setFormError('Alt sınır 0 veya daha büyük tam sayı olmalıdır.');
      return;
    }
    setFormBusy(true);
    setFormError('');
    try {
      const payload = {
        code: upperCode,
        name: name.trim(),
        category,
        quantity: qtyNum,
        minStock: minNum,
        unit,
        location: location.trim(),
        unitPrice: null,
        currency: 'USD' as const,
        notes: notes.trim(),
        requestId: createRequestId(),
      };
      if (editingStock) {
        await api.updateStock(editingStock.id, payload);
        onToast('success', `${upperCode} güncellendi.`);
      } else {
        await api.createStock(payload);
        onToast('success', `${upperCode} depoya eklendi.`);
      }
      triggerHaptic('success');
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Kayıt sırasında hata oluştu.');
    } finally {
      setFormBusy(false);
    }
  };

  const openAdjustModal = (item: StockItem, direction: 'IN' | 'OUT') => {
    setAdjustStock(item);
    setAdjustDirection(direction);
    setAdjustAmount('1');
    setAdjustReason('');
    setAdjustNotes('');
    setAdjustError('');
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustStock) return;
    const amt = Number(adjustAmount);
    if (!Number.isInteger(amt) || amt < 1) {
      setAdjustError('Miktar en az 1 tam sayı olmalıdır.');
      return;
    }
    if (adjustDirection === 'OUT' && !adjustReason.trim()) {
      setAdjustError('Satılan tesis / müşteri alanı zorunludur.');
      return;
    }
    setAdjustBusy(true);
    setAdjustError('');
    try {
      await api.adjustStock(adjustStock.id, {
        direction: adjustDirection,
        amount: amt,
        reason: adjustReason.trim(),
        notes: adjustNotes.trim(),
        requestId: createRequestId(),
      });
      triggerHaptic('success');
      onToast(
        'success',
        adjustDirection === 'OUT'
          ? `${adjustStock.code} (${amt} ${adjustStock.unit}) düşüldü ve bildirim gönderildi.`
          : `${adjustStock.code}: +${amt} ${adjustStock.unit} eklendi.`,
      );
      setAdjustStock(null);
      await onRefresh();
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'İşlem kaydedilemedi.');
    } finally {
      setAdjustBusy(false);
    }
  };

  const openDetailModal = async (item: StockItem) => {
    setDetailStock(item);
    setMovements([]);
    setMovementsLoading(true);
    try {
      const res = await api.getStockMovements(item.id);
      setMovements(res.movements);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Hareket geçmişi alınamadı.');
    } finally {
      setMovementsLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const res = await api.deleteStock(deleteTarget.id);
      triggerHaptic(res.action === 'archived' ? 'warning' : 'success');
      onToast('success', res.message);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Silme işlemi başarısız.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const runCatalogSearch = async (query: string) => {
    const reqId = ++catalogReqSeqRef.current;
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const res = await api.searchCatalog(query);
      if (reqId !== catalogReqSeqRef.current) return;
      setCatalogItems(res.items);
      if (typeof res.total === 'number') setCatalogTotal(res.total);
      setCatalogAnimKey((k) => k + 1);
    } catch (err) {
      if (reqId !== catalogReqSeqRef.current) return;
      const msg = err instanceof Error ? err.message : 'Katalog sorgulanamadı.';
      setCatalogError(msg);
      onToast('error', msg);
    } finally {
      if (reqId === catalogReqSeqRef.current) setCatalogLoading(false);
    }
  };

  useEffect(() => {
    if (!catalogOpen) return;
    const timer = window.setTimeout(() => {
      void runCatalogSearch(catalogQuery);
    }, catalogQuery.trim() ? 180 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogOpen, catalogQuery]);

  const filteredCatalogItems = useMemo(() => {
    if (catalogCategory === 'Tümü') return catalogItems;
    return catalogItems.filter((item) => item.category === catalogCategory);
  }, [catalogItems, catalogCategory]);

  const stockByCodeMap = useMemo(() => {
    const map = new Map<string, StockItem>();
    for (const s of stocks) {
      if (s.code) map.set(s.code.trim().toUpperCase(), s);
    }
    return map;
  }, [stocks]);

  const handleAddCatalogItem = async (cat: CatalogItem) => {
    if (!catalogLocation.trim()) {
      onToast('warning', 'Lütfen depoya eklenecek raf konumunu girin.');
      return;
    }
    setCatalogBusyId(cat.id);
    try {
      await api.addCatalogToStock(cat.id, {
        quantity: 1,
        minStock: 1,
        location: catalogLocation.trim(),
        requestId: createRequestId(),
      });
      triggerHaptic('success');
      onToast('success', `${cat.code} katalogdan depoya eklendi.`);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Depoya eklenemedi.');
    } finally {
      setCatalogBusyId(null);
    }
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    try {
      const rows = await parseStockImportFile(file);
      const valid = rows.filter((r) => r.code.trim().length > 0);
      if (valid.length === 0) {
        setImportError('Ürün kodu dolu olan geçerli satır bulunamadı.');
        return;
      }
      setImportDrafts(valid);
    } catch {
      setImportError('Dosya okunamadı. Lütfen .xlsx veya .csv seçin.');
    }
  };

  const handleConfirmImport = async () => {
    if (importDrafts.length === 0) return;
    setImportBusy(true);
    setImportError('');
    try {
      const res = await api.importStocks(
        importDrafts.map((d) => ({ ...d, code: d.code.trim().toUpperCase() })),
        createRequestId(),
      );
      triggerHaptic('success');
      onToast('success', `${res.inserted} yeni, ${res.updated} güncellenen stok işlendi.`);
      setImportDrafts([]);
      setImportOpen(false);
      await onRefresh();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'İçe aktarma başarısız.');
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="space-y-2 sm:space-y-4">
      {/* 1. Ultra Kompakt 4'lü Özet Şeridi (~48px mobil) */}
      <div className="grid grid-cols-4 divide-x divide-slate-200 dark:divide-[#1E2D45] panel-card rounded-xl sm:rounded-2xl overflow-hidden">
        <div className="py-1.5 sm:py-3 px-1.5 sm:px-3 text-center">
          <p className="text-[10px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-none">
            Stok
          </p>
          <p className="text-sm sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5 sm:mt-1 leading-tight">
            {summary.totalItems.toLocaleString('tr-TR')}
          </p>
        </div>
        <div className="py-1.5 sm:py-3 px-1.5 sm:px-3 text-center">
          <p className="text-[10px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-none">
            Adet
          </p>
          <p className="text-sm sm:text-xl font-bold text-[#0057B8] dark:text-[#2B8CFF] tabular-nums mt-0.5 sm:mt-1 leading-tight">
            {summary.totalQty.toLocaleString('tr-TR')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setActiveCategory('Stokta Bulunmayan');
            triggerHaptic('select');
          }}
          className="py-1.5 sm:py-3 px-1.5 sm:px-3 text-center hover:bg-red-50/60 dark:hover:bg-red-500/10 transition-colors"
        >
          <p className="text-[10px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-none">
            Yok
          </p>
          <p
            className={`text-sm sm:text-xl font-bold tabular-nums mt-0.5 sm:mt-1 leading-tight ${
              summary.zeroCount > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {summary.zeroCount}
          </p>
        </button>
        <div className="py-1.5 sm:py-3 px-1.5 sm:px-3 text-center">
          <p className="text-[10px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-none">
            Alt
          </p>
          <p
            className={`text-sm sm:text-xl font-bold tabular-nums mt-0.5 sm:mt-1 leading-tight ${
              summary.lowCount > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {summary.lowCount}
          </p>
        </div>
      </div>

      {/* 2. Tek Satır Arama + Sıralama + Ekle + Diğer Menü (~36-38px mobil) */}
      <div className="flex items-center gap-1.5 sm:gap-2 relative">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 dark:text-slate-500 absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Parça veya kod ara..."
            className="w-full h-[38px] sm:h-[42px] pl-8 sm:pl-9 pr-2.5 rounded-lg sm:rounded-xl field-input text-xs sm:text-sm"
          />
        </div>

        {/* Sıralama İkonu + Açılır Liste */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              setSortMenuOpen((v) => !v);
              setMoreMenuOpen(false);
            }}
            aria-label="Sırala"
            title="Sırala"
            className="w-[38px] h-[38px] sm:w-[42px] sm:h-[42px] flex items-center justify-center rounded-lg sm:rounded-xl panel-card text-slate-600 dark:text-slate-300"
          >
            <ArrowUpDown className="w-4 h-4" />
          </button>
          {sortMenuOpen && (
            <div className="absolute right-0 top-11 z-20 w-44 panel-card rounded-xl shadow-lg p-1 text-xs">
              {(
                [
                  ['updated', 'Son Güncelleme'],
                  ['name', 'Ada Göre (A-Z)'],
                  ['quantity_asc', 'Adet (Artan)'],
                  ['quantity_desc', 'Adet (Azalan)'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setSortMode(k);
                    setSortMenuOpen(false);
                    triggerHaptic('select');
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors ${
                    sortMode === k
                      ? 'brand-surface font-semibold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#141F36]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Masaüstü Kısayol Butonları */}
        <button
          type="button"
          onClick={() => {
            setCatalogOpen(true);
            void runCatalogSearch('');
          }}
          className="hidden md:inline-flex items-center gap-1.5 px-3 h-[42px] rounded-xl brand-surface text-xs font-semibold whitespace-nowrap shrink-0"
        >
          <BookOpen className="w-4 h-4" />
          Katalog
        </button>
        <button
          type="button"
          onClick={() => {
            setImportDrafts([]);
            setImportError('');
            setImportOpen(true);
          }}
          className="hidden md:inline-flex items-center gap-1.5 px-3 h-[42px] rounded-xl panel-card text-slate-700 dark:text-slate-200 text-xs font-semibold whitespace-nowrap shrink-0"
        >
          <Upload className="w-4 h-4" />
          İçe Aktar
        </button>

        {/* Birincil + Ekle Butonu */}
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-1 px-2.5 sm:px-3.5 h-[38px] sm:h-[42px] rounded-lg sm:rounded-xl brand-btn text-xs font-semibold whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          Ekle
        </button>

        {/* Mobil İkincil İşlemler (⋮) */}
        <div className="relative md:hidden shrink-0">
          <button
            type="button"
            onClick={() => {
              setMoreMenuOpen((v) => !v);
              setSortMenuOpen(false);
            }}
            aria-label="Diğer işlemler"
            className="w-[36px] h-[38px] flex items-center justify-center rounded-lg panel-card text-slate-600 dark:text-slate-300"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
          {moreMenuOpen && (
            <div className="absolute right-0 top-11 z-20 w-44 panel-card rounded-xl shadow-lg p-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setCatalogOpen(true);
                  void runCatalogSearch('');
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#141F36] font-medium"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#2B8CFF]" />
                Katalogda Ara
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setImportDrafts([]);
                  setImportError('');
                  setImportOpen(true);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#141F36] font-medium"
              >
                <Upload className="w-3.5 h-3.5 text-slate-500" />
                Toplu İçe Aktar
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 3. Kaydırmasız 5'li Kategori Segmented Bar (360px uyumlu) */}
      <div className="grid grid-cols-5 gap-0.5 p-0.5 panel-subtle rounded-lg sm:rounded-xl">
        {FILTER_TABS.map((tab) => {
          const active = activeCategory === tab.key;
          const isZero = tab.key === 'Stokta Bulunmayan';
          const activeCls = isZero
            ? 'bg-red-600 dark:bg-red-500 text-white font-semibold'
            : 'brand-btn font-semibold';
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setActiveCategory(tab.key);
                triggerHaptic('select');
              }}
              className={`h-[32px] sm:h-[36px] px-0.5 sm:px-2 text-[11px] sm:text-xs rounded-md sm:rounded-lg flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                active
                  ? activeCls
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 font-medium'
              }`}
            >
              <span className="sm:hidden">{tab.short}</span>
              <span className="hidden sm:inline">{tab.full}</span>
              {isZero && summary.zeroCount > 0 && (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 sm:hidden ${
                    active ? 'bg-white' : 'bg-red-500'
                  }`}
                />
              )}
              {isZero && summary.zeroCount > 0 && (
                <span className="hidden sm:inline text-[10px] font-mono tabular-nums opacity-90">
                  ({summary.zeroCount})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Stok Kartları (Kompakt 2 Satır Mobil) */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-[74px] sm:h-32 rounded-xl sm:rounded-2xl panel-card animate-pulse" />
          ))}
        </div>
      ) : filteredStocks.length === 0 ? (
        <EmptyState
          icon={Package}
          title={
            stocks.length === 0
              ? 'Depo henüz boş'
              : activeCategory === 'Stokta Bulunmayan'
                ? 'Stokta bulunmayan parça yok'
                : 'Eşleşen stok bulunamadı'
          }
          description={
            stocks.length === 0
              ? 'İlk stoğu ekleyin veya Excel/CSV yükleyin.'
              : 'Filtreyi veya arama terimini değiştirerek tekrar deneyin.'
          }
          action={
            stocks.length === 0 ? (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl brand-btn text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                İlk Stoğu Ekle
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3">
          {filteredStocks.map((item) => {
            const isOutOfStock = item.quantity === 0;
            const isLow = item.quantity > 0 && item.quantity <= item.minStock;
            const qtyBadgeCls = isOutOfStock
              ? 'bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 border-red-200 dark:border-red-500/30'
              : isLow
                ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30';
            return (
              <div
                key={item.id}
                className={`panel-card rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 flex flex-col gap-1.5 sm:gap-2.5 transition-colors ${
                  isOutOfStock
                    ? 'border-red-300/80 dark:border-red-500/35'
                    : 'hover:border-[#0057B8]/40 dark:hover:border-[#2B8CFF]/40'
                }`}
              >
                {/* 1. Satır: Parça Adı + Sağda Belirgin Stok Adedi Rozeti */}
                <button
                  type="button"
                  onClick={() => openDetailModal(item)}
                  className="flex items-center justify-between gap-2 text-left min-w-0 w-full group"
                >
                  <h3 className="text-[13px] sm:text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#0057B8] dark:group-hover:text-[#2B8CFF] transition-colors truncate min-w-0">
                    {item.name}
                  </h3>
                  <span
                    className={`shrink-0 inline-flex items-baseline gap-1 px-2 py-0.5 rounded-md border font-mono tabular-nums ${qtyBadgeCls}`}
                  >
                    <span className="text-sm sm:text-base font-bold leading-none">
                      {item.quantity}
                    </span>
                    <span className="text-[10px] font-medium leading-none">{item.unit}</span>
                  </span>
                </button>

                {/* 2. Satır: Kod / Raf + Sağda Tek Tıkla - ve + Butonları */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => openDetailModal(item)}
                    className="min-w-0 flex-1 text-left text-[11px] text-slate-500 dark:text-slate-400 truncate"
                  >
                    <span className="font-mono font-medium text-[#0057B8] dark:text-[#2B8CFF]">
                      {item.code}
                    </span>
                    {item.location ? ` · ${item.location}` : ''}
                    <span className={`hidden sm:inline ${CATEGORY_TEXT_COLOR[item.category]}`}>
                      {' '}
                      · {item.category}
                    </span>
                    {isOutOfStock && (
                      <span className="text-red-600 dark:text-red-400 font-semibold ml-1.5">
                        Yok
                      </span>
                    )}
                    {isLow && (
                      <span className="text-amber-600 dark:text-amber-400 font-semibold ml-1.5">
                        Az
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      aria-label="Düzenle"
                      className="hidden sm:flex w-8 h-8 items-center justify-center rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#141F36]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openDetailModal(item)}
                      aria-label="Geçmiş"
                      className="hidden sm:flex w-8 h-8 items-center justify-center rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#141F36]"
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      aria-label={item.hasHistory ? 'Arşivle' : 'Sil'}
                      className="hidden sm:flex w-8 h-8 items-center justify-center rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={isOutOfStock}
                      onClick={() => openAdjustModal(item, 'OUT')}
                      aria-label="Stok düş"
                      className="w-9 h-9 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 disabled:opacity-35 text-amber-700 dark:text-amber-400 transition-colors"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openAdjustModal(item, 'IN')}
                      aria-label="Stok ekle"
                      className="w-9 h-9 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-400 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Stok Ekle / Düzenle Modal */}
      <Modal
        open={formOpen}
        onClose={() => !formBusy && setFormOpen(false)}
        title={editingStock ? 'Stoğu Düzenle' : 'Yeni Stok Ekle'}
        subtitle="Yıldız (*) ile işaretli alanlar zorunludur."
        footer={
          <>
            <button
              type="button"
              disabled={formBusy}
              onClick={() => setFormOpen(false)}
              className="px-4 py-2.5 min-h-[44px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-sm font-medium"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              form="stock-form"
              disabled={formBusy}
              className="px-5 py-2.5 min-h-[44px] rounded-xl brand-btn disabled:opacity-50 text-sm font-semibold"
            >
              {formBusy ? 'Kaydediliyor...' : editingStock ? 'Güncelle' : 'Kaydet'}
            </button>
          </>
        }
      >
        <form id="stock-form" onSubmit={handleSaveForm} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Ürün Kodu *
              </label>
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="Büyük harfe çevrilir"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm font-mono tracking-wider uppercase"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Kategori *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as StockCategory)}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
              >
                {STOCK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Parça Adı *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Parça veya ünite adı"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Mevcut Adet *
              </label>
              <input
                type="number"
                min="0"
                step="1"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Alt Sınır Adedi
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={minStock}
                onChange={(e) => setMinStock(e.target.value)}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Raf / Dolap Konumu *
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Raf veya dolap kodu"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Birim
              </label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as StockUnit)}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
              >
                {STOCK_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Notlar
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Teknik açıklama veya uyumluluk notu"
                className="w-full px-3.5 py-2.5 rounded-xl field-input text-sm resize-none"
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Hızlı Düşüm / Giriş Modal */}
      <Modal
        open={Boolean(adjustStock)}
        onClose={() => !adjustBusy && setAdjustStock(null)}
        title={adjustDirection === 'OUT' ? 'Hızlı Stok Düşümü' : 'Hızlı Stok Girişi'}
        subtitle={
          adjustStock
            ? `${adjustStock.code} · ${adjustStock.name} · Mevcut: ${adjustStock.quantity} ${adjustStock.unit}`
            : ''
        }
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={adjustBusy}
              onClick={() => setAdjustStock(null)}
              className="px-4 py-2.5 min-h-[44px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-sm font-medium"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              form="adjust-form"
              disabled={adjustBusy}
              className={`px-5 py-2.5 min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-50 transition-colors ${
                adjustDirection === 'IN'
                  ? 'bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-600'
                  : 'bg-amber-600 hover:bg-amber-700 dark:bg-amber-500 dark:hover:bg-amber-600'
              }`}
            >
              {adjustBusy
                ? 'İşleniyor...'
                : adjustDirection === 'IN'
                  ? 'Girişi Kaydet'
                  : 'Düşümü Kaydet ve Bildir'}
            </button>
          </>
        }
      >
        <form id="adjust-form" onSubmit={handleAdjustSubmit} className="space-y-4">
          {adjustError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300">
              {adjustError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Miktar * ({adjustStock?.unit})
            </label>
            <div className="flex items-center gap-2 mb-2">
              {[1, 2, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setAdjustAmount(String(n))}
                  className={`px-4 py-2 min-h-[40px] rounded-xl font-mono text-xs font-semibold border transition-colors ${
                    adjustAmount === String(n)
                      ? 'brand-surface'
                      : 'panel-subtle text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  +{n}
                </button>
              ))}
            </div>
            <input
              type="number"
              min="1"
              step="1"
              required
              value={adjustAmount}
              onChange={(e) => setAdjustAmount(e.target.value)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-base font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {adjustDirection === 'OUT' ? 'Satılan Tesis / Müşteri *' : 'Tedarikçi / Kaynak'}
            </label>
            <input
              type="text"
              required={adjustDirection === 'OUT'}
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              placeholder={
                adjustDirection === 'OUT' ? 'Fabrika veya müşteri adı' : 'Giriş kaynağı'
              }
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Not
            </label>
            <input
              type="text"
              value={adjustNotes}
              onChange={(e) => setAdjustNotes(e.target.value)}
              placeholder="İsteğe bağlı açıklama"
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
            />
          </div>
          {adjustDirection === 'OUT' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Onaylandığında Telegram üzerinden satış ve stok düşüm bildirimi otomatik iletilir.
            </p>
          )}
        </form>
      </Modal>

      {/* Katalogda Ara Modal */}
      <Modal
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        title="Katalogda Ara"
        subtitle="Yazdığınız anda canlı taranır; tek tıkla stoka ekleyin"
        maxWidthClass="max-w-2xl"
        footer={
          <div className="flex items-center justify-between w-full gap-3">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {catalogLoading
                ? 'Taranıyor...'
                : `${filteredCatalogItems.length} sonuç${catalogTotal !== null ? ` / ${catalogTotal} kayıt` : ''}`}
            </span>
            <button
              type="button"
              onClick={() => setCatalogOpen(false)}
              className="px-4 py-2.5 min-h-[44px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-sm font-medium"
            >
              Kapat
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {/* Arama çubuğu + kayan tarama çizgisi */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-2 relative overflow-hidden rounded-xl">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                autoFocus
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runCatalogSearch(catalogQuery);
                }}
                placeholder="Kod, parça adı veya özellik yazın (örn: 91661, pompa)"
                className="w-full pl-10 pr-10 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
              />
              {catalogQuery && (
                <button
                  type="button"
                  aria-label="Aramayı temizle"
                  onClick={() => {
                    setCatalogQuery('');
                    triggerHaptic('light');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/50 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <div
                className={`pointer-events-none absolute bottom-0 left-0 right-0 h-[2px] overflow-hidden transition-opacity duration-200 ${
                  catalogLoading ? 'opacity-100' : 'opacity-0'
                }`}
              >
                <div className="h-full w-2/5 bg-gradient-to-r from-transparent via-[#0057B8] dark:via-[#2B8CFF] to-transparent animate-scan-slide" />
              </div>
            </div>
            <div>
              <input
                type="text"
                value={catalogLocation}
                onChange={(e) => setCatalogLocation(e.target.value)}
                placeholder="Hedef raf kodu *"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-xs"
              />
            </div>
          </div>

          {/* Kategori geçiş çubuğu */}
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl panel-subtle">
            {(['Tümü', ...STOCK_CATEGORIES] as const).map((cat) => {
              const active = catalogCategory === cat;
              const shortLabel =
                cat === 'Kontrolörler'
                  ? 'Kontrol'
                  : cat === 'Mekatronik'
                    ? 'Mekatr.'
                    : cat === 'Elektronik'
                      ? 'Elektr.'
                      : cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCatalogCategory(cat);
                    setCatalogAnimKey((k) => k + 1);
                    triggerHaptic('select');
                  }}
                  className={`py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all duration-200 truncate ${
                    active
                      ? 'bg-white dark:bg-[#0D1526] text-[#0057B8] dark:text-[#2B8CFF] shadow-sm border border-slate-200/80 dark:border-[#1E2D45]'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span className="sm:hidden">{shortLabel}</span>
                  <span className="hidden sm:inline">{cat}</span>
                </button>
              );
            })}
          </div>

          {catalogError ? (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
              <span>{catalogError}</span>
              <button
                type="button"
                onClick={() => void runCatalogSearch(catalogQuery)}
                className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold shrink-0"
              >
                Tekrar Dene
              </button>
            </div>
          ) : catalogLoading && filteredCatalogItems.length === 0 ? (
            <div className="space-y-2 py-2">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-[#1E2D45] bg-slate-50/70 dark:bg-[#0D1526]/70 overflow-hidden relative"
                >
                  <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-800 mb-2" />
                  <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800 mb-1.5" />
                  <div className="h-2.5 w-1/2 rounded bg-slate-200/80 dark:bg-slate-800/80" />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/40 dark:via-blue-400/10 to-transparent animate-scan-slide" />
                </div>
              ))}
            </div>
          ) : catalogTotal === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-[#1E2D45] rounded-xl px-4 space-y-2 animate-catalog-slide-in">
              <p className="text-slate-800 dark:text-slate-200 font-semibold">
                Katalog tablosu henüz boş
              </p>
              <p>Veritabanına Eliar katalog ürünleri aktarıldığında burada anında aranabilir.</p>
            </div>
          ) : filteredCatalogItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-[#1E2D45] rounded-xl px-4 space-y-2 animate-catalog-slide-in">
              <p className="text-slate-800 dark:text-slate-200 font-semibold">
                Eşleşen katalog kaydı bulunamadı
              </p>
              <p>Farklı bir ürün kodu, parça adı veya kategori ile arama yapabilirsiniz.</p>
            </div>
          ) : (
            <div
              key={`${catalogAnimKey}-${catalogCategory}`}
              className={`divide-y divide-slate-200 dark:divide-[#1E2D45] border border-slate-200 dark:border-[#1E2D45] rounded-xl overflow-hidden max-h-[380px] overflow-y-auto transition-opacity duration-150 ${
                catalogLoading ? 'opacity-65' : 'opacity-100'
              }`}
            >
              {filteredCatalogItems.map((cat, idx) => {
                const existing = stockByCodeMap.get(cat.code.trim().toUpperCase());
                return (
                  <div
                    key={cat.id}
                    style={{ animationDelay: `${Math.min(idx * 28, 280)}ms` }}
                    className="animate-catalog-slide-in p-3 bg-white dark:bg-[#0D1526] hover:bg-slate-50 dark:hover:bg-[#121D33] transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-mono tracking-wider font-semibold text-[#0057B8] dark:text-[#2B8CFF]">
                          {cat.code}
                        </p>
                        {existing && (
                          <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                            Stokta: {existing.quantity} {existing.unit}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-slate-900 dark:text-slate-100 font-medium truncate">
                        {cat.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {cat.category}
                        {cat.pageRef ? ` · Sf. ${cat.pageRef}` : ''}
                        {cat.schemaRef ? ` · Şema: ${cat.schemaRef}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={catalogBusyId === cat.id || Boolean(existing)}
                      onClick={() => void handleAddCatalogItem(cat)}
                      className={`px-3 py-2 min-h-[38px] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all active:scale-95 disabled:opacity-60 ${
                        existing
                          ? 'panel-subtle text-slate-500 dark:text-slate-400'
                          : 'brand-surface hover:bg-[#0057B8] hover:text-white dark:hover:bg-[#2B8CFF]'
                      }`}
                    >
                      {existing
                        ? 'Stokta Var'
                        : catalogBusyId === cat.id
                          ? 'Ekleniyor...'
                          : 'Stoka Ekle'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      {/* Sil / Arşivle Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        title={deleteTarget?.hasHistory ? 'Stoğu Arşivle' : 'Stoğu Kalıcı Sil'}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2.5 min-h-[44px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-sm font-medium"
            >
              Vazgeç
            </button>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={handleConfirmDelete}
              className={`px-5 py-2.5 min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-50 ${
                deleteTarget?.hasHistory
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-red-600 hover:bg-red-700'
              }`}
            >
              {deleteBusy ? 'İşleniyor...' : deleteTarget?.hasHistory ? 'Arşivle' : 'Kalıcı Sil'}
            </button>
          </>
        }
      >
        {deleteTarget && (
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={`w-5 h-5 shrink-0 mt-0.5 ${
                deleteTarget.hasHistory
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            />
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <span className="font-mono font-semibold text-[#0057B8] dark:text-[#2B8CFF]">
                {deleteTarget.code}
              </span>{' '}
              —{' '}
              <strong className="text-slate-900 dark:text-white">{deleteTarget.name}</strong>{' '}
              {deleteTarget.hasHistory
                ? 'geçmiş hareket kayıtları bulunduğu için arşivlenecek ve aktif listeden kaldırılacaktır.'
                : 'veritabanından kalıcı olarak silinecektir.'}
            </p>
          </div>
        )}
      </Modal>

      {/* Detay ve Hareket Geçmişi Modal */}
      <Modal
        open={Boolean(detailStock)}
        onClose={() => setDetailStock(null)}
        title={detailStock ? `${detailStock.code} — ${detailStock.name}` : 'Stok Detayı'}
        subtitle={
          detailStock
            ? `${detailStock.category} · Mevcut: ${detailStock.quantity} ${detailStock.unit}`
            : ''
        }
        maxWidthClass="max-w-2xl"
        footer={
          detailStock && (
            <>
              <button
                type="button"
                onClick={() => {
                  const s = detailStock;
                  setDetailStock(null);
                  setDeleteTarget(s);
                }}
                className="px-3.5 py-2.5 min-h-[42px] rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400 text-xs font-semibold mr-auto"
              >
                {detailStock.hasHistory ? 'Arşivle' : 'Sil'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = detailStock;
                  setDetailStock(null);
                  openEditModal(s);
                }}
                className="px-4 py-2.5 min-h-[42px] rounded-xl panel-subtle text-slate-700 dark:text-slate-100 text-sm font-medium"
              >
                Düzenle
              </button>
              <button
                type="button"
                onClick={() => setDetailStock(null)}
                className="px-4 py-2.5 min-h-[42px] rounded-xl brand-btn text-sm font-semibold"
              >
                Kapat
              </button>
            </>
          )
        }
      >
        {detailStock && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl panel-subtle">
                <p className="text-slate-500 dark:text-slate-400">Raf / Konum</p>
                <p className="text-slate-900 dark:text-slate-100 font-semibold mt-1">
                  {detailStock.location || '—'}
                </p>
              </div>
              <div className="p-3 rounded-xl panel-subtle">
                <p className="text-slate-500 dark:text-slate-400">Alt Sınır</p>
                <p className="text-slate-900 dark:text-slate-100 font-mono tabular-nums font-semibold mt-1">
                  {detailStock.minStock} {detailStock.unit}
                </p>
              </div>
              <div className="p-3 rounded-xl panel-subtle">
                <p className="text-slate-500 dark:text-slate-400">Güncelleme</p>
                <p className="text-slate-900 dark:text-slate-100 font-semibold mt-1">
                  {formatTashkentDateTime(detailStock.updatedAt)}
                </p>
              </div>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2.5">
                Hareket Geçmişi
              </h4>
              {movementsLoading ? (
                <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  Yükleniyor...
                </div>
              ) : movements.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Hareket kaydı yok.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] border border-slate-200 dark:border-[#1E2D45] rounded-xl overflow-hidden">
                  {movements.map((m) => (
                    <div
                      key={m.id}
                      className="px-4 py-3 bg-white dark:bg-[#0D1526] flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="text-slate-900 dark:text-slate-100 font-medium">
                          {MOVEMENT_LABELS[m.type] || m.type}
                          {m.reason ? ` · ${m.reason}` : ''}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                          {formatTashkentDateTime(m.createdAt)} · {m.operatorName}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <span className="text-slate-500 dark:text-slate-400">
                          {m.previousQty} →{' '}
                          <span className="text-slate-900 dark:text-slate-100 font-semibold">
                            {m.newQty}
                          </span>
                        </span>
                        <p
                          className={`font-semibold ${
                            m.deltaQty > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : m.deltaQty < 0
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {m.deltaQty > 0 ? `+${m.deltaQty}` : m.deltaQty}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Toplu İçe Aktarma Modal */}
      <Modal
        open={importOpen}
        onClose={() => !importBusy && setImportOpen(false)}
        title="Toplu Stok İçe Aktar (.xlsx / .csv)"
        subtitle="Ürün kodu sütunu zorunludur ve büyük harfe çevrilir."
        maxWidthClass="max-w-3xl"
        footer={
          <>
            <button
              type="button"
              disabled={importBusy}
              onClick={() => setImportOpen(false)}
              className="px-4 py-2.5 min-h-[44px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-sm font-medium"
            >
              Vazgeç
            </button>
            <button
              type="button"
              disabled={importBusy || importDrafts.length === 0}
              onClick={handleConfirmImport}
              className="px-5 py-2.5 min-h-[44px] rounded-xl brand-btn disabled:opacity-50 text-sm font-semibold"
            >
              {importBusy ? 'Aktarılıyor...' : `${importDrafts.length} Satırı Aktar`}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={downloadStockImportTemplate}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl panel-subtle text-slate-800 dark:text-slate-100 text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              Excel Şablonunu İndir
            </button>
            <button
              type="button"
              onClick={() => importFileRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl brand-surface text-xs font-semibold"
            >
              <Upload className="w-4 h-4" />
              Dosya Seç
            </button>
            <input
              ref={importFileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={handleImportFileChange}
            />
          </div>

          {importError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300">
              {importError}
            </div>
          )}

          {importDrafts.length > 0 && (
            <div className="overflow-x-auto border border-slate-200 dark:border-[#1E2D45] rounded-xl max-h-72">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-[#141F36] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Kod</th>
                    <th className="px-3 py-2.5 font-semibold">Parça Adı</th>
                    <th className="px-3 py-2.5 font-semibold">Kategori</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Adet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#1E2D45] bg-white dark:bg-[#0D1526]">
                  {importDrafts.map((row, idx) => (
                    <tr key={`${row.code}-${idx}`}>
                      <td className="px-3 py-2.5 font-mono font-medium text-[#0057B8] dark:text-[#2B8CFF]">
                        {row.code.toUpperCase()}
                      </td>
                      <td className="px-3 py-2.5 text-slate-900 dark:text-slate-100">{row.name}</td>
                      <td className="px-3 py-2.5 text-slate-500 dark:text-slate-400">
                        {row.category}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {row.quantity}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
