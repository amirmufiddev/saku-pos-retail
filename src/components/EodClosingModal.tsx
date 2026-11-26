import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  Receipt,
  Printer,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShoppingBag,
  CreditCard,
  QrCode,
  Banknote,
  Package,
} from "lucide-react";
import type { CashRegisterShift, ShopSettings } from "../types";
import {
  extractShiftReportBodyHtml,
  wrapShiftReportPreviewHtml,
  generateShiftReportHTML,
  type ShiftReportBreakdown,
  type ShiftReportCalc,
  type ShiftReportPaymentTrx,
  type ShiftReportSalesSummary,
} from "../utils/shiftZReportHtml.util";

export type EodShiftSalesSummary = ShiftReportSalesSummary & {
  itemCount: number;
};

export interface EodClosingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCompleted: (closedShift: CashRegisterShift) => void;
  shift: CashRegisterShift;
  terminalLabel: string;
  cashierName: string;
  salesSummary: EodShiftSalesSummary;
  paymentTrx: ShiftReportPaymentTrx;
  paymentBreakdown: ShiftReportBreakdown;
  drawerCalc: ShiftReportCalc;
  settings: ShopSettings;
  onCloseShift: (
    actualCash: number,
    notes: string,
  ) => Promise<CashRegisterShift | undefined>;
  onPrintZReport: (
    shift: CashRegisterShift,
  ) => Promise<{ ok: boolean; message?: string }>;
}

const formatRp = (num: number) =>
  `Rp ${Number(num || 0).toLocaleString("id-ID")}`;

export const EodClosingModal: React.FC<EodClosingModalProps> = ({
  isOpen,
  onClose,
  onCompleted,
  shift,
  terminalLabel,
  cashierName,
  salesSummary,
  paymentTrx,
  paymentBreakdown,
  drawerCalc,
  settings,
  onCloseShift,
  onPrintZReport,
}) => {
  const [actualCashInput, setActualCashInput] = useState("");
  const [notes, setNotes] = useState("");
  const [isClosing, setIsClosing] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [printNotice, setPrintNotice] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successReport, setSuccessReport] = useState<CashRegisterShift | null>(
    null,
  );

  const expectedCash = drawerCalc.expectedCash;
  const actualCash = Number(actualCashInput) || 0;
  const cashDifference = actualCash - expectedCash;

  useEffect(() => {
    if (!isOpen) return;
    setActualCashInput(String(expectedCash));
    setNotes("");
    setErrorMsg(null);
    setPrintError(null);
    setPrintNotice(null);
    setSuccessReport(null);
    setIsClosing(false);
    setIsPrinting(false);
  }, [isOpen, expectedCash, shift.id]);

  const previewShift = useMemo((): CashRegisterShift => {
    return {
      ...shift,
      closingCash: actualCash,
      expectedCash,
      cashDifference,
      endTime: shift.endTime || new Date().toISOString(),
      status: successReport ? "Closed" : shift.status,
      notes: notes.trim() || shift.notes,
    };
  }, [shift, actualCash, expectedCash, cashDifference, notes, successReport]);

  const previewCalc = useMemo(
    (): ShiftReportCalc => ({
      ...drawerCalc,
      expectedCash,
    }),
    [drawerCalc, expectedCash],
  );

  const receiptPreviewBodyHtml = useMemo(() => {
    const full = generateShiftReportHTML(
      previewShift,
      settings,
      previewCalc,
      paymentBreakdown,
      salesSummary,
      { terminalId: terminalLabel },
      paymentTrx,
    );
    return wrapShiftReportPreviewHtml(extractShiftReportBodyHtml(full));
  }, [
    previewShift,
    settings,
    previewCalc,
    paymentBreakdown,
    salesSummary,
    paymentTrx,
    terminalLabel,
  ]);

  const handlePrint = async (closedShift: CashRegisterShift) => {
    setIsPrinting(true);
    setPrintError(null);
    setPrintNotice(null);
    try {
      const res = await onPrintZReport(closedShift);
      if (res.ok) {
        setPrintNotice("Struk Z-Report berhasil dicetak ke printer thermal.");
      } else {
        setPrintError(
          res.message || "Gagal mengirim Z-Report ke printer struk.",
        );
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat mencetak struk Z-Report.";
      setPrintError(message);
    } finally {
      setIsPrinting(false);
    }
  };

  const handleCloseShift = async () => {
    setIsClosing(true);
    setErrorMsg(null);
    setPrintError(null);
    setPrintNotice(null);

    try {
      const closed = await onCloseShift(
        actualCash,
        notes.trim() || "Tutup Shift Cash Register POS",
      );
      if (!closed) {
        setErrorMsg("Gagal menutup shift di database lokal.");
        return;
      }
      setSuccessReport(closed);
      await handlePrint(closed);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Gagal melakukan closing shift.";
      setErrorMsg(message);
    } finally {
      setIsClosing(false);
    }
  };

  const handleDismiss = () => {
    if (successReport) {
      onCompleted(successReport);
    } else {
      onClose();
    }
  };

  if (!isOpen) return null;

  const openedAt = new Date(shift.startTime);
  const hasAnyPayment =
    paymentBreakdown.cashSales > 0 ||
    paymentBreakdown.upiSales > 0 ||
    paymentBreakdown.cardSales > 0 ||
    paymentBreakdown.creditSales > 0 ||
    paymentBreakdown.otherSales > 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 pos-mini:p-2 pos-mini:items-stretch">
      <div className="bg-white dark:bg-slate-800 rounded-3xl pos-mini:rounded-2xl w-full max-w-xl pos-mini:max-w-none shadow-2xl overflow-hidden flex flex-col border border-slate-200 dark:border-slate-700 animate-in fade-in zoom-in-95 duration-150 max-h-[92vh] pos-mini:max-h-[96vh] pos-mini:min-h-0 pos-mini:flex-1">
        <div className="p-5 pos-mini:p-3 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-700 flex items-start justify-between gap-2 shrink-0">
          <div className="flex items-start gap-2.5 pos-mini:gap-2 min-w-0 flex-1">
            <div className="w-9 h-9 pos-mini:w-8 pos-mini:h-8 rounded-xl bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center text-amber-800 dark:text-amber-200 shrink-0">
              <Receipt className="w-5 h-5 pos-mini:w-4 pos-mini:h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base pos-mini:text-sm font-bold text-slate-900 dark:text-slate-100 leading-tight">
                <span className="pos-mini:hidden">
                  End Of Day Closing (Z-Report)
                </span>
                <span className="hidden pos-mini:inline">
                  EOD Closing (Z-Report)
                </span>
              </h2>
              <div className="text-xs pos-mini:text-[10px] text-slate-500 dark:text-slate-400 font-medium leading-snug">
                <span className="pos-mini:block truncate">
                  Terminal {terminalLabel}
                </span>
                <span className="pos-mini:block truncate">
                  Kasir:{" "}
                  <span className="text-slate-800 dark:text-slate-200 font-semibold">
                    {cashierName}
                  </span>
                </span>
                <span className="pos-wide:inline pos-mini:hidden">
                  Terminal {terminalLabel} • Kasir:{" "}
                  <span className="text-slate-800 dark:text-slate-200 font-semibold">
                    {cashierName}
                  </span>
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            className="w-8 h-8 shrink-0 rounded-full bg-slate-200/80 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 flex items-center justify-center text-slate-600 dark:text-slate-300 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-6 pos-mini:p-3 space-y-5 pos-mini:space-y-3 bg-white dark:bg-slate-800">
          {successReport ? (
            <div className="py-8 pos-mini:py-4 flex flex-col items-center text-center">
              <CheckCircle2 className="w-[54px] h-[54px] pos-mini:w-10 pos-mini:h-10 text-emerald-700 dark:text-emerald-400 mb-3 pos-mini:mb-2" />
              <h3 className="text-lg pos-mini:text-base font-bold text-slate-900 dark:text-slate-100">
                Closing Shift & Z-Report Selesai!
              </h3>
              <p className="text-xs pos-mini:text-[10px] text-slate-500 dark:text-slate-400 mt-1 max-w-xs px-1">
                Shift ditutup di drawer lokal dan disinkronkan ke ERP. Struk
                Z-Report dikirim ke printer thermal (jika tersedia).
              </p>
              <div className="mt-4 text-xs font-mono font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800">
                Shift ID: {successReport.id}
              </div>

              {printNotice && (
                <div className="mt-3 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-semibold max-w-sm">
                  {printNotice}
                </div>
              )}
              {printError && (
                <div className="mt-3 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold max-w-sm">
                  {printError}
                </div>
              )}

              <div className="mt-6 pos-mini:mt-4 flex flex-col pos-mini:flex-col items-stretch gap-3 w-full max-w-xs pos-mini:max-w-none">
                <button
                  type="button"
                  onClick={() => successReport && handlePrint(successReport)}
                  disabled={isPrinting}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 disabled:opacity-40 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 border border-slate-300 dark:border-slate-600 transition cursor-pointer"
                >
                  <Printer size={15} />
                  <span>{isPrinting ? "Mencetak..." : "Cetak Ulang"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCompleted(successReport)}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md transition cursor-pointer"
                >
                  <CheckCircle2 size={15} />
                  <span>Selesai & Keluar</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="p-3 pos-mini:p-2.5 bg-slate-50 dark:bg-slate-900/60 rounded-2xl pos-mini:rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col pos-mini:gap-2 pos-wide:flex-row pos-wide:items-center pos-wide:justify-between text-xs pos-mini:text-[10px]">
                <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                  <Clock
                    size={15}
                    className="text-amber-700 dark:text-amber-500 shrink-0 pos-mini:w-3.5 pos-mini:h-3.5"
                  />
                  <span>Buka Shift:</span>
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    {openedAt.toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                  <span>Tutup Shift:</span>
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    {new Date().toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              </div>

              <div>
                <h4 className="text-xs pos-mini:text-[10px] font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider mb-2.5 pos-mini:mb-2">
                  1. Ringkasan Penjualan
                </h4>
                <div className="grid grid-cols-2 gap-3 pos-mini:gap-2">
                  <div className="p-3.5 pos-mini:p-2.5 bg-slate-50 dark:bg-slate-900/60 rounded-2xl pos-mini:rounded-xl border border-slate-200 dark:border-slate-700">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 text-xs pos-mini:text-[10px] font-medium">
                      <ShoppingBag
                        size={14}
                        className="text-amber-700 dark:text-amber-500 shrink-0 pos-mini:w-3.5 pos-mini:h-3.5"
                      />
                      <span className="truncate">Total Pesanan</span>
                    </div>
                    <div className="text-xl pos-mini:text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
                      {salesSummary.orderCount}{" "}
                      <span className="text-xs font-medium text-slate-500">
                        order
                      </span>
                    </div>
                  </div>
                  <div className="p-3.5 pos-mini:p-2.5 bg-slate-50 dark:bg-slate-900/60 rounded-2xl pos-mini:rounded-xl border border-slate-200 dark:border-slate-700">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 text-xs pos-mini:text-[10px] font-medium">
                      <Package
                        size={14}
                        className="text-amber-700 dark:text-amber-500 shrink-0 pos-mini:w-3.5 pos-mini:h-3.5"
                      />
                      <span className="truncate">Total Item Terjual</span>
                    </div>
                    <div className="text-xl pos-mini:text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
                      {salesSummary.itemCount}{" "}
                      <span className="text-xs font-medium text-slate-500">
                        pcs
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pos-mini:mt-2 p-4 pos-mini:p-3 bg-slate-50 dark:bg-slate-900/60 rounded-2xl pos-mini:rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs pos-mini:text-[10px]">
                  <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
                    <span className="shrink-0">Penjualan Bruto</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200 text-right break-all">
                      {formatRp(salesSummary.grossSales)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
                    <span className="shrink-0">Diskon Promosi</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200 text-right">
                      {formatRp(salesSummary.discount)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
                    <span className="shrink-0">
                      PPN ({settings.defaultTaxPercent || 11}%)
                    </span>
                    <span className="font-bold text-slate-800 dark:text-slate-200 text-right">
                      {formatRp(salesSummary.tax)}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-600 flex flex-col pos-mini:gap-1 pos-wide:flex-row pos-wide:justify-between pos-wide:items-center text-sm pos-mini:text-xs font-bold text-slate-900 dark:text-slate-100">
                    <span>Total Penjualan Bersih (Net)</span>
                    <span className="text-emerald-800 dark:text-emerald-400 text-base pos-mini:text-sm text-right">
                      {formatRp(salesSummary.netSales)}
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs pos-mini:text-[10px] font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider mb-2.5 pos-mini:mb-2">
                  2. Rincian Metode Pembayaran
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 pos-mini:grid-cols-1 gap-2.5 pos-mini:gap-2">
                  {paymentBreakdown.cashSales > 0 && (
                    <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                      <div className="flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold">
                        <Banknote size={14} />
                        <span>Tunai (Cash)</span>
                      </div>
                      <div className="text-sm font-bold text-emerald-950 dark:text-emerald-100 mt-1">
                        {formatRp(paymentBreakdown.cashSales)}
                      </div>
                    </div>
                  )}
                  {paymentBreakdown.upiSales > 0 && (
                    <div className="p-3 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
                      <div className="flex items-center gap-1.5 text-blue-800 dark:text-blue-300 text-[11px] font-bold">
                        <QrCode size={14} />
                        <span>QRIS</span>
                      </div>
                      <div className="text-sm font-bold text-blue-950 dark:text-blue-100 mt-1">
                        {formatRp(paymentBreakdown.upiSales)}
                      </div>
                    </div>
                  )}
                  {(paymentBreakdown.cardSales > 0 ||
                    paymentBreakdown.creditSales > 0) && (
                    <div className="p-3 rounded-2xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800">
                      <div className="flex items-center gap-1.5 text-purple-800 dark:text-purple-300 text-[11px] font-bold">
                        <CreditCard size={14} />
                        <span>EDC / Kartu</span>
                      </div>
                      <div className="text-sm font-bold text-purple-950 dark:text-purple-100 mt-1">
                        {formatRp(
                          paymentBreakdown.cardSales +
                            paymentBreakdown.creditSales,
                        )}
                      </div>
                    </div>
                  )}
                  {paymentBreakdown.otherSales > 0 && (
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700">
                      <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                        Store Coin / Lainnya
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1">
                        {formatRp(paymentBreakdown.otherSales)}
                      </div>
                    </div>
                  )}
                  {!hasAnyPayment && (
                    <div className="col-span-2 text-xs text-slate-400 p-3 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 text-center">
                      Belum ada transaksi pembayaran pada shift ini.
                    </div>
                  )}
                </div>
              </div>

              <div>
                <h4 className="text-xs pos-mini:text-[10px] font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider mb-2.5 pos-mini:mb-2">
                  3. Rekonsiliasi Kas Laci (Cash Drawer)
                </h4>
                <div className="p-4 pos-mini:p-3 bg-amber-50/60 dark:bg-amber-950/20 rounded-2xl pos-mini:rounded-xl border border-amber-200 dark:border-amber-800/60 space-y-3 pos-mini:space-y-2">
                  <div className="flex justify-between gap-2 text-xs pos-mini:text-[10px] text-slate-700 dark:text-slate-300">
                    <span>Kas Awal (Starting Cash Float):</span>
                    <span className="text-right font-bold shrink-0">
                      {formatRp(drawerCalc.openingCash)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 text-xs pos-mini:text-[10px] text-slate-700 dark:text-slate-300">
                    <span className="min-w-0">Penjualan Tunai Shift Ini:</span>
                    <span className="font-bold text-emerald-800 dark:text-emerald-400">
                      +{formatRp(drawerCalc.totalCashSales)}
                    </span>
                  </div>
                  {(drawerCalc.cashInTotal > 0 ||
                    drawerCalc.cashOutTotal > 0 ||
                    drawerCalc.safeDepositTotal > 0) && (
                    <>
                      {drawerCalc.cashInTotal > 0 && (
                        <div className="flex justify-between text-xs text-slate-700 dark:text-slate-300">
                          <span>Kas Masuk (Cash In):</span>
                          <span className="font-bold">
                            +{formatRp(drawerCalc.cashInTotal)}
                          </span>
                        </div>
                      )}
                      {drawerCalc.cashOutTotal > 0 && (
                        <div className="flex justify-between text-xs text-slate-700 dark:text-slate-300">
                          <span>Kas Keluar (Cash Out):</span>
                          <span className="font-bold">
                            -{formatRp(drawerCalc.cashOutTotal)}
                          </span>
                        </div>
                      )}
                      {drawerCalc.safeDepositTotal > 0 && (
                        <div className="flex justify-between text-xs text-slate-700 dark:text-slate-300">
                          <span>Setoran Brankas:</span>
                          <span className="font-bold">
                            -{formatRp(drawerCalc.safeDepositTotal)}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                  <div className="pt-2 border-t border-amber-200/80 dark:border-amber-800/60 flex justify-between text-xs font-bold text-slate-900 dark:text-slate-100">
                    <span>Estimasi Uang Kas di Laci:</span>
                    <span className="text-amber-900 dark:text-amber-300 text-sm">
                      {formatRp(expectedCash)}
                    </span>
                  </div>

                  <div className="mt-3 pt-3 border-t border-amber-200/80 dark:border-amber-800/60">
                    <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                      Hitung Fisik Uang di Laci (Actual Cash):
                    </label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                        Rp
                      </span>
                      <input
                        type="number"
                        value={actualCashInput}
                        onChange={(e) => setActualCashInput(e.target.value)}
                        placeholder="0"
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500 text-sm"
                      />
                    </div>
                    <div className="flex gap-2 mt-2">
                      <button
                        type="button"
                        onClick={() => setActualCashInput(String(expectedCash))}
                        className="px-2.5 py-1 pos-mini:py-0.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-[11px] pos-mini:text-[10px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-950/40 transition cursor-pointer max-w-full truncate"
                        title={`Pas / Sesuai (${formatRp(expectedCash)})`}
                      >
                        <span className="pos-mini:hidden">
                          Pas / Sesuai ({formatRp(expectedCash)})
                        </span>
                        <span className="hidden pos-mini:inline">
                          Pas / Sesuai
                        </span>
                      </button>
                    </div>
                    <div className="mt-3 pos-mini:mt-2 flex flex-col pos-mini:items-stretch pos-mini:gap-2 pos-wide:flex-row pos-wide:items-center pos-wide:justify-between p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      <span className="text-xs pos-mini:text-[10px] font-medium text-slate-600 dark:text-slate-400">
                        Selisih Kas:
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg font-bold text-xs pos-mini:text-[10px] text-center pos-mini:w-full ${
                          cashDifference === 0
                            ? "bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300"
                            : cashDifference > 0
                              ? "bg-blue-100 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300"
                              : "bg-red-100 dark:bg-red-950/50 text-red-800 dark:text-red-300"
                        }`}
                      >
                        {cashDifference === 0
                          ? "PAS / BALANCE (Rp 0)"
                          : cashDifference > 0
                            ? `LEBIH (+${formatRp(cashDifference)})`
                            : `KURANG (-${formatRp(Math.abs(cashDifference))})`}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Catatan Closing (Opsional):
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  placeholder="Contoh: Shift berjalan lancar, selisih karena pecahan..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-600 text-xs text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-amber-500 bg-slate-50 dark:bg-slate-900/60"
                />
              </div>

              <div>
                <h4 className="text-xs pos-mini:text-[10px] font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider mb-2.5 pos-mini:mb-2">
                  4. Pratinjau Struk Z-Report (80mm)
                </h4>
                <p className="text-[11px] pos-mini:text-[10px] text-slate-500 dark:text-slate-400 mb-2">
                  Periksa isi struk sebelum menutup shift dan mencetak ke
                  printer thermal.
                </p>
                <div className="rounded-2xl pos-mini:rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/80 p-3 pos-mini:p-2 max-h-52 pos-mini:max-h-40 pos-compact:max-h-32 min-h-0 overflow-y-auto overflow-x-auto overscroll-contain">
                  <div
                    className="mx-auto w-[68mm] max-w-full bg-white text-black text-[10px] leading-snug font-mono p-2 shadow-sm rounded-lg overflow-x-hidden [&_table]:w-full [&_td]:align-top"
                    dangerouslySetInnerHTML={{ __html: receiptPreviewBodyHtml }}
                  />
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold">
                  {errorMsg}
                </div>
              )}
            </>
          )}
        </div>

        {!successReport && (
          <div className="p-4 pos-mini:p-3 bg-slate-50 dark:bg-slate-900/80 border-t border-slate-200 dark:border-slate-700 flex flex-col pos-mini:flex-col-reverse pos-wide:flex-row gap-3 pos-mini:gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isClosing}
              className="px-5 py-3 pos-mini:py-2.5 rounded-xl bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-xs transition cursor-pointer pos-mini:w-full"
            >
              Kembali
            </button>
            <button
              type="button"
              onClick={handleCloseShift}
              disabled={isClosing}
              className="flex-1 py-3 px-4 pos-mini:py-2.5 pos-mini:px-3 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md transition cursor-pointer min-w-0"
            >
              <Printer
                size={16}
                className="shrink-0 pos-mini:w-4 pos-mini:h-4"
              />
              <span className="text-left leading-snug">
                {isClosing ? (
                  "Memproses Closing & Cetak..."
                ) : (
                  <>
                    <span className="pos-mini:hidden">
                      Tutup Kasir & Cetak Z-Report (End Of Day)
                    </span>
                    <span className="hidden pos-mini:inline">
                      Tutup Kasir & Cetak Z-Report
                    </span>
                  </>
                )}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
