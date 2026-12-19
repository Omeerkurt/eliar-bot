import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().default(''),
  displayName: text('display_name').notNull().default(''),
  operatorName: text('operator_name').notNull().default('Ömer'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stocks = pgTable(
  'stocks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code'),
    codeNormalized: text('code_normalized').unique(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    quantity: integer('quantity').notNull().default(0),
    minStock: integer('min_stock').notNull().default(0),
    unit: text('unit').notNull().default('Adet'),
    location: text('location').notNull().default(''),
    unitPrice: numeric('unit_price', { precision: 18, scale: 4 }),
    currency: text('currency').notNull().default('USD'),
    notes: text('notes').notNull().default(''),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('stocks_category_idx').on(table.category),
    index('stocks_archived_idx').on(table.isArchived),
  ],
);

export const catalogItems = pgTable(
  'catalog_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    category: text('category').notNull().default('Mekatronik'),
    specs: text('specs').notNull().default(''),
    pageRef: text('page_ref').notNull().default(''),
    schemaRef: text('schema_ref').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('catalog_items_category_idx').on(table.category)],
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stockId: uuid('stock_id')
      .notNull()
      .references(() => stocks.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    previousQty: integer('previous_qty').notNull(),
    newQty: integer('new_qty').notNull(),
    deltaQty: integer('delta_qty').notNull(),
    reason: text('reason').notNull().default(''),
    notes: text('notes').notNull().default(''),
    operatorName: text('operator_name').notNull(),
    referenceType: text('reference_type'),
    referenceId: uuid('reference_id'),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('stock_movements_stock_idx').on(table.stockId)],
);

export const sales = pgTable(
  'sales',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerName: text('customer_name').notNull(),
    referenceNo: text('reference_no').notNull().default(''),
    saleDate: text('sale_date').notNull(),
    currency: text('currency').notNull().default('USD'),
    totalAmount: numeric('total_amount', { precision: 18, scale: 4 }).notNull().default('0'),
    operatorName: text('operator_name').notNull(),
    notes: text('notes').notNull().default(''),
    sourceQuote: boolean('source_quote').notNull().default(false),
    requestId: text('request_id').unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('sales_date_idx').on(table.saleDate),
    index('sales_customer_idx').on(table.customerName),
    index('sales_ref_idx').on(table.referenceNo),
  ],
);

export const saleItems = pgTable(
  'sale_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    stockId: uuid('stock_id')
      .notNull()
      .references(() => stocks.id, { onDelete: 'restrict' }),
    stockCode: text('stock_code').notNull().default(''),
    stockName: text('stock_name').notNull(),
    category: text('category').notNull().default('Mekatronik'),
    unit: text('unit').notNull().default('Adet'),
    quantity: integer('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull().default('0'),
    currency: text('currency').notNull().default('USD'),
    lineTotal: numeric('line_total', { precision: 18, scale: 4 }).notNull().default('0'),
  },
  (table) => [
    index('sale_items_sale_idx').on(table.saleId),
    index('sale_items_stock_idx').on(table.stockId),
  ],
);

export const quotes = pgTable(
  'quotes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    type: text('type').notNull().default('INCOMING_QUOTE'), // INCOMING_QUOTE | RFQ | CUSTOMER_QUOTE
    customerName: text('customer_name').notNull(),
    referenceNo: text('reference_no').notNull().default(''),
    documentDate: text('document_date').notNull(),
    currency: text('currency').notNull().default('USD'),
    totalAmount: numeric('total_amount', { precision: 18, scale: 4 }).notNull().default('0'),
    status: text('status').notNull().default('PENDING'), // PENDING | APPROVED | REJECTED | UNREADABLE | DRAFT | SENT_TELEGRAM | SENT_ELIAR | REPLIED | CANCELLED
    operatorName: text('operator_name').notNull().default('Ömer'),
    notes: text('notes').notNull().default(''),
    evaluationNote: text('evaluation_note').notNull().default(''),
    fileName: text('file_name').notNull().default(''),
    fileHash: text('file_hash'),
    rejectionReason: text('rejection_reason'),
    decidedBy: text('decided_by'),
    parseError: text('parse_error'),
    convertedSaleId: uuid('converted_sale_id'),
    linkedSaleId: uuid('linked_sale_id'),
    lastRemindedAt: timestamp('last_reminded_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    requestId: text('request_id').unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('quotes_status_idx').on(table.status),
    index('quotes_type_idx').on(table.type),
    index('quotes_ref_idx').on(table.referenceNo),
    index('quotes_customer_idx').on(table.customerName),
    index('quotes_file_hash_idx').on(table.fileHash),
  ],
);

export const quoteItems = pgTable(
  'quote_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => quotes.id, { onDelete: 'cascade' }),
    stockId: uuid('stock_id'),
    code: text('code').notNull().default(''),
    name: text('name').notNull(),
    unit: text('unit').notNull().default('Adet'),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull().default('0'),
    currency: text('currency').notNull().default('USD'),
    lineTotal: numeric('line_total', { precision: 18, scale: 4 }).notNull().default('0'),
  },
  (table) => [index('quote_items_quote_idx').on(table.quoteId)],
);

export const quoteAttachments = pgTable(
  'quote_attachments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => quotes.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull().default(0),
    fileDataBase64: text('file_data_base64').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('quote_attachments_quote_idx').on(table.quoteId)],
);

export const workOrders = pgTable(
  'work_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    direction: text('direction').notNull().default('DISPATCH'), // REQUEST (Ömer->Kamil) | DISPATCH (Kamil->Ömer)
    requestType: text('request_type').notNull().default('Servis Talebi'), // Parça Talebi | Servis Talebi | Servis+Parça
    title: text('title').notNull(),
    customerName: text('customer_name').notNull(),
    contactInfo: text('contact_info').notNull().default(''),
    assignee: text('assignee').notNull(),
    createdBy: text('created_by').notNull().default('Kamil'),
    priority: text('priority').notNull().default('Normal'),
    status: text('status').notNull().default('Beklemede'), // Beklemede | Alındı | Devam Ediyor | Tamamlandı
    notes: text('notes').notNull().default(''),
    elapsedSeconds: integer('elapsed_seconds').notNull().default(0),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    timerStartedAt: timestamp('timer_started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    partsDeducted: boolean('parts_deducted').notNull().default(false),
    requestId: text('request_id').unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('work_orders_status_idx').on(table.status)],
);

export const workOrderParts = pgTable(
  'work_order_parts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workOrderId: uuid('work_order_id')
      .notNull()
      .references(() => workOrders.id, { onDelete: 'cascade' }),
    stockId: uuid('stock_id')
      .notNull()
      .references(() => stocks.id, { onDelete: 'restrict' }),
    stockCode: text('stock_code').notNull().default(''),
    stockName: text('stock_name').notNull(),
    unit: text('unit').notNull().default('Adet'),
    quantity: integer('quantity').notNull(),
    deducted: boolean('deducted').notNull().default(false),
  },
  (table) => [
    index('work_order_parts_wo_idx').on(table.workOrderId),
    index('work_order_parts_stock_idx').on(table.stockId),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventType: text('event_type').notNull(), // SALE | DEDUCT | TASK | QUOTE | REMINDER | REPORT
    title: text('title').notNull(),
    body: text('body').notNull(),
    recipients: text('recipients').notNull().default('Ömer, Kamil'),
    deliveredTelegram: boolean('delivered_telegram').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('notifications_created_idx').on(table.createdAt)],
);

export const schedulerState = pgTable('scheduler_state', {
  jobKey: text('job_key').primaryKey(),
  lastRunKey: text('last_run_key').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const idempotencyKeys = pgTable('idempotency_keys', {
  requestId: text('request_id').primaryKey(),
  endpoint: text('endpoint').notNull(),
  responseJson: jsonb('response_json').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
