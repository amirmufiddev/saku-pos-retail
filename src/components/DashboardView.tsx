import React, { useState, useEffect, useMemo } from "react";
import {
  DashboardMetrics,
  Sale,
  Product,
  ShopSettings,
  TabType,
} from "../types";
import type { ActiveCashierShift } from "../services/dashboardApi.service";
import { OutletApiService } from "../services/outletApi.service";
import { sqliteDB } from "../db/sqliteStorage";
import {
  getLocalDailyCashierReport,
  mergeDashboardTodayWithLocal,
} from "../utils/dashboardLocalMerge.util";
import {
  DollarSign,
  ShoppingBag,
  TrendingUp,
  Package,
  AlertTriangle,
  Plus,
  ArrowUpRight,
  Receipt,
  Layers,
  ShieldCheck,
  Clock,
  Eye,
  QrCode,
  CreditCard,
  Coins,
  Wallet,
  RefreshCw,
  Database,
  UserCheck,
  Building,
  CheckCircle2,
  Calendar,
  Sparkles,
} from "lucide-react";

interface DashboardViewProps {
  metrics: DashboardMetrics;
  recentSales: Sale[];
  lowStockProducts: Product[];
  settings: ShopSettings;
  onNavigate: (tab: TabType) => void;
  onViewInvoice: (sale: Sale) => void;
  onQuickAddProduct: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  metrics,
  recentSales,
  lowStockProducts,
  settings,
  onNavigate,
  onViewInvoice,
  onQuickAddProduct,
}) => {
  const currency = settings.currencySymbol || "Rp";

  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(
    () => new Date(),
  );
  const [refreshTick, setRefreshTick] = useState(0);

  const bumpLocalRefresh = () => setLastRefreshedAt(new Date());

  useEffect(() => {
    const handleSalesUpdated = () => {
      bumpLocalRefresh();
      setRefreshTick((t) => t + 1);
    };
    const handleUserChanged = () => bumpLocalRefresh();
    const handleOutletChanged = () => bumpLocalRefresh();

    window.addEventListener("sales_updated", handleSalesUpdated);
    window.addEventListener("user_session_changed", handleUserChanged);
    window.addEventListener("outlet_changed", handleOutletChanged);
    return () => {
      window.removeEventListener("sales_updated", handleSalesUpdated);
      window.removeEventListener("user_session_changed", handleUserChanged);
      window.removeEventListener("outlet_changed", handleOutletChanged);
    };
  }, []);

  const todayStr = new Date().toDateString();

  const emptyBreakdown = useMemo(
    () => ({
      cash: 0,
      coinRupiah: 0,
      coinAmount: 0,
      qris: 0,
      card: 0,
      other: 0,
    }),
    [],
  );

  /** Dashboard hanya SQLite mesin kasir — tanpa GET pos-sales / report ERP. */
  const localMergedToday = useMemo(
    () => mergeDashboardTodayWithLocal([], emptyBreakdown),
    [recentSales, emptyBreakdown, refreshTick],
  );

  const localDailyReport = useMemo(
    () => getLocalDailyCashierReport(),
    [recentSales, refreshTick],
  );

  const activeShift = useMemo((): ActiveCashierShift | null => {
    const open = sqliteDB.getCurrentCashShift();
    if (open?.status === "Open") {
      const outlet = OutletApiService.getActiveOutlet();
      return {
        id: open.id,
        shift_number: open.id,
        cashier_name: open.cashierName,
        outlet_name: outlet?.name || sqliteDB.getActiveBranch()?.name,
        start_time: open.startTime,
        starting_cash: open.openingCash,
        status: "open",
      };
    }
    try {
      const raw = localStorage.getItem("eal_active_shift");
      if (!raw) return null;
      const parsed = JSON.parse(raw) as ActiveCashierShift;
      return parsed?.id ? parsed : null;
    } catch {
      return null;
    }
  }, [refreshTick]);

  const todayRevenue =
    localMergedToday.todayRevenue ?? metrics.todaySalesAmount;
  const todayCount = localMergedToday.todayCount ?? metrics.todaySalesCount;
  const todayAverageBasket =
    localMergedToday.todayAverageBasket ??
    (todayCount > 0 ? Math.round(todayRevenue / todayCount) : 0);

  const paymentBreakdown = localMergedToday.paymentBreakdown;
  const displayCash = paymentBreakdown.cash;
  const displayCoinRupiah = paymentBreakdown.coinRupiah;
  const displayCoinAmount = paymentBreakdown.coinAmount;
  const displayUpi = paymentBreakdown.qris;
  const displayCard = paymentBreakdown.card;
  const displayCredit = paymentBreakdown.other;

  const dailyReport = localDailyReport;
  const todayTransactions = localMergedToday.recentSalesForDisplay;

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Top Banner & Quick Action Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              Shop Overview & Performance
            </h2>

            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600">
              <Database className="w-3 h-3 text-emerald-600" />
              Data mesin kasir
            </span>

            <span className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Diperbarui:{" "}
              {lastRefreshedAt.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </span>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Omset dan daftar transaksi hari ini dari penyimpanan lokal mesin ini
            (tanpa tarik pos-sales ERP). Riwayat lengkap outlet ada di menu
            Sales History → Semua transaksi toko.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => {
              bumpLocalRefresh();
              setRefreshTick((t) => t + 1);
            }}
            className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-medium text-xs flex items-center gap-1.5 transition"
            title="Hitung ulang dari data lokal"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
            <span>Refresh</span>
          </button>

          <button
            onClick={() => onNavigate("pos")}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs flex items-center gap-2 shadow-md hover:shadow-emerald-500/20 transition"
          >
            <ShoppingBag className="w-4 h-4" />
            <span>Open Billing Counter (F2)</span>
          </button>

          <button
            onClick={() => onNavigate("stock_in")}
            className="px-3.5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-medium text-xs flex items-center gap-1.5 shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
            <span>Add Incoming Stock</span>
          </button>

          <button
            onClick={onQuickAddProduct}
            className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-medium text-xs flex items-center gap-1.5 transition"
          >
            <Package className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>New Product Item</span>
          </button>
        </div>
      </div>

      {/* Active Cashier Shift Banner (Endpoint: GET /cashier-shifts/active) */}
      {activeShift ? (
        <div className="bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-sky-500/10 dark:from-emerald-950/40 dark:via-teal-950/40 dark:to-sky-950/40 p-4 rounded-2xl border border-emerald-200 dark:border-emerald-800/60 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-600 text-white shadow-xs">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  Shift Kasir Aktif
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  {activeShift.shift_name ||
                    activeShift.shift_number ||
                    "Shift Berjalan"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Kasir:{" "}
                <strong className="text-slate-800 dark:text-slate-100">
                  {activeShift.cashier_name || "Kasir On-Duty"}
                </strong>
                {activeShift.outlet_name && (
                  <span className="ml-2 inline-flex items-center gap-1 text-slate-500">
                    <Building className="w-3 h-3" /> {activeShift.outlet_name}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs font-mono flex-wrap">
            {activeShift.starting_cash !== undefined && (
              <div className="bg-white/80 dark:bg-slate-800/80 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] text-slate-400 block uppercase font-sans">
                  Modal Awal
                </span>
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {currency}
                  {activeShift.starting_cash.toLocaleString()}
                </span>
              </div>
            )}

            {activeShift.start_time && (
              <div className="bg-white/80 dark:bg-slate-800/80 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] text-slate-400 block uppercase font-sans">
                  Jam Buka
                </span>
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {new Date(activeShift.start_time).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  WIB
                </span>
              </div>
            )}

            <button
              onClick={() => onNavigate("cash_register")}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs transition"
            >
              Buka Cash Register
            </button>
          </div>
        </div>
      ) : null}

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Today Sales / Revenue */}
        <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Today's Revenue
            </span>
            <div className="p-2.5 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
              <DollarSign className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 dark:text-slate-100 font-mono">
              {currency}
              {todayRevenue.toLocaleString()}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
              <Receipt className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                <strong>{todayCount}</strong> completed transactions today
              </span>
            </p>
          </div>
        </div>

        {/* Average Basket Size / Profit */}
        <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Average Basket Size
            </span>
            <div className="p-2.5 rounded-xl bg-teal-100 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 dark:text-slate-100 font-mono">
              {currency}
              {todayAverageBasket.toLocaleString()}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Net Profit Lokal:{" "}
              <strong className="text-teal-600 dark:text-teal-400">
                {currency}
                {metrics.todayProfit.toLocaleString()}
              </strong>
            </p>
          </div>
        </div>

        {/* Store Coin / Wristband Activity (GET /wristbands/pos/dashboard-stats) */}
        <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Store Coin Sales
            </span>
            <div className="p-2.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400">
              <Coins className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 dark:text-slate-100 font-mono flex items-baseline gap-1">
              <span>
                {currency}
                {displayCoinRupiah.toLocaleString()}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>
                {displayCoinAmount > 0 ? (
                  <strong>{displayCoinAmount.toLocaleString()} Coins</strong>
                ) : (
                  "NFC Wristband turnover (lokal)"
                )}
              </span>
            </p>
          </div>
        </div>

        {/* Low Stock Warning */}
        <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Low Stock Alert
            </span>
            <div
              className={`p-2.5 rounded-xl ${
                metrics.lowStockCount > 0
                  ? "bg-rose-100 dark:bg-rose-950/60 text-rose-600"
                  : "bg-slate-100 dark:bg-slate-700 text-slate-400"
              }`}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 dark:text-slate-100 font-mono flex items-center gap-2">
              {metrics.lowStockCount}
              {metrics.lowStockCount > 0 && (
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200">
                  Needs Reorder
                </span>
              )}
            </div>
            <button
              onClick={() => onNavigate("products")}
              className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline mt-1 inline-flex items-center gap-1 font-medium"
            >
              View Inventory ({metrics.totalProductsCount} SKUs){" "}
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Today's Payment Collection Breakdown Grid (5 Kolom: Cash, Store Coin, QRIS, Card, Lainnya) */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-3">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2.5">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
              Today's Payment Collections & Distribution
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-mono font-bold">
            Total Hari Ini: {currency}
            {todayRevenue.toLocaleString()}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {/* Today QRIS */}
          <div className="p-3 bg-purple-50/60 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/60 rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-purple-800 dark:text-purple-300">
              <span>Today's QRIS</span>
              <QrCode className="w-4 h-4 text-purple-600" />
            </div>
            <div className="text-lg font-mono font-bold text-slate-900 dark:text-slate-100">
              {currency}
              {displayUpi.toLocaleString()}
            </div>
            <p className="text-[10px] text-slate-500">Dynamic QR Payments</p>
          </div>

          {/* Today Cash */}
          <div className="p-3 bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-emerald-800 dark:text-emerald-300">
              <span>Today's Cash</span>
              <Coins className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-lg font-mono font-bold text-slate-900 dark:text-slate-100">
              {currency}
              {displayCash.toLocaleString()}
            </div>
            <p className="text-[10px] text-slate-500">In Cash Drawer</p>
          </div>

          {/* Today Store Coin / Wristband */}
          <div className="p-3 bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-amber-800 dark:text-amber-300">
              <span>Store Coin</span>
              <Sparkles className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-lg font-mono font-bold text-slate-900 dark:text-slate-100">
              {currency}
              {displayCoinRupiah.toLocaleString()}
            </div>
            <p className="text-[10px] text-slate-500">
              {displayCoinAmount > 0
                ? `${displayCoinAmount.toLocaleString()} Coin`
                : "Wristband NFC Tap"}
            </p>
          </div>

          {/* Today Card / EDC */}
          <div className="p-3 bg-sky-50/60 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-sky-800 dark:text-sky-300">
              <span>Today's Card</span>
              <CreditCard className="w-4 h-4 text-sky-600" />
            </div>
            <div className="text-lg font-mono font-bold text-slate-900 dark:text-slate-100">
              {currency}
              {displayCard.toLocaleString()}
            </div>
            <p className="text-[10px] text-slate-500">EDC Machine</p>
          </div>

          {/* Today Credit / Other */}
          <div className="p-3 bg-slate-50 dark:bg-slate-700/40 border border-slate-200 dark:border-slate-700 rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span>Other / Credit</span>
              <Wallet className="w-4 h-4 text-slate-500" />
            </div>
            <div className="text-lg font-mono font-bold text-slate-900 dark:text-slate-100">
              {currency}
              {displayCredit.toLocaleString()}
            </div>
            <p className="text-[10px] text-slate-500">
              Customer Dues / Lainnya
            </p>
          </div>
        </div>
      </div>

      {/* Daily Cashier Report Summary (Endpoint opsional: GET /report/pos/daily-cashier) */}
      {dailyReport && (
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
                Daily Cashier Summary Report
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Laporan harian kasir per tanggal {dailyReport.date || todayStr}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div>
              <span className="text-[10px] text-slate-400 block font-sans">
                Total Sales
              </span>
              <strong className="text-slate-800 dark:text-slate-200">
                {currency}
                {(dailyReport.total_sales_amount || 0).toLocaleString()}
              </strong>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-sans">
                Total Cash
              </span>
              <strong className="text-emerald-600 dark:text-emerald-400">
                {currency}
                {(dailyReport.total_cash_amount || 0).toLocaleString()}
              </strong>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-sans">
                Non-Cash
              </span>
              <strong className="text-sky-600 dark:text-sky-400">
                {currency}
                {(dailyReport.total_non_cash_amount || 0).toLocaleString()}
              </strong>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-sans">
                Expected Cash
              </span>
              <strong className="text-slate-800 dark:text-slate-200">
                {currency}
                {(dailyReport.expected_drawer_cash || 0).toLocaleString()}
              </strong>
            </div>
          </div>
        </div>
      )}

      {/* Main Grid: Recent Transactions & Low Stock Alert List */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Bills (2 Columns) */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Receipt className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
                  Recent Invoices & Transactions (Today)
                </h3>
              </div>
              <button
                onClick={() => onNavigate("sales_history")}
                className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1"
              >
                View Full Sales History <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {todayTransactions.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-700 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      <th className="pb-2.5">Invoice / Trx</th>
                      <th className="pb-2.5">Time</th>
                      <th className="pb-2.5">Customer</th>
                      <th className="pb-2.5 text-center">Items</th>
                      <th className="pb-2.5 text-right">Amount</th>
                      <th className="pb-2.5 text-center">Payment</th>
                      <th className="pb-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-xs">
                    {todayTransactions.slice(0, 6).map((sale) => (
                      <tr
                        key={sale.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                      >
                        <td className="py-3 font-mono font-bold text-slate-800 dark:text-slate-200">
                          <span className="flex items-center gap-1.5 flex-wrap">
                            {sale.invoiceNumber}
                            {sale.source === "local" ||
                            sale.erpSyncStatus === "pending" ||
                            sale.erpSyncStatus === "failed" ? (
                              <span className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                Lokal
                              </span>
                            ) : null}
                          </span>
                        </td>
                        <td className="py-3 text-slate-500 dark:text-slate-400">
                          {new Date(sale.dateTime).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td className="py-3 font-medium text-slate-700 dark:text-slate-300">
                          {sale.customerName || "Walk-in Customer"}
                        </td>
                        <td className="py-3 text-center">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 font-mono text-[11px]">
                            {sale.items?.length || 1}
                          </span>
                        </td>
                        <td className="py-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {currency}
                          {sale.totalAmount.toLocaleString()}
                        </td>
                        <td className="py-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              sale.paymentMode === "Cash"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                : sale.paymentMode === "QRIS" ||
                                    sale.paymentMode === "UPI"
                                  ? "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300"
                                  : sale.paymentMode === "Wristband"
                                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                    : "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300"
                            }`}
                          >
                            {sale.paymentMode === "UPI"
                              ? "QRIS"
                              : sale.paymentMode}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <button
                            onClick={() => onViewInvoice(sale)}
                            className="p-1.5 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-lg text-slate-600 dark:text-slate-300 transition"
                            title="View / Print Invoice"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center py-12 text-slate-400 dark:text-slate-500 space-y-2">
                <Receipt className="w-10 h-10 mx-auto stroke-1 opacity-50" />
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  Belum ada transaksi penjualan hari ini
                </p>
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Transaksi kasir tersimpan di database lokal dan digabung
                  dengan ERP saat tersedia.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Low Stock Urgent Reorder Panel (1 Column) */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-500" />
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
                  Low Stock Products
                </h3>
              </div>
              <span className="text-xs bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 px-2 py-0.5 rounded-full font-bold">
                {lowStockProducts.length} items
              </span>
            </div>

            {lowStockProducts.length === 0 ? (
              <div className="text-center py-10 text-slate-400 dark:text-slate-500 space-y-2">
                <ShieldCheck className="w-10 h-10 mx-auto stroke-1 text-emerald-500" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Stock Levels Healthy!
                </p>
                <p className="text-xs">
                  All inventory items are above the minimum threshold limit.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[320px] overflow-y-auto pr-1">
                {lowStockProducts.slice(0, 6).map((product) => (
                  <div
                    key={product.id}
                    className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/50 flex items-center justify-between"
                  >
                    <div>
                      <h4 className="font-semibold text-xs text-slate-800 dark:text-slate-200 line-clamp-1">
                        {product.name}
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Supplier: {product.supplierName || "General"}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold text-rose-600 dark:text-rose-400 font-mono">
                        {product.quantity} left
                      </div>
                      <button
                        onClick={() => onNavigate("stock_in")}
                        className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline mt-0.5 block"
                      >
                        + Add Stock
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Threshold: &le; {settings.lowStockThreshold} units</span>
            <button
              onClick={() => onNavigate("settings")}
              className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium"
            >
              Configure Limit
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
