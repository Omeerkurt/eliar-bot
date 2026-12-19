import { useRef, useState } from 'react';
import { Download, Upload, RotateCcw, AlertTriangle, LogOut } from 'lucide-react';
import { Modal } from './Modal.tsx';
import { api } from '../lib/api.ts';
import type { AuthUser } from '../lib/types.ts';
import { getTashkentDateString } from '../lib/timezone.ts';
import { triggerHaptic } from '../lib/telegram.ts';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  user: AuthUser;
  onDataChanged: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'warning', text: string) => void;
  onSignOut: () => void;
}

export function SettingsModal({
  open,
  onClose,
  user,
  onDataChanged,
  onToast,
  onSignOut,
}: SettingsModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetText, setResetText] = useState('');
  const [backupDownloaded, setBackupDownloaded] = useState(false);

  const handleDownloadBackup = async () => {
    setBusy(true);
    try {
      const backup = await api.getBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `eliar-elips-yedek-${getTashkentDateString()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupDownloaded(true);
      triggerHaptic('success');
      onToast('success', 'Tam JSON yedeği indirildi.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Yedek indirilemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      const res = await api.restoreBackup(parsed);
      await onDataChanged();
      triggerHaptic('success');
      onToast('success', res.message || 'Yedek başarıyla geri yüklendi.');
      onClose();
    } catch (err) {
      onToast(
        'error',
        err instanceof Error
          ? err.message
          : 'Geçersiz JSON yedeği. Lütfen geçerli bir yedek dosyası seçin.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (resetText.trim() !== 'SIFIRLA') return;
    setBusy(true);
    try {
      const res = await api.resetSystem(resetText.trim());
      setResetText('');
      await onDataChanged();
      triggerHaptic('warning');
      onToast('success', res.message || 'Sistem başarıyla sıfırlandı.');
      onClose();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Sıfırlama başarısız.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ayarlar ve Yedekleme"
      subtitle="Saat dilimi: Asia/Tashkent (UTC+5)"
      maxWidthClass="max-w-lg"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 min-h-[44px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors"
        >
          Kapat
        </button>
      }
    >
      <div className="space-y-6">
        <div className="space-y-2 pb-5 border-b border-slate-200 dark:border-[#1E2D45]">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Aktif Oturum</h3>
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400 space-y-0.5 min-w-0">
              <p className="text-sm text-slate-900 dark:text-slate-100 font-medium truncate">
                {user.displayName}
              </p>
              <p className="truncate">
                {user.authMode === 'telegram'
                  ? 'Telegram Mini App ile doğrulandı'
                  : user.authMode === 'firebase'
                    ? 'Google Hesabı ile doğrulandı'
                    : 'Önizleme Oturumu'}
              </p>
            </div>
            {user.authMode === 'firebase' && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-xl panel-subtle text-slate-700 dark:text-slate-200 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Çıkış Yap
              </button>
            )}
          </div>
        </div>

        <div className="space-y-3 pb-5 border-b border-slate-200 dark:border-[#1E2D45]">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Veri Yedeği (JSON)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
              Tüm stok kayıtlarını, hareket geçmişini, satışları, teklifleri ve arşivi tek
              dosyada indirin veya doğrulanmış bir yedekten geri yükleyin.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={handleDownloadBackup}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl brand-btn disabled:opacity-50 text-sm font-semibold"
            >
              <Download className="w-4 h-4" />
              Yedeği İndir
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl panel-subtle disabled:opacity-50 text-slate-800 dark:text-slate-100 text-sm font-medium"
            >
              <Upload className="w-4 h-4" />
              Yedekten Geri Yükle
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleRestoreFile}
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-red-600 dark:text-red-400">
                Sistemi Sıfırla
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                Tüm aktif stoklar, hareket geçmişi, satışlar ve teklifler kalıcı olarak temizlenir.
                Devam etmeden önce JSON yedeği indirmeniz önerilir.
              </p>
              {!backupDownloaded && (
                <p className="text-xs text-amber-600 dark:text-amber-400 mt-1.5">
                  Bu oturumda henüz yedek indirmediniz.
                </p>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="reset-confirm" className="block text-xs text-slate-600 dark:text-slate-300">
              Onaylamak için aşağıya{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-white">SIFIRLA</span>{' '}
              yazın:
            </label>
            <input
              id="reset-confirm"
              type="text"
              value={resetText}
              onChange={(e) => setResetText(e.target.value)}
              placeholder="SIFIRLA"
              autoComplete="off"
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl field-input text-sm font-mono"
            />
          </div>

          <button
            type="button"
            disabled={busy || resetText.trim() !== 'SIFIRLA'}
            onClick={handleReset}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-slate-200 dark:disabled:bg-[#141F36] disabled:text-slate-400 dark:disabled:text-slate-500 text-white text-sm font-medium transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            Tüm Kayıtları Kalıcı Temizle
          </button>
        </div>
      </div>
    </Modal>
  );
}
