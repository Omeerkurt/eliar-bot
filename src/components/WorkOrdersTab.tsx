import { useEffect, useMemo, useState } from 'react';
import {
  Zap,
  Plus,
  ThumbsUp,
  SearchCode,
  CheckCircle2,
  Trash2,
  AlertTriangle,
  Pencil,
} from 'lucide-react';
import { Modal } from './Modal.tsx';
import { EmptyState } from './EmptyState.tsx';
import { api } from '../lib/api.ts';
import {
  TASK_REQUEST_TYPES,
  WORK_ORDER_PRIORITIES,
  createRequestId,
  type OperatorName,
  type StockItem,
  type TaskDirection,
  type TaskRequestType,
  type WorkOrderPriority,
  type WorkOrderRecord,
} from '../lib/types.ts';
import {
  formatDurationSeconds,
  formatDurationTurkish,
  formatTashkentDateTime,
} from '../lib/timezone.ts';
import { triggerHaptic } from '../lib/telegram.ts';

interface WorkOrdersTabProps {
  workOrders: WorkOrderRecord[];
  stocks: StockItem[];
  currentOperator: OperatorName;
  loading: boolean;
  onRefreshAll: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'warning', text: string) => void;
}

interface DraftPart {
  key: string;
  stockId: string;
  quantity: string;
}

export function WorkOrdersTab({
  workOrders,
  stocks,
  currentOperator,
  loading,
  onRefreshAll,
  onToast,
}: WorkOrdersTabProps) {
  const [directionMode, setDirectionMode] = useState<TaskDirection>('REQUEST');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create / Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WorkOrderRecord | null>(null);
  const [requestType, setRequestType] = useState<TaskRequestType>('Parça Talebi');
  const [title, setTitle] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [priority, setPriority] = useState<WorkOrderPriority>('Normal');
  const [notes, setNotes] = useState('');
  const [partSearch, setPartSearch] = useState('');
  const [parts, setParts] = useState<DraftPart[]>([]);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');

  // Complete Modal
  const [completeTarget, setCompleteTarget] = useState<WorkOrderRecord | null>(null);
  const [deductParts, setDeductParts] = useState(true);
  const [completeBusy, setCompleteBusy] = useState(false);
  const [completeError, setCompleteError] = useState('');

  // Delete Modal
  const [deleteTarget, setDeleteTarget] = useState<WorkOrderRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const hasRunning = useMemo(
    () => workOrders.some((w) => Boolean(w.timerStartedAt)),
    [workOrders],
  );

  useEffect(() => {
    if (!hasRunning) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasRunning]);

  const getLiveSeconds = (wo: WorkOrderRecord) => {
    if (!wo.timerStartedAt) return wo.elapsedSeconds;
    const started = new Date(wo.timerStartedAt).getTime();
    if (Number.isNaN(started)) return wo.elapsedSeconds;
    return wo.elapsedSeconds + Math.max(0, Math.floor((nowMs - started) / 1000));
  };

  const visibleTasks = useMemo(
    () => workOrders.filter((w) => w.direction === directionMode),
    [workOrders, directionMode],
  );

  const filteredStockPicker = useMemo(() => {
    const q = partSearch.trim().toLowerCase();
    return stocks
      .filter((s) => !q || s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [stocks, partSearch]);

  const openCreateModal = () => {
    setEditing(null);
    setRequestType('Parça Talebi');
    setTitle('');
    setCustomerName('');
    setContactInfo('');
    setPriority('Normal');
    setNotes('');
    setPartSearch('');
    setParts([]);
    setFormError('');
    setFormOpen(true);
  };

  const openEditModal = (wo: WorkOrderRecord) => {
    setEditing(wo);
    setDirectionMode(wo.direction);
    setRequestType(wo.requestType);
    setTitle(wo.title);
    setCustomerName(wo.customerName);
    setContactInfo(wo.contactInfo);
    setPriority(wo.priority);
    setNotes(wo.notes);
    setParts(
      wo.parts.map((p) => ({
        key: createRequestId(),
        stockId: p.stockId,
        quantity: String(p.quantity),
      })),
    );
    setFormError('');
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      setFormError('Müşteri / tesis adı zorunludur.');
      return;
    }
    const finalTitle =
      directionMode === 'REQUEST' ? title.trim() || `${requestType}` : title.trim();
    if (!finalTitle) {
      setFormError('Görev tipi / başlığı zorunludur.');
      return;
    }

    setFormBusy(true);
    setFormError('');
    try {
      const partPayload = parts.map((p) => ({
        stockId: p.stockId,
        quantity: Math.max(1, Math.round(Number(p.quantity) || 1)),
      }));
      const assignee: OperatorName = directionMode === 'REQUEST' ? 'Kamil' : 'Ömer';

      if (editing) {
        await api.updateWorkOrder(editing.id, {
          title: finalTitle,
          customerName: customerName.trim(),
          contactInfo: contactInfo.trim(),
          requestType,
          assignee,
          priority,
          status: editing.status,
          notes: notes.trim(),
          parts: editing.partsDeducted ? undefined : partPayload,
        });
        onToast('success', 'Kayıt güncellendi.');
      } else {
        await api.createWorkOrder({
          direction: directionMode,
          requestType,
          title: finalTitle,
          customerName: customerName.trim(),
          contactInfo: contactInfo.trim(),
          assignee,
          priority,
          status: 'Beklemede',
          notes: notes.trim(),
          elapsedSeconds: 0,
          parts: partPayload,
          requestId: createRequestId(),
        });
        onToast(
          'success',
          directionMode === 'REQUEST'
            ? 'Talep Kamil’e iletildi.'
            : 'İş emri Ömer’e gönderildi.',
        );
      }
      triggerHaptic('success');
      setFormOpen(false);
      await onRefreshAll();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Kayıt yapılamadı.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleWorkflowAction = async (
    wo: WorkOrderRecord,
    action: 'acknowledge' | 'start' | 'complete',
  ) => {
    if (action === 'complete') {
      setCompleteTarget(wo);
      setDeductParts(wo.parts.some((p) => !p.deducted));
      setCompleteError('');
      return;
    }
    setBusyId(wo.id);
    try {
      await api.workOrderTimer(wo.id, action);
      triggerHaptic('light');
      onToast(
        'success',
        action === 'acknowledge'
          ? 'Görev alındı bildirimi gönderildi.'
          : 'Müdahale kronometresi başlatıldı.',
      );
      await onRefreshAll();
      setNowMs(Date.now());
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCompleteSubmit = async () => {
    if (!completeTarget) return;
    setCompleteBusy(true);
    setCompleteError('');
    try {
      const durationText = formatDurationTurkish(getLiveSeconds(completeTarget));
      await api.completeWorkOrder(completeTarget.id, deductParts, createRequestId());
      triggerHaptic('success');
      onToast('success', `İş tamamlandı. Geçen süre: ${durationText}.`);
      setCompleteTarget(null);
      await onRefreshAll();
    } catch (err) {
      setCompleteError(err instanceof Error ? err.message : 'Tamamlama başarısız.');
    } finally {
      setCompleteBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await api.deleteWorkOrder(deleteTarget.id, true);
      triggerHaptic('success');
      onToast('success', 'Kayıt silindi.');
      setDeleteTarget(null);
      await onRefreshAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Silinemedi.');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Segmented Switch + Yeni Kayıt */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="grid grid-cols-2 p-1 bg-[#0F172A] border border-[#1E293B] rounded-xl w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              setDirectionMode('REQUEST');
              triggerHaptic('select');
            }}
            className={`px-4 py-2.5 min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              directionMode === 'REQUEST'
                ? 'bg-[#06B6D4] text-[#070A11] font-semibold'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Sahadan Talep (Ömer → Kamil)
          </button>
          <button
            type="button"
            onClick={() => {
              setDirectionMode('DISPATCH');
              triggerHaptic('select');
            }}
            className={`px-4 py-2.5 min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              directionMode === 'DISPATCH'
                ? 'bg-[#F59E0B] text-[#070A11] font-semibold'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Sahaya İş Gönder (Kamil → Ömer)
          </button>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#10B981] hover:bg-emerald-500 text-[#070A11] text-xs font-semibold whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          {directionMode === 'REQUEST' ? 'Talep Oluştur' : 'Görev Gönder'}
        </button>
      </div>

      {/* Liste */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {[1, 2].map((n) => (
            <div key={n} className="h-44 rounded-2xl bg-[#0F172A] border border-[#1E293B] animate-pulse" />
          ))}
        </div>
      ) : visibleTasks.length === 0 ? (
        <EmptyState
          icon={Zap}
          title={
            directionMode === 'REQUEST'
              ? 'Henüz sahadan talep yok'
              : 'Henüz sahaya gönderilen iş yok'
          }
          description={
            directionMode === 'REQUEST'
              ? 'Ömer sahadan parça veya servis talebi oluşturduğunda Kamil’e anında iletilir.'
              : 'Kamil görev gönderdiğinde Ömer tek dokunuşla kronometreyi başlatıp tamamlayabilir.'
          }
          action={
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#06B6D4] text-[#070A11] text-sm font-semibold"
            >
              <Plus className="w-4 h-4" />
              {directionMode === 'REQUEST' ? 'İlk Talebi Aç' : 'İlk Görevi Gönder'}
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {visibleTasks.map((wo) => {
            const liveSec = getLiveSeconds(wo);
            const isRunning = Boolean(wo.timerStartedAt);
            return (
              <div
                key={wo.id}
                className="glass-panel rounded-2xl p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-100 truncate">
                        {wo.title}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5 truncate">
                        {wo.customerName}
                        {wo.direction === 'REQUEST' ? ` · ${wo.requestType}` : ''}
                        {' · '}
                        <span
                          className={
                            wo.priority === 'Acil' ? 'text-[#EF4444] font-medium' : 'text-[#06B6D4]'
                          }
                        >
                          {wo.priority}
                        </span>
                        {' · '}
                        <span
                          className={
                            wo.status === 'Tamamlandı'
                              ? 'text-[#10B981]'
                              : wo.status === 'Devam Ediyor'
                                ? 'text-[#F59E0B]'
                                : 'text-slate-300'
                          }
                        >
                          {wo.status}
                        </span>
                      </p>
                      {wo.contactInfo && (
                        <p className="text-xs text-slate-500 mt-0.5">Yetkili: {wo.contactInfo}</p>
                      )}
                    </div>

                    <div className="text-right shrink-0">
                      <p
                        className={`text-lg font-mono font-semibold tabular-nums leading-none ${
                          isRunning ? 'text-[#F59E0B]' : 'text-[#10B981]'
                        }`}
                      >
                        {formatDurationSeconds(liveSec)}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-1">
                        {formatDurationTurkish(liveSec)}
                      </p>
                    </div>
                  </div>

                  {wo.notes && (
                    <p className="text-xs text-slate-300 leading-relaxed">{wo.notes}</p>
                  )}

                  {wo.parts.length > 0 && (
                    <div className="pt-2 border-t border-[#1E293B] space-y-1 text-xs">
                      {wo.parts.map((p) => (
                        <div key={p.id} className="flex items-center justify-between gap-2">
                          <span className="truncate text-slate-200">
                            <span className="font-mono text-[#06B6D4] mr-1.5">{p.stockCode}</span>
                            {p.stockName}
                          </span>
                          <span className="font-mono tabular-nums text-slate-400 shrink-0">
                            {p.quantity} {p.unit}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500">
                    Açılış: {formatTashkentDateTime(wo.createdAt)} · Atanan: {wo.assignee}
                  </p>
                </div>

                {/* Kronometre & Rol Butonları */}
                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#1E293B] flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {wo.status !== 'Tamamlandı' ? (
                      <>
                        {wo.status === 'Beklemede' && (
                          <button
                            type="button"
                            disabled={busyId === wo.id}
                            onClick={() => void handleWorkflowAction(wo, 'acknowledge')}
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-[#06B6D4]/15 hover:bg-[#06B6D4]/25 text-[#06B6D4] text-xs font-medium disabled:opacity-50"
                          >
                            <ThumbsUp className="w-3.5 h-3.5" />
                            Görevi Aldım
                          </button>
                        )}
                        {!isRunning && (
                          <button
                            type="button"
                            disabled={busyId === wo.id}
                            onClick={() => void handleWorkflowAction(wo, 'start')}
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 text-[#F59E0B] text-xs font-medium disabled:opacity-50"
                          >
                            <SearchCode className="w-3.5 h-3.5" />
                            İlgileniyorum
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === wo.id}
                          onClick={() => void handleWorkflowAction(wo, 'complete')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 text-[#10B981] text-xs font-medium disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          İşi Tamamladım
                        </button>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-[#10B981] font-medium">
                        <CheckCircle2 className="w-4 h-4" />
                        Tamamlandı ({formatDurationTurkish(liveSec)})
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(wo)}
                      aria-label="Düzenle"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#1E293B]"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(wo)}
                      aria-label="Sil"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-[#EF4444] hover:bg-[#EF4444]/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Talep / Görev Modal */}
      <Modal
        open={formOpen}
        onClose={() => !formBusy && setFormOpen(false)}
        title={
          editing
            ? 'Kaydı Düzenle'
            : directionMode === 'REQUEST'
              ? 'Sahadan Talep (Ömer → Kamil)'
              : 'Sahaya İş Gönder (Kamil → Ömer)'
        }
        subtitle={`Aktif kullanıcı: ${currentOperator} · Yıldız (*) zorunludur.`}
        maxWidthClass="max-w-xl"
        footer={
          <>
            <button
              type="button"
              disabled={formBusy}
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 min-h-[42px] rounded-xl bg-[#1E293B] text-slate-200 text-sm font-medium"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              form="task-form"
              disabled={formBusy}
              className="px-5 py-2 min-h-[42px] rounded-xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-50 text-[#070A11] text-sm font-semibold"
            >
              {formBusy ? 'Gönderiliyor...' : editing ? 'Güncelle' : 'Gönder'}
            </button>
          </>
        }
      >
        <form id="task-form" onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {directionMode === 'REQUEST' && (
              <div>
                <label className="block text-xs text-slate-300 mb-1">Talep Türü *</label>
                <select
                  value={requestType}
                  onChange={(e) => setRequestType(e.target.value as TaskRequestType)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#070A11] border border-[#1E293B] text-sm text-slate-100"
                >
                  {TASK_REQUEST_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={directionMode === 'REQUEST' ? '' : 'sm:col-span-2'}>
              <label className="block text-xs text-slate-300 mb-1">Öncelik</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as WorkOrderPriority)}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#070A11] border border-[#1E293B] text-sm text-slate-100"
              >
                {WORK_ORDER_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">
                {directionMode === 'REQUEST' ? 'Müşteri / Fabrika Adı *' : 'Gidilecek Tesis *'}
              </label>
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Fabrika veya tesis unvanı"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#070A11] border border-[#1E293B] text-sm text-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">
                {directionMode === 'REQUEST' ? 'Yetkili / Telefon' : 'Tesis Sorumlusu / Telefon'}
              </label>
              <input
                type="text"
                value={contactInfo}
                onChange={(e) => setContactInfo(e.target.value)}
                placeholder="Ad soyad ve iletişim numarası"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#070A11] border border-[#1E293B] text-sm text-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">
                {directionMode === 'REQUEST' ? 'Kısa Başlık' : 'Görev Tipi / Başlığı *'}
              </label>
              <input
                type="text"
                required={directionMode === 'DISPATCH'}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  directionMode === 'REQUEST'
                    ? 'Boş bırakılırsa talep türü kullanılır'
                    : 'Serbest görev başlığı'
                }
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#070A11] border border-[#1E293B] text-sm text-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">
                {directionMode === 'REQUEST' ? 'Not' : 'Talimatlar'}
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Detaylı açıklama"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#070A11] border border-[#1E293B] text-sm text-slate-100 resize-none"
              />
            </div>
          </div>

          {!editing?.partsDeducted && (
            <div className="space-y-2 pt-2 border-t border-[#1E293B]">
              <label className="block text-xs text-slate-300">
                Stoktan Akıllı Arama ile Parça Ekle
              </label>
              <input
                type="search"
                value={partSearch}
                onChange={(e) => setPartSearch(e.target.value)}
                placeholder="Ürün kodu veya parça adı yazın"
                className="w-full px-3.5 py-2.5 min-h-[42px] rounded-xl bg-[#070A11] border border-[#1E293B] text-sm text-slate-100"
              />
              {stocks.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                  {filteredStockPicker.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        setParts((prev) => {
                          const idx = prev.findIndex((p) => p.stockId === s.id);
                          if (idx >= 0) {
                            return prev.map((p, i) =>
                              i === idx
                                ? { ...p, quantity: String((Number(p.quantity) || 0) + 1) }
                                : p,
                            );
                          }
                          return [...prev, { key: createRequestId(), stockId: s.id, quantity: '1' }];
                        })
                      }
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#070A11] hover:bg-[#1E293B] border border-[#1E293B] text-xs text-left"
                    >
                      <span className="truncate text-slate-200">
                        <span className="font-mono text-[#06B6D4] mr-1">{s.code}</span>
                        {s.name}
                      </span>
                      <span className="font-mono tabular-nums text-slate-400 shrink-0">
                        {s.quantity}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {parts.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {parts.map((p) => {
                    const s = stocks.find((st) => st.id === p.stockId);
                    return (
                      <div
                        key={p.key}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#070A11] border border-[#1E293B] text-xs"
                      >
                        <span className="truncate text-slate-200 flex-1">
                          <span className="font-mono text-[#06B6D4] mr-1">{s?.code}</span>
                          {s?.name}
                        </span>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={p.quantity}
                          onChange={(e) =>
                            setParts((prev) =>
                              prev.map((row) =>
                                row.key === p.key ? { ...row, quantity: e.target.value } : row,
                              ),
                            )
                          }
                          className="w-20 px-2 py-1 rounded-lg bg-[#0F172A] border border-[#1E293B] text-right font-mono tabular-nums text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setParts((prev) => prev.filter((row) => row.key !== p.key))}
                          className="p-1 text-slate-400 hover:text-[#EF4444]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </form>
      </Modal>

      {/* Tamamlama Modal */}
      <Modal
        open={Boolean(completeTarget)}
        onClose={() => !completeBusy && setCompleteTarget(null)}
        title="İşi Tamamla"
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={completeBusy}
              onClick={() => setCompleteTarget(null)}
              className="px-4 py-2 min-h-[42px] rounded-xl bg-[#1E293B] text-slate-200 text-sm font-medium"
            >
              Vazgeç
            </button>
            <button
              type="button"
              disabled={completeBusy}
              onClick={handleCompleteSubmit}
              className="px-5 py-2 min-h-[42px] rounded-xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-50 text-[#070A11] text-sm font-semibold"
            >
              {completeBusy ? 'Tamamlanıyor...' : 'Tamamla ve Bildir'}
            </button>
          </>
        }
      >
        {completeTarget && (
          <div className="space-y-4">
            {completeError && (
              <div className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-red-300">
                {completeError}
              </div>
            )}
            <p className="text-sm text-slate-300 leading-relaxed">
              <strong className="text-white">{completeTarget.title}</strong> tamamlanacak. Geçen
              süre:{' '}
              <span className="font-mono text-[#10B981]">
                {formatDurationTurkish(getLiveSeconds(completeTarget))}
              </span>
              . Hem Ömer hem Kamil bilgilendirilecektir.
            </p>
            {completeTarget.parts.some((p) => !p.deducted) && (
              <label className="flex items-start gap-3 p-3 rounded-xl bg-[#070A11] border border-[#1E293B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={deductParts}
                  onChange={(e) => setDeductParts(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-[#10B981]"
                />
                <span className="text-xs text-slate-200 leading-relaxed">
                  <strong>Eklenen parçaları stoktan düş</strong>
                  <span className="block text-slate-400 mt-0.5">
                    {completeTarget.parts
                      .filter((p) => !p.deducted)
                      .map((p) => `[${p.stockCode}] ${p.stockName} (${p.quantity})`)
                      .join(', ')}
                  </span>
                </span>
              </label>
            )}
          </div>
        )}
      </Modal>

      {/* Silme Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        title="Kaydı Sil"
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 min-h-[42px] rounded-xl bg-[#1E293B] text-slate-200 text-sm font-medium"
            >
              Vazgeç
            </button>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={handleDelete}
              className="px-5 py-2 min-h-[42px] rounded-xl bg-[#EF4444] hover:bg-red-600 disabled:opacity-50 text-white text-sm font-medium"
            >
              {deleteBusy ? 'Siliniyor...' : 'Sil'}
            </button>
          </>
        }
      >
        {deleteTarget && (
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" />
            <p className="text-sm text-slate-300 leading-relaxed">
              <strong className="text-white">{deleteTarget.title}</strong> kaydı silinecektir.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
