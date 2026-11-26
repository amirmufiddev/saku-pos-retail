import React, { useEffect, useState } from 'react';
import {
  PurchaseOrderApiService,
  PrItem,
  PrRow,
  VendorOpt,
} from '../services/purchaseOrderApi.service';

const inputCls =
  'w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs';

interface PurchaseOrderErpLinkFormProps {
  disabled?: boolean;
  vendorId: string;
  prId: string;
  onVendorIdChange: (id: string) => void;
  onPrIdChange: (id: string) => void;
  remarks?: string;
  onRemarksChange?: (value: string) => void;
}

export const PurchaseOrderErpLinkForm: React.FC<PurchaseOrderErpLinkFormProps> = ({
  disabled,
  vendorId,
  prId,
  onVendorIdChange,
  onPrIdChange,
  remarks,
  onRemarksChange,
}) => {
  const [vendors, setVendors] = useState<VendorOpt[]>([]);
  const [prs, setPrs] = useState<PrRow[]>([]);
  const [prItems, setPrItems] = useState<PrItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void Promise.all([PurchaseOrderApiService.vendors(), PurchaseOrderApiService.purchaseRequests()])
      .then(([v, p]) => {
        if (cancelled) return;
        setVendors(v);
        setPrs(p);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!prId) {
      setPrItems([]);
      return;
    }
    let cancelled = false;
    void PurchaseOrderApiService.prItems(prId).then(items => {
      if (!cancelled) setPrItems(items);
    });
    return () => {
      cancelled = true;
    };
  }, [prId]);

  return (
    <div className="space-y-3 p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
      <p className="text-[11px] text-sky-900 dark:text-sky-200 font-medium">
        Sinkron ke ERP: pilih vendor &amp; Purchase Request yang sudah <strong>approved</strong>. Produk di PO harus ada di PR.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Vendor ERP</label>
          <select
            className={inputCls}
            value={vendorId}
            disabled={disabled || loading}
            onChange={e => onVendorIdChange(e.target.value)}
          >
            <option value="">— Pilih vendor —</option>
            {vendors.map(v => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Purchase Request (approved)</label>
          <select
            className={inputCls}
            value={prId}
            disabled={disabled || loading}
            onChange={e => onPrIdChange(e.target.value)}
          >
            <option value="">— Pilih PR —</option>
            {prs.map(p => (
              <option key={p.id} value={p.id}>{p.number} ({p.status})</option>
            ))}
          </select>
        </div>
      </div>
      {onRemarksChange && (
        <div>
          <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Catatan PO</label>
          <input
            className={inputCls}
            value={remarks || ''}
            disabled={disabled}
            onChange={e => onRemarksChange(e.target.value)}
            placeholder="Opsional"
          />
        </div>
      )}
      {prId && prItems.length > 0 && (
        <p className="text-[10px] text-slate-500">
          {prItems.length} baris item di PR terpilih (matching by product UUID / nama).
        </p>
      )}
      {prId && prItems.length === 0 && !loading && (
        <p className="text-[10px] text-amber-700 dark:text-amber-300">PR tidak punya item atau gagal dimuat.</p>
      )}
    </div>
  );
};
