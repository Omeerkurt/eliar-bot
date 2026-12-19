import { useCallback, useEffect, useState } from 'react';
import {
  Package,
  FileCheck2,
  Archive,
  BarChart3,
  Settings,
  ShieldCheck,
  RefreshCw,
  Bell,
  Sun,
  Moon,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Toast, type ToastMessage } from './components/Toast.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { Modal } from './components/Modal.tsx';
import { StockTab } from './components/StockTab.tsx';
import { QuoteAiTab } from './components/QuoteAiTab.tsx';
import { ArchiveTab } from './components/ArchiveTab.tsx';
import { ReportsTab } from './components/ReportsTab.tsx';
import { api } from './lib/api.ts';
import { auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import {
  getInitialViewFromUrl,
  getTelegramInitData,
  initTelegramMiniApp,
  isInsideTelegramWebApp,
  syncTelegramTheme,
  triggerHaptic,
} from './lib/telegram.ts';
import { formatTashkentDateTime } from './lib/timezone.ts';
import {
  createRequestId,
  type AppNotification,
  type AuthUser,
  type StockItem,
} from './lib/types.ts';

type TabKey = 'stock' | 'quotes' | 'archive' | 'reports';

const NAV_ITEMS: Array<{ key: TabKey; label: string; shortLabel: string; icon: typeof Package }> = [
  { key: 'stock', label: 'Stok & Katalog', shortLabel: 'Stok', icon: Package },
  { key: 'quotes', label: 'Teklif AI', shortLabel: 'Teklif', icon: FileCheck2 },
  { key: 'archive', label: 'Arşiv', shortLabel: 'Arşiv', icon: Archive },
  { key: 'reports', label: 'Raporlar', shortLabel: 'Rapor', icon: BarChart3 },
];

function getInitialTheme(): 'light' | 'dark' {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
    return 'dark';
  }
  return 'light';
}

function DepotWorkspace() {
  const initialView = getInitialViewFromUrl();
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    if (initialView === 'quotes') return 'quotes';
    if (initialView === 'archive') return 'archive';
    if (initialView === 'reports') return 'reports';
    return 'stock';
  });
  const [autoOpenStockAdd, setAutoOpenStockAdd] = useState(initialView === 'stock-add');
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [apiOnline, setApiOnline] = useState(true);
  const [authChecking, setAuthChecking] = useState(true);
  const [authError, setAuthError] = useState('');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [archiveVersion, setArchiveVersion] = useState(0);

  // Bildirim Günlüğü Modal
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  // Merkezî PostgreSQL verileri
  const [stocks, setStocks] = useState<StockItem[]>([]);
  const [dataLoading, setDataLoading] = useState(false);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const showToast = useCallback((type: 'success' | 'error' | 'warning', text: string) => {
    setToast({ id: createRequestId(), type, text });
  }, []);

  useEffect(() => initTelegramMiniApp(), []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    try {
      localStorage.setItem('eliar-theme', next);
    } catch {
      // ignore
    }
    syncTelegramTheme(next);
    triggerHaptic('select');
  };

  useEffect(() => {
    let active = true;
    const ping = async () => {
      try {
        await api.health();
        if (active) setApiOnline(true);
      } catch {
        if (active) setApiOnline(false);
      }
    };
    void ping();
    const id = window.setInterval(ping, 25000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const refreshAllData = useCallback(async () => {
    setDataLoading(true);
    try {
      const stockRes = await api.getStocks(false);
      setStocks(stockRes.stocks);
      setApiOnline(true);
    } catch (err) {
      setApiOnline(false);
      showToast('error', err instanceof Error ? err.message : 'Veriler alınamadı.');
    } finally {
      setDataLoading(false);
    }
  }, [showToast]);

  const checkSession = useCallback(async () => {
    setAuthChecking(true);
    setAuthError('');
    try {
      const session = await api.getSession();
      setGeminiConfigured(session.geminiConfigured);
      if (session.authenticated && session.user) {
        setUser(session.user);
        await refreshAllData();
      } else {
        setUser(null);
        if (session.error) setAuthError(session.error);
      }
    } catch (err) {
      setApiOnline(false);
      setAuthError(err instanceof Error ? err.message : 'Oturum kontrolü başarısız.');
    } finally {
      setAuthChecking(false);
    }
  }, [refreshAllData]);

  useEffect(() => {
    if (isInsideTelegramWebApp()) {
      let timerId: number | undefined;
      if (getTelegramInitData()) {
        void checkSession();
      } else {
        // Telegram Android soğuk açılışta initData'yı birkaç yüz ms geç verebilir
        timerId = window.setTimeout(() => {
          void checkSession();
        }, 350);
      }
      return () => {
        if (timerId !== undefined) window.clearTimeout(timerId);
      };
    }
    const unsub = onAuthStateChanged(auth, () => {
      void checkSession();
    });
    return () => unsub();
  }, [checkSession]);

  const openNotifications = async () => {
    setNotifOpen(true);
    try {
      const res = await api.getNotifications();
      setNotifications(res.notifications);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Bildirimler alınamadı.');
    }
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-[#060B14] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <RefreshCw className="w-7 h-7 text-[#0057B8] dark:text-[#2B8CFF] animate-spin mx-auto" />
          <p className="text-sm text-slate-600 dark:text-slate-400">Depo oturumu doğrulanıyor...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    const insideTelegram = isInsideTelegramWebApp();
    const hasInitData = Boolean(getTelegramInitData());
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-[#060B14] flex items-center justify-center p-5">
        <div className="max-w-md w-full panel-card rounded-3xl p-7 space-y-5">
          <div className="space-y-2.5 text-center">
            <div className="w-14 h-14 rounded-2xl brand-surface flex items-center justify-center mx-auto">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Eliar &amp; Elips Depo
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Endüstriyel yedek parça depo, teklif değerlendirme, arşiv ve tesis satış raporu
              platformu.
            </p>
          </div>
          {(authError || (insideTelegram && !hasInitData)) && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300 leading-relaxed">
              {authError ||
                'Telegram oturum bilgisi alınamadı. Lütfen uygulamayı bot sohbetindeki Menü veya inline "Depo Panelini Aç" butonuyla yeniden açın.'}
            </div>
          )}
          {!insideTelegram ? (
            <button
              type="button"
              onClick={async () => {
                try {
                  await signInWithGoogle();
                  await checkSession();
                } catch (err) {
                  setAuthError(err instanceof Error ? err.message : 'Giriş başarısız.');
                }
              }}
              className="w-full py-3 px-4 min-h-[48px] rounded-xl brand-btn text-sm font-semibold"
            >
              Google Hesabı ile Giriş Yap
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void checkSession()}
              className="w-full py-3 px-4 min-h-[48px] rounded-xl brand-btn text-sm font-semibold"
            >
              Telegram Oturumunu Yenile
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F7FB] dark:bg-[#060B14] text-slate-900 dark:text-slate-100 flex">
      {/* Masaüstü Sol Yan Menü (4 Ana Modül) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-slate-200 dark:border-[#1E2D45] bg-white dark:bg-[#0D1526] sticky top-0 h-screen no-print">
        <div className="px-5 py-5 border-b border-slate-200 dark:border-[#1E2D45]">
          <h1 className="text-lg font-bold tracking-tight text-[#0057B8] dark:text-[#2B8CFF] whitespace-nowrap">
            Eliar &amp; Elips
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Depo Yönetim Paneli</p>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setActiveTab(key);
                  triggerHaptic('select');
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-3 min-h-[44px] rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'brand-surface font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#141F36] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-[#1E2D45] space-y-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center justify-between gap-2">
            <span>Kullanıcı</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
              {user.displayName}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Saat Dilimi</span>
            <span className="font-mono text-slate-700 dark:text-slate-200">UTC+5</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Durum</span>
            <span
              className={
                apiOnline
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : 'text-red-600 dark:text-red-400 font-medium'
              }
            >
              {apiOnline ? 'Çevrimiçi' : 'Kesildi'}
            </span>
          </div>
        </div>
      </aside>

      {/* Ana Alan */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-[#F4F7FB]/92 dark:bg-[#060B14]/92 backdrop-blur-md border-b border-slate-200 dark:border-[#1E2D45] safe-top-pad no-print">
          <div className="px-3 sm:px-6 h-[46px] sm:h-[52px] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[15px] sm:text-base font-bold tracking-tight text-[#0057B8] dark:text-[#2B8CFF] truncate whitespace-nowrap lg:text-slate-900 lg:dark:text-slate-100 lg:font-semibold">
                <span className="lg:hidden">Eliar &amp; Elips</span>
                <span className="hidden lg:inline">
                  {NAV_ITEMS.find((i) => i.key === activeTab)?.label}
                </span>
              </span>
              <span
                className={`lg:hidden w-2 h-2 rounded-full shrink-0 ${
                  apiOnline ? 'bg-emerald-500' : 'bg-red-500'
                }`}
                title={apiOnline ? 'Bağlantı aktif' : 'Bağlantı kesildi'}
                aria-label={apiOnline ? 'Bağlantı aktif' : 'Bağlantı kesildi'}
              />
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <span className="hidden sm:inline text-xs font-medium text-slate-600 dark:text-slate-300 pr-1 whitespace-nowrap">
                {user.displayName}
              </span>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Açık moda geç' : 'Koyu moda geç'}
                title={theme === 'dark' ? 'Açık Mod' : 'Koyu Mod'}
                className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-lg sm:rounded-xl panel-card text-slate-600 dark:text-slate-300 hover:text-[#0057B8] dark:hover:text-[#2B8CFF] transition-colors"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => void openNotifications()}
                aria-label="Bildirimler"
                className="hidden sm:flex w-10 h-10 items-center justify-center rounded-xl panel-card text-slate-600 dark:text-slate-300 hover:text-[#0057B8] dark:hover:text-[#2B8CFF] transition-colors"
              >
                <Bell className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Ayarlar"
                className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-lg sm:rounded-xl panel-card text-slate-600 dark:text-slate-300 hover:text-[#0057B8] dark:hover:text-[#2B8CFF] transition-colors"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 px-3 sm:px-6 py-2.5 sm:py-5 pb-[68px] lg:pb-8 max-w-7xl w-full mx-auto">
          {activeTab === 'stock' && (
            <StockTab
              stocks={stocks}
              loading={dataLoading}
              onRefresh={refreshAllData}
              onToast={showToast}
              autoOpenAdd={autoOpenStockAdd}
              onAutoOpenHandled={() => setAutoOpenStockAdd(false)}
            />
          )}
          {activeTab === 'quotes' && (
            <QuoteAiTab
              stocks={stocks}
              currentOperator={user.operatorName}
              geminiConfigured={geminiConfigured}
              onRefreshAll={refreshAllData}
              onArchiveUpdated={() => setArchiveVersion((v) => v + 1)}
              onToast={showToast}
            />
          )}
          {activeTab === 'archive' && (
            <ArchiveTab
              stocks={stocks}
              refreshSignal={archiveVersion}
              onRefreshStocks={refreshAllData}
              onToast={showToast}
            />
          )}
          {activeTab === 'reports' && <ReportsTab theme={theme} onToast={showToast} />}
        </main>

        {/* Mobil Sabit İnce Alt Navigasyon (~54px) */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#0D1526]/95 backdrop-blur-md border-t border-slate-200 dark:border-[#1E2D45] safe-bottom-pad no-print">
          <div className="grid grid-cols-4 h-[54px]">
            {NAV_ITEMS.map(({ key, shortLabel, icon: Icon }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setActiveTab(key);
                    triggerHaptic('select');
                  }}
                  className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 transition-colors ${
                    active
                      ? 'text-[#0057B8] dark:text-[#2B8CFF] font-semibold'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px]" />
                  <span className="text-[10px] leading-none truncate max-w-full">{shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Bildirim Günlüğü Modal */}
      <Modal
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        title="Bildirim Günlüğü"
        subtitle="Anlık depo, teklif ve satış bildirimleri"
        maxWidthClass="max-w-lg"
        footer={
          <button
            type="button"
            onClick={() => setNotifOpen(false)}
            className="px-4 py-2 min-h-[44px] rounded-xl panel-subtle text-slate-800 dark:text-slate-100 text-sm font-medium"
          >
            Kapat
          </button>
        }
      >
        {notifications.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Henüz bildirim kaydı oluşmadı.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-[#1E2D45] border border-slate-200 dark:border-[#1E2D45] rounded-xl overflow-hidden">
            {notifications.map((n) => (
              <div key={n.id} className="p-3.5 bg-slate-50/60 dark:bg-[#060B14]/40 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</span>
                  <span className="text-[11px] text-slate-500 shrink-0">
                    {formatTashkentDateTime(n.createdAt)}
                  </span>
                </div>
                <p className="text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                  {n.body}
                </p>
                <p className="text-[11px] text-slate-500">
                  {n.deliveredTelegram ? 'Telegram iletildi' : 'Uygulama içi kayıt'}
                </p>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        user={user}
        onDataChanged={refreshAllData}
        onToast={showToast}
        onSignOut={async () => {
          await logOut();
          setUser(null);
          setStocks([]);
          setSettingsOpen(false);
        }}
      />

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DepotWorkspace />
    </ErrorBoundary>
  );
}
