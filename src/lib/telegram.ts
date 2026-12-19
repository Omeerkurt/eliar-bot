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

export function getTelegramWebApp(): TelegramWebApp | null {
  if (typeof window === 'undefined') return null;
  return window.Telegram?.WebApp ?? null;
}

export function getTelegramInitData(): string {
  return getTelegramWebApp()?.initData?.trim() || '';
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
