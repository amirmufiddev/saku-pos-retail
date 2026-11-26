import React, { useState, useEffect, useCallback, useRef } from "react";
import { Sale, ShopSettings, SaleItem } from "../types";
import {
  Receipt,
  Search,
  Eye,
  Printer,
  RotateCcw,
  Calendar,
  DollarSign,
  XCircle,
  CheckCircle2,
  Filter,
  Cloud,
  Database,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Copy,
  Check,
  CreditCard,
  Coins,
  QrCode,
  Banknote,
  AlertCircle,
  FileText,
  User,
  ShoppingBag,
  Clock,
  Sparkles,
} from "lucide-react";
import {
  SalesHistoryApiService,
  SalesHistoryListMode,
  SalesHistoryAggregate,
  PosSaleByTrxResponse,
  PosSaleInvoiceResponse,
} from "../services/salesHistoryApi.service";
import { OutletApiService } from "../services/outletApi.service";
import {
  ShiftApiService,
  ActiveCashierShiftData,
  formatCashierShiftDisplayCode,
} from "../services/shiftApi.service";
import { sqliteDB } from "../db/sqliteStorage";
import { ReturnsExchangesApiService } from "../services/returnsExchangesApi.service";
import { resolveErpPosSaleId } from "../utils/resolveErpPosSaleId";
import { appLogger } from "../libs/appLogger";
import { getLocalTodayCompletedSales } from "../utils/dashboardLocalMerge.util";
import { isErpListMirrorSale } from "../utils/machineSalesFilter.util";

interface SalesHistoryViewProps {
  sales: Sale[];
  settings: ShopSettings;
  onViewInvoice: (sale: Sale) => void;
  onCancelSale: (saleId: string) => void;
}

/** Teks untuk kasir — hindari istilah teknis (ERP, SQLite, lokal/server). */
const SALES_HISTORY_LABELS = {
  modeToday: "Hari ini (mesin kasir)",
  modeTodayHint:
    "Transaksi hari ini yang tersimpan di komputer kasir ini (tanpa memuat dari pusat).",
  modeAll: "Semua transaksi toko",
  modeAllHint:
    "Riwayat lengkap outlet dari sistem pusat (bisa banyak hari & halaman).",
  badgeTodayView: "Penjualan hari ini",
  badgeAllOnline: "Riwayat lengkap · online",
  badgeAllOffline: "Tanpa internet · data di mesin",
  refresh: "Muat ulang",
  refreshing: "Memuat…",
  rowMesinKasir: "Di mesin kasir",
  rowDataPusat: "Data pusat",
  colCatatan: "Catatan",
  offlineTitle: "Tidak ada koneksi internet",
  offlineBody:
    "Riwayat lengkap toko tidak bisa dimuat dari pusat. Yang tampil adalah data yang tersimpan di mesin kasir.",
  offlineRetry: "Coba lagi",
  loadingList: "Memuat daftar transaksi…",
} as const;

export const SalesHistoryView: React.FC<SalesHistoryViewProps> = ({
  sales: localFallbackSales,
  settings,
  onViewInvoice,
  onCancelSale,
}) => {
  const currency = settings?.currencySymbol?.trim() || "Rp";

  // State data penjualan
  const [salesList, setSalesList] = useState<Sale[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [lastSyncedTime, setLastSyncedTime] = useState<Date | null>(null);

  // State pagination & total
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(15);
  const [totalRecords, setTotalRecords] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [listAggregate, setListAggregate] =
    useState<SalesHistoryAggregate | null>(null);

  // State filter
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("All");
  const [paymentFilter, setPaymentFilter] = useState<string>("All");
  const [copiedInvoice, setCopiedInvoice] = useState<string | null>(null);

  // State Modal Detail (GET /pos-sales/by-trx/:trxCode)
  const [selectedTrxCode, setSelectedTrxCode] = useState<string | null>(null);
  const [trxDetail, setTrxDetail] = useState<PosSaleByTrxResponse | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState<boolean>(false);

  // State context Outlet & Shift Aktif Kasir
  const [activeOutlet, setActiveOutlet] = useState<any>(null);
  const [activeShift, setActiveShift] = useState<ActiveCashierShiftData | null>(
    null,
  );
  /** Mode pusat: default semua transaksi outlet; aktifkan manual untuk shift saja. */
  const [filterByShift, setFilterByShift] = useState<boolean>(false);
  const [listMode, setListMode] = useState<SalesHistoryListMode>("local_today");

  // State Modal Invoice ERP (GET /pos-sales/:trx_code/invoice)
  const [invoiceData, setInvoiceData] = useState<PosSaleInvoiceResponse | null>(
    null,
  );
  const [isLoadingInvoice, setIsLoadingInvoice] = useState<boolean>(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState<boolean>(false);

  const [refundSale, setRefundSale] = useState<Sale | null>(null);
  const [refundPin, setRefundPin] = useState("");
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundSubmitting, setRefundSubmitting] = useState(false);

  const loadSeqRef = useRef(0);
  const salesUpdatedDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const shiftFromLocalCache = useCallback(
    (outletId?: string, cashierId?: string): ActiveCashierShiftData | null => {
      const cached = ShiftApiService.readCachedActiveCashierShift();
      if (cached) return cached;
      const localSqliteShift = sqliteDB.getCurrentCashShift();
      if (!localSqliteShift) return null;
      return {
        id: localSqliteShift.id,
        cashier_id: cashierId || "",
        outlet_id: outletId || "",
        outlet_name: sqliteDB.getActiveBranch()?.name || "SakuPOS - Retail",
        shift_open_time: localSqliteShift.startTime,
        opening_balance: localSqliteShift.openingCash,
        status: "open",
      };
    },
    [],
  );

  const SALES_HISTORY_STATUS_FILTERS: { id: string; label: string }[] = [
    { id: "All", label: "Semua" },
    { id: "paid", label: "Paid (Lunas)" },
    { id: "unpaid", label: "Unpaid" },
    { id: "cancelled", label: "Cancelled" },
    { id: "refunded", label: "Refunded" },
    { id: "partial_refund", label: "Partial Refund" },
  ];

  function saleHistoryStatusLabel(sale: Sale): {
    text: string;
    tone: "paid" | "unpaid" | "cancelled" | "refunded" | "partial";
  } {
    if (sale.status === "Cancelled")
      return { text: "CANCELLED", tone: "cancelled" };
    if (sale.status === "Refunded")
      return { text: "REFUNDED", tone: "refunded" };
    if (sale.status === "Partially Refunded")
      return { text: "PARTIAL REFUND", tone: "partial" };
    if (sale.status === "Completed" || sale.paymentStatus === "Paid")
      return { text: "PAID", tone: "paid" };
    if (sale.paymentStatus === "Pending")
      return { text: "UNPAID", tone: "unpaid" };
    return { text: "UNPAID", tone: "unpaid" };
  }

  function saleHistoryStatusBadgeClass(
    tone: ReturnType<typeof saleHistoryStatusLabel>["tone"],
  ): string {
    switch (tone) {
      case "paid":
        return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300";
      case "unpaid":
        return "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300";
      case "cancelled":
        return "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300";
      case "refunded":
        return "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300";
      case "partial":
        return "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300";
      default:
        return "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300";
    }
  }

  const handleConfirmRefund = async () => {
    if (!refundSale) return;
    if (!refundPin.trim()) {
      setRefundError("PIN Supervisor wajib diisi.");
      return;
    }
    setRefundSubmitting(true);
    setRefundError(null);
    try {
      const erpId = await resolveErpPosSaleId(refundSale);
      if (erpId) {
        const res = await ReturnsExchangesApiService.voidSale({
          saleId: erpId,
          trxCode: refundSale.invoiceNumber,
          managerPin: refundPin.trim(),
          reason: "Refund via Sales History POS",
        });
        if (!res.success) {
          setRefundError(res.message);
          return;
        }
      }

      const items = (refundSale.items || []).map((it) => ({
        productId: it.productId,
        productName: it.productName,
        qty: it.quantity,
        unitPrice: it.unitSellingPrice,
      }));
      const totalRefund = items.reduce(
        (sum, it) => sum + it.qty * it.unitPrice,
        0,
      );
      sqliteDB.recordReturn(
        refundSale.id,
        items,
        totalRefund,
        "Customer Changed Mind",
      );
      window.dispatchEvent(new Event("sales_updated"));
      setRefundSale(null);
      setRefundPin("");
      await loadSalesData(currentPage);
    } catch (err: unknown) {
      setRefundError(
        err instanceof Error ? err.message : "Gagal memproses refund.",
      );
    } finally {
      setRefundSubmitting(false);
    }
  };

  /**
   * Fetch data penjualan dari ERP (dengan filter outlet_id dan cashier_shift_id)
   */
  const loadSalesData = useCallback(
    async (
      page: number = currentPage,
      customShiftFilter?: boolean,
      modeOverride?: SalesHistoryListMode,
    ) => {
      const loadSeq = ++loadSeqRef.current;
      const effectiveMode = modeOverride ?? listMode;

      setIsLoading(true);
      try {
        const outlet = OutletApiService.getActiveOutlet();
        const outletId =
          outlet?.id ||
          sqliteDB.getActiveBranch()?.id ||
          (typeof import.meta !== "undefined"
            ? import.meta.env?.VITE_OUTLET_ID
            : undefined);
        setActiveOutlet(outlet);

        let cashierId = "";
        try {
          const userStr = localStorage.getItem("eal_auth_user");
          if (userStr) cashierId = JSON.parse(userStr)?.id || "";
        } catch (_) {}
        if (!cashierId) cashierId = sqliteDB.getCurrentUser()?.id || "";

        let currentShift = activeShift;
        if (effectiveMode === "local_today") {
          if (!currentShift) {
            currentShift = shiftFromLocalCache(outletId, cashierId);
            if (currentShift) setActiveShift(currentShift);
          }
        } else if (!currentShift) {
          try {
            currentShift = await ShiftApiService.fetchActiveCashierShift(
              outletId,
              cashierId,
            );
            if (loadSeq !== loadSeqRef.current) return;
            setActiveShift(currentShift);
          } catch (shiftErr) {
            appLogger.warn("SalesHistoryView", "Shift ERP optional:", shiftErr);
            currentShift = shiftFromLocalCache(outletId, cashierId);
            if (currentShift) setActiveShift(currentShift);
          }
        }

        const isFilterShiftActive =
          customShiftFilter !== undefined ? customShiftFilter : filterByShift;
        const shiftIdParam = isFilterShiftActive
          ? currentShift?.id || sqliteDB.getCurrentCashShift()?.id
          : undefined;

        if (effectiveMode === "local_today") {
          const res = SalesHistoryApiService.fetchLocalSalesHistory({
            page,
            limit: pageSize,
            outlet_id: outletId,
            status: statusFilter,
            search: searchQuery,
          });
          if (loadSeq !== loadSeqRef.current) return;
          setSalesList(res.sales);
          setTotalRecords(res.total);
          setTotalPages(res.totalPages);
          setListAggregate(res.aggregate ?? null);
          setIsOffline(true);
          setLastSyncedTime(new Date());
        } else {
          const res = await SalesHistoryApiService.fetchSales({
            page,
            limit: pageSize,
            outlet_id: outletId,
            cashier_shift_id: shiftIdParam,
            status: statusFilter,
            search: searchQuery,
            erp_list_only: true,
          });
          if (loadSeq !== loadSeqRef.current) return;

          setSalesList(res.sales);
          setTotalRecords(res.total);
          setTotalPages(res.totalPages);
          setListAggregate(res.aggregate ?? null);
          setIsOffline(res.isOffline);
          setLastSyncedTime(new Date());
        }
      } catch (err) {
        if (loadSeq !== loadSeqRef.current) return;
        console.error("[SalesHistoryView] Error fetching sales:", err);
        setIsOffline(true);
        if (effectiveMode === "erp") {
          setSalesList([]);
          setTotalRecords(0);
          setTotalPages(1);
          setListAggregate(null);
        } else {
          sqliteDB.ensureNativeSalesHydrated();
          const local = getLocalTodayCompletedSales().filter(
            (s) => !isErpListMirrorSale(s),
          );
          setSalesList(
            local.map((s) => ({ ...s, source: s.source || "local" })),
          );
          setTotalRecords(local.length);
          setTotalPages(Math.ceil(local.length / pageSize) || 1);
          setListAggregate(null);
        }
      } finally {
        if (loadSeq === loadSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [
      currentPage,
      pageSize,
      statusFilter,
      searchQuery,
      filterByShift,
      activeShift,
      listMode,
      shiftFromLocalCache,
    ],
  );

  // Muat data saat pertama kali mount atau filter berubah
  useEffect(() => {
    loadSalesData(1);
    setCurrentPage(1);
  }, [statusFilter, pageSize, filterByShift, listMode]);

  const loadSalesDataRef = useRef(loadSalesData);
  loadSalesDataRef.current = loadSalesData;

  useEffect(() => {
    const onSalesUpdated = () => {
      if (salesUpdatedDebounceRef.current) {
        clearTimeout(salesUpdatedDebounceRef.current);
      }
      salesUpdatedDebounceRef.current = setTimeout(() => {
        void loadSalesDataRef.current(currentPage);
      }, 600);
    };
    const onBackupRestored = () => {
      void loadSalesDataRef.current(1);
      setCurrentPage(1);
    };
    window.addEventListener("sales_updated", onSalesUpdated);
    window.addEventListener("backup_restored", onBackupRestored);
    return () => {
      window.removeEventListener("sales_updated", onSalesUpdated);
      window.removeEventListener("backup_restored", onBackupRestored);
      if (salesUpdatedDebounceRef.current) {
        clearTimeout(salesUpdatedDebounceRef.current);
      }
    };
  }, [currentPage]);

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      void loadSalesDataRef.current(1);
      setCurrentPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Ganti halaman
  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages && newPage !== currentPage) {
      setCurrentPage(newPage);
      loadSalesData(newPage);
    }
  };

  /**
   * Buka Modal Detail Transaksi (GET /pos-sales/by-trx/:trxCode)
   */
  const handleOpenTrxDetail = async (trxCode: string) => {
    setSelectedTrxCode(trxCode);
    setIsLoadingDetail(true);
    try {
      const local = sqliteDB.getSaleByInvoice(trxCode);
      if (
        local &&
        (listMode === "local_today" || local.originatedOnTerminal === true)
      ) {
        setTrxDetail(SalesHistoryApiService.mapLocalSaleToTrxDetail(local));
        return;
      }
      const detail = await SalesHistoryApiService.fetchSaleByTrx(trxCode);
      setTrxDetail(detail);
    } catch (err) {
      console.error("Error fetching trx detail:", err);
    } finally {
      setIsLoadingDetail(false);
    }
  };

  /**
   * Buka Modal Invoice Resmi (GET /pos-sales/:trx_code/invoice)
   */
  const handleOpenInvoicePreview = async (trxCode: string) => {
    setSelectedTrxCode(trxCode);
    setIsLoadingInvoice(true);
    setShowInvoiceModal(true);
    try {
      const inv = await SalesHistoryApiService.fetchSaleInvoice(trxCode);
      setInvoiceData(inv);
    } catch (err) {
      console.error("Error fetching invoice:", err);
    } finally {
      setIsLoadingInvoice(false);
    }
  };

  const handleCopyTrx = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedInvoice(text);
    setTimeout(() => setCopiedInvoice(null), 2000);
  };

  // Filter payment client-side jika ada filter spesifik yang dipilih
  const displaySales = salesList.filter((s) => {
    if (paymentFilter === "All") return true;
    if (paymentFilter === "Cash") return s.paymentMode === "Cash";
    if (paymentFilter === "QRIS" || paymentFilter === "UPI")
      return s.paymentMode === "QRIS" || s.paymentMode === "UPI";
    if (paymentFilter === "Card") return s.paymentMode === "Card";
    if (paymentFilter === "Credit") return s.paymentMode === "Credit";
    if (paymentFilter === "Wristband") return s.paymentMode === "Wristband";
    return true;
  });

  const pageAmountSum = displaySales.reduce(
    (acc, s) => acc + (s.totalAmount || 0),
    0,
  );
  const totalAmountSum =
    listMode === "local_today" && listAggregate
      ? listAggregate.totalAmount
      : pageAmountSum;
  const paidCount =
    listMode === "local_today" && listAggregate
      ? listAggregate.paidCount
      : displaySales.filter(
          (s) => s.status === "Completed" || s.paymentStatus === "Paid",
        ).length;
  const unpaidCount =
    listMode === "local_today" && listAggregate
      ? listAggregate.unpaidCount
      : displaySales.filter((s) => s.paymentStatus === "Pending").length;

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header & Sinkronisasi */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Receipt className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              Riwayat Penjualan & Struk
            </h2>

            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                listMode === "local_today"
                  ? "bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800"
                  : !isOffline
                    ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                    : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
              }`}
            >
              {listMode === "local_today" ? (
                <>
                  <Database className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>{SALES_HISTORY_LABELS.badgeTodayView}</span>
                </>
              ) : !isOffline ? (
                <>
                  <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 animate-pulse" />
                  <span>{SALES_HISTORY_LABELS.badgeAllOnline}</span>
                </>
              ) : (
                <>
                  <Database className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>{SALES_HISTORY_LABELS.badgeAllOffline}</span>
                </>
              )}
            </span>
            {/* Badge Outlet & Shift Info */}
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600">
              <ShoppingBag className="w-3.5 h-3.5 text-emerald-600" />
              <span>{activeOutlet?.name || "SakuPOS - Retail"}</span>
            </span>

            {activeShift && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <Clock className="w-3.5 h-3.5 text-emerald-600" />
                <span>
                  Shift: {formatCashierShiftDisplayCode(activeShift)} (OPEN)
                </span>
              </span>
            )}
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {listMode === "local_today"
              ? SALES_HISTORY_LABELS.modeTodayHint
              : SALES_HISTORY_LABELS.modeAllHint}
            {lastSyncedTime && (
              <span className="ml-2 text-slate-400">
                • Update:{" "}
                {lastSyncedTime.toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </span>
            )}
          </p>
        </div>

        {/* Action Button: Refresh */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => loadSalesData(currentPage)}
            disabled={isLoading}
            className="px-3.5 py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            title={SALES_HISTORY_LABELS.refresh}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? "animate-spin text-emerald-600" : ""}`}
            />
            <span>
              {isLoading
                ? SALES_HISTORY_LABELS.refreshing
                : SALES_HISTORY_LABELS.refresh}
            </span>
          </button>
        </div>
      </div>

      {/* Quick Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="flex items-center justify-between text-slate-400 dark:text-slate-500 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              Total Tagihan
            </span>
            <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-xl font-bold font-mono text-slate-800 dark:text-slate-100">
            {totalRecords.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {listMode === "local_today"
              ? `${displaySales.length} dari ${totalRecords.toLocaleString()} transaksi hari ini (mesin)`
              : `${displaySales.length} ditampilkan pada halaman ini`}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="flex items-center justify-between text-slate-400 dark:text-slate-500 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              {listMode === "local_today"
                ? "Omset Hari Ini (Mesin)"
                : "Omset Halaman Ini"}
            </span>
            <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
            {currency}
            {totalAmountSum.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Rata-rata: {currency}
            {totalRecords > 0
              ? Math.round(totalAmountSum / totalRecords).toLocaleString()
              : 0}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="flex items-center justify-between text-slate-400 dark:text-slate-500 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              Lunas (Paid)
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-xl font-bold font-mono text-emerald-600">
            {paidCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Transaksi terbayar resmi
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="flex items-center justify-between text-slate-400 dark:text-slate-500 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              Pending / Unpaid
            </span>
            <AlertCircle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl font-bold font-mono text-amber-500">
            {unpaidCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Order menunggu pembayaran
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row items-center gap-3 justify-between">
          {/* Input Search */}
          <div className="relative w-full md:w-96">
            <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="Cari No. Invoice / TRX, customer, kasir..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs focus:ring-2 focus:ring-emerald-500 outline-none font-medium"
            />
          </div>

          {/* Status Filter */}
          <div className="flex items-center gap-1.5 w-full md:w-auto overflow-x-auto pb-1 md:pb-0">
            <button
              onClick={() => {
                setListMode("local_today");
                setCurrentPage(1);
                void loadSalesData(1, undefined, "local_today");
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer border shrink-0 ${
                listMode === "local_today"
                  ? "bg-sky-600 text-white border-sky-500 shadow-xs"
                  : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-200 dark:hover:bg-slate-600"
              }`}
              title={SALES_HISTORY_LABELS.modeTodayHint}
            >
              <Database className="w-3.5 h-3.5" />
              <span>{SALES_HISTORY_LABELS.modeToday}</span>
            </button>
            <button
              onClick={() => {
                setListMode("erp");
                setFilterByShift(false);
                setCurrentPage(1);
                void loadSalesData(1, false, "erp");
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer border shrink-0 ${
                listMode === "erp"
                  ? "bg-emerald-600 text-white border-emerald-500 shadow-xs"
                  : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-200 dark:hover:bg-slate-600"
              }`}
              title={SALES_HISTORY_LABELS.modeAllHint}
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>{SALES_HISTORY_LABELS.modeAll}</span>
            </button>

            {/* Shift Filter Toggle Button */}
            <button
              onClick={() => {
                const nextVal = !filterByShift;
                setFilterByShift(nextVal);
                loadSalesData(1, nextVal);
              }}
              disabled={listMode === "local_today"}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer border shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
                filterByShift
                  ? "bg-emerald-600 text-white border-emerald-500 shadow-xs"
                  : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-200 dark:hover:bg-slate-600"
              }`}
              title={
                filterByShift
                  ? "Saat ini memfilter: Shift kasir aktif saja"
                  : "Saat ini menampilkan: Semua shift di outlet ini"
              }
            >
              <Clock className="w-3.5 h-3.5" />
              <span>
                {filterByShift
                  ? `Shift Kasir Aktif (${activeShift ? formatCashierShiftDisplayCode(activeShift) : "Kasir"})`
                  : "Semua Shift Outlet"}
              </span>
            </button>
          </div>
        </div>

        {/* Filter status transaksi */}
        <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/60 overflow-x-auto">
          <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mr-1 shrink-0">
            Status:
          </span>
          {SALES_HISTORY_STATUS_FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setStatusFilter(item.id);
                setCurrentPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer shrink-0 ${
                statusFilter === item.id
                  ? "bg-emerald-600 text-white font-bold shadow-xs"
                  : "bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 hover:bg-slate-100 border border-slate-200 dark:border-slate-700"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Metode pembayaran */}
        <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/60 overflow-x-auto">
          <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mr-1">
            Metode:
          </span>
          {[
            { id: "All", label: "Semua" },
            { id: "Cash", label: "Tunai (Cash)", icon: Banknote },
            { id: "QRIS", label: "QRIS", icon: QrCode },
            { id: "Card", label: "Debit", icon: CreditCard },
            { id: "Credit", label: "Kredit", icon: CreditCard },
            { id: "Wristband", label: "Store Coin", icon: Coins },
          ].map((m) => {
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                onClick={() => setPaymentFilter(m.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer flex items-center gap-1 ${
                  paymentFilter === m.id
                    ? "bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 font-bold"
                    : "bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 hover:bg-slate-100 border border-slate-200 dark:border-slate-700"
                }`}
              >
                {Icon && <Icon className="w-3.5 h-3.5" />}
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Offline Alert Banner (Jika data berasal dari penyimpanan lokal) */}
      {listMode === "erp" && isOffline && (
        <div className="p-3.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 rounded-2xl text-xs text-amber-800 dark:text-amber-300 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div>
              <div className="font-bold">
                {SALES_HISTORY_LABELS.offlineTitle}
              </div>
              <div className="text-[11px] text-amber-700/80 dark:text-amber-400/80 mt-0.5">
                {SALES_HISTORY_LABELS.offlineBody}
              </div>
            </div>
          </div>
          <button
            onClick={() => loadSalesData(currentPage)}
            disabled={isLoading}
            className="px-3 py-1.5 bg-amber-200/80 hover:bg-amber-300 text-amber-900 font-bold rounded-xl text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
            />
            <span>{SALES_HISTORY_LABELS.offlineRetry}</span>
          </button>
        </div>
      )}

      {/* Invoices Table */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                <th className="p-3.5">Invoice # / TRX Code</th>
                {listMode === "erp" && (
                  <th className="p-3.5">{SALES_HISTORY_LABELS.colCatatan}</th>
                )}
                <th className="p-3.5">Waktu Transaksi</th>
                <th className="p-3.5">Pelanggan & Kasir</th>
                <th className="p-3.5 text-center">Items</th>
                <th className="p-3.5 text-right">Total Transaksi</th>
                <th className="p-3.5 text-center">Metode Bayar</th>
                <th className="p-3.5 text-center">Status</th>
                <th className="p-3.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-xs">
              {isLoading ? (
                <tr>
                  <td
                    colSpan={listMode === "erp" ? 9 : 8}
                    className="text-center py-16 text-slate-400"
                  >
                    <div className="flex flex-col items-center justify-center gap-2">
                      <RefreshCw className="w-6 h-6 animate-spin text-emerald-600" />
                      <span className="text-xs font-medium">
                        {SALES_HISTORY_LABELS.loadingList}
                      </span>
                    </div>
                  </td>
                </tr>
              ) : displaySales.length === 0 ? (
                <tr>
                  <td
                    colSpan={listMode === "erp" ? 9 : 8}
                    className="text-center py-16 text-slate-400 dark:text-slate-500"
                  >
                    <Receipt className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                    <p className="font-semibold text-sm text-slate-600 dark:text-slate-300">
                      Tidak ada riwayat invoice ditemukan
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Coba sesuaikan kata kunci pencarian atau status filter.
                    </p>
                  </td>
                </tr>
              ) : (
                displaySales.map((sale) => {
                  const statusBadge = saleHistoryStatusLabel(sale);
                  const isPaid = statusBadge.tone === "paid";
                  const isFromLocal = sale.source === "local";

                  return (
                    <tr
                      key={sale.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                    >
                      {/* Invoice # */}
                      <td className="p-3.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100 select-all">
                            {sale.invoiceNumber}
                          </span>
                          <button
                            onClick={() => handleCopyTrx(sale.invoiceNumber)}
                            className="p-1 hover:bg-slate-200 dark:hover:bg-slate-600 rounded text-slate-400 hover:text-slate-600 transition"
                            title="Salin Trx Code"
                          >
                            {copiedInvoice === sale.invoiceNumber ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        {sale.branchId && (
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                            ID: {sale.id.slice(0, 8)}...
                          </div>
                        )}
                      </td>

                      {listMode === "erp" && (
                        <td className="p-3.5">
                          {isFromLocal ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-700/60">
                              <Database className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                              <span>{SALES_HISTORY_LABELS.rowMesinKasir}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/60">
                              <Cloud className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              <span>{SALES_HISTORY_LABELS.rowDataPusat}</span>
                            </span>
                          )}
                        </td>
                      )}

                      {/* Date & Time */}
                      <td className="p-3.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-400" />
                          <span>
                            {new Date(sale.dateTime).toLocaleString("id-ID", {
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </span>
                        </div>
                      </td>

                      {/* Customer Details */}
                      <td className="p-3.5 font-medium text-slate-800 dark:text-slate-200">
                        <div className="flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-slate-400" />
                          <span>{sale.customerName || "Walk-in Customer"}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 pl-5">
                          Kasir: {sale.cashierName || "Kasir"}
                        </div>
                      </td>

                      {/* Items */}
                      <td className="p-3.5 text-center">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {sale.items?.length > 0
                            ? `${sale.items.length} items`
                            : "1 pesanan"}
                        </span>
                      </td>

                      {/* Total Amount */}
                      <td className="p-3.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100 text-sm">
                        {currency}
                        {Number(sale.totalAmount || 0).toLocaleString()}
                        {sale.changeAmount > 0 && (
                          <div className="text-[10px] text-slate-400 font-normal">
                            Kembali: {currency}
                            {Number(sale.changeAmount).toLocaleString()}
                          </div>
                        )}
                      </td>

                      {/* Payment Mode */}
                      <td className="p-3.5 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                            sale.paymentMode === "Cash"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                              : sale.paymentMode === "QRIS" ||
                                  sale.paymentMode === "UPI"
                                ? "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300"
                                : sale.paymentMode === "Wristband" ||
                                    sale.paymentNote
                                      ?.toLowerCase()
                                      .includes("coin")
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                  : sale.paymentMode === "Credit"
                                    ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300"
                                    : sale.paymentMode === "Unknown"
                                      ? "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300"
                                      : "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300"
                          }`}
                        >
                          {sale.paymentMode === "Cash" && (
                            <Banknote className="w-3 h-3" />
                          )}
                          {(sale.paymentMode === "QRIS" ||
                            sale.paymentMode === "UPI") && (
                            <QrCode className="w-3 h-3" />
                          )}
                          {sale.paymentMode === "Wristband" && (
                            <Coins className="w-3 h-3" />
                          )}
                          {(sale.paymentMode === "Card" ||
                            sale.paymentMode === "Credit") && (
                            <CreditCard className="w-3 h-3" />
                          )}
                          <span>
                            {sale.paymentMode === "Wristband" ||
                            sale.paymentNote?.toLowerCase().includes("coin")
                              ? "Store Coin"
                              : sale.paymentMode === "QRIS" ||
                                  sale.paymentMode === "UPI"
                                ? "QRIS"
                                : sale.paymentMode === "Card"
                                  ? sale.edcBank
                                    ? `Debit (${sale.edcBank})`
                                    : "Kartu Debit"
                                  : sale.paymentMode === "Credit"
                                    ? sale.edcBank
                                      ? `Kredit (${sale.edcBank})`
                                      : "Kartu Kredit"
                                    : sale.paymentMode === "Cash"
                                      ? "Tunai"
                                      : sale.paymentMode === "Unknown"
                                        ? "Belum Diketahui"
                                        : sale.paymentMode}
                          </span>
                        </span>
                      </td>

                      {/* Status */}
                      <td className="p-3.5 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${saleHistoryStatusBadgeClass(statusBadge.tone)}`}
                        >
                          {statusBadge.tone === "paid" && (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          {statusBadge.tone === "unpaid" && (
                            <AlertCircle className="w-3 h-3" />
                          )}
                          {statusBadge.tone === "cancelled" && (
                            <XCircle className="w-3 h-3" />
                          )}
                          {statusBadge.tone === "refunded" && (
                            <RotateCcw className="w-3 h-3" />
                          )}
                          {statusBadge.tone === "partial" && (
                            <RotateCcw className="w-3 h-3" />
                          )}
                          <span>{statusBadge.text}</span>
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {/* Tombol Detail (GET /pos-sales/by-trx/:trxCode) */}
                          <button
                            onClick={() =>
                              handleOpenTrxDetail(sale.invoiceNumber)
                            }
                            className="px-2.5 py-1 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-medium flex items-center gap-1 transition cursor-pointer"
                            title="Rincian Transaksi Lengkap (by-trx)"
                          >
                            <Eye className="w-3.5 h-3.5 text-slate-500" />
                            <span>Detail</span>
                          </button>

                          {/* Tombol Cetak / Preview Invoice (GET /pos-sales/:trx_code/invoice & Modal) */}
                          <button
                            onClick={() => onViewInvoice(sale)}
                            className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900 text-emerald-700 dark:text-emerald-300 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition border border-emerald-200 dark:border-emerald-800 cursor-pointer"
                            title="Cetak Struk Thermal / A4 Invoice"
                          >
                            <Printer className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>Struk</span>
                          </button>

                          {/* Tombol Invoice ERP Resmi */}
                          <button
                            onClick={() =>
                              handleOpenInvoicePreview(sale.invoiceNumber)
                            }
                            className="p-1 text-slate-400 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950 rounded transition cursor-pointer"
                            title="Struk resmi (format pusat)"
                          >
                            <FileText className="w-4 h-4 text-sky-600" />
                          </button>

                          {isPaid && sale.status === "Completed" && (
                            <button
                              onClick={() => {
                                setRefundSale(sale);
                                setRefundPin("");
                                setRefundError(null);
                              }}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded transition cursor-pointer"
                              title="Refund (PIN Supervisor)"
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="p-4 bg-slate-50 dark:bg-slate-900/60 border-t border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
            <span>
              Menampilkan <strong>{displaySales.length}</strong> dari{" "}
              <strong>{totalRecords.toLocaleString()}</strong> transaksi
            </span>

            {/* Page Size Selector */}
            <div className="flex items-center gap-1.5 pl-3 border-l border-slate-200 dark:border-slate-700">
              <span className="text-[11px]">Baris:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-2 py-1 text-xs outline-none"
              >
                <option value={10}>10</option>
                <option value={15}>15</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => handlePageChange(currentPage - 1)}
              disabled={currentPage <= 1 || isLoading}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Sebelumnya</span>
            </button>

            <span className="font-mono font-bold text-slate-700 dark:text-slate-300 px-2">
              {currentPage} / {totalPages > 0 ? totalPages : 1}
            </span>

            <button
              onClick={() => handlePageChange(currentPage + 1)}
              disabled={currentPage >= totalPages || isLoading}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer flex items-center gap-1"
            >
              <span>Selanjutnya</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Modal: Detail Transaksi Lengkap (GET /pos-sales/by-trx/:trxCode) */}
      {selectedTrxCode && !showInvoiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
                      Rincian Transaksi:{" "}
                      <span className="font-mono text-emerald-600">
                        {selectedTrxCode}
                      </span>
                    </h3>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        isOffline
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300"
                          : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300"
                      }`}
                    >
                      {isOffline ? (
                        <Database className="w-2.5 h-2.5" />
                      ) : (
                        <Cloud className="w-2.5 h-2.5" />
                      )}
                      <span>
                        {isOffline
                          ? SALES_HISTORY_LABELS.rowMesinKasir
                          : SALES_HISTORY_LABELS.rowDataPusat}
                      </span>
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {isOffline
                      ? "Detail dari data yang tersimpan di mesin kasir."
                      : "Detail dari sistem pusat (online)."}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setSelectedTrxCode(null);
                  setTrxDetail(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            {isLoadingDetail ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2">
                <RefreshCw className="w-6 h-6 animate-spin text-emerald-600" />
                <span className="text-xs text-slate-500">
                  Memuat rincian transaksi…
                </span>
              </div>
            ) : trxDetail ? (
              <div className="space-y-4 text-xs">
                {/* Info Utama */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase font-semibold">
                      Status
                    </span>
                    <div className="font-bold uppercase text-emerald-600 dark:text-emerald-400">
                      {trxDetail.sale?.status || "PAID"}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase font-semibold">
                      Waktu
                    </span>
                    <div className="font-medium text-slate-700 dark:text-slate-300">
                      {new Date(
                        trxDetail.sale?.created_at || "",
                      ).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase font-semibold">
                      Kasir
                    </span>
                    <div className="font-medium text-slate-700 dark:text-slate-300 truncate">
                      {trxDetail.sale?.cashier_name || "Kasir"}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase font-semibold">
                      Outlet
                    </span>
                    <div className="font-medium text-slate-700 dark:text-slate-300 truncate">
                      {trxDetail.sale?.outlet_name || "SakuPOS - Retail"}
                    </div>
                  </div>
                </div>

                {/* Items Table */}
                <div>
                  <h4 className="font-bold text-slate-800 dark:text-slate-200 mb-2 flex items-center gap-1.5">
                    <ShoppingBag className="w-4 h-4 text-slate-500" />
                    Daftar Produk / Line Items ({trxDetail.items?.length || 0})
                  </h4>
                  <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                    <table className="w-full text-left">
                      <thead className="bg-slate-100 dark:bg-slate-900/80 text-[10px] font-bold uppercase text-slate-500">
                        <tr>
                          <th className="p-2.5">Produk</th>
                          <th className="p-2.5 text-center">Qty</th>
                          <th className="p-2.5 text-right">Harga Satuan</th>
                          <th className="p-2.5 text-right">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                        {trxDetail.items && trxDetail.items.length > 0 ? (
                          trxDetail.items.map((it, idx) => (
                            <tr key={it.id || idx}>
                              <td className="p-2.5 font-medium text-slate-800 dark:text-slate-200">
                                {it.product_name}
                                {it.category_name && (
                                  <div className="text-[10px] text-slate-400">
                                    {it.category_name}
                                  </div>
                                )}
                              </td>
                              <td className="p-2.5 text-center font-mono font-bold">
                                {it.quantity}
                              </td>
                              <td className="p-2.5 text-right font-mono text-slate-600 dark:text-slate-300">
                                {currency}
                                {Number(it.unit_price || 0).toLocaleString()}
                              </td>
                              <td className="p-2.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                                {currency}
                                {Number(it.total_price || 0).toLocaleString()}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td
                              colSpan={4}
                              className="text-center py-4 text-slate-400"
                            >
                              Tidak ada rincian item.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Summary Box */}
                <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Subtotal</span>
                    <span className="font-mono font-semibold">
                      {currency}
                      {Number(
                        trxDetail.summary?.subtotal ||
                          trxDetail.sale?.total_amount ||
                          0,
                      ).toLocaleString()}
                    </span>
                  </div>
                  {Number(trxDetail.summary?.dpp_discount || 0) > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span>Diskon</span>
                      <span className="font-mono font-semibold">
                        -{currency}
                        {Number(
                          trxDetail.summary?.dpp_discount,
                        ).toLocaleString()}
                      </span>
                    </div>
                  )}
                  {Number(trxDetail.summary?.tax || 0) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>
                        PPN (
                        {Number(
                          trxDetail.summary?.tax_rate ||
                            trxDetail.sale?.tax_percent ||
                            11,
                        )}
                        %)
                      </span>
                      <span className="font-mono font-semibold">
                        +{currency}
                        {Number(trxDetail.summary?.tax).toLocaleString()}
                      </span>
                    </div>
                  )}
                  {Number(trxDetail.summary?.rounding_difference || 0) !==
                    0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Pembulatan</span>
                      <span className="font-mono font-semibold">
                        {Number(trxDetail.summary?.rounding_difference) > 0
                          ? "+"
                          : ""}
                        {currency}
                        {Number(
                          trxDetail.summary?.rounding_difference,
                        ).toLocaleString()}
                      </span>
                    </div>
                  )}
                  <div className="pt-1.5 border-t border-slate-200 dark:border-slate-700 flex justify-between font-bold text-slate-900 dark:text-slate-100 text-sm">
                    <span>Grand Total</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      {currency}
                      {Number(
                        trxDetail.summary?.grand_total ||
                          trxDetail.sale?.total_amount ||
                          0,
                      ).toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* Payments */}
                {trxDetail.sale?.payments &&
                  trxDetail.sale.payments.length > 0 && (
                    <div className="p-3 bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 rounded-xl space-y-1">
                      <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 uppercase">
                        Metode Pembayaran
                      </span>
                      {trxDetail.sale.payments.map((p, pIdx) => (
                        <div
                          key={p.id || pIdx}
                          className="flex justify-between font-mono text-emerald-900 dark:text-emerald-200 text-xs"
                        >
                          <span>
                            {p.payment_method_name ||
                              p.payment_method?.toUpperCase()}
                          </span>
                          <span className="font-bold">
                            {currency}
                            {Number(p.amount || 0).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            ) : (
              <div className="py-8 text-center text-slate-400">
                Gagal memuat rincian transaksi.
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
              <button
                onClick={() => {
                  setSelectedTrxCode(null);
                  setTrxDetail(null);
                }}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-xl cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Struk Invoice Resmi ERP (GET /pos-sales/:trx_code/invoice) */}
      {showInvoiceModal && selectedTrxCode && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <Receipt className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
                    Struk resmi:{" "}
                    <span className="font-mono text-emerald-600">
                      {selectedTrxCode}
                    </span>
                  </h3>
                  <p className="text-[10px] text-slate-400 font-mono">
                    Endpoint: GET /pos-sales/{selectedTrxCode}/invoice
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowInvoiceModal(false);
                  setSelectedTrxCode(null);
                  setInvoiceData(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            {isLoadingInvoice ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2">
                <RefreshCw className="w-6 h-6 animate-spin text-emerald-600" />
                <span className="text-xs text-slate-500">
                  Memuat struk resmi…
                </span>
              </div>
            ) : invoiceData ? (
              <div className="space-y-3 text-xs bg-slate-50 dark:bg-slate-900/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700 font-mono">
                <div className="text-center pb-2 border-b border-dashed border-slate-300 dark:border-slate-700">
                  <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    {invoiceData.outlet || "SakuPOS - Retail"}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    INVOICE PENJUALAN RESMI
                  </div>
                </div>

                <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <div className="flex justify-between">
                    <span>No. Invoice:</span>
                    <span className="font-bold">{selectedTrxCode}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Tanggal:</span>
                    <span>
                      {new Date(invoiceData.created_at || "").toLocaleString(
                        "id-ID",
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Metode:</span>
                    <span className="uppercase font-semibold">
                      {invoiceData.payment_method ||
                        (() => {
                          const matching = salesList.find(
                            (s) =>
                              s.invoiceNumber === selectedTrxCode ||
                              s.id === selectedTrxCode,
                          );
                          if (!matching) return "BELUM DIKETAHUI";
                          if (
                            matching.paymentMode === "QRIS" ||
                            matching.paymentMode === "UPI"
                          )
                            return "QRIS";
                          if (matching.paymentMode === "Card")
                            return "EDC DEBIT";
                          if (matching.paymentMode === "Credit")
                            return "EDC KREDIT";
                          return matching.paymentMode;
                        })()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Status:</span>
                    <span className="uppercase font-bold text-emerald-600">
                      {invoiceData.status || "PAID"}
                    </span>
                  </div>
                </div>

                <div className="pt-2 border-t border-dashed border-slate-300 dark:border-slate-700 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    Daftar Item:
                  </div>
                  {(invoiceData.items || []).map((it, idx) => (
                    <div key={idx} className="flex justify-between text-[11px]">
                      <span>
                        {it.qty}x{" "}
                        {it.product_name ||
                          `Produk #${it.product_id?.slice(0, 8)}`}
                      </span>
                      <span className="font-bold">
                        {currency}
                        {Number(it.total_price || 0).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-slate-300 dark:border-slate-700 flex justify-between font-bold text-sm text-slate-900 dark:text-slate-100">
                  <span>TOTAL:</span>
                  <span className="text-emerald-600">
                    {currency}
                    {Number(invoiceData.total || 0).toLocaleString()}
                  </span>
                </div>
              </div>
            ) : (
              <div className="py-8 text-center text-slate-400">
                Gagal memuat invoice.
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  setShowInvoiceModal(false);
                  setSelectedTrxCode(null);
                  setInvoiceData(null);
                }}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-xl cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {refundSale && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 max-w-md w-full p-5 shadow-xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Refund — PIN Supervisor
            </h3>
            <p className="text-xs text-slate-500">
              Invoice:{" "}
              <span className="font-mono font-semibold">
                {refundSale.invoiceNumber}
              </span>
            </p>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                PIN Supervisor
              </label>
              <input
                type="password"
                inputMode="numeric"
                value={refundPin}
                onChange={(e) => {
                  setRefundPin(e.target.value);
                  if (refundError) setRefundError(null);
                }}
                className={`w-full px-3 py-2 rounded-xl border text-sm font-mono ${
                  refundError
                    ? "border-rose-500 ring-1 ring-rose-500/30"
                    : "border-slate-300 dark:border-slate-600"
                }`}
                placeholder="Masukkan PIN SPV"
              />
              {refundError && (
                <p
                  className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400"
                  role="alert"
                >
                  {refundError}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRefundSale(null);
                  setRefundPin("");
                  setRefundError(null);
                }}
                className="px-4 py-2 text-xs font-semibold rounded-xl text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={refundSubmitting}
                onClick={() => void handleConfirmRefund()}
                className="px-4 py-2 text-xs font-bold rounded-xl bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
              >
                {refundSubmitting ? "Memproses…" : "Konfirmasi Refund"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
