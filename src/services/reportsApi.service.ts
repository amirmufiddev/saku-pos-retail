/**
 * Reports & EOD Closing API Service (EAL-POS ERP)
 * Endpoints:
 * - GET  /report/pos/daily-cashier (Laporan kasir harian & shift)
 * - GET  /report/pos/daily-cashier/export (Export Excel kasir harian)
 * - GET  /report/pos/general-cashier (Laporan general cashier / GL schedule)
 * - GET  /report/pos/sold-items/summary (Rekap produk retail terjual EH-607)
 * - GET  /report/pos/sold-items/export (Export Excel item terjual)
 * - GET  /pos/eod-closing/snapshot (Pratinjau rekonsiliasi EOD shift / harian)
 * - POST /pos/eod-closing (Submit penutupan EOD resmi ke ERP)
 */

import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import {
  erpFetch,
  asList,
  IncomingStockApiService,
} from "./incomingStockApi.service";
import { sqliteDB } from "../db/sqliteStorage";
import { erpHttpRequest, getErpApiBaseUrl } from "./erpHttpClient";
import { OutletApiService } from "./outletApi.service";

export interface DailyCashierSummary {
  date: string;
  total_transactions: number;
  gross_sales: number;
  discount_amount: number;
  net_sales: number;
  cash_amount: number;
  edc_amount: number;
  qris_amount: number;
  App_coin_amount: number;
  other_payment: number;
  items: {
    product_id?: string;
    product_name: string;
    sku?: string;
    quantity: number;
    total_sales: number;
  }[];
  transactions: {
    trx_code: string;
    date_time: string;
    cashier_name: string;
    total_amount: number;
    payment_method: string;
    status: string;
  }[];
}

export interface SoldItemSummaryItem {
  product_id?: string;
  product_code?: string;
  product_name: string;
  category_name?: string;
  quantity: number;
  total_revenue: number;
  average_price: number;
}

export interface EodClosingSnapshot {
  business_date: string;
  outlet_id: string;
  outlet_name?: string;
  cashier_name?: string;
  cashier_shift_id?: string;
  scope: "shift" | "day";
  opening_float: number;
  gross_sales: number;
  discount_amount: number;
  refund_amount: number;
  net_sales: number;
  transaction_count: number;
  cash_amount: number;
  qris_amount: number;
  edc_amount: number;
  App_coin_amount: number;
  total_payment: number;
  expected_cash: number;
  payment_summary?: {
    payment_method: string;
    amount: number;
    transaction_count: number;
  }[];
}

export interface SubmitEodClosingPayload {
  business_date: string;
  outlet_id: string;
  site_name: string;
  cashier_name: string;
  cashier_shift_id?: string;
  scope?: "shift" | "day";
  opening_float: number;
  gross_sales: number;
  discount_amount: number;
  refund_amount: number;
  net_sales: number;
  transaction_count: number;
  cash_amount: number;
  qris_amount: number;
  edc_amount: number;
  App_coin_amount: number;
  total_payment: number;
  expected_cash: number;
  physical_cash: number;
  cash_variance: number;
  variance_reason?: string;
  variance_notes?: string;
  cashier_confirmation: boolean;
  payment_summary?: any[];
  cash_denominations?: {
    denomination: number;
    count: number;
    subtotal: number;
  }[];
}

export class ReportsApiService {
  private static getActiveOutletId(): string {
    const ctx = IncomingStockApiService.getContext();
    return ctx.outletId || OutletApiService.resolveTerminalOutletId() || "";
  }

  /**
   * GET /report/pos/daily-cashier
   */
  static async getDailyCashierReport(params?: {
    date?: string;
    shiftId?: string;
    cashierId?: string;
    search?: string;
  }): Promise<{ ok: boolean; message: string; data?: DailyCashierSummary }> {
    try {
      const outletId = this.getActiveOutletId();
      const dateStr = params?.date || new Date().toISOString().split("T")[0];
      const q = new URLSearchParams({
        date: dateStr,
        outlet: outletId,
      });
      if (params?.shiftId) q.set("shiftId", params.shiftId);
      if (params?.cashierId) q.set("cashierId", params.cashierId);
      if (params?.search) q.set("search", params.search);

      const res = await erpFetch(`${ERP_API_PATHS.reports.dailyCashier}?${q}`);
      if (!res.ok) {
        return { ok: false, message: res.message };
      }

      const d = res.data?.summary || res.data || {};
      const rawItems = Array.isArray(res.data?.items) ? res.data.items : [];
      const rawTrx = Array.isArray(res.data?.transactions)
        ? res.data.transactions
        : [];

      const summary: DailyCashierSummary = {
        date: dateStr,
        total_transactions: Number(d.total_transactions || rawTrx.length || 0),
        gross_sales: Number(d.gross_sales || d.total_sales || 0),
        discount_amount: Number(d.discount_amount || 0),
        net_sales: Number(d.net_sales || d.total_sales || 0),
        cash_amount: Number(d.cash_amount || d.total_cash || 0),
        edc_amount: Number(d.edc_amount || d.total_edc || 0),
        qris_amount: Number(d.qris_amount || d.total_qris || 0),
        App_coin_amount: Number(d.App_coin_amount || d.total_coin || 0),
        other_payment: Number(d.other_payment || 0),
        items: rawItems.map((it: any) => ({
          product_id: it.product_id,
          product_name: it.product_name || it.name || "Produk",
          sku: it.sku || it.item_code,
          quantity: Number(it.quantity || it.qty || 0),
          total_sales: Number(it.total_sales || it.total_amount || 0),
        })),
        transactions: rawTrx.map((tx: any) => ({
          trx_code: tx.trx_code || tx.code || tx.id,
          date_time: tx.date_time || tx.created_at || "",
          cashier_name: tx.cashier_name || tx.cashier || "Kasir",
          total_amount: Number(tx.total_amount || tx.total || 0),
          payment_method:
            tx.payment_method || tx.payment_type || "Belum Diketahui",
          status: tx.status || "COMPLETED",
        })),
      };

      return { ok: true, message: res.message, data: summary };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || "Gagal memuat laporan kasir harian",
      };
    }
  }

  /**
   * Download Excel /report/pos/daily-cashier/export
   */
  static async downloadDailyCashierExcel(params?: {
    date?: string;
  }): Promise<void> {
    const outletId = this.getActiveOutletId();
    const dateStr = params?.date || new Date().toISOString().split("T")[0];
    const baseUrl = getErpApiBaseUrl();
    const token =
      localStorage.getItem("eal_erp_token") ||
      localStorage.getItem("eal_sso_token") ||
      "";

    const url = `${baseUrl}${ERP_API_PATHS.reports.dailyCashierExport}?date=${dateStr}&outlet=${outletId}`;
    const res = await erpHttpRequest(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!res.ok) {
      throw new Error(
        `Gagal mengunduh Excel laporan kasir (HTTP ${res.status})`,
      );
    }

    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `Daily_Cashier_Report_${dateStr}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(blobUrl);
  }

  /**
   * GET /report/pos/sold-items/summary
   */
  static async getSoldItemsSummary(params?: {
    startDate?: string;
    endDate?: string;
  }): Promise<{ ok: boolean; message: string; items: SoldItemSummaryItem[] }> {
    try {
      const outletId = this.getActiveOutletId();
      const q = new URLSearchParams({
        outlet_id: outletId,
      });
      if (params?.startDate) q.set("start_date", params.startDate);
      if (params?.endDate) q.set("end_date", params.endDate);

      const res = await erpFetch(
        `${ERP_API_PATHS.reports.soldItemsSummary}?${q}`,
      );
      const rawList = asList(res.data);

      const items: SoldItemSummaryItem[] = rawList.map((it: any) => ({
        product_id: it.product_id,
        product_code: it.product_code || it.sku,
        product_name: it.product_name || it.name || "Produk Retail",
        category_name: it.category_name || it.category,
        quantity: Number(it.quantity || it.total_qty || 0),
        total_revenue: Number(
          it.total_revenue || it.total_sales || it.total_amount || 0,
        ),
        average_price: Number(it.average_price || it.unit_price || 0),
      }));

      return { ok: res.ok, message: res.message, items };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || "Gagal memuat rekap produk terjual",
        items: [],
      };
    }
  }

  /**
   * Download Excel /report/pos/sold-items/export
   */
  static async downloadSoldItemsExcel(params?: {
    startDate?: string;
    endDate?: string;
  }): Promise<void> {
    const outletId = this.getActiveOutletId();
    const baseUrl = getErpApiBaseUrl();
    const token =
      localStorage.getItem("eal_erp_token") ||
      localStorage.getItem("eal_sso_token") ||
      "";

    const q = new URLSearchParams({ outlet_id: outletId });
    if (params?.startDate) q.set("start_date", params.startDate);
    if (params?.endDate) q.set("end_date", params.endDate);

    const res = await erpHttpRequest(
      `${baseUrl}${ERP_API_PATHS.reports.soldItemsExport}?${q}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );

    if (!res.ok) {
      throw new Error(
        `Gagal mengunduh Excel item terjual (HTTP ${res.status})`,
      );
    }

    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `Sold_Items_Report_${new Date().toISOString().split("T")[0]}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(blobUrl);
  }

  /**
   * GET /pos/eod-closing/snapshot
   */
  static async getEodSnapshot(params?: {
    businessDate?: string;
    scope?: "shift" | "day";
    cashierShiftId?: string;
  }): Promise<{ ok: boolean; message: string; snapshot?: EodClosingSnapshot }> {
    try {
      const outletId = this.getActiveOutletId();
      const q = new URLSearchParams({
        outlet_id: outletId,
        business_date:
          params?.businessDate || new Date().toISOString().split("T")[0],
        scope: params?.scope || "shift",
      });
      if (params?.cashierShiftId)
        q.set("cashier_shift_id", params.cashierShiftId);

      const res = await erpFetch(`${ERP_API_PATHS.eodClosing.snapshot}?${q}`);
      if (!res.ok || !res.data) {
        return { ok: false, message: res.message };
      }

      const d = res.data;
      const snapshot: EodClosingSnapshot = {
        business_date:
          d.business_date || new Date().toISOString().split("T")[0],
        outlet_id: d.outlet_id || outletId,
        outlet_name: d.outlet_name || d.site_name,
        cashier_name: d.cashier_name,
        cashier_shift_id: d.cashier_shift_id,
        scope: d.scope || "shift",
        opening_float: Number(d.opening_float || 0),
        gross_sales: Number(d.gross_sales || 0),
        discount_amount: Number(d.discount_amount || 0),
        refund_amount: Number(d.refund_amount || 0),
        net_sales: Number(d.net_sales || 0),
        transaction_count: Number(d.transaction_count || 0),
        cash_amount: Number(d.cash_amount || 0),
        qris_amount: Number(d.qris_amount || 0),
        edc_amount: Number(d.edc_amount || 0),
        App_coin_amount: Number(d.App_coin_amount || 0),
        total_payment: Number(d.total_payment || 0),
        expected_cash: Number(
          d.expected_cash ||
            Number(d.opening_float || 0) + Number(d.cash_amount || 0),
        ),
        payment_summary: Array.isArray(d.payment_summary)
          ? d.payment_summary
          : [],
      };

      return { ok: true, message: res.message, snapshot };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || "Gagal memuat snapshot EOD closing",
      };
    }
  }

  /**
   * POST /pos/eod-closing
   */
  static async submitEodClosing(payload: SubmitEodClosingPayload): Promise<{
    ok: boolean;
    message: string;
    eodNumber?: string;
  }> {
    try {
      const res = await erpFetch(ERP_API_PATHS.eodClosing.submit, {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          site_name: payload.site_name || "SakuPOS - Retail",
          cash_in: 0,
          cash_out: 0,
          cash_drop: 0,
          cash_refund: payload.refund_amount || 0,
          cash_denominations: payload.cash_denominations || [],
          payment_summary: payload.payment_summary || [
            {
              payment_method: "CASH",
              amount: payload.cash_amount,
              transaction_count: 1,
            },
            {
              payment_method: "QRIS",
              amount: payload.qris_amount,
              transaction_count: 1,
            },
            {
              payment_method: "EDC",
              amount: payload.edc_amount,
              transaction_count: 1,
            },
          ],
          App_coin_used_count: 0,
          App_coin_used: payload.App_coin_amount || 0,
          App_coin_ledger_deduction: payload.App_coin_amount || 0,
          App_coin_variance: 0,
          App_coin_rate: 1,
          App_coin_equivalent_value: payload.App_coin_amount || 0,
          App_coin_status: "MATCHED",
          refund_count: payload.refund_amount > 0 ? 1 : 0,
          void_count: 0,
          void_amount: 0,
          discount_count: payload.discount_amount > 0 ? 1 : 0,
          pending_transaction_count: 0,
          failed_transaction_count: 0,
          cashier_confirmation: true,
          cashier_confirmation_at: new Date().toISOString(),
        }),
      });

      return {
        ok: res.ok,
        message:
          res.message ||
          (res.ok
            ? "Penutupan EOD berhasil dikirim ke ERP."
            : "Gagal submit EOD"),
        eodNumber: res.data?.eod_number || res.data?.eod_id,
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || "Gagal mengirim penutupan EOD ke server ERP",
      };
    }
  }
}
