import React from 'react';
import { CheckCircle2, XCircle, X } from 'lucide-react';
import type { EdcConfiguration } from '../types/edc-config';
import { EDC_DEFAULT_SERIAL_BAUD_RATE } from '../types/edc-config';

interface EdcConnectionTestResultModalProps {
  isOpen: boolean;
  onClose: () => void;
  success: boolean;
  message: string;
  config?: EdcConfiguration | null;
  errorDetail?: string;
  terminalId?: string;
}

export const EdcConnectionTestResultModal: React.FC<EdcConnectionTestResultModalProps> = ({
  isOpen,
  onClose,
  success,
  message,
  config,
  errorDetail,
  terminalId,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4 animate-fadeIn">
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-md overflow-hidden animate-zoomIn">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
            Hasil Tes Koneksi EDC
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 flex flex-col items-center text-center">
          <div
            className={`w-14 h-14 rounded-full flex items-center justify-center mb-3 shadow-inner ${
              success
                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                : 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
            }`}
          >
            {success ? <CheckCircle2 className="w-8 h-8" /> : <XCircle className="w-8 h-8" />}
          </div>

          <h4
            className={`text-base font-bold ${
              success ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {success ? 'Koneksi EDC Berhasil!' : 'Koneksi EDC Gagal'}
          </h4>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 max-w-sm">
            {message}
          </p>

          {success && (
            <div className="mt-5 w-full text-left bg-slate-50 dark:bg-slate-900/60 rounded-xl p-3.5 border border-slate-200 dark:border-slate-700/80 text-xs space-y-2">
              <div className="flex justify-between items-center text-slate-500 dark:text-slate-400">
                <span>Nama Mesin:</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {config?.name || '-'}
                </span>
              </div>
              <div className="flex justify-between items-center text-slate-500 dark:text-slate-400">
                <span>Tipe Koneksi:</span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  {config?.connectionType === 'TCP_IP' ? 'TCP / IP Ethernet' : 'Serial RS-232 / USB'}
                </span>
              </div>
              {config?.connectionType === 'TCP_IP' ? (
                <>
                  <div className="flex justify-between items-center text-slate-500 dark:text-slate-400">
                    <span>IP Terminal & Port:</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {config.ipTerminal || config.host || '-'}:{config.port || 2001}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex justify-between items-center text-slate-500 dark:text-slate-400">
                    <span>Port COM & Baud:</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {config?.portPath || '-'} ({config?.baudRate || EDC_DEFAULT_SERIAL_BAUD_RATE} bps)
                    </span>
                  </div>
                </>
              )}
              {(terminalId || config?.terminalId) && (
                <div className="flex justify-between items-center pt-2 border-t border-slate-200 dark:border-slate-700/80">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">Terminal ID (TID):</span>
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                    {terminalId || config?.terminalId}
                  </span>
                </div>
              )}
            </div>
          )}

          {!success && errorDetail && (
            <div className="mt-4 w-full text-left bg-rose-50 dark:bg-rose-950/40 rounded-xl p-3 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300">
              <span className="font-semibold block mb-0.5">Detail Error:</span>
              <p className="font-mono break-all">{errorDetail}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
