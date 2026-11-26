import React, { useEffect, useState } from 'react';
import { Product } from '../types';
import {
  IncomingStockApiService,
  ErpPo,
  ErpWarehouse,
} from '../services/incomingStockApi.service';
import { ProductApiService } from '../services/productApi.service';
import { isUuid } from '../services/posBillingApi.service';
import { Truck, ArrowLeftRight, ClipboardEdit, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';

type Mode = 'gr' | 'transfer' | 'adjust';

interface Props {
  products: Product[];
}

const inputCls =
  'w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs';

export const IncomingStockErpPanel: React.FC<Props> = ({ products }) => {
  const [mode, setMode] = useState<Mode>('gr');
  const [warehouses, setWarehouses] = useState<ErpWarehouse[]>([]);
  const [pos, setPos] = useState<ErpPo[]>([]);
  const [selectedPo, setSelectedPo] = useState<ErpPo | null>(null);
  const [qtyMap, setQtyMap] = useState<Record<string, string>>({});
  const [warehouseId, setWarehouseId] = useState('');
  const [destWarehouseId, setDestWarehouseId] = useState('');
  const [deliveryNote, setDeliveryNote] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [adjType, setAdjType] = useState<'MANUAL' | 'STOCK_OPNAME' | 'WASTE'>('STOCK_OPNAME');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const erpCatalogProducts = products.filter(p => {
    const erpId = (p.erpProductId || p.id || '').trim();
    return isUuid(erpId);
  });

  const load = async () => {
    setLoading(true);
    const [w, p] = await Promise.all([
      IncomingStockApiService.listWarehouses(),
      IncomingStockApiService.listPurchaseOrders(),
    ]);
    setWarehouses(w.warehouses);
    setPos(p.pos);
    if (!w.ok) setMsg({ ok: false, text: `Gudang: ${w.message}` });
    else if (!p.ok) setMsg({ ok: false, text: `PO: ${p.message}` });
    else if (!w.warehouses.length) setMsg({ ok: false, text: 'Tidak ada gudang ERP untuk company ini.' });
    else if (mode === 'gr' && !p.pos.length) {
      setMsg({ ok: false, text: 'Tidak ada PO yang siap diterima. Buat/approve PO di ERP dulu.' });
    }
    if (w.warehouses[0] && !warehouseId) setWarehouseId(w.warehouses[0].id);
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const pickPo = async (id: string) => {
    setMsg(null);
    if (!id) { setSelectedPo(null); return; }
    const r = await IncomingStockApiService.getPurchaseOrder(id);
    if (!r.po) { setMsg({ ok: false, text: r.message }); return; }
    setSelectedPo(r.po);
    const m: Record<string, string> = {};
    r.po.items.forEach(i => (m[i.id] = String(i.remainingQty)));
    setQtyMap(m);
  };

  const refreshCatalog = async () => { try { await ProductApiService.fetchRetailProducts(); } catch { /* offline */ } };

  const submit = async () => {
    setLoading(true);
    setMsg(null);
    let r: { ok: boolean; message: string };
    if (mode === 'gr') {
      if (!selectedPo || !warehouseId) { setLoading(false); return setMsg({ ok: false, text: 'Pilih PO dan gudang penerima.' }); }
      r = await IncomingStockApiService.receiveGoods({
        poId: selectedPo.id,
        warehouseId,
        deliveryNote,
        items: selectedPo.items.map(i => ({ poItemId: i.id, quantity: Number(qtyMap[i.id] || 0) })),
      });
      if (r.ok) { await refreshCatalog(); setSelectedPo(null); load(); }
    } else if (mode === 'transfer') {
      if (!warehouseId || !destWarehouseId || !productId) { setLoading(false); return setMsg({ ok: false, text: 'Lengkapi gudang asal, tujuan, dan produk.' }); }
      const qtyNum = Number(qty);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        setLoading(false);
        return setMsg({ ok: false, text: 'Qty transfer harus lebih dari 0.' });
      }
      r = await IncomingStockApiService.transferStock({
        sourceWarehouseId: warehouseId,
        destinationWarehouseId: destWarehouseId,
        notes: reason,
        items: [{ itemId: productId, qty: qtyNum }],
        completeReceive: true,
      });
      if (r.ok) await refreshCatalog();
    } else {
      if (!warehouseId || !productId || reason.trim().length < 5) { setLoading(false); return setMsg({ ok: false, text: 'Pilih gudang, produk, dan isi alasan (min 5 karakter).' }); }
      r = await IncomingStockApiService.requestAdjustment({
        itemId: productId, warehouseId, type: adjType, qty: Number(qty), reason,
      });
    }
    setMsg({ ok: r.ok, text: r.message });
    setLoading(false);
  };

  const tabs: { id: Mode; label: string; icon: React.ReactNode }[] = [
    { id: 'gr', label: 'Penerimaan PO (GR)', icon: <Truck className="w-4 h-4" /> },
    { id: 'transfer', label: 'Transfer Gudang/Outlet', icon: <ArrowLeftRight className="w-4 h-4" /> },
    { id: 'adjust', label: 'Adjustment Stok', icon: <ClipboardEdit className="w-4 h-4" /> },
  ];

  const WarehouseSelect = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
    <div>
      <label className="block text-xs font-semibold mb-1">{label}</label>
      <select value={value} onChange={e => onChange(e.target.value)} className={inputCls}>
        <option value="">-- pilih gudang --</option>
        {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </div>
  );

  const ProductSelect = () => (
    <div>
      <label className="block text-xs font-semibold mb-1">Produk katalog ERP (UUID)</label>
      <select value={productId} onChange={e => setProductId(e.target.value)} className={inputCls}>
        <option value="">-- pilih produk --</option>
        {erpCatalogProducts.slice(0, 500).map(p => {
          const erpId = (p.erpProductId || p.id).trim();
          return (
            <option key={erpId} value={erpId}>
              {p.name} (stok lokal {p.quantity})
            </option>
          );
        })}
      </select>
      {erpCatalogProducts.length === 0 && (
        <p className="text-[10px] text-amber-700 mt-1">Sync katalog ERP dulu — transfer butuh item UUID, bukan PRD lokal.</p>
      )}
    </div>
  );

  return (
    <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-4">
      <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
        Stok resmi diubah <b>di ERP</b> lewat Goods Receipt / Stock Transfer / Adjustment Request — bukan sekadar menambah qty di SQLite.
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map(t => (
          <button key={t.id} onClick={() => { setMode(t.id); setMsg(null); }}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${mode === t.id ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200'}`}>
            {t.icon}{t.label}
          </button>
        ))}
        <button onClick={load} disabled={loading} className="ml-auto px-3 py-2 rounded-xl text-xs bg-sky-100 text-sky-700 flex items-center gap-1.5">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Muat Ulang
        </button>
      </div>

      {mode === 'gr' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Purchase Order ({pos.length} dapat diterima)</label>
              <select className={inputCls} value={selectedPo?.id || ''} onChange={e => pickPo(e.target.value)}>
                <option value="">-- pilih PO --</option>
                {pos.map(p => <option key={p.id} value={p.id}>{p.number} · {p.vendorName} · {p.status}</option>)}
              </select>
            </div>
            <WarehouseSelect value={warehouseId} onChange={setWarehouseId} label="Gudang Penerima *" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">No. Surat Jalan Vendor</label>
            <input className={inputCls} value={deliveryNote} onChange={e => setDeliveryNote(e.target.value)} />
          </div>
          {selectedPo && (
            <table className="w-full text-xs">
              <thead className="bg-slate-100 dark:bg-slate-700/60 text-[10px] uppercase">
                <tr><th className="p-2 text-left">Item</th><th className="p-2">Dipesan</th><th className="p-2">Sudah Diterima</th><th className="p-2">Terima Sekarang</th></tr>
              </thead>
              <tbody>
                {selectedPo.items.map(i => (
                  <tr key={i.id} className="border-t border-slate-100 dark:border-slate-700">
                    <td className="p-2 font-semibold">{i.name}</td>
                    <td className="p-2 text-center">{i.orderedQty}</td>
                    <td className="p-2 text-center">{i.receivedQty}</td>
                    <td className="p-2 text-center">
                      <input type="number" min="0" max={i.remainingQty} value={qtyMap[i.id] ?? ''}
                        onChange={e => setQtyMap({ ...qtyMap, [i.id]: e.target.value })}
                        className="w-24 px-2 py-1 border border-slate-300 dark:border-slate-600 rounded-lg font-mono bg-white dark:bg-slate-900" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {mode === 'transfer' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} label="Gudang Asal *" />
          <WarehouseSelect value={destWarehouseId} onChange={setDestWarehouseId} label="Gudang/Outlet Tujuan *" />
          <ProductSelect />
          <div>
            <label className="block text-xs font-semibold mb-1">Qty Transfer</label>
            <input type="number" min="1" className={inputCls} value={qty} onChange={e => setQty(e.target.value)} />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold mb-1">Catatan</label>
            <input className={inputCls} value={reason} onChange={e => setReason(e.target.value)} />
          </div>
        </div>
      )}

      {mode === 'adjust' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} label="Gudang *" />
          <ProductSelect />
          <div>
            <label className="block text-xs font-semibold mb-1">Tipe</label>
            <select className={inputCls} value={adjType} onChange={e => setAdjType(e.target.value as any)}>
              <option value="STOCK_OPNAME">Stock Opname (hitung fisik)</option>
              <option value="MANUAL">Manual (selisih +/-)</option>
              <option value="WASTE">Waste / Rusak</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{adjType === 'STOCK_OPNAME' ? 'Qty Fisik' : 'Qty Penyesuaian'}</label>
            <input type="number" className={inputCls} value={qty} onChange={e => setQty(e.target.value)} />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold mb-1">Alasan *</label>
            <input className={inputCls} value={reason} onChange={e => setReason(e.target.value)} />
          </div>
        </div>
      )}

      {msg && (
        <div className={`p-3 rounded-xl text-xs flex items-center gap-2 ${msg.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
          {msg.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}{msg.text}
        </div>
      )}

      <button onClick={submit} disabled={loading}
        className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs">
        {mode === 'gr' ? 'Kirim & Post Goods Receipt ke ERP' : mode === 'transfer' ? 'Buat, Kirim & Terima Transfer (ERP)' : 'Ajukan Adjustment ke ERP'}
      </button>
    </div>
  );
};
