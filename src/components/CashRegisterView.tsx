import React, { useState, useEffect, useCallback } from "react";
import { sqliteDB } from "../db/sqliteStorage";
import {
  ShiftApiService,
  ActiveCashierShiftData,
  formatCashierShiftDisplayCode,
} from "../services/shiftApi.service";
import { formatCurrencyId } from "../utils/formatNumberId";
import { DashboardApiService } from "../services/dashboardApi.service";
import { OutletApiService } from "../services/outletApi.service";
import { CashRegisterShift, CashTransaction } from "../types";
import {
  DollarSign,
  Lock,
  Unlock,
  ArrowUpRight,
  ArrowDownLeft,
  ShieldAlert,
  Receipt,
  FileText,
  Clock,
  PlusCircle,
  Calculator,
  ShoppingBag,
  CreditCard,
  Printer,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Cloud,
  Database,
} from "lucide-react";
import { EodClosingModal, type EodShiftSalesSummary } from "./EodClosingModal";
import { generateShiftReportHTML } from "../utils/shiftZReportHtml.util";
import {
  buildShiftReportPreview,
  type ErpShiftSalesSnapshot,
  type ShiftReportPreview,
} from "../utils/shiftReportMerge.util";

export const CashRegisterView: React.FC = () => {
  const [currentShift, setCurrentShift] = useState<
    CashRegisterShift | undefined
  >(sqliteDB.getCurrentCashShift());
  const [shiftsHistory, setShiftsHistory] = useState<CashRegisterShift[]>(
    sqliteDB.getCashShifts(),
  );
  const [transactions, setTransactions] = useState<CashTransaction[]>(
    sqliteDB.getCashTransactions(),
  );

  // ERP Shift State
  const [erpActiveShift, setErpActiveShift] =
    useState<ActiveCashierShiftData | null>(null);
  const [erpShiftsHistory, setErpShiftsHistory] = useState<
    ActiveCashierShiftData[]
  >([]);
  const [isLoadingErpShift, setIsLoadingErpShift] = useState<boolean>(false);
  const [historyTab, setHistoryTab] = useState<"erp" | "local">("erp");

  // ERP Live Sales State
  const [erpSalesData, setErpSalesData] = useState<{
    cashSales: number;
    qrisSales: number;
    cardSales: number;
    coinSales: number;
    otherSales: number;
    totalSales: number;
    totalTransactions: number;
    isLive: boolean;
  } | null>(null);
  const [isLoadingErpSales, setIsLoadingErpSales] = useState<boolean>(false);

  // Modal forms
  const [showOpenModal, setShowOpenModal] = useState(false);
  const [showEodModal, setShowEodModal] = useState(false);
  const [eodShiftSnapshot, setEodShiftSnapshot] = useState<
    CashRegisterShift | undefined
  >();
  const [eodPreviewFrozen, setEodPreviewFrozen] =
    useState<ShiftReportPreview | null>(null);
  const [isOpeningEod, setIsOpeningEod] = useState(false);
  const [showTxnModal, setShowTxnModal] = useState(false);

  // Form inputs
  const [openingFloat, setOpeningFloat] = useState(2000);
  const [shiftNotes, setShiftNotes] = useState("");

  const [txnType, setTxnType] = useState<"CashIn" | "CashOut" | "SafeDeposit">(
    "CashIn",
  );
  const [txnAmount, setTxnAmount] = useState<number | "">("");
  const [txnReason, setTxnReason] = useState("");

  // Print & notification state
  const [printNotice, setPrintNotice] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);

  const refreshData = () => {
    setCurrentShift(sqliteDB.getCurrentCashShift());
    setShiftsHistory(sqliteDB.getCashShifts());
    setTransactions(sqliteDB.getCashTransactions());
  };

  /**
   * Mengambil status shift aktif (GET /cashier-shifts/active) & riwayat (GET /cashier-shifts/cashier/:cashierId) dari ERP,
   * serta menyinkronkan data penjualan resmi dari API ERP (GET /pos-sales & GET /report/pos/daily-cashier)
   */
  const syncErpShiftData =
    useCallback(async (): Promise<ErpShiftSalesSnapshot | null> => {
      setIsLoadingErpShift(true);
      setIsLoadingErpSales(true);
      let latestErpSales: ErpShiftSalesSnapshot | null = null;
      try {
        const activeOutlet = OutletApiService.getActiveOutlet();
        const outletId = activeOutlet?.id || sqliteDB.getActiveBranch()?.id;
        let cashierId = "";

        try {
          const userStr = localStorage.getItem("eal_auth_user");
          if (userStr) {
            cashierId = JSON.parse(userStr)?.id || "";
          }
        } catch (_) {}

        if (!cashierId) {
          cashierId = sqliteDB.getCurrentUser()?.id || "";
        }

        // 1. GET /cashier-shifts/active (dengan fallback GET /cashier-shifts/open/:cashierId)
        const active = await ShiftApiService.fetchActiveCashierShift(
          outletId,
          cashierId,
        );
        setErpActiveShift(active);

        // Sinkronkan data shift aktif ke SQLite lokal jika ada perbedaan id atau opening balance
        if (active) {
          sqliteDB.syncShiftFromErp({
            id: active.id,
            startTime: active.shift_open_time,
            openingCash: active.opening_balance,
            notes: active.opening_notes || "Synced from ERP",
          });
          refreshData();
        }

        // 2. Ambil data penjualan tunai & non-tunai resmi dari API ERP (GET /pos-sales & GET /report/pos/daily-cashier)
        try {
          let salesRes = await DashboardApiService.fetchTodayPaidSales(
            undefined,
            {
              outlet_id: outletId,
              cashier_shift_id: active?.id,
            },
          );

          if (salesRes.todayCount === 0 && active?.shift_open_time) {
            const broadRes = await DashboardApiService.fetchTodayPaidSales(
              undefined,
              {
                outlet_id: outletId,
              },
            );
            const shiftStartMs = Date.parse(active.shift_open_time);
            if (broadRes.todayCount > 0 && !Number.isNaN(shiftStartMs)) {
              const windowSales = broadRes.sales.filter((s) => {
                const saleMs = Date.parse(s.sale_date || s.created_at || "");
                return !Number.isNaN(saleMs) && saleMs >= shiftStartMs;
              });
              if (windowSales.length > 0) {
                let todayRevenue = 0;
                let todayCash = 0;
                let todayQris = 0;
                let todayCard = 0;
                let todayOther = 0;
                for (const sale of windowSales) {
                  const totalAmt = Number(
                    sale.total_amount || sale.amount_paid || 0,
                  );
                  todayRevenue += totalAmt;
                  const payments = Array.isArray(sale.payments)
                    ? sale.payments
                    : [];
                  if (payments.length > 0) {
                    for (const p of payments) {
                      const method = (
                        p.payment_method ||
                        p.payment_method_name ||
                        ""
                      ).toLowerCase();
                      const pAmount = Number(p.payment_amount || p.amount || 0);
                      if (method.includes("cash") || method === "tunai")
                        todayCash += pAmount;
                      else if (method.includes("qris") || method.includes("qr"))
                        todayQris += pAmount;
                      else if (
                        method.includes("card") ||
                        method.includes("edc")
                      )
                        todayCard += pAmount;
                      else todayOther += pAmount;
                    }
                  } else {
                    todayOther += totalAmt;
                  }
                }
                salesRes = {
                  ...broadRes,
                  sales: windowSales,
                  todayCount: windowSales.length,
                  todayRevenue,
                  paymentBreakdown: {
                    cash: todayCash,
                    coinRupiah: 0,
                    coinAmount: 0,
                    qris: todayQris,
                    card: todayCard,
                    other: todayOther,
                  },
                };
              }
            }
          }

          const cashSales = salesRes.paymentBreakdown.cash;

          latestErpSales = {
            cashSales,
            qrisSales: salesRes.paymentBreakdown.qris,
            cardSales: salesRes.paymentBreakdown.card,
            coinSales: salesRes.paymentBreakdown.coinRupiah,
            otherSales: salesRes.paymentBreakdown.other,
            totalSales: salesRes.todayRevenue,
            totalTransactions: salesRes.todayCount,
          };
          setErpSalesData({
            ...latestErpSales,
            isLive: true,
          });
        } catch (salesErr) {
          console.warn(
            "[CashRegisterView] Gagal mengambil sales live ERP:",
            salesErr,
          );
        }

        // 3. GET /cashier-shifts/cashier/:cashierId
        if (cashierId) {
          const historyRes = await ShiftApiService.fetchShiftsByCashier(
            cashierId,
            1,
            30,
            outletId,
          );
          if (Array.isArray(historyRes?.data)) {
            setErpShiftsHistory(historyRes.data);
          }
        }
      } catch (err: any) {
        console.warn(
          "[CashRegisterView] Error syncing ERP shift data:",
          err?.message,
        );
      } finally {
        setIsLoadingErpShift(false);
        setIsLoadingErpSales(false);
      }
      return latestErpSales;
    }, []);

  useEffect(() => {
    syncErpShiftData();
  }, [syncErpShiftData]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onSalesUpdated = () => {
      refreshData();
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = null;
        void syncErpShiftData();
      }, 2000);
    };
    window.addEventListener("sales_updated", onSalesUpdated);
    return () => {
      window.removeEventListener("sales_updated", onSalesUpdated);
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [syncErpShiftData]);

  const shiftCalc = currentShift
    ? sqliteDB.getShiftExpectedCash(currentShift)
    : null;

  const isErpLive = Boolean(erpActiveShift);
  const reportOpeningCash = isErpLive
    ? Number(erpActiveShift!.opening_balance || shiftCalc?.openingCash || 0)
    : shiftCalc?.openingCash || 0;

  const liveShiftReport = currentShift
    ? buildShiftReportPreview(currentShift, {
        openingCash: reportOpeningCash,
        erpSales: erpSalesData,
      })
    : null;

  const activeOpeningCash =
    liveShiftReport?.drawerCalc.openingCash ?? reportOpeningCash;
  const activeCashSales = liveShiftReport?.drawerCalc.totalCashSales ?? 0;
  const activeCashIn =
    liveShiftReport?.drawerCalc.cashInTotal ?? shiftCalc?.cashInTotal ?? 0;
  const activeCashOut =
    liveShiftReport?.drawerCalc.cashOutTotal ?? shiftCalc?.cashOutTotal ?? 0;
  const activeSafeDeposit =
    liveShiftReport?.drawerCalc.safeDepositTotal ??
    shiftCalc?.safeDepositTotal ??
    0;
  const activeExpectedCash =
    liveShiftReport?.drawerCalc.expectedCash ?? reportOpeningCash;

  const emptyBreakdown = {
    cashSales: 0,
    upiSales: 0,
    cardSales: 0,
    creditSales: 0,
    otherSales: 0,
    totalSales: 0,
  };
  const activeNonCashBreakdown =
    liveShiftReport?.paymentBreakdown ?? emptyBreakdown;

  const eodSettings = sqliteDB.getSettings();
  const terminalLabel =
    (import.meta.env.VITE_TERMINAL_ID as string | undefined)?.trim() ||
    (import.meta.env.VITE_OUTLET_TRX_PREFIX as string | undefined)?.trim() ||
    "TERM-01";
  const eodCashierName =
    currentShift?.cashierName || sqliteDB.getCurrentUser()?.name || "Kasir";

  const buildReportPreviewForShift = (
    shift: CashRegisterShift,
    erpSales?: ErpShiftSalesSnapshot | null,
  ) =>
    buildShiftReportPreview(shift, {
      openingCash: isErpLive
        ? Number(
            erpActiveShift!.opening_balance ||
              sqliteDB.getShiftExpectedCash(shift).openingCash ||
              0,
          )
        : sqliteDB.getShiftExpectedCash(shift).openingCash,
      erpSales: erpSales ?? erpSalesData,
    });

  const eodPreview = eodPreviewFrozen ||
    (eodShiftSnapshot || currentShift
      ? buildReportPreviewForShift((eodShiftSnapshot || currentShift)!)
      : null) || {
      drawerCalc: {
        openingCash: activeOpeningCash,
        totalCashSales: activeCashSales,
        cashInTotal: activeCashIn,
        cashOutTotal: activeCashOut,
        safeDepositTotal: activeSafeDeposit,
        expectedCash: activeExpectedCash,
      },
      paymentBreakdown: activeNonCashBreakdown,
      salesSummary: {
        orderCount: 0,
        itemCount: 0,
        grossSales: 0,
        discount: 0,
        tax: 0,
        netSales: 0,
      },
      paymentTrx: { cash: 0, qris: 0, edc: 0, other: 0 },
    };

  const printShiftReport = async (
    shift: CashRegisterShift,
    erpSalesOverride?: ErpShiftSalesSnapshot | null,
  ): Promise<{ ok: boolean; message?: string }> => {
    setIsPrinting(true);
    setPrintNotice(null);
    try {
      const settings = sqliteDB.getSettings();
      const preview = buildReportPreviewForShift(shift, erpSalesOverride);
      const htmlContent = generateShiftReportHTML(
        shift,
        settings,
        preview.drawerCalc,
        preview.paymentBreakdown,
        preview.salesSummary,
        undefined,
        preview.paymentTrx,
      );

      if ((window as any).electronAPI?.printReceipt) {
        const result = await (window as any).electronAPI.printReceipt({
          htmlContent,
          silent: true,
          deviceName: settings.selectedPrinter || "",
        });
        if (result?.success) {
          const msg = `Struk Laporan Shift / EOD (${shift.id}) berhasil dicetak ke printer thermal!`;
          setPrintNotice({ type: "success", message: msg });
          return { ok: true, message: msg };
        }
        const errMsg =
          result?.message ||
          "Printer Thermal tidak terdeteksi atau sedang offline. Silakan periksa koneksi printer.";
        setPrintNotice({ type: "error", message: errMsg });
        return { ok: false, message: errMsg };
      }

      const printWindow = window.open("", "_blank", "width=450,height=650");
      if (printWindow) {
        printWindow.document.open();
        printWindow.document.write(htmlContent);
        printWindow.document.close();
        printWindow.onload = () => {
          setTimeout(() => {
            printWindow.focus();
            printWindow.print();
            setTimeout(() => {
              try {
                printWindow.close();
              } catch (_) {}
            }, 1000);
          }, 300);
        };
        return {
          ok: true,
          message: "Dialog cetak Z-Report terbuka di browser.",
        };
      }
      return {
        ok: false,
        message: "Popup browser diblokir — tidak dapat mencetak struk.",
      };
    } catch (err: any) {
      const errMsg = `Gagal mencetak struk: ${err?.message || "Terjadi kesalahan sistem."}`;
      setPrintNotice({ type: "error", message: errMsg });
      return { ok: false, message: errMsg };
    } finally {
      setIsPrinting(false);
    }
  };

  const executeCloseShift = async (
    closingBalance: number,
    notes: string,
  ): Promise<CashRegisterShift | undefined> => {
    const closedShift = sqliteDB.closeCashShift(closingBalance, notes);
    refreshData();

    try {
      const closedErp = await ShiftApiService.closeCashierShift({
        closing_balance: closingBalance,
        closing_notes: notes,
      });
      setErpActiveShift(null);
      setPrintNotice({
        type: "success",
        message: `Shift kasir berhasil ditutup di Server ERP (ID: ${closedErp.id.slice(0, 8)}...) & drawer lokal.`,
      });
      await syncErpShiftData();
    } catch (erpErr: any) {
      console.warn(
        "[CashRegisterView] Gagal menutup shift di server ERP:",
        erpErr?.message,
      );
      setPrintNotice({
        type: "error",
        message: `Shift lokal ditutup, tapi gagal tutup di server ERP: ${erpErr?.message || "Koneksi error"}`,
      });
    }

    return closedShift;
  };

  /**
   * Buka Shift Kasir (POST /cashier-shifts)
   */
  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    const balance = Number(openingFloat) || 0;
    const notes = shiftNotes.trim() || "Open Shift Cash Register";

    // 1. Simpan ke SQLite lokal
    sqliteDB.openCashShift(balance, notes);
    setShowOpenModal(false);
    setShiftNotes("");
    refreshData();

    // 2. Kirim ke API ERP: POST /cashier-shifts
    try {
      const activeOutletId = OutletApiService.requireTerminalOutletId(
        "buka shift dari kasir",
      );
      const activeOutletName =
        OutletApiService.getActiveOutlet()?.name ||
        sqliteDB.getActiveBranch()?.name ||
        "SakuPOS - Retail";

      let cashierId: string | undefined;
      try {
        const userStr = localStorage.getItem("eal_auth_user");
        if (userStr) {
          cashierId = JSON.parse(userStr)?.id;
        }
      } catch (_) {}

      const openedShift = await ShiftApiService.openCashierShift({
        outlet_id: activeOutletId,
        outlet_name: activeOutletName,
        cashier_id: cashierId,
        opening_balance: balance,
        notes,
      });

      setErpActiveShift(openedShift);
      setPrintNotice({
        type: "success",
        message: `Shift kasir berhasil dibuka di server ERP (ID: ${openedShift.id.slice(0, 8)}...) & database lokal.`,
      });
      await syncErpShiftData();
    } catch (erpErr: any) {
      console.warn(
        "[CashRegisterView] Gagal sinkron shift ke ERP (mode offline aktif):",
        erpErr?.message,
      );
      setPrintNotice({
        type: "error",
        message: `Shift lokal dibuka, namun gagal sinkron ke ERP: ${erpErr?.message || "Koneksi error"}`,
      });
    }
  };

  const handleAddTxn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!txnAmount || Number(txnAmount) <= 0 || !txnReason.trim()) return;
    sqliteDB.addCashTransaction(txnType, Number(txnAmount), txnReason);
    setShowTxnModal(false);
    setTxnAmount("");
    setTxnReason("");
    refreshData();
  };

  const currency = sqliteDB.getSettings().currencySymbol || "Rp";

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Print Notification Toast / Banner */}
      {printNotice && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center justify-between border shadow-xs animate-in fade-in duration-200 ${
            printNotice.type === "success"
              ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
              : "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2.5 font-medium">
            {printNotice.type === "success" ? (
              <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span>{printNotice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setPrintNotice(null)}
            className="px-2.5 py-1 text-xs font-bold underline hover:opacity-80 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <DollarSign className="w-6 h-6 text-emerald-600" />
            Cash Register Drawer & Shift Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Track daily opening floats, cash sales, manual cash-in, payouts,
            safe drops, and shift reconciliation.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {currentShift ? (
            <>
              <button
                type="button"
                onClick={() => printShiftReport(currentShift)}
                disabled={isPrinting}
                className="px-3 py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 rounded-xl font-semibold text-xs transition flex items-center gap-1.5 cursor-pointer border border-slate-300/60 dark:border-slate-600/60"
                title="Cetak Ringkasan Shift Berjalan ke Printer Thermal (X-Report)"
              >
                <Printer className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                <span>{isPrinting ? "Mencetak..." : "Print X-Report"}</span>
              </button>
              <button
                onClick={() => setShowTxnModal(true)}
                className="px-3.5 py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 rounded-xl font-semibold text-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <PlusCircle className="w-4 h-4 text-emerald-600" />
                Add Cash In/Out
              </button>
              <button
                onClick={async () => {
                  if (!currentShift || isOpeningEod) return;
                  setIsOpeningEod(true);
                  try {
                    const freshErpSales = await syncErpShiftData();
                    const shiftAfterSync =
                      sqliteDB.getCurrentCashShift() || currentShift;
                    setEodShiftSnapshot(shiftAfterSync);
                    setEodPreviewFrozen(
                      buildReportPreviewForShift(shiftAfterSync, freshErpSales),
                    );
                    setShowEodModal(true);
                  } finally {
                    setIsOpeningEod(false);
                  }
                }}
                disabled={isOpeningEod}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-xl font-semibold text-xs shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                {isOpeningEod
                  ? "Memuat data shift…"
                  : "End Of Day / Tutup Shift"}
              </button>
            </>
          ) : (
            <button
              onClick={() => setShowOpenModal(true)}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs shadow-xs transition flex items-center gap-1.5 cursor-pointer"
            >
              <Unlock className="w-4 h-4" />
              Open Register Shift
            </button>
          )}
        </div>
      </div>

      {/* ERP Live Shift Status Card */}
      <div
        className={`p-4 rounded-2xl border transition shadow-xs ${
          erpActiveShift
            ? "bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60"
            : "bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60"
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`p-2.5 rounded-xl shrink-0 ${
                erpActiveShift
                  ? "bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300"
                  : "bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300"
              }`}
            >
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {erpActiveShift
                    ? "Shift Kasir Terdaftar di ERP Server (Aktif)"
                    : "Tidak Ada Shift Kasir Aktif di Server ERP"}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    erpActiveShift
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                      : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                  }`}
                >
                  {erpActiveShift
                    ? "STATUS ERP: OPEN"
                    : "STATUS ERP: BELUM DIBUKA"}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {erpActiveShift
                  ? `No. Shift: ${formatCashierShiftDisplayCode(erpActiveShift)} • Outlet: ${erpActiveShift.outlet_name || "SakuPOS - Retail"} • Dibuka: ${new Date(erpActiveShift.shift_open_time).toLocaleString("id-ID")} • Modal: Rp ${erpActiveShift.opening_balance.toLocaleString("id-ID")}`
                  : "Sesuai regulasi ERP & SOP POS, setiap kasir wajib membuka shift sebelum melakukan checkout transaksi resmi."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={syncErpShiftData}
              disabled={isLoadingErpShift}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold shadow-xs transition flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingErpShift ? "animate-spin text-emerald-600" : ""}`}
              />
              <span>
                {isLoadingErpShift ? "Memeriksa..." : "Cek Status ERP"}
              </span>
            </button>
            {!erpActiveShift && (
              <button
                type="button"
                onClick={() => setShowOpenModal(true)}
                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Buka Shift Sekarang</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Current Shift Summary Cards */}
      {currentShift || erpActiveShift ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {/* Opening Cash Float */}
          <div className="bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/40 p-4 rounded-2xl">
            <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium flex items-center justify-between">
              <span>Opening Float</span>
              {isErpLive && (
                <span className="text-[10px] bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 font-bold px-1.5 py-0.5 rounded-sm">
                  ERP
                </span>
              )}
            </div>
            <div className="text-xl font-bold text-emerald-900 dark:text-emerald-200 mt-1">
              {currency}
              {activeOpeningCash.toLocaleString()}
            </div>
            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {new Date(
                erpActiveShift?.shift_open_time ||
                  currentShift?.startTime ||
                  new Date(),
              ).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </div>
          </div>

          {/* Shift Cash Sales */}
          <div className="bg-teal-50/60 dark:bg-teal-950/20 border border-teal-200 dark:border-teal-800/40 p-4 rounded-2xl">
            <div className="text-xs text-teal-700 dark:text-teal-400 font-medium flex items-center justify-between">
              <span className="flex items-center gap-1">
                <ShoppingBag className="w-3.5 h-3.5" />
                Cash Sales
              </span>
              {isErpLive && (
                <span className="text-[10px] bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300 font-bold px-1.5 py-0.5 rounded-sm flex items-center gap-0.5">
                  <Cloud className="w-2.5 h-2.5" />
                  API
                </span>
              )}
            </div>
            <div className="text-xl font-bold text-teal-900 dark:text-teal-200 mt-1">
              +{currency}
              {activeCashSales.toLocaleString()}
            </div>
            <div className="text-[10px] text-teal-600 dark:text-teal-400 mt-1">
              {isErpLive ? "Penjualan tunai resmi API ERP" : "Shift cash sales"}
            </div>
          </div>

          {/* Cash Added */}
          <div className="bg-sky-50/60 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-800/40 p-4 rounded-2xl">
            <div className="text-xs text-sky-700 dark:text-sky-400 font-medium">
              Cash Added (In)
            </div>
            <div className="text-xl font-bold text-sky-900 dark:text-sky-200 mt-1">
              +{currency}
              {activeCashIn.toLocaleString()}
            </div>
            <div className="text-[10px] text-sky-600 dark:text-sky-400 mt-1 flex items-center gap-1">
              <ArrowUpRight className="w-3 h-3" />
              Float additions
            </div>
          </div>

          {/* Payouts */}
          <div className="bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 p-4 rounded-2xl">
            <div className="text-xs text-amber-700 dark:text-amber-400 font-medium">
              Cash Out
            </div>
            <div className="text-xl font-bold text-amber-900 dark:text-amber-200 mt-1">
              -{currency}
              {activeCashOut.toLocaleString()}
            </div>
            <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1">
              <ArrowDownLeft className="w-3 h-3" />
              Petty cash/Expenses
            </div>
          </div>

          {/* Safe Drops */}
          <div className="bg-purple-50/60 dark:bg-purple-950/20 border border-purple-200 dark:border-purple-800/40 p-4 rounded-2xl">
            <div className="text-xs text-purple-700 dark:text-purple-400 font-medium">
              Safe Drops
            </div>
            <div className="text-xl font-bold text-purple-900 dark:text-purple-200 mt-1">
              -{currency}
              {activeSafeDeposit.toLocaleString()}
            </div>
            <div className="text-[10px] text-purple-600 dark:text-purple-400 mt-1 flex items-center gap-1">
              <ShieldAlert className="w-3 h-3" />
              Locker drops
            </div>
          </div>

          {/* Expected Drawer Total */}
          <div className="bg-emerald-600 dark:bg-emerald-700 text-white p-4 rounded-2xl shadow-xs">
            <div className="text-xs text-emerald-100 font-medium flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Calculator className="w-3.5 h-3.5" />
                Expected Drawer
              </span>
              {isErpLive && (
                <span className="text-[10px] bg-emerald-500/80 text-white font-bold px-1.5 py-0.5 rounded-sm">
                  LIVE
                </span>
              )}
            </div>
            <div className="text-xl font-bold text-white mt-1">
              {currency}
              {activeExpectedCash.toLocaleString()}
            </div>
            <div className="text-[10px] text-emerald-200 mt-1">
              Live drawer balance
            </div>
          </div>
        </div>
      ) : (
        <div className="p-8 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 rounded-2xl text-center space-y-3">
          <ShieldAlert className="w-10 h-10 text-amber-600 mx-auto" />
          <h3 className="font-bold text-amber-900 dark:text-amber-200 text-base">
            No Register Shift Currently Open
          </h3>
          <p className="text-xs text-amber-700 dark:text-amber-300 max-w-md mx-auto">
            Opening a shift creates a clean audit trail for cash counts and
            handles cashier drawer balancing.
          </p>
          <button
            onClick={() => setShowOpenModal(true)}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-semibold text-xs shadow-xs transition inline-flex items-center gap-2 cursor-pointer"
          >
            <Unlock className="w-4 h-4" />
            Open New Register Shift
          </button>
        </div>
      )}

      {/* Recent Cash Drawer Transactions */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
            <Receipt className="w-4 h-4 text-emerald-600" />
            Cash Drawer Activity Log
          </h3>
          <span className="text-xs text-slate-500">
            {transactions.length} Records
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-100 dark:bg-slate-700/60 uppercase text-[10px] font-bold text-slate-500 dark:text-slate-400">
              <tr>
                <th className="p-3 rounded-l-xl">Time</th>
                <th className="p-3">Type</th>
                <th className="p-3">Amount</th>
                <th className="p-3">Reason / Description</th>
                <th className="p-3 rounded-r-xl">Cashier</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-slate-400">
                    No cash transactions logged in drawer today
                  </td>
                </tr>
              ) : (
                transactions.slice(0, 15).map((t) => (
                  <tr
                    key={t.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-700/30"
                  >
                    <td className="p-3 text-slate-500">
                      {new Date(t.timestamp).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="p-3 font-semibold">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          t.type === "CashIn"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : t.type === "CashOut"
                              ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                              : "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300"
                        }`}
                      >
                        {t.type}
                      </span>
                    </td>
                    <td className="p-3 font-bold text-slate-800 dark:text-slate-100">
                      {formatCurrencyId(t.amount, currency)}
                    </td>
                    <td className="p-3">{t.reason}</td>
                    <td className="p-3 text-slate-500">{t.cashierName}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shifts History */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700/80 pb-3">
          <div>
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-600" />
              Riwayat Shift Kasir (Shift History)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Sinkronisasi data shift kasir antara Server ERP Cloud & Drawer
              Lokal SQLite.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="bg-slate-100 dark:bg-slate-700/80 p-1 rounded-xl flex items-center gap-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setHistoryTab("erp")}
                className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${
                  historyTab === "erp"
                    ? "bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Server ERP</span>
                <span className="ml-1 px-1.5 py-0.2 bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 text-[10px] rounded-full font-bold">
                  {erpShiftsHistory.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setHistoryTab("local")}
                className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${
                  historyTab === "local"
                    ? "bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <Database className="w-3.5 h-3.5" />
                <span>Drawer Lokal (SQLite)</span>
                <span className="ml-1 px-1.5 py-0.2 bg-slate-200 dark:bg-slate-600 text-slate-700 dark:text-slate-300 text-[10px] rounded-full font-bold">
                  {shiftsHistory.length}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={syncErpShiftData}
              disabled={isLoadingErpShift}
              className="p-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-300 rounded-xl transition cursor-pointer"
              title="Refresh Riwayat Shift dari Server ERP"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingErpShift ? "animate-spin text-emerald-600" : ""}`}
              />
            </button>
          </div>
        </div>

        {historyTab === "erp" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
              <thead className="bg-slate-100 dark:bg-slate-700/60 uppercase text-[10px] font-bold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 rounded-l-xl">No. Shift</th>
                  <th className="p-3">Outlet</th>
                  <th className="p-3">Waktu Buka</th>
                  <th className="p-3">Waktu Tutup</th>
                  <th className="p-3">Modal Awal</th>
                  <th className="p-3">Saldo Tutup</th>
                  <th className="p-3">Catatan</th>
                  <th className="p-3 rounded-r-xl text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {erpShiftsHistory.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-400">
                      {isLoadingErpShift
                        ? "Memuat riwayat shift kasir dari ERP..."
                        : "Belum ada data riwayat shift di server ERP."}
                    </td>
                  </tr>
                ) : (
                  erpShiftsHistory.map((s) => (
                    <tr
                      key={s.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30"
                    >
                      <td
                        className="p-3 font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200"
                        title={s.id}
                      >
                        {formatCashierShiftDisplayCode(s)}
                      </td>
                      <td className="p-3 text-slate-700 dark:text-slate-300">
                        {s.outlet_name || "SakuPOS - Retail"}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-400">
                        {new Date(s.shift_open_time).toLocaleString("id-ID", {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-400">
                        {s.shift_close_time ? (
                          new Date(s.shift_close_time).toLocaleString("id-ID", {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        ) : (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold italic">
                            Sedang Berjalan
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-semibold text-slate-800 dark:text-slate-200">
                        {currency}
                        {Number(s.opening_balance || 0).toLocaleString("id-ID")}
                      </td>
                      <td className="p-3 font-bold text-slate-800 dark:text-slate-200">
                        {s.closing_balance !== null &&
                        s.closing_balance !== undefined
                          ? `${currency}${Number(s.closing_balance).toLocaleString("id-ID")}`
                          : "-"}
                      </td>
                      <td
                        className="p-3 text-slate-500 max-w-xs truncate"
                        title={s.closing_notes || s.opening_notes || ""}
                      >
                        {s.closing_notes || s.opening_notes || "-"}
                      </td>
                      <td className="p-3 text-center">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            s.status === "open" || !s.shift_close_time
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                              : "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300"
                          }`}
                        >
                          {s.status === "open" || !s.shift_close_time
                            ? "Open"
                            : "Closed"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
              <thead className="bg-slate-100 dark:bg-slate-700/60 uppercase text-[10px] font-bold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 rounded-l-xl">No. Shift</th>
                  <th className="p-3">Start Time</th>
                  <th className="p-3">End Time</th>
                  <th className="p-3">Opening Float</th>
                  <th className="p-3">Expected Cash</th>
                  <th className="p-3">Closing Count</th>
                  <th className="p-3">Difference</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 rounded-r-xl text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {shiftsHistory.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-slate-400">
                      Belum ada riwayat shift lokal tercatat di drawer SQLite.
                    </td>
                  </tr>
                ) : (
                  shiftsHistory.map((s) => (
                    <tr
                      key={s.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30"
                    >
                      <td
                        className="p-3 font-mono text-[11px] font-semibold"
                        title={s.id}
                      >
                        {formatCashierShiftDisplayCode({
                          id: s.id,
                          shift_open_time: s.startTime,
                        })}
                      </td>
                      <td className="p-3">
                        {new Date(s.startTime).toLocaleString([], {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="p-3">
                        {s.endTime
                          ? new Date(s.endTime).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "-"}
                      </td>
                      <td className="p-3 font-semibold">
                        {currency}
                        {s.openingCash.toLocaleString()}
                      </td>
                      <td className="p-3">
                        {s.expectedCash !== undefined
                          ? `${currency}${s.expectedCash.toLocaleString()}`
                          : "-"}
                      </td>
                      <td className="p-3 font-bold">
                        {s.closingCash !== undefined
                          ? `${currency}${s.closingCash.toLocaleString()}`
                          : "-"}
                      </td>
                      <td className="p-3">
                        {s.cashDifference !== undefined ? (
                          <span
                            className={`font-bold ${s.cashDifference === 0 ? "text-emerald-600" : s.cashDifference > 0 ? "text-sky-600" : "text-rose-600"}`}
                          >
                            {s.cashDifference >= 0
                              ? `+${currency}${s.cashDifference.toLocaleString()}`
                              : `-${currency}${Math.abs(s.cashDifference).toLocaleString()}`}
                          </span>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            s.status === "Open"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                              : "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300"
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => printShiftReport(s)}
                          disabled={isPrinting}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer border border-slate-200 dark:border-slate-600"
                          title="Cetak Ulang Struk EOD / Shift Report"
                        >
                          <Printer className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>Print</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Open Shift */}
      {showOpenModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleOpenShift}
            className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700"
          >
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Unlock className="w-5 h-5 text-emerald-600" />
              Open Cash Register Shift
            </h3>

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Shift kasir akan didaftarkan ke Server ERP (
              <span className="font-mono text-emerald-600 dark:text-emerald-400">
                POST /cashier-shifts
              </span>
              ) dan disinkronkan dengan drawer kasir lokal.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Opening Cash Float ({currency})
              </label>
              <input
                type="number"
                value={openingFloat}
                onChange={(e) => setOpeningFloat(Number(e.target.value))}
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-sm font-bold text-slate-800 dark:text-slate-100"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Shift Notes / Remarks
              </label>
              <textarea
                value={shiftNotes}
                onChange={(e) => setShiftNotes(e.target.value)}
                placeholder="Initial drawer cash setup notes..."
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100"
                rows={2}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowOpenModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-xs cursor-pointer"
              >
                Start Shift
              </button>
            </div>
          </form>
        </div>
      )}

      {showEodModal && eodShiftSnapshot && (
        <EodClosingModal
          isOpen={showEodModal}
          onClose={() => {
            setShowEodModal(false);
            setEodShiftSnapshot(undefined);
            setEodPreviewFrozen(null);
          }}
          onCompleted={() => {
            setShowEodModal(false);
            setEodShiftSnapshot(undefined);
            setEodPreviewFrozen(null);
            refreshData();
          }}
          shift={eodShiftSnapshot}
          terminalLabel={terminalLabel}
          cashierName={eodShiftSnapshot.cashierName || eodCashierName}
          salesSummary={eodPreview.salesSummary}
          paymentTrx={eodPreview.paymentTrx}
          paymentBreakdown={eodPreview.paymentBreakdown}
          drawerCalc={eodPreview.drawerCalc}
          settings={eodSettings}
          onCloseShift={executeCloseShift}
          onPrintZReport={printShiftReport}
        />
      )}

      {/* Modal: Cash In/Out */}
      {showTxnModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleAddTxn}
            className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700"
          >
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
              Record Cash Drawer Transaction
            </h3>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Transaction Type
              </label>
              <select
                value={txnType}
                onChange={(e) => setTxnType(e.target.value as any)}
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100 font-semibold"
              >
                <option value="CashIn">Cash In (Float Addition)</option>
                <option value="CashOut">Cash Out (Petty Cash Expense)</option>
                <option value="SafeDeposit">Safe Deposit Drop</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Amount ({currency})
              </label>
              <input
                type="number"
                value={txnAmount}
                onChange={(e) =>
                  setTxnAmount(e.target.value ? Number(e.target.value) : "")
                }
                placeholder="0"
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-sm font-bold text-slate-800 dark:text-slate-100"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Reason / Voucher Info
              </label>
              <input
                type="text"
                value={txnReason}
                onChange={(e) => setTxnReason(e.target.value)}
                placeholder="e.g. Milk delivery payment, Additional float change"
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100"
                required
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowTxnModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-xs cursor-pointer"
              >
                Save Transaction
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
