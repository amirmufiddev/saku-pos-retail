import React, { useState, useEffect, useRef, useCallback } from 'react';
import { sqliteDB } from '../db/sqliteStorage';
import { PriceHistoryRecord, Product } from '../types';
import {
  PriceHistoryApiService,
  ErpProductPricingDetail,
  ErpAuditTrailItem,
} from '../services/priceHistoryApi.service';
import {
  TrendingUp,
  TrendingDown,
  History,
  Calendar,
  Search,
  RefreshCw,
  FileText,
  ShieldCheck,
  Download,
  Building2,
  DollarSign,
  ArrowRight,
  Info,
} from 'lucide-react';

export const PriceHistoryView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'audit_log' | 'erp_pricing'>('audit_log');
  const [records, setRecords] = useState<PriceHistoryRecord[]>(() => sqliteDB.getPriceHistory());
  const [searchTerm, setSearchTerm] = useState('');
  const currency = sqliteDB.getSettings().currencySymbol || 'Rp';

  // State untuk Tab Verifikasi ERP Master
  const [products] = useState<Product[]>(() => sqliteDB.getProducts());
  const [selectedProductId, setSelectedProductId] = useState<string>(() => products[0]?.id || '');
  const [productPricingDetail, setProductPricingDetail] = useState<ErpProductPricingDetail | null>(null);
  const [auditTrails, setAuditTrails] = useState<ErpAuditTrailItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const refreshRecords = () => {
    setRecords(sqliteDB.getPriceHistory());
  };

  const inspectAbortRef = useRef<AbortController | null>(null);
  const inspectInFlightRef = useRef<string | null>(null);
  const lastInspectedIdRef = useRef<string | null>(null);

  const handleInspectErpProduct = useCallback(async (id: string, force = false) => {
    const productId = id.trim();
    if (!productId) return;
    if (!force && lastInspectedIdRef.current === productId) {
      return;
    }
    if (inspectInFlightRef.current === productId) {
      return;
    }

    inspectAbortRef.current?.abort();
    const controller = new AbortController();
    inspectAbortRef.current = controller;
    inspectInFlightRef.current = productId;

    setLoadingDetail(true);
    setInspectError(null);
    try {
      const [resPricing, resAudit] = await Promise.all([
        PriceHistoryApiService.getProductPricing(productId),
        PriceHistoryApiService.getAuditTrails({ search: productId, limit: 10 }),
      ]);

      if (controller.signal.aborted) {
        return;
      }

      if (resPricing.ok && resPricing.product) {
        setProductPricingDetail(resPricing.product);
        lastInspectedIdRef.current = productId;
      } else {
        setInspectError(resPricing.message || 'Gagal memuat detail pricing produk dari ERP');
      }

      if (resAudit.ok) {
        setAuditTrails(resAudit.trails);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Gagal menghubungi server ERP';
      setInspectError(message);
    } finally {
      if (inspectInFlightRef.current === productId) {
        inspectInFlightRef.current = null;
      }
      if (!controller.signal.aborted) {
        setLoadingDetail(false);
      }
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'erp_pricing' || !selectedProductId) {
      inspectAbortRef.current?.abort();
      inspectInFlightRef.current = null;
      return;
    }
    void handleInspectErpProduct(selectedProductId);
  }, [activeTab, selectedProductId, handleInspectErpProduct]);

  useEffect(() => {
    return () => {
      inspectAbortRef.current?.abort();
    };
  }, []);

  const filtered = records.filter(
    (r) =>
      r.productName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.changedBy.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // Perhitungan statistik
  const priceIncreases = records.filter((r) => r.newSellingPrice > r.oldSellingPrice).length;
  const priceDecreases = records.filter((r) => r.newSellingPrice < r.oldSellingPrice).length;

  // Ekspor CSV Sederhana
  const exportCsv = () => {
    if (records.length === 0) return;
    const headers = ['Date', 'Product Name', 'Old Cost', 'New Cost', 'Old Price', 'New Price', 'Modified By'];
    const rows = records.map((r) => [
      new Date(r.dateChanged).toISOString(),
      `"${r.productName.replace(/"/g, '""')}"`,
      r.oldPurchasePrice,
      r.newPurchasePrice,
      r.oldSellingPrice,
      r.newSellingPrice,
      `"${r.changedBy}"`,
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `price_audit_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <History className="w-6 h-6 text-emerald-600" />
            Product Price Change Audit Trail & Master Pricing
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Audit jejak perubahan harga jual dan harga pokok (HPP) produk retail. Terintegrasi dengan master pricing ERP (/products/:id) dan log lokal.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {activeTab === 'audit_log' && records.length > 0 && (
            <button
              onClick={exportCsv}
              className="px-3.5 py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-2 transition"
            >
              <Download className="w-4 h-4" />
              <span>Ekspor CSV</span>
            </button>
          )}

          <button
            onClick={refreshRecords}
            className="p-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl transition"
            title="Refresh Log"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Tab Switcher */}
      <div className="flex gap-2">
        <button
          onClick={() => setActiveTab('audit_log')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'audit_log'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Riwayat Perubahan Harga (Audit Trail)</span>
        </button>

        <button
          onClick={() => setActiveTab('erp_pricing')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'erp_pricing'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Verifikasi Master Pricing ERP (/products/:id)</span>
        </button>
      </div>

      {/* TAB 1: Audit Log Riwayat Perubahan Harga */}
      {activeTab === 'audit_log' && (
        <div className="space-y-6">
          {/* Summary Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  Total Perubahan Dicatat
                </p>
                <p className="text-2xl font-bold text-slate-800 dark:text-slate-100 mt-1">{records.length}</p>
                <p className="text-[10px] text-slate-400 mt-0.5">Seluruh riwayat revisi harga</p>
              </div>
              <div className="p-3 bg-indigo-50 dark:bg-indigo-950/50 rounded-xl text-indigo-600 dark:text-indigo-400">
                <FileText className="w-5 h-5" />
              </div>
            </div>

            <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  Kenaikan Harga Jual
                </p>
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{priceIncreases}</p>
                <p className="text-[10px] text-slate-400 mt-0.5">Revisi harga ke atas</p>
              </div>
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-emerald-600 dark:text-emerald-400">
                <TrendingUp className="w-5 h-5" />
              </div>
            </div>

            <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  Penurunan Harga Jual
                </p>
                <p className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1">{priceDecreases}</p>
                <p className="text-[10px] text-slate-400 mt-0.5">Diskon / penyesuaian turun</p>
              </div>
              <div className="p-3 bg-rose-50 dark:bg-rose-950/50 rounded-xl text-rose-600 dark:text-rose-400">
                <TrendingDown className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Search Bar */}
          <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Cari berdasarkan nama produk atau user..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Tabel Riwayat Perubahan */}
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-900/50 uppercase text-[10px] font-bold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="p-3.5 pl-5">Waktu Perubahan</th>
                    <th className="p-3.5">Nama Produk</th>
                    <th className="p-3.5">HPP Pokok (Lama &rarr; Baru)</th>
                    <th className="p-3.5">Harga Jual (Lama &rarr; Baru)</th>
                    <th className="p-3.5">Selisih Margin</th>
                    <th className="p-3.5 pr-5">Diubah Oleh / Sumber</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-10 text-center text-slate-400">
                        <History className="w-8 h-8 mx-auto mb-2 opacity-30 text-slate-500" />
                        <p className="font-semibold text-slate-600 dark:text-slate-300">Belum ada riwayat perubahan harga</p>
                        <p className="text-[11px] mt-0.5">
                          Setiap perubahan harga dari sinkronisasi master ERP atau revisi kasir akan otomatis tercatat di sini.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filtered.map((r) => {
                      const diffSelling = r.newSellingPrice - r.oldSellingPrice;
                      const pctSelling =
                        r.oldSellingPrice > 0 ? ((diffSelling / r.oldSellingPrice) * 100).toFixed(1) : '0';

                      return (
                        <tr key={r.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-750 transition">
                          <td className="p-3.5 pl-5 text-slate-500 dark:text-slate-400 text-[11px] whitespace-nowrap">
                            {new Date(r.dateChanged).toLocaleString([], {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </td>

                          <td className="p-3.5 font-bold text-slate-800 dark:text-slate-100">
                            {r.productName}
                          </td>

                          <td className="p-3.5 whitespace-nowrap">
                            <span className="text-slate-400 line-through mr-1.5">
                              {currency}{r.oldPurchasePrice.toLocaleString()}
                            </span>
                            &rarr;
                            <span className="font-bold text-slate-800 dark:text-slate-100 ml-1.5 font-mono">
                              {currency}{r.newPurchasePrice.toLocaleString()}
                            </span>
                          </td>

                          <td className="p-3.5 whitespace-nowrap">
                            <span className="text-slate-400 line-through mr-1.5">
                              {currency}{r.oldSellingPrice.toLocaleString()}
                            </span>
                            &rarr;
                            <span className="font-bold text-emerald-600 dark:text-emerald-400 ml-1.5 font-mono">
                              {currency}{r.newSellingPrice.toLocaleString()}
                            </span>
                          </td>

                          <td className="p-3.5 whitespace-nowrap">
                            {diffSelling > 0 ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1 text-[11px]">
                                <TrendingUp className="w-3.5 h-3.5" /> +{currency}{diffSelling.toLocaleString()} (+{pctSelling}%)
                              </span>
                            ) : diffSelling < 0 ? (
                              <span className="text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1 text-[11px]">
                                <TrendingDown className="w-3.5 h-3.5" /> -{currency}{Math.abs(diffSelling).toLocaleString()} ({pctSelling}%)
                              </span>
                            ) : (
                              <span className="text-slate-400 text-[11px]">Tetap (0%)</span>
                            )}
                          </td>

                          <td className="p-3.5 pr-5 text-slate-600 dark:text-slate-300 font-medium">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-[11px]">
                              {r.changedBy}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Verifikasi Master Pricing ERP (/products/:id) */}
      {activeTab === 'erp_pricing' && (
        <div className="space-y-6">
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-600" />
                Pilih Produk Retail untuk Audit Pricing ERP
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Mengambil struktur harga, HPP, DPP, dan status pajak terbaru langsung dari endpoint <code>GET /products/:id</code>.
              </p>
            </div>

            <div className="w-full md:w-80">
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-medium focus:outline-none"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({currency}{p.sellingPrice.toLocaleString()})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loadingDetail ? (
            <div className="p-12 text-center text-slate-400 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-emerald-600" />
              <p className="font-semibold text-xs text-slate-600 dark:text-slate-300">
                Menghubungi endpoint GET /products/{selectedProductId}...
              </p>
            </div>
          ) : inspectError ? (
            <div className="p-6 bg-rose-50 border border-rose-200 dark:bg-rose-950/30 dark:border-rose-800 text-rose-800 dark:text-rose-200 rounded-2xl text-xs flex items-center gap-3">
              <Info className="w-5 h-5 shrink-0" />
              <span>{inspectError}</span>
            </div>
          ) : productPricingDetail ? (
            <div className="space-y-6">
              {/* Product Pricing Card */}
              <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 space-y-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-700 gap-2">
                  <div>
                    <span className="text-[10px] font-mono bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 px-2 py-0.5 rounded-md">
                      ID: {productPricingDetail.id}
                    </span>
                    <h2 className="text-base font-bold text-slate-800 dark:text-slate-100 mt-1">
                      {productPricingDetail.name}
                    </h2>
                    <p className="text-xs text-slate-400">
                      SKU: {productPricingDetail.sku || '-'} | Barcode: {productPricingDetail.barcode || '-'}
                    </p>
                  </div>

                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 block uppercase">Terakhir Diperbarui di ERP</span>
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      {new Date(productPricingDetail.updatedAt).toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* Grid Rincian Harga Pokok & Jual */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 pt-2">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span className="text-[11px] text-slate-500 uppercase block font-medium">HPP Pokok (Cost Price)</span>
                    <span className="text-xl font-bold font-mono text-slate-800 dark:text-slate-100 mt-1 block">
                      {currency}{productPricingDetail.costPrice.toLocaleString()}
                    </span>
                    <span className="text-[10px] text-slate-400">Biaya pengadaan barang</span>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span className="text-[11px] text-slate-500 uppercase block font-medium">Harga Dasar (Base Price)</span>
                    <span className="text-xl font-bold font-mono text-slate-800 dark:text-slate-100 mt-1 block">
                      {currency}{productPricingDetail.price.toLocaleString()}
                    </span>
                    <span className="text-[10px] text-slate-400">Sebelum penyesuaian/pajak</span>
                  </div>

                  <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                    <span className="text-[11px] text-emerald-800 dark:text-emerald-300 uppercase block font-bold">
                      Harga Jual Resmi POS
                    </span>
                    <span className="text-xl font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-1 block">
                      {currency}{productPricingDetail.finalPrice.toLocaleString()}
                    </span>
                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400">
                      Final price aktif di kasir
                    </span>
                  </div>

                  <div className="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800">
                    <span className="text-[11px] text-indigo-800 dark:text-indigo-300 uppercase block font-medium">
                      Margin Keuntungan
                    </span>
                    {(() => {
                      const margin = productPricingDetail.finalPrice - productPricingDetail.costPrice;
                      const pct = productPricingDetail.costPrice > 0 ? ((margin / productPricingDetail.costPrice) * 100).toFixed(1) : '0';
                      return (
                        <>
                          <span className="text-xl font-bold font-mono text-indigo-700 dark:text-indigo-400 mt-1 block">
                            {currency}{margin.toLocaleString()}
                          </span>
                          <span className="text-[10px] text-indigo-600 dark:text-indigo-400">
                            Markup: {pct}%
                          </span>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {/* Audit Trails ERP Terkait */}
              <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 space-y-4 shadow-xs">
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  Catatan Jejak Audit ERP (/audit-trails)
                </h3>

                {auditTrails.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">
                    Belum ada log audit trail terpisah untuk ID produk ini di server ERP.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {auditTrails.map((at) => (
                      <div
                        key={at.id}
                        className="p-3 rounded-xl border border-slate-100 dark:border-slate-700 flex items-center justify-between text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-800 dark:text-slate-100 mr-2">{at.action}</span>
                          <span className="text-slate-500">{at.notes || 'Pembaruan record produk'}</span>
                        </div>
                        <div className="text-right text-[11px] text-slate-400">
                          <span>{at.userName}</span> &bull; {new Date(at.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
