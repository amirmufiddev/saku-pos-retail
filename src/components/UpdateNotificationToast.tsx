import React, { useState, useEffect } from 'react';
import { Download, RefreshCw, Sparkles, X, CheckCircle2, AlertCircle } from 'lucide-react';

interface UpdateStatusData {
  status: 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  info?: any;
  progress?: { percent?: number; bytesPerSecond?: number };
  error?: string;
}

export const UpdateNotificationToast: React.FC = () => {
  const [updateData, setUpdateData] = useState<UpdateStatusData | null>(null);
  const [isDismissed, setIsDismissed] = useState(false);

  useEffect(() => {
    if (window.electronAPI?.onUpdateStatus) {
      const unsubscribe = window.electronAPI.onUpdateStatus((data) => {
        console.log('[UpdateToast] Status received:', data);
        setUpdateData(data);
        setIsDismissed(false);
      });
      return () => {
        if (typeof unsubscribe === 'function') unsubscribe();
      };
    }
  }, []);

  if (!updateData || isDismissed || updateData.status === 'not-available') {
    return null;
  }

  const version = updateData.info?.version || 'terbaru';
  const percent = Math.round(updateData.progress?.percent || 0);

  const handleRestart = () => {
    if (window.electronAPI?.restartAndInstall) {
      window.electronAPI.restartAndInstall();
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-100 max-w-sm w-full bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-4 animate-in slide-in-from-bottom-5 fade-in duration-300">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {updateData.status === 'downloaded' ? (
            <div className="p-2.5 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-xl shrink-0">
              <CheckCircle2 className="w-6 h-6 animate-bounce" />
            </div>
          ) : updateData.status === 'downloading' ? (
            <div className="p-2.5 bg-sky-100 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 rounded-xl shrink-0">
              <Download className="w-6 h-6 animate-pulse" />
            </div>
          ) : updateData.status === 'error' ? (
            <div className="p-2.5 bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 rounded-xl shrink-0">
              <AlertCircle className="w-6 h-6" />
            </div>
          ) : (
            <div className="p-2.5 bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 rounded-xl shrink-0">
              <Sparkles className="w-6 h-6" />
            </div>
          )}

          <div className="space-y-1">
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-tight">
              {updateData.status === 'downloaded'
                ? `Update v${version} Siap Dipasang!`
                : updateData.status === 'downloading'
                ? `Mengunduh Update v${version}...`
                : updateData.status === 'error'
                ? 'Gagal Memeriksa Update'
                : `Update Versi v${version} Tersedia`}
            </h4>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-normal">
              {updateData.status === 'downloaded'
                ? 'Pembaruan telah siap. Aplikasi akan diperbarui secara otomatis saat ditutup.'
                : updateData.status === 'downloading'
                ? `Proses mengunduh berjalan di latar belakang (${percent}%).`
                : updateData.status === 'error'
                ? updateData.error || 'Terjadi kesalahan saat memeriksa update.'
                : 'Pembaruan baru sedang diunduh secara otomatis.'}
            </p>

            {/* Progress bar during downloading */}
            {updateData.status === 'downloading' && (
              <div className="w-full bg-slate-100 dark:bg-slate-700 rounded-full h-2 mt-2 overflow-hidden">
                <div
                  className="bg-sky-500 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${percent}%` }}
                />
              </div>
            )}
          </div>
        </div>

        <button
          onClick={() => setIsDismissed(true)}
          className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Action Button for downloaded state */}
      {updateData.status === 'downloaded' && (
        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-700/60 flex justify-end">
          <button
            onClick={handleRestart}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Restart & Pasang Sekarang
          </button>
        </div>
      )}
    </div>
  );
};
