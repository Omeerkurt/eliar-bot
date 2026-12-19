import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Camera,
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { QuoteArchivePanel } from './QuoteArchivePanel.tsx';
import { api, ApiError } from '../lib/api.ts';
import { prepareQuoteFileForUpload } from '../lib/imageCompress.ts';
import { downloadRfqPdf } from '../lib/pdfReport.ts';
import { findBestStockMatchForUi } from '../lib/stockMatcher.ts';
import {
  STOCK_UNITS,
  createRequestId,
  type CatalogItem,
  type OperatorName,
  type QuoteRecord,
  type StockItem,
} from '../lib/types.ts';
import { getTashkentDateString } from '../lib/timezone.ts';
import { triggerHaptic } from '../lib/telegram.ts';

interface QuoteAiTabProps {
  stocks: StockItem[];
  currentOperator: OperatorName;
  geminiConfigured: boolean;
  onRefreshAll: () => Promise<void>;
  onArchiveUpdated: () => void;
  onToast: (type: 'success' | 'error' | 'warning', text: string) => void;
}

interface RfqDraftRow {
  key: string;
  stockId: string | null;
  code: string;
  name: string;
  unit: string;
  quantity: number;
}

interface UploadResultBanner {
  quote: QuoteRecord;
  duplicateWarning: string | null;
  parseWarning: string | null;
}

function parseQuickTextLines(text: string, stocks: StockItem[]): RfqDraftRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: RfqDraftRow[] = [];
  for (const raw of lines) {
    // Sayı adedini sonundan veya baştan yakalamaya çalış
    let qty = 1;
    let body = raw;
    const endQtyMatch = body.match(/^(.*?)[\s,;x×]+(\d+)\s*(adet|ad\.?|metre|mt|set|kutu)?$/i);
    const startQtyMatch = body.match(/^(\d+)\s*(?:adet|ad\.?|metre|mt|set|kutu|x|×)?\s+(.+)$/i);
    if (endQtyMatch && endQtyMatch[1].trim().length >= 2) {
      body = endQtyMatch[1].trim();
      qty = Math.max(1, Number(endQtyMatch[2]) || 1);
    } else if (startQtyMatch && startQtyMatch[2].trim().length >= 2) {
      qty = Math.max(1, Number(startQtyMatch[1]) || 1);
      body = startQtyMatch[2].trim();
    }
    const tokens = body.split(/[\s,;—–-]+/).filter(Boolean);
    const possibleCode = tokens[0] && /[A-Za-z0-9]{3,}/.test(tokens[0]) ? tokens[0].toUpperCase() : '';
    const match = findBestStockMatchForUi(stocks, possibleCode, body);
    out.push({
      key: createRequestId(),
      stockId: match?.stock.id ?? null,
      code: match?.stock.code || possibleCode,
      name: match?.stock.name || body,
      unit: match?.stock.unit || 'Adet',
      quantity: qty,
    });
  }
  return out;
}

export function QuoteAiTab({
  stocks,
  currentOperator,
  geminiConfigured,
  onRefreshAll,
  onArchiveUpdated,
  onToast,
}: QuoteAiTabProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);

  const [subTab, setSubTab] = useState<'rfq' | 'archive'>('archive');
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [banner, setBanner] = useState<UploadResultBanner | null>(null);
  const [bannerBusy, setBannerBusy] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [archiveRefresh, setArchiveRefresh] = useState(0);
  const [openQuoteId, setOpenQuoteId] = useState<string | null>(null);

  // Teklif İste (RFQ) state
  const [rfqCustomer, setRfqCustomer] = useState('');
  const [rfqRef, setRfqRef] = useState('');
  const [rfqNotes, setRfqNotes] = useState('');
  const [rfqRows, setRfqRows] = useState<RfqDraftRow[]>([]);
  const [rfqText, setRfqText] = useState('');
  const [rfqSaving, setRfqSaving] = useState(false);
  const [rfqPdfBusy, setRfqPdfBusy] = useState(false);

  // Stok / Katalog Arama (Teklif İste)
  const [pickerQuery, setPickerQuery] = useState('');
  const [catalogHits, setCatalogHits] = useState<CatalogItem[]>([]);
  const [catalogSearching, setCatalogSearching] = useState(false);

  const stockHits = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return stocks.slice(0, 6);
    return stocks
      .filter(
        (s) =>
          s.code.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.location.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [stocks, pickerQuery]);

  useEffect(() => {
    const q = pickerQuery.trim();
    if (subTab !== 'rfq' || q.length < 2) {
      setCatalogHits([]);
      return;
    }
    let cancelled = false;
    setCatalogSearching(true);
    const id = window.setTimeout(async () => {
      try {
        const res = await api.searchCatalog(q);
        if (!cancelled) setCatalogHits(res.items.slice(0, 6));
      } catch {
        if (!cancelled) setCatalogHits([]);
      } finally {
        if (!cancelled) setCatalogSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [pickerQuery, subTab]);

  // Doğrudan Yükle -> Otomatik Oku -> Arşive Kaydet (tek seferlik, sıfır döngü)
  const handleAutoUpload = async (file: File | null) => {
    if (!file || uploading) return;
    setUploading(true);
    setUploadError('');
    setBanner(null);
    try {
      const prepared = await prepareQuoteFileForUpload(file);
      const res = await api.parseAndArchiveQuote({
        data: prepared.base64,
        mimeType: prepared.mimeType,
        fileName: prepared.fileName,
        fileSizeBytes: prepared.fileSizeBytes,
        requestId: createRequestId(),
      });
      setBanner({
        quote: res.quote,
        duplicateWarning: res.duplicateWarning,
        parseWarning: res.parseWarning,
      });
      setSubTab('archive');
      setArchiveRefresh((v) => v + 1);
      onArchiveUpdated();
      triggerHaptic(res.quote.status === 'UNREADABLE' ? 'warning' : 'success');
      if (res.duplicateWarning) {
        onToast('warning', res.duplicateWarning);
      } else if (res.parseWarning) {
        onToast('warning', 'Belge arşive kaydedildi; kontrol edilmesi gereken alanlar var.');
      } else {
        onToast('success', 'Teklif okundu ve Teklif Arşivi’ne kaydedildi.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Teklif yüklenemedi.';
      setUploadError(msg);
      onToast('error', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleBannerDecision = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!banner || bannerBusy) return;
    setBannerBusy(decision);
    try {
      await api.decideQuote(banner.quote.id, decision, createRequestId(), '', {
        stockHandling: decision === 'APPROVED' ? 'strict' : undefined,
      });
      triggerHaptic('success');
      onToast(
        'success',
        decision === 'APPROVED'
          ? 'Teklif onaylandı, stoktan düşüldü ve satışa işlendi.'
          : 'Teklif reddedildi; stok değişmedi.',
      );
      setBanner(null);
      setArchiveRefresh((v) => v + 1);
      onArchiveUpdated();
      if (decision === 'APPROVED') await onRefreshAll();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        onToast('warning', 'Stok kontrolü veya eşleşme gerekiyor. Belgeyi açıp onaylayın.');
        setOpenQuoteId(banner.quote.id);
        return;
      }
      onToast('error', err instanceof Error ? err.message : 'İşlem uygulanamadı.');
    } finally {
      setBannerBusy(null);
    }
  };

  const addRfqStock = (stock: StockItem) => {
    setRfqRows((prev) => {
      const existing = prev.find((r) => r.stockId === stock.id);
      if (existing) {
        return prev.map((r) => (r.stockId === stock.id ? { ...r, quantity: r.quantity + 1 } : r));
      }
      return [
        ...prev,
        {
          key: createRequestId(),
          stockId: stock.id,
          code: stock.code,
          name: stock.name,
          unit: stock.unit,
          quantity: 1,
        },
      ];
    });
    triggerHaptic('select');
  };

  const addRfqCatalog = (cat: CatalogItem) => {
    const match = findBestStockMatchForUi(stocks, cat.code, cat.name);
    setRfqRows((prev) => {
      const existing = prev.find((r) => r.code.toUpperCase() === cat.code.toUpperCase());
      if (existing) {
        return prev.map((r) => (r.key === existing.key ? { ...r, quantity: r.quantity + 1 } : r));
      }
      return [
        ...prev,
        {
          key: createRequestId(),
          stockId: match?.stock.id ?? null,
          code: cat.code,
          name: cat.name,
          unit: match?.stock.unit || 'Adet',
          quantity: 1,
        },
      ];
    });
    triggerHaptic('select');
  };

  const handleParseText = () => {
    if (!rfqText.trim()) return;
    const parsed = parseQuickTextLines(rfqText, stocks);
    if (parsed.length === 0) return;
    setRfqRows((prev) => [...prev, ...parsed]);
    setRfqText('');
    triggerHaptic('success');
    onToast('success', `${parsed.length} talep satırı eklendi.`);
  };

  const buildTempRfqRecord = (): QuoteRecord => {
    const now = new Date().toISOString();
    return {
      id: 'temp',
      type: 'RFQ',
      customerName: rfqCustomer.trim() || 'Teklif Talebi',
      referenceNo: rfqRef.trim().toUpperCase(),
      documentDate: getTashkentDateString(),
      currency: 'USD',
      totalAmount: 0,
      status: 'DRAFT',
      operatorName: currentOperator,
      notes: rfqNotes.trim(),
      evaluationNote: '',
      fileName: '',
      fileHash: null,
      rejectionReason: null,
      decidedBy: null,
      parseError: null,
      hasAttachment: false,
      convertedSaleId: null,
      linkedSaleId: null,
      lastRemindedAt: null,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
      items: rfqRows.map((r) => ({
        id: r.key,
        quoteId: 'temp',
        stockId: r.stockId,
        code: r.code,
        name: r.name,
        unit: r.unit,
        quantity: r.quantity,
        unitPrice: 0,
        currency: 'USD',
        lineTotal: 0,
      })),
    };
  };

  const handleSaveRfq = async () => {
    if (rfqRows.length === 0) {
      onToast('warning', 'Önce talep listesine en az bir parça ekleyin.');
      return;
    }
    setRfqSaving(true);
    try {
      const res = await api.saveQuote({
        type: 'RFQ',
        customerName: rfqCustomer.trim() || 'Eliar Tedarik Talebi',
        referenceNo: rfqRef.trim().toUpperCase(),
        documentDate: getTashkentDateString(),
        currency: 'USD',
        operatorName: currentOperator,
        notes: rfqNotes.trim(),
        fileName: '',
        decision: 'DRAFT',
        requestId: createRequestId(),
        items: rfqRows.map((r) => ({
          stockId: r.stockId,
          code: r.code.trim().toUpperCase(),
          name: r.name.trim() || r.code.trim().toUpperCase(),
          unit: r.unit || 'Adet',
          quantity: Math.max(1, Math.round(r.quantity)),
          unitPrice: 0,
        })),
      });
      triggerHaptic('success');
      onToast('success', 'Talep (RFQ) Teklif Arşivi’ne kaydedildi.');
      setRfqRows([]);
      setRfqCustomer('');
      setRfqRef('');
      setRfqNotes('');
      setSubTab('archive');
      setArchiveRefresh((v) => v + 1);
      setOpenQuoteId(res.quote.id);
      onArchiveUpdated();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Talep kaydedilemedi.');
    } finally {
      setRfqSaving(false);
    }
  };

  const handleDownloadRfqPdf = async () => {
    if (rfqRows.length === 0 || rfqPdfBusy) return;
    setRfqPdfBusy(true);
    try {
      await downloadRfqPdf(buildTempRfqRecord());
      triggerHaptic('success');
      onToast('success', 'RFQ PDF dosyası indirildi.');
    } catch {
      onToast('error', 'PDF oluşturulamadı.');
    } finally {
      setRfqPdfBusy(false);
    }
  };

  const handleExportRfqExcel = () => {
    if (rfqRows.length === 0) return;
    const wb = XLSX.utils.book_new();
    const data = [
      ['No', 'Ürün Kodu', 'Parça Adı', 'Adet', 'Birim', 'Mevcut Stok'],
      ...rfqRows.map((r, i) => {
        const st = stocks.find((s) => s.id === r.stockId);
        return [i + 1, r.code || '-', r.name, r.quantity, r.unit, st ? st.quantity : 0];
      }),
    ];
    const ws = XLSX.utils.aoa_to_sheet(data);
    ws['!cols'] = [{ wch: 6 }, { wch: 16 }, { wch: 34 }, { wch: 10 }, { wch: 10 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Teklif Talebi');
    const safeRef = (rfqRef.trim() || getTashkentDateString()).replace(/[^A-Za-z0-9_-]/g, '-');
    XLSX.writeFile(wb, `eliar-rfq-${safeRef}.xlsx`);
    triggerHaptic('success');
    onToast('success', 'RFQ Excel dosyası indirildi.');
  };

  return (
    <div className="space-y-2.5 sm:space-y-4">
      {/* Üstte Her Zaman Görünür Hızlı Teklif Yükleme Alanı */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!uploading) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const dropped = e.dataTransfer.files?.[0] ?? null;
          void handleAutoUpload(dropped);
        }}
        className={`panel-card rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 transition-colors ${
          dragOver
            ? 'border-[#0057B8] dark:border-[#2B8CFF] bg-[#0057B8]/5 dark:bg-[#2B8CFF]/10'
            : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {uploading ? 'Teklif okunuyor ve arşive kaydediliyor...' : 'Teklif Yükle (PDF / Görsel)'}
            </p>
            <p className="hidden sm:block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              Dosya seçildiğinde veya sürüklendiğinde otomatik okunur ve Teklif Arşivi’ne eklenir.
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 px-3 h-9 sm:h-10 rounded-lg sm:rounded-xl brand-btn text-xs font-semibold whitespace-nowrap disabled:opacity-60"
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {uploading ? 'Okunuyor' : 'Dosya Seç'}
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => cameraRef.current?.click()}
              aria-label="Kamera ile teklif çek"
              className="w-9 h-9 sm:w-10 sm:h-10 inline-flex items-center justify-center rounded-lg sm:rounded-xl panel-subtle text-slate-700 dark:text-slate-200 disabled:opacity-60"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              e.target.value = '';
              void handleAutoUpload(f);
            }}
          />
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              e.target.value = '';
              void handleAutoUpload(f);
            }}
          />
        </div>

        {!geminiConfigured && (
          <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1.5 flex items-center gap-1">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            Görsel/PDF okuma anahtarı eksik; belgeler arşive yine kaydedilir ve elle düzenlenebilir.
          </p>
        )}

        {uploadError && (
          <p className="text-[11px] text-red-600 dark:text-red-400 mt-1.5">{uploadError}</p>
        )}
      </div>

      {/* Yükleme Sonrası Hızlı Aksiyon Şeridi */}
      {banner && (
        <div className="panel-card rounded-xl p-2.5 sm:p-3 border-[#0057B8]/40 dark:border-[#2B8CFF]/40 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {banner.quote.referenceNo ? `${banner.quote.referenceNo} · ` : ''}
                {banner.quote.customerName}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {banner.quote.items.length} satır ·{' '}
                {banner.quote.status === 'UNREADABLE'
                  ? 'Okunamadı / Kontrol Et'
                  : 'Onay Bekliyor'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 px-1"
            >
              Kapat
            </button>
          </div>

          {banner.duplicateWarning && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {banner.duplicateWarning}
            </p>
          )}
          {banner.parseWarning && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {banner.parseWarning}
            </p>
          )}

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={bannerBusy !== null}
              onClick={() => {
                setSubTab('archive');
                setOpenQuoteId(banner.quote.id);
              }}
              className="h-9 rounded-lg brand-surface text-xs font-semibold"
            >
              İncele
            </button>
            <button
              type="button"
              disabled={bannerBusy !== null}
              onClick={() => void handleBannerDecision('APPROVED')}
              className="h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {bannerBusy === 'APPROVED' ? 'İşleniyor' : 'Onayla'}
            </button>
            <button
              type="button"
              disabled={bannerBusy !== null}
              onClick={() => void handleBannerDecision('REJECTED')}
              className="h-9 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 text-red-600 dark:text-red-400 text-xs font-semibold disabled:opacity-50"
            >
              {bannerBusy === 'REJECTED' ? 'İşleniyor' : 'Reddet'}
            </button>
          </div>
        </div>
      )}

      {/* Sadeleştirilmiş 2 Alt Sekme */}
      <div className="grid grid-cols-2 gap-1 p-1 panel-subtle rounded-xl">
        <button
          type="button"
          onClick={() => {
            setSubTab('rfq');
            triggerHaptic('select');
          }}
          className={`h-8 sm:h-9 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            subTab === 'rfq'
              ? 'brand-btn font-semibold'
              : 'text-slate-600 dark:text-slate-400 font-medium'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          Teklif İste
        </button>
        <button
          type="button"
          onClick={() => {
            setSubTab('archive');
            triggerHaptic('select');
          }}
          className={`h-8 sm:h-9 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            subTab === 'archive'
              ? 'brand-btn font-semibold'
              : 'text-slate-600 dark:text-slate-400 font-medium'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          Teklif Arşivi
        </button>
      </div>

      {subTab === 'archive' ? (
        <QuoteArchivePanel
          stocks={stocks}
          refreshSignal={archiveRefresh}
          openQuoteId={openQuoteId}
          onOpenQuoteHandled={() => setOpenQuoteId(null)}
          onRefreshStocks={onRefreshAll}
          onToast={onToast}
        />
      ) : (
        <div className="space-y-2.5 sm:space-y-4">
          {/* Talep Başlığı + Metinden Ekleme */}
          <div className="panel-card rounded-xl sm:rounded-2xl p-2.5 sm:p-4 space-y-2.5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={rfqCustomer}
                onChange={(e) => setRfqCustomer(e.target.value)}
                placeholder="Müşteri / tesis *"
                className="col-span-2 sm:col-span-1 h-9 px-3 rounded-lg field-input text-xs"
              />
              <input
                type="text"
                value={rfqRef}
                onChange={(e) => setRfqRef(e.target.value.toUpperCase())}
                placeholder="Ref no"
                className="h-9 px-3 rounded-lg field-input text-xs font-mono uppercase"
              />
              <input
                type="text"
                value={rfqNotes}
                onChange={(e) => setRfqNotes(e.target.value)}
                placeholder="Kısa not"
                className="h-9 px-3 rounded-lg field-input text-xs"
              />
            </div>

            <div className="flex gap-1.5">
              <textarea
                rows={2}
                value={rfqText}
                onChange={(e) => setRfqText(e.target.value)}
                placeholder="Parça listesi yapıştır (her satıra bir parça)..."
                className="flex-1 px-3 py-2 rounded-lg field-input text-xs resize-none"
              />
              <button
                type="button"
                onClick={handleParseText}
                disabled={!rfqText.trim()}
                className="px-3 rounded-lg panel-subtle text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 shrink-0"
              >
                Ekle
              </button>
            </div>
          </div>

          {/* Stok / Katalog Hızlı Ekleme */}
          <div className="panel-card rounded-xl sm:rounded-2xl p-2.5 sm:p-4 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Stok veya katalogdan parça ekle..."
                className="w-full h-9 pl-8 pr-3 rounded-lg field-input text-xs"
              />
            </div>

            <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] max-h-48 overflow-y-auto">
              {stockHits.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => addRfqStock(s)}
                  className="w-full py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-[#141F36]/60 px-1 rounded"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {s.name}
                    </p>
                    <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      {s.code} · Stok: {s.quantity} {s.unit}
                    </p>
                  </div>
                  <Plus className="w-4 h-4 text-[#0057B8] dark:text-[#2B8CFF] shrink-0" />
                </button>
              ))}
              {catalogSearching && (
                <p className="py-2 text-[11px] text-slate-500">Katalog aranıyor...</p>
              )}
              {catalogHits.map((c) => (
                <button
                  key={`cat-${c.id}`}
                  type="button"
                  onClick={() => addRfqCatalog(c)}
                  className="w-full py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-[#141F36]/60 px-1 rounded"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {c.name}
                    </p>
                    <p className="text-[10px] font-mono text-[#0057B8] dark:text-[#2B8CFF]">
                      {c.code} · Katalog
                    </p>
                  </div>
                  <Plus className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                </button>
              ))}
            </div>
          </div>

          {/* Hazırlanan Talep Satırları */}
          {rfqRows.length > 0 && (
            <div className="panel-card rounded-xl sm:rounded-2xl p-2.5 sm:p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Talep Listesi ({rfqRows.length})
                </span>
                <button
                  type="button"
                  onClick={() => setRfqRows([])}
                  className="text-[11px] text-red-600 dark:text-red-400 font-medium"
                >
                  Temizle
                </button>
              </div>

              <div className="space-y-1.5">
                {rfqRows.map((row) => {
                  const st = stocks.find((s) => s.id === row.stockId);
                  const enough = st && st.quantity >= row.quantity;
                  const low = st && st.quantity > 0 && st.quantity < row.quantity;
                  return (
                    <div
                      key={row.key}
                      className="p-2 rounded-lg panel-subtle flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) =>
                              setRfqRows((prev) =>
                                prev.map((r) =>
                                  r.key === row.key ? { ...r, name: e.target.value } : r,
                                ),
                              )
                            }
                            className="w-full bg-transparent text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none truncate"
                          />
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono text-[#0057B8] dark:text-[#2B8CFF]">
                              {row.code || '—'}
                            </span>
                            {enough && (
                              <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="w-3 h-3" />
                                Depoda ({st.quantity})
                              </span>
                            )}
                            {low && (
                              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                                <AlertTriangle className="w-3 h-3" />
                                Eksik ({st.quantity})
                              </span>
                            )}
                            {!st && (
                              <span className="inline-flex items-center gap-0.5 text-red-600 dark:text-red-400">
                                <XCircle className="w-3 h-3" />
                                Stokta yok
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <input
                            type="number"
                            min={1}
                            value={row.quantity}
                            onChange={(e) =>
                              setRfqRows((prev) =>
                                prev.map((r) =>
                                  r.key === row.key
                                    ? { ...r, quantity: Math.max(1, Number(e.target.value) || 1) }
                                    : r,
                                ),
                              )
                            }
                            className="w-12 h-8 rounded bg-white dark:bg-[#0D1526] border border-slate-200 dark:border-[#1E2D45] text-center text-xs font-mono tabular-nums"
                          />
                          <select
                            value={row.unit}
                            onChange={(e) =>
                              setRfqRows((prev) =>
                                prev.map((r) =>
                                  r.key === row.key ? { ...r, unit: e.target.value } : r,
                                ),
                              )
                            }
                            aria-label="Birim"
                            className="h-8 px-1 rounded bg-white dark:bg-[#0D1526] border border-slate-200 dark:border-[#1E2D45] text-[11px]"
                          >
                            {STOCK_UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              setRfqRows((prev) => prev.filter((r) => r.key !== row.key))
                            }
                            aria-label="Satırı sil"
                            className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-3 gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={rfqSaving}
                  onClick={() => void handleSaveRfq()}
                  className="h-9 rounded-lg brand-btn text-xs font-semibold disabled:opacity-50"
                >
                  {rfqSaving ? 'Kaydediliyor' : 'Arşive Kaydet'}
                </button>
                <button
                  type="button"
                  disabled={rfqPdfBusy}
                  onClick={() => void handleDownloadRfqPdf()}
                  className="h-9 rounded-lg brand-surface text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={handleExportRfqExcel}
                  className="h-9 rounded-lg panel-subtle text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
