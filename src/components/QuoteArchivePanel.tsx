import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Modal } from './Modal.tsx';
import { EmptyState } from './EmptyState.tsx';
import { api } from '../lib/api.ts';
import { findBestStockMatchForUi } from '../lib/stockMatcher.ts';
import { downloadRfqPdf } from '../lib/pdfReport.ts';
import {
  CURRENCIES,
  STOCK_UNITS,
  createRequestId,
  formatMoney,
  type ApproveStockHandling,
  type Currency,
  type QuoteAttachmentRecord,
  type QuoteRecord,
  type SaleRecord,
  type StockItem,
} from '../lib/types.ts';
import { formatTashkentDate, formatTashkentDateTime } from '../lib/timezone.ts';
import { triggerHaptic } from '../lib/telegram.ts';

interface QuoteArchivePanelProps {
  stocks: StockItem[];
  refreshSignal?: number;
  openQuoteId?: string | null;
  onOpenQuoteHandled?: () => void;
  onRefreshStocks: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'warning', text: string) => void;
}

type ArchiveFilter = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'RFQ';

interface EditableItem {
  key: string;
  stockId: string | null;
  code: string;
  name: string;
  unit: string;
  quantity: number;
  unitPrice: number;
}

function isPendingLike(q: QuoteRecord): boolean {
  return q.type !== 'RFQ' && (q.status === 'PENDING' || q.status === 'UNREADABLE');
}

function statusBadgeMeta(q: QuoteRecord): { label: string; cls: string } {
  if (q.status === 'APPROVED') {
    return {
      label: 'Onaylandı',
      cls: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30',
    };
  }
  if (q.status === 'REJECTED') {
    return {
      label: 'Reddedildi',
      cls: 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 border-red-200 dark:border-red-500/30',
    };
  }
  if (q.status === 'UNREADABLE') {
    return {
      label: 'Okunamadı / Kontrol Et',
      cls: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40',
    };
  }
  if (q.type === 'RFQ') {
    const map: Record<string, string> = {
      DRAFT: 'Taslak',
      SENT_TELEGRAM: "Telegram'a Gönderildi",
      SENT_ELIAR: "Eliar'a İletildi",
      REPLIED: 'Yanıt Geldi',
      CANCELLED: 'İptal',
    };
    return {
      label: map[q.status] || 'Talep (RFQ)',
      cls: 'bg-[#0057B8]/10 dark:bg-[#2B8CFF]/15 text-[#0057B8] dark:text-[#2B8CFF] border-[#0057B8]/25 dark:border-[#2B8CFF]/30',
    };
  }
  return {
    label: 'Onay Bekliyor',
    cls: 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30',
  };
}

export function QuoteArchivePanel({
  stocks,
  refreshSignal = 0,
  openQuoteId = null,
  onOpenQuoteHandled,
  onRefreshStocks,
  onToast,
}: QuoteArchivePanelProps) {
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ArchiveFilter>('ALL');
  const [query, setQuery] = useState('');

  // Detail modal
  const [selectedQuote, setSelectedQuote] = useState<QuoteRecord | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editCustomer, setEditCustomer] = useState('');
  const [editRef, setEditRef] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCurrency, setEditCurrency] = useState<Currency>('USD');
  const [editNotes, setEditNotes] = useState('');
  const [editEvalNote, setEditEvalNote] = useState('');
  const [editItems, setEditItems] = useState<EditableItem[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [reparsingId, setReparsingId] = useState<string | null>(null);

  // Attachment preview
  const [attachmentModalOpen, setAttachmentModalOpen] = useState(false);
  const [attachmentLoading, setAttachmentLoading] = useState(false);
  const [attachmentData, setAttachmentData] = useState<QuoteAttachmentRecord | null>(null);
  const [attachmentObjectUrl, setAttachmentObjectUrl] = useState<string | null>(null);

  // Approve modal
  const [approveTarget, setApproveTarget] = useState<QuoteRecord | null>(null);
  const [approveBusy, setApproveBusy] = useState(false);

  // Reject modal
  const [rejectTarget, setRejectTarget] = useState<QuoteRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectBusy, setRejectBusy] = useState(false);

  // Delete double-confirm modal
  const [deleteTarget, setDeleteTarget] = useState<QuoteRecord | null>(null);
  const [deleteStepTwo, setDeleteStepTwo] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Reopen busy
  const [reopenBusyId, setReopenBusyId] = useState<string | null>(null);

  // Linked sale modal
  const [linkedSale, setLinkedSale] = useState<SaleRecord | null>(null);
  const [saleLoading, setSaleLoading] = useState(false);
  const [saleReturnBusy, setSaleReturnBusy] = useState(false);

  const loadQuotes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getQuotes();
      setQuotes(res.quotes);
      setSelectedQuote((prev) =>
        prev ? (res.quotes.find((item) => item.id === prev.id) ?? null) : null,
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Teklif arşivi yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadQuotes();
  }, [loadQuotes, refreshSignal]);

  // Trigger detail modal externally (e.g. after auto-upload "İncele" button)
  useEffect(() => {
    if (!openQuoteId) return;
    const found = quotes.find((q) => q.id === openQuoteId);
    if (found) {
      openDetail(found);
      onOpenQuoteHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openQuoteId, quotes]);

  // Cleanup blob URL when preview closes
  useEffect(() => {
    return () => {
      if (attachmentObjectUrl) URL.revokeObjectURL(attachmentObjectUrl);
    };
  }, [attachmentObjectUrl]);

  const counts = useMemo(() => {
    const pending = quotes.filter((q) => isPendingLike(q)).length;
    const approved = quotes.filter((q) => q.status === 'APPROVED').length;
    const rejected = quotes.filter((q) => q.status === 'REJECTED').length;
    const rfq = quotes.filter((q) => q.type === 'RFQ').length;
    return { all: quotes.length, pending, approved, rejected, rfq };
  }, [quotes]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return quotes.filter((item) => {
      if (filter === 'PENDING' && !isPendingLike(item)) return false;
      if (filter === 'APPROVED' && item.status !== 'APPROVED') return false;
      if (filter === 'REJECTED' && item.status !== 'REJECTED') return false;
      if (filter === 'RFQ' && item.type !== 'RFQ') return false;
      if (!q) return true;
      return (
        item.customerName.toLowerCase().includes(q) ||
        item.referenceNo.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q) ||
        item.evaluationNote.toLowerCase().includes(q) ||
        (item.rejectionReason || '').toLowerCase().includes(q) ||
        item.items.some(
          (i) => i.code.toLowerCase().includes(q) || i.name.toLowerCase().includes(q),
        )
      );
    });
  }, [quotes, filter, query]);

  const openDetail = (q: QuoteRecord) => {
    setSelectedQuote(q);
    setEditMode(false);
    setEditCustomer(q.customerName);
    setEditRef(q.referenceNo);
    setEditDate(q.documentDate);
    setEditCurrency(q.currency);
    setEditNotes(q.notes);
    setEditEvalNote(q.evaluationNote);
    setEditItems(
      q.items.map((i) => ({
        key: i.id || createRequestId(),
        stockId: i.stockId,
        code: i.code,
        name: i.name,
        unit: i.unit || 'Adet',
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      })),
    );
  };

  const replaceQuoteLocal = (updated: QuoteRecord) => {
    setQuotes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setSelectedQuote((prev) => (prev?.id === updated.id ? updated : prev));
  };

  const handleOpenAttachment = async (quoteId: string) => {
    setAttachmentModalOpen(true);
    setAttachmentLoading(true);
    setAttachmentData(null);
    if (attachmentObjectUrl) {
      URL.revokeObjectURL(attachmentObjectUrl);
      setAttachmentObjectUrl(null);
    }
    try {
      const res = await api.getQuoteAttachment(quoteId);
      setAttachmentData(res.attachment);
      const bin = atob(res.attachment.fileDataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: res.attachment.mimeType });
      setAttachmentObjectUrl(URL.createObjectURL(blob));
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Orijinal belge açılamadı.');
      setAttachmentModalOpen(false);
    } finally {
      setAttachmentLoading(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!selectedQuote) return;
    if (!editCustomer.trim()) {
      onToast('warning', 'Müşteri / fabrika adı zorunludur.');
      return;
    }
    if (editItems.length === 0) {
      onToast('warning', 'En az bir parça satırı olmalıdır.');
      return;
    }
    setSavingEdit(true);
    try {
      const res = await api.updateQuote(selectedQuote.id, {
        customerName: editCustomer.trim(),
        referenceNo: editRef.trim().toUpperCase(),
        documentDate: editDate,
        currency: editCurrency,
        notes: editNotes.trim(),
        evaluationNote: editEvalNote.trim(),
        items: editItems.map((i) => ({
          stockId: i.stockId,
          code: i.code.trim().toUpperCase(),
          name: i.name.trim() || i.code.trim().toUpperCase() || 'Parça',
          unit: i.unit || 'Adet',
          quantity: Math.max(1, Math.round(i.quantity)),
          unitPrice: Math.max(0, Number(i.unitPrice) || 0),
        })),
      });
      replaceQuoteLocal(res.quote);
      setEditMode(false);
      triggerHaptic('success');
      onToast('success', 'Teklif bilgileri güncellendi.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Değişiklikler kaydedilemedi.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleReparse = async (q: QuoteRecord) => {
    setReparsingId(q.id);
    try {
      const res = await api.reparseQuote(q.id, createRequestId());
      replaceQuoteLocal(res.quote);
      openDetail(res.quote);
      triggerHaptic(res.parseWarning ? 'warning' : 'success');
      onToast(
        res.parseWarning ? 'warning' : 'success',
        res.parseWarning || 'Belge yeniden okundu ve güncellendi.',
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Belge yeniden okunamadı.');
    } finally {
      setReparsingId(null);
    }
  };

  const computeStockStatus = (q: QuoteRecord) => {
    let missingCount = 0;
    let insufficientCount = 0;
    const rows = q.items.map((item) => {
      const match =
        (item.stockId ? stocks.find((s) => s.id === item.stockId) : undefined) ??
        findBestStockMatchForUi(stocks, item.code, item.name)?.stock;
      if (!match) {
        missingCount += 1;
        return { item, match: null, state: 'missing' as const };
      }
      if (match.quantity === 0) {
        insufficientCount += 1;
        return { item, match, state: 'zero' as const };
      }
      if (match.quantity < item.quantity) {
        insufficientCount += 1;
        return { item, match, state: 'low' as const };
      }
      return { item, match, state: 'ok' as const };
    });
    return {
      rows,
      missingCount,
      insufficientCount,
      hasShortage: missingCount > 0 || insufficientCount > 0,
    };
  };

  const handleApproveConfirm = async (handling: ApproveStockHandling) => {
    if (!approveTarget) return;
    setApproveBusy(true);
    try {
      const res = await api.decideQuote(
        approveTarget.id,
        'APPROVED',
        createRequestId(),
        approveTarget.evaluationNote,
        { stockHandling: handling },
      );
      replaceQuoteLocal(res.quote);
      setApproveTarget(null);
      await onRefreshStocks();
      triggerHaptic('success');
      const sum = res.shortageSummary;
      const suffix =
        sum && (sum.skippedCount > 0 || sum.partialCount > 0)
          ? ` (${sum.deductedCount} tam düşüldü, ${sum.partialCount} kısmi, ${sum.skippedCount} atlandı)`
          : '';
      onToast('success', `Teklif onaylandı ve satış kaydı oluşturuldu.${suffix}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Teklif onaylanamadı.');
    } finally {
      setApproveBusy(false);
    }
  };

  const handleRejectConfirm = async () => {
    if (!rejectTarget) return;
    setRejectBusy(true);
    try {
      const res = await api.decideQuote(
        rejectTarget.id,
        'REJECTED',
        createRequestId(),
        rejectTarget.evaluationNote,
        { rejectionReason: rejectReason.trim() },
      );
      replaceQuoteLocal(res.quote);
      setRejectTarget(null);
      setRejectReason('');
      triggerHaptic('warning');
      onToast('success', 'Teklif reddedildi ve arşivde kalmaya devam ediyor.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Teklif reddedilemedi.');
    } finally {
      setRejectBusy(false);
    }
  };

  const handleReopenToPending = async (q: QuoteRecord) => {
    setReopenBusyId(q.id);
    try {
      const res = await api.decideQuote(q.id, 'PENDING', createRequestId());
      replaceQuoteLocal(res.quote);
      triggerHaptic('success');
      onToast('success', 'Teklif tekrar Onay Bekliyor durumuna alındı.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Durum değiştirilemedi.');
    } finally {
      setReopenBusyId(null);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    if (!deleteStepTwo) {
      setDeleteStepTwo(true);
      return;
    }
    setDeleteBusy(true);
    try {
      await api.deleteQuote(deleteTarget.id);
      setQuotes((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      if (selectedQuote?.id === deleteTarget.id) setSelectedQuote(null);
      setDeleteTarget(null);
      setDeleteStepTwo(false);
      triggerHaptic('warning');
      onToast('success', 'Kayıt arşivden silindi.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Kayıt silinemedi.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleOpenLinkedSale = async (saleId: string) => {
    setSaleLoading(true);
    try {
      const res = await api.getSaleById(saleId);
      setLinkedSale(res.sale);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bağlı satış kaydı alınamadı.');
    } finally {
      setSaleLoading(false);
    }
  };

  const handleReturnSaleToStock = async (sale: SaleRecord) => {
    setSaleReturnBusy(true);
    try {
      await api.deleteSale(sale.id, true);
      setLinkedSale(null);
      await onRefreshStocks();
      await loadQuotes();
      triggerHaptic('success');
      onToast('success', 'Satış iptal edildi ve adetler stoka iade edildi.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'İade işlemi başarısız.');
    } finally {
      setSaleReturnBusy(false);
    }
  };

  const approveCheck = approveTarget ? computeStockStatus(approveTarget) : null;

  return (
    <div className="space-y-4">
      {/* Filtre Çipleri + Arama */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full">
          {(
            [
              ['ALL', 'Tümü', counts.all],
              ['PENDING', 'Onay Bekliyor', counts.pending],
              ['APPROVED', 'Onaylandı', counts.approved],
              ['REJECTED', 'Reddedildi', counts.rejected],
              ['RFQ', 'Talepler (RFQ)', counts.rfq],
            ] as const
          ).map(([key, label, count]) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setFilter(key);
                  triggerHaptic('select');
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  active
                    ? 'brand-btn border-transparent'
                    : 'panel-card text-slate-600 dark:text-slate-300 hover:border-[#0057B8]/40 dark:hover:border-[#2B8CFF]/40'
                }`}
              >
                {label}
                <span
                  className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded-md ${
                    active
                      ? 'bg-white/20 text-white'
                      : key === 'PENDING' && count > 0
                        ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-100 dark:bg-[#141F36] text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Müşteri, teklif no, dosya adı, parça kodu veya adı ara..."
            className="w-full pl-10 pr-4 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
          />
        </div>
      </div>

      {/* Liste */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="panel-card rounded-2xl h-28 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Archive}
          title="Arşivde eşleşen kayıt yok"
          description="Yukarıdan PDF veya görsel teklif yüklediğinizde otomatik okunup Onay Bekliyor olarak burada kalıcı şekilde listelenir."
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((q) => {
            const badge = statusBadgeMeta(q);
            const totalQty = q.items.reduce((sum, i) => sum + i.quantity, 0);
            const canDecide = isPendingLike(q);
            return (
              <div
                key={q.id}
                className="panel-card hover:border-[#0057B8]/40 dark:hover:border-[#2B8CFF]/40 rounded-2xl p-4 sm:p-5 transition-colors space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => openDetail(q)}
                    className="min-w-0 flex-1 text-left space-y-1 group"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <span className="font-mono text-xs font-semibold text-[#0057B8] dark:text-[#2B8CFF]">
                        {q.referenceNo || q.fileName || 'Belge'}
                      </span>
                    </div>
                    <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#0057B8] dark:group-hover:text-[#2B8CFF] truncate transition-colors">
                      {q.customerName}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {formatTashkentDate(q.documentDate)} · {q.items.length} Satır ({totalQty} Adet)
                      {q.decidedBy && q.decidedAt
                        ? ` · ${q.decidedBy} • ${formatTashkentDateTime(q.decidedAt)}`
                        : ` · ${q.operatorName}`}
                    </p>
                    {q.status === 'REJECTED' && q.rejectionReason && (
                      <p className="text-xs text-red-600 dark:text-red-400 truncate">
                        Red sebebi: {q.rejectionReason}
                      </p>
                    )}
                    {q.status === 'UNREADABLE' && q.parseError && (
                      <p className="text-xs text-amber-700 dark:text-amber-300 truncate">
                        {q.parseError}
                      </p>
                    )}
                  </button>

                  <div className="text-right shrink-0">
                    {q.totalAmount > 0 ? (
                      <p className="text-base font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatMoney(q.totalAmount, q.currency)}
                      </p>
                    ) : (
                      <p className="text-sm font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                        {totalQty} Adet
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {q.hasAttachment ? 'Ekli Belge' : q.type === 'RFQ' ? 'RFQ' : 'Kayıt'}
                    </p>
                  </div>
                </div>

                {/* Hızlı Aksiyon Şeridi */}
                <div className="flex items-center justify-between gap-2 flex-wrap pt-2.5 border-t border-slate-200 dark:border-[#1E2D45]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => openDetail(q)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl panel-subtle text-slate-800 dark:text-slate-100 text-xs font-semibold"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      İncele
                    </button>
                    {q.hasAttachment && (
                      <button
                        type="button"
                        onClick={() => void handleOpenAttachment(q.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl brand-surface text-xs font-semibold"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Belgeyi Gör
                      </button>
                    )}
                    {q.type === 'RFQ' && (
                      <button
                        type="button"
                        onClick={() => void downloadRfqPdf(q)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl brand-surface text-xs font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" />
                        PDF İndir
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {canDecide && (
                      <>
                        <button
                          type="button"
                          onClick={() => setApproveTarget(q)}
                          className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Onayla
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectTarget(q);
                            setRejectReason('');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-xl bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 border border-red-200 dark:border-red-500/35 text-red-600 dark:text-red-400 text-xs font-semibold"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reddet
                        </button>
                      </>
                    )}
                    {q.status === 'REJECTED' && (
                      <button
                        type="button"
                        disabled={reopenBusyId === q.id}
                        onClick={() => void handleReopenToPending(q)}
                        className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-xl panel-subtle text-slate-800 dark:text-slate-100 text-xs font-semibold disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Bekliyora Al
                      </button>
                    )}
                    {q.status === 'APPROVED' && q.linkedSaleId && (
                      <button
                        type="button"
                        disabled={saleLoading}
                        onClick={() => void handleOpenLinkedSale(q.linkedSaleId!)}
                        className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-semibold"
                      >
                        Satış Kaydını Gör
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detay Modalı */}
      <Modal
        open={Boolean(selectedQuote)}
        onClose={() => {
          setSelectedQuote(null);
          setEditMode(false);
        }}
        title={selectedQuote?.customerName || 'Teklif Detayı'}
        subtitle={
          selectedQuote
            ? `${selectedQuote.referenceNo || selectedQuote.fileName || 'Belge'} · ${formatTashkentDate(selectedQuote.documentDate)}`
            : ''
        }
        maxWidthClass="max-w-3xl"
        footer={
          selectedQuote && (
            <div className="flex items-center justify-between gap-2 w-full flex-wrap">
              <div className="flex items-center gap-2">
                {selectedQuote.status !== 'APPROVED' && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteTarget(selectedQuote);
                      setDeleteStepTwo(false);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 min-h-[42px] rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-semibold"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Arşivden Sil
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {selectedQuote.hasAttachment && (
                  <button
                    type="button"
                    onClick={() => void handleOpenAttachment(selectedQuote.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-xl brand-surface text-xs font-semibold"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Belgeyi Gör
                  </button>
                )}
                {isPendingLike(selectedQuote) && selectedQuote.hasAttachment && (
                  <button
                    type="button"
                    disabled={reparsingId === selectedQuote.id}
                    onClick={() => void handleReparse(selectedQuote)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-xl panel-subtle text-slate-800 dark:text-slate-100 text-xs font-semibold disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${reparsingId === selectedQuote.id ? 'animate-spin' : ''}`}
                    />
                    Tekrar Oku
                  </button>
                )}
                {editMode ? (
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => void handleSaveEdit()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] rounded-xl brand-btn text-xs font-semibold disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingEdit ? 'Kaydediliyor...' : 'Kaydet'}
                  </button>
                ) : isPendingLike(selectedQuote) ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditMode(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-xl panel-subtle text-slate-800 dark:text-slate-100 text-xs font-semibold"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Düzenle
                    </button>
                    <button
                      type="button"
                      onClick={() => setApproveTarget(selectedQuote)}
                      className="px-4 py-2 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                    >
                      Onayla
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTarget(selectedQuote);
                        setRejectReason('');
                      }}
                      className="px-4 py-2 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                    >
                      Reddet
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSelectedQuote(null)}
                    className="px-4 py-2 min-h-[42px] rounded-xl brand-btn text-xs font-semibold"
                  >
                    Kapat
                  </button>
                )}
              </div>
            </div>
          )
        }
      >
        {selectedQuote && (
          <div className="space-y-4">
            {/* Durum / Karar özeti */}
            <div className="flex items-center justify-between gap-2 flex-wrap p-3 rounded-xl panel-subtle text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md border font-semibold ${statusBadgeMeta(selectedQuote).cls}`}
                >
                  {statusBadgeMeta(selectedQuote).label}
                </span>
                {selectedQuote.decidedBy && selectedQuote.decidedAt && (
                  <span className="text-slate-600 dark:text-slate-300">
                    {selectedQuote.decidedBy} • {formatTashkentDateTime(selectedQuote.decidedAt)}
                  </span>
                )}
              </div>
              {selectedQuote.totalAmount > 0 && (
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                  Toplam: {formatMoney(selectedQuote.totalAmount, selectedQuote.currency)}
                </span>
              )}
            </div>

            {selectedQuote.parseError && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/35 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{selectedQuote.parseError}</span>
              </div>
            )}

            {selectedQuote.status === 'REJECTED' && selectedQuote.rejectionReason && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300">
                <strong>Red Sebebi:</strong> {selectedQuote.rejectionReason}
              </div>
            )}

            {editMode ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                      Müşteri / Fabrika Adı *
                    </label>
                    <input
                      type="text"
                      value={editCustomer}
                      onChange={(e) => setEditCustomer(e.target.value)}
                      className="w-full px-3 py-2 min-h-[42px] rounded-xl field-input text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                      Referans No
                    </label>
                    <input
                      type="text"
                      value={editRef}
                      onChange={(e) => setEditRef(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 min-h-[42px] rounded-xl field-input text-sm font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                      Tarih
                    </label>
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="w-full px-3 py-2 min-h-[42px] rounded-xl field-input text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                      Para Birimi
                    </label>
                    <select
                      value={editCurrency}
                      onChange={(e) => setEditCurrency(e.target.value as Currency)}
                      className="w-full px-3 py-2 min-h-[42px] rounded-xl field-input text-sm"
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                      Değerlendirme Notu
                    </label>
                    <input
                      type="text"
                      value={editEvalNote}
                      onChange={(e) => setEditEvalNote(e.target.value)}
                      className="w-full px-3 py-2 min-h-[42px] rounded-xl field-input text-sm"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Parça Satırları
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        setEditItems((prev) => [
                          ...prev,
                          {
                            key: createRequestId(),
                            stockId: null,
                            code: '',
                            name: '',
                            unit: 'Adet',
                            quantity: 1,
                            unitPrice: 0,
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg brand-surface text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Satır Ekle
                    </button>
                  </div>

                  <div className="space-y-2">
                    {editItems.map((row) => (
                      <div
                        key={row.key}
                        className="p-2.5 rounded-xl panel-subtle grid grid-cols-2 sm:grid-cols-12 gap-2 items-center"
                      >
                        <input
                          type="text"
                          value={row.code}
                          placeholder="Kod"
                          onChange={(e) => {
                            const val = e.target.value.toUpperCase();
                            const match = findBestStockMatchForUi(stocks, val, row.name);
                            setEditItems((prev) =>
                              prev.map((i) =>
                                i.key === row.key
                                  ? { ...i, code: val, stockId: match?.stock.id ?? i.stockId }
                                  : i,
                              ),
                            );
                          }}
                          className="col-span-1 sm:col-span-2 px-2.5 py-1.5 rounded-lg field-input text-xs font-mono uppercase"
                        />
                        <input
                          type="text"
                          value={row.name}
                          placeholder="Parça adı"
                          onChange={(e) => {
                            const val = e.target.value;
                            const match = findBestStockMatchForUi(stocks, row.code, val);
                            setEditItems((prev) =>
                              prev.map((i) =>
                                i.key === row.key
                                  ? { ...i, name: val, stockId: match?.stock.id ?? i.stockId }
                                  : i,
                              ),
                            );
                          }}
                          className="col-span-1 sm:col-span-4 px-2.5 py-1.5 rounded-lg field-input text-xs"
                        />
                        <input
                          type="number"
                          min="1"
                          value={row.quantity}
                          onChange={(e) =>
                            setEditItems((prev) =>
                              prev.map((i) =>
                                i.key === row.key
                                  ? { ...i, quantity: Math.max(1, Number(e.target.value) || 1) }
                                  : i,
                              ),
                            )
                          }
                          className="sm:col-span-2 px-2.5 py-1.5 rounded-lg field-input text-xs font-mono text-right"
                        />
                        <select
                          value={row.unit}
                          onChange={(e) =>
                            setEditItems((prev) =>
                              prev.map((i) =>
                                i.key === row.key ? { ...i, unit: e.target.value } : i,
                              ),
                            )
                          }
                          className="sm:col-span-1 px-1.5 py-1.5 rounded-lg field-input text-xs"
                        >
                          {STOCK_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.unitPrice}
                          onChange={(e) =>
                            setEditItems((prev) =>
                              prev.map((i) =>
                                i.key === row.key
                                  ? { ...i, unitPrice: Math.max(0, Number(e.target.value) || 0) }
                                  : i,
                              ),
                            )
                          }
                          className="sm:col-span-2 px-2.5 py-1.5 rounded-lg field-input text-xs font-mono text-right"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setEditItems((prev) => prev.filter((i) => i.key !== row.key))
                          }
                          className="sm:col-span-1 p-1.5 text-slate-400 hover:text-red-500 flex justify-center"
                          aria-label="Satırı sil"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Canlı stok eşleştirme tablosu */}
                <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] border border-slate-200 dark:border-[#1E2D45] rounded-xl overflow-hidden">
                  {computeStockStatus(selectedQuote).rows.map(({ item, match, state }) => (
                    <div
                      key={item.id}
                      className="px-3.5 py-3 bg-white dark:bg-[#0D1526] flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {item.name}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                          {item.code || '—'} ·{' '}
                          {state === 'ok' && (
                            <span className="text-emerald-600 dark:text-emerald-400 font-sans font-semibold">
                              Stokta Yeterli ({match?.quantity})
                            </span>
                          )}
                          {state === 'low' && (
                            <span className="text-amber-600 dark:text-amber-400 font-sans font-semibold">
                              Yetersiz ({match?.quantity} mevcut)
                            </span>
                          )}
                          {(state === 'zero' || state === 'missing') && (
                            <span className="text-red-600 dark:text-red-400 font-sans font-semibold">
                              {state === 'zero' ? 'Stokta Yok (0)' : 'Stokta Tanımsız'}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {item.quantity} {item.unit || 'Adet'}
                        </p>
                        {item.unitPrice > 0 && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatMoney(item.unitPrice, selectedQuote.currency)}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                  {selectedQuote.items.length === 0 && (
                    <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      Okunan ürün satırı bulunmuyor. Düzenle ile ekleyebilir veya Tekrar Oku
                      diyebilirsiniz.
                    </div>
                  )}
                </div>

                {selectedQuote.evaluationNote && (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    <strong>Not:</strong> {selectedQuote.evaluationNote}
                  </p>
                )}

                {selectedQuote.status === 'APPROVED' && selectedQuote.linkedSaleId && (
                  <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs">
                    <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                      Bu teklif onaylandığı için tekrar açılamaz. İade gerekirse satış kaydını açın.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleOpenLinkedSale(selectedQuote.linkedSaleId!)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold shrink-0"
                    >
                      Satış Kaydı
                    </button>
                  </div>
                )}

                {selectedQuote.status === 'REJECTED' && (
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      disabled={reopenBusyId === selectedQuote.id}
                      onClick={() => void handleReopenToPending(selectedQuote)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] rounded-xl panel-subtle text-slate-800 dark:text-slate-100 text-xs font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Tekrar Onay Bekliyora Al
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Belge Önizleme Modalı */}
      <Modal
        open={attachmentModalOpen}
        onClose={() => {
          setAttachmentModalOpen(false);
          if (attachmentObjectUrl) {
            URL.revokeObjectURL(attachmentObjectUrl);
            setAttachmentObjectUrl(null);
          }
        }}
        title={attachmentData?.fileName || 'Orijinal Teklif Belgesi'}
        maxWidthClass="max-w-4xl"
        footer={
          attachmentObjectUrl && attachmentData ? (
            <a
              href={attachmentObjectUrl}
              download={attachmentData.fileName}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] rounded-xl brand-btn text-xs font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              Belgeyi İndir
            </a>
          ) : undefined
        }
      >
        {attachmentLoading ? (
          <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
            Belge yükleniyor...
          </div>
        ) : attachmentData && attachmentObjectUrl ? (
          attachmentData.mimeType === 'application/pdf' ? (
            <iframe
              src={attachmentObjectUrl}
              title={attachmentData.fileName}
              className="w-full h-[65vh] rounded-xl border border-slate-200 dark:border-[#1E2D45] bg-white"
            />
          ) : attachmentData.mimeType.startsWith('image/') ? (
            <img
              src={attachmentObjectUrl}
              alt={attachmentData.fileName}
              className="max-h-[70vh] w-auto mx-auto rounded-xl border border-slate-200 dark:border-[#1E2D45]"
            />
          ) : (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
              <FileText className="w-10 h-10 mx-auto text-[#0057B8] dark:text-[#2B8CFF]" />
              <p>Bu dosya türü doğrudan önizlenemiyor. İndirme butonunu kullanabilirsiniz.</p>
            </div>
          )
        ) : null}
      </Modal>

      {/* Onay Modalı (Stok Eksikse Seçenekli) */}
      <Modal
        open={Boolean(approveTarget)}
        onClose={() => !approveBusy && setApproveTarget(null)}
        title="Teklifi Onayla"
        subtitle={approveTarget?.customerName}
        maxWidthClass="max-w-lg"
        footer={
          approveTarget && (
            <div className="flex items-center justify-end gap-2 flex-wrap w-full">
              <button
                type="button"
                disabled={approveBusy}
                onClick={() => setApproveTarget(null)}
                className="px-4 py-2 min-h-[42px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-xs font-semibold"
              >
                Vazgeç
              </button>
              {approveCheck?.hasShortage ? (
                <>
                  <button
                    type="button"
                    disabled={approveBusy}
                    onClick={() => void handleApproveConfirm('sale_only')}
                    className="px-3.5 py-2 min-h-[42px] rounded-xl panel-card border-[#0057B8]/40 text-[#0057B8] dark:text-[#2B8CFF] text-xs font-semibold disabled:opacity-50"
                  >
                    Stok Düşmeden Satışa Yaz
                  </button>
                  <button
                    type="button"
                    disabled={approveBusy}
                    onClick={() => void handleApproveConfirm('deduct_available')}
                    className="px-4 py-2 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {approveBusy ? 'İşleniyor...' : 'Stokta Olanları Düş ve Onayla'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={approveBusy}
                  onClick={() => void handleApproveConfirm('strict')}
                  className="px-5 py-2 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {approveBusy ? 'Onaylanıyor...' : 'Onayla ve Stoktan Düş'}
                </button>
              )}
            </div>
          )
        }
      >
        {approveTarget && approveCheck && (
          <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <p>
              Bu teklif <strong className="text-emerald-600 dark:text-emerald-400">Onaylandı</strong>{' '}
              olarak işaretlenecek, satış kaydı oluşturulacak ve stoktaki eşleşen parçalar
              düşülecektir.
            </p>
            {approveCheck.hasShortage && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/35 text-amber-800 dark:text-amber-200 space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Eksik veya tanımsız stok tespit edildi
                </p>
                <p>
                  {approveCheck.missingCount} tanımsız, {approveCheck.insufficientCount} yetersiz/0
                  stoklu satır var. Sadece stokta bulunanları düşebilir veya eksikleri 0 bırakarak
                  satış kaydı olarak onaylayabilirsiniz.
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Red Modalı */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => !rejectBusy && setRejectTarget(null)}
        title="Teklifi Reddet"
        subtitle={rejectTarget?.customerName}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={rejectBusy}
              onClick={() => setRejectTarget(null)}
              className="px-4 py-2 min-h-[42px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-xs font-semibold"
            >
              Vazgeç
            </button>
            <button
              type="button"
              disabled={rejectBusy}
              onClick={() => void handleRejectConfirm()}
              className="px-5 py-2 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {rejectBusy ? 'Kaydediliyor...' : 'Reddet'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Stok ve satış kayıtlarına dokunulmaz. Teklif <strong>Reddedildi</strong> rozetiyle
            arşivde görünür kalır.
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Red Sebebi (İsteğe bağlı)
            </label>
            <input
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Fiyat yüksek, vazgeçildi vb."
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm"
            />
          </div>
        </div>
      </Modal>

      {/* Çift Onaylı Arşivden Sil Modalı */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        title={deleteStepTwo ? 'Son Onay: Kalıcı Sil' : 'Arşivden Sil'}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={() => {
                setDeleteTarget(null);
                setDeleteStepTwo(false);
              }}
              className="px-4 py-2 min-h-[42px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-xs font-semibold"
            >
              Vazgeç
            </button>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={() => void handleDeleteConfirm()}
              className="px-5 py-2 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {deleteBusy
                ? 'Siliniyor...'
                : deleteStepTwo
                  ? 'Evet, Kalıcı Olarak Sil'
                  : 'Devam Et'}
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          {deleteStepTwo
            ? 'Bu işlem geri alınamaz. Teklif kaydı ve ekli belgesi veritabanından kalıcı olarak silinecektir.'
            : `"${deleteTarget?.customerName}" kaydı ve varsa ekli belgesi arşivden silinecektir. Devam etmek istiyor musunuz?`}
        </p>
      </Modal>

      {/* Bağlı Satış Kaydı Modalı */}
      <Modal
        open={Boolean(linkedSale)}
        onClose={() => !saleReturnBusy && setLinkedSale(null)}
        title="Bağlı Satış Kaydı"
        subtitle={
          linkedSale
            ? `${linkedSale.customerName} · ${formatTashkentDate(linkedSale.saleDate)}`
            : ''
        }
        maxWidthClass="max-w-lg"
        footer={
          linkedSale && (
            <div className="flex items-center justify-between gap-2 w-full">
              <button
                type="button"
                disabled={saleReturnBusy}
                onClick={() => void handleReturnSaleToStock(linkedSale)}
                className="px-3.5 py-2 min-h-[42px] rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-semibold disabled:opacity-50"
              >
                {saleReturnBusy ? 'İade Ediliyor...' : 'Stoğa İade Et ve İptal Et'}
              </button>
              <button
                type="button"
                onClick={() => setLinkedSale(null)}
                className="px-4 py-2 min-h-[42px] rounded-xl brand-btn text-xs font-semibold"
              >
                Kapat
              </button>
            </div>
          )
        }
      >
        {linkedSale && (
          <div className="space-y-3 text-xs">
            <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] border border-slate-200 dark:border-[#1E2D45] rounded-xl overflow-hidden">
              {linkedSale.items.map((item) => (
                <div
                  key={item.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white dark:bg-[#0D1526]"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      {item.stockName}
                    </p>
                    <p className="font-mono text-[11px] text-[#0057B8] dark:text-[#2B8CFF]">
                      {item.stockCode}
                    </p>
                  </div>
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                    {item.quantity} {item.unit}
                  </span>
                </div>
              ))}
            </div>
            {linkedSale.notes && (
              <p className="text-slate-500 dark:text-slate-400">{linkedSale.notes}</p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
