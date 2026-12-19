import * as XLSX from 'xlsx';
import { GoogleGenAI } from '@google/genai';
import type { Currency, ParsedQuoteResult } from '../lib/types.ts';
import { getTashkentDateString } from '../lib/timezone.ts';
import { normalizeTurkishText } from '../lib/stockMatcher.ts';

let cachedClient: { key: string; ai: GoogleGenAI } | null = null;

function getClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedClient || cachedClient.key !== apiKey) {
    cachedClient = {
      key: apiKey,
      ai: new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      }),
    };
  }
  return cachedClient.ai;
}

export function isGeminiConfigured(): boolean {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

const VALID_CURRENCIES = new Set<Currency>(['USD', 'EUR', 'TRY', 'UZS']);

export function isSpreadsheetMimeOrName(mimeType: string, fileName = ''): boolean {
  const m = (mimeType || '').toLowerCase();
  const f = (fileName || '').toLowerCase();
  return (
    m.includes('spreadsheetml') ||
    m.includes('ms-excel') ||
    m === 'text/csv' ||
    m === 'application/csv' ||
    f.endsWith('.xlsx') ||
    f.endsWith('.xls') ||
    f.endsWith('.csv')
  );
}

function normalizeParsedQuote(parsed: Partial<ParsedQuoteResult>): ParsedQuoteResult {
  const currencyCandidate = String(parsed.currency || 'USD').toUpperCase() as Currency;
  const currency: Currency = VALID_CURRENCIES.has(currencyCandidate) ? currencyCandidate : 'USD';
  const rawDate = String(parsed.documentDate || '').trim();
  const documentDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getTashkentDateString();

  const items = Array.isArray(parsed.items)
    ? parsed.items
        .map((row) => ({
          code: String(row.code ?? '').trim().toUpperCase(),
          name: String(row.name ?? '').trim(),
          unit: String(row.unit ?? 'Adet').trim() || 'Adet',
          quantity: Math.max(1, Math.round(Number(row.quantity) || 1)),
          unitPrice: Math.max(0, Number(row.unitPrice) || 0),
        }))
        .filter((row) => row.name.length > 0 || row.code.length > 0)
    : [];

  const computedTotal = items.reduce((sum, r) => sum + r.quantity * r.unitPrice, 0);
  const rawTotal = Number(parsed.totalAmount);
  const totalAmount =
    Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : Number(computedTotal.toFixed(4));

  return {
    customerName: String(parsed.customerName ?? '').trim(),
    referenceNo: String(parsed.referenceNo ?? '').trim().toUpperCase(),
    documentDate,
    currency,
    totalAmount,
    items,
  };
}

const QUOTE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    customerName: { type: 'string', description: 'Müşteri veya fabrika adı' },
    referenceNo: { type: 'string', description: 'Teklif veya referans numarası' },
    documentDate: { type: 'string', description: 'Belge tarihi YYYY-MM-DD' },
    currency: { type: 'string', enum: ['USD', 'EUR', 'TRY', 'UZS'] },
    totalAmount: { type: 'number', description: 'Genel toplam tutar' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'Büyük harf ürün kodu' },
          name: { type: 'string', description: 'Tam parça/ürün adı' },
          unit: { type: 'string', description: 'Birim (Adet, Metre, Set, Kutu vb.)' },
          quantity: { type: 'number', description: 'Adet/miktar' },
          unitPrice: { type: 'number', description: 'Birim fiyat' },
        },
        required: ['code', 'name', 'unit', 'quantity', 'unitPrice'],
      },
    },
  },
  required: ['customerName', 'referenceNo', 'documentDate', 'currency', 'totalAmount', 'items'],
};

async function parseQuoteFromTextWithGemini(
  textContent: string,
  fileName: string,
): Promise<ParsedQuoteResult> {
  const ai = getClient();
  if (!ai) {
    const err = new Error(
      'GEMINI_API_KEY yapılandırılmamış. Lütfen Settings > Secrets panelinden GEMINI_API_KEY değerini tanımlayın.',
    );
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Eliar & Elips Tekstil teklif tablolarını hızlı ve eksiksiz JSON olarak çıkar. Belgede yoksa boş string veya 0 yaz; uydurma veri ekleme.',
    input: `Dosya: ${fileName}\n\nTablo:\n${textContent.slice(0, 24000)}`,
    generation_config: { thinking_level: 'minimal' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: QUOTE_JSON_SCHEMA,
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Modelden geçerli bir Excel ayrıştırma yanıtı alınamadı.');
  }
  return normalizeParsedQuote(JSON.parse(rawText) as Partial<ParsedQuoteResult>);
}

/**
 * Excel (.xlsx / .xls / .csv) teklif dosyasını doğrudan okur;
 * başlıklar standart değilse Gemini ile tek seferlik hızlı JSON ayrıştırması yapar.
 */
export async function extractQuoteFromSpreadsheet(
  base64Data: string,
  fileName = 'teklif.xlsx',
): Promise<ParsedQuoteResult> {
  const buffer = Buffer.from(base64Data, 'base64');
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('Excel dosyasında okunabilir sayfa bulunamadı.');
  }
  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<Array<string | number>>(ws, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (matrix.length === 0) {
    throw new Error('Excel dosyası boş görünüyor.');
  }

  let customerName = '';
  let referenceNo = '';
  let documentDate = getTashkentDateString();

  let headerRowIdx = -1;
  let codeCol = -1;
  let nameCol = -1;
  let qtyCol = -1;
  let priceCol = -1;
  let unitCol = -1;

  for (let r = 0; r < Math.min(matrix.length, 30); r++) {
    const row = matrix[r] || [];
    const normalizedCells = row.map((c) => normalizeTurkishText(String(c ?? '')));

    for (let c = 0; c < normalizedCells.length; c++) {
      const cell = normalizedCells[c];
      const nextVal = String(row[c + 1] ?? '').trim();
      if (!customerName && (cell.includes('musteri') || cell.includes('tesis') || cell.includes('firma') || cell.includes('customer'))) {
        if (nextVal && nextVal.length < 120) customerName = nextVal;
      }
      if (!referenceNo && (cell === 'ref' || cell.includes('ref no') || cell.includes('referans') || cell.includes('teklif no') || cell.includes('quote no'))) {
        if (nextVal && nextVal.length < 80) referenceNo = nextVal.toUpperCase();
      }
      if (cell.includes('tarih') || cell.includes('date')) {
        const m = nextVal.match(/(\d{4})-(\d{2})-(\d{2})/);
        if (m) documentDate = `${m[1]}-${m[2]}-${m[3]}`;
        const mTr = nextVal.match(/(\d{2})[./-](\d{2})[./-](\d{4})/);
        if (mTr) documentDate = `${mTr[3]}-${mTr[2]}-${mTr[1]}`;
      }
    }

    const foundCode = normalizedCells.findIndex((t) =>
      t === 'kod' || t.includes('urun kodu') || t.includes('parca kodu') || t.includes('stok kodu') || t === 'code' || t === 'part no' || t.includes('order code'),
    );
    const foundName = normalizedCells.findIndex((t) =>
      t.includes('parca adi') || t.includes('urun adi') || t.includes('malzeme') || t.includes('aciklama') || t === 'urun' || t === 'ad' || t === 'name' || t === 'description' || t === 'tanim',
    );
    const foundQty = normalizedCells.findIndex((t) =>
      t === 'adet' || t.includes('miktar') || t === 'qty' || t === 'quantity' || t === 'sayi',
    );
    const foundPrice = normalizedCells.findIndex((t) =>
      t.includes('birim fiyat') || t === 'fiyat' || t === 'price' || t.includes('unit price'),
    );
    const foundUnit = normalizedCells.findIndex((t) => t === 'birim' || t === 'unit');

    if ((foundCode >= 0 || foundName >= 0) && foundQty >= 0) {
      headerRowIdx = r;
      codeCol = foundCode;
      nameCol = foundName;
      qtyCol = foundQty;
      priceCol = foundPrice;
      unitCol = foundUnit;
      break;
    }
  }

  if (headerRowIdx >= 0) {
    const items: ParsedQuoteResult['items'] = [];
    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const row = matrix[r] || [];
      const code = codeCol >= 0 ? String(row[codeCol] ?? '').trim().toUpperCase() : '';
      const name = nameCol >= 0 ? String(row[nameCol] ?? '').trim() : '';
      const rawQty = String(row[qtyCol] ?? '').trim().replace(',', '.');
      const qtyNum = Number(rawQty);
      const rawPrice = priceCol >= 0 ? String(row[priceCol] ?? '').trim().replace(',', '.') : '0';
      const priceNum = Number(rawPrice.replace(/[^0-9.-]/g, ''));
      const unit = unitCol >= 0 ? String(row[unitCol] ?? '').trim() || 'Adet' : 'Adet';

      if (!code && !name) continue;
      if (normalizeTurkishText(name).includes('toplam') || normalizeTurkishText(code).includes('toplam')) {
        continue;
      }
      const quantity = Number.isFinite(qtyNum) && qtyNum > 0 ? Math.max(1, Math.round(qtyNum)) : 1;
      const unitPrice = Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 0;
      items.push({
        code,
        name: name || code,
        unit,
        quantity,
        unitPrice,
      });
    }

    if (items.length > 0) {
      if (!customerName) {
        const base = fileName.replace(/\.(xlsx|xls|csv)$/i, '').replace(/[_-]+/g, ' ').trim();
        customerName = base || 'Excel Teklifi';
      }
      const totalAmount = items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
      return {
        customerName,
        referenceNo,
        documentDate,
        currency: 'USD',
        totalAmount: Number(totalAmount.toFixed(4)),
        items,
      };
    }
  }

  const csvText = matrix
    .slice(0, 180)
    .map((row) => row.map((v) => String(v ?? '').trim()).join(' | '))
    .join('\n');
  if (isGeminiConfigured()) {
    return parseQuoteFromTextWithGemini(csvText, fileName);
  }
  throw new Error('Excel dosyasındaki sütun başlıkları tanınamadı (Kod, Parça Adı, Adet sütunları olmalı).');
}

/**
 * Tek seferlik hızlı belge okuma (otomatik tekrar döngüsü yok).
 * thinking_level: 'minimal' ile en düşük gecikme hedeflenir.
 */
export async function extractQuoteFromDocument(
  base64Data: string,
  mimeType: string,
  fileName = '',
): Promise<ParsedQuoteResult> {
  if (isSpreadsheetMimeOrName(mimeType, fileName)) {
    return extractQuoteFromSpreadsheet(base64Data, fileName || 'teklif.xlsx');
  }

  const ai = getClient();
  if (!ai) {
    const err = new Error(
      'GEMINI_API_KEY yapılandırılmamış. Lütfen Settings > Secrets panelinden GEMINI_API_KEY değerini tanımlayın.',
    );
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const blockType = mimeType === 'application/pdf' ? 'document' : 'image';

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Eliar & Elips Tekstil teklif formlarını, proforma faturalarını ve irsaliyelerini hızlıca JSON olarak ayrıştır. Müşteri/fabrika adı, teklif/referans no, tarih (YYYY-MM-DD), para birimi (USD/EUR/TRY/UZS), genel toplam ve tüm satırları (büyük harf kod, parça adı, birim, adet, birim fiyat) çıkar. Belgede yoksa boş string veya 0 yaz; uydurma veri ekleme.',
    input: [
      {
        type: blockType,
        mime_type: mimeType,
        data: base64Data,
      },
      {
        type: 'text',
        text: 'Belgedeki başlık bilgilerini, toplam tutarı ve tüm parça satırlarını JSON olarak döndür.',
      },
    ],
    generation_config: { thinking_level: 'minimal' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: QUOTE_JSON_SCHEMA,
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Modelden geçerli bir ayrıştırma yanıtı alınamadı.');
  }

  let parsed: Partial<ParsedQuoteResult>;
  try {
    parsed = JSON.parse(rawText) as Partial<ParsedQuoteResult>;
  } catch {
    throw new Error('Belge çıktısı JSON biçiminde okunamadı.');
  }

  return normalizeParsedQuote(parsed);
}
