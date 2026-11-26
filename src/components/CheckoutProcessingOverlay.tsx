import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';

interface CheckoutProcessingOverlayProps {
  message: string;
}

export const CheckoutProcessingOverlay: React.FC<CheckoutProcessingOverlayProps> = ({ message }) => {
  if (typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-6"
      role="alertdialog"
      aria-busy="true"
      aria-live="assertive"
      aria-label={message}
    >
      <div className="max-w-sm w-full rounded-2xl border border-slate-600/80 bg-slate-900/95 shadow-2xl px-6 py-8 text-center text-white">
        <Loader2 className="w-10 h-10 mx-auto mb-4 animate-spin text-emerald-400" />
        <p className="text-sm font-semibold leading-snug">{message}</p>
        <p className="mt-2 text-[11px] text-slate-400">Mohon tunggu — jangan tutup aplikasi.</p>
      </div>
    </div>,
    document.body,
  );
};
