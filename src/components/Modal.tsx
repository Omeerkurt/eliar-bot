import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { getTelegramWebApp } from '../lib/telegram.ts';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-xl',
  children,
  footer,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    document.body.style.overflow = 'hidden';

    const tg = getTelegramWebApp();
    const backBtn = tg?.BackButton;
    if (backBtn) {
      try {
        backBtn.show();
        backBtn.onClick(onClose);
      } catch {
        // ignore
      }
    }

    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = '';
      if (backBtn) {
        try {
          backBtn.offClick(onClose);
          backBtn.hide();
        } catch {
          // ignore
        }
      }
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/55 dark:bg-black/70 backdrop-blur-sm no-print"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[92vh] sm:max-h-[88vh] flex flex-col bg-white dark:bg-[#0D1526] border border-slate-200 dark:border-[#1E2D45] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden animate-sheet-in`}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        <div className="flex items-start justify-between gap-4 px-5 py-3.5 sm:py-4 border-b border-slate-200 dark:border-[#1E2D45] shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#141F36] transition-colors shrink-0 -mr-2"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#1E2D45] bg-slate-50 dark:bg-[#060B14]/70 shrink-0 flex items-center justify-end gap-2.5 flex-wrap safe-bottom-pad">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
