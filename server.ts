import 'dotenv/config';
import dns from 'node:dns';
import net from 'node:net';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { and, desc, eq, gte, ilike, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Eski Node sürümlerinde yok say
}
try {
  (net as { setDefaultAutoSelectFamily?: (val: boolean) => void }).setDefaultAutoSelectFamily?.(
    false,
  );
} catch {
  // Desteklenmeyen Node sürümlerinde yok say
}
import {
  catalogItems,
  idempotencyKeys,
  notifications,
  quoteAttachments,
  quoteItems,
  quotes,
  saleItems,
  sales,
  schedulerState,
  stockMovements,
  stocks,
  users,
  workOrderParts,
  workOrders,
} from './src/db/schema.ts';
import {
  isDevBypassEnabled,
  requireAuth,
  resolveAuthUser,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  extractQuoteFromDocument,
  isGeminiConfigured,
  isSpreadsheetMimeOrName,
} from './src/services/ocrService.ts';
import {
  answerCallbackQuery,
  dispatchNotification,
  downloadTelegramFile,
  editTelegramMessageText,
  getBotMainKeyboard,
  getMiniAppInlineMarkup,
  getMiniAppUrl,
  getRecipientChatIds,
  isAuthorizedTelegramId,
  resolveOperatorByTelegramId,
  sendTelegramDocument,
  sendTelegramMessage,
  syncTelegramBotUi,
} from './src/services/telegramService.ts';
import { findBestStockMatchSmart } from './src/lib/stockMatcher.ts';
import { startAutomationScheduler } from './src/services/scheduler.ts';
import {
  formatDurationTurkish,
  getMonthlyReportRange,
  getTashkentDateString,
  getWeeklyReportRange,
} from './src/lib/timezone.ts';
import {
  CURRENCIES,
  OPERATORS,
  STOCK_CATEGORIES,
  STOCK_UNITS,
  TASK_REQUEST_TYPES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
  formatMoney,
  type ApproveStockHandling,
  type Currency,
  type FacilityHistoryRow,
  type OperatorName,
  type QuoteItemRecord,
  type QuoteRecord,
  type QuoteStatus,
  type QuoteType,
  type ReportData,
  type SaleItem,
  type SaleRecord,
  type StockCategory,
  type StockItem,
  type StockUnit,
  type TaskDirection,
  type TaskRequestType,
  type WorkOrderPart,
  type WorkOrderPriority,
  type WorkOrderRecord,
  type WorkOrderStatus,
} from './src/lib/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '18mb' }));

// CORS: Telegram Mini App WebView ve tanımlı HTTPS alan adları için güvenli ön-kontrol
const ALLOWED_CORS_HOSTS = new Set<string>([
  'web.telegram.org',
  'oauth.telegram.org',
  'telegram.org',
]);
for (const envKey of ['APP_URL', 'WEBAPP_URL', 'RENDER_EXTERNAL_URL']) {
  const raw = process.env[envKey]?.trim();
  if (raw) {
    try {
      ALLOWED_CORS_HOSTS.add(new URL(raw).origin);
    } catch {
      // Geçersiz URL yok sayılır
    }
  }
}

app.use((req: Request, res: Response, next) => {
  const origin = req.header('origin');
  if (origin) {
    let allowed = false;
    try {
      const parsed = new URL(origin);
      const isLocal =
        process.env['NODE_ENV'] !== 'production' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (
        isLocal ||
        ALLOWED_CORS_HOSTS.has(origin) ||
        ALLOWED_CORS_HOSTS.has(parsed.hostname) ||
        parsed.hostname.endsWith('.telegram.org') ||
        parsed.hostname.endsWith('.onrender.com')
      ) {
        allowed = true;
      }
    } catch {
      allowed = false;
    }

    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Telegram-Init-Data, X-Operator-Name, Accept',
      );
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD',
      );
    }
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const categorySchema = z.enum(STOCK_CATEGORIES);
const unitSchema = z.enum(STOCK_UNITS);
const currencySchema = z.enum(CURRENCIES);
const operatorSchema = z.enum(OPERATORS);
const prioritySchema = z.enum(WORK_ORDER_PRIORITIES);
const statusSchema = z.enum(WORK_ORDER_STATUSES);
const requestTypeSchema = z.enum(TASK_REQUEST_TYPES);
const directionSchema = z.enum(['REQUEST', 'DISPATCH']);
const quoteTypeSchema = z.enum(['INCOMING_QUOTE', 'RFQ', 'CUSTOMER_QUOTE']);
const quoteStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'UNREADABLE',
  'DRAFT',
  'SENT_TELEGRAM',
  'SENT_ELIAR',
  'REPLIED',
  'CANCELLED',
]);
const approveHandlingSchema = z.enum(['strict', 'deduct_available', 'sale_only']);

function normalizeCodeUpper(code: string): string {
  return code.trim().toUpperCase();
}

function normalizeCodeLower(code: string): string {
  return code.trim().toLowerCase();
}

class AppHttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function extractPgErrorCode(err: unknown): string | undefined {
  const pgErr = (err as { code?: string; cause?: { code?: string } }) ?? {};
  return pgErr.code || pgErr.cause?.code;
}

function getHttpStatusFromPgError(err: unknown): { status: number; message: string } | null {
  const code = extractPgErrorCode(err);
  if (code === '23505') return { status: 409, message: 'Bu ürün kodu veya kayıt zaten mevcut.' };
  if (code === '23503') return { status: 409, message: 'Bu kayıt başka işlemlerle ilişkili.' };
  if (code === '22P02') return { status: 400, message: 'Geçersiz veri formatı.' };
  if (code === '42P01') {
    return {
      status: 500,
      message: 'Veritabanı tablosu bulunamadı. Şemayı güncelleyin (npx drizzle-kit push).',
    };
  }
  if (code === '42703') {
    return {
      status: 500,
      message: 'Veritabanı kolonu şemayla uyuşmuyor. Şemayı güncelleyin (npx drizzle-kit push).',
    };
  }
  if (code === '42883' || code === '42P02') {
    return {
      status: 500,
      message: 'SQL sorgu/şema uyuşmazlığı tespit edildi. Şemayı kontrol edin (npx drizzle-kit push).',
    };
  }
  if (code === '28P01') {
    return {
      status: 500,
      message: 'Veritabanı kimlik doğrulaması başarısız (DATABASE_URL bilgisini kontrol edin).',
    };
  }
  if (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
  ) {
    return {
      status: 503,
      message: 'Veritabanı SSL sertifika doğrulaması başarısız. DATABASE_URL sslmode ayarını kontrol edin.',
    };
  }
  if (
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT' ||
    code === '08001' ||
    code === '08003' ||
    code === '08006' ||
    code === '57P01'
  ) {
    return {
      status: 503,
      message: 'Veritabanına bağlanılamadı. DATABASE_URL ve SSL ayarını kontrol edin.',
    };
  }
  return null;
}

function handleApiError(res: Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues[0]?.message || 'Girilen bilgiler geçersiz.' });
    return;
  }
  const knownStatus = (err as { statusCode?: number })?.statusCode;
  if (knownStatus && knownStatus >= 400 && knownStatus < 600 && err instanceof Error) {
    res.status(knownStatus).json({ error: err.message });
    return;
  }
  const pgCode = extractPgErrorCode(err);
  const mapped = getHttpStatusFromPgError(err);
  if (mapped) {
    console.error(`[API PG Hatası] ${fallbackMessage} (code=${pgCode ?? 'yok'}):`, err);
    res.status(mapped.status).json({ error: mapped.message, code: pgCode });
    return;
  }
  console.error(`[API Hatası] ${fallbackMessage}:`, err);
  res.status(500).json({ error: fallbackMessage });
}

function mapStockRow(row: typeof stocks.$inferSelect, hasHistory: boolean): StockItem {
  return {
    id: row.id,
    code: (row.code ?? '').toUpperCase(),
    name: row.name,
    category: (STOCK_CATEGORIES.includes(row.category as StockCategory)
      ? row.category
      : 'Mekatronik') as StockCategory,
    quantity: row.quantity,
    minStock: row.minStock,
    unit: (STOCK_UNITS.includes(row.unit as StockUnit) ? row.unit : 'Adet') as StockUnit,
    location: row.location ?? '',
    unitPrice: row.unitPrice !== null && row.unitPrice !== undefined ? Number(row.unitPrice) : null,
    currency: (CURRENCIES.includes(row.currency as Currency) ? row.currency : 'USD') as Currency,
    notes: row.notes ?? '',
    isArchived: row.isArchived,
    hasHistory,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function getStockIdsWithHistory(): Promise<Set<string>> {
  const result = new Set<string>();
  const [saleRefs, woRefs, movRefs] = await Promise.all([
    db.selectDistinct({ stockId: saleItems.stockId }).from(saleItems),
    db.selectDistinct({ stockId: workOrderParts.stockId }).from(workOrderParts),
    db
      .selectDistinct({ stockId: stockMovements.stockId })
      .from(stockMovements)
      .where(ne(stockMovements.type, 'CREATE')),
  ]);
  for (const r of saleRefs) result.add(r.stockId);
  for (const r of woRefs) result.add(r.stockId);
  for (const r of movRefs) result.add(r.stockId);
  return result;
}

async function loadSalesWithItems(customerFilter?: string): Promise<SaleRecord[]> {
  const saleRows = customerFilter
    ? await db
        .select()
        .from(sales)
        .where(eq(sales.customerName, customerFilter))
        .orderBy(desc(sales.saleDate), desc(sales.createdAt))
    : await db.select().from(sales).orderBy(desc(sales.saleDate), desc(sales.createdAt));

  if (saleRows.length === 0) return [];
  const ids = saleRows.map((s) => s.id);
  const itemRows = await db.select().from(saleItems).where(inArray(saleItems.saleId, ids));

  const grouped = new Map<string, SaleItem[]>();
  for (const item of itemRows) {
    const list = grouped.get(item.saleId) ?? [];
    list.push({
      id: item.id,
      saleId: item.saleId,
      stockId: item.stockId,
      stockCode: item.stockCode,
      stockName: item.stockName,
      category: item.category,
      unit: item.unit,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      currency: item.currency as Currency,
      lineTotal: Number(item.lineTotal),
    });
    grouped.set(item.saleId, list);
  }

  return saleRows.map((s) => ({
    id: s.id,
    customerName: s.customerName,
    referenceNo: s.referenceNo,
    saleDate: s.saleDate,
    currency: s.currency as Currency,
    totalAmount: Number(s.totalAmount),
    operatorName: (s.operatorName === 'Kamil' ? 'Kamil' : 'Ömer') as OperatorName,
    notes: s.notes,
    sourceQuote: s.sourceQuote,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    items: grouped.get(s.id) ?? [],
  }));
}

const VALID_QUOTE_TYPES = new Set<QuoteType>(['INCOMING_QUOTE', 'RFQ', 'CUSTOMER_QUOTE']);
const VALID_QUOTE_STATUSES = new Set<QuoteStatus>([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'UNREADABLE',
  'DRAFT',
  'SENT_TELEGRAM',
  'SENT_ELIAR',
  'REPLIED',
  'CANCELLED',
]);

async function mapQuoteRows(qRows: Array<typeof quotes.$inferSelect>): Promise<QuoteRecord[]> {
  if (qRows.length === 0) return [];
  const ids = qRows.map((q) => q.id);
  const [iRows, attRows] = await Promise.all([
    db.select().from(quoteItems).where(inArray(quoteItems.quoteId, ids)),
    db
      .select({ quoteId: quoteAttachments.quoteId })
      .from(quoteAttachments)
      .where(inArray(quoteAttachments.quoteId, ids)),
  ]);

  const attSet = new Set(attRows.map((a) => a.quoteId));
  const grouped = new Map<string, QuoteItemRecord[]>();
  for (const item of iRows) {
    const list = grouped.get(item.quoteId) ?? [];
    list.push({
      id: item.id,
      quoteId: item.quoteId,
      stockId: item.stockId ?? null,
      code: item.code,
      name: item.name,
      unit: item.unit || 'Adet',
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      currency: item.currency as Currency,
      lineTotal: Number(item.lineTotal),
    });
    grouped.set(item.quoteId, list);
  }

  return qRows.map((q) => ({
    id: q.id,
    type: (VALID_QUOTE_TYPES.has(q.type as QuoteType) ? q.type : 'INCOMING_QUOTE') as QuoteType,
    customerName: q.customerName,
    referenceNo: q.referenceNo,
    documentDate: q.documentDate,
    currency: q.currency as Currency,
    totalAmount: Number(q.totalAmount),
    status: (VALID_QUOTE_STATUSES.has(q.status as QuoteStatus) ? q.status : 'PENDING') as QuoteStatus,
    operatorName: (q.operatorName === 'Kamil' ? 'Kamil' : 'Ömer') as OperatorName,
    notes: q.notes,
    evaluationNote: q.evaluationNote ?? '',
    fileName: q.fileName,
    fileHash: q.fileHash ?? null,
    rejectionReason: q.rejectionReason ?? null,
    decidedBy: q.decidedBy === 'Kamil' ? 'Kamil' : q.decidedBy === 'Ömer' ? 'Ömer' : null,
    parseError: q.parseError ?? null,
    hasAttachment: attSet.has(q.id),
    convertedSaleId: q.convertedSaleId ?? null,
    linkedSaleId: q.linkedSaleId ?? q.convertedSaleId ?? null,
    lastRemindedAt: q.lastRemindedAt ? q.lastRemindedAt.toISOString() : null,
    decidedAt: q.decidedAt ? q.decidedAt.toISOString() : null,
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString(),
    items: grouped.get(q.id) ?? [],
  }));
}

async function loadQuotesWithItems(statusFilter?: QuoteStatus): Promise<QuoteRecord[]> {
  const qRows = statusFilter
    ? await db
        .select()
        .from(quotes)
        .where(eq(quotes.status, statusFilter))
        .orderBy(desc(quotes.createdAt))
    : await db.select().from(quotes).orderBy(desc(quotes.createdAt));

  return mapQuoteRows(qRows);
}

async function loadSingleQuoteWithItems(id: string): Promise<QuoteRecord | null> {
  const rows = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
  if (rows.length === 0) return null;
  const mapped = await mapQuoteRows(rows);
  return mapped[0] ?? null;
}

async function loadWorkOrdersWithParts(): Promise<WorkOrderRecord[]> {
  const woRows = await db.select().from(workOrders).orderBy(desc(workOrders.createdAt));
  if (woRows.length === 0) return [];
  const ids = woRows.map((w) => w.id);
  const partRows = await db
    .select()
    .from(workOrderParts)
    .where(inArray(workOrderParts.workOrderId, ids));

  const grouped = new Map<string, WorkOrderPart[]>();
  for (const p of partRows) {
    const list = grouped.get(p.workOrderId) ?? [];
    list.push({
      id: p.id,
      workOrderId: p.workOrderId,
      stockId: p.stockId,
      stockCode: p.stockCode,
      stockName: p.stockName,
      unit: p.unit,
      quantity: p.quantity,
      deducted: p.deducted,
    });
    grouped.set(p.workOrderId, list);
  }

  return woRows.map((w) => ({
    id: w.id,
    direction: (w.direction === 'REQUEST' ? 'REQUEST' : 'DISPATCH') as TaskDirection,
    requestType: (TASK_REQUEST_TYPES.includes(w.requestType as TaskRequestType)
      ? w.requestType
      : 'Servis Talebi') as TaskRequestType,
    title: w.title,
    customerName: w.customerName,
    contactInfo: w.contactInfo ?? '',
    assignee: (w.assignee === 'Kamil' ? 'Kamil' : 'Ömer') as OperatorName,
    createdBy: (w.createdBy === 'Ömer' ? 'Ömer' : 'Kamil') as OperatorName,
    priority: (WORK_ORDER_PRIORITIES.includes(w.priority as WorkOrderPriority)
      ? w.priority
      : 'Normal') as WorkOrderPriority,
    status: (WORK_ORDER_STATUSES.includes(w.status as WorkOrderStatus)
      ? w.status
      : 'Beklemede') as WorkOrderStatus,
    notes: w.notes,
    elapsedSeconds: w.elapsedSeconds,
    acknowledgedAt: w.acknowledgedAt ? w.acknowledgedAt.toISOString() : null,
    timerStartedAt: w.timerStartedAt ? w.timerStartedAt.toISOString() : null,
    completedAt: w.completedAt ? w.completedAt.toISOString() : null,
    partsDeducted: w.partsDeducted,
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
    parts: grouped.get(w.id) ?? [],
  }));
}

async function checkIdempotency(requestId: string | undefined, endpoint: string) {
  if (!requestId) return null;
  const rows = await db
    .select()
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.requestId, requestId), eq(idempotencyKeys.endpoint, endpoint)))
    .limit(1);
  return rows[0]?.responseJson ?? null;
}

async function approveQuoteAtomically(
  quoteId: string,
  operatorName: OperatorName,
  requestId?: string,
  stockHandling: ApproveStockHandling = 'strict',
): Promise<{
  quote: QuoteRecord | null;
  saleId: string;
  shortageSummary: { deductedCount: number; skippedCount: number; partialCount: number };
}> {
  const res = await db.transaction(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q) throw new AppHttpError(404, 'Teklif bulunamadı.');
    if (q.status === 'APPROVED') {
      throw new AppHttpError(
        409,
        'Bu teklif zaten onaylanmış. Çift stok düşümünü önlemek için işlem reddedildi.',
      );
    }

    const qItems = await tx.select().from(quoteItems).where(eq(quoteItems.quoteId, quoteId));
    if (qItems.length === 0 && stockHandling === 'strict') {
      throw new AppHttpError(400, 'Teklifte parça satırı bulunmuyor.');
    }

    // Eksik stockId satırlarını işlem anında kod veya ürün adıyla otomatik eşleştir
    const resolvedItems = [...qItems];
    if (resolvedItems.some((i) => !i.stockId)) {
      const activeStocks = await tx
        .select()
        .from(stocks)
        .where(eq(stocks.isArchived, false));
      for (const item of resolvedItems) {
        if (!item.stockId) {
          const best = findBestStockMatchSmart(activeStocks, item.code, item.name);
          if (best) {
            item.stockId = best.stock.id;
            await tx
              .update(quoteItems)
              .set({ stockId: best.stock.id })
              .where(eq(quoteItems.id, item.id));
          }
        }
      }
    }

    const matchedStockIds = Array.from(
      new Set(resolvedItems.map((i) => i.stockId).filter((sid): sid is string => Boolean(sid))),
    );
    const lockedStocks =
      matchedStockIds.length > 0
        ? await tx.select().from(stocks).where(inArray(stocks.id, matchedStockIds)).for('update')
        : [];
    const stockById = new Map(lockedStocks.map((s) => [s.id, s]));

    if (stockHandling === 'strict') {
      const missing = resolvedItems.find((i) => !i.stockId || !stockById.get(i.stockId) || stockById.get(i.stockId)!.isArchived);
      if (missing) {
        throw new AppHttpError(
          409,
          `Eşleşmemiş stok var: "${missing.code || ''} ${missing.name}".`,
        );
      }
      const neededCheck = new Map<string, number>();
      for (const item of resolvedItems) {
        const sid = item.stockId!;
        neededCheck.set(sid, (neededCheck.get(sid) ?? 0) + item.quantity);
      }
      for (const [sid, qty] of neededCheck.entries()) {
        const s = stockById.get(sid)!;
        if (s.quantity < qty) {
          throw new AppHttpError(
            409,
            `Yetersiz stok: "${s.code || ''} ${s.name}" — mevcut ${s.quantity} ${s.unit}, gerekli ${qty} ${s.unit}.`,
          );
        }
      }
    }

    let deductedCount = 0;
    let partialCount = 0;
    let skippedCount = 0;
    const skippedNotes: string[] = [];
    const saleLineRows: Array<{
      stockId: string;
      stockCode: string;
      stockName: string;
      category: string;
      unit: string;
      quantity: number;
      unitPrice: string;
      currency: string;
      lineTotal: string;
    }> = [];
    const deductMap = new Map<string, number>();

    for (const item of resolvedItems) {
      const s = item.stockId ? stockById.get(item.stockId) : undefined;
      if (!s || s.isArchived) {
        skippedCount += 1;
        skippedNotes.push(`Tanımsız: ${item.code || item.name} (${item.quantity})`);
        continue;
      }

      if (stockHandling === 'sale_only') {
        skippedCount += 1;
        saleLineRows.push({
          stockId: s.id,
          stockCode: s.code || item.code,
          stockName: s.name || item.name,
          category: s.category,
          unit: s.unit || item.unit,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          currency: q.currency,
          lineTotal: item.lineTotal,
        });
        continue;
      }

      const alreadyReserved = deductMap.get(s.id) ?? 0;
      const availableForItem = Math.max(0, s.quantity - alreadyReserved);
      const qtyToDeduct =
        stockHandling === 'deduct_available'
          ? Math.min(availableForItem, item.quantity)
          : item.quantity;

      if (qtyToDeduct <= 0) {
        skippedCount += 1;
        skippedNotes.push(`Stokta yok: ${s.code || item.name} (${item.quantity})`);
        continue;
      }

      if (qtyToDeduct < item.quantity) {
        partialCount += 1;
        skippedNotes.push(`Eksik düşüm: ${s.code || item.name} (${qtyToDeduct}/${item.quantity})`);
      } else {
        deductedCount += 1;
      }

      deductMap.set(s.id, alreadyReserved + qtyToDeduct);
      const unitP = Number(item.unitPrice) || 0;
      saleLineRows.push({
        stockId: s.id,
        stockCode: s.code || item.code,
        stockName: s.name || item.name,
        category: s.category,
        unit: s.unit || item.unit,
        quantity: qtyToDeduct,
        unitPrice: item.unitPrice,
        currency: q.currency,
        lineTotal: (qtyToDeduct * unitP).toFixed(4),
      });
    }

    const saleNotesParts = [q.notes || 'Teklif onayından satışa dönüştürüldü'];
    if (stockHandling === 'sale_only') {
      saleNotesParts.push('Stok düşümü yapılmadan satış kaydı olarak işlendi.');
    }
    if (skippedNotes.length > 0) {
      saleNotesParts.push(`Not: ${skippedNotes.join(', ')}`);
    }

    const [createdSale] = await tx
      .insert(sales)
      .values({
        customerName: q.customerName,
        referenceNo: q.referenceNo,
        saleDate: q.documentDate,
        currency: q.currency,
        totalAmount: q.totalAmount,
        operatorName,
        notes: saleNotesParts.join(' · '),
        sourceQuote: true,
        requestId: requestId ?? null,
      })
      .returning();

    if (saleLineRows.length > 0) {
      await tx.insert(saleItems).values(
        saleLineRows.map((row) => ({
          saleId: createdSale.id,
          ...row,
        })),
      );
    }

    if (stockHandling !== 'sale_only') {
      for (const [sid, qty] of deductMap.entries()) {
        const s = stockById.get(sid)!;
        const nextQty = s.quantity - qty;
        await tx
          .update(stocks)
          .set({ quantity: nextQty, updatedAt: new Date() })
          .where(eq(stocks.id, sid));

        await tx.insert(stockMovements).values({
          stockId: sid,
          type: 'SALE',
          previousQty: s.quantity,
          newQty: nextQty,
          deltaQty: -qty,
          reason: `Teklif Onayı: ${q.customerName}${q.referenceNo ? ` (${q.referenceNo})` : ''}`,
          notes: `${s.code || ''} ${s.name}`.trim(),
          operatorName,
          referenceType: 'SALE',
          referenceId: createdSale.id,
          requestId: requestId ?? null,
        });
      }
    }

    const decidedAt = new Date();
    await tx
      .update(quotes)
      .set({
        status: 'APPROVED',
        convertedSaleId: createdSale.id,
        linkedSaleId: createdSale.id,
        decidedBy: operatorName,
        decidedAt,
        rejectionReason: null,
        updatedAt: decidedAt,
      })
      .where(eq(quotes.id, quoteId));

    const summaryLines = saleLineRows.map(
      (r) => `• [${(r.stockCode || '').toUpperCase()}] ${r.stockName} × ${r.quantity} ${r.unit}`,
    );

    return {
      saleId: createdSale.id,
      lines: summaryLines,
      customer: q.customerName,
      ref: q.referenceNo,
      shortageSummary: { deductedCount, skippedCount, partialCount },
    };
  });

  await dispatchNotification({
    eventType: 'QUOTE',
    title: '🟢 Teklif Onaylandı (Satış)',
    body: `Tesis: ${res.customer}${res.ref ? ` · Ref: ${res.ref}` : ''}\nOnaylayan: ${operatorName}\n${res.lines.length > 0 ? res.lines.join('\n') : 'Satış kaydı oluşturuldu.'}`,
    target: 'BOTH',
  });

  const single = await loadSingleQuoteWithItems(quoteId);
  return {
    quote: single,
    saleId: res.saleId,
    shortageSummary: res.shortageSummary,
  };
}

// --- Sağlık ve Oturum ---

app
  .route('/api/health')
  .get(async (req: Request, res: Response) => {
    const time = new Date().toISOString();
    if (req.query['db'] === '1') {
      try {
        await db.execute(sql`SELECT 1`);
        const [stockCnt, catalogCnt, quoteCnt, saleCnt] = await Promise.all([
          db.select({ cnt: sql<number>`count(*)::int` }).from(stocks),
          db.select({ cnt: sql<number>`count(*)::int` }).from(catalogItems),
          db.select({ cnt: sql<number>`count(*)::int` }).from(quotes),
          db.select({ cnt: sql<number>`count(*)::int` }).from(sales),
        ]);
        res.status(200).json({
          status: 'ok',
          ok: true,
          db: 'ok',
          tables: {
            stocks: stockCnt[0]?.cnt ?? 0,
            catalog: catalogCnt[0]?.cnt ?? 0,
            quotes: quoteCnt[0]?.cnt ?? 0,
            sales: saleCnt[0]?.cnt ?? 0,
          },
          time,
        });
      } catch (err) {
        const pgCode = extractPgErrorCode(err);
        const mapped = getHttpStatusFromPgError(err);
        console.error(`Veritabanı sağlık kontrolü başarısız (code=${pgCode ?? 'yok'}):`, err);
        res.status(mapped?.status ?? 503).json({
          status: 'error',
          ok: false,
          db: 'error',
          code: pgCode,
          error: mapped?.message ?? 'Veritabanı sorgusu başarısız oldu.',
          time,
        });
      }
      return;
    }
    res.status(200).json({ status: 'ok', ok: true, time });
  })
  .head(async (req: Request, res: Response) => {
    if (req.query['db'] === '1') {
      try {
        await db.execute(sql`SELECT 1`);
        res.status(200).end();
      } catch (err) {
        console.error('Veritabanı HEAD sağlık kontrolü başarısız:', err);
        res.status(503).end();
      }
      return;
    }
    res.status(200).end();
  });

app.get('/api/summary', requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const [activeRows, salesCnt, catCnt, pendingQuotesCnt, totalQuotesCnt] = await Promise.all([
      db.select().from(stocks).where(eq(stocks.isArchived, false)),
      db.select({ cnt: sql<number>`count(*)::int` }).from(sales),
      db.select({ cnt: sql<number>`count(*)::int` }).from(catalogItems),
      db
        .select({ cnt: sql<number>`count(*)::int` })
        .from(quotes)
        .where(eq(quotes.status, 'PENDING')),
      db.select({ cnt: sql<number>`count(*)::int` }).from(quotes),
    ]);
    const totalQuantity = activeRows.reduce((sum, s) => sum + s.quantity, 0);
    const outOfStockCount = activeRows.filter((s) => s.quantity <= 0).length;
    const lowStockCount = activeRows.filter(
      (s) => s.quantity > 0 && s.minStock > 0 && s.quantity <= s.minStock,
    ).length;

    res.json({
      activeStocks: activeRows.length,
      totalQuantity,
      outOfStockCount,
      lowStockCount,
      pendingQuotesCount: pendingQuotesCnt[0]?.cnt ?? 0,
      totalQuotesCount: totalQuotesCnt[0]?.cnt ?? 0,
      salesCount: salesCnt[0]?.cnt ?? 0,
      catalogCount: catCnt[0]?.cnt ?? 0,
    });
  } catch (err) {
    handleApiError(res, err, 'Depo özeti alınamadı.');
  }
});

app.get('/api/auth/session', async (req: Request, res: Response) => {
  const { user, error } = await resolveAuthUser(req);
  res.json({
    authenticated: Boolean(user),
    user,
    error: user ? undefined : error,
    devBypassEnabled: isDevBypassEnabled(),
    telegramConfigured: Boolean(process.env['TELEGRAM_BOT_TOKEN']?.trim()),
    geminiConfigured: isGeminiConfigured(),
  });
});

app.post('/api/auth/operator', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z.object({ operatorName: operatorSchema }).parse(req.body);
    if (req.authUser!.uid !== 'dev:local') {
      await db
        .update(users)
        .set({ operatorName: parsed.operatorName, updatedAt: new Date() })
        .where(eq(users.uid, req.authUser!.uid));
    }
    res.json({ operatorName: parsed.operatorName });
  } catch (err) {
    handleApiError(res, err, 'Kullanıcı seçimi kaydedilemedi.');
  }
});

// --- Bildirimler & Zamanlayıcı ---

app.get('/api/notifications', requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .orderBy(desc(notifications.createdAt))
      .limit(40);
    res.json({
      notifications: rows.map((n) => ({
        id: n.id,
        eventType: n.eventType,
        title: n.title,
        body: n.body,
        recipients: n.recipients,
        deliveredTelegram: n.deliveredTelegram,
        createdAt: n.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    handleApiError(res, err, 'Bildirim geçmişi alınamadı.');
  }
});

app.get('/api/scheduler/status', requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db.select().from(schedulerState);
    res.json({
      timezone: 'Asia/Tashkent',
      jobs: rows.map((r) => ({
        jobKey: r.jobKey,
        lastRunKey: r.lastRunKey,
        updatedAt: r.updatedAt.toISOString(),
      })),
    });
  } catch (err) {
    handleApiError(res, err, 'Zamanlayıcı durumu alınamadı.');
  }
});

// --- Katalog Uçları ---

function foldTurkishForSearch(input: string): string {
  return input
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, ' ')
    .trim();
}

app.get('/api/catalog', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rawQ = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    const tokens = foldTurkishForSearch(rawQ).split(' ').filter(Boolean);
    const allRows = await db.select().from(catalogItems).orderBy(catalogItems.code);

    const matched =
      tokens.length === 0
        ? allRows.slice(0, 300)
        : allRows
            .filter((r) => {
              const haystack = foldTurkishForSearch(
                `${r.code} ${r.name} ${r.category} ${r.specs} ${r.pageRef} ${r.schemaRef}`,
              );
              return tokens.every((tok) => haystack.includes(tok));
            })
            .slice(0, 300);

    res.json({
      total: allRows.length,
      items: matched.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        category: (STOCK_CATEGORIES.includes(r.category as StockCategory)
          ? r.category
          : 'Mekatronik') as StockCategory,
        specs: r.specs,
        pageRef: r.pageRef,
        schemaRef: r.schemaRef,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    handleApiError(res, err, 'Katalog sorgulanamadı.');
  }
});

app.post('/api/catalog/:id/add-to-stock', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        quantity: z.number().int().min(0).default(1),
        minStock: z.number().int().min(0).default(1),
        location: z.string().trim().min(1, 'Raf/dolap konumu zorunludur.').max(120),
        requestId: z.string().min(4).max(120).optional(),
      })
      .parse(req.body);

    const operatorName = req.authUser!.operatorName;
    const stock = await db.transaction(async (tx) => {
      const [cat] = await tx.select().from(catalogItems).where(eq(catalogItems.id, id)).limit(1);
      if (!cat) throw new AppHttpError(404, 'Katalog parçası bulunamadı.');
      const codeUpper = normalizeCodeUpper(cat.code);
      const codeNorm = normalizeCodeLower(cat.code);

      const existing = await tx
        .select()
        .from(stocks)
        .where(eq(stocks.codeNormalized, codeNorm))
        .limit(1);
      if (existing.length > 0) {
        throw new AppHttpError(409, `${codeUpper} kodlu parça zaten depoda kayıtlı.`);
      }

      const [created] = await tx
        .insert(stocks)
        .values({
          code: codeUpper,
          codeNormalized: codeNorm,
          name: cat.name,
          category: STOCK_CATEGORIES.includes(cat.category as StockCategory)
            ? cat.category
            : 'Mekatronik',
          quantity: body.quantity,
          minStock: body.minStock,
          unit: 'Adet',
          location: body.location,
          notes: cat.specs || (cat.pageRef ? `Katalog sf. ${cat.pageRef}` : ''),
          isArchived: false,
        })
        .returning();

      await tx.insert(stockMovements).values({
        stockId: created.id,
        type: 'CREATE',
        previousQty: 0,
        newQty: body.quantity,
        deltaQty: body.quantity,
        reason: 'Katalogdan depoya eklendi',
        notes: cat.pageRef ? `Sayfa: ${cat.pageRef}` : '',
        operatorName,
        requestId: body.requestId ?? null,
      });

      return created;
    });

    res.status(201).json({ stock: mapStockRow(stock, false) });
  } catch (err) {
    handleApiError(res, err, 'Parça katalogdan depoya eklenemedi.');
  }
});

// --- Stok Uçları (Zorunlu Büyük Harf Kod) ---

app.get('/api/stocks', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const includeArchived = req.query['includeArchived'] === 'true';
    const [rows, historyIds] = await Promise.all([
      includeArchived
        ? db.select().from(stocks).orderBy(desc(stocks.updatedAt))
        : db.select().from(stocks).where(eq(stocks.isArchived, false)).orderBy(desc(stocks.updatedAt)),
      getStockIdsWithHistory(),
    ]);
    res.json({ stocks: rows.map((row) => mapStockRow(row, historyIds.has(row.id))) });
  } catch (err) {
    handleApiError(res, err, 'Stok listesi alınamadı.');
  }
});

app.get('/api/stocks/:id/movements', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const rows = await db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.stockId, id))
      .orderBy(desc(stockMovements.createdAt));

    res.json({
      movements: rows.map((r) => ({
        id: r.id,
        stockId: r.stockId,
        type: r.type,
        previousQty: r.previousQty,
        newQty: r.newQty,
        deltaQty: r.deltaQty,
        reason: r.reason,
        notes: r.notes,
        operatorName: r.operatorName,
        referenceType: r.referenceType,
        referenceId: r.referenceId,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    handleApiError(res, err, 'Hareket geçmişi alınamadı.');
  }
});

const stockBodySchema = z.object({
  code: z.string().trim().min(1, 'Ürün kodu zorunludur.').max(120),
  name: z.string().trim().min(1, 'Parça adı zorunludur.').max(200),
  category: categorySchema,
  quantity: z.number().int().min(0, 'Adet negatif olamaz.'),
  minStock: z.number().int().min(0, 'Alt sınır negatif olamaz.').default(0),
  unit: unitSchema.default('Adet'),
  location: z.string().trim().min(1, 'Raf/dolap konumu zorunludur.').max(120),
  unitPrice: z.number().min(0).nullable().optional(),
  currency: currencySchema.default('USD'),
  notes: z.string().max(1000).default(''),
  requestId: z.string().min(4).max(120).optional(),
});

app.post('/api/stocks', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = stockBodySchema.parse(req.body);
    const cached = await checkIdempotency(body.requestId, 'POST:/api/stocks');
    if (cached) {
      res.json(cached);
      return;
    }

    const codeUpper = normalizeCodeUpper(body.code);
    const codeNorm = normalizeCodeLower(body.code);
    const operatorName = req.authUser!.operatorName;

    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: stocks.id, isArchived: stocks.isArchived })
        .from(stocks)
        .where(eq(stocks.codeNormalized, codeNorm))
        .limit(1);
      if (existing.length > 0) {
        throw new AppHttpError(
          409,
          existing[0].isArchived
            ? `${codeUpper} kodu arşivlenmiş bir parçaya ait.`
            : `${codeUpper} kodu zaten depoda kayıtlı.`,
        );
      }

      const [created] = await tx
        .insert(stocks)
        .values({
          code: codeUpper,
          codeNormalized: codeNorm,
          name: body.name,
          category: body.category,
          quantity: body.quantity,
          minStock: body.minStock,
          unit: body.unit,
          location: body.location,
          unitPrice:
            body.unitPrice !== null && body.unitPrice !== undefined
              ? String(body.unitPrice)
              : null,
          currency: body.currency,
          notes: body.notes.trim(),
          isArchived: false,
        })
        .returning();

      await tx.insert(stockMovements).values({
        stockId: created.id,
        type: 'CREATE',
        previousQty: 0,
        newQty: body.quantity,
        deltaQty: body.quantity,
        reason: 'Yeni parça kaydı',
        notes: body.notes.trim(),
        operatorName,
        requestId: body.requestId ?? null,
      });

      const payload = { stock: mapStockRow(created, false) };
      if (body.requestId) {
        await tx
          .insert(idempotencyKeys)
          .values({
            requestId: body.requestId,
            endpoint: 'POST:/api/stocks',
            responseJson: payload,
          })
          .onConflictDoNothing();
      }
      return payload;
    });

    res.status(201).json(result);
  } catch (err) {
    handleApiError(res, err, 'Parça eklenemedi.');
  }
});

app.put('/api/stocks/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const body = stockBodySchema.parse(req.body);
    const codeUpper = normalizeCodeUpper(body.code);
    const codeNorm = normalizeCodeLower(body.code);
    const operatorName = req.authUser!.operatorName;

    const result = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(stocks).where(eq(stocks.id, id)).for('update');
      if (!current) throw new AppHttpError(404, 'Parça bulunamadı.');

      if (codeNorm !== current.codeNormalized) {
        const dup = await tx
          .select({ id: stocks.id })
          .from(stocks)
          .where(and(eq(stocks.codeNormalized, codeNorm), ne(stocks.id, id)))
          .limit(1);
        if (dup.length > 0) {
          throw new AppHttpError(409, `${codeUpper} kodu başka bir parçada kullanılıyor.`);
        }
      }

      const [updated] = await tx
        .update(stocks)
        .set({
          code: codeUpper,
          codeNormalized: codeNorm,
          name: body.name,
          category: body.category,
          quantity: body.quantity,
          minStock: body.minStock,
          unit: body.unit,
          location: body.location,
          unitPrice:
            body.unitPrice !== null && body.unitPrice !== undefined
              ? String(body.unitPrice)
              : null,
          currency: body.currency,
          notes: body.notes.trim(),
          updatedAt: new Date(),
        })
        .where(eq(stocks.id, id))
        .returning();

      if (current.quantity !== body.quantity) {
        await tx.insert(stockMovements).values({
          stockId: id,
          type: 'EDIT',
          previousQty: current.quantity,
          newQty: body.quantity,
          deltaQty: body.quantity - current.quantity,
          reason: 'Düzenleme ile miktar güncelleme',
          notes: body.notes.trim(),
          operatorName,
          requestId: body.requestId ?? null,
        });
      }

      return updated;
    });

    const historyIds = await getStockIdsWithHistory();
    res.json({ stock: mapStockRow(result, historyIds.has(result.id)) });
  } catch (err) {
    handleApiError(res, err, 'Parça güncellenemedi.');
  }
});

app.post('/api/stocks/:id/adjust', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        direction: z.enum(['IN', 'OUT']),
        amount: z.number().int().min(1, 'Miktar en az 1 olmalıdır.'),
        reason: z.string().max(200).default(''),
        notes: z.string().max(500).default(''),
        requestId: z.string().min(4).max(120).optional(),
      })
      .parse(req.body);

    if (body.direction === 'OUT' && !body.reason.trim()) {
      res.status(400).json({ error: 'Satılan tesis / müşteri alanı zorunludur.' });
      return;
    }

    const endpoint = `POST:/api/stocks/${id}/adjust`;
    const cached = await checkIdempotency(body.requestId, endpoint);
    if (cached) {
      res.json(cached);
      return;
    }

    const operatorName = req.authUser!.operatorName;
    const delta = body.direction === 'IN' ? body.amount : -body.amount;

    const payload = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(stocks).where(eq(stocks.id, id)).for('update');
      if (!current || current.isArchived) {
        throw new AppHttpError(404, 'Aktif stok parçası bulunamadı.');
      }
      const nextQty = current.quantity + delta;
      if (nextQty < 0) {
        throw new AppHttpError(
          409,
          `Yetersiz stok. Mevcut miktar: ${current.quantity} ${current.unit}.`,
        );
      }

      const [updated] = await tx
        .update(stocks)
        .set({ quantity: nextQty, updatedAt: new Date() })
        .where(eq(stocks.id, id))
        .returning();

      await tx.insert(stockMovements).values({
        stockId: id,
        type: body.direction,
        previousQty: current.quantity,
        newQty: nextQty,
        deltaQty: delta,
        reason: body.reason.trim() || 'Hızlı stok girişi',
        notes: body.notes.trim(),
        operatorName,
        requestId: body.requestId ?? null,
      });

      const out = { stock: mapStockRow(updated, true) };
      if (body.requestId) {
        await tx
          .insert(idempotencyKeys)
          .values({ requestId: body.requestId, endpoint, responseJson: out })
          .onConflictDoNothing();
      }
      return out;
    });

    if (body.direction === 'OUT') {
      const s = payload.stock;
      await dispatchNotification({
        eventType: 'DEDUCT',
        title: '📤 Parça Satıldı/Düşüldü',
        body: `[${s.code}] ${s.name}\nMiktar: ${body.amount} ${s.unit}\nTesis: ${body.reason.trim()}\nİşlemi yapan: ${operatorName}\nKalan stok: ${s.quantity} ${s.unit}`,
        target: 'BOTH',
      });
    }

    res.json(payload);
  } catch (err) {
    handleApiError(res, err, 'Stok hareketi kaydedilemedi.');
  }
});

app.post('/api/stocks/import', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rowSchema = z.object({
      code: z.string().trim().min(1, 'İçe aktarmada ürün kodu zorunludur.').max(120),
      name: z.string().trim().min(1).max(200),
      category: categorySchema.default('Mekatronik'),
      quantity: z.number().int().min(0).default(0),
      minStock: z.number().int().min(0).default(0),
      unit: unitSchema.default('Adet'),
      location: z.string().max(120).default(''),
      unitPrice: z.number().min(0).nullable().optional(),
      currency: currencySchema.default('USD'),
      notes: z.string().max(1000).default(''),
    });

    const body = z
      .object({
        rows: z.array(rowSchema).min(1).max(1000),
        requestId: z.string().min(4).max(120).optional(),
      })
      .parse(req.body);

    const endpoint = 'POST:/api/stocks/import';
    const cached = await checkIdempotency(body.requestId, endpoint);
    if (cached) {
      res.json(cached);
      return;
    }

    const operatorName = req.authUser!.operatorName;

    const payload = await db.transaction(async (tx) => {
      let inserted = 0;
      let updated = 0;

      for (const row of body.rows) {
        const codeUpper = normalizeCodeUpper(row.code);
        const codeNorm = normalizeCodeLower(row.code);

        const found = await tx
          .select()
          .from(stocks)
          .where(eq(stocks.codeNormalized, codeNorm))
          .for('update');
        const existingRow = found[0];

        if (existingRow) {
          const newQty = existingRow.quantity + row.quantity;
          await tx
            .update(stocks)
            .set({
              code: codeUpper,
              name: row.name,
              category: row.category,
              quantity: newQty,
              minStock: row.minStock,
              unit: row.unit,
              location: row.location || existingRow.location,
              unitPrice:
                row.unitPrice !== null && row.unitPrice !== undefined
                  ? String(row.unitPrice)
                  : existingRow.unitPrice,
              currency: row.currency,
              notes: row.notes || existingRow.notes,
              isArchived: false,
              updatedAt: new Date(),
            })
            .where(eq(stocks.id, existingRow.id));

          await tx.insert(stockMovements).values({
            stockId: existingRow.id,
            type: 'IMPORT',
            previousQty: existingRow.quantity,
            newQty,
            deltaQty: row.quantity,
            reason: 'Toplu içe aktarma (güncelleme)',
            notes: row.notes,
            operatorName,
            requestId: body.requestId ?? null,
          });
          updated++;
        } else {
          const [created] = await tx
            .insert(stocks)
            .values({
              code: codeUpper,
              codeNormalized: codeNorm,
              name: row.name,
              category: row.category,
              quantity: row.quantity,
              minStock: row.minStock,
              unit: row.unit,
              location: row.location || 'Genel',
              unitPrice:
                row.unitPrice !== null && row.unitPrice !== undefined
                  ? String(row.unitPrice)
                  : null,
              currency: row.currency,
              notes: row.notes,
              isArchived: false,
            })
            .returning();

          await tx.insert(stockMovements).values({
            stockId: created.id,
            type: 'IMPORT',
            previousQty: 0,
            newQty: row.quantity,
            deltaQty: row.quantity,
            reason: 'Toplu içe aktarma (yeni kayıt)',
            notes: row.notes,
            operatorName,
            requestId: body.requestId ?? null,
          });
          inserted++;
        }
      }

      const out = { inserted, updated, total: body.rows.length };
      if (body.requestId) {
        await tx
          .insert(idempotencyKeys)
          .values({ requestId: body.requestId, endpoint, responseJson: out })
          .onConflictDoNothing();
      }
      return out;
    });

    res.json(payload);
  } catch (err) {
    handleApiError(res, err, 'Toplu içe aktarma başarısız.');
  }
});

app.delete('/api/stocks/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const operatorName = req.authUser!.operatorName;

    const result = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(stocks).where(eq(stocks.id, id)).for('update');
      if (!current) throw new AppHttpError(404, 'Parça bulunamadı.');

      const [saleCountRes, woCountRes, movCountRes] = await Promise.all([
        tx.select({ cnt: sql<number>`count(*)::int` }).from(saleItems).where(eq(saleItems.stockId, id)),
        tx.select({ cnt: sql<number>`count(*)::int` }).from(workOrderParts).where(eq(workOrderParts.stockId, id)),
        tx
          .select({ cnt: sql<number>`count(*)::int` })
          .from(stockMovements)
          .where(and(eq(stockMovements.stockId, id), ne(stockMovements.type, 'CREATE'))),
      ]);

      const hasHistory =
        (saleCountRes[0]?.cnt ?? 0) > 0 ||
        (woCountRes[0]?.cnt ?? 0) > 0 ||
        (movCountRes[0]?.cnt ?? 0) > 0;

      if (hasHistory) {
        await tx
          .update(stocks)
          .set({ isArchived: true, updatedAt: new Date() })
          .where(eq(stocks.id, id));
        await tx.insert(stockMovements).values({
          stockId: id,
          type: 'ARCHIVE',
          previousQty: current.quantity,
          newQty: current.quantity,
          deltaQty: 0,
          reason: 'Geçmiş hareketi olan parça arşivlendi',
          notes: '',
          operatorName,
        });
        return {
          action: 'archived' as const,
          message: `"${current.code || ''} ${current.name}" geçmiş kayıtları nedeniyle arşivlendi.`,
        };
      }

      await tx.delete(stocks).where(eq(stocks.id, id));
      return {
        action: 'deleted' as const,
        message: `"${current.code || ''} ${current.name}" kalıcı olarak silindi.`,
      };
    });

    res.json(result);
  } catch (err) {
    handleApiError(res, err, 'Parça silinemedi.');
  }
});

// --- Satış & Tesis Geçmişi ---

app.get('/api/sales', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const customer = typeof req.query['customer'] === 'string' ? req.query['customer'].trim() : '';
    const list = await loadSalesWithItems(customer || undefined);
    res.json({ sales: list });
  } catch (err) {
    handleApiError(res, err, 'Satış kayıtları alınamadı.');
  }
});

app.post('/api/sales', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = z
      .object({
        customerName: z.string().trim().min(1, 'Müşteri/tesis adı zorunludur.').max(200),
        referenceNo: z.string().max(120).default(''),
        saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        currency: currencySchema,
        operatorName: operatorSchema,
        notes: z.string().max(1000).default(''),
        sourceQuote: z.boolean().default(false),
        requestId: z.string().min(4).max(120),
        items: z
          .array(
            z.object({
              stockId: z.string().uuid(),
              quantity: z.number().int().min(1),
              unitPrice: z.number().min(0),
            }),
          )
          .min(1),
      })
      .parse(req.body);

    const endpoint = 'POST:/api/sales';
    const cached = await checkIdempotency(body.requestId, endpoint);
    if (cached) {
      res.json(cached);
      return;
    }

    const result = await db.transaction(async (tx) => {
      const neededMap = new Map<string, number>();
      for (const item of body.items) {
        neededMap.set(item.stockId, (neededMap.get(item.stockId) ?? 0) + item.quantity);
      }

      const lockedStocks = await tx
        .select()
        .from(stocks)
        .where(inArray(stocks.id, Array.from(neededMap.keys())))
        .for('update');
      const stockById = new Map(lockedStocks.map((s) => [s.id, s]));

      for (const [sid, qty] of neededMap.entries()) {
        const s = stockById.get(sid);
        if (!s || s.isArchived) throw new AppHttpError(404, 'Seçilen parça aktif stokta bulunamadı.');
        if (s.quantity < qty) {
          throw new AppHttpError(
            409,
            `Yetersiz stok: "${s.code || ''} ${s.name}" — mevcut ${s.quantity} ${s.unit}.`,
          );
        }
      }

      let totalAmount = 0;
      const prepared = body.items.map((item) => {
        const s = stockById.get(item.stockId)!;
        const lineTotal = Number((item.quantity * item.unitPrice).toFixed(4));
        totalAmount += lineTotal;
        return {
          stockId: s.id,
          stockCode: (s.code ?? '').toUpperCase(),
          stockName: s.name,
          category: s.category,
          unit: s.unit,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          currency: body.currency,
          lineTotal,
        };
      });

      const [createdSale] = await tx
        .insert(sales)
        .values({
          customerName: body.customerName,
          referenceNo: body.referenceNo.trim().toUpperCase(),
          saleDate: body.saleDate,
          currency: body.currency,
          totalAmount: totalAmount.toFixed(4),
          operatorName: body.operatorName,
          notes: body.notes.trim(),
          sourceQuote: body.sourceQuote,
          requestId: body.requestId,
        })
        .returning();

      await tx.insert(saleItems).values(
        prepared.map((pi) => ({
          saleId: createdSale.id,
          stockId: pi.stockId,
          stockCode: pi.stockCode,
          stockName: pi.stockName,
          category: pi.category,
          unit: pi.unit,
          quantity: pi.quantity,
          unitPrice: pi.unitPrice.toFixed(4),
          currency: pi.currency,
          lineTotal: pi.lineTotal.toFixed(4),
        })),
      );

      for (const [sid, qty] of neededMap.entries()) {
        const s = stockById.get(sid)!;
        const nextQty = s.quantity - qty;
        await tx
          .update(stocks)
          .set({ quantity: nextQty, updatedAt: new Date() })
          .where(eq(stocks.id, sid));

        await tx.insert(stockMovements).values({
          stockId: sid,
          type: 'SALE',
          previousQty: s.quantity,
          newQty: nextQty,
          deltaQty: -qty,
          reason: `Satış: ${body.customerName}`,
          notes: body.referenceNo.trim().toUpperCase(),
          operatorName: body.operatorName,
          referenceType: 'SALE',
          referenceId: createdSale.id,
          requestId: body.requestId,
        });
      }

      const out = { saleId: createdSale.id, duplicate: false };
      await tx
        .insert(idempotencyKeys)
        .values({ requestId: body.requestId, endpoint, responseJson: out })
        .onConflictDoNothing();
      return { ...out, lines: prepared.map((p) => `• [${p.stockCode}] ${p.stockName} × ${p.quantity}`) };
    });

    await dispatchNotification({
      eventType: 'SALE',
      title: '📤 Parça Satıldı/Düşüldü',
      body: `Tesis: ${body.customerName}\n${result.lines.join('\n')}\nSorumlu: ${body.operatorName}`,
      target: 'BOTH',
    });

    const allSales = await loadSalesWithItems();
    res.status(201).json({ sale: allSales.find((s) => s.id === result.saleId) ?? null, duplicate: false });
  } catch (err) {
    handleApiError(res, err, 'Satış kaydı oluşturulamadı.');
  }
});

app.get('/api/sales/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const [s] = await db.select().from(sales).where(eq(sales.id, id)).limit(1);
    if (!s) {
      res.status(404).json({ error: 'Satış kaydı bulunamadı.' });
      return;
    }
    const items = await db.select().from(saleItems).where(eq(saleItems.saleId, id));
    res.json({
      sale: {
        id: s.id,
        customerName: s.customerName,
        referenceNo: s.referenceNo,
        saleDate: s.saleDate,
        currency: s.currency as Currency,
        totalAmount: Number(s.totalAmount),
        operatorName: (s.operatorName === 'Kamil' ? 'Kamil' : 'Ömer') as OperatorName,
        notes: s.notes,
        sourceQuote: s.sourceQuote,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
        items: items.map((i) => ({
          id: i.id,
          saleId: i.saleId,
          stockId: i.stockId,
          stockCode: i.stockCode,
          stockName: i.stockName,
          category: i.category,
          unit: i.unit,
          quantity: i.quantity,
          unitPrice: Number(i.unitPrice),
          currency: i.currency as Currency,
          lineTotal: Number(i.lineTotal),
        })),
      },
    });
  } catch (err) {
    handleApiError(res, err, 'Satış kaydı alınamadı.');
  }
});

app.delete('/api/sales/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const returnToStock =
      req.body?.returnToStock !== undefined
        ? Boolean(req.body.returnToStock)
        : req.query['returnToStock'] !== 'false';
    const operatorName = req.authUser!.operatorName;

    await db.transaction(async (tx) => {
      const [sale] = await tx.select().from(sales).where(eq(sales.id, id)).for('update');
      if (!sale) throw new AppHttpError(404, 'Satış kaydı bulunamadı.');
      const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, id));

      if (returnToStock && items.length > 0) {
        const returnMap = new Map<string, number>();
        for (const item of items) {
          returnMap.set(item.stockId, (returnMap.get(item.stockId) ?? 0) + item.quantity);
        }
        const lockedStocks = await tx
          .select()
          .from(stocks)
          .where(inArray(stocks.id, Array.from(returnMap.keys())))
          .for('update');
        const stockById = new Map(lockedStocks.map((s) => [s.id, s]));

        for (const [sid, qty] of returnMap.entries()) {
          const s = stockById.get(sid);
          if (!s) continue;
          const nextQty = s.quantity + qty;
          await tx
            .update(stocks)
            .set({ quantity: nextQty, updatedAt: new Date() })
            .where(eq(stocks.id, sid));
          await tx.insert(stockMovements).values({
            stockId: sid,
            type: 'SALE_RETURN',
            previousQty: s.quantity,
            newQty: nextQty,
            deltaQty: qty,
            reason: `Satış iptali/iade: ${sale.customerName}`,
            notes: sale.referenceNo || '',
            operatorName,
            referenceType: 'SALE',
            referenceId: sale.id,
          });
        }
      }
      await tx.delete(sales).where(eq(sales.id, id));
    });

    res.json({
      ok: true,
      returnedToStock: returnToStock,
      message: returnToStock ? 'Satış silindi ve adetler stoka iade edildi.' : 'Satış silindi.',
    });
  } catch (err) {
    handleApiError(res, err, 'Satış iptal edilemedi.');
  }
});

app.get('/api/facilities/history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    if (!q) {
      const allCustomers = await db.selectDistinct({ name: sales.customerName }).from(sales);
      res.json({
        facilities: allCustomers.map((c) => c.name).sort((a, b) => a.localeCompare(b, 'tr')),
        history: [] as FacilityHistoryRow[],
      });
      return;
    }

    const matchedSales = await db
      .select()
      .from(sales)
      .where(ilike(sales.customerName, `%${q}%`))
      .orderBy(desc(sales.saleDate), desc(sales.createdAt));

    if (matchedSales.length === 0) {
      res.json({ facilities: [], history: [] });
      return;
    }

    const items = await db
      .select()
      .from(saleItems)
      .where(inArray(saleItems.saleId, matchedSales.map((s) => s.id)));
    const saleMap = new Map(matchedSales.map((s) => [s.id, s]));

    const history: FacilityHistoryRow[] = items
      .map((item) => {
        const s = saleMap.get(item.saleId)!;
        return {
          saleId: s.id,
          saleDate: s.saleDate,
          customerName: s.customerName,
          referenceNo: s.referenceNo,
          stockCode: item.stockCode,
          stockName: item.stockName,
          quantity: item.quantity,
          unit: item.unit,
          unitPrice: Number(item.unitPrice),
          currency: item.currency as Currency,
          lineTotal: Number(item.lineTotal),
          operatorName: s.operatorName,
        };
      })
      .sort((a, b) => b.saleDate.localeCompare(a.saleDate));

    res.json({
      facilities: Array.from(new Set(matchedSales.map((s) => s.customerName))),
      history,
    });
  } catch (err) {
    handleApiError(res, err, 'Tesis geçmişi alınamadı.');
  }
});

// --- Teklif AI & Kalıcı Teklif Akışı ---

const ALLOWED_QUOTE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/csv',
]);

app.post('/api/parse-quote', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = z
      .object({
        data: z.string().min(10, 'Belge verisi boş.'),
        mimeType: z.string().trim().min(1),
        fileName: z.string().max(200).optional(),
        forwardToPeer: z.boolean().optional(),
      })
      .parse(req.body);

    const isExcel = isSpreadsheetMimeOrName(body.mimeType, body.fileName || '');
    if (!ALLOWED_QUOTE_MIMES.has(body.mimeType) && !isExcel) {
      res.status(400).json({ error: 'PDF, PNG, JPG, WEBP veya Excel (.xlsx/.csv) dosyası desteklenir.' });
      return;
    }
    if (body.data.length > 16_800_000) {
      res.status(413).json({ error: 'Dosya boyutu 12 MB sınırını aşıyor.' });
      return;
    }

    const parsed = await extractQuoteFromDocument(
      body.data,
      body.mimeType,
      body.fileName || '',
    );

    // Opsiyonel: Orijinal belgeyi karşı tarafa Telegram üzerinden ilet
    if (body.forwardToPeer) {
      const { omer, kamil } = getRecipientChatIds();
      const targetChat = req.authUser!.operatorName === 'Ömer' ? kamil : omer;
      if (targetChat) {
        void sendTelegramDocument(
          targetChat,
          body.data,
          body.fileName || 'teklif.pdf',
          body.mimeType || 'application/octet-stream',
          `📑 Yeni teklif yüklendi: ${parsed.customerName || 'Belge'} ${parsed.referenceNo ? `(${parsed.referenceNo})` : ''}`,
        );
      }
    }

    res.json({ quote: parsed });
  } catch (err) {
    handleApiError(res, err, 'Teklif belgesi analiz edilemedi.');
  }
});

app.post('/api/parse-and-archive-quote', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = z
      .object({
        data: z.string().min(10, 'Belge verisi boş.'),
        mimeType: z.string().trim().min(1),
        fileName: z.string().trim().min(1).max(240),
        fileSizeBytes: z.number().int().min(0).max(12_000_000).optional(),
        requestId: z.string().min(4).max(120).optional(),
      })
      .parse(req.body);

    const isExcel = isSpreadsheetMimeOrName(body.mimeType, body.fileName);
    if (!ALLOWED_QUOTE_MIMES.has(body.mimeType) && !isExcel) {
      res.status(400).json({ error: 'PDF, PNG, JPG, WEBP veya Excel (.xlsx/.csv) dosyası desteklenir.' });
      return;
    }

    const decodedBytes = Math.floor((body.data.length * 3) / 4);
    if (decodedBytes > 5 * 1024 * 1024 + 65536) {
      res.status(413).json({ error: 'Dosya boyutu 5 MB sınırını aşıyor.' });
      return;
    }

    const endpoint = 'POST:/api/parse-and-archive-quote';
    if (body.requestId) {
      const cached = (await checkIdempotency(body.requestId, endpoint)) as {
        quoteId?: string;
        duplicateWarning?: string | null;
        parseWarning?: string | null;
      } | null;
      if (cached?.quoteId) {
        const existingQuote = await loadSingleQuoteWithItems(cached.quoteId);
        if (existingQuote) {
          res.json({
            quote: existingQuote,
            duplicateWarning: cached.duplicateWarning ?? null,
            parseWarning: cached.parseWarning ?? null,
          });
          return;
        }
      }
    }

    const fileHash = createHash('sha256').update(body.data).digest('hex');
    const operatorName = req.authUser!.operatorName;

    // Tek seferlik okuma (otomatik tekrar döngüsü yok; hata durumunda belge yine arşivlenir)
    let parsed: Awaited<ReturnType<typeof extractQuoteFromDocument>> | null = null;
    let parseErrorMsg: string | null = null;
    try {
      parsed = await extractQuoteFromDocument(body.data, body.mimeType, body.fileName);
    } catch (err) {
      parseErrorMsg =
        err instanceof Error ? err.message : 'Belge yapay zeka tarafından okunamadı.';
    }

    const refNo = parsed?.referenceNo?.trim().toUpperCase() || '';

    // Mükerrer yükleme kontrolü (SHA-256 veya aynı Referans No)
    const duplicateChecks = [eq(quotes.fileHash, fileHash)];
    if (refNo) {
      duplicateChecks.push(eq(quotes.referenceNo, refNo));
    }
    const dupRows = await db
      .select({ id: quotes.id, referenceNo: quotes.referenceNo, fileName: quotes.fileName })
      .from(quotes)
      .where(or(...duplicateChecks))
      .limit(1);
    const duplicateWarning =
      dupRows.length > 0
        ? 'Bu belge daha önce arşive eklenmiş (aynı dosya özeti veya teklif numarası mevcut).'
        : null;

    // Stok eşleştirmesi (salt okuma — stoktan kesinlikle düşüm YAPILMAZ)
    const activeStocks = await db
      .select()
      .from(stocks)
      .where(eq(stocks.isArchived, false));

    const items = (parsed?.items ?? []).map((item) => {
      const best = findBestStockMatchSmart(activeStocks, item.code, item.name);
      return {
        stockId: best?.stock.id ?? null,
        code: (item.code || best?.stock.code || '').trim().toUpperCase(),
        name: (item.name || best?.stock.name || item.code || 'Parça').trim(),
        unit: (item.unit || best?.stock.unit || 'Adet').trim() || 'Adet',
        quantity: Math.max(1, Math.round(item.quantity || 1)),
        unitPrice: Math.max(0, Number(item.unitPrice) || 0),
      };
    });

    const computedTotal = items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
    const totalAmount =
      parsed?.totalAmount && parsed.totalAmount > 0 ? parsed.totalAmount : computedTotal;

    const status: QuoteStatus = parseErrorMsg
      ? 'UNREADABLE'
      : items.length === 0
        ? 'UNREADABLE'
        : 'PENDING';

    const effectiveParseError =
      parseErrorMsg ||
      (items.length === 0
        ? 'Belgeden ürün satırı çıkarılamadı. Lütfen belgeyi açıp elle düzeltin veya Tekrar Oku deyin.'
        : null);

    const customerFallback =
      body.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Yüklenen Teklif';
    const customerName = parsed?.customerName?.trim() || customerFallback;
    const documentDate = parsed?.documentDate || getTashkentDateString();
    const currency: Currency = parsed?.currency || 'USD';

    const createdId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(quotes)
        .values({
          type: 'INCOMING_QUOTE',
          customerName,
          referenceNo: refNo,
          documentDate,
          currency,
          totalAmount: totalAmount.toFixed(4),
          status,
          operatorName,
          notes: '',
          evaluationNote: '',
          fileName: body.fileName,
          fileHash,
          parseError: effectiveParseError,
          requestId: body.requestId ?? null,
        })
        .returning();

      if (items.length > 0) {
        await tx.insert(quoteItems).values(
          items.map((i) => ({
            quoteId: created.id,
            stockId: i.stockId,
            code: i.code,
            name: i.name,
            unit: i.unit,
            quantity: i.quantity,
            unitPrice: i.unitPrice.toFixed(4),
            currency,
            lineTotal: (i.quantity * i.unitPrice).toFixed(4),
          })),
        );
      }

      await tx.insert(quoteAttachments).values({
        quoteId: created.id,
        fileName: body.fileName,
        mimeType: body.mimeType,
        fileSizeBytes: body.fileSizeBytes ?? decodedBytes,
        fileDataBase64: body.data,
      });

      if (body.requestId) {
        await tx
          .insert(idempotencyKeys)
          .values({
            requestId: body.requestId,
            endpoint,
            responseJson: { quoteId: created.id, duplicateWarning, parseWarning: effectiveParseError },
          })
          .onConflictDoNothing();
      }
      return created.id;
    });

    const quote = await loadSingleQuoteWithItems(createdId);
    res.status(201).json({
      quote,
      duplicateWarning,
      parseWarning: effectiveParseError,
    });
  } catch (err) {
    handleApiError(res, err, 'Teklif yüklenip arşivlenemedi.');
  }
});

app.post('/api/quotes/:id/reparse', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const [existing] = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Teklif bulunamadı.' });
      return;
    }
    if (existing.status === 'APPROVED') {
      res.status(409).json({ error: 'Onaylanmış teklif yeniden okunamaz.' });
      return;
    }

    const [att] = await db
      .select()
      .from(quoteAttachments)
      .where(eq(quoteAttachments.quoteId, id))
      .orderBy(desc(quoteAttachments.createdAt))
      .limit(1);
    if (!att) {
      res.status(404).json({ error: 'Bu teklife ait saklanan belge bulunamadı.' });
      return;
    }

    let parsed: Awaited<ReturnType<typeof extractQuoteFromDocument>> | null = null;
    let parseWarning: string | null = null;
    try {
      parsed = await extractQuoteFromDocument(att.fileDataBase64, att.mimeType, att.fileName);
    } catch (err) {
      parseWarning = err instanceof Error ? err.message : 'Belge yeniden okunamadı.';
    }

    if (!parsed) {
      await db
        .update(quotes)
        .set({ status: 'UNREADABLE', parseError: parseWarning, updatedAt: new Date() })
        .where(eq(quotes.id, id));
      const quote = await loadSingleQuoteWithItems(id);
      res.json({ quote, parseWarning });
      return;
    }

    const activeStocks = await db.select().from(stocks).where(eq(stocks.isArchived, false));
    const items = parsed.items.map((item) => {
      const best = findBestStockMatchSmart(activeStocks, item.code, item.name);
      return {
        stockId: best?.stock.id ?? null,
        code: (item.code || best?.stock.code || '').trim().toUpperCase(),
        name: (item.name || best?.stock.name || item.code || 'Parça').trim(),
        unit: (item.unit || best?.stock.unit || 'Adet').trim() || 'Adet',
        quantity: Math.max(1, Math.round(item.quantity || 1)),
        unitPrice: Math.max(0, Number(item.unitPrice) || 0),
      };
    });
    const computedTotal = items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
    const totalAmount = parsed.totalAmount && parsed.totalAmount > 0 ? parsed.totalAmount : computedTotal;
    const nextStatus: QuoteStatus = items.length > 0 ? 'PENDING' : 'UNREADABLE';
    const nextErr = items.length > 0 ? null : 'Belgeden ürün satırı çıkarılamadı.';

    await db.transaction(async (tx) => {
      await tx
        .update(quotes)
        .set({
          customerName: parsed!.customerName || existing.customerName,
          referenceNo: parsed!.referenceNo || existing.referenceNo,
          documentDate: parsed!.documentDate || existing.documentDate,
          currency: parsed!.currency || existing.currency,
          totalAmount: totalAmount.toFixed(4),
          status: nextStatus,
          parseError: nextErr,
          updatedAt: new Date(),
        })
        .where(eq(quotes.id, id));

      await tx.delete(quoteItems).where(eq(quoteItems.quoteId, id));
      if (items.length > 0) {
        await tx.insert(quoteItems).values(
          items.map((i) => ({
            quoteId: id,
            stockId: i.stockId,
            code: i.code,
            name: i.name,
            unit: i.unit,
            quantity: i.quantity,
            unitPrice: i.unitPrice.toFixed(4),
            currency: parsed!.currency,
            lineTotal: (i.quantity * i.unitPrice).toFixed(4),
          })),
        );
      }
    });

    const quote = await loadSingleQuoteWithItems(id);
    res.json({ quote, parseWarning: nextErr });
  } catch (err) {
    handleApiError(res, err, 'Belge yeniden okunamadı.');
  }
});

app.get('/api/quotes/:id/attachment', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const [att] = await db
      .select()
      .from(quoteAttachments)
      .where(eq(quoteAttachments.quoteId, id))
      .orderBy(desc(quoteAttachments.createdAt))
      .limit(1);
    if (!att) {
      res.status(404).json({ error: 'Bu teklife ait orijinal belge bulunamadı.' });
      return;
    }
    res.json({
      attachment: {
        id: att.id,
        quoteId: att.quoteId,
        fileName: att.fileName,
        mimeType: att.mimeType,
        fileSizeBytes: att.fileSizeBytes,
        fileDataBase64: att.fileDataBase64,
        createdAt: att.createdAt.toISOString(),
      },
    });
  } catch (err) {
    handleApiError(res, err, 'Belge alınamadı.');
  }
});

app.get('/api/quotes', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const statusParam = typeof req.query['status'] === 'string' ? req.query['status'].toUpperCase() : '';
    const filter = VALID_QUOTE_STATUSES.has(statusParam as QuoteStatus)
      ? (statusParam as QuoteStatus)
      : undefined;
    const list = await loadQuotesWithItems(filter);
    res.json({ quotes: list });
  } catch (err) {
    handleApiError(res, err, 'Teklifler alınamadı.');
  }
});

app.get('/api/quotes/by-ref/:ref', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const ref = String(req.params['ref'] || '').trim();
    if (!ref) {
      res.status(400).json({ error: 'Referans numarası girin.' });
      return;
    }
    const qRows = await db
      .select()
      .from(quotes)
      .where(ilike(quotes.referenceNo, `%${ref}%`))
      .orderBy(desc(quotes.createdAt));

    const matchedQuotes = await mapQuoteRows(qRows);
    const matchedSales = await db
      .select()
      .from(sales)
      .where(ilike(sales.referenceNo, `%${ref}%`))
      .orderBy(desc(sales.saleDate));

    res.json({ quotes: matchedQuotes, sales: matchedSales });
  } catch (err) {
    handleApiError(res, err, 'Referans araması yapılamadı.');
  }
});

app.post('/api/quotes', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = z
      .object({
        type: quoteTypeSchema.default('INCOMING_QUOTE'),
        customerName: z.string().trim().min(1, 'Müşteri adı zorunludur.').max(200),
        referenceNo: z.string().max(120).default(''),
        documentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        currency: currencySchema,
        operatorName: operatorSchema,
        notes: z.string().max(1000).default(''),
        evaluationNote: z.string().max(1000).default(''),
        fileName: z.string().max(240).default(''),
        decision: quoteStatusSchema.default('PENDING'),
        requestId: z.string().min(4).max(120).optional(),
        items: z
          .array(
            z.object({
              stockId: z.string().uuid().nullable().optional(),
              code: z.string().max(120).default(''),
              name: z.string().trim().min(1).max(200),
              unit: z.string().max(40).default('Adet'),
              quantity: z.number().int().min(1),
              unitPrice: z.number().min(0),
            }),
          )
          .min(1, 'En az bir stok satırı olmalıdır.'),
      })
      .parse(req.body);

    const endpoint = 'POST:/api/quotes';
    const cached = await checkIdempotency(body.requestId, endpoint);
    if (cached) {
      res.json(cached);
      return;
    }

    const totalAmount = body.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);

    const createdId = await db.transaction(async (tx) => {
      const initialStatus: QuoteStatus =
        body.decision === 'APPROVED' ? 'PENDING' : body.decision;

      const [created] = await tx
        .insert(quotes)
        .values({
          type: body.type,
          customerName: body.customerName,
          referenceNo: body.referenceNo.trim().toUpperCase(),
          documentDate: body.documentDate,
          currency: body.currency,
          totalAmount: totalAmount.toFixed(4),
          status: initialStatus,
          operatorName: body.operatorName,
          notes: body.notes.trim(),
          evaluationNote: body.evaluationNote.trim(),
          fileName: body.fileName.trim(),
          decidedBy: initialStatus === 'REJECTED' ? body.operatorName : null,
          decidedAt: initialStatus === 'REJECTED' ? new Date() : null,
          requestId: body.requestId ?? null,
        })
        .returning();

      await tx.insert(quoteItems).values(
        body.items.map((i) => ({
          quoteId: created.id,
          stockId: i.stockId ?? null,
          code: i.code.trim().toUpperCase(),
          name: i.name,
          unit: i.unit || 'Adet',
          quantity: i.quantity,
          unitPrice: i.unitPrice.toFixed(4),
          currency: body.currency,
          lineTotal: (i.quantity * i.unitPrice).toFixed(4),
        })),
      );

      if (body.requestId) {
        await tx
          .insert(idempotencyKeys)
          .values({
            requestId: body.requestId,
            endpoint,
            responseJson: { quoteId: created.id },
          })
          .onConflictDoNothing();
      }
      return created.id;
    });

    if (body.decision === 'APPROVED') {
      const out = await approveQuoteAtomically(createdId, body.operatorName, body.requestId, 'strict');
      res.status(201).json({ quote: out.quote, saleId: out.saleId });
      return;
    }

    const saved = await loadSingleQuoteWithItems(createdId);
    res.status(201).json({ quote: saved });
  } catch (err) {
    handleApiError(res, err, 'Teklif kaydedilemedi.');
  }
});

app.put('/api/quotes/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        customerName: z.string().trim().min(1, 'Müşteri adı zorunludur.').max(200),
        referenceNo: z.string().max(120).default(''),
        documentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        currency: currencySchema,
        notes: z.string().max(1000).default(''),
        evaluationNote: z.string().max(1000).optional(),
        items: z
          .array(
            z.object({
              stockId: z.string().uuid().nullable().optional(),
              code: z.string().max(120).default(''),
              name: z.string().trim().min(1).max(200),
              unit: z.string().max(40).default('Adet'),
              quantity: z.number().int().min(1),
              unitPrice: z.number().min(0),
            }),
          )
          .min(1, 'En az bir parça satırı olmalıdır.'),
      })
      .parse(req.body);

    const [existing] = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Teklif bulunamadı.' });
      return;
    }
    if (existing.status === 'APPROVED') {
      res.status(409).json({ error: 'Onaylanmış teklif düzenlenemez.' });
      return;
    }

    const activeStocks = await db.select().from(stocks).where(eq(stocks.isArchived, false));
    const totalAmount = body.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);

    await db.transaction(async (tx) => {
      await tx
        .update(quotes)
        .set({
          customerName: body.customerName,
          referenceNo: body.referenceNo.trim().toUpperCase(),
          documentDate: body.documentDate,
          currency: body.currency,
          totalAmount: totalAmount.toFixed(4),
          notes: body.notes.trim(),
          evaluationNote:
            body.evaluationNote !== undefined ? body.evaluationNote.trim() : existing.evaluationNote,
          status: existing.status === 'UNREADABLE' ? 'PENDING' : existing.status,
          parseError: existing.status === 'UNREADABLE' ? null : existing.parseError,
          updatedAt: new Date(),
        })
        .where(eq(quotes.id, id));

      await tx.delete(quoteItems).where(eq(quoteItems.quoteId, id));
      await tx.insert(quoteItems).values(
        body.items.map((i) => {
          const resolvedStockId =
            i.stockId ?? findBestStockMatchSmart(activeStocks, i.code, i.name)?.stock.id ?? null;
          return {
            quoteId: id,
            stockId: resolvedStockId,
            code: i.code.trim().toUpperCase(),
            name: i.name,
            unit: i.unit || 'Adet',
            quantity: i.quantity,
            unitPrice: i.unitPrice.toFixed(4),
            currency: body.currency,
            lineTotal: (i.quantity * i.unitPrice).toFixed(4),
          };
        }),
      );
    });

    const quote = await loadSingleQuoteWithItems(id);
    res.json({ quote });
  } catch (err) {
    handleApiError(res, err, 'Teklif güncellenemedi.');
  }
});

app.post('/api/quotes/:id/decision', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        decision: quoteStatusSchema,
        requestId: z.string().min(4).max(120).optional(),
        evaluationNote: z.string().max(1000).optional(),
        rejectionReason: z.string().max(1000).optional(),
        stockHandling: approveHandlingSchema.optional(),
      })
      .parse(req.body);

    const operatorName = req.authUser!.operatorName;
    const [current] = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
    if (!current) {
      res.status(404).json({ error: 'Teklif bulunamadı.' });
      return;
    }

    if (current.status === 'APPROVED') {
      res.status(409).json({
        error: 'Bu teklif zaten onaylanmış. İptal veya iade için bağlı satış kaydını kullanın.',
      });
      return;
    }

    if (body.evaluationNote !== undefined) {
      await db
        .update(quotes)
        .set({ evaluationNote: body.evaluationNote.trim(), updatedAt: new Date() })
        .where(eq(quotes.id, id));
    }

    if (body.decision === 'APPROVED') {
      const out = await approveQuoteAtomically(
        id,
        operatorName,
        body.requestId,
        body.stockHandling ?? 'strict',
      );
      res.json({
        quote: out.quote,
        saleId: out.saleId,
        shortageSummary: out.shortageSummary,
      });
      return;
    }

    const isReject = body.decision === 'REJECTED';
    const isReopen = body.decision === 'PENDING';
    await db
      .update(quotes)
      .set({
        status: body.decision,
        rejectionReason: isReject
          ? (body.rejectionReason ?? body.evaluationNote ?? '').trim() || null
          : isReopen
            ? null
            : current.rejectionReason,
        decidedBy: isReject ? operatorName : isReopen ? null : current.decidedBy,
        decidedAt: isReject ? new Date() : isReopen ? null : current.decidedAt,
        updatedAt: new Date(),
      })
      .where(eq(quotes.id, id));

    const updated = await loadSingleQuoteWithItems(id);
    if (isReject && updated) {
      await dispatchNotification({
        eventType: 'QUOTE',
        title: '🔴 Teklif Reddedildi',
        body: `Tesis: ${updated.customerName}${updated.referenceNo ? ` · Ref: ${updated.referenceNo}` : ''}\nReddeden: ${operatorName}${updated.rejectionReason ? `\nNeden: ${updated.rejectionReason}` : ''}`,
        target: 'BOTH',
      });
    }

    res.json({ quote: updated });
  } catch (err) {
    handleApiError(res, err, 'Teklif kararı işlenemedi.');
  }
});

app.patch('/api/quotes/:id/note', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const body = z.object({ evaluationNote: z.string().max(1000) }).parse(req.body);
    const [updated] = await db
      .update(quotes)
      .set({ evaluationNote: body.evaluationNote.trim(), updatedAt: new Date() })
      .where(eq(quotes.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Teklif bulunamadı.' });
      return;
    }
    const quote = await loadSingleQuoteWithItems(id);
    res.json({ quote });
  } catch (err) {
    handleApiError(res, err, 'Değerlendirme notu kaydedilemedi.');
  }
});

app.delete('/api/quotes/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const [existing] = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Teklif bulunamadı.' });
      return;
    }
    if (existing.status === 'APPROVED') {
      res.status(409).json({
        error: 'Onaylanmış teklifler arşivden silinemez. Satış iadesi için bağlı satış kaydını kullanın.',
      });
      return;
    }
    await db.delete(quotes).where(eq(quotes.id, id));
    res.json({ ok: true });
  } catch (err) {
    handleApiError(res, err, 'Teklif arşivden silinemedi.');
  }
});

// --- İş Paylaşımı (Hem /api/work-orders hem /api/tasks alias) ---

app.get(['/api/work-orders', '/api/tasks'], requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const list = await loadWorkOrdersWithParts();
    res.json({ workOrders: list, tasks: list });
  } catch (err) {
    handleApiError(res, err, 'İş emirleri alınamadı.');
  }
});

const woPartInput = z.object({ stockId: z.string().uuid(), quantity: z.number().int().min(1) });

app.post(['/api/work-orders', '/api/tasks'], requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = z
      .object({
        direction: directionSchema.default('DISPATCH'),
        requestType: requestTypeSchema.default('Servis Talebi'),
        title: z.string().trim().min(1, 'Görev başlığı zorunludur.').max(200),
        customerName: z.string().trim().min(1, 'Tesis / müşteri adı zorunludur.').max(200),
        contactInfo: z.string().max(200).default(''),
        assignee: operatorSchema,
        priority: prioritySchema.default('Normal'),
        status: statusSchema.default('Beklemede'),
        notes: z.string().max(2000).default(''),
        elapsedSeconds: z.number().int().min(0).default(0),
        parts: z.array(woPartInput).default([]),
        requestId: z.string().min(4).max(120).optional(),
      })
      .parse(req.body);

    const createdBy = req.authUser!.operatorName;

    const woId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(workOrders)
        .values({
          direction: body.direction,
          requestType: body.requestType,
          title: body.title,
          customerName: body.customerName,
          contactInfo: body.contactInfo.trim(),
          assignee: body.assignee,
          createdBy,
          priority: body.priority,
          status: body.status,
          notes: body.notes.trim(),
          elapsedSeconds: body.elapsedSeconds,
          requestId: body.requestId ?? null,
        })
        .returning();

      if (body.parts.length > 0) {
        const stockRows = await tx
          .select()
          .from(stocks)
          .where(inArray(stocks.id, body.parts.map((p) => p.stockId)));
        const byId = new Map(stockRows.map((s) => [s.id, s]));

        await tx.insert(workOrderParts).values(
          body.parts
            .filter((p) => byId.has(p.stockId))
            .map((p) => {
              const s = byId.get(p.stockId)!;
              return {
                workOrderId: created.id,
                stockId: s.id,
                stockCode: (s.code ?? '').toUpperCase(),
                stockName: s.name,
                unit: s.unit,
                quantity: p.quantity,
                deducted: false,
              };
            }),
        );
      }

      return created.id;
    });

    const isRequest = body.direction === 'REQUEST';
    await dispatchNotification({
      eventType: 'TASK',
      title: isRequest ? '📥 Sahadan Talep (Ömer → Kamil)' : '⚡ Yeni Görev Atandı (Kamil → Ömer)',
      body: `Tesis: ${body.customerName}\nGörev: ${body.title}\nTür: ${body.requestType} · Öncelik: ${body.priority}${body.contactInfo ? `\nYetkili/Tel: ${body.contactInfo}` : ''}${body.notes ? `\nNot: ${body.notes}` : ''}`,
      target: isRequest ? 'KAMIL' : 'OMER',
    });

    const all = await loadWorkOrdersWithParts();
    const wo = all.find((w) => w.id === woId) ?? null;
    res.status(201).json({ workOrder: wo, task: wo });
  } catch (err) {
    handleApiError(res, err, 'İş emri oluşturulamadı.');
  }
});

app.put(['/api/work-orders/:id', '/api/tasks/:id'], requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        title: z.string().trim().min(1).max(200),
        customerName: z.string().trim().min(1).max(200),
        contactInfo: z.string().max(200).default(''),
        requestType: requestTypeSchema.default('Servis Talebi'),
        assignee: operatorSchema,
        priority: prioritySchema,
        status: statusSchema,
        notes: z.string().max(2000).default(''),
        elapsedSeconds: z.number().int().min(0).optional(),
        parts: z.array(woPartInput).optional(),
      })
      .parse(req.body);

    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(workOrders).where(eq(workOrders.id, id)).for('update');
      if (!current) throw new AppHttpError(404, 'İş emri bulunamadı.');

      const updateFields: Partial<typeof workOrders.$inferInsert> = {
        title: body.title,
        customerName: body.customerName,
        contactInfo: body.contactInfo.trim(),
        requestType: body.requestType,
        assignee: body.assignee,
        priority: body.priority,
        status: body.status,
        notes: body.notes.trim(),
        updatedAt: new Date(),
      };
      if (body.elapsedSeconds !== undefined) {
        updateFields.elapsedSeconds = body.elapsedSeconds;
        if (current.timerStartedAt) updateFields.timerStartedAt = new Date();
      }
      if (body.status === 'Tamamlandı' && !current.completedAt) {
        updateFields.completedAt = new Date();
      } else if (body.status !== 'Tamamlandı') {
        updateFields.completedAt = null;
      }

      await tx.update(workOrders).set(updateFields).where(eq(workOrders.id, id));

      if (body.parts !== undefined && !current.partsDeducted) {
        await tx.delete(workOrderParts).where(eq(workOrderParts.workOrderId, id));
        if (body.parts.length > 0) {
          const stockRows = await tx
            .select()
            .from(stocks)
            .where(inArray(stocks.id, body.parts.map((p) => p.stockId)));
          const byId = new Map(stockRows.map((s) => [s.id, s]));
          await tx.insert(workOrderParts).values(
            body.parts
              .filter((p) => byId.has(p.stockId))
              .map((p) => {
                const s = byId.get(p.stockId)!;
                return {
                  workOrderId: id,
                  stockId: s.id,
                  stockCode: (s.code ?? '').toUpperCase(),
                  stockName: s.name,
                  unit: s.unit,
                  quantity: p.quantity,
                  deducted: false,
                };
              }),
          );
        }
      }
    });

    const all = await loadWorkOrdersWithParts();
    const wo = all.find((w) => w.id === id) ?? null;
    res.json({ workOrder: wo, task: wo });
  } catch (err) {
    handleApiError(res, err, 'İş emri güncellenemedi.');
  }
});

app.post('/api/work-orders/:id/timer', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const { action } = z.object({ action: z.enum(['acknowledge', 'start', 'pause', 'stop']) }).parse(req.body);
    const actor = req.authUser!.operatorName;

    let notifyTitle = '';
    let notifyBody = '';

    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(workOrders).where(eq(workOrders.id, id)).for('update');
      if (!current) throw new AppHttpError(404, 'İş emri bulunamadı.');

      const now = new Date();
      let elapsed = current.elapsedSeconds;
      if (current.timerStartedAt) {
        elapsed += Math.max(0, Math.floor((now.getTime() - current.timerStartedAt.getTime()) / 1000));
      }

      if (action === 'acknowledge') {
        await tx
          .update(workOrders)
          .set({ status: 'Alındı', acknowledgedAt: now, updatedAt: now })
          .where(eq(workOrders.id, id));
        notifyTitle = '👍 Görev Alındı';
        notifyBody = `${actor}: "${current.title}" (${current.customerName}) görevini aldı.`;
      } else if (action === 'start') {
        await tx
          .update(workOrders)
          .set({
            timerStartedAt: current.timerStartedAt ?? now,
            status: 'Devam Ediyor',
            acknowledgedAt: current.acknowledgedAt ?? now,
            updatedAt: now,
          })
          .where(eq(workOrders.id, id));
        notifyTitle = '🔍 Müdahale Başladı';
        notifyBody = `${actor}: "${current.title}" (${current.customerName}) için ilgilenmeye başladı.`;
      } else if (action === 'pause') {
        await tx
          .update(workOrders)
          .set({ elapsedSeconds: elapsed, timerStartedAt: null, updatedAt: now })
          .where(eq(workOrders.id, id));
      } else {
        await tx
          .update(workOrders)
          .set({
            elapsedSeconds: elapsed,
            timerStartedAt: null,
            status: 'Tamamlandı',
            completedAt: now,
            updatedAt: now,
          })
          .where(eq(workOrders.id, id));
        notifyTitle = '✅ İş Tamamlandı';
        notifyBody = `${actor}: "${current.title}" (${current.customerName})\nGeçen süre: ${formatDurationTurkish(elapsed)}`;
      }
    });

    if (notifyTitle) {
      await dispatchNotification({
        eventType: 'TASK',
        title: notifyTitle,
        body: notifyBody,
        target: action === 'stop' ? 'BOTH' : 'KAMIL',
      });
    }

    const all = await loadWorkOrdersWithParts();
    res.json({ workOrder: all.find((w) => w.id === id) ?? null });
  } catch (err) {
    handleApiError(res, err, 'Kronometre güncellenemedi.');
  }
});

app.post('/api/work-orders/:id/complete', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        deductParts: z.boolean().default(false),
        requestId: z.string().min(4).max(120).optional(),
      })
      .parse(req.body);
    const operatorName = req.authUser!.operatorName;

    const info = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(workOrders).where(eq(workOrders.id, id)).for('update');
      if (!current) throw new AppHttpError(404, 'İş emri bulunamadı.');

      const now = new Date();
      let elapsed = current.elapsedSeconds;
      if (current.timerStartedAt) {
        elapsed += Math.max(0, Math.floor((now.getTime() - current.timerStartedAt.getTime()) / 1000));
      }

      let anyDeducted = current.partsDeducted;
      if (body.deductParts) {
        const parts = await tx
          .select()
          .from(workOrderParts)
          .where(and(eq(workOrderParts.workOrderId, id), eq(workOrderParts.deducted, false)));
        if (parts.length > 0) {
          const neededMap = new Map<string, number>();
          for (const p of parts) neededMap.set(p.stockId, (neededMap.get(p.stockId) ?? 0) + p.quantity);

          const lockedStocks = await tx
            .select()
            .from(stocks)
            .where(inArray(stocks.id, Array.from(neededMap.keys())))
            .for('update');
          const stockById = new Map(lockedStocks.map((s) => [s.id, s]));

          for (const [sid, qty] of neededMap.entries()) {
            const s = stockById.get(sid);
            if (!s || s.isArchived) throw new AppHttpError(404, 'Parça aktif stokta bulunamadı.');
            if (s.quantity < qty) {
              throw new AppHttpError(
                409,
                `Yetersiz stok: "${s.code || ''} ${s.name}" — mevcut ${s.quantity} ${s.unit}.`,
              );
            }
          }

          for (const [sid, qty] of neededMap.entries()) {
            const s = stockById.get(sid)!;
            const nextQty = s.quantity - qty;
            await tx.update(stocks).set({ quantity: nextQty, updatedAt: now }).where(eq(stocks.id, sid));
            await tx.insert(stockMovements).values({
              stockId: sid,
              type: 'WORK_ORDER',
              previousQty: s.quantity,
              newQty: nextQty,
              deltaQty: -qty,
              reason: `İş emri: ${current.title} (${current.customerName})`,
              notes: current.notes,
              operatorName,
              referenceType: 'WORK_ORDER',
              referenceId: id,
              requestId: body.requestId ?? null,
            });
          }

          await tx
            .update(workOrderParts)
            .set({ deducted: true })
            .where(eq(workOrderParts.workOrderId, id));
          anyDeducted = true;
        }
      }

      await tx
        .update(workOrders)
        .set({
          elapsedSeconds: elapsed,
          timerStartedAt: null,
          status: 'Tamamlandı',
          completedAt: now,
          partsDeducted: anyDeducted,
          updatedAt: now,
        })
        .where(eq(workOrders.id, id));

      return { title: current.title, customer: current.customerName, elapsed };
    });

    await dispatchNotification({
      eventType: 'TASK',
      title: '✅ İşi Tamamladım',
      body: `Görev: ${info.title}\nTesis: ${info.customer}\nMüdahale Süresi: ${formatDurationTurkish(info.elapsed)}\nTamamlayan: ${operatorName}`,
      target: 'BOTH',
    });

    const all = await loadWorkOrdersWithParts();
    res.json({ workOrder: all.find((w) => w.id === id) ?? null });
  } catch (err) {
    handleApiError(res, err, 'İş emri tamamlanamadı.');
  }
});

app.delete('/api/work-orders/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params['id']);
    const returnParts = req.query['returnParts'] !== 'false';
    const operatorName = req.authUser!.operatorName;

    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(workOrders).where(eq(workOrders.id, id)).for('update');
      if (!current) throw new AppHttpError(404, 'İş emri bulunamadı.');

      if (returnParts) {
        const deductedParts = await tx
          .select()
          .from(workOrderParts)
          .where(and(eq(workOrderParts.workOrderId, id), eq(workOrderParts.deducted, true)));
        if (deductedParts.length > 0) {
          const lockedStocks = await tx
            .select()
            .from(stocks)
            .where(inArray(stocks.id, deductedParts.map((p) => p.stockId)))
            .for('update');
          const byId = new Map(lockedStocks.map((s) => [s.id, s]));
          for (const p of deductedParts) {
            const s = byId.get(p.stockId);
            if (!s) continue;
            const nextQty = s.quantity + p.quantity;
            await tx.update(stocks).set({ quantity: nextQty, updatedAt: new Date() }).where(eq(stocks.id, s.id));
            await tx.insert(stockMovements).values({
              stockId: s.id,
              type: 'WORK_ORDER_RETURN',
              previousQty: s.quantity,
              newQty: nextQty,
              deltaQty: p.quantity,
              reason: `İş emri silindi/iade: ${current.title}`,
              notes: '',
              operatorName,
              referenceType: 'WORK_ORDER',
              referenceId: id,
            });
          }
        }
      }
      await tx.delete(workOrders).where(eq(workOrders.id, id));
    });

    res.json({ ok: true });
  } catch (err) {
    handleApiError(res, err, 'İş emri silinemedi.');
  }
});

// --- Raporlar (Asia/Tashkent UTC+5) ---

app.get('/api/reports', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const mode = String(req.query['mode'] || 'weekly');
    let startDate: string;
    let endDate: string;

    if (mode === 'all') {
      startDate = '2020-01-01';
      endDate = getTashkentDateString();
    } else if (mode === 'monthly') {
      ({ startDate, endDate } = getMonthlyReportRange());
    } else if (mode === 'custom') {
      const s = String(req.query['start'] || '');
      const e = String(req.query['end'] || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) {
        res.status(400).json({ error: 'Geçerli başlangıç ve bitiş tarihi seçin.' });
        return;
      }
      startDate = s <= e ? s : e;
      endDate = s <= e ? e : s;
    } else {
      ({ startDate, endDate } = getWeeklyReportRange());
    }

    const filteredSaleRows = await db
      .select()
      .from(sales)
      .where(and(gte(sales.saleDate, startDate), lte(sales.saleDate, endDate)))
      .orderBy(desc(sales.saleDate), desc(sales.createdAt));

    const saleIds = filteredSaleRows.map((s) => s.id);
    const filteredSaleItems =
      saleIds.length > 0
        ? await db.select().from(saleItems).where(inArray(saleItems.saleId, saleIds))
        : [];

    const itemsBySale = new Map<string, SaleItem[]>();
    for (const item of filteredSaleItems) {
      const list = itemsBySale.get(item.saleId) ?? [];
      list.push({
        id: item.id,
        saleId: item.saleId,
        stockId: item.stockId,
        stockCode: item.stockCode,
        stockName: item.stockName,
        category: item.category,
        unit: item.unit,
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice),
        currency: item.currency as Currency,
        lineTotal: Number(item.lineTotal),
      });
      itemsBySale.set(item.saleId, list);
    }

    const reportSales: SaleRecord[] = filteredSaleRows.map((s) => ({
      id: s.id,
      customerName: s.customerName,
      referenceNo: s.referenceNo,
      saleDate: s.saleDate,
      currency: s.currency as Currency,
      totalAmount: Number(s.totalAmount),
      operatorName: (s.operatorName === 'Kamil' ? 'Kamil' : 'Ömer') as OperatorName,
      notes: s.notes,
      sourceQuote: s.sourceQuote,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
      items: itemsBySale.get(s.id) ?? [],
    }));

    const currencyMap = new Map<Currency, { total: number; count: number }>();
    for (const s of reportSales) {
      const cur = currencyMap.get(s.currency) ?? { total: 0, count: 0 };
      cur.total += s.totalAmount;
      cur.count += 1;
      currencyMap.set(s.currency, cur);
    }
    const currencyTotals = CURRENCIES.filter((c) => currencyMap.has(c)).map((c) => ({
      currency: c,
      total: Number(currencyMap.get(c)!.total.toFixed(4)),
      count: currencyMap.get(c)!.count,
    }));

    const catMap = new Map<string, { totalQty: number; byCurrency: Record<string, number> }>();
    const partMap = new Map<
      string,
      { stockId: string; stockCode: string; stockName: string; category: string; totalQty: number; unit: string }
    >();
    let totalSoldQty = 0;

    for (const item of filteredSaleItems) {
      totalSoldQty += item.quantity;
      const catEntry = catMap.get(item.category) ?? { totalQty: 0, byCurrency: {} };
      catEntry.totalQty += item.quantity;
      catEntry.byCurrency[item.currency] =
        (catEntry.byCurrency[item.currency] ?? 0) + Number(item.lineTotal);
      catMap.set(item.category, catEntry);

      const partEntry = partMap.get(item.stockId) ?? {
        stockId: item.stockId,
        stockCode: item.stockCode,
        stockName: item.stockName,
        category: item.category,
        totalQty: 0,
        unit: item.unit,
      };
      partEntry.totalQty += item.quantity;
      partMap.set(item.stockId, partEntry);
    }

    const facilitiesServed = new Set(
      reportSales.map((s) => s.customerName.trim().toLowerCase()).filter(Boolean),
    ).size;

    const [activeStockRows, historyIds, allWorkOrders] = await Promise.all([
      db.select().from(stocks).where(eq(stocks.isArchived, false)).orderBy(stocks.name),
      getStockIdsWithHistory(),
      loadWorkOrdersWithParts(),
    ]);

    const periodWorkOrders = allWorkOrders.filter((w) => {
      const d = getTashkentDateString(w.createdAt);
      return d >= startDate && d <= endDate;
    });

    const data: ReportData = {
      startDate,
      endDate,
      totalSoldQty,
      facilitiesServed,
      currencyTotals,
      categoryBreakdown: Array.from(catMap.entries()).map(([category, v]) => ({
        category,
        totalQty: v.totalQty,
        byCurrency: v.byCurrency,
      })),
      topParts: Array.from(partMap.values())
        .sort((a, b) => b.totalQty - a.totalQty)
        .slice(0, 5),
      sales: reportSales,
      activeStocks: activeStockRows.map((row) => mapStockRow(row, historyIds.has(row.id))),
      workOrders: periodWorkOrders,
    };

    res.json({ report: data });
  } catch (err) {
    handleApiError(res, err, 'Rapor oluşturulamadı.');
  }
});

// --- Telegram Bot Webhook (Alt Menü Çubuğu, Stoklar, Katalog, Satış, Teklif & inline butonlar) ---

const BOT_STOCK_PAGE_SIZE = 6;
type BotStockRow = typeof stocks.$inferSelect;

function getStockStatusIcon(qty: number, minStock: number): string {
  if (qty <= 0) return '⛔';
  if (minStock > 0 && qty <= minStock) return '🟡';
  return '🟢';
}

function normalizeBotStockCat(raw: string): string {
  if (
    raw === 'zero' ||
    raw === 'critical' ||
    raw === 'Mekatronik' ||
    raw === 'Elektronik' ||
    raw === 'Kontrolörler'
  ) {
    return raw;
  }
  return 'all';
}

function getBotStockCatLabel(catKey: string): string {
  if (catKey === 'zero') return 'Stokta Bulunmayan';
  if (catKey === 'critical') return 'Kritik Stok';
  if (catKey === 'all') return 'Tüm Stoklar';
  return catKey;
}

function filterStocksByBotCat(rows: BotStockRow[], catKey: string): BotStockRow[] {
  if (catKey === 'zero') return rows.filter((s) => s.quantity <= 0);
  if (catKey === 'critical') {
    return rows.filter((s) => s.quantity <= 0 || (s.minStock > 0 && s.quantity <= s.minStock));
  }
  if (catKey === 'all') return rows;
  return rows.filter((s) => s.category === catKey);
}

function buildStockOverviewPayload(activeRows: BotStockRow[]): {
  text: string;
  replyMarkup?: Record<string, unknown>;
} {
  if (activeRows.length === 0) {
    return {
      text: [
        '📦 Depoda henüz kayıtlı stok bulunmuyor.',
        '',
        'İlk stoklarınızı uygulamadan Excel olarak içe aktarabilir veya tek tek ekleyebilirsiniz.',
      ].join('\n'),
      replyMarkup: getMiniAppInlineMarkup('📱 Uygulamayı Aç ve Excel Yükle'),
    };
  }

  const totalQty = activeRows.reduce((sum, s) => sum + s.quantity, 0);
  const zeroCnt = activeRows.filter((s) => s.quantity <= 0).length;
  const lowCnt = activeRows.filter((s) => s.quantity > 0 && s.minStock > 0 && s.quantity <= s.minStock).length;
  const mekCnt = activeRows.filter((s) => s.category === 'Mekatronik').length;
  const eleCnt = activeRows.filter((s) => s.category === 'Elektronik').length;
  const konCnt = activeRows.filter((s) => s.category === 'Kontrolörler').length;

  const text = [
    '📦 Stok Yönetimi',
    `• Aktif Stok: ${activeRows.length}  |  Toplam Adet: ${totalQty}`,
    `• Stokta Yok: ${zeroCnt}  |  Alt Sınırda: ${lowCnt}`,
    '',
    'Görüntülemek için bir kategori seçin veya doğrudan kod/ad arayın (örn: /stok 91661):',
  ].join('\n');

  const inlineRows: Array<Array<Record<string, unknown>>> = [
    [
      { text: `Tümü (${activeRows.length})`, callback_data: 'stk_cat:all:0' },
      { text: `⛔ Yok (${zeroCnt})`, callback_data: 'stk_cat:zero:0' },
    ],
    [
      { text: `Mekatronik (${mekCnt})`, callback_data: 'stk_cat:Mekatronik:0' },
      { text: `Elektronik (${eleCnt})`, callback_data: 'stk_cat:Elektronik:0' },
    ],
    [{ text: `Kontrolörler (${konCnt})`, callback_data: 'stk_cat:Kontrolörler:0' }],
  ];
  const miniAppUrl = getMiniAppUrl();
  if (miniAppUrl) {
    inlineRows.push([{ text: '📱 Uygulamada Aç', web_app: { url: miniAppUrl } }]);
  }

  return { text, replyMarkup: { inline_keyboard: inlineRows } };
}

function buildStockCategoryPagePayload(
  activeRows: BotStockRow[],
  rawCatKey: string,
  requestedPage: number,
): { text: string; replyMarkup: Record<string, unknown> } {
  const catKey = normalizeBotStockCat(rawCatKey);
  const filtered = filterStocksByBotCat(activeRows, catKey);
  const label = getBotStockCatLabel(catKey);

  if (filtered.length === 0) {
    return {
      text: `📦 ${label}\n\nBu görünümde kayıtlı ürün bulunmuyor.`,
      replyMarkup: {
        inline_keyboard: [[{ text: '◀ Kategorilere Dön', callback_data: 'stk_menu' }]],
      },
    };
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / BOT_STOCK_PAGE_SIZE));
  const page = Math.min(Math.max(0, requestedPage), totalPages - 1);
  const slice = filtered.slice(page * BOT_STOCK_PAGE_SIZE, (page + 1) * BOT_STOCK_PAGE_SIZE);

  const lines = slice.map((s) => {
    const icon = getStockStatusIcon(s.quantity, s.minStock);
    const shortName = s.name.length > 42 ? `${s.name.slice(0, 41)}…` : s.name;
    const loc = s.location ? ` · ${s.location}` : '';
    return `${icon} [${s.code || 'KODSUZ'}] ${shortName}\n   Adet: ${s.quantity} ${s.unit}${loc}`;
  });

  const editButtons = slice.map((s) => ({
    text: `✏️ ${s.code ? s.code.slice(0, 12) : s.name.slice(0, 12)}`,
    callback_data: `stk_card:${s.id}:${catKey}:${page}`,
  }));
  const inlineRows: Array<Array<Record<string, unknown>>> = [];
  for (let i = 0; i < editButtons.length; i += 2) {
    inlineRows.push(editButtons.slice(i, i + 2));
  }

  if (totalPages > 1) {
    const navRow: Array<Record<string, unknown>> = [];
    if (page > 0) navRow.push({ text: '◀ Önceki', callback_data: `stk_cat:${catKey}:${page - 1}` });
    navRow.push({ text: `${page + 1}/${totalPages}`, callback_data: `stk_cat:${catKey}:${page}` });
    if (page < totalPages - 1) navRow.push({ text: 'Sonraki ▶', callback_data: `stk_cat:${catKey}:${page + 1}` });
    inlineRows.push(navRow);
  }
  inlineRows.push([{ text: '◀ Kategoriler', callback_data: 'stk_menu' }]);

  const text = [
    `📦 ${label} (${filtered.length} stok · Sayfa ${page + 1}/${totalPages})`,
    '',
    lines.join('\n\n'),
  ].join('\n');

  return { text, replyMarkup: { inline_keyboard: inlineRows } };
}

function buildStockCardPayload(
  s: BotStockRow,
  catKey = 'all',
  page = 0,
): { text: string; replyMarkup: Record<string, unknown> } {
  const safeCat = normalizeBotStockCat(catKey);
  const safePage = Number.isInteger(page) && page >= 0 ? page : 0;
  const icon = getStockStatusIcon(s.quantity, s.minStock);

  return {
    text: [
      `${icon} [${s.code || 'KODSUZ'}] ${s.name}`,
      `Kategori: ${s.category} · Konum: ${s.location || '—'}`,
      `Mevcut: ${s.quantity} ${s.unit} (Alt sınır: ${s.minStock})`,
    ].join('\n'),
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '➕ +1 Ekle', callback_data: `stk_inc:${s.id}:${safeCat}:${safePage}` },
          { text: '➖ -1 Düş', callback_data: `stk_dec:${s.id}:${safeCat}:${safePage}` },
        ],
        [{ text: '◀ Listeye Dön', callback_data: `stk_cat:${safeCat}:${safePage}` }],
      ],
    },
  };
}

function normalizeTelegramInput(rawText: string): {
  command: string;
  args: string;
  plainKey: string;
} {
  // Baştaki emojileri, görünmez boşlukları ve fazla boşlukları temizle
  const cleaned = rawText
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  const lowerTr = cleaned.toLocaleLowerCase('tr-TR');
  const withoutSlash = lowerTr.startsWith('/') ? lowerTr.slice(1) : lowerTr;
  const firstSpaceIdx = withoutSlash.indexOf(' ');
  const rawToken = firstSpaceIdx === -1 ? withoutSlash : withoutSlash.slice(0, firstSpaceIdx);
  const rawArgs = firstSpaceIdx === -1 ? '' : cleaned.slice(cleaned.indexOf(' ') + 1).trim();
  // Telegram grup/özel komutlarda /menu@BotAdi biçimini destekle
  const tokenNoMention = rawToken.split('@')[0] || rawToken;

  const toAscii = (val: string) =>
    val
      .replace(/ı/g, 'i')
      .replace(/İ/g, 'i')
      .replace(/ş/g, 's')
      .replace(/ğ/g, 'g')
      .replace(/ü/g, 'u')
      .replace(/ö/g, 'o')
      .replace(/ç/g, 'c')
      .trim();

  return {
    command: toAscii(tokenNoMention),
    args: rawArgs,
    plainKey: toAscii(withoutSlash.replace(/@\S+/, '').trim()),
  };
}

async function sendTelegramWelcome(chatId: string): Promise<void> {
  const welcomeText = [
    "Eliar & Elips Depo Botu'na hoş geldin.",
    'PDF, fotoğraf veya Excel teklif dosyalarını buraya göndererek otomatik stok eşleştirmesi yapabilirsin.',
    'Hızlı işlemler için aşağıdaki alt menü çubuğunu kullanabilirsin.',
  ].join('\n');

  await sendTelegramMessage(chatId, welcomeText, getBotMainKeyboard());
}

app.post('/api/telegram/webhook', async (req: Request, res: Response) => {
  const expectedSecret = process.env['TELEGRAM_WEBHOOK_SECRET']?.trim();
  if (expectedSecret && req.header('x-telegram-bot-api-secret-token') !== expectedSecret) {
    console.warn('Telegram webhook reddedildi: secret token uyuşmuyor.');
    res.status(401).json({ ok: false });
    return;
  }

  let replyChatId = '';
  let replyFromId = '';

  try {
    const update = req.body as {
      message?: {
        chat?: { id?: number | string };
        from?: { id?: number | string };
        text?: string;
        caption?: string;
        document?: {
          file_id?: string;
          file_name?: string;
          mime_type?: string;
        };
        photo?: Array<{ file_id?: string; width?: number; height?: number }>;
      };
      callback_query?: {
        id?: string;
        from?: { id?: number | string };
        message?: { chat?: { id?: number | string }; message_id?: number };
        data?: string;
      };
    };

    replyChatId = String(
      update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? '',
    );
    replyFromId = String(update.message?.from?.id ?? update.callback_query?.from?.id ?? replyChatId);

    // --- 1) Inline Buton İşlemleri (callback_query) ---
    if (update.callback_query?.id && update.callback_query.data) {
      const cbId = update.callback_query.id;
      const fromId = String(update.callback_query.from?.id ?? '');
      const chatId = String(update.callback_query.message?.chat?.id ?? fromId);

      if (!isAuthorizedTelegramId(fromId)) {
        await answerCallbackQuery(cbId, 'Yetkisiz Telegram hesabı.');
        res.json({ ok: true });
        return;
      }

      const operator = resolveOperatorByTelegramId(fromId);
      const data = update.callback_query.data;
      const messageId = update.callback_query.message?.message_id;

      if (data === 'stk_menu') {
        const activeRows = await db
          .select()
          .from(stocks)
          .where(eq(stocks.isArchived, false))
          .orderBy(stocks.quantity, stocks.code);
        const payload = buildStockOverviewPayload(activeRows);
        await answerCallbackQuery(cbId);
        await editTelegramMessageText(chatId, messageId, payload.text, payload.replyMarkup);
      } else if (data.startsWith('stk_cat:')) {
        const [, rawCat = 'all', rawPage = '0'] = data.split(':');
        const activeRows = await db
          .select()
          .from(stocks)
          .where(eq(stocks.isArchived, false))
          .orderBy(stocks.quantity, stocks.name);
        const pageNum = Number.parseInt(rawPage, 10);
        const payload = buildStockCategoryPagePayload(
          activeRows,
          rawCat,
          Number.isFinite(pageNum) ? pageNum : 0,
        );
        await answerCallbackQuery(cbId);
        await editTelegramMessageText(chatId, messageId, payload.text, payload.replyMarkup);
      } else if (data.startsWith('stk_card:')) {
        const [, stockId = '', rawCat = 'all', rawPage = '0'] = data.split(':');
        if (z.string().uuid().safeParse(stockId).success) {
          const [s] = await db.select().from(stocks).where(eq(stocks.id, stockId)).limit(1);
          if (!s || s.isArchived) {
            await answerCallbackQuery(cbId, 'Stok kaydı bulunamadı.');
          } else {
            const pageNum = Number.parseInt(rawPage, 10);
            const payload = buildStockCardPayload(s, rawCat, Number.isFinite(pageNum) ? pageNum : 0);
            await answerCallbackQuery(cbId);
            await editTelegramMessageText(chatId, messageId, payload.text, payload.replyMarkup);
          }
        }
      } else if (data.startsWith('stk_inc:') || data.startsWith('stk_dec:')) {
        const isInc = data.startsWith('stk_inc:');
        const parts = data.split(':');
        const stockId = (parts[1] || '').trim();
        const hasContext = parts.length >= 4;
        const rawCat = parts[2] || 'all';
        const pageNum = Number.parseInt(parts[3] || '0', 10);
        if (z.string().uuid().safeParse(stockId).success) {
          const updated = await db.transaction(async (tx) => {
            const [s] = await tx.select().from(stocks).where(eq(stocks.id, stockId)).for('update');
            if (!s || s.isArchived) return null;
            if (!isInc && s.quantity < 1) return { err: 'Stok zaten 0.' as const };
            const nextQty = isInc ? s.quantity + 1 : s.quantity - 1;
            const [saved] = await tx
              .update(stocks)
              .set({ quantity: nextQty, updatedAt: new Date() })
              .where(eq(stocks.id, s.id))
              .returning();
            await tx.insert(stockMovements).values({
              stockId: s.id,
              type: isInc ? 'IN' : 'OUT',
              previousQty: s.quantity,
              newQty: nextQty,
              deltaQty: isInc ? 1 : -1,
              reason: `Telegram (${operator})`,
              notes: '',
              operatorName: operator,
            });
            return { row: saved, prev: s.quantity, next: nextQty };
          });

          if (!updated) {
            await answerCallbackQuery(cbId, 'Parça bulunamadı.');
          } else if ('err' in updated) {
            await answerCallbackQuery(cbId, updated.err);
          } else {
            await answerCallbackQuery(
              cbId,
              `${updated.row.code || updated.row.name}: ${updated.prev} → ${updated.next}`,
            );
            if (hasContext && messageId) {
              const payload = buildStockCardPayload(
                updated.row,
                rawCat,
                Number.isFinite(pageNum) ? pageNum : 0,
              );
              await editTelegramMessageText(chatId, messageId, payload.text, payload.replyMarkup);
            } else {
              await sendTelegramMessage(
                chatId,
                `${isInc ? '➕' : '➖'} [${updated.row.code}] ${updated.row.name}\nStok güncellendi: ${updated.prev} → ${updated.next} ${updated.row.unit} (${operator})`,
              );
            }
          }
        }
      } else if (data.startsWith('cat_add:')) {
        const catId = data.slice(8).trim();
        if (z.string().uuid().safeParse(catId).success) {
          const [cat] = await db.select().from(catalogItems).where(eq(catalogItems.id, catId)).limit(1);
          if (!cat) {
            await answerCallbackQuery(cbId, 'Katalog kaydı bulunamadı.');
          } else {
            const norm = cat.code.trim().toLowerCase();
            const [existing] = await db
              .select()
              .from(stocks)
              .where(eq(stocks.codeNormalized, norm))
              .limit(1);
            if (existing) {
              await answerCallbackQuery(cbId, `${cat.code} zaten stokta (${existing.quantity}).`);
            } else {
              const loc =
                cat.category === 'Elektronik'
                  ? 'Elektronik Raf'
                  : cat.category === 'Kontrolörler'
                    ? 'Kontrolör Rafı'
                    : 'Mekatronik Raf';
              await db.insert(stocks).values({
                code: cat.code.toUpperCase(),
                codeNormalized: norm,
                name: cat.name,
                category: cat.category,
                quantity: 1,
                minStock: 1,
                unit: 'Adet',
                location: loc,
                unitPrice: null,
                currency: 'USD',
                notes: `${cat.pageRef || ''} ${cat.schemaRef || ''}`.trim(),
                isArchived: false,
              });
              await answerCallbackQuery(cbId, `${cat.code} depoya eklendi (1 Adet).`);
              await sendTelegramMessage(
                chatId,
                `✅ Katalogdan depoya eklendi:\n[${cat.code}] ${cat.name}\nKategori: ${cat.category} · Konum: ${loc} · Adet: 1`,
              );
            }
          }
        }
      } else if (
        data.startsWith('qt_approve:') ||
        data.startsWith('qt_pending:') ||
        data.startsWith('qt_reject:')
      ) {
        const [action, quoteId] = data.split(':');
        if (quoteId && z.string().uuid().safeParse(quoteId).success) {
          if (action === 'qt_approve') {
            try {
              const out = await approveQuoteAtomically(quoteId, operator);
              await answerCallbackQuery(cbId, 'Teklif kabul edildi, stoktan düşüldü.');
              await sendTelegramMessage(
                chatId,
                `✅ Teklif Kabul Edildi ve Arşivlendi\nTesis: ${out.quote?.customerName || ''}${out.quote?.referenceNo ? ` · Ref: ${out.quote.referenceNo}` : ''}\nSorumlu: ${operator}\nEşleşen tüm stoklar otomatik düşülüp satışa yazıldı.`,
              );
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Stok düşümü tamamlanamadı.';
              await answerCallbackQuery(cbId, 'İşlem durduruldu.');
              await sendTelegramMessage(chatId, `⚠️ Teklif onaylanamadı:\n${msg}`);
            }
          } else if (action === 'qt_reject') {
            const [updated] = await db
              .update(quotes)
              .set({
                status: 'REJECTED',
                decidedBy: operator,
                decidedAt: new Date(),
                updatedAt: new Date(),
              })
              .where(and(eq(quotes.id, quoteId), ne(quotes.status, 'APPROVED')))
              .returning();
            if (!updated) {
              await answerCallbackQuery(cbId, 'Teklif bulunamadı veya zaten onaylanmış.');
            } else {
              await answerCallbackQuery(cbId, 'Teklif reddedildi ve arşivlendi.');
              await sendTelegramMessage(
                chatId,
                `❌ Teklif Reddedildi ve Arşivlendi\nTesis: ${updated.customerName}${updated.referenceNo ? ` · Ref: ${updated.referenceNo}` : ''}\nİşlemi yapan: ${operator}`,
              );
            }
          } else {
            const [updated] = await db
              .update(quotes)
              .set({ status: 'PENDING', decidedBy: null, decidedAt: null, updatedAt: new Date() })
              .where(and(eq(quotes.id, quoteId), ne(quotes.status, 'APPROVED')))
              .returning();
            if (!updated) {
              await answerCallbackQuery(cbId, 'Teklif bulunamadı veya zaten onaylanmış.');
            } else {
              await answerCallbackQuery(cbId, 'Teklif bekleyenler listesinde tutuluyor.');
              await sendTelegramMessage(
                chatId,
                `🟡 Teklif Müşteri Değerlendirmesinde\nTesis: ${updated.customerName}${updated.referenceNo ? ` · Ref: ${updated.referenceNo}` : ''}\nSonradan karar için /bekleyenler yazabilirsiniz.`,
              );
            }
          }
        }
      } else if (data.startsWith('wo_ack:') || data.startsWith('wo_start:') || data.startsWith('wo_done:')) {
        const [action, woId] = data.split(':');
        if (woId && z.string().uuid().safeParse(woId).success) {
          const [wo] = await db.select().from(workOrders).where(eq(workOrders.id, woId)).limit(1);
          if (!wo) {
            await answerCallbackQuery(cbId, 'Kayıt bulunamadı.');
          } else {
            const now = new Date();
            if (action === 'wo_ack') {
              await db
                .update(workOrders)
                .set({ status: 'Alındı', acknowledgedAt: now, updatedAt: now })
                .where(eq(workOrders.id, wo.id));
              await answerCallbackQuery(cbId, 'Alındı.');
            } else if (action === 'wo_start') {
              await db
                .update(workOrders)
                .set({ status: 'Devam Ediyor', timerStartedAt: wo.timerStartedAt ?? now, updatedAt: now })
                .where(eq(workOrders.id, wo.id));
              await answerCallbackQuery(cbId, 'Başlatıldı.');
            } else {
              let totalSec = wo.elapsedSeconds;
              if (wo.timerStartedAt) {
                totalSec += Math.max(0, Math.floor((now.getTime() - wo.timerStartedAt.getTime()) / 1000));
              }
              await db
                .update(workOrders)
                .set({
                  status: 'Tamamlandı',
                  timerStartedAt: null,
                  completedAt: now,
                  elapsedSeconds: totalSec,
                  updatedAt: now,
                })
                .where(eq(workOrders.id, wo.id));
              await answerCallbackQuery(cbId, 'Tamamlandı.');
            }
          }
        }
      }

      res.json({ ok: true });
      return;
    }

    // --- 2) Dosya / Fotoğraf Olarak Gönderilen Teklifleri Oku ve Tanı ---
    const incomingDoc = update.message?.document;
    const incomingPhotos = update.message?.photo;
    if ((incomingDoc?.file_id || (incomingPhotos && incomingPhotos.length > 0)) && update.message?.chat?.id) {
      const chatId = String(update.message.chat.id);
      const fromId = String(update.message.from?.id ?? chatId);

      if (!isAuthorizedTelegramId(fromId)) {
        await sendTelegramMessage(chatId, '⛔ Bu bot yalnızca yetkili Eliar & Elips personeline açıktır.');
        res.json({ ok: true });
        return;
      }

      const operator = resolveOperatorByTelegramId(fromId);
      const fileId = incomingDoc?.file_id || incomingPhotos![incomingPhotos!.length - 1]!.file_id!;
      const fileName = incomingDoc?.file_name || `teklif-${getTashkentDateString()}.jpg`;
      const mimeType = incomingDoc?.mime_type || (incomingDoc ? 'application/octet-stream' : 'image/jpeg');

      const supported =
        mimeType === 'application/pdf' ||
        mimeType.startsWith('image/') ||
        isSpreadsheetMimeOrName(mimeType, fileName);

      if (!supported) {
        await sendTelegramMessage(
          chatId,
          '⚠️ Desteklenen teklif formatları: PDF, fotoğraf/ekran görüntüsü ve Excel (.xlsx, .xls, .csv).',
        );
        res.json({ ok: true });
        return;
      }

      await sendTelegramMessage(chatId, `⏳ "${fileName}" okunuyor ve stoklarla eşleştiriliyor...`);

      const downloaded = await downloadTelegramFile(fileId);
      if (!downloaded) {
        await sendTelegramMessage(chatId, '⚠️ Dosya Telegram üzerinden indirilemedi. Lütfen tekrar gönderin.');
        res.json({ ok: true });
        return;
      }

      try {
        const effectiveMime =
          mimeType === 'application/octet-stream' && downloaded.filePath.endsWith('.pdf')
            ? 'application/pdf'
            : mimeType;
        const parsed = await extractQuoteFromDocument(downloaded.base64, effectiveMime, fileName);
        if (parsed.items.length === 0) {
          await sendTelegramMessage(chatId, '⚠️ Belgede okunabilir ürün/stok satırı bulunamadı.');
          res.json({ ok: true });
          return;
        }

        const activeStocks = await db
          .select()
          .from(stocks)
          .where(eq(stocks.isArchived, false));

        const matchedLines = parsed.items.map((item) => {
          const best = findBestStockMatchSmart(activeStocks, item.code, item.name);
          return { item, best };
        });

        const captionNote = (update.message.caption || '').trim();
        const [savedQuote] = await db
          .insert(quotes)
          .values({
            customerName: parsed.customerName || 'Telegram Teklifi',
            referenceNo: parsed.referenceNo || '',
            documentDate: parsed.documentDate || getTashkentDateString(),
            currency: parsed.currency || 'USD',
            totalAmount: '0',
            status: 'PENDING',
            operatorName: operator,
            notes: 'Telegram botuna yüklendi',
            evaluationNote: captionNote,
            fileName,
          })
          .returning();

        await db.insert(quoteItems).values(
          matchedLines.map(({ item, best }) => ({
            quoteId: savedQuote.id,
            stockId: best?.stock.id ?? null,
            code: (item.code || best?.stock.code || '').toUpperCase(),
            name: item.name || best?.stock.name || item.code,
            quantity: item.quantity,
            unitPrice: '0',
            currency: parsed.currency || 'USD',
            lineTotal: '0',
          })),
        );

        const summaryLines = matchedLines.slice(0, 20).map(({ item, best }) => {
          const status = !best
            ? '❓ Eşleşmedi'
            : best.stock.quantity >= item.quantity
              ? `✅ Stokta ${best.stock.quantity} (${best.matchedBy === 'code' ? 'kod' : 'ad'})`
              : `⚠️ Eksik (${best.stock.quantity}/${item.quantity})`;
          return `• ${item.code ? `[${item.code}] ` : ''}${item.name} × ${item.quantity} — ${status}`;
        });
        if (matchedLines.length > 20) {
          summaryLines.push(`… ve ${matchedLines.length - 20} stok daha`);
        }

        await sendTelegramMessage(
          chatId,
          [
            `📑 Teklif Tanındı ve Kaydedildi`,
            `Tesis: ${savedQuote.customerName}`,
            `Ref: ${savedQuote.referenceNo || 'Belirtilmedi'} · Tarih: ${savedQuote.documentDate}`,
            `Dosya: ${fileName}`,
            captionNote ? `Not: ${captionNote}` : '',
            '',
            ...summaryLines,
            '',
            'Müşteri kararını seçin:',
          ]
            .filter(Boolean)
            .join('\n'),
          {
            inline_keyboard: [
              [{ text: '✅ Kabul Edildi (Stoktan Düş)', callback_data: `qt_approve:${savedQuote.id}` }],
              [
                { text: '🟡 Müşteri Değerlendiriyor', callback_data: `qt_pending:${savedQuote.id}` },
                { text: '❌ Reddedildi (Arşivle)', callback_data: `qt_reject:${savedQuote.id}` },
              ],
            ],
          },
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Dosya çözümlenemedi.';
        await sendTelegramMessage(chatId, `⚠️ Teklif okunamadı: ${msg}`);
      }

      res.json({ ok: true });
      return;
    }

    // --- 3) Metin Komutları ---
    if (update.message?.text && update.message.chat?.id) {
      const chatId = String(update.message.chat.id);
      const fromId = String(update.message.from?.id ?? chatId);
      const text = update.message.text.trim();

      if (!isAuthorizedTelegramId(fromId)) {
        await sendTelegramMessage(chatId, '⛔ Bu bot yalnızca yetkili Eliar & Elips personeline açıktır.');
        res.json({ ok: true });
        return;
      }

      const operator = resolveOperatorByTelegramId(fromId);
      const { command, args, plainKey } = normalizeTelegramInput(text);
      console.log(
        `[Telegram Webhook] chat_id=${chatId} operator=${operator} command=${command} args_len=${args.length}`,
      );

      // 1) Karşılama & Alt Menü
      if (
        plainKey === 'start' ||
        plainKey === 'menu' ||
        plainKey === 'ana menu' ||
        plainKey === 'yardim' ||
        plainKey === 'help'
      ) {
        await sendTelegramWelcome(chatId);
      } else if (plainKey === 'iptal') {
        await sendTelegramMessage(
          chatId,
          'İşlem iptal edildi. Alt menü çubuğundan devam edebilirsin.',
          getBotMainKeyboard(),
        );
      } else if (
        plainKey === 'depo paneli' ||
        plainKey === 'panel' ||
        plainKey === 'uygulama' ||
        plainKey === 'mini app'
      ) {
        const inline = getMiniAppInlineMarkup('Depo Panelini Aç');
        if (inline) {
          await sendTelegramMessage(
            chatId,
            'Depo Panelini açmak için aşağıdaki butona dokun:',
            inline,
          );
        } else {
          await sendTelegramMessage(
            chatId,
            'Mini App adresi (HTTPS APP_URL / WEBAPP_URL) sunucuda henüz tanımlanmamış.',
            getBotMainKeyboard(),
          );
        }
      } else if (
        plainKey === 'ozet' ||
        plainKey === 'depo ozeti' ||
        command === 'ozet'
      ) {
        const [activeRows, salesCnt, catCnt, pendCnt] = await Promise.all([
          db.select().from(stocks).where(eq(stocks.isArchived, false)),
          db.select({ cnt: sql<number>`count(*)::int` }).from(sales),
          db.select({ cnt: sql<number>`count(*)::int` }).from(catalogItems),
          db
            .select({ cnt: sql<number>`count(*)::int` })
            .from(quotes)
            .where(eq(quotes.status, 'PENDING')),
        ]);
        const totalQty = activeRows.reduce((a, s) => a + s.quantity, 0);
        const zero = activeRows.filter((s) => s.quantity <= 0).length;
        const low = activeRows.filter((s) => s.quantity > 0 && s.minStock > 0 && s.quantity <= s.minStock).length;
        await sendTelegramMessage(
          chatId,
          [
            'Canlı Depo Özeti',
            `• Aktif Stok: ${activeRows.length}  |  Toplam Adet: ${totalQty}`,
            `• Stokta Yok: ${zero}  |  Alt Sınırda: ${low}`,
            `• Bekleyen Teklif: ${pendCnt[0]?.cnt ?? 0}`,
            `• Toplam Satış: ${salesCnt[0]?.cnt ?? 0}  |  Katalog: ${catCnt[0]?.cnt ?? 0}`,
          ].join('\n'),
          getMiniAppInlineMarkup('Depo Panelini Aç'),
        );
      } else if (
        plainKey === 'kritik stok' ||
        plainKey === 'kritik' ||
        plainKey === 'stokta yok' ||
        plainKey === 'yok'
      ) {
        const activeRows = await db
          .select()
          .from(stocks)
          .where(eq(stocks.isArchived, false))
          .orderBy(stocks.quantity, stocks.name);
        if (activeRows.length === 0) {
          await sendTelegramMessage(
            chatId,
            'Depoda henüz kayıtlı stok bulunmuyor. İlk stoklarınızı Depo Paneli üzerinden Excel ile yükleyebilirsiniz.',
            getMiniAppInlineMarkup('Depo Panelini Aç'),
          );
        } else {
          const payload = buildStockCategoryPagePayload(activeRows, 'critical', 0);
          await sendTelegramMessage(chatId, payload.text, payload.replyMarkup);
        }
      } else if ((plainKey === 'stok' || plainKey === 'stoklar') && !args) {
        const activeRows = await db
          .select()
          .from(stocks)
          .where(eq(stocks.isArchived, false))
          .orderBy(stocks.quantity, stocks.name);
        const payload = buildStockOverviewPayload(activeRows);
        await sendTelegramMessage(chatId, payload.text, payload.replyMarkup);
      } else if ((command === 'stok' || command === 'stoklar') && args) {
        const q = args;
        const tokens = foldTurkishForSearch(q).split(' ').filter(Boolean);
        const allActive = await db
          .select()
          .from(stocks)
          .where(eq(stocks.isArchived, false))
          .orderBy(stocks.name);
        const found = allActive
          .filter((s) => {
            const hay = foldTurkishForSearch(`${s.code || ''} ${s.name} ${s.category} ${s.location}`);
            return tokens.every((tok) => hay.includes(tok));
          })
          .slice(0, 5);
        if (found.length === 0) {
          await sendTelegramMessage(chatId, `"${q}" ile eşleşen aktif stok bulunamadı.`);
        } else {
          for (const s of found) {
            const card = buildStockCardPayload(s, 'all', 0);
            await sendTelegramMessage(chatId, card.text, card.replyMarkup);
          }
        }
      } else if (
        plainKey === 'stokekle' ||
        plainKey === 'stok ekle' ||
        command === 'stokekle'
      ) {
        const inline = getMiniAppInlineMarkup('Yeni Stok Ekle (Depo Paneli)', '/?view=stock-add');
        await sendTelegramMessage(
          chatId,
          inline
            ? 'Yeni stok eklemek için aşağıdaki butona dokunabilir veya bot içinde "/ekle <KOD> <ADET>" yazabilirsin.'
            : 'Bot içinde stok adedi eklemek için "/ekle <KOD> <ADET>" yazabilirsin (örn: /ekle 91661 2).',
          inline ?? getBotMainKeyboard(),
        );
      } else if (
        plainKey === 'teklif' ||
        plainKey === 'teklifler' ||
        plainKey === 'teklif ai' ||
        command === 'teklif'
      ) {
        const inline = getMiniAppInlineMarkup('Teklif Ekranını Aç', '/?view=quotes');
        await sendTelegramMessage(
          chatId,
          inline
            ? 'Teklif PDF, fotoğraf veya Excel dosyasını doğrudan buraya gönderebilir ya da paneli açabilirsin.'
            : 'Teklif PDF, fotoğraf veya Excel dosyasını doğrudan bu sohbete göndererek otomatik okutabilirsin.',
          inline ?? getBotMainKeyboard(),
        );
      } else if (command === 'duzenle' && !args) {
        await sendTelegramMessage(
          chatId,
          'Kullanım: /duzenle <KOD> <YENİ_ADET>\nÖrnek: /duzenle 91661 5',
          getBotMainKeyboard(),
        );
      } else if (command === 'duzenle' && args) {
        const parts = args.split(/\s+/);
        const codeArg = (parts[0] || '').toUpperCase();
        const newQty = Number(parts[1]);
        if (!codeArg || !Number.isInteger(newQty) || newQty < 0) {
          await sendTelegramMessage(chatId, 'Kullanım: /duzenle <KOD> <YENİ_ADET>');
        } else {
          const updated = await db.transaction(async (tx) => {
            const [s] = await tx
              .select()
              .from(stocks)
              .where(eq(stocks.codeNormalized, codeArg.toLowerCase()))
              .for('update');
            if (!s || s.isArchived) return null;
            await tx
              .update(stocks)
              .set({ quantity: newQty, updatedAt: new Date() })
              .where(eq(stocks.id, s.id));
            await tx.insert(stockMovements).values({
              stockId: s.id,
              type: 'EDIT',
              previousQty: s.quantity,
              newQty,
              deltaQty: newQty - s.quantity,
              reason: `Telegram düzeltme (${operator})`,
              notes: '',
              operatorName: operator,
            });
            return { code: s.code || codeArg, name: s.name, prev: s.quantity, next: newQty, unit: s.unit };
          });
          if (!updated) {
            await sendTelegramMessage(chatId, `"${codeArg}" kodlu aktif parça bulunamadı.`);
          } else {
            await sendTelegramMessage(
              chatId,
              `✅ [${updated.code}] ${updated.name}\nAdet güncellendi: ${updated.prev} → ${updated.next} ${updated.unit} (${operator})`,
            );
          }
        }
      } else if (command === 'ekle' && !args) {
        await sendTelegramMessage(
          chatId,
          'Kullanım: /ekle <KOD> <ADET>\nÖrnek: /ekle 91661 2',
          getBotMainKeyboard(),
        );
      } else if (command === 'ekle' && args) {
        const parts = args.split(/\s+/);
        const codeArg = (parts[0] || '').toUpperCase();
        const addQty = Number(parts[1]);
        if (!codeArg || !Number.isInteger(addQty) || addQty < 1) {
          await sendTelegramMessage(chatId, 'Kullanım: /ekle <KOD> <ADET>');
        } else {
          const updated = await db.transaction(async (tx) => {
            const [s] = await tx
              .select()
              .from(stocks)
              .where(eq(stocks.codeNormalized, codeArg.toLowerCase()))
              .for('update');
            if (!s || s.isArchived) return null;
            const nextQty = s.quantity + addQty;
            await tx
              .update(stocks)
              .set({ quantity: nextQty, updatedAt: new Date() })
              .where(eq(stocks.id, s.id));
            await tx.insert(stockMovements).values({
              stockId: s.id,
              type: 'IN',
              previousQty: s.quantity,
              newQty: nextQty,
              deltaQty: addQty,
              reason: `Telegram giriş (${operator})`,
              notes: '',
              operatorName: operator,
            });
            return { code: s.code || codeArg, name: s.name, prev: s.quantity, next: nextQty, unit: s.unit };
          });
          if (!updated) {
            await sendTelegramMessage(chatId, `"${codeArg}" kodlu aktif parça bulunamadı.`);
          } else {
            await sendTelegramMessage(
              chatId,
              `➕ [${updated.code}] ${updated.name}\nGiriş yapıldı (+${addQty}): ${updated.prev} → ${updated.next} ${updated.unit}`,
            );
          }
        }
      } else if (command === 'dus' && !args) {
        await sendTelegramMessage(
          chatId,
          'Kullanım: /dus <KOD> <ADET> <TESİS>\nÖrnek: /dus 91661 1 Pamuk Tekstil',
          getBotMainKeyboard(),
        );
      } else if (command === 'dus' && args) {
        const match = args.match(/^(\S+)\s+(\d+)\s+(.+)$/);
        if (!match) {
          await sendTelegramMessage(chatId, 'Kullanım: /dus <KOD> <ADET> <TESİS>');
        } else {
          const codeArg = match[1].toUpperCase();
          const qty = Number(match[2]);
          const facility = match[3].trim();
          const result = await db.transaction(async (tx) => {
            const [s] = await tx
              .select()
              .from(stocks)
              .where(eq(stocks.codeNormalized, codeArg.toLowerCase()))
              .for('update');
            if (!s || s.isArchived) return { err: `"${codeArg}" kodlu aktif parça bulunamadı.` };
            if (qty < 1 || s.quantity < qty) {
              return { err: `Yetersiz stok: [${s.code}] mevcut ${s.quantity} ${s.unit}.` };
            }
            const nextQty = s.quantity - qty;
            await tx
              .update(stocks)
              .set({ quantity: nextQty, updatedAt: new Date() })
              .where(eq(stocks.id, s.id));
            const [createdSale] = await tx
              .insert(sales)
              .values({
                customerName: facility,
                referenceNo: '',
                saleDate: getTashkentDateString(),
                currency: 'USD',
                totalAmount: '0',
                operatorName: operator,
                notes: 'SATIŞ',
                sourceQuote: false,
              })
              .returning();
            await tx.insert(saleItems).values({
              saleId: createdSale.id,
              stockId: s.id,
              stockCode: (s.code || codeArg).toUpperCase(),
              stockName: s.name,
              category: s.category,
              unit: s.unit,
              quantity: qty,
              unitPrice: '0',
              currency: 'USD',
              lineTotal: '0',
            });
            await tx.insert(stockMovements).values({
              stockId: s.id,
              type: 'SALE',
              previousQty: s.quantity,
              newQty: nextQty,
              deltaQty: -qty,
              reason: `Telegram satış: ${facility}`,
              notes: '',
              operatorName: operator,
              referenceType: 'SALE',
              referenceId: createdSale.id,
            });
            return { code: s.code || codeArg, name: s.name, prev: s.quantity, next: nextQty, unit: s.unit };
          });
          if ('err' in result) {
            await sendTelegramMessage(chatId, `⚠️ ${result.err}`);
          } else {
            await dispatchNotification({
              eventType: 'SALE',
              title: 'Parça Satıldı / Düşüldü (Telegram)',
              body: `Tesis: ${facility}\n• [${result.code}] ${result.name} × ${qty} ${result.unit}\nKalan: ${result.next} · Sorumlu: ${operator}`,
              target: 'BOTH',
            });
          }
        }
      } else if (command === 'katalog' && !args) {
        const [catCnt] = await db.select({ cnt: sql<number>`count(*)::int` }).from(catalogItems);
        const total = catCnt?.cnt ?? 0;
        if (total === 0) {
          await sendTelegramMessage(
            chatId,
            'Katalog tablosu henüz boş. Parçaları Depo Paneli üzerinden yükleyebilirsiniz.',
            getMiniAppInlineMarkup('Depo Panelini Aç'),
          );
        } else {
          const sampleRows = await db
            .select()
            .from(catalogItems)
            .orderBy(catalogItems.code)
            .limit(6);
          const preview = sampleRows
            .map((c) => `• [${c.code}] ${c.name} (${c.category})`)
            .join('\n');
          await sendTelegramMessage(
            chatId,
            [
              `Katalog (${total} ürün kayıtlı)`,
              '',
              preview,
              '',
              'Arama için: /katalog <kod veya ad> (örn: /katalog 91661)',
            ].join('\n'),
            getMiniAppInlineMarkup('Katalogda Ara'),
          );
        }
      } else if (command === 'katalog' && args) {
        const q = args;
        const tokens = foldTurkishForSearch(q).split(' ').filter(Boolean);
        const allCat = await db.select().from(catalogItems).orderBy(catalogItems.code);
        const found = allCat
          .filter((c) => {
            const hay = foldTurkishForSearch(
              `${c.code} ${c.name} ${c.category} ${c.specs} ${c.pageRef} ${c.schemaRef}`,
            );
            return tokens.every((tok) => hay.includes(tok));
          })
          .slice(0, 5);
        if (found.length === 0) {
          await sendTelegramMessage(
            chatId,
            allCat.length === 0
              ? 'Katalog tablosu henüz boş.'
              : `Katalogda "${q}" ile eşleşen parça bulunamadı.`,
          );
        } else {
          for (const c of found) {
            await sendTelegramMessage(
              chatId,
              `[${c.code}] ${c.name}\n${c.category}${c.pageRef ? ` · ${c.pageRef}` : ''}${c.schemaRef ? ` · ${c.schemaRef}` : ''}`,
              {
                inline_keyboard: [
                  [{ text: '➕ Depoya Ekle (1 Adet)', callback_data: `cat_add:${c.id}` }],
                ],
              },
            );
          }
        }
      } else if (command === 'satislar' || command === 'satis') {
        const recent = await db
          .select()
          .from(sales)
          .orderBy(desc(sales.saleDate), desc(sales.createdAt))
          .limit(15);
        if (recent.length === 0) {
          await sendTelegramMessage(chatId, 'Henüz satış/çıkış kaydı bulunmuyor.');
        } else {
          const items = await db
            .select()
            .from(saleItems)
            .where(inArray(saleItems.saleId, recent.map((s) => s.id)));
          const sMap = new Map(recent.map((s) => [s.id, s]));
          const lines = items.slice(0, 15).map((i) => {
            const s = sMap.get(i.saleId);
            const namePart = i.stockName ? ` ${i.stockName}` : '';
            return `• ${s?.saleDate} | ${s?.customerName}\n  [${i.stockCode}]${namePart} × ${i.quantity} ${i.unit}`;
          });
          await sendTelegramMessage(chatId, `Son Satışlar:\n\n${lines.join('\n')}`);
        }
      } else if (command === 'gorevler') {
        const active = await db
          .select()
          .from(workOrders)
          .where(ne(workOrders.status, 'Tamamlandı'))
          .orderBy(desc(workOrders.createdAt))
          .limit(5);
        if (active.length === 0) {
          await sendTelegramMessage(chatId, 'Açık saha iş emri bulunmuyor.');
        } else {
          for (const w of active) {
            await sendTelegramMessage(
              chatId,
              `${w.title}\nTesis: ${w.customerName} · Durum: ${w.status}\nAtanan: ${w.assignee} · Öncelik: ${w.priority}`,
              {
                inline_keyboard: [
                  [
                    { text: '📌 Aldım', callback_data: `wo_ack:${w.id}` },
                    { text: '⏱️ Başla', callback_data: `wo_start:${w.id}` },
                    { text: '✅ Bitti', callback_data: `wo_done:${w.id}` },
                  ],
                ],
              },
            );
          }
        }
      } else if (
        command === 'bekleyenler' ||
        command === 'bekleyen' ||
        plainKey === 'bekleyen teklifler'
      ) {
        const pending = await loadQuotesWithItems('PENDING');
        if (pending.length === 0) {
          await sendTelegramMessage(
            chatId,
            'Değerlendirmede bekleyen teklif bulunmuyor.',
            getBotMainKeyboard(),
          );
        } else {
          for (const q of pending.slice(0, 6)) {
            const totalQty = q.items.reduce((sum, i) => sum + i.quantity, 0);
            const preview = q.items
              .slice(0, 5)
              .map((i) => `• ${i.code ? `[${i.code}] ` : ''}${i.name} × ${i.quantity}`)
              .join('\n');
            await sendTelegramMessage(
              chatId,
              `${q.referenceNo || 'REF YOK'} — ${q.customerName}\nTarih: ${q.documentDate} · ${totalQty} Adet${q.evaluationNote ? `\nNot: ${q.evaluationNote}` : ''}\n${preview}`,
              {
                inline_keyboard: [
                  [{ text: '✅ Kabul Edildi (Stoktan Düş)', callback_data: `qt_approve:${q.id}` }],
                  [{ text: '❌ Reddedildi (Arşivle)', callback_data: `qt_reject:${q.id}` }],
                ],
              },
            );
          }
        }
      } else if (command === 'arsiv') {
        const all = await loadQuotesWithItems();
        const archived = all.filter((q) => q.status === 'APPROVED' || q.status === 'REJECTED').slice(0, 10);
        if (archived.length === 0) {
          await sendTelegramMessage(chatId, 'Arşivde henüz sonuçlanmış teklif bulunmuyor.');
        } else {
          const lines = archived.map((q) => {
            const totalQty = q.items.reduce((sum, i) => sum + i.quantity, 0);
            const badge = q.status === 'APPROVED' ? '✅ Kabul' : '❌ Red';
            return `${badge} | ${q.referenceNo || 'REF YOK'} — ${q.customerName} (${totalQty} Adet)`;
          });
          await sendTelegramMessage(chatId, `Teklif Arşivi (Son ${archived.length}):\n${lines.join('\n')}`);
        }
      } else if (command === 'ref' && !args) {
        await sendTelegramMessage(
          chatId,
          'Kullanım: /ref <REF_NO>\nÖrnek: /ref ELR-2026-01',
          getBotMainKeyboard(),
        );
      } else if (command === 'ref' && args) {
        const refQuery = args;
        const all = await loadQuotesWithItems();
        const found = all.filter((q) =>
          q.referenceNo.toLowerCase().includes(refQuery.toLowerCase()),
        );
        if (found.length === 0) {
          await sendTelegramMessage(chatId, `"${refQuery}" referans numarasıyla eşleşen teklif bulunamadı.`);
        } else {
          const lines = found
            .slice(0, 5)
            .map(
              (q) =>
                `• Ref: ${q.referenceNo} | ${q.customerName} | Durum: ${
                  q.status === 'APPROVED'
                    ? 'Onaylandı'
                    : q.status === 'REJECTED'
                      ? 'Reddedildi'
                      : 'Bekliyor'
                }`,
            )
            .join('\n');
          await sendTelegramMessage(chatId, `Referans Arama Sonucu:\n${lines}`);
        }
      } else if (command === 'gecmis' && !args) {
        await sendTelegramMessage(
          chatId,
          'Kullanım: /gecmis <TESİS_ADI>\nÖrnek: /gecmis Pamuk Tekstil',
          getBotMainKeyboard(),
        );
      } else if (command === 'gecmis' && args) {
        const customerQuery = args;
        const matchedSales = await db
          .select()
          .from(sales)
          .where(ilike(sales.customerName, `%${customerQuery}%`))
          .orderBy(desc(sales.saleDate))
          .limit(15);
        if (matchedSales.length === 0) {
          await sendTelegramMessage(chatId, `"${customerQuery}" için geçmiş satış kaydı bulunamadı.`);
        } else {
          const sItems = await db
            .select()
            .from(saleItems)
            .where(inArray(saleItems.saleId, matchedSales.map((s) => s.id)));
          const sMap = new Map(matchedSales.map((s) => [s.id, s]));
          const lines = sItems
            .slice(0, 20)
            .map((i) => {
              const s = sMap.get(i.saleId);
              return `• ${s?.saleDate} | [${i.stockCode}] ${i.stockName} × ${i.quantity} ${i.unit}`;
            })
            .join('\n');
          await sendTelegramMessage(chatId, `${customerQuery} — Tesise Satılan Parçalar:\n${lines}`);
        }
      } else {
        // Bilinmeyen/desteklenmeyen metinlerde sessiz kalma; alt menüyü hatırlat
        await sendTelegramMessage(
          chatId,
          'Bu komutu anlayamadım. Alt menüden "Depo Paneli", "Özet", "Kritik Stok" veya "Bekleyenler" seçebilir ya da teklif dosyası gönderebilirsin.',
          getBotMainKeyboard(),
        );
      }
    }

    res.json({ ok: true });
  } catch (err) {
    const pgCode = extractPgErrorCode(err);
    const mapped = getHttpStatusFromPgError(err);
    console.error(
      `[Telegram Webhook Hatası] chat_id=${replyChatId || 'yok'} from_id=${replyFromId || 'yok'} pgCode=${pgCode ?? 'yok'}:`,
      err,
    );
    if (replyChatId) {
      const hint = mapped?.message
        ? `\n${mapped.message}`
        : '\nLütfen biraz sonra tekrar deneyin.';
      await sendTelegramMessage(
        replyChatId,
        `⚠️ İşlem sırasında sunucu/veritabanı hatası oluştu.${hint}`,
        getBotMainKeyboard(),
      );
    }
    res.json({ ok: true });
  }
});

// --- Yedek / Geri Yükle / Sıfırla ---

app.get('/api/backup', requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const [stockRows, movementRows, saleRows, saleItemRows, woRows, woPartRows, quoteRows, quoteItemRows, catalogRows] =
      await Promise.all([
        db.select().from(stocks),
        db.select().from(stockMovements),
        db.select().from(sales),
        db.select().from(saleItems),
        db.select().from(workOrders),
        db.select().from(workOrderParts),
        db.select().from(quotes),
        db.select().from(quoteItems),
        db.select().from(catalogItems),
      ]);

    res.json({
      version: 1,
      exportedAt: new Date().toISOString(),
      timezone: 'Asia/Tashkent',
      data: {
        stocks: stockRows,
        stockMovements: movementRows,
        sales: saleRows,
        saleItems: saleItemRows,
        workOrders: woRows,
        workOrderParts: woPartRows,
        quotes: quoteRows,
        quoteItems: quoteItemRows,
        catalogItems: catalogRows,
      },
    });
  } catch (err) {
    handleApiError(res, err, 'Yedek alınamadı.');
  }
});

const restorePayloadSchema = z.object({
  version: z.number().int().min(1).max(1),
  data: z.object({
    stocks: z.array(z.record(z.string(), z.unknown())),
    stockMovements: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    sales: z.array(z.record(z.string(), z.unknown())),
    saleItems: z.array(z.record(z.string(), z.unknown())),
    workOrders: z.array(z.record(z.string(), z.unknown())),
    workOrderParts: z.array(z.record(z.string(), z.unknown())),
    quotes: z.array(z.record(z.string(), z.unknown())).optional(),
    quoteItems: z.array(z.record(z.string(), z.unknown())).optional(),
    catalogItems: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
});

app.post('/api/restore', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const payload = restorePayloadSchema.parse(req.body);
    const d = payload.data;

    await db.transaction(async (tx) => {
      await tx.delete(workOrderParts);
      await tx.delete(workOrders);
      await tx.delete(saleItems);
      await tx.delete(sales);
      await tx.delete(stockMovements);
      await tx.delete(stocks);
      await tx.delete(idempotencyKeys);

      if (d.quotes !== undefined) {
        await tx.delete(quoteItems);
        await tx.delete(quotes);
      }
      if (d.catalogItems !== undefined) {
        await tx.delete(catalogItems);
      }

      if (d.stocks.length > 0) {
        await tx.insert(stocks).values(
          d.stocks.map((r) => {
            const rawCode = String(r['code'] || 'KODSUZ').trim();
            return {
              id: z.string().uuid().parse(r['id']),
              code: rawCode.toUpperCase(),
              codeNormalized: rawCode.toLowerCase(),
              name: String(r['name'] || 'Parça'),
              category: categorySchema.catch('Mekatronik').parse(r['category']),
              quantity: Math.max(0, Math.round(Number(r['quantity']) || 0)),
              minStock: Math.max(0, Math.round(Number(r['minStock']) || 0)),
              unit: unitSchema.catch('Adet').parse(r['unit']),
              location: String(r['location'] ?? ''),
              unitPrice:
                r['unitPrice'] !== null && r['unitPrice'] !== undefined
                  ? String(Math.max(0, Number(r['unitPrice']) || 0))
                  : null,
              currency: currencySchema.catch('USD').parse(r['currency']),
              notes: String(r['notes'] ?? ''),
              isArchived: Boolean(r['isArchived']),
              createdAt: r['createdAt'] ? new Date(String(r['createdAt'])) : new Date(),
              updatedAt: r['updatedAt'] ? new Date(String(r['updatedAt'])) : new Date(),
            };
          }),
        );
      }

      if (d.stockMovements.length > 0) {
        await tx.insert(stockMovements).values(
          d.stockMovements.map((r) => ({
            id: z.string().uuid().parse(r['id']),
            stockId: z.string().uuid().parse(r['stockId']),
            type: String(r['type'] || 'EDIT'),
            previousQty: Math.round(Number(r['previousQty']) || 0),
            newQty: Math.round(Number(r['newQty']) || 0),
            deltaQty: Math.round(Number(r['deltaQty']) || 0),
            reason: String(r['reason'] ?? ''),
            notes: String(r['notes'] ?? ''),
            operatorName: operatorSchema.catch('Ömer').parse(r['operatorName']),
            referenceType: r['referenceType'] ? String(r['referenceType']) : null,
            referenceId: r['referenceId'] ? z.string().uuid().parse(r['referenceId']) : null,
            requestId: r['requestId'] ? String(r['requestId']) : null,
            createdAt: r['createdAt'] ? new Date(String(r['createdAt'])) : new Date(),
          })),
        );
      }

      if (d.sales.length > 0) {
        await tx.insert(sales).values(
          d.sales.map((r) => ({
            id: z.string().uuid().parse(r['id']),
            customerName: String(r['customerName'] || 'Müşteri'),
            referenceNo: String(r['referenceNo'] ?? ''),
            saleDate: String(r['saleDate'] || getTashkentDateString()),
            currency: currencySchema.catch('USD').parse(r['currency']),
            totalAmount: String(Math.max(0, Number(r['totalAmount']) || 0)),
            operatorName: operatorSchema.catch('Ömer').parse(r['operatorName']),
            notes: String(r['notes'] ?? ''),
            sourceQuote: Boolean(r['sourceQuote']),
            requestId: r['requestId'] ? String(r['requestId']) : null,
            createdAt: r['createdAt'] ? new Date(String(r['createdAt'])) : new Date(),
            updatedAt: r['updatedAt'] ? new Date(String(r['updatedAt'])) : new Date(),
          })),
        );
      }

      if (d.saleItems.length > 0) {
        await tx.insert(saleItems).values(
          d.saleItems.map((r) => ({
            id: z.string().uuid().parse(r['id']),
            saleId: z.string().uuid().parse(r['saleId']),
            stockId: z.string().uuid().parse(r['stockId']),
            stockCode: String(r['stockCode'] ?? ''),
            stockName: String(r['stockName'] ?? ''),
            category: String(r['category'] ?? 'Mekatronik'),
            unit: String(r['unit'] ?? 'Adet'),
            quantity: Math.max(1, Math.round(Number(r['quantity']) || 1)),
            unitPrice: String(Math.max(0, Number(r['unitPrice']) || 0)),
            currency: currencySchema.catch('USD').parse(r['currency']),
            lineTotal: String(Math.max(0, Number(r['lineTotal']) || 0)),
          })),
        );
      }

      if (d.workOrders.length > 0) {
        await tx.insert(workOrders).values(
          d.workOrders.map((r) => ({
            id: z.string().uuid().parse(r['id']),
            direction: directionSchema.catch('DISPATCH').parse(r['direction']),
            requestType: requestTypeSchema.catch('Servis Talebi').parse(r['requestType']),
            title: String(r['title'] ?? 'İş Emri'),
            customerName: String(r['customerName'] ?? ''),
            contactInfo: String(r['contactInfo'] ?? ''),
            assignee: operatorSchema.catch('Ömer').parse(r['assignee']),
            createdBy: operatorSchema.catch('Kamil').parse(r['createdBy']),
            priority: prioritySchema.catch('Normal').parse(r['priority']),
            status: statusSchema.catch('Beklemede').parse(r['status']),
            notes: String(r['notes'] ?? ''),
            elapsedSeconds: Math.max(0, Math.round(Number(r['elapsedSeconds']) || 0)),
            acknowledgedAt: r['acknowledgedAt'] ? new Date(String(r['acknowledgedAt'])) : null,
            timerStartedAt: r['timerStartedAt'] ? new Date(String(r['timerStartedAt'])) : null,
            completedAt: r['completedAt'] ? new Date(String(r['completedAt'])) : null,
            partsDeducted: Boolean(r['partsDeducted']),
            requestId: r['requestId'] ? String(r['requestId']) : null,
            createdAt: r['createdAt'] ? new Date(String(r['createdAt'])) : new Date(),
            updatedAt: r['updatedAt'] ? new Date(String(r['updatedAt'])) : new Date(),
          })),
        );
      }

      if (d.workOrderParts.length > 0) {
        await tx.insert(workOrderParts).values(
          d.workOrderParts.map((r) => ({
            id: z.string().uuid().parse(r['id']),
            workOrderId: z.string().uuid().parse(r['workOrderId']),
            stockId: z.string().uuid().parse(r['stockId']),
            stockCode: String(r['stockCode'] ?? ''),
            stockName: String(r['stockName'] ?? ''),
            unit: String(r['unit'] ?? 'Adet'),
            quantity: Math.max(1, Math.round(Number(r['quantity']) || 1)),
            deducted: Boolean(r['deducted']),
          })),
        );
      }

      if (d.quotes && d.quotes.length > 0) {
        await tx.insert(quotes).values(
          d.quotes.map((r) => ({
            id: z.string().uuid().parse(r['id']),
            type: quoteTypeSchema.catch('INCOMING_QUOTE').parse(r['type']),
            customerName: String(r['customerName'] || 'Teklif'),
            referenceNo: String(r['referenceNo'] ?? ''),
            documentDate: String(r['documentDate'] || getTashkentDateString()),
            currency: currencySchema.catch('USD').parse(r['currency']),
            totalAmount: String(Math.max(0, Number(r['totalAmount']) || 0)),
            status: quoteStatusSchema.catch('PENDING').parse(r['status']),
            operatorName: operatorSchema.catch('Ömer').parse(r['operatorName']),
            notes: String(r['notes'] ?? ''),
            evaluationNote: String(r['evaluationNote'] ?? ''),
            fileName: String(r['fileName'] ?? ''),
            fileHash: r['fileHash'] ? String(r['fileHash']) : null,
            rejectionReason: r['rejectionReason'] ? String(r['rejectionReason']) : null,
            decidedBy: r['decidedBy'] ? String(r['decidedBy']) : null,
            parseError: r['parseError'] ? String(r['parseError']) : null,
            convertedSaleId: r['convertedSaleId'] ? z.string().uuid().parse(r['convertedSaleId']) : null,
            linkedSaleId: r['linkedSaleId'] ? z.string().uuid().parse(r['linkedSaleId']) : null,
            lastRemindedAt: r['lastRemindedAt'] ? new Date(String(r['lastRemindedAt'])) : null,
            decidedAt: r['decidedAt'] ? new Date(String(r['decidedAt'])) : null,
            requestId: r['requestId'] ? String(r['requestId']) : null,
            createdAt: r['createdAt'] ? new Date(String(r['createdAt'])) : new Date(),
            updatedAt: r['updatedAt'] ? new Date(String(r['updatedAt'])) : new Date(),
          })),
        );
      }

      if (d.quoteItems && d.quoteItems.length > 0) {
        await tx.insert(quoteItems).values(
          d.quoteItems.map((r) => ({
            id: z.string().uuid().parse(r['id']),
            quoteId: z.string().uuid().parse(r['quoteId']),
            stockId: r['stockId'] ? z.string().uuid().parse(r['stockId']) : null,
            code: String(r['code'] ?? ''),
            name: String(r['name'] ?? ''),
            unit: String(r['unit'] ?? 'Adet'),
            quantity: Math.max(1, Math.round(Number(r['quantity']) || 1)),
            unitPrice: String(Math.max(0, Number(r['unitPrice']) || 0)),
            currency: currencySchema.catch('USD').parse(r['currency']),
            lineTotal: String(Math.max(0, Number(r['lineTotal']) || 0)),
          })),
        );
      }

      if (d.catalogItems && d.catalogItems.length > 0) {
        await tx.insert(catalogItems).values(
          d.catalogItems.map((r) => ({
            id: z.string().uuid().parse(r['id']),
            code: String(r['code'] ?? '').trim(),
            name: String(r['name'] ?? 'Parça'),
            category: categorySchema.catch('Mekatronik').parse(r['category']),
            specs: String(r['specs'] ?? ''),
            pageRef: String(r['pageRef'] ?? ''),
            schemaRef: String(r['schemaRef'] ?? ''),
            createdAt: r['createdAt'] ? new Date(String(r['createdAt'])) : new Date(),
          })),
        );
      }
    });

    res.json({ ok: true, message: 'Tam JSON yedeği (stok, satış, teklif ve katalog dahil) başarıyla geri yüklendi.' });
  } catch (err) {
    handleApiError(res, err, 'Yedek geri yüklenemedi.');
  }
});

app.post('/api/reset', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = z.object({ confirmation: z.string() }).parse(req.body);
    if (body.confirmation.trim() !== 'SIFIRLA') {
      res.status(400).json({ error: 'Sıfırlamak için SIFIRLA yazmalısınız.' });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.delete(workOrderParts);
      await tx.delete(workOrders);
      await tx.delete(quoteItems);
      await tx.delete(quotes);
      await tx.delete(saleItems);
      await tx.delete(sales);
      await tx.delete(stockMovements);
      await tx.delete(stocks);
      await tx.delete(notifications);
      await tx.delete(idempotencyKeys);
    });

    res.json({ ok: true, message: 'Tüm aktif kayıtlar temizlendi.' });
  } catch (err) {
    handleApiError(res, err, 'Sistem sıfırlanamadı.');
  }
});

app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'İstenen API ucu bulunamadı.' });
});

async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production';
  const PORT = Number(process.env['PORT'] || 3000);

  startAutomationScheduler();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Eliar & Elips Depo sunucusu http://0.0.0.0:${PORT} adresinde çalışıyor.`);
    void syncTelegramBotUi();
  });
}

startServer().catch((err) => {
  console.error('Sunucu başlatılamadı:', err);
  process.exit(1);
});
