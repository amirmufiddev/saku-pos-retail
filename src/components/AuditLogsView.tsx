import React, { useState, useEffect, useMemo } from 'react';
import { AuditLog, ShopSettings, Sale } from '../types';
import { sqliteDB } from '../db/sqliteStorage';
import {
  ERP_SYNC_AUDIT_ACTION,
  formatErpSyncAuditDetails,
} from '../services/erpSyncTrace.service';
import { SalesHistoryApiService } from '../services/salesHistoryApi.service';
import { EmployeeAuthApiService } from '../services/employeeAuthApi.service';
import { 
  ShieldCheck, 
  Search, 
  Clock, 
  User, 
  Download,
  RefreshCw,
  FileText,
  CheckCircle2,
  Info,
  Receipt,
  Laptop,
  Globe,
  Filter,
  Check,
  Tag,
  CreditCard
} from 'lucide-react';

interface AuditLogsViewProps {
  settings: ShopSettings;
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({ settings }) => {
  // Tab Mode: 'local' (Log Aksi Terminal) vs 'erp' (Audit Transaksi pos-sales)
  const [activeTab, setActiveTab] = useState<'local' | 'erp'>('local');

  // --- LOCAL TERMINAL LOGS ---
  const [localLogs, setLocalLogs] = useState<AuditLog[]>(() => sqliteDB.getAuditLogs());
  const [localSearch, setLocalSearch] = useState('');
  const [localActionFilter, setLocalActionFilter] = useState('ALL');

  // --- ERP POS-SALES TRANSACTIONS AUDIT ---
  const [erpSales, setErpSales] = useState<Sale[]>([]);
  const [erpSearch, setErpSearch] = useState('');
  const [erpStatusFilter, setErpStatusFilter] = useState('ALL');
  const [loadingErp, setLoadingErp] = useState(false);
  const [erpError, setErpError] = useState<string | null>(null);
  const [isOfflineSales, setIsOfflineSales] = useState(false);

  const activeSsoUser = EmployeeAuthApiService.getActiveSsoSession()?.user;
  const currentUser = sqliteDB.getCurrentUser();

  const refreshLocalLogs = () => {
    setLocalLogs(sqliteDB.getAuditLogs());
  };

  const loadErpSalesAudit = async () => {
    setLoadingErp(true);
    setErpError(null);
    try {
      const res = await SalesHistoryApiService.fetchSales({
        page: 1,
        limit: 50,
        search: erpSearch,
        status: erpStatusFilter !== 'ALL' ? erpStatusFilter : undefined,
      });
      setErpSales(res.sales);
      setIsOfflineSales(res.isOffline);
    } catch (err: any) {
      console.error('Failed to fetch ERP sales audit', err);
      setErpError(err?.message || 'Gagal memuat jejak audit transaksi dari ERP Cloud.');
    } finally {
      setLoadingErp(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'erp') {
      loadErpSalesAudit();
    } else {
      refreshLocalLogs();
    }
  }, [activeTab]);

  useEffect(() => {
    const refresh = () => refreshLocalLogs();
    window.addEventListener('erp_sync_traced', refresh);
    window.addEventListener('sales_updated', refresh);
    window.addEventListener('products_updated', refresh);
    return () => {
      window.removeEventListener('erp_sync_traced', refresh);
      window.removeEventListener('sales_updated', refresh);
      window.removeEventListener('products_updated', refresh);
    };
  }, []);

  // Filter Local Logs
  const filteredLocalLogs = useMemo(() => {
    return localLogs.filter(l => {
      const q = localSearch.toLowerCase().trim();
      const matchSearch =
        !q ||
        l.user.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q);

      const matchAction =
        localActionFilter === 'ALL' ||
        (localActionFilter === ERP_SYNC_AUDIT_ACTION
          ? l.action === ERP_SYNC_AUDIT_ACTION
          : l.action.toLowerCase().includes(localActionFilter.toLowerCase()));

      return matchSearch && matchAction;
    });
  }, [localLogs, localSearch, localActionFilter]);

  // Filter ERP Sales Audit
  const filteredErpSales = useMemo(() => {
    return erpSales.filter(s => {
      const q = erpSearch.toLowerCase().trim();
      const matchSearch =
        !q ||
        s.invoiceNumber.toLowerCase().includes(q) ||
        (s.customerName && s.customerName.toLowerCase().includes(q)) ||
        (s.paymentMode && s.paymentMode.toLowerCase().includes(q));

      const matchStatus =
        erpStatusFilter === 'ALL' ||
        s.status.toLowerCase() === erpStatusFilter.toLowerCase();

      return matchSearch && matchStatus;
    });
  }, [erpSales, erpSearch, erpStatusFilter]);

  // Export Local CSV
  const exportLocalLogsCsv = () => {
    if (filteredLocalLogs.length === 0) return;
    const headers = ['Timestamp', 'Staff Member', 'Action', 'Details'];
    const rows = filteredLocalLogs.map(l => [
      l.timestamp,
      `"${l.user.replace(/"/g, '""')}"`,
      `"${l.action.replace(/"/g, '""')}"`,
      `"${l.details.replace(/"/g, '""')}"`,
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `local_audit_logs_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Export ERP CSV
  const exportErpSalesCsv = () => {
    if (filteredErpSales.length === 0) return;
    const headers = ['Trx Code / Invoice', 'Timestamp', 'Customer', 'Total Amount', 'Payment Mode', 'Status'];
    const rows = filteredErpSales.map(s => [
      s.invoiceNumber,
      s.dateTime,
      `"${(s.customerName || 'Umum').replace(/"/g, '""')}"`,
      s.totalAmount,
      s.paymentMode,
      s.status,
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `erp_sales_audit_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      
      {/* Header */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
            Security Audit Trail & Activity Center
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Jejak audit transaksi terpusat di ERP Cloud (<span className="font-mono text-emerald-600 dark:text-emerald-400">GET /pos-sales</span>) & rekaman aktivitas terminal kasir di SQLite lokal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'local' ? (
            <button
              onClick={exportLocalLogsCsv}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Ekspor CSV Log Terminal</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={loadErpSalesAudit}
                disabled={loadingErp}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingErp ? 'animate-spin' : ''}`} />
                <span>{loadingErp ? 'Memuat...' : 'Refresh Audit ERP'}</span>
              </button>
              <button
                onClick={exportErpSalesCsv}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Ekspor CSV Transaksi ERP</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Info Notice: Arsitektur Audit */}
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-700 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300">
        <Info className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-bold text-slate-800 dark:text-slate-100">
            Arsitektur Jejak Audit: ERP POS Cloud + Log Terminal Lokal
          </p>
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
            Operasi <strong>local-first</strong>: simpan di SQLite dulu, lalu push ERP. Setiap push produk/penjualan/hapus katalog tercatat di tab ini dengan filter <strong>{ERP_SYNC_AUDIT_ACTION}</strong>. Tab ERP menampilkan transaksi resmi cloud (gabungan lokal + <span className="font-mono text-indigo-600 dark:text-indigo-400">GET /pos-sales</span>).
          </p>
        </div>
      </div>

      {/* Tabs Selector: Log Aksi Terminal vs Audit Transaksi ERP */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('local')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeTab === 'local'
              ? 'bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 border border-slate-200 dark:border-slate-700'
          }`}
        >
          <Laptop className="w-4 h-4" />
          <span>Log Aksi Terminal (Lokal SQLite)</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500/20 text-emerald-600 font-mono">
            {localLogs.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('erp')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeTab === 'erp'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 border border-slate-200 dark:border-slate-700'
          }`}
        >
          <Globe className="w-4 h-4" />
          <span>Audit Transaksi Resmi ERP (pos-sales)</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-indigo-500/20 text-indigo-400 font-mono">
            {erpSales.length}
          </span>
        </button>
      </div>

      {/* TAB 1: LOCAL TERMINAL LOGS */}
      {activeTab === 'local' && (
        <div className="space-y-4">
          
          {/* Controls: Search & Category Filter */}
          <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="Cari log berdasarkan nama staf, aksi, atau detail..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
              {['ALL', ERP_SYNC_AUDIT_ACTION, 'Login', 'Shift', 'Restore', 'Delete', 'Settings'].map(category => (
                <button
                  key={category}
                  type="button"
                  onClick={() => setLocalActionFilter(category)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    localActionFilter === category
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                  }`}
                >
                  {category === 'ALL' ? 'Semua Aksi' : category}
                </button>
              ))}
            </div>
          </div>

          {/* Table Local Logs */}
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 font-semibold uppercase tracking-wider text-[10px]">
                    <th className="py-3 px-4">Waktu (Timestamp)</th>
                    <th className="py-3 px-4">Operator / Staf</th>
                    <th className="py-3 px-4">Aksi Terminal</th>
                    <th className="py-3 px-4">Keterangan / Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-slate-700 dark:text-slate-300">
                  {filteredLocalLogs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-slate-400">
                        <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto mb-2" />
                        Tidak ada catatan log aktivitas yang cocok.
                      </td>
                    </tr>
                  ) : (
                    filteredLocalLogs.map(log => (
                      <tr key={log.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-700/40 transition text-[11px]">
                        <td className="py-3 px-4 text-slate-400 font-mono whitespace-nowrap">
                          {new Date(log.timestamp).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-800 dark:text-slate-100">
                          <span className="flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 text-slate-400" />
                            {log.user}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2.5 py-0.5 bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 rounded-md font-semibold text-[10px] border border-emerald-200 dark:border-emerald-800">
                            {log.action}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300 font-mono text-[10px] leading-relaxed">
                          {log.action === ERP_SYNC_AUDIT_ACTION
                            ? formatErpSyncAuditDetails(log.details)
                            : log.details}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ERP POS-SALES TRANSACTIONS AUDIT */}
      {activeTab === 'erp' && (
        <div className="space-y-4">
          
          {/* Controls: Search & Status Filter */}
          <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={erpSearch}
                onChange={(e) => setErpSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadErpSalesAudit()}
                placeholder="Cari kode faktur, nama pelanggan, metode bayar..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5">
                {['ALL', 'Completed', 'Cancelled', 'Refunded'].map(status => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => {
                      setErpStatusFilter(status);
                      loadErpSalesAudit();
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      erpStatusFilter === status
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {status === 'ALL' ? 'Semua Status' : status}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {erpError && (
            <div className="p-4 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl text-xs text-rose-800 dark:text-rose-200 font-medium">
              {erpError}
            </div>
          )}

          {/* Table ERP Sales Audit */}
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 font-semibold uppercase tracking-wider text-[10px]">
                    <th className="py-3 px-4">No. Transaksi / Faktur</th>
                    <th className="py-3 px-4">Waktu Transaksi</th>
                    <th className="py-3 px-4">Pelanggan / Member</th>
                    <th className="py-3 px-4">Metode Bayar</th>
                    <th className="py-3 px-4">Nilai Transaksi</th>
                    <th className="py-3 px-4">Status Transaksi</th>
                    <th className="py-3 px-4 text-right">Audit Trace</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-slate-700 dark:text-slate-300">
                  {loadingErp ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        <RefreshCw className="w-6 h-6 animate-spin text-indigo-500 mx-auto mb-2" />
                        Mengambil rekaman jejak audit dari ERP Cloud (GET /pos-sales)...
                      </td>
                    </tr>
                  ) : filteredErpSales.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        <Receipt className="w-7 h-7 text-indigo-400 mx-auto mb-2" />
                        Tidak ada transaksi ditemukan pada filter audit ini.
                      </td>
                    </tr>
                  ) : (
                    filteredErpSales.map(sale => (
                      <tr key={sale.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-700/40 transition text-[11px]">
                        <td className="py-3 px-4 font-mono font-bold text-slate-800 dark:text-slate-100">
                          {sale.invoiceNumber}
                        </td>
                        <td className="py-3 px-4 text-slate-500 font-mono whitespace-nowrap">
                          {new Date(sale.dateTime).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-800 dark:text-slate-200">
                          {sale.customerName || 'Pelanggan Umum'}
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                            {sale.paymentMode} {sale.paymentNote ? `(${sale.paymentNote})` : ''}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-slate-100">
                          Rp{sale.totalAmount.toLocaleString('id-ID')}
                        </td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                            sale.status === 'Completed'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                          }`}>
                            {sale.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <span className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800">
                            {isOfflineSales ? 'SQLite Cache' : 'Verified ERP Cloud'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

