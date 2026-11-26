import { sqliteDB } from '../db/sqliteStorage';
import type { CashRegisterShift } from '../types';
import type {
  ShiftReportBreakdown,
  ShiftReportCalc,
  ShiftReportPaymentTrx,
  ShiftReportSalesSummary,
} from './shiftZReportHtml.util';

export type ErpShiftSalesSnapshot = {
  cashSales: number;
  qrisSales: number;
  cardSales: number;
  coinSales: number;
  otherSales: number;
  totalSales: number;
  totalTransactions: number;
};

export type ShiftReportPreview = {
  drawerCalc: ShiftReportCalc;
  paymentBreakdown: ShiftReportBreakdown;
  salesSummary: ShiftReportSalesSummary & { itemCount: number };
  paymentTrx: ShiftReportPaymentTrx;
};

/** Local-first: ERP hanya fallback bila SQLite shift belum punya omset (hindari double/max dari laporan harian outlet). */
const preferLocalFirst = (local: number, erp?: number) => {
  const l = Number(local || 0);
  if (l > 0) return l;
  return Number(erp || 0);
};

const buildFromLocalOnly = (
  shift: CashRegisterShift,
  openingCash?: number,
): ShiftReportPreview => {
  const localCalc = sqliteDB.getShiftExpectedCash(shift);
  const opening = openingCash !== undefined ? Number(openingCash) : localCalc.openingCash;
  const totalCashSales = localCalc.totalCashSales;
  return {
    drawerCalc: {
      openingCash: opening,
      totalCashSales,
      cashInTotal: localCalc.cashInTotal,
      cashOutTotal: localCalc.cashOutTotal,
      safeDepositTotal: localCalc.safeDepositTotal,
      expectedCash:
        opening +
        totalCashSales +
        localCalc.cashInTotal -
        localCalc.cashOutTotal -
        localCalc.safeDepositTotal,
    },
    paymentBreakdown: sqliteDB.getShiftPaymentBreakdown(shift),
    salesSummary: sqliteDB.getShiftSalesSummary(shift),
    paymentTrx: sqliteDB.getShiftPaymentTrxCounts(shift),
  };
};

/**
 * Gabungkan omset shift SQLite (sumber «Hari ini mesin kasir») dengan ERP hanya jika lokal kosong.
 */
export function buildShiftReportPreview(
  shift: CashRegisterShift,
  options?: {
    openingCash?: number;
    erpSales?: ErpShiftSalesSnapshot | null;
  },
): ShiftReportPreview {
  const localSummary = sqliteDB.getShiftSalesSummary(shift);
  const localBreakdown = sqliteDB.getShiftPaymentBreakdown(shift);

  if (localSummary.orderCount > 0 || localBreakdown.totalSales > 0) {
    return buildFromLocalOnly(shift, options?.openingCash);
  }

  const localCalc = sqliteDB.getShiftExpectedCash(shift);
  const localTrx = sqliteDB.getShiftPaymentTrxCounts(shift);
  const erp = options?.erpSales;

  const erpBreakdown: ShiftReportBreakdown | null = erp
    ? {
        cashSales: erp.cashSales,
        upiSales: erp.qrisSales,
        cardSales: erp.cardSales,
        creditSales: erp.cardSales,
        otherSales: erp.coinSales + erp.otherSales,
        totalSales: erp.totalSales,
      }
    : null;

  const paymentBreakdown: ShiftReportBreakdown = erpBreakdown
    ? {
        cashSales: preferLocalFirst(localBreakdown.cashSales, erpBreakdown.cashSales),
        upiSales: preferLocalFirst(localBreakdown.upiSales, erpBreakdown.upiSales),
        cardSales: preferLocalFirst(localBreakdown.cardSales, erpBreakdown.cardSales),
        creditSales: preferLocalFirst(localBreakdown.creditSales, erpBreakdown.creditSales),
        otherSales: preferLocalFirst(localBreakdown.otherSales, erpBreakdown.otherSales),
        totalSales: preferLocalFirst(localBreakdown.totalSales, erpBreakdown.totalSales),
      }
    : localBreakdown;

  const openingCash =
    options?.openingCash !== undefined ? Number(options.openingCash) : localCalc.openingCash;
  const totalCashSales = preferLocalFirst(localCalc.totalCashSales, erp?.cashSales);

  const drawerCalc: ShiftReportCalc = {
    openingCash,
    totalCashSales,
    cashInTotal: localCalc.cashInTotal,
    cashOutTotal: localCalc.cashOutTotal,
    safeDepositTotal: localCalc.safeDepositTotal,
    expectedCash:
      openingCash +
      totalCashSales +
      localCalc.cashInTotal -
      localCalc.cashOutTotal -
      localCalc.safeDepositTotal,
  };

  let salesSummary: ShiftReportSalesSummary & { itemCount: number } = { ...localSummary };
  if (erp && erp.totalTransactions > 0) {
    salesSummary = {
      orderCount: erp.totalTransactions,
      itemCount: localSummary.itemCount,
      grossSales: erp.totalSales,
      discount: 0,
      tax: localSummary.tax,
      netSales: erp.totalSales,
    };
  }

  const paymentTrx: ShiftReportPaymentTrx = { ...localTrx };
  if (paymentBreakdown.cashSales > 0 && paymentTrx.cash === 0) {
    paymentTrx.cash = Math.max(1, erp?.totalTransactions ?? 1);
  }
  if (paymentBreakdown.upiSales > 0 && paymentTrx.qris === 0) {
    paymentTrx.qris = 1;
  }
  if (paymentBreakdown.cardSales + paymentBreakdown.creditSales > 0 && paymentTrx.edc === 0) {
    paymentTrx.edc = 1;
  }
  if (paymentBreakdown.otherSales > 0 && paymentTrx.other === 0) {
    paymentTrx.other = 1;
  }

  return { drawerCalc, paymentBreakdown, salesSummary, paymentTrx };
}
