import { auth } from './firebase.ts';
import { getTelegramInitData, isInsideTelegramWebApp } from './telegram.ts';
import type {
  ApproveStockHandling,
  AppNotification,
  CatalogItem,
  Currency,
  FacilityHistoryRow,
  OperatorName,
  ParsedQuoteResult,
  QuoteAttachmentRecord,
  QuoteRecord,
  QuoteStatus,
  QuoteType,
  ReportData,
  SaleRecord,
  SessionInfo,
  StockCategory,
  StockItem,
  StockMovement,
  StockUnit,
  TaskDirection,
  TaskRequestType,
  WorkOrderPriority,
  WorkOrderRecord,
  WorkOrderStatus,
} from './types.ts';

let activeOperatorHeader: OperatorName = 'Ömer';

export function setApiOperator(op: OperatorName) {
  activeOperatorHeader = op;
}

async function buildHeaders(extra?: HeadersInit): Promise<Headers> {
  const headers = new Headers(extra);
  if (!headers.has('X-Operator-Name')) {
    headers.set('X-Operator-Name', activeOperatorHeader);
  }
  const tgInitData = getTelegramInitData();
  if (tgInitData) {
    headers.set('X-Telegram-Init-Data', tgInitData);
    return headers;
  }
  if (isInsideTelegramWebApp()) {
    return headers;
  }
  try {
    await auth.authStateReady();
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      headers.set('Authorization', `Bearer ${token}`);
    }
  } catch {
    // Oturum henüz açılmamış olabilir
  }
  return headers;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function apiRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = await buildHeaders(init.headers);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    const msg =
      (data && typeof data.error === 'string' && data.error) ||
      `Sunucu hatası (${res.status}). Lütfen tekrar deneyin.`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export const api = {
  health: () => apiRequest<{ status?: string; ok?: boolean; time: string }>('/api/health'),
  getSession: () => apiRequest<SessionInfo & { error?: string }>('/api/auth/session'),
  setOperator: (operatorName: OperatorName) =>
    apiRequest<{ operatorName: OperatorName }>('/api/auth/operator', {
      method: 'POST',
      body: JSON.stringify({ operatorName }),
    }),

  // Bildirimler
  getNotifications: () => apiRequest<{ notifications: AppNotification[] }>('/api/notifications'),
  getSchedulerStatus: () =>
    apiRequest<{
      timezone: string;
      jobs: Array<{ jobKey: string; lastRunKey: string; updatedAt: string }>;
    }>('/api/scheduler/status'),

  // Katalog
  searchCatalog: (q: string) =>
    apiRequest<{ items: CatalogItem[]; total?: number }>(`/api/catalog?q=${encodeURIComponent(q)}`),
  addCatalogToStock: (
    catalogId: string,
    payload: { quantity: number; minStock: number; location: string; requestId: string },
  ) =>
    apiRequest<{ stock: StockItem }>(`/api/catalog/${catalogId}/add-to-stock`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Stok
  getStocks: (includeArchived = false) =>
    apiRequest<{ stocks: StockItem[] }>(
      `/api/stocks${includeArchived ? '?includeArchived=true' : ''}`,
    ),
  getStockMovements: (stockId: string) =>
    apiRequest<{ movements: StockMovement[] }>(`/api/stocks/${stockId}/movements`),
  createStock: (payload: {
    code: string;
    name: string;
    category: StockCategory;
    quantity: number;
    minStock: number;
    unit: StockUnit;
    location: string;
    unitPrice: number | null;
    currency: Currency;
    notes: string;
    requestId: string;
  }) =>
    apiRequest<{ stock: StockItem }>('/api/stocks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateStock: (
    id: string,
    payload: {
      code: string;
      name: string;
      category: StockCategory;
      quantity: number;
      minStock: number;
      unit: StockUnit;
      location: string;
      unitPrice: number | null;
      currency: Currency;
      notes: string;
      requestId: string;
    },
  ) =>
    apiRequest<{ stock: StockItem }>(`/api/stocks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  adjustStock: (
    id: string,
    payload: {
      direction: 'IN' | 'OUT';
      amount: number;
      reason: string;
      notes: string;
      requestId: string;
    },
  ) =>
    apiRequest<{ stock: StockItem }>(`/api/stocks/${id}/adjust`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importStocks: (
    rows: Array<{
      code: string;
      name: string;
      category: StockCategory;
      quantity: number;
      minStock: number;
      unit: StockUnit;
      location: string;
      unitPrice: number | null;
      currency: Currency;
      notes: string;
    }>,
    requestId: string,
  ) =>
    apiRequest<{ inserted: number; updated: number; total: number }>('/api/stocks/import', {
      method: 'POST',
      body: JSON.stringify({ rows, requestId }),
    }),
  deleteStock: (id: string) =>
    apiRequest<{ action: 'deleted' | 'archived'; message: string }>(`/api/stocks/${id}`, {
      method: 'DELETE',
    }),

  // Satış & Tesis Geçmişi
  getSales: (customer?: string) =>
    apiRequest<{ sales: SaleRecord[] }>(
      customer ? `/api/sales?customer=${encodeURIComponent(customer)}` : '/api/sales',
    ),
  getFacilityHistory: (q: string) =>
    apiRequest<{ facilities: string[]; history: FacilityHistoryRow[] }>(
      `/api/facilities/history?q=${encodeURIComponent(q)}`,
    ),
  createSale: (payload: {
    customerName: string;
    referenceNo: string;
    saleDate: string;
    currency: Currency;
    operatorName: OperatorName;
    notes: string;
    sourceQuote?: boolean;
    requestId: string;
    items: Array<{ stockId: string; quantity: number; unitPrice: number }>;
  }) =>
    apiRequest<{ sale: SaleRecord; duplicate: boolean }>('/api/sales', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteSale: (id: string, returnToStock: boolean) =>
    apiRequest<{ ok: boolean; returnedToStock: boolean; message: string }>(`/api/sales/${id}`, {
      method: 'DELETE',
      body: JSON.stringify({ returnToStock }),
    }),

  // Teklif AI & Kalıcı Teklifler
  parseQuote: (
    data: string,
    mimeType: string,
    options?: { fileName?: string; forwardToPeer?: boolean },
  ) =>
    apiRequest<{ quote: ParsedQuoteResult }>('/api/parse-quote', {
      method: 'POST',
      body: JSON.stringify({
        data,
        mimeType,
        fileName: options?.fileName,
        forwardToPeer: options?.forwardToPeer,
      }),
    }),
  parseAndArchiveQuote: (payload: {
    data: string;
    mimeType: string;
    fileName: string;
    fileSizeBytes: number;
    requestId: string;
  }) =>
    apiRequest<{
      quote: QuoteRecord;
      duplicateWarning: string | null;
      parseWarning: string | null;
    }>('/api/parse-and-archive-quote', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reparseQuote: (id: string, requestId: string) =>
    apiRequest<{ quote: QuoteRecord; parseWarning: string | null }>(
      `/api/quotes/${id}/reparse`,
      {
        method: 'POST',
        body: JSON.stringify({ requestId }),
      },
    ),
  getQuoteAttachment: (id: string) =>
    apiRequest<{ attachment: QuoteAttachmentRecord }>(`/api/quotes/${id}/attachment`),
  getSaleById: (id: string) =>
    apiRequest<{ sale: SaleRecord }>(`/api/sales/${id}`),
  getQuotes: (status?: QuoteStatus) =>
    apiRequest<{ quotes: QuoteRecord[] }>(
      status ? `/api/quotes?status=${status}` : '/api/quotes',
    ),
  searchByRef: (ref: string) =>
    apiRequest<{
      quotes: QuoteRecord[];
      sales: Array<{
        id: string;
        customerName: string;
        referenceNo: string;
        saleDate: string;
        totalAmount: string;
        currency: string;
      }>;
    }>(`/api/quotes/by-ref/${encodeURIComponent(ref)}`),
  saveQuote: (payload: {
    type?: QuoteType;
    customerName: string;
    referenceNo: string;
    documentDate: string;
    currency: Currency;
    operatorName: OperatorName;
    notes: string;
    evaluationNote?: string;
    fileName: string;
    decision: QuoteStatus;
    requestId: string;
    items: Array<{
      stockId: string | null;
      code: string;
      name: string;
      unit?: string;
      quantity: number;
      unitPrice: number;
    }>;
  }) =>
    apiRequest<{ quote: QuoteRecord; saleId?: string }>('/api/quotes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateQuote: (
    id: string,
    payload: {
      customerName: string;
      referenceNo: string;
      documentDate: string;
      currency: Currency;
      notes: string;
      evaluationNote?: string;
      requestId?: string;
      items: Array<{
        stockId: string | null;
        code: string;
        name: string;
        unit?: string;
        quantity: number;
        unitPrice: number;
      }>;
    },
  ) =>
    apiRequest<{ quote: QuoteRecord }>(`/api/quotes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  decideQuote: (
    id: string,
    decision: QuoteStatus,
    requestId?: string,
    evaluationNote?: string,
    options?: {
      rejectionReason?: string;
      stockHandling?: ApproveStockHandling;
    },
  ) =>
    apiRequest<{
      quote: QuoteRecord;
      saleId?: string;
      shortageSummary?: {
        deductedCount: number;
        skippedCount: number;
        partialCount: number;
      };
    }>(`/api/quotes/${id}/decision`, {
      method: 'POST',
      body: JSON.stringify({
        decision,
        requestId,
        evaluationNote,
        rejectionReason: options?.rejectionReason,
        stockHandling: options?.stockHandling,
      }),
    }),
  updateQuoteNote: (id: string, evaluationNote: string) =>
    apiRequest<{ quote: QuoteRecord }>(`/api/quotes/${id}/note`, {
      method: 'PATCH',
      body: JSON.stringify({ evaluationNote }),
    }),
  deleteQuote: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/quotes/${id}`, {
      method: 'DELETE',
    }),

  // İş Paylaşımı
  getWorkOrders: () => apiRequest<{ workOrders: WorkOrderRecord[] }>('/api/work-orders'),
  createWorkOrder: (payload: {
    direction: TaskDirection;
    requestType: TaskRequestType;
    title: string;
    customerName: string;
    contactInfo: string;
    assignee: OperatorName;
    priority: WorkOrderPriority;
    status: WorkOrderStatus;
    notes: string;
    elapsedSeconds: number;
    parts: Array<{ stockId: string; quantity: number }>;
    requestId: string;
  }) =>
    apiRequest<{ workOrder: WorkOrderRecord }>('/api/work-orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateWorkOrder: (
    id: string,
    payload: {
      title: string;
      customerName: string;
      contactInfo: string;
      requestType: TaskRequestType;
      assignee: OperatorName;
      priority: WorkOrderPriority;
      status: WorkOrderStatus;
      notes: string;
      elapsedSeconds?: number;
      parts?: Array<{ stockId: string; quantity: number }>;
    },
  ) =>
    apiRequest<{ workOrder: WorkOrderRecord }>(`/api/work-orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  workOrderTimer: (id: string, action: 'acknowledge' | 'start' | 'pause' | 'stop') =>
    apiRequest<{ workOrder: WorkOrderRecord }>(`/api/work-orders/${id}/timer`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  completeWorkOrder: (id: string, deductParts: boolean, requestId: string) =>
    apiRequest<{ workOrder: WorkOrderRecord }>(`/api/work-orders/${id}/complete`, {
      method: 'POST',
      body: JSON.stringify({ deductParts, requestId }),
    }),
  deleteWorkOrder: (id: string, returnParts = true) =>
    apiRequest<{ ok: boolean }>(`/api/work-orders/${id}?returnParts=${returnParts}`, {
      method: 'DELETE',
    }),

  // Raporlar ve Ayarlar
  getReport: (mode: 'weekly' | 'monthly' | 'all' | 'custom', start?: string, end?: string) => {
    const params = new URLSearchParams({ mode });
    if (mode === 'custom' && start && end) {
      params.set('start', start);
      params.set('end', end);
    }
    return apiRequest<{ report: ReportData }>(`/api/reports?${params.toString()}`);
  },
  getBackup: () => apiRequest<Record<string, unknown>>('/api/backup'),
  restoreBackup: (payload: unknown) =>
    apiRequest<{ ok: boolean; message: string }>('/api/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resetSystem: (confirmation: string) =>
    apiRequest<{ ok: boolean; message: string }>('/api/reset', {
      method: 'POST',
      body: JSON.stringify({ confirmation }),
    }),
};
