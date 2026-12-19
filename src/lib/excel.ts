import * as XLSX from 'xlsx';
import {
  STOCK_CATEGORIES,
  STOCK_UNITS,
  CURRENCIES,
  type Currency,
  type ReportData,
  type StockCategory,
  type StockUnit,
} from './types.ts';
import { formatTashkentDate, formatTashkentDateTime } from './timezone.ts';

export function downloadStockImportTemplate(): void {
  const sampleHeaders = [
    ['Kod', 'Parça Adı', 'Kategori', 'Adet', 'Alt Sınır', 'Birim', 'Konum', 'Not'],
  ];
  const guideRows = [
    ['Mekatronik / Elektronik / Kontrolörler', 'Zorunlu: Parça Adı', 'Birim: Adet / Metre / Set / Kutu'],
  ];

  const wb = XLSX.utils.book_new();
  const wsData = XLSX.utils.aoa_to_sheet(sampleHeaders);
  wsData['!cols'] = [
    { wch: 16 },
    { wch: 30 },
    { wch: 16 },
    { wch: 10 },
    { wch: 12 },
    { wch: 10 },
    { wch: 16 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsData, 'Stok Şablonu');

  const wsGuide = XLSX.utils.aoa_to_sheet([['Kategoriler', 'Açıklama', 'Birimler'], ...guideRows]);
  wsGuide['!cols'] = [{ wch: 36 }, { wch: 24 }, { wch: 32 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Kullanım Notları');

  XLSX.writeFile(wb, 'eliar-elips-stok-sablonu.xlsx');
}

export interface ImportedStockDraft {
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
}

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .replaceAll('ı', 'i')
    .replaceAll('İ', 'i')
    .replaceAll('ş', 's')
    .replaceAll('ğ', 'g')
    .replaceAll('ü', 'u')
    .replaceAll('ö', 'o')
    .replaceAll('ç', 'c')
    .replace(/\s+/g, ' ');
}

function matchCategory(raw: string): StockCategory {
  const n = normalizeHeader(raw);
  if (n.includes('elektron')) return 'Elektronik';
  if (n.includes('kontrol') || n.includes('plc') || n.includes('surucu')) return 'Kontrolörler';
  if (n.includes('mekat')) return 'Mekatronik';
  return (STOCK_CATEGORIES.find((c) => normalizeHeader(c) === n) ?? 'Mekatronik') as StockCategory;
}

function matchUnit(raw: string): StockUnit {
  const n = normalizeHeader(raw);
  if (n.includes('metr')) return 'Metre';
  if (n.includes('set') || n.includes('takim')) return 'Set';
  if (n.includes('kutu')) return 'Kutu';
  return (STOCK_UNITS.find((u) => normalizeHeader(u) === n) ?? 'Adet') as StockUnit;
}

function matchCurrency(raw: string): Currency {
  const upper = raw.trim().toUpperCase();
  if (CURRENCIES.includes(upper as Currency)) return upper as Currency;
  if (upper === 'TL' || upper === '₺') return 'TRY';
  if (upper === '€') return 'EUR';
  if (upper === '$') return 'USD';
  return 'USD';
}

export async function parseStockImportFile(file: File): Promise<ImportedStockDraft[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const ws = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

  const drafts: ImportedStockDraft[] = [];
  for (const row of rawRows) {
    const map = new Map<string, unknown>();
    for (const [k, v] of Object.entries(row)) {
      map.set(normalizeHeader(k), v);
    }

    const pick = (...keys: string[]) => {
      for (const k of keys) {
        if (map.has(k) && String(map.get(k) ?? '').trim() !== '') {
          return String(map.get(k)).trim();
        }
      }
      return '';
    };

    const name = pick('parca adi', 'ad', 'adi', 'name', 'urun adi', 'urun');
    if (!name) continue;

    const priceStr = pick('birim fiyat', 'fiyat', 'unitprice', 'price').replace(',', '.');
    const parsedPrice = priceStr !== '' ? Number(priceStr) : NaN;

    drafts.push({
      code: pick('kod', 'parca kodu', 'stok kodu', 'code'),
      name,
      category: matchCategory(pick('kategori', 'category')),
      quantity: Math.max(0, Math.round(Number(pick('adet', 'miktar', 'quantity', 'qty').replace(',', '.')) || 0)),
      minStock: Math.max(0, Math.round(Number(pick('kritik stok', 'min stok', 'minstock', 'kritik').replace(',', '.')) || 0)),
      unit: matchUnit(pick('birim', 'unit')),
      location: pick('konum', 'raf', 'dolap', 'location'),
      unitPrice: Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : null,
      currency: matchCurrency(pick('para birimi', 'doviz', 'currency')),
      notes: pick('not', 'notlar', 'aciklama', 'notes'),
    });
  }

  return drafts;
}

export function exportReportToExcel(report: ReportData, titleLabel: string): void {
  const wb = XLSX.utils.book_new();

  // 1) Özet sayfası (yalnızca adet ve tesis bazlı)
  const summaryRows: Array<Array<string | number>> = [
    ['ELİPS TEKSTİL ELİAR PARÇA SATIŞ RAPORU', titleLabel],
    ['Saat Dilimi', 'Asia/Tashkent (UTC+5)'],
    ['Tarih Aralığı', `${formatTashkentDate(report.startDate)} - ${formatTashkentDate(report.endDate)}`],
    ['Toplam Çıkan Parça Adedi', report.totalSoldQty],
    ['Toplam İşlem Sayısı', report.sales.length],
    ['Hizmet Verilen Tesis', report.facilitiesServed],
    [],
    ['Kategori Bazlı Dağılım'],
    ['Kategori', 'Çıkış Adedi'],
  ];

  for (const c of report.categoryBreakdown) {
    summaryRows.push([c.category, c.totalQty]);
  }

  summaryRows.push([]);
  summaryRows.push(['En Çok Satılan İlk 5 Parça']);
  summaryRows.push(['Kod', 'Parça Adı', 'Kategori', 'Satılan Adet', 'Birim']);
  for (const p of report.topParts) {
    summaryRows.push([p.stockCode || '-', p.stockName, p.category, p.totalQty, p.unit]);
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 26 }, { wch: 34 }, { wch: 18 }, { wch: 14 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Özet');

  // 2) Satış / Çıkış Detayı
  const salesRows: Array<Array<string | number>> = [
    ['Tarih', 'Müşteri/Tesis', 'Ref / Tür', 'Sorumlu', 'Parça Kodu', 'Parça Adı', 'Kategori', 'Adet', 'Birim', 'Not'],
  ];
  for (const s of report.sales) {
    for (const item of s.items) {
      salesRows.push([
        formatTashkentDate(s.saleDate),
        s.customerName,
        s.referenceNo || s.notes || '-',
        s.operatorName,
        item.stockCode || '-',
        item.stockName,
        item.category,
        item.quantity,
        item.unit,
        s.notes || '',
      ]);
    }
  }
  const wsSales = XLSX.utils.aoa_to_sheet(salesRows);
  wsSales['!cols'] = [
    { wch: 12 }, { wch: 26 }, { wch: 16 }, { wch: 10 }, { wch: 16 },
    { wch: 34 }, { wch: 14 }, { wch: 8 }, { wch: 10 }, { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSales, 'Satış Detayı');

  // 3) Aktif Stok
  const stockRows: Array<Array<string | number>> = [
    ['Kod', 'Parça Adı', 'Kategori', 'Mevcut Adet', 'Alt Sınır', 'Birim', 'Raf/Konum', 'Son Güncelleme', 'Not'],
  ];
  for (const st of report.activeStocks) {
    stockRows.push([
      st.code || '-',
      st.name,
      st.category,
      st.quantity,
      st.minStock,
      st.unit,
      st.location || '-',
      formatTashkentDateTime(st.updatedAt),
      st.notes || '',
    ]);
  }
  const wsStock = XLSX.utils.aoa_to_sheet(stockRows);
  wsStock['!cols'] = [
    { wch: 18 }, { wch: 36 }, { wch: 16 }, { wch: 12 }, { wch: 12 },
    { wch: 10 }, { wch: 18 }, { wch: 18 }, { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsStock, 'Aktif Stok');

  XLSX.writeFile(wb, `eliar-elips-rapor-${report.startDate}_${report.endDate}.xlsx`);
}
