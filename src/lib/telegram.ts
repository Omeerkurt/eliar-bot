interface TelegramSafeArea {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

interface TelegramBackButton {
  show: () => void;
  hide: () => void;
  onClick: (cb: () => void) => void;
  offClick: (cb: () => void) => void;
}

interface TelegramHapticFeedback {
  impactOccurred: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
  notificationOccurred: (type: 'error' | 'success' | 'warning') => void;
  selectionChanged: () => void;
}

export interface TelegramWebApp {
  initData?: string;
  platform?: string;
  version?: string;
  initDataUnsafe?: {
    user?: {
      id: number;
      first_name?: string;
      last_name?: string;
      username?: string;
    };
  };
  colorScheme?: 'light' | 'dark';
  safeAreaInset?: TelegramSafeArea;
  contentSafeAreaInset?: TelegramSafeArea;
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  onEvent?: (event: string, cb: () => void) => void;
  offEvent?: (event: string, cb: () => void) => void;
  BackButton?: TelegramBackButton;
  HapticFeedback?: TelegramHapticFeedback;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

const INIT_DATA_CACHE_KEY = 'tg_init_data_cache';

export function getTelegramWebApp(): TelegramWebApp | null {
  if (typeof window === 'undefined') return null;
  return window.Telegram?.WebApp ?? null;
}

function extractInitDataFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const hashRaw = window.location.hash ? window.location.hash.replace(/^#/, '') : '';
    const hashParams = new URLSearchParams(hashRaw);
    const fromHash = hashParams.get('tgWebAppData')?.trim();
    if (fromHash) return fromHash;

    const searchParams = new URLSearchParams(window.location.search);
    const fromSearch = searchParams.get('tgWebAppData')?.trim();
    if (fromSearch) return fromSearch;
  } catch {
    // ignore URL parsing errors
  }
  return '';
}

export function getTelegramInitData(): string {
  if (typeof window === 'undefined') return '';
  const direct = getTelegramWebApp()?.initData?.trim() || '';
  if (direct) {
    try {
      window.sessionStorage.setItem(INIT_DATA_CACHE_KEY, direct);
    } catch {
      // ignore storage errors
    }
    return direct;
  }

  const fromUrl = extractInitDataFromUrl();
  if (fromUrl) {
    try {
      window.sessionStorage.setItem(INIT_DATA_CACHE_KEY, fromUrl);
    } catch {
      // ignore storage errors
    }
    return fromUrl;
  }

  try {
    return window.sessionStorage.getItem(INIT_DATA_CACHE_KEY)?.trim() || '';
  } catch {
    return '';
  }
}

/**
 * Uygulamanın Telegram Mini App / Telegram içi WebView içinde açılıp açılmadığını algılar.
 * Telegram içinde Google OAuth (disallowed_useragent) asla tetiklenmemelidir.
 */
export function isInsideTelegramWebApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (getTelegramInitData()) return true;

  const tg = getTelegramWebApp();
  if (tg?.initDataUnsafe?.user?.id) return true;
  if (tg?.platform && tg.platform !== 'unknown') return true;

  const combinedUrl = `${window.location.search}&${window.location.hash}`;
  if (
    combinedUrl.includes('tgWebAppData=') ||
    combinedUrl.includes('tgWebAppPlatform=') ||
    combinedUrl.includes('tgWebAppVersion=')
  ) {
    return true;
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Telegram/i.test(ua)) return true;

  return false;
}

export type InitialAppView = 'stock' | 'stock-add' | 'quotes' | 'archive' | 'reports' | null;

export function getInitialViewFromUrl(): InitialAppView {
  if (typeof window === 'undefined') return null;
  try {
    const view = new URLSearchParams(window.location.search).get('view')?.trim().toLowerCase();
    if (
      view === 'stock' ||
      view === 'stock-add' ||
      view === 'quotes' ||
      view === 'archive' ||
      view === 'reports'
    ) {
      return view;
    }
  } catch {
    // ignore
  }
  return null;
}

export function syncTelegramTheme(theme: 'light' | 'dark'): void {
  const tg = getTelegramWebApp();
  if (!tg) return;
  const bg = theme === 'dark' ? '#060B14' : '#F4F7FB';
  try {
    tg.setHeaderColor?.(bg);
    tg.setBackgroundColor?.(bg);
  } catch {
    // ignore
  }
}

export function applyTelegramSafeAreas(): void {
  const tg = getTelegramWebApp();
  if (!tg || typeof document === 'undefined') return;
  const root = document.documentElement;
  const safeTop = tg.safeAreaInset?.top ?? 0;
  const safeBottom = tg.safeAreaInset?.bottom ?? 0;
  const contentTop = tg.contentSafeAreaInset?.top ?? 0;
  const contentBottom = tg.contentSafeAreaInset?.bottom ?? 0;
  root.style.setProperty('--tg-safe-top', `${safeTop}px`);
  root.style.setProperty('--tg-safe-bottom', `${safeBottom}px`);
  root.style.setProperty('--tg-content-top', `${contentTop}px`);
  root.style.setProperty('--tg-content-bottom', `${contentBottom}px`);
}

export function initTelegramMiniApp(): () => void {
  const tg = getTelegramWebApp();
  if (!tg) return () => {};

  try {
    tg.ready?.();
    tg.expand?.();
    const isDark = document.documentElement.classList.contains('dark');
    syncTelegramTheme(isDark ? 'dark' : 'light');
    applyTelegramSafeAreas();
    tg.onEvent?.('safeAreaChanged', applyTelegramSafeAreas);
    tg.onEvent?.('contentSafeAreaChanged', applyTelegramSafeAreas);
  } catch {
    // Web ortamında sessizce devam et
  }

  return () => {
    try {
      tg.offEvent?.('safeAreaChanged', applyTelegramSafeAreas);
      tg.offEvent?.('contentSafeAreaChanged', applyTelegramSafeAreas);
    } catch {
      // ignore
    }
  };
}

export function triggerHaptic(type: 'light' | 'medium' | 'success' | 'error' | 'warning' | 'select'): void {
  const haptic = getTelegramWebApp()?.HapticFeedback;
  if (!haptic) return;
  try {
    if (type === 'select') haptic.selectionChanged();
    else if (type === 'light' || type === 'medium') haptic.impactOccurred(type);
    else haptic.notificationOccurred(type);
  } catch {
    // ignore
  }
}
