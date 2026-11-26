import React, { useState, useEffect } from "react";
import { ShopSettings } from "../types";
import {
  ReportsApiService,
  DailyCashierSummary,
  SoldItemSummaryItem,
  EodClosingSnapshot,
} from "../services/reportsApi.service";
import {
  BarChart3,
  Calendar,
  Download,
  DollarSign,
  TrendingUp,
  FileText,
  RefreshCw,
  Search,
  CheckCircle,
  AlertCircle,
  CreditCard,
  Building2,
  Clock,
  ArrowRight,
  ShieldCheck,
  Send,
  X,
} from "lucide-react";

interface ReportsErpPanelProps {
  settings: ShopSettings;
}

export const ReportsErpPanel: React.FC<ReportsErpPanelProps> = ({
  settings,
}) => {
  const [subTab, setSubTab] = useState<
    "daily_cashier" | "sold_items" | "eod_closing"
  >("daily_cashier");
  const currency = settings.currencySymbol || "Rp";

  // State Daily Cashier
  const [dailyDate, setDailyDate] = useState(
    () => new Date().toISOString().split("T")[0],
  );
  const [dailySearch, setDailySearch] = useState("");
  const [dailyData, setDailyData] = useState<DailyCashierSummary | null>(null);
  const [loadingDaily, setLoadingDaily] = useState(false);
  const [exportingDaily, setExportingDaily] = useState(false);

  // State Sold Items
  const [soldItems, setSoldItems] = useState<SoldItemSummaryItem[]>([]);
  const [loadingSoldItems, setLoadingSoldItems] = useState(false);
  const [exportingSoldItems, setExportingSoldItems] = useState(false);

  // State EOD Closing
  const [eodScope, setEodScope] = useState<"shift" | "day">("shift");
  const [eodDate, setEodDate] = useState(
    () => new Date().toISOString().split("T")[0],
  );
  const [eodSnapshot, setEodSnapshot] = useState<EodClosingSnapshot | null>(
    null,
  );
  const [loadingEod, setLoadingEod] = useState(false);
  const [physicalCash, setPhysicalCash] = useState<number | "">("");
  const [varianceReason, setVarianceReason] = useState("");
  const [submittingEod, setSubmittingEod] = useState(false);

  // Toast message
  const [toastMsg, setToastMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // 1. Load Daily Cashier
  const loadDailyCashier = async () => {
    setLoadingDaily(true);
    setToastMsg(null);
    try {
      const res = await ReportsApiService.getDailyCashierReport({
        date: dailyDate,
        search: dailySearch || undefined,
      });
      if (res.ok && res.data) {
        setDailyData(res.data);
      } else {
        setToastMsg({
          ok: false,
          text: res.message || "Gagal memuat laporan kasir harian",
        });
      }
    } catch (err: any) {
      setToastMsg({
        ok: false,
        text: err?.message || "Gagal menghubungi server ERP",
      });
    } finally {
      setLoadingDaily(false);
    }
  };

  // 2. Load Sold Items
  const loadSoldItems = async () => {
    setLoadingSoldItems(true);
    setToastMsg(null);
    try {
      const res = await ReportsApiService.getSoldItemsSummary({
        startDate: dailyDate,
      });
      if (res.ok) {
        setSoldItems(res.items);
      } else {
        setToastMsg({
          ok: false,
          text: res.message || "Gagal memuat rekap produk terjual",
        });
      }
    } catch (err: any) {
      setToastMsg({
        ok: false,
        text: err?.message || "Gagal terhubung ke ERP",
      });
    } finally {
      setLoadingSoldItems(false);
    }
  };

  // 3. Load EOD Snapshot
  const loadEodSnapshot = async () => {
    setLoadingEod(true);
    setToastMsg(null);
    try {
      const res = await ReportsApiService.getEodSnapshot({
        businessDate: eodDate,
        scope: eodScope,
      });
      if (res.ok && res.snapshot) {
        setEodSnapshot(res.snapshot);
        setPhysicalCash(res.snapshot.expected_cash || 0);
      } else {
        setToastMsg({
          ok: false,
          text: res.message || "Gagal memuat snapshot EOD closing",
        });
      }
    } catch (err: any) {
      setToastMsg({
        ok: false,
        text: err?.message || "Gagal menghubungi server ERP",
      });
    } finally {
      setLoadingEod(false);
    }
  };

  useEffect(() => {
    if (subTab === "daily_cashier") loadDailyCashier();
    else if (subTab === "sold_items") loadSoldItems();
    else if (subTab === "eod_closing") loadEodSnapshot();
  }, [subTab, dailyDate, eodDate, eodScope]);

  // Export Daily Excel
  const handleExportDailyExcel = async () => {
    setExportingDaily(true);
    try {
      await ReportsApiService.downloadDailyCashierExcel({ date: dailyDate });
      setToastMsg({
        ok: true,
        text: "File Excel laporan kasir harian berhasil diunduh.",
      });
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || "Gagal mengunduh Excel" });
    } finally {
      setExportingDaily(false);
    }
  };

  // Export Sold Items Excel
  const handleExportSoldItemsExcel = async () => {
    setExportingSoldItems(true);
    try {
      await ReportsApiService.downloadSoldItemsExcel({ startDate: dailyDate });
      setToastMsg({
        ok: true,
        text: "File Excel item terjual berhasil diunduh.",
      });
    } catch (err: any) {
      setToastMsg({
        ok: false,
        text: err?.message || "Gagal mengunduh Excel item terjual",
      });
    } finally {
      setExportingSoldItems(false);
    }
  };

  // Submit EOD Closing
  const handleSubmitEod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eodSnapshot) return;

    const actualCash = Number(physicalCash || 0);
    const variance = actualCash - eodSnapshot.expected_cash;

    if (variance !== 0 && !varianceReason) {
      setToastMsg({
        ok: false,
        text: "Terdapat selisih kas fisik. Mohon isi alasan variansi / keterangan selisih.",
      });
      return;
    }

    setSubmittingEod(true);
    setToastMsg(null);
    try {
      const res = await ReportsApiService.submitEodClosing({
        business_date: eodSnapshot.business_date,
        outlet_id: eodSnapshot.outlet_id,
        site_name:
          eodSnapshot.outlet_name || "SakuPOS - Retail",
        cashier_name:
          eodSnapshot.cashier_name ||
          localStorage.getItem("cashier_name") ||
          "Kasir",
        cashier_shift_id: eodSnapshot.cashier_shift_id,
        scope: eodScope,
        opening_float: eodSnapshot.opening_float,
        gross_sales: eodSnapshot.gross_sales,
        discount_amount: eodSnapshot.discount_amount,
        refund_amount: eodSnapshot.refund_amount,
        net_sales: eodSnapshot.net_sales,
        transaction_count: eodSnapshot.transaction_count,
        cash_amount: eodSnapshot.cash_amount,
        qris_amount: eodSnapshot.qris_amount,
        edc_amount: eodSnapshot.edc_amount,
        App_coin_amount: eodSnapshot.App_coin_amount,
        total_payment: eodSnapshot.total_payment,
        expected_cash: eodSnapshot.expected_cash,
        physical_cash: actualCash,
        cash_variance: variance,
        variance_reason: varianceReason || undefined,
        cashier_confirmation: true,
      });

      if (res.ok) {
        setToastMsg({
          ok: true,
          text: `EOD Closing (${res.eodNumber || "Tutup Shift"}) berhasil disubmit ke backend ERP Cloud!`,
        });
        loadEodSnapshot();
      } else {
        setToastMsg({ ok: false, text: res.message });
      }
    } catch (err: any) {
      setToastMsg({
        ok: false,
        text: err?.message || "Gagal mengirim penutupan EOD",
      });
    } finally {
      setSubmittingEod(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Alert */}
      {toastMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            toastMsg.ok
              ? "bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200"
              : "bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {toastMsg.ok ? (
              <CheckCircle className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="font-medium">{toastMsg.text}</span>
          </div>
          <button
            onClick={() => setToastMsg(null)}
            className="p-1 hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-Tab Navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-3">
        <button
          onClick={() => setSubTab("daily_cashier")}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            subTab === "daily_cashier"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
              : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>Laporan Kasir Harian (/daily-cashier)</span>
        </button>

        <button
          onClick={() => setSubTab("sold_items")}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            subTab === "sold_items"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
              : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span>Rekap Item Terjual (/sold-items)</span>
        </button>

        <button
          onClick={() => setSubTab("eod_closing")}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            subTab === "eod_closing"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
              : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Rekonsiliasi EOD Closing (/eod-closing)</span>
        </button>
      </div>

      {/* 1. TAB DAILY CASHIER */}
      {subTab === "daily_cashier" && (
        <div className="space-y-6">
          {/* Controls Bar */}
          <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-500">
                  Pilih Tanggal:
                </span>
                <input
                  type="date"
                  value={dailyDate}
                  onChange={(e) => setDailyDate(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
                />
              </div>

              <div className="relative w-full sm:w-60">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={dailySearch}
                  onChange={(e) => setDailySearch(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && loadDailyCashier()}
                  placeholder="Cari kode transaksi..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto justify-end">
              <button
                onClick={handleExportDailyExcel}
                disabled={exportingDaily}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-2 transition shadow-xs"
              >
                <Download className="w-4 h-4" />
                <span>
                  {exportingDaily ? "Mengunduh..." : "Export Excel (.xlsx)"}
                </span>
              </button>

              <button
                onClick={loadDailyCashier}
                disabled={loadingDaily}
                className="p-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl transition"
                title="Refresh Laporan"
              >
                <RefreshCw
                  className={`w-4 h-4 ${loadingDaily ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>

          {/* Stat Cards */}
          {dailyData && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                    Net Sales Hari Ini
                  </p>
                  <p className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                    {currency}
                    {dailyData.net_sales.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {dailyData.total_transactions} transaksi selesai
                  </p>
                </div>
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-emerald-600">
                  <DollarSign className="w-5 h-5" />
                </div>
              </div>

              <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                    Penerimaan Tunai (Cash)
                  </p>
                  <p className="text-2xl font-bold font-mono text-slate-800 dark:text-slate-100 mt-1">
                    {currency}
                    {dailyData.cash_amount.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Uang kas masuk
                  </p>
                </div>
                <div className="p-3 bg-indigo-50 dark:bg-indigo-950/50 rounded-xl text-indigo-600">
                  <CreditCard className="w-5 h-5" />
                </div>
              </div>

              <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                    Non-Tunai (EDC & QRIS)
                  </p>
                  <p className="text-2xl font-bold font-mono text-slate-800 dark:text-slate-100 mt-1">
                    {currency}
                    {(
                      dailyData.edc_amount + dailyData.qris_amount
                    ).toLocaleString()}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    EDC: {currency}
                    {dailyData.edc_amount.toLocaleString()} | QRIS: {currency}
                    {dailyData.qris_amount.toLocaleString()}
                  </p>
                </div>
                <div className="p-3 bg-amber-50 dark:bg-amber-950/50 rounded-xl text-amber-600">
                  <TrendingUp className="w-5 h-5" />
                </div>
              </div>

              <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                    Store Coin / Diskon
                  </p>
                  <p className="text-2xl font-bold font-mono text-purple-600 dark:text-purple-400 mt-1">
                    {currency}
                    {dailyData.App_coin_amount.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Diskon: {currency}
                    {dailyData.discount_amount.toLocaleString()}
                  </p>
                </div>
                <div className="p-3 bg-purple-50 dark:bg-purple-950/50 rounded-xl text-purple-600">
                  <BarChart3 className="w-5 h-5" />
                </div>
              </div>
            </div>
          )}

          {/* Breakdown Items Terjual */}
          {dailyData && dailyData.items.length > 0 && (
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
              <div className="p-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-xs flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-emerald-600" />
                  Rincian Item Retail Terjual Hari Ini
                </h3>
                <span className="text-xs text-slate-400">
                  {dailyData.items.length} ragam produk
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
                  <thead className="bg-slate-50 dark:bg-slate-900/50 uppercase text-[10px] font-bold text-slate-500 border-b border-slate-100 dark:border-slate-700">
                    <tr>
                      <th className="p-3 pl-5">Nama Produk</th>
                      <th className="p-3">SKU</th>
                      <th className="p-3 text-right">Qty Terjual</th>
                      <th className="p-3 text-right pr-5">
                        Total Penjualan (IDR)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                    {dailyData.items.map((it, idx) => (
                      <tr
                        key={idx}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-750"
                      >
                        <td className="p-3 pl-5 font-bold text-slate-800 dark:text-slate-100">
                          {it.product_name}
                        </td>
                        <td className="p-3 text-slate-400 font-mono text-[11px]">
                          {it.sku || "-"}
                        </td>
                        <td className="p-3 text-right font-bold text-slate-700 dark:text-slate-200">
                          {it.quantity}
                        </td>
                        <td className="p-3 text-right pr-5 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {currency}
                          {it.total_sales.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Log Transaksi Kasir */}
          {dailyData && (
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
              <div className="p-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-xs flex items-center gap-2">
                  <FileText className="w-4 h-4 text-indigo-600" />
                  Log Transaksi Kasir Live (/report/pos/daily-cashier)
                </h3>
                <span className="text-xs text-slate-400">
                  {dailyData.transactions.length} transaksi
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
                  <thead className="bg-slate-50 dark:bg-slate-900/50 uppercase text-[10px] font-bold text-slate-500 border-b border-slate-100 dark:border-slate-700">
                    <tr>
                      <th className="p-3 pl-5">Kode Trx</th>
                      <th className="p-3">Waktu</th>
                      <th className="p-3">Kasir</th>
                      <th className="p-3">Metode Bayar</th>
                      <th className="p-3 text-right">Total Transaksi</th>
                      <th className="p-3 text-center pr-5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                    {dailyData.transactions.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="text-center py-8 text-slate-400"
                        >
                          Tidak ada transaksi yang tercatat pada tanggal{" "}
                          {dailyDate}.
                        </td>
                      </tr>
                    ) : (
                      dailyData.transactions.map((tx, idx) => (
                        <tr
                          key={idx}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-750"
                        >
                          <td className="p-3 pl-5 font-mono font-bold text-slate-800 dark:text-slate-100">
                            {tx.trx_code}
                          </td>
                          <td className="p-3 text-[11px] text-slate-400 whitespace-nowrap">
                            {tx.date_time
                              ? new Date(tx.date_time).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })
                              : "-"}
                          </td>
                          <td className="p-3 text-slate-700 dark:text-slate-200">
                            {tx.cashier_name}
                          </td>
                          <td className="p-3">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-[10px] font-medium uppercase">
                              {tx.payment_method}
                            </span>
                          </td>
                          <td className="p-3 text-right font-mono font-bold text-slate-800 dark:text-slate-100">
                            {currency}
                            {tx.total_amount.toLocaleString()}
                          </td>
                          <td className="p-3 text-center pr-5">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                              {tx.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. TAB SOLD ITEMS */}
      {subTab === "sold_items" && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-center justify-between gap-4">
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-emerald-600" />
                Laporan Produk Retail Terjual Resmi ERP (EH-607)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Kompilasi penjualan per produk, volume kuantitas, dan kontribusi
                pendapatan.
              </p>
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto justify-end">
              <button
                onClick={handleExportSoldItemsExcel}
                disabled={exportingSoldItems}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-2 transition shadow-xs"
              >
                <Download className="w-4 h-4" />
                <span>
                  {exportingSoldItems ? "Mengunduh..." : "Export Excel (.xlsx)"}
                </span>
              </button>

              <button
                onClick={loadSoldItems}
                disabled={loadingSoldItems}
                className="p-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl transition"
              >
                <RefreshCw
                  className={`w-4 h-4 ${loadingSoldItems ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-900/50 uppercase text-[10px] font-bold text-slate-500 border-b border-slate-100 dark:border-slate-700">
                  <tr>
                    <th className="p-3.5 pl-5">Nama Produk</th>
                    <th className="p-3.5">SKU / Kode</th>
                    <th className="p-3.5">Kategori</th>
                    <th className="p-3.5 text-right">Rata-rata Harga</th>
                    <th className="p-3.5 text-right">Qty Terjual</th>
                    <th className="p-3.5 text-right pr-5">Total Omset (IDR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {loadingSoldItems ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="text-center py-10 text-slate-400"
                      >
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-emerald-600" />
                        Memuat rekap item terjual dari ERP...
                      </td>
                    </tr>
                  ) : soldItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="text-center py-10 text-slate-400"
                      >
                        Belum ada item retail terjual pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    soldItems.map((item, idx) => (
                      <tr
                        key={idx}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-750"
                      >
                        <td className="p-3.5 pl-5 font-bold text-slate-800 dark:text-slate-100">
                          {item.product_name}
                        </td>
                        <td className="p-3.5 font-mono text-[11px] text-slate-400">
                          {item.product_code || "-"}
                        </td>
                        <td className="p-3.5 text-slate-500">
                          {item.category_name || "Retail"}
                        </td>
                        <td className="p-3.5 text-right font-mono text-slate-700 dark:text-slate-300">
                          {currency}
                          {item.average_price.toLocaleString()}
                        </td>
                        <td className="p-3.5 text-right font-bold text-slate-800 dark:text-slate-100">
                          {item.quantity}
                        </td>
                        <td className="p-3.5 text-right pr-5 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {currency}
                          {item.total_revenue.toLocaleString()}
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

      {/* 3. TAB EOD CLOSING */}
      {subTab === "eod_closing" && (
        <div className="space-y-6">
          <div className="p-4 rounded-2xl bg-gradient-to-r from-slate-900 to-emerald-950 text-white border border-slate-800 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                  Modul Rekonsiliasi EOD Closing ERP
                </span>
              </div>
              <h3 className="text-sm font-bold mt-1">
                Penutupan Kasir Resmi & Rekonsiliasi Kas Toko (/pos/eod-closing)
              </h3>
              <p className="text-xs text-slate-300 max-w-2xl leading-relaxed mt-0.5">
                Mengonfirmasi kesesuaian antara uang kas fisik kasir dengan
                catatan transaksi sistem sebelum shift ditutup atau pergantian
                hari toko.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={eodScope}
                onChange={(e) => setEodScope(e.target.value as any)}
                className="px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-850 text-xs font-semibold text-white focus:outline-none"
              >
                <option value="shift">Tutup Shift Kasir (Shift)</option>
                <option value="day">Tutup Harian Toko (Day EOD)</option>
              </select>

              <button
                onClick={loadEodSnapshot}
                disabled={loadingEod}
                className="p-2 border border-slate-700 hover:bg-slate-800 text-white rounded-xl transition"
                title="Refresh Snapshot"
              >
                <RefreshCw
                  className={`w-4 h-4 ${loadingEod ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>

          {eodSnapshot && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Kolom Kiri: Snapshot Sistem */}
              <div className="lg:col-span-2 space-y-4">
                <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-xs">
                  <h4 className="font-bold text-slate-800 dark:text-slate-100 text-xs uppercase tracking-wider text-slate-400">
                    Kalkulasi Rekonsiliasi Sistem Live (Snapshot)
                  </h4>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase block">
                        Modal Awal (Float)
                      </span>
                      <span className="font-bold font-mono text-slate-800 dark:text-slate-100 text-sm mt-0.5 block">
                        {currency}
                        {eodSnapshot.opening_float.toLocaleString()}
                      </span>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase block">
                        Penjualan Kotor (Gross)
                      </span>
                      <span className="font-bold font-mono text-slate-800 dark:text-slate-100 text-sm mt-0.5 block">
                        {currency}
                        {eodSnapshot.gross_sales.toLocaleString()}
                      </span>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase block">
                        Total Diskon
                      </span>
                      <span className="font-bold font-mono text-amber-600 text-sm mt-0.5 block">
                        {currency}
                        {eodSnapshot.discount_amount.toLocaleString()}
                      </span>
                    </div>

                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                      <span className="text-[10px] text-emerald-800 dark:text-emerald-300 uppercase block font-bold">
                        Penjualan Bersih (Net)
                      </span>
                      <span className="font-bold font-mono text-emerald-700 dark:text-emerald-300 text-sm mt-0.5 block">
                        {currency}
                        {eodSnapshot.net_sales.toLocaleString()}
                      </span>
                    </div>

                    <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800">
                      <span className="text-[10px] text-indigo-800 dark:text-indigo-300 uppercase block font-bold">
                        Penerimaan Kas (Tunai)
                      </span>
                      <span className="font-bold font-mono text-indigo-700 dark:text-indigo-300 text-sm mt-0.5 block">
                        {currency}
                        {eodSnapshot.cash_amount.toLocaleString()}
                      </span>
                    </div>

                    <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800">
                      <span className="text-[10px] text-purple-800 dark:text-purple-300 uppercase block font-bold">
                        Uang Kas Diharapkan
                      </span>
                      <span className="font-bold font-mono text-purple-700 dark:text-purple-300 text-sm mt-0.5 block">
                        {currency}
                        {eodSnapshot.expected_cash.toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {/* Breakdown Metode Bayar Non-Tunai */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-700 text-xs space-y-2">
                    <span className="font-semibold text-slate-700 dark:text-slate-300 text-[11px]">
                      Breakdown Non-Tunai:
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 font-mono text-slate-600 dark:text-slate-300">
                        QRIS: {currency}
                        {eodSnapshot.qris_amount.toLocaleString()}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 font-mono text-slate-600 dark:text-slate-300">
                        EDC: {currency}
                        {eodSnapshot.edc_amount.toLocaleString()}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 font-mono text-slate-600 dark:text-slate-300">
                        Store Coin: {currency}
                        {eodSnapshot.App_coin_amount.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Kolom Kanan: Form Fisik & Submit EOD */}
              <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-xs">
                <h4 className="font-bold text-slate-800 dark:text-slate-100 text-xs uppercase tracking-wider text-slate-400">
                  Konfirmasi Kas Fisik & Submit
                </h4>

                <form
                  onSubmit={handleSubmitEod}
                  className="space-y-3.5 text-xs"
                >
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Uang Kas Fisik di Drawer (Physical Cash) *
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-slate-400">
                        {currency}
                      </span>
                      <input
                        type="number"
                        required
                        value={physicalCash}
                        onChange={(e) =>
                          setPhysicalCash(
                            e.target.value ? Number(e.target.value) : "",
                          )
                        }
                        className="w-full pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-mono font-bold text-base focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>

                  {/* Kalkulasi Selisih (Variance) */}
                  {(() => {
                    const actual = Number(physicalCash || 0);
                    const variance = actual - eodSnapshot.expected_cash;
                    return (
                      <div
                        className={`p-3 rounded-xl border text-xs flex items-center justify-between font-mono ${
                          variance === 0
                            ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300"
                            : "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300"
                        }`}
                      >
                        <span className="font-sans font-medium">
                          Selisih Kas (Variance):
                        </span>
                        <span className="font-bold text-sm">
                          {variance > 0
                            ? `+${currency}${variance.toLocaleString()}`
                            : `${currency}${variance.toLocaleString()}`}
                        </span>
                      </div>
                    );
                  })()}

                  {/* Keterangan jika ada selisih */}
                  {Number(physicalCash || 0) !== eodSnapshot.expected_cash && (
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Alasan / Keterangan Selisih Kas *
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={varianceReason}
                        onChange={(e) => setVarianceReason(e.target.value)}
                        placeholder="Wajib diisi jika terdapat selisih uang fisik vs sistem..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={submittingEod}
                      className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition shadow-sm"
                    >
                      {submittingEod ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Mengirimkan EOD Closing...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4" />
                          <span>Kirim EOD Closing Resmi ke ERP</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
