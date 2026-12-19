import { useEffect } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning';
  text: string;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onDismiss, toast.type === 'error' ? 6000 : 3800);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;

  const iconColor = {
    success: 'text-emerald-600 dark:text-emerald-400',
    warning: 'text-amber-600 dark:text-amber-400',
    error: 'text-red-600 dark:text-red-400',
  }[toast.type];

  const borderColor = {
    success: 'border-emerald-200 dark:border-emerald-500/35',
    warning: 'border-amber-200 dark:border-amber-500/35',
    error: 'border-red-200 dark:border-red-500/35',
  }[toast.type];

  const Icon =
    toast.type === 'success'
      ? CheckCircle2
      : toast.type === 'warning'
        ? AlertTriangle
        : AlertCircle;

  return (
    <div
      className="fixed top-4 right-4 left-4 sm:left-auto sm:max-w-sm z-[70] no-print animate-sheet-in"
      role="status"
      aria-live="polite"
    >
      <div
        className={`flex items-start gap-3 px-4 py-3 rounded-2xl border bg-white/95 dark:bg-[#0D1526]/95 backdrop-blur-md shadow-xl ${borderColor}`}
      >
        <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${iconColor}`} />
        <p className="text-sm text-slate-900 dark:text-slate-100 leading-snug flex-1">
          {toast.text}
        </p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Bildirimi kapat"
          className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 shrink-0 min-w-[28px] min-h-[28px] flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
