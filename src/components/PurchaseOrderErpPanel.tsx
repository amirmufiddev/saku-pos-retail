import React, { useEffect, useState } from 'react';
import { ShopSettings } from '../types';
import {
  PurchaseOrderApiService, PoRow, PoDetail, VendorOpt, PrRow, PrItem,
} from '../services/purchaseOrderApi.service';
import { IncomingStockApiService } from '../services/incomingStockApi.service';
import { FileCheck, Plus, RefreshCw, X, CheckCircle2, AlertCircle, Search } from 'lucide-react';

const inputCls = 'w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs';

const statusCls = (s: string) =>
  /approved|sent|closed|received/i.test(s) ? 'bg-emerald-100 text-emerald-800'
  : /draft/i.test(s) ? 'bg-slate-100 text-slate-700'
  : /cancel|reject/i.test(s) ? 'bg-rose-100 text-rose-800'
  : 'bg-amber-100 text-amber-800';

// Aksi workflow yang relevan per status (approval tetap diputuskan backend/role)
const actionsFor = (status: string): { act: 'submit' | 'approve' | 'reject' | 'send' | 'cancel'; label: string }[] => {
  const s = status.toLowerCase();
  if (s.includes('draft')) return [{ act: 'submit', label: 'Ajukan Approval' }, { act: 'cancel', label: 'Batalkan' }];
  if (s.includes('wait') || s.includes('pending') || s.includes('submit'))
    return [{ act: 'approve', label: 'Approve' }, { act: 'reject', label: 'Reject' }];
  if (s.includes('approved')) return [{ act: 'send', label: 'Tandai Terkirim ke Vendor' }, { act: 'cancel', label: 'Batalkan' }];
  return [];
};

export const PurchaseOrderErpPanel: React.FC<{ settings: ShopSettings }> = ({ settings }) => {
  const currency = settings.currencySymbol || 'Rp';
  const [rows, setRows] = useState<PoRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [detail, setDetail] = useState<PoDetail | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [vendors, setVendors] = useState<VendorOpt[]>([]);
  const [prs, setPrs] = useState<PrRow[]>([]);
  const [vendorId, setVendorId] = useState('');
  const [prId, setPrId] = useState('');
  const [prItems, setPrItems] = useState<PrItem[]>([]);
  const [qtyMap, setQtyMap] = useState<Record<string, string>>({});
  const [terms, setTerms] = useState('');
  const [remarks, setRemarks] = useState('');

  const load = async () => {
    setLoading(true);
    const { companyId } = IncomingStockApiService.getContext();
    if (!companyId) {
      setRows([]);
      setMsg({
        ok: false,
        text: 'Company ERIN belum terdeteksi dari sesi login. Logout lalu login ulang (pastikan outlet mart aktif).',
      });
      setLoading(false);
      return;
    }
    const r = await PurchaseOrderApiService.list(search || undefined);
    setRows(r.rows);
    if (!r.ok) setMsg({ ok: false, text: `Gagal memuat PO: ${r.message}` });
    setLoading(false);
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const openDetail = async (id: string) => {
    const r = await PurchaseOrderApiService.detail(id);
    if (r.po) setDetail(r.po); else setMsg({ ok: false, text: r.message });
  };

  const runAction = async (id: string, act: any) => {
    setLoading(true);
    const r = await PurchaseOrderApiService.action(id, act);
    setMsg({ ok: r.ok, text: r.message });
    setDetail(null);
    await load();
  };

  const openCreate = async () => {
    setShowCreate(true);
    const [v, p] = await Promise.all([PurchaseOrderApiService.vendors(), PurchaseOrderApiService.purchaseRequests()]);
    setVendors(v); setPrs(p);
  };

  const pickPr = async (id: string) => {
    setPrId(id);
    if (!id) { setPrItems([]); return; }
    const items = await PurchaseOrderApiService.prItems(id);
    setPrItems(items);
    const m: Record<string, string> = {};
    items.forEach(i => (m[i.id] = String(i.qty)));
    setQtyMap(m);
  };

  const submitCreate = async () => {
    if (!vendorId || !prId) return setMsg({ ok: false, text: 'Pilih vendor dan Purchase Request.' });
    setLoading(true);
    const r = await PurchaseOrderApiService.createFromPr({
      vendorId, prId, paymentTerms: terms, remarks,
      items: prItems.map(i => ({ prItemId: i.id, quantity: Number(qtyMap[i.id] || 0), unitPrice: i.price || undefined })),
    });
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setShowCreate(false); setPrId(''); setPrItems([]); await load(); }
    setLoading(false);
  };

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
        PO resmi dikelola modul Purchasing ERP (company <strong>ERIN</strong> sesuai user login). POS hanya membuat PO dari Purchase Request yang sudah disetujui dan memantau statusnya.
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && load()}
            placeholder="Cari nomor PO / vendor..." className={`${inputCls} pl-9 w-64`} />
        </div>
        <button onClick={load} disabled={loading} className="px-3 py-2 rounded-xl text-xs bg-sky-100 text-sky-700 flex items-center gap-1.5">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Muat Ulang
        </button>
        <button onClick={openCreate} className="ml-auto px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-2">
          <Plus className="w-4 h-4" /> Buat PO dari PR
        </button>
      </div>

      {msg && (
        <div className={`p-3 rounded-xl text-xs flex items-center gap-2 ${msg.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
          {msg.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}{msg.text}
        </div>
      )}

      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 dark:bg-slate-700/50 text-[10px] uppercase text-slate-500">
            <tr>
              <th className="py-3 px-4">No. PO</th><th className="py-3 px-4">Vendor</th><th className="py-3 px-4">Tanggal</th>
              <th className="py-3 px-4 text-right">Total</th><th className="py-3 px-4 text-center">Status</th><th className="py-3 px-4 text-center">Penerimaan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="py-8 text-center text-slate-400">{loading ? 'Memuat...' : 'Belum ada PO di ERP.'}</td></tr>
            ) : rows.map(po => (
              <tr key={po.id} onClick={() => openDetail(po.id)} className="hover:bg-slate-50 dark:hover:bg-slate-700/40 cursor-pointer">
                <td className="py-3 px-4 font-mono font-bold">{po.number}</td>
                <td className="py-3 px-4">{po.vendorName}</td>
                <td className="py-3 px-4 text-slate-500">{po.date ? new Date(po.date).toLocaleDateString() : '-'}</td>
                <td className="py-3 px-4 text-right font-bold text-emerald-600">{currency}{po.total.toLocaleString()}</td>
                <td className="py-3 px-4 text-center"><span className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${statusCls(po.status)}`}>{po.status}</span></td>
                <td className="py-3 px-4 text-center text-slate-500">{po.receivingStatus || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <h3 className="font-bold text-base">PO {detail.number} · <span className={`px-2 py-0.5 rounded-full text-[10px] ${statusCls(detail.status)}`}>{detail.status}</span></h3>
              <button onClick={() => setDetail(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="text-xs text-slate-500">Vendor: <b className="text-slate-800 dark:text-slate-100">{detail.vendorName}</b></div>
            <table className="w-full text-xs">
              <thead className="bg-slate-100 dark:bg-slate-700/60 text-[10px] uppercase"><tr><th className="p-2 text-left">Item</th><th className="p-2">Qty</th><th className="p-2">Diterima</th><th className="p-2 text-right">Harga</th></tr></thead>
              <tbody>{detail.items.map(i => (
                <tr key={i.id} className="border-t border-slate-100 dark:border-slate-700">
                  <td className="p-2">{i.name}</td><td className="p-2 text-center">{i.qty}</td><td className="p-2 text-center">{i.received}</td>
                  <td className="p-2 text-right">{currency}{i.price.toLocaleString()}</td>
                </tr>))}</tbody>
            </table>
            <div className="flex flex-wrap gap-2 justify-end">
              {actionsFor(detail.status).map(a => (
                <button key={a.act} onClick={() => runAction(detail.id, a.act)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold text-white ${a.act === 'cancel' || a.act === 'reject' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
                  {a.label}
                </button>))}
            </div>
          </div>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-3 border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <h3 className="font-bold text-base flex items-center gap-2"><FileCheck className="w-5 h-5 text-emerald-600" /> Buat PO dari Purchase Request</h3>
              <button onClick={() => setShowCreate(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Purchase Request (approved)</label>
                <select className={inputCls} value={prId} onChange={e => pickPr(e.target.value)}>
                  <option value="">-- pilih PR --</option>
                  {prs.map(p => <option key={p.id} value={p.id}>{p.number} · {p.status}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Vendor</label>
                <select className={inputCls} value={vendorId} onChange={e => setVendorId(e.target.value)}>
                  <option value="">-- pilih vendor --</option>
                  {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </div>
              <div><label className="block font-semibold mb-1">Termin Pembayaran</label><input className={inputCls} placeholder="Net 30" value={terms} onChange={e => setTerms(e.target.value)} /></div>
              <div><label className="block font-semibold mb-1">Catatan</label><input className={inputCls} value={remarks} onChange={e => setRemarks(e.target.value)} /></div>
            </div>
            {prItems.length > 0 && (
              <table className="w-full text-xs">
                <thead className="bg-slate-100 dark:bg-slate-700/60 text-[10px] uppercase"><tr><th className="p-2 text-left">Item PR</th><th className="p-2">Qty PR</th><th className="p-2">Qty PO</th></tr></thead>
                <tbody>{prItems.map(i => (
                  <tr key={i.id} className="border-t border-slate-100 dark:border-slate-700">
                    <td className="p-2">{i.name}</td><td className="p-2 text-center">{i.qty}</td>
                    <td className="p-2 text-center"><input type="number" min="0" value={qtyMap[i.id] ?? ''} onChange={e => setQtyMap({ ...qtyMap, [i.id]: e.target.value })} className="w-20 px-2 py-1 border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900" /></td>
                  </tr>))}</tbody>
              </table>
            )}
            <button onClick={submitCreate} disabled={loading} className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs">
              Buat PO (Draft) di ERP
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
