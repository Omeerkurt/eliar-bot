export const STOCK_CATEGORIES = ['Mekatronik', 'Elektronik', 'Kontrolörler'] as const;
export type StockCategory = (typeof STOCK_CATEGORIES)[number];

export const STOCK_UNITS = ['Adet', 'Metre', 'Set', 'Kutu'] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

export const CURRENCIES = ['USD', 'EUR', 'TRY', 'UZS'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const OPERATORS = ['Ömer', 'Kamil'] as const;
export type OperatorName = (typeof OPERATORS)[number];

export const WORK_ORDER_PRIORITIES = ['Normal', 'Acil'] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

export const WORK_ORDER_STATUSES = ['Beklemede', 'Alındı', 'Devam Ediyor', 'Tamamlandı'] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const TASK_REQUEST_TYPES = ['Parça Talebi', 'Servis Talebi', 'Servis+Parça'] as const;
export type TaskRequestType = (typeof TASK_REQUEST_TYPES)[number];

export type TaskDirection = 'REQUEST' | 'DISPATCH';
export type QuoteType = 'INCOMING_QUOTE' | 'RFQ' | 'CUSTOMER_QUOTE';
export type QuoteStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'UNREADABLE'
  | 'DRAFT'
  | 'SENT_TELEGRAM'
  | 'SENT_ELIAR'
  | 'REPLIED'
  | 'CANCELLED';
export type ApproveStockHandling = 'strict' | 'deduct_available' | 'sale_only';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  operatorName: OperatorName;
  authMode: 'telegram' | 'firebase' | 'dev';
}

export interface SessionInfo {
  authenticated: boolean;
  user: AuthUser | null;
  devBypassEnabled: boolean;
  telegramConfigured: boolean;
  geminiConfigured: boolean;
}

export interface StockItem {
  id: string;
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
  isArchived: boolean;
  hasHistory: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  category: StockCategory;
  specs: string;
  pageRef: string;
  schemaRef: string;
  createdAt: string;
}

export interface StockMovement {
  id: string;
  stockId: string;
  type:
    | 'CREATE'
    | 'IN'
    | 'OUT'
    | 'EDIT'
    | 'SALE'
    | 'SALE_RETURN'
    | 'WORK_ORDER'
    | 'WORK_ORDER_RETURN'
    | 'IMPORT'
    | 'ARCHIVE';
  previousQty: number;
  newQty: number;
  deltaQty: number;
  reason: string;
  notes: string;
  operatorName: string;
  referenceType: string | null;
  referenceId: string | null;
  createdAt: string;
}

export interface SaleItem {
  id: string;
  saleId: string;
  stockId: string;
  stockCode: string;
  stockName: string;
  category: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  currency: Currency;
  lineTotal: number;
}

export interface SaleRecord {
  id: string;
  customerName: string;
  referenceNo: string;
  saleDate: string;
  currency: Currency;
  totalAmount: number;
  operatorName: OperatorName;
  notes: string;
  sourceQuote: boolean;
  createdAt: string;
  updatedAt: string;
  items: SaleItem[];
}

export interface QuoteItemRecord {
  id: string;
  quoteId: string;
  stockId: string | null;
  code: string;
  name: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  currency: Currency;
  lineTotal: number;
}

export interface QuoteAttachmentRecord {
  id: string;
  quoteId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  fileDataBase64: string;
  createdAt: string;
}

export interface QuoteRecord {
  id: string;
  type: QuoteType;
  customerName: string;
  referenceNo: string;
  documentDate: string;
  currency: Currency;
  totalAmount: number;
  status: QuoteStatus;
  operatorName: OperatorName;
  notes: string;
  evaluationNote: string;
  fileName: string;
  fileHash: string | null;
  rejectionReason: string | null;
  decidedBy: OperatorName | null;
  parseError: string | null;
  hasAttachment: boolean;
  convertedSaleId: string | null;
  linkedSaleId: string | null;
  lastRemindedAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: QuoteItemRecord[];
}

export interface WorkOrderPart {
  id: string;
  workOrderId: string;
  stockId: string;
  stockCode: string;
  stockName: string;
  unit: string;
  quantity: number;
  deducted: boolean;
}

export interface WorkOrderRecord {
  id: string;
  direction: TaskDirection;
  requestType: TaskRequestType;
  title: string;
  customerName: string;
  contactInfo: string;
  assignee: OperatorName;
  createdBy: OperatorName;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  notes: string;
  elapsedSeconds: number;
  acknowledgedAt: string | null;
  timerStartedAt: string | null;
  completedAt: string | null;
  partsDeducted: boolean;
  createdAt: string;
  updatedAt: string;
  parts: WorkOrderPart[];
}

export interface AppNotification {
  id: string;
  eventType: string;
  title: string;
  body: string;
  recipients: string;
  deliveredTelegram: boolean;
  createdAt: string;
}

export interface ParsedQuoteLine {
  code: string;
  name: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
}

export interface ParsedQuoteResult {
  customerName: string;
  referenceNo: string;
  documentDate: string;
  currency: Currency;
  totalAmount?: number;
  items: ParsedQuoteLine[];
}

export interface CurrencySummary {
  currency: Currency;
  total: number;
  count: number;
}

export interface FacilityHistoryRow {
  saleId: string;
  saleDate: string;
  customerName: string;
  referenceNo: string;
  stockCode: string;
  stockName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  currency: Currency;
  lineTotal: number;
  operatorName: string;
}

export interface ReportData {
  startDate: string;
  endDate: string;
  totalSoldQty: number;
  facilitiesServed: number;
  currencyTotals: CurrencySummary[];
  categoryBreakdown: Array<{
    category: string;
    totalQty: number;
    byCurrency: Record<string, number>;
  }>;
  topParts: Array<{
    stockId: string;
    stockCode: string;
    stockName: string;
    category: string;
    totalQty: number;
    unit: string;
  }>;
  sales: SaleRecord[];
  activeStocks: StockItem[];
  workOrders: WorkOrderRecord[];
}

export function formatMoney(amount: number, currency: Currency): string {
  const formatted = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: currency === 'UZS' ? 0 : 2,
    maximumFractionDigits: currency === 'UZS' ? 0 : 2,
  }).format(Number.isFinite(amount) ? amount : 0);
  const symbolMap: Record<Currency, string> = {
    USD: '$',
    EUR: '€',
    TRY: '₺',
    UZS: 'UZS',
  };
  return currency === 'UZS' ? `${formatted} UZS` : `${formatted} ${symbolMap[currency]}`;
}

export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
