import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileDown,
  BarChart3,
  Search,
  Factory,
  Hash,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from 'recharts';
import { EmptyState } from './EmptyState.tsx';
import { api } from '../lib/api.ts';
import {
  formatMoney,
  type FacilityHistoryRow,
  type QuoteRecord,
  type ReportData,
} from '../lib/types.ts';
import {
  formatTashkentDate,
  formatTashkentDateTime,
  getMonthlyReportRange,
  getWeeklyReportRange,
} from '../lib/timezone.ts';
import { exportReportToExcel } from '../lib/excel.ts';
import { downloadReportPdf } from '../lib/pdfReport.ts';
import { triggerHaptic } from '../lib/telegram.ts';

interface ReportsTabProps {
  theme: 'light' | 'dark';
  onToast: (type: 'success' | 'error' | 'warning', text: string) => void;
}

type ReportMode = 'weekly' | 'monthly' | 'all' | 'custom';
type ChartView = 'top' | 'category' | 'trend';

interface CategoryPartRow {
  key: string;
  code: string;
  name: string;
  unit: string;
  qty: number;
}

export function ReportsTab({ theme, onToast }: ReportsTabProps) {
  const [mode, setMode] = useState<ReportMode>('all');
  const [chartView, setChartView] = useState<ChartView>('top');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [customStart, setCustomStart] = useState(() => getWeeklyReportRange().startDate);
  const [customEnd, setCustomEnd] = useState(() => getMonthlyReportRange().endDate);
  const [report, setReport] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);

  // Alt açılır/kapanır detay bölümleri
  const [openSection, setOpenSection] = useState<'facility' | 'ref' | 'sales' | null>(null);

  // Tesise Satılan Parçalar
  const [facilityQuery, setFacilityQuery] = useState('');
  const [knownFacilities, setKnownFacilities] = useState<string[]>([]);
  const [facilityRows, setFacilityRows] = useState<FacilityHistoryRow[]>([]);
  const [facilityLoading, setFacilityLoading] = useState(false);

  // Ref No Arama
  const [refInput, setRefInput] = useState('');
  const [refResults, setRefResults] = useState<QuoteRecord[] | null>(null);
  const [refLoading, setRefLoading] = useState(false);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getReport(mode, customStart, customEnd);
      setReport(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rapor yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [mode, customStart, customEnd]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useEffect(() => {
    void api
      .getFacilityHistory('')
      .then((res) => setKnownFacilities(res.facilities))
      .catch(() => {});
  }, []);

  // Kategori bazlı satılan parçaları anlık hesapla
  const categoryPartsMap = useMemo(() => {
    const map = new Map<string, CategoryPartRow[]>();
    if (!report) return map;
    const agg = new Map<string, Map<string, CategoryPartRow>>();
    for (const s of report.sales) {
      for (const item of s.items) {
        const cat = item.category || 'Diğer';
        if (!agg.has(cat)) agg.set(cat, new Map());
        const catBucket = agg.get(cat)!;
        const partKey = item.stockId || item.stockCode || item.stockName;
        const prev = catBucket.get(partKey);
        if (prev) {
          prev.qty += item.quantity;
        } else {
          catBucket.set(partKey, {
            key: partKey,
            code: item.stockCode || '—',
            name: item.stockName,
            unit: item.unit || 'Adet',
            qty: item.quantity,
          });
        }
      }
    }
    for (const [cat, bucket] of agg.entries()) {
      map.set(
        cat,
        Array.from(bucket.values()).sort((a, b) => b.qty - a.qty),
      );
    }
    return map;
  }, [report]);

  // Günlük satış trendi
  const trendData = useMemo(() => {
    if (!report) return [];
    const byDate = new Map<string, number>();
    for (const s of report.sales) {
      const qty = s.items.reduce((acc, i) => acc + i.quantity, 0);
      byDate.set(s.saleDate, (byDate.get(s.saleDate) ?? 0) + qty);
    }
    return Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, adet]) => ({
        date,
        label: date.slice(5).replace('-', '/'),
        adet,
      }));
  }, [report]);

  // Geçerli seçili kategori (dönem değişirse güncelle)
  const activeCategory = useMemo(() => {
    if (!report || !selectedCategory) return null;
    return report.categoryBreakdown.some((c) => c.category === selectedCategory)
      ? selectedCategory
      : null;
  }, [report, selectedCategory]);

  const activeCategoryParts = useMemo(() => {
    if (!activeCategory) return [];
    return categoryPartsMap.get(activeCategory) ?? [];
  }, [activeCategory, categoryPartsMap]);

  const handleFacilitySearch = async (query: string) => {
    setFacilityQuery(query);
    if (!query.trim()) {
      setFacilityRows([]);
      return;
    }
    setFacilityLoading(true);
    try {
      const res = await api.getFacilityHistory(query.trim());
      setFacilityRows(res.history);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Tesis geçmişi alınamadı.');
    } finally {
      setFacilityLoading(false);
    }
  };

  const handleRefSearch = async () => {
    if (!refInput.trim()) return;
    setRefLoading(true);
    try {
      const res = await api.searchByRef(refInput.trim());
      setRefResults(res.quotes);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Ref No araması başarısız.');
    } finally {
      setRefLoading(false);
    }
  };

  const titleLabel =
    mode === 'weekly'
      ? 'Bu Hafta'
      : mode === 'monthly'
        ? 'Bu Ay'
        : mode === 'all'
          ? 'Tüm Zamanlar'
          : 'Özel Tarih';

  const handleExcel = () => {
    if (!report) return;
    exportReportToExcel(report, titleLabel);
    triggerHaptic('success');
    onToast('success', 'Excel (.xlsx) raporu indirildi.');
  };

  const handlePdf = async () => {
    if (!report || pdfBusy) return;
    setPdfBusy(true);
    try {
      await downloadReportPdf(report, titleLabel);
      triggerHaptic('success');
      onToast('success', 'PDF raporu indirildi.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'PDF indirilemedi.');
    } finally {
      setPdfBusy(false);
    }
  };

  const isDark = theme === 'dark';
  const gridColor = isDark ? '#1E2D45' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#475569';
  const barColor = isDark ? '#2B8CFF' : '#0057B8';
  const mutedBarColor = isDark ? '#334155' : '#CBD5E1';

  const topChartData =
    report?.topParts.map((p) => ({
      shortLabel: (p.stockCode || p.stockName).slice(0, 10),
      fullName: p.stockName,
      code: p.stockCode || '—',
      unit: p.unit,
      adet: p.totalQty,
    })) ?? [];

  const categoryChartData =
    report?.categoryBreakdown.map((c) => ({
      category: c.category,
      shortLabel: c.category.length > 9 ? `${c.category.slice(0, 8)}.` : c.category,
      adet: c.totalQty,
    })) ?? [];

  const drilldownChartData = activeCategoryParts.slice(0, 8).map((p) => ({
    shortLabel: (p.code !== '—' ? p.code : p.name).slice(0, 10),
    fullName: p.name,
    code: p.code,
    unit: p.unit,
    adet: p.qty,
  }));

  const currencyRowsWithValue = (report?.currencyTotals ?? []).filter((c) => c.total > 0);

  return (
    <div className="space-y-2.5 sm:space-y-4">
      {/* 1. Tek Satır Kompakt Üst Bar: Dönem + Excel/PDF */}
      <div className="space-y-2 no-print">
        <div className="flex items-center justify-between gap-2">
          <div className="grid grid-cols-4 gap-0.5 p-0.5 panel-subtle rounded-lg flex-1 max-w-[320px]">
            {(
              [
                ['weekly', 'Hafta'],
                ['monthly', 'Ay'],
                ['all', 'Tümü'],
                ['custom', 'Özel'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setMode(k);
                  triggerHaptic('select');
                }}
                className={`h-8 rounded-md text-[11px] sm:text-xs transition-colors whitespace-nowrap ${
                  mode === k
                    ? 'brand-btn font-semibold'
                    : 'text-slate-600 dark:text-slate-400 font-medium'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!report || loading}
              onClick={handleExcel}
              aria-label="Excel İndir"
              title="Excel (.xlsx) İndir"
              className="h-9 px-2.5 sm:px-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span className="hidden sm:inline">Excel</span>
            </button>
            <button
              type="button"
              disabled={!report || loading || pdfBusy}
              onClick={() => void handlePdf()}
              aria-label="PDF İndir"
              title="PDF İndir"
              className="h-9 px-2.5 sm:px-3 rounded-lg brand-btn text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
            >
              <FileDown className="w-4 h-4" />
              <span className="hidden sm:inline">{pdfBusy ? '...' : 'PDF'}</span>
            </button>
          </div>
        </div>

        {/* Tarih aralığı yalnızca Özel seçildiğinde görünür */}
        {mode === 'custom' && (
          <div className="grid grid-cols-2 gap-2 panel-card rounded-xl p-2">
            <input
              type="date"
              value={customStart}
              aria-label="Başlangıç tarihi"
              onChange={(e) => setCustomStart(e.target.value)}
              className="h-9 px-2.5 rounded-lg field-input text-xs"
            />
            <input
              type="date"
              value={customEnd}
              aria-label="Bitiş tarihi"
              onChange={(e) => setCustomEnd(e.target.value)}
              className="h-9 px-2.5 rounded-lg field-input text-xs"
            />
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300 no-print">
          {error}
        </div>
      )}

      {/* A4 Yazdırma Başlığı */}
      {report && (
        <div className="print-only border-b-2 border-slate-800 pb-3 mb-4">
          <h1 className="text-lg font-bold tracking-wide text-slate-900 text-center">
            ELİAR &amp; ELİPS PARÇA SATIŞ RAPORU
          </h1>
          <p className="text-xs text-slate-600 text-center mt-1">
            {formatTashkentDate(report.startDate)} – {formatTashkentDate(report.endDate)} ·
            Asia/Tashkent (UTC+5) · {formatTashkentDateTime(new Date())}
          </p>
        </div>
      )}

      {/* 2. İnce Tek Satır Mini KPI Şeridi */}
      {report && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 divide-x divide-slate-200 dark:divide-[#1E2D45] panel-card rounded-xl overflow-hidden print-surface">
            <div className="py-2 px-2 text-center">
              <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-none">Satış</p>
              <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5 leading-tight">
                {report.sales.length}
              </p>
            </div>
            <div className="py-2 px-2 text-center">
              <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-none">Adet</p>
              <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5 leading-tight">
                {report.totalSoldQty}
              </p>
            </div>
            <div className="py-2 px-2 text-center">
              <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-none">Tesis</p>
              <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#0057B8] dark:text-[#2B8CFF] mt-0.5 leading-tight">
                {report.facilitiesServed}
              </p>
            </div>
          </div>

          {currencyRowsWithValue.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-1 text-[11px] text-slate-600 dark:text-slate-400">
              {currencyRowsWithValue.map((c) => (
                <span key={c.currency} className="font-mono tabular-nums">
                  {c.currency}:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {formatMoney(c.total, c.currency)}
                  </strong>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. Ana Grafik Kartı (Scroll olmadan ilk görünümde!) */}
      {loading && !report ? (
        <div className="panel-card rounded-2xl h-[300px] animate-pulse" />
      ) : report && report.sales.length === 0 && report.topParts.length === 0 ? (
        <div className="no-print">
          <EmptyState
            icon={BarChart3}
            title="Bu dönem için satış hareketi yok"
            description="Teklif onaylandığında veya satış kaydedildiğinde grafik burada oluşur."
          />
        </div>
      ) : report ? (
        <div className="panel-card rounded-xl sm:rounded-2xl p-2.5 sm:p-4 space-y-2.5 no-print">
          {/* 3'lü Grafik Geçiş Çipi */}
          <div className="grid grid-cols-3 gap-1 p-0.5 panel-subtle rounded-lg">
            {(
              [
                ['top', 'En Çok Satılan'],
                ['category', 'Kategoriler'],
                ['trend', 'Trend'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setChartView(k);
                  triggerHaptic('select');
                }}
                className={`h-8 rounded-md text-[11px] sm:text-xs whitespace-nowrap transition-colors ${
                  chartView === k
                    ? 'bg-white dark:bg-[#0D1526] text-[#0057B8] dark:text-[#2B8CFF] font-semibold shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 font-medium'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {chartView === 'top' && (
            <div className="space-y-2">
              <div className="h-[245px] sm:h-[290px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={topChartData}
                    margin={{ top: 8, right: 8, left: -18, bottom: 4 }}
                  >
                    <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="shortLabel"
                      tick={{ fill: tickColor, fontSize: 10 }}
                      axisLine={{ stroke: gridColor }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: tickColor, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: isDark ? 'rgba(43,140,255,0.08)' : 'rgba(0,87,184,0.06)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const item = payload[0].payload as (typeof topChartData)[number];
                        return (
                          <div className="rounded-xl border border-slate-200 dark:border-[#1E2D45] bg-white dark:bg-[#0D1526] px-2.5 py-2 shadow-lg text-xs max-w-[220px]">
                            <p className="font-mono font-semibold text-[#0057B8] dark:text-[#2B8CFF]">
                              {item.code}
                            </p>
                            <p className="text-slate-900 dark:text-slate-100 font-medium leading-snug mt-0.5">
                              {item.fullName}
                            </p>
                            <p className="text-emerald-600 dark:text-emerald-400 font-mono font-semibold mt-1 tabular-nums">
                              {item.adet} {item.unit}
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="adet" fill={barColor} radius={[6, 6, 0, 0]} maxBarSize={42} />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] border-t border-slate-200 dark:border-[#1E2D45]">
                {report.topParts.map((p, idx) => (
                  <div
                    key={p.stockId}
                    className="py-1.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex items-baseline gap-1.5">
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                        {idx + 1}.
                      </span>
                      <div className="min-w-0">
                        <p className="text-slate-900 dark:text-slate-100 font-medium truncate">
                          {p.stockName}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          <span className="font-mono text-[#0057B8] dark:text-[#2B8CFF]">
                            {p.stockCode || '—'}
                          </span>{' '}
                          · {p.category}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                      {p.totalQty} {p.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {chartView === 'category' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
              {/* Sol: Tıklanabilir Kategori Satırları */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Detay için kategori seçin
                  </span>
                  {activeCategory && (
                    <button
                      type="button"
                      onClick={() => setSelectedCategory(null)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0057B8] dark:text-[#2B8CFF]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Tümü
                    </button>
                  )}
                </div>

                <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] border border-slate-200 dark:border-[#1E2D45] rounded-xl overflow-hidden">
                  {report.categoryBreakdown.map((row) => {
                    const selected = activeCategory === row.category;
                    return (
                      <button
                        key={row.category}
                        type="button"
                        onClick={() => {
                          setSelectedCategory(selected ? null : row.category);
                          triggerHaptic('select');
                        }}
                        className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left text-xs transition-colors ${
                          selected
                            ? 'bg-[#0057B8]/10 dark:bg-[#2B8CFF]/15 text-[#0057B8] dark:text-[#2B8CFF] font-semibold'
                            : 'hover:bg-slate-50 dark:hover:bg-[#141F36]/60 text-slate-800 dark:text-slate-200 font-medium'
                        }`}
                      >
                        <span className="truncate">{row.category}</span>
                        <span className="font-mono tabular-nums font-bold shrink-0">
                          {row.totalQty}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {activeCategory && activeCategoryParts.length > 0 && (
                  <div className="pt-1 space-y-1">
                    <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 px-1">
                      {activeCategory} — Satılan Parçalar ({activeCategoryParts.length})
                    </p>
                    <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] border border-slate-200 dark:border-[#1E2D45] rounded-xl max-h-56 overflow-y-auto">
                      {activeCategoryParts.map((part) => (
                        <div
                          key={part.key}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="text-slate-900 dark:text-slate-100 font-medium truncate">
                              {part.name}
                            </p>
                            <p className="text-[10px] font-mono text-[#0057B8] dark:text-[#2B8CFF]">
                              {part.code}
                            </p>
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                            {part.qty} {part.unit}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Sağ: Kategori veya Seçili Kategori Parça Grafiği */}
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 px-1">
                  {activeCategory
                    ? `${activeCategory} Parça Dağılımı`
                    : 'Kategori Satış Dağılımı'}
                </p>
                <div className="h-[245px] sm:h-[290px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {activeCategory ? (
                      <BarChart
                        data={drilldownChartData}
                        margin={{ top: 8, right: 8, left: -18, bottom: 4 }}
                      >
                        <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
                        <XAxis
                          dataKey="shortLabel"
                          tick={{ fill: tickColor, fontSize: 10 }}
                          axisLine={{ stroke: gridColor }}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fill: tickColor, fontSize: 10 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: isDark ? 'rgba(43,140,255,0.08)' : 'rgba(0,87,184,0.06)' }}
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const item = payload[0].payload as (typeof drilldownChartData)[number];
                            return (
                              <div className="rounded-xl border border-slate-200 dark:border-[#1E2D45] bg-white dark:bg-[#0D1526] px-2.5 py-2 shadow-lg text-xs max-w-[220px]">
                                <p className="font-mono font-semibold text-[#0057B8] dark:text-[#2B8CFF]">
                                  {item.code}
                                </p>
                                <p className="text-slate-900 dark:text-slate-100 font-medium mt-0.5 leading-snug">
                                  {item.fullName}
                                </p>
                                <p className="text-emerald-600 dark:text-emerald-400 font-mono font-semibold mt-1 tabular-nums">
                                  {item.adet} {item.unit}
                                </p>
                              </div>
                            );
                          }}
                        />
                        <Bar dataKey="adet" fill={barColor} radius={[6, 6, 0, 0]} maxBarSize={42} />
                      </BarChart>
                    ) : (
                      <BarChart
                        data={categoryChartData}
                        margin={{ top: 8, right: 8, left: -18, bottom: 4 }}
                      >
                        <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
                        <XAxis
                          dataKey="shortLabel"
                          tick={{ fill: tickColor, fontSize: 10 }}
                          axisLine={{ stroke: gridColor }}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fill: tickColor, fontSize: 10 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: isDark ? 'rgba(43,140,255,0.08)' : 'rgba(0,87,184,0.06)' }}
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const item = payload[0].payload as (typeof categoryChartData)[number];
                            return (
                              <div className="rounded-xl border border-slate-200 dark:border-[#1E2D45] bg-white dark:bg-[#0D1526] px-2.5 py-2 shadow-lg text-xs">
                                <p className="text-slate-900 dark:text-slate-100 font-semibold">
                                  {item.category}
                                </p>
                                <p className="text-emerald-600 dark:text-emerald-400 font-mono font-semibold mt-0.5 tabular-nums">
                                  {item.adet} Adet
                                </p>
                              </div>
                            );
                          }}
                        />
                        <Bar
                          dataKey="adet"
                          radius={[6, 6, 0, 0]}
                          maxBarSize={48}
                          onClick={(data) => {
                            const cat = (data as unknown as { category?: string })?.category;
                            if (cat) setSelectedCategory(cat);
                          }}
                          className="cursor-pointer"
                        >
                          {categoryChartData.map((entry) => (
                            <Cell
                              key={entry.category}
                              fill={
                                !activeCategory || activeCategory === entry.category
                                  ? barColor
                                  : mutedBarColor
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {chartView === 'trend' && (
            <div className="h-[250px] sm:h-[290px] w-full">
              {trendData.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500">
                  Trend verisi bulunamadı.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={trendData}
                    margin={{ top: 8, right: 8, left: -18, bottom: 4 }}
                  >
                    <defs>
                      <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={barColor} stopOpacity={0.32} />
                        <stop offset="95%" stopColor={barColor} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: tickColor, fontSize: 10 }}
                      axisLine={{ stroke: gridColor }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: tickColor, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const item = payload[0].payload as (typeof trendData)[number];
                        return (
                          <div className="rounded-xl border border-slate-200 dark:border-[#1E2D45] bg-white dark:bg-[#0D1526] px-2.5 py-2 shadow-lg text-xs">
                            <p className="text-slate-600 dark:text-slate-300 font-medium">
                              {formatTashkentDate(item.date)}
                            </p>
                            <p className="text-emerald-600 dark:text-emerald-400 font-mono font-semibold mt-0.5 tabular-nums">
                              {item.adet} Adet
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="adet"
                      stroke={barColor}
                      strokeWidth={2}
                      fill="url(#trendGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* 4. Açılır/Kapanır Detay Bölümleri */}
      <div className="space-y-2 no-print">
        {/* Tesise Satılan Parçalar */}
        <div className="panel-card rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'facility' ? null : 'facility')}
            className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100"
          >
            <span className="inline-flex items-center gap-2">
              <Factory className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#2B8CFF]" />
              Tesise Satılan Parçalar
            </span>
            {openSection === 'facility' ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>
          {openSection === 'facility' && (
            <div className="px-3 pb-3 space-y-2 border-t border-slate-200 dark:border-[#1E2D45] pt-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  list="facility-list"
                  value={facilityQuery}
                  onChange={(e) => void handleFacilitySearch(e.target.value)}
                  placeholder="Müşteri veya tesis adı..."
                  className="w-full h-9 pl-8 pr-3 rounded-lg field-input text-xs"
                />
                <datalist id="facility-list">
                  {knownFacilities.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </div>
              {facilityLoading ? (
                <p className="text-xs text-slate-500">Aranıyor...</p>
              ) : facilityRows.length > 0 ? (
                <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] max-h-56 overflow-y-auto">
                  {facilityRows.map((r, i) => (
                    <div
                      key={`${r.saleId}-${i}`}
                      className="py-1.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="text-slate-900 dark:text-slate-100 font-medium truncate">
                          {r.stockName}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          <span className="font-mono text-[#0057B8] dark:text-[#2B8CFF]">
                            {r.stockCode}
                          </span>{' '}
                          · {formatTashkentDate(r.saleDate)}
                          {r.referenceNo ? ` · ${r.referenceNo}` : ''}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                        {r.quantity} {r.unit}
                      </span>
                    </div>
                  ))}
                </div>
              ) : facilityQuery.trim() ? (
                <p className="text-xs text-slate-500">Eşleşen kayıt yok.</p>
              ) : null}
            </div>
          )}
        </div>

        {/* Referans Numarası Arama */}
        <div className="panel-card rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'ref' ? null : 'ref')}
            className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100"
          >
            <span className="inline-flex items-center gap-2">
              <Hash className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Referans Numarası Arama
            </span>
            {openSection === 'ref' ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>
          {openSection === 'ref' && (
            <div className="px-3 pb-3 space-y-2 border-t border-slate-200 dark:border-[#1E2D45] pt-2.5">
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={refInput}
                  onChange={(e) => setRefInput(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleRefSearch();
                  }}
                  placeholder="Ref No girin..."
                  className="flex-1 h-9 px-3 rounded-lg field-input text-xs font-mono uppercase"
                />
                <button
                  type="button"
                  onClick={() => void handleRefSearch()}
                  disabled={refLoading}
                  className="h-9 px-3.5 rounded-lg brand-btn text-xs font-semibold disabled:opacity-50"
                >
                  {refLoading ? '...' : 'Bul'}
                </button>
              </div>
              {refResults &&
                (refResults.length === 0 ? (
                  <p className="text-xs text-slate-500">Eşleşen teklif bulunamadı.</p>
                ) : (
                  <div className="space-y-1.5">
                    {refResults.map((q) => (
                      <div key={q.id} className="p-2 rounded-lg panel-subtle text-xs">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          <span className="font-mono text-[#0057B8] dark:text-[#2B8CFF] mr-1.5">
                            {q.referenceNo}
                          </span>
                          {q.customerName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {q.status === 'APPROVED'
                            ? 'Onaylandı'
                            : q.status === 'REJECTED'
                              ? 'Reddedildi'
                              : 'Onay Bekliyor'}{' '}
                          · {q.items.reduce((sum, i) => sum + i.quantity, 0)} Adet
                        </p>
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          )}
        </div>

        {/* Satış Detay Listesi */}
        {report && report.sales.length > 0 && (
          <div className="panel-card rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'sales' ? null : 'sales')}
              className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              <span>Satış Detayları ({report.sales.length})</span>
              {openSection === 'sales' ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>
            {openSection === 'sales' && (
              <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] border-t border-slate-200 dark:border-[#1E2D45] max-h-72 overflow-y-auto px-3">
                {report.sales.flatMap((s) =>
                  s.items.map((item) => (
                    <div
                      key={item.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="text-slate-900 dark:text-slate-100 font-medium truncate">
                          {item.stockName}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          <span className="font-mono text-[#0057B8] dark:text-[#2B8CFF]">
                            {item.stockCode}
                          </span>{' '}
                          · {s.customerName} · {formatTashkentDate(s.saleDate)}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                        {item.quantity} {item.unit}
                      </span>
                    </div>
                  )),
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* A4 Yazdırma Satış Dökümü */}
      {report && report.sales.length > 0 && (
        <div className="print-only mt-5">
          <table className="w-full text-xs border border-slate-400">
            <thead>
              <tr className="bg-slate-200">
                <th className="p-2 border border-slate-400 text-left">Tarih</th>
                <th className="p-2 border border-slate-400 text-left">Tesis</th>
                <th className="p-2 border border-slate-400 text-left">Ref</th>
                <th className="p-2 border border-slate-400 text-left">Kod</th>
                <th className="p-2 border border-slate-400 text-left">Ürün Adı</th>
                <th className="p-2 border border-slate-400 text-right">Adet</th>
              </tr>
            </thead>
            <tbody>
              {report.sales.flatMap((s) =>
                s.items.map((item) => (
                  <tr key={item.id}>
                    <td className="p-1.5 border border-slate-400">
                      {formatTashkentDate(s.saleDate)}
                    </td>
                    <td className="p-1.5 border border-slate-400">{s.customerName}</td>
                    <td className="p-1.5 border border-slate-400">
                      {s.referenceNo || s.notes || '—'}
                    </td>
                    <td className="p-1.5 border border-slate-400 font-mono">{item.stockCode}</td>
                    <td className="p-1.5 border border-slate-400">{item.stockName}</td>
                    <td className="p-1.5 border border-slate-400 text-right font-mono">
                      {item.quantity}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 font-bold">
                <td colSpan={5} className="p-2 border border-slate-400 text-right">
                  TOPLAM ({report.facilitiesServed} Tesis)
                </td>
                <td className="p-2 border border-slate-400 text-right font-mono">
                  {report.totalSoldQty}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
