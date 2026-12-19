import type { TDocumentDefinitions, Content } from 'pdfmake/interfaces';
import type { QuoteRecord, ReportData } from './types.ts';
import { formatTashkentDate, formatTashkentDateTime } from './timezone.ts';

type PdfMakeLike = {
  vfs?: Record<string, string>;
  addVirtualFileSystem?: (vfs: Record<string, string>) => void;
  createPdf: (docDefinition: TDocumentDefinitions) => {
    download: (fileName: string) => void;
  };
};

let pdfMakeReadyPromise: Promise<PdfMakeLike> | null = null;

async function getPdfMake(): Promise<PdfMakeLike> {
  if (!pdfMakeReadyPromise) {
    pdfMakeReadyPromise = (async () => {
      const [pmMod, vfsMod] = await Promise.all([
        import('pdfmake/build/pdfmake'),
        import('pdfmake/build/vfs_fonts'),
      ]);
      const pdfMake = (pmMod.default ?? pmMod) as unknown as PdfMakeLike;
      const vfsCandidate =
        (vfsMod as unknown as { pdfMake?: { vfs?: Record<string, string> }; vfs?: Record<string, string>; default?: Record<string, string> });
      const vfs = vfsCandidate.pdfMake?.vfs ?? vfsCandidate.vfs ?? vfsCandidate.default ?? {};
      if (typeof pdfMake.addVirtualFileSystem === 'function') {
        pdfMake.addVirtualFileSystem(vfs);
      } else {
        pdfMake.vfs = vfs;
      }
      return pdfMake;
    })();
  }
  return pdfMakeReadyPromise;
}

/**
 * %100 UTF-8 Türkçe karakter destekli gerçek PDF satış raporu indirir
 * (iFrame ve Telegram WebView ortamlarında window.print() kısıtına takılmaz).
 */
export async function downloadReportPdf(report: ReportData, periodLabel: string): Promise<void> {
  const pdfMake = await getPdfMake();

  const categoryRows = [
    [
      { text: 'Kategori', bold: true, color: '#FFFFFF', fillColor: '#0057B8' },
      { text: 'Satılan Adet', bold: true, alignment: 'right' as const, color: '#FFFFFF', fillColor: '#0057B8' },
    ],
    ...report.categoryBreakdown.map((c) => [
      { text: c.category, margin: [0, 2, 0, 2] as [number, number, number, number] },
      { text: String(c.totalQty), alignment: 'right' as const, bold: true },
    ]),
  ];

  const topPartRows = [
    [
      { text: 'Kod', bold: true, color: '#FFFFFF', fillColor: '#0057B8' },
      { text: 'Ürün Adı', bold: true, color: '#FFFFFF', fillColor: '#0057B8' },
      { text: 'Kategori', bold: true, color: '#FFFFFF', fillColor: '#0057B8' },
      { text: 'Adet', bold: true, alignment: 'right' as const, color: '#FFFFFF', fillColor: '#0057B8' },
    ],
    ...report.topParts.map((p) => [
      { text: p.stockCode || '—', bold: true, color: '#0057B8' },
      { text: p.stockName },
      { text: p.category, color: '#475569' },
      { text: `${p.totalQty} ${p.unit}`, alignment: 'right' as const, bold: true },
    ]),
  ];

  const saleDetailBody = [
    [
      { text: 'Tarih', bold: true, color: '#FFFFFF', fillColor: '#0F172A' },
      { text: 'Tesis / Müşteri', bold: true, color: '#FFFFFF', fillColor: '#0F172A' },
      { text: 'Ref / Not', bold: true, color: '#FFFFFF', fillColor: '#0F172A' },
      { text: 'Kod', bold: true, color: '#FFFFFF', fillColor: '#0F172A' },
      { text: 'Ürün Adı', bold: true, color: '#FFFFFF', fillColor: '#0F172A' },
      { text: 'Adet', bold: true, alignment: 'right' as const, color: '#FFFFFF', fillColor: '#0F172A' },
    ],
    ...report.sales.flatMap((s) =>
      s.items.map((item) => [
        { text: formatTashkentDate(s.saleDate), fontSize: 8 },
        { text: s.customerName, fontSize: 8 },
        { text: s.referenceNo || s.notes || '—', fontSize: 8, color: '#475569' },
        { text: item.stockCode || '—', fontSize: 8, bold: true, color: '#0057B8' },
        { text: item.stockName, fontSize: 8 },
        { text: `${item.quantity} ${item.unit}`, fontSize: 8, alignment: 'right' as const, bold: true },
      ]),
    ),
  ];

  const content: Content[] = [
    {
      text: 'ELİAR & ELİPS TEKSTİL',
      fontSize: 10,
      bold: true,
      color: '#0057B8',
      characterSpacing: 1.5,
      margin: [0, 0, 0, 2],
    },
    {
      text: 'Yedek Parça Satış ve Depo Raporu',
      fontSize: 18,
      bold: true,
      color: '#0B1220',
      margin: [0, 0, 0, 4],
    },
    {
      text: `Dönem: ${periodLabel} (${formatTashkentDate(report.startDate)} – ${formatTashkentDate(report.endDate)})  ·  Asia/Tashkent (UTC+5)  ·  Oluşturma: ${formatTashkentDateTime(new Date())}`,
      fontSize: 8.5,
      color: '#64748B',
      margin: [0, 0, 0, 14],
    },
    {
      columns: [
        {
          stack: [
            { text: 'Satılan Parça Adedi', fontSize: 8, color: '#64748B' },
            { text: String(report.totalSoldQty), fontSize: 18, bold: true, color: '#059669' },
          ],
          fillColor: '#F4F7FB',
          margin: [0, 0, 6, 0],
        },
        {
          stack: [
            { text: 'Hizmet Verilen Tesis', fontSize: 8, color: '#64748B' },
            { text: String(report.facilitiesServed), fontSize: 18, bold: true, color: '#0057B8' },
          ],
          fillColor: '#F4F7FB',
          margin: [3, 0, 3, 0],
        },
        {
          stack: [
            { text: 'Toplam Satış Kaydı', fontSize: 8, color: '#64748B' },
            { text: String(report.sales.length), fontSize: 18, bold: true, color: '#0B1220' },
          ],
          fillColor: '#F4F7FB',
          margin: [6, 0, 0, 0],
        },
      ],
      margin: [0, 0, 0, 16],
    },
  ];

  if (report.categoryBreakdown.length > 0) {
    content.push(
      { text: 'Kategori Bazlı Dağılım', fontSize: 12, bold: true, color: '#0B1220', margin: [0, 0, 0, 6] },
      {
        table: { headerRows: 1, widths: ['*', 90], body: categoryRows },
        layout: 'lightHorizontalLines',
        margin: [0, 0, 0, 14],
      },
    );
  }

  if (report.topParts.length > 0) {
    content.push(
      { text: 'En Çok Satılan İlk 5 Parça', fontSize: 12, bold: true, color: '#0B1220', margin: [0, 0, 0, 6] },
      {
        table: { headerRows: 1, widths: [75, '*', 85, 70], body: topPartRows },
        layout: 'lightHorizontalLines',
        margin: [0, 0, 0, 16],
      },
    );
  }

  if (report.sales.length > 0) {
    content.push(
      { text: 'Satış Dökümü', fontSize: 12, bold: true, color: '#0B1220', margin: [0, 0, 0, 6] },
      {
        table: { headerRows: 1, widths: [56, 85, 70, 56, '*', 50], body: saleDetailBody },
        layout: 'lightHorizontalLines',
      },
    );
  } else {
    content.push({
      text: 'Seçilen dönem için satış kaydı bulunmuyor.',
      fontSize: 10,
      color: '#64748B',
      margin: [0, 12, 0, 0],
    });
  }

  const docDefinition: TDocumentDefinitions = {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    pageMargins: [32, 32, 32, 32],
    content,
    defaultStyle: {
      fontSize: 9,
      color: '#0F172A',
    },
    footer: (currentPage, pageCount) => ({
      text: `Eliar & Elips Depo  ·  Sayfa ${currentPage} / ${pageCount}`,
      alignment: 'center',
      fontSize: 7.5,
      color: '#94A3B8',
      margin: [0, 10, 0, 0],
    }),
  };

  const fileSafe = `eliar-elips-rapor-${report.startDate}-${report.endDate}.pdf`;
  pdfMake.createPdf(docDefinition).download(fileSafe);
}

/**
 * Teklif İste (RFQ) belgesini gerçek indirilebilir PDF olarak oluşturur.
 */
export async function downloadRfqPdf(quote: QuoteRecord): Promise<void> {
  const pdfMake = await getPdfMake();

  const body = [
    [
      { text: 'No', bold: true, color: '#FFFFFF', fillColor: '#0057B8' },
      { text: 'Ürün Kodu', bold: true, color: '#FFFFFF', fillColor: '#0057B8' },
      { text: 'Parça Adı', bold: true, color: '#FFFFFF', fillColor: '#0057B8' },
      { text: 'Adet', bold: true, alignment: 'right' as const, color: '#FFFFFF', fillColor: '#0057B8' },
      { text: 'Birim', bold: true, color: '#FFFFFF', fillColor: '#0057B8' },
    ],
    ...quote.items.map((item, idx) => [
      { text: String(idx + 1) },
      { text: item.code || '—', bold: true, color: '#0057B8' },
      { text: item.name },
      { text: String(item.quantity), alignment: 'right' as const, bold: true },
      { text: item.unit || 'Adet' },
    ]),
  ];

  const docDefinition: TDocumentDefinitions = {
    pageSize: 'A4',
    pageMargins: [34, 34, 34, 34],
    defaultStyle: { fontSize: 9.5, color: '#0F172A' },
    content: [
      { text: 'ELİAR & ELİPS TEKSTİL', fontSize: 10, bold: true, color: '#0057B8', characterSpacing: 1.5 },
      { text: 'Yedek Parça Teklif Talebi (RFQ)', fontSize: 18, bold: true, margin: [0, 2, 0, 8] },
      {
        text: `Müşteri / Tesis: ${quote.customerName}\nRef No: ${quote.referenceNo || '—'}\nTarih: ${formatTashkentDate(quote.documentDate)}\nHazırlayan: ${quote.operatorName}`,
        fontSize: 9.5,
        color: '#334155',
        margin: [0, 0, 0, 12],
      },
      {
        table: { headerRows: 1, widths: [28, 95, '*', 52, 54], body },
        layout: 'lightHorizontalLines',
        margin: [0, 0, 0, 12],
      },
      ...(quote.notes
        ? [{ text: `Not: ${quote.notes}`, fontSize: 9, color: '#475569', margin: [0, 4, 0, 0] as [number, number, number, number] }]
        : []),
    ],
  };

  const refSafe = (quote.referenceNo || 'rfq').replace(/[^A-Za-z0-9_-]/g, '-');
  pdfMake.createPdf(docDefinition).download(`eliar-rfq-${refSafe}.pdf`);
}
