/**
 * Dashboard API Service (EAL-POS)
 * Endpoints integrated:
 * 1. GET /pos-sales (filter today, status paid)
 * 2. GET /cashier-shifts/active
 * 3. GET /report/pos/daily-cashier (optional)
 * 4. GET /wristbands/pos/dashboard-stats (optional coin)
 */

import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import { sqliteDB } from "../db/sqliteStorage";
import { appLogger } from "../libs/appLogger";
import { Sale } from "../types";
import { mergeDashboardTodayWithLocal } from "../utils/dashboardLocalMerge.util";
import { erpHttpRequest } from "./erpHttpClient";
import { ShiftApiService } from "./shiftApi.service";

const LOG = "DashboardApiService";

export interface PosPaymentDetail {
  id: string;
  payment_method: string; // 'cash' | 'wristband' | 'qris' | 'edc' | 'card' | string
  payment_method_id?: string;
  payment_method_name: string; // e.g. 'Store Coin', 'CASH', 'QRIS'
  amount: number;
  payment_amount: number;
  status?: string;
  is_redenominated?: boolean;
  conversion_rate?: number;
}

export interface PosSaleRecord {
  id: string;
  trx_code: string;
  customer_id?: string | null;
  wristband_id?: string | null;
  total_amount: number;
  amount?: string | number;
  is_redenominated?: boolean;
  conversion_rate?: string | number;
  rounding_difference?: number;
  amount_paid: string | number;
  change_amount?: string | number;
  status: "paid" | "unpaid" | "cancelled" | string;
  cashier_id?: string;
  cashier_name?: string;
  outlet_id?: string;
  outlet_name?: string;
  dining_option?: string | null;
  sale_date?: string;
  created_at?: string;
  updated_at?: string;
  customer_name?: string;
  cashier_shift_id?: string;
  coin_amount?: number | null;
  total_items?: number;
  payment_method?: string | null;
  notes?: string | null;
  payments?: PosPaymentDetail[];
}

export interface PosSalesApiResponse {
  data: Array<{ sale: PosSaleRecord } | PosSaleRecord>;
  meta?: {
    currentPage?: number;
    lastPage?: number;
    total?: number;
    page?: number;
    limit?: number;
  };
}

export interface ActiveCashierShift {
  id: string;
  shift_number?: string;
  shift_name?: string;
  cashier_id?: string;
  cashier_name?: string;
  outlet_id?: string;
  outlet_name?: string;
  start_time?: string;
  end_time?: string | null;
  starting_cash?: number;
  current_cash?: number;
  expected_cash?: number;
  cash_difference?: number;
  status: "active" | "open" | "closed" | string;
  notes?: string;
  raw?: any;
}

export interface DailyCashierReport {
  date?: string;
  cashier_id?: string;
  cashier_name?: string;
  outlet_name?: string;
  total_sales_amount?: number;
  total_transactions?: number;
  total_cash_amount?: number;
  total_non_cash_amount?: number;
  total_coin_amount?: number;
  starting_cash?: number;
  expected_drawer_cash?: number;
  raw?: any;
}

export interface WristbandDashboardStats {
  total_wristband_sales_amount?: number;
  total_coin_spent?: number;
  total_transactions?: number;
  active_wristbands_count?: number;
  total_topup_amount?: number;
  total_balance?: number;
  raw?: any;
}

export interface DashboardAggregatedData {
  todayRevenue: number;
  todayCount: number;
  todayAverageBasket: number;
  paymentBreakdown: {
    cash: number;
    coinRupiah: number;
    coinAmount: number;
    qris: number;
    card: number;
    other: number;
  };
  recentPaidSales: PosSaleRecord[];
  /** Penjualan hari ini untuk UI (lokal + ERP, dedupe). */
  mergedRecentSales: Sale[];
  activeShift: ActiveCashierShift | null;
  dailyReport: DailyCashierReport | null;
  wristbandStats: WristbandDashboardStats | null;
  isLive: boolean;
  /** Jumlah transaksi hari ini yang hanya ada di SQLite (belum / gagal sync ERP). */
  localOnlyCount?: number;
  error?: string | null;
}

function getApiBaseUrl(): string {
  const url =
    import.meta.env.VITE_API_URL || "";
  return url.trim().replace(/\/$/, "");
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  const appName = import.meta.env.VITE_EAL_APP_NAME || "RETAILPOS";
  const apiKey =
    import.meta.env.VITE_EAL_API_KEY || "$2b$10$fbVGi9hqFuLiVyXiAuVUYe";
  const appKey =
    import.meta.env.VITE_EAL_APP_KEY || "306639e9-a6bf-4826-aaf3-de0c80f7ef86";

  if (appName) headers["app-name"] = appName;
  if (apiKey) headers["api-key"] = apiKey;
  if (appKey) headers["app-key"] = appKey;

  let erpToken = localStorage.getItem("eal_erp_token");
  let ssoToken = localStorage.getItem("eal_sso_token");

  // Cek fallback token dari Electron safeStorage jika di localStorage belum tersedia
  if (!erpToken && !ssoToken) {
    try {
      const win = window as any;
      const getStored =
        win.electronAPI?.sso?.getStoredToken ||
        (win.electron?.invoke
          ? () => win.electron.invoke("get-stored-sso-token")
          : null);
      if (getStored) {
        const stored = await getStored();
        if (stored) {
          ssoToken = stored;
          localStorage.setItem("eal_sso_token", stored);
        }
      }
    } catch (_) {}
  }

  const token = erpToken || ssoToken;
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  return headers;
}

function formatLocalDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isDateToday(dateStr?: string): boolean {
  if (!dateStr) return false;
  try {
    const d = new Date(dateStr);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  } catch {
    return false;
  }
}

export class DashboardApiService {
  /**
   * 1. GET /pos-sales
   * Filter: status=paid, hari ini (start_date, end_date), outlet_id, cashier_shift_id
   */
  static async fetchTodayPaidSales(
    targetDate?: string,
    options?: {
      outlet_id?: string;
      cashier_shift_id?: string;
    },
  ): Promise<{
    sales: PosSaleRecord[];
    todayRevenue: number;
    todayCount: number;
    todayAverageBasket: number;
    paymentBreakdown: {
      cash: number;
      coinRupiah: number;
      coinAmount: number;
      qris: number;
      card: number;
      other: number;
    };
  }> {
    const dateStr = targetDate || formatLocalDate(new Date());
    const baseUrl = getApiBaseUrl();
    const activeOutletId =
      options?.outlet_id ||
      sqliteDB.getActiveBranch()?.id ||
      sqliteDB.getSettings()?.activeBranchId ||
      (typeof import.meta !== "undefined"
        ? import.meta.env?.VITE_OUTLET_ID
        : undefined);
    const cashierShiftId = options?.cashier_shift_id;

    const queryParams: Record<string, string> = {
      status: "paid",
      start_date: dateStr,
      end_date: dateStr,
      lengthPage: "100",
    };
    if (activeOutletId) {
      queryParams["outletId"] = activeOutletId;
    }
    if (cashierShiftId) {
      queryParams["cashier_shift_id"] = cashierShiftId;
    }
    const query = new URLSearchParams(queryParams);

    const url = `${baseUrl}${ERP_API_PATHS.posSales.root}?${query.toString()}`;
    appLogger.debug(LOG, "GET /pos-sales URL:", url);
    const headers = await getAuthHeaders();

    let rawList: any[] = [];
    try {
      const response = await erpHttpRequest(url, { method: "GET", headers });
      if (response.ok) {
        const json: PosSalesApiResponse = await response.json();
        rawList = Array.isArray(json?.data) ? json.data : [];
      } else {
        appLogger.warn(LOG, `GET /pos-sales returned HTTP ${response.status}`);
      }
    } catch (err: any) {
      appLogger.warn(LOG, "Error fetching pos-sales:", err?.message);
    }

    // Normalisasi struktur (baik { sale: {...} } maupun {...})
    const normalizedSales: PosSaleRecord[] = rawList
      .map((item) =>
        "sale" in item && item.sale ? item.sale : (item as PosSaleRecord),
      )
      .filter((s) => Boolean(s && s.id));

    // Filter tanggal hari ini, outlet_id, dan cashier_shift_id secara ketat dan defensif
    const todaySales = normalizedSales.filter((s) => {
      // 1. Filter tanggal transaksi
      const saleDate = s.sale_date || s.created_at;
      if (saleDate && !isDateToday(saleDate)) {
        return false;
      }

      // 2. Filter outlet_id jika dispesifikasikan (jangan loloskan transaksi counter/outlet lain)
      if (activeOutletId) {
        const saleOutletId =
          s.outlet_id ||
          (s as any).outlet?.id ||
          (s as any).branch_id ||
          (s as any).branchId ||
          (s as any).raw?.outlet_id;
        if (saleOutletId && saleOutletId !== activeOutletId) {
          return false;
        }
      }

      // 3. Filter cashier_shift_id jika dispesifikasikan (hanya transaksi di shift aktif ini)
      if (cashierShiftId) {
        const saleShiftId =
          s.cashier_shift_id ||
          (s as any).shift_id ||
          (s as any).cashierShiftId ||
          (s as any).cashier_shift?.id ||
          (s as any).shift?.id ||
          (s as any).raw?.cashier_shift_id;
        if (saleShiftId && saleShiftId !== cashierShiftId) {
          return false;
        }
      }

      return true;
    });

    // Kalkulasi metrik dan breakdown pembayaran
    let todayRevenue = 0;
    let todayCash = 0;
    let todayCoinRupiah = 0;
    let todayCoinAmount = 0;
    let todayQris = 0;
    let todayCard = 0;
    let todayOther = 0;

    for (const sale of todaySales) {
      const totalAmt = Number(sale.total_amount || sale.amount_paid || 0);
      todayRevenue += totalAmt;

      const payments = Array.isArray(sale.payments) ? sale.payments : [];

      if (payments.length > 0) {
        for (const p of payments) {
          const method = (
            p.payment_method ||
            p.payment_method_name ||
            ""
          ).toLowerCase();
          const pAmount = Number(p.payment_amount || p.amount || 0);

          if (method.includes("wristband") || method.includes("coin")) {
            todayCoinRupiah += pAmount;
            const coinVal =
              p.is_redenominated && p.conversion_rate
                ? pAmount / p.conversion_rate
                : Number(p.amount || 0);
            todayCoinAmount += coinVal;
          } else if (method.includes("cash") || method === "tunai") {
            todayCash += pAmount;
          } else if (
            method.includes("qris") ||
            method.includes("upi") ||
            method.includes("qr")
          ) {
            todayQris += pAmount;
          } else if (
            method.includes("edc") ||
            method.includes("card") ||
            method.includes("debit") ||
            method.includes("credit")
          ) {
            todayCard += pAmount;
          } else {
            todayOther += pAmount;
          }
        }
      } else if (sale.wristband_id || sale.coin_amount) {
        todayCoinRupiah += totalAmt;
        todayCoinAmount += Number(sale.coin_amount || 0);
      } else {
        // Payment array kosong dan bukan wristband — metode pembayaran sebenarnya
        // tidak diketahui (lihat BUG_REPORT_TRANSAKSI.md bug #3). Jangan asumsikan
        // 'cash', masukkan ke bucket "Lainnya" supaya tidak menyesatkan breakdown.
        todayOther += totalAmt;
      }
    }

    const todayCount = todaySales.length;
    const todayAverageBasket =
      todayCount > 0 ? Math.round(todayRevenue / todayCount) : 0;

    return {
      sales: todaySales,
      todayRevenue,
      todayCount,
      todayAverageBasket,
      paymentBreakdown: {
        cash: todayCash,
        coinRupiah: todayCoinRupiah,
        coinAmount: todayCoinAmount,
        qris: todayQris,
        card: todayCard,
        other: todayOther,
      },
    };
  }

  /**
   * 2. Ambil shift kasir aktif via ShiftApiService (GET /shifts/me/active kontrak resmi ERP)
   */
  static async fetchActiveCashierShift(): Promise<ActiveCashierShift | null> {
    const activeOutletId =
      sqliteDB.getActiveBranch()?.id || sqliteDB.getSettings()?.activeBranchId;
    const currentUser = sqliteDB.getCurrentUser();
    const cashierId = currentUser?.id;

    const data = await ShiftApiService.fetchActiveCashierShift(
      activeOutletId,
      cashierId,
    );
    if (!data) {
      return null;
    }

    return {
      id: data.id,
      shift_number: "Shift Aktif",
      shift_name: data.opening_notes || "Shift Aktif",
      cashier_id: data.cashier_id,
      cashier_name: currentUser?.name || "Kasir",
      outlet_id: data.outlet_id,
      outlet_name: data.outlet_name,
      start_time: data.shift_open_time,
      end_time: data.shift_close_time || null,
      starting_cash: Number(data.opening_balance || 0),
      current_cash: Number(data.opening_balance || 0),
      expected_cash: 0,
      cash_difference: 0,
      status: data.status === "open" ? "active" : data.status,
      notes: data.opening_notes || "",
      raw: data,
    };
  }

  /**
   * 3. GET /report/pos/daily-cashier (opsional)
   */
  static async fetchDailyCashierReport(
    targetDate?: string,
    outletId?: string,
  ): Promise<DailyCashierReport | null> {
    const dateStr = targetDate || formatLocalDate(new Date());
    const baseUrl = getApiBaseUrl();
    const activeOutletId =
      outletId ||
      sqliteDB.getActiveBranch()?.id ||
      sqliteDB.getSettings()?.activeBranchId;
    const outletQuery = activeOutletId
      ? `&outlet_id=${encodeURIComponent(activeOutletId)}`
      : "";
    const url = `${baseUrl}${ERP_API_PATHS.reports.dailyCashier}?date=${dateStr}${outletQuery}`;
    const headers = await getAuthHeaders();

    const response = await erpHttpRequest(url, { method: "GET", headers });
    if (!response.ok) {
      return null;
    }

    const json = await response.json();
    const data = json?.data || json;
    if (!data || typeof data !== "object") {
      return null;
    }

    return {
      date: dateStr,
      cashier_id: data.cashier_id,
      cashier_name: data.cashier_name,
      outlet_name: data.outlet_name,
      total_sales_amount: Number(
        data.total_sales_amount || data.total_amount || 0,
      ),
      total_transactions: Number(
        data.total_transactions || data.total_count || 0,
      ),
      total_cash_amount: Number(data.total_cash_amount || data.total_cash || 0),
      total_non_cash_amount: Number(
        data.total_non_cash_amount || data.total_non_cash || 0,
      ),
      total_coin_amount: Number(data.total_coin_amount || data.total_coin || 0),
      starting_cash: Number(data.starting_cash || 0),
      expected_drawer_cash: Number(
        data.expected_drawer_cash || data.expected_cash || 0,
      ),
      raw: data,
    };
  }

  /**
   * 4. GET /wristbands/pos/dashboard-stats (opsional coin)
   */
  static async fetchWristbandDashboardStats(): Promise<WristbandDashboardStats | null> {
    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.wristbands.dashboardStats}`;
    const headers = await getAuthHeaders();

    const response = await erpHttpRequest(url, { method: "GET", headers });
    if (!response.ok) {
      return null;
    }

    const json = await response.json();
    const data = json?.data || json;
    if (!data || typeof data !== "object") {
      return null;
    }

    return {
      total_wristband_sales_amount: Number(
        data.total_sales_amount || data.sales_amount || 0,
      ),
      total_coin_spent: Number(
        data.total_coin_spent || data.coin_spent || data.coin_amount || 0,
      ),
      total_transactions: Number(
        data.total_transactions || data.transactions_count || 0,
      ),
      active_wristbands_count: Number(
        data.active_wristbands || data.wristbands_count || 0,
      ),
      total_topup_amount: Number(data.total_topup || data.topup_amount || 0),
      total_balance: Number(data.total_balance || data.wallet_balance || 0),
      raw: data,
    };
  }

  /**
   * Mengambil seluruh data dashboard secara paralel (Promise.allSettled)
   * Menyediakan gabungan live sales, active shift, daily report, dan wristband stats
   */
  static async fetchFullDashboardData(options?: {
    outlet_id?: string;
    cashier_shift_id?: string;
  }): Promise<DashboardAggregatedData> {
    const activeOutletId =
      options?.outlet_id ||
      sqliteDB.getActiveBranch()?.id ||
      sqliteDB.getSettings()?.activeBranchId ||
      (typeof import.meta !== "undefined"
        ? import.meta.env?.VITE_OUTLET_ID
        : undefined);

    // 1. Ambil active cashier shift terlebih dahulu agar ID shift dapat disertakan pada query pos-sales
    let activeShift: ActiveCashierShift | null = null;
    try {
      activeShift = await this.fetchActiveCashierShift();
    } catch (shiftErr) {
      appLogger.warn(LOG, "fetchActiveCashierShift error:", shiftErr);
    }

    const resolvedShiftId = options?.cashier_shift_id || activeShift?.id;

    const [reportResult, wristbandResult] = await Promise.allSettled([
      this.fetchDailyCashierReport(undefined, activeOutletId),
      this.fetchWristbandDashboardStats(),
    ]);

    let todayRevenue = 0;
    let todayCount = 0;
    let todayAverageBasket = 0;
    let paymentBreakdown = {
      cash: 0,
      coinRupiah: 0,
      coinAmount: 0,
      qris: 0,
      card: 0,
      other: 0,
    };
    let recentPaidSales: PosSaleRecord[] = [];
    let isLive = true;
    let error: string | null = null;

    // Jika kasir saat ini belum memiliki shift aktif terbuka, jangan ambil transaksi dari kasir/shift lain
    if (!resolvedShiftId) {
      appLogger.debug(
        LOG,
        "Kasir belum memiliki shift aktif terbuka. Menampilkan data transaksi kosong.",
      );
    } else {
      try {
        const salesData = await this.fetchTodayPaidSales(undefined, {
          outlet_id: activeOutletId,
          cashier_shift_id: resolvedShiftId,
        });
        todayRevenue = salesData.todayRevenue;
        todayCount = salesData.todayCount;
        todayAverageBasket = salesData.todayAverageBasket;
        paymentBreakdown = salesData.paymentBreakdown;
        recentPaidSales = salesData.sales;
      } catch (salesErr: any) {
        appLogger.warn(LOG, "Gagal mengambil sales per shift:", salesErr);
        error = salesErr?.message || "Gagal memuat data penjualan live";
      }
    }

    const dailyReport =
      reportResult.status === "fulfilled" ? reportResult.value : null;
    const wristbandStats =
      wristbandResult.status === "fulfilled" ? wristbandResult.value : null;

    const merged = mergeDashboardTodayWithLocal(
      recentPaidSales,
      paymentBreakdown,
      activeOutletId,
    );

    return {
      todayRevenue: merged.todayRevenue,
      todayCount: merged.todayCount,
      todayAverageBasket: merged.todayAverageBasket,
      paymentBreakdown: merged.paymentBreakdown,
      recentPaidSales,
      mergedRecentSales: merged.recentSalesForDisplay,
      activeShift,
      dailyReport,
      wristbandStats,
      isLive,
      localOnlyCount: merged.localOnlyCount,
      error,
    };
  }
}
