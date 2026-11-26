import { Sale } from '../types';
import { sqliteDB } from '../db/sqliteStorage';
import { dedupeSalesById, isErpListMirrorSale } from './machineSalesFilter.util';
import type { DailyCashierReport, PosSaleRecord } from '../services/dashboardApi.service';

export interface DashboardPaymentBreakdown {
  cash: number;
  coinRupiah: number;
  coinAmount: number;
  qris: number;
  card: number;
  other: number;
}

export interface MergedDashboardToday {
  todayRevenue: number;
  todayCount: number;
  todayAverageBasket: number;
  paymentBreakdown: DashboardPaymentBreakdown;
  recentSalesForDisplay: Sale[];
  localOnlyCount: number;
}

function saleKey(invoiceOrTrx: string): string {
  return invoiceOrTrx.trim().toLowerCase();
}

function addLocalSaleToBreakdown(breakdown: DashboardPaymentBreakdown, sale: Sale): void {
  const amt = sale.totalAmount;
  switch (sale.paymentMode) {
    case 'Cash':
      breakdown.cash += amt;
      break;
    case 'QRIS':
    case 'UPI':
      breakdown.qris += amt;
      break;
    case 'Card':
    case 'Credit':
      breakdown.card += amt;
      break;
    case 'Wristband':
      breakdown.coinRupiah += amt;
      break;
    default:
      breakdown.other += amt;
      break;
  }
}

function addErpSaleToBreakdown(breakdown: DashboardPaymentBreakdown, sale: PosSaleRecord): void {
  const totalAmt = Number(sale.total_amount || sale.amount_paid || 0);
  const payments = Array.isArray(sale.payments) ? sale.payments : [];

  if (payments.length > 0) {
    for (const p of payments) {
      const method = (p.payment_method || p.payment_method_name || '').toLowerCase();
      const pAmount = Number(p.payment_amount || p.amount || 0);

      if (method.includes('wristband') || method.includes('coin')) {
        breakdown.coinRupiah += pAmount;
      } else if (method.includes('cash') || method === 'tunai') {
        breakdown.cash += pAmount;
      } else if (method.includes('qris') || method.includes('upi') || method.includes('qr')) {
        breakdown.qris += pAmount;
      } else if (
        method.includes('edc') ||
        method.includes('card') ||
        method.includes('debit') ||
        method.includes('credit')
      ) {
        breakdown.card += pAmount;
      } else {
        breakdown.other += pAmount;
      }
    }
    return;
  }

  // Jika payments kosong di ERP, gunakan data lokal jika ada untuk menjaga keakuratan mode pembayaran kasir
  const localMatch = sqliteDB.getSaleByInvoice(sale.trx_code);
  if (localMatch) {
    addLocalSaleToBreakdown(breakdown, localMatch);
    return;
  }

  const methodStr = ((sale as any).payment_method || (sale as any).notes || '').toLowerCase();
  if (sale.wristband_id || sale.coin_amount || methodStr.includes('wristband') || methodStr.includes('coin')) {
    breakdown.coinRupiah += totalAmt;
  } else {
    breakdown.other += totalAmt;
  }
}

export function getLocalTodayCompletedSales(outletId?: string): Sale[] {
  sqliteDB.ensureNativeSalesHydrated();
  const todayStr = new Date().toDateString();
  return dedupeSalesById(sqliteDB.getSales().filter(s => {
    if (s.status !== 'Completed') return false;
    if (new Date(s.dateTime).toDateString() !== todayStr) return false;
    if (outletId && s.branchId && s.branchId !== outletId) return false;
    if (isErpListMirrorSale(s)) return false;
    return true;
  }));
}

function erpRecordToDisplaySale(raw: PosSaleRecord): Sale {
  const existing = sqliteDB.getSaleByInvoice(raw.trx_code);
  if (existing) return existing;

  const totalAmount = Number(raw.total_amount || raw.amount_paid || 0);

  let paymentMode: Sale['paymentMode'] = 'Unknown';
  if (raw.wristband_id || raw.coin_amount) {
    paymentMode = 'Wristband';
  } else if (raw.payments && raw.payments.length > 0) {
    const firstMethod = (raw.payments[0].payment_method || raw.payments[0].payment_method_name || '').toLowerCase();
    if (firstMethod.includes('qris') || firstMethod.includes('upi') || firstMethod.includes('qr')) {
      paymentMode = 'QRIS';
    } else if (firstMethod.includes('credit') || firstMethod.includes('kredit')) {
      paymentMode = 'Credit';
    } else if (firstMethod.includes('edc') || firstMethod.includes('card') || firstMethod.includes('debit') || firstMethod.includes('kartu')) {
      paymentMode = 'Card';
    } else if (firstMethod.includes('cash') || firstMethod.includes('tunai')) {
      paymentMode = 'Cash';
    }
  }

  return {
    id: raw.id,
    invoiceNumber: raw.trx_code || raw.id,
    dateTime: raw.created_at || raw.sale_date || new Date().toISOString(),
    branchId: raw.outlet_id,
    customerName: raw.customer_name || 'Walk-in Customer',
    items: [],
    subtotal: totalAmount,
    taxAmount: 0,
    taxPercent: 0,
    discountAmount: 0,
    totalAmount,
    receivedAmount: Number(raw.amount_paid || totalAmount),
    changeAmount: Number(raw.change_amount || 0),
    paymentMode,
    totalProfit: 0,
    status: 'Completed',
    notes: '',
    cashierName: raw.cashier_name || 'Kasir',
    paymentStatus: 'Paid',
    source: 'erp',
    erpSyncStatus: 'synced',
  };
}

/**
 * Gabungkan penjualan hari ini: data lokal selalu dihitung; ERP menambah yang belum ada di lokal (dedupe by trx/invoice).
 */
export function mergeDashboardTodayWithLocal(
  erpSales: PosSaleRecord[],
  _erpBreakdown: DashboardPaymentBreakdown,
  outletId?: string,
): MergedDashboardToday {
  const localSales = getLocalTodayCompletedSales(outletId);
  const seen = new Set<string>();
  const breakdown: DashboardPaymentBreakdown = {
    cash: 0,
    coinRupiah: 0,
    coinAmount: 0,
    qris: 0,
    card: 0,
    other: 0,
  };
  const recentSalesForDisplay: Sale[] = [];
  let todayRevenue = 0;
  let localOnlyCount = 0;

  for (const raw of erpSales) {
    const key = saleKey(raw.trx_code || raw.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const amt = Number(raw.total_amount || raw.amount_paid || 0);
    todayRevenue += amt;
    addErpSaleToBreakdown(breakdown, raw);
    recentSalesForDisplay.push(erpRecordToDisplaySale(raw));
  }

  for (const sale of localSales) {
    const idKey = `id:${(sale.id || '').trim().toLowerCase()}`;
    const trxKey = sale.invoiceNumber ? saleKey(sale.invoiceNumber) : '';
    if (sale.id && seen.has(idKey)) continue;
    if (trxKey && seen.has(trxKey)) continue;
    if (sale.id) seen.add(idKey);
    else if (trxKey) seen.add(trxKey);
    todayRevenue += sale.totalAmount;
    addLocalSaleToBreakdown(breakdown, sale);
    localOnlyCount += 1;
    recentSalesForDisplay.push({ ...sale, source: sale.source || 'local' });
  }

  recentSalesForDisplay.sort(
    (a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime(),
  );

  const todayCount = seen.size;
  const todayAverageBasket = todayCount > 0 ? Math.round(todayRevenue / todayCount) : 0;

  return {
    todayRevenue,
    todayCount,
    todayAverageBasket,
    paymentBreakdown: breakdown,
    recentSalesForDisplay,
    localOnlyCount,
  };
}

function formatLocalDateStr(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Fallback lokal untuk "Daily Cashier Summary Report" saat API ERP
 * (GET /report/pos/daily-cashier) gagal/timeout. Cakupan disamakan dengan ERP
 * (per tanggal kalender, lintas shift/kasir), bukan hanya shift yang sedang aktif.
 */
export function getLocalDailyCashierReport(outletId?: string, targetDate: Date = new Date()): DailyCashierReport {
  sqliteDB.ensureNativeSalesHydrated();
  const targetStr = targetDate.toDateString();

  const sales = dedupeSalesById(sqliteDB.getSales().filter(s => {
    if (s.status !== 'Completed') return false;
    if (new Date(s.dateTime).toDateString() !== targetStr) return false;
    if (outletId && s.branchId && s.branchId !== outletId) return false;
    if (isErpListMirrorSale(s)) return false;
    return true;
  }));

  let totalCashAmount = 0;
  let totalNonCashAmount = 0;
  let totalCoinAmount = 0;

  for (const s of sales) {
    if (s.paymentMode === 'Cash') {
      const netCash = s.receivedAmount > 0 ? s.receivedAmount - (s.changeAmount || 0) : s.totalAmount;
      totalCashAmount += Math.max(0, netCash);
    } else if (s.paymentMode === 'Wristband') {
      totalCoinAmount += s.totalAmount;
    } else if (s.paymentMode === 'Split' && Array.isArray(s.splitPayments)) {
      for (const sp of s.splitPayments) {
        const amt = Number(sp.amount || 0);
        if (sp.mode === 'Cash') totalCashAmount += amt;
        else totalNonCashAmount += amt;
      }
    } else {
      totalNonCashAmount += s.totalAmount;
    }
  }

  const totalSalesAmount = sales.reduce((sum, s) => sum + s.totalAmount, 0);

  const shiftsToday = sqliteDB
    .getCashShifts()
    .filter(sh => new Date(sh.startTime).toDateString() === targetStr);
  const sortedByStart = [...shiftsToday].sort((a, b) => a.startTime.localeCompare(b.startTime));
  const startingCash = sortedByStart[0]?.openingCash || 0;
  const expectedDrawerCash = shiftsToday.reduce(
    (sum, sh) => sum + sqliteDB.getShiftExpectedCash(sh).expectedCash,
    0,
  );

  return {
    date: formatLocalDateStr(targetDate),
    total_sales_amount: totalSalesAmount,
    total_transactions: sales.length,
    total_cash_amount: totalCashAmount,
    total_non_cash_amount: totalNonCashAmount,
    total_coin_amount: totalCoinAmount,
    starting_cash: startingCash,
    expected_drawer_cash: expectedDrawerCash,
  };
}
