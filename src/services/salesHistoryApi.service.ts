/**
 * Sales History API Service (EAL-POS ERP)
 * Endpoints integrated:
 * 1. GET /pos-sales?page&limit&outletId&status
 * 2. GET /pos-sales/by-trx/:trxCode
 * 3. GET /pos-sales/:trx_code/invoice
 *
 * Includes SQLite offline caching fallback mechanism.
 */

import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import { sqliteDB } from "../db/sqliteStorage";
import { isLegacyLocalInvoiceNumber } from "../utils/localTrxCode.util";
import { buildErpAuthHeaders, erpHttpRequest } from "./erpHttpClient";
import { OutletApiService } from "./outletApi.service";
import { Sale, SaleItem } from "../types";
import { appLogger } from "../libs/appLogger";
import {
  applyRetailInclusiveTaxToSale,
  resolveRetailTaxBreakdownFromItemLines,
} from "../utils/productPricing.util";
import {
  attachLocalSaleForReceipt,
  enrichSaleItemsWithCatalogNames,
  extractErpTrxCodeFromSale,
  mergeSaleForReceipt,
  saleHasUsefulLineItems,
} from "../utils/saleReceiptItems.util";
import {
  isErpListMirrorSale,
  isMachineOriginatedSale,
} from "../utils/machineSalesFilter.util";
import { getLocalTodayCompletedSales } from "../utils/dashboardLocalMerge.util";
import { normalizePosSalesListResponse } from "../utils/posSalesList.util";
import {
  erpPaymentLineToSyntheticMethod,
  tryResolveErpPaymentMethodMode,
} from "../utils/erpPaymentMethod.util";

const LOG = "SalesHistoryApi";

function unwrapErpEnvelope<T>(body: unknown): T {
  if (body && typeof body === "object" && "data" in body) {
    const record = body as { data?: T };
    if (record.data !== undefined && record.data !== null) {
      return record.data;
    }
  }
  return body as T;
}

function enrichInvoiceProductNames(
  invoice: PosSaleInvoiceResponse,
): PosSaleInvoiceResponse {
  const catalogNames = new Map(
    sqliteDB.getProducts().map((product) => [product.id, product.name]),
  );

  const items = (invoice.items || []).map((line) => {
    const qty = line.qty ?? (line as { quantity?: number }).quantity ?? 1;
    const resolvedName =
      (line.product_name && String(line.product_name).trim()) ||
      catalogNames.get(line.product_id) ||
      undefined;

    return {
      ...line,
      qty,
      product_name: resolvedName,
    };
  });

  return { ...invoice, items };
}

export interface PosPaymentLine {
  id?: string;
  payment_method?: string;
  payment_method_id?: string;
  payment_method_name?: string;
  amount?: number;
  payment_amount?: number;
  status?: string;
  is_redenominated?: boolean;
  conversion_rate?: number;
}

export interface RawPosSale {
  id: string;
  created_at?: string;
  updated_at?: string;
  trx_code: string;
  customer_id?: string | null;
  wristband_id?: string | null;
  total_amount?: number;
  amount?: string | number;
  is_redenominated?: boolean;
  conversion_rate?: string | number;
  rounding_difference?: string | number;
  amount_paid?: string | number;
  change_amount?: string | number;
  status?: "paid" | "unpaid" | "cancelled" | string;
  cashier_id?: string;
  outlet_id?: string;
  outlet_name?: string;
  dining_option?: string | null;
  sale_date?: string;
  member_id?: string | null;
  company_id?: string;
  notes?: string | null;
  customer_name?: string | null;
  cashier_shift_id?: string;
  coin_amount?: number | null;
  total_items?: number;
  payments?: PosPaymentLine[];
  cashier_name?: string;
  tax_percent?: number;
  items?: Array<{
    id?: string;
    product_id?: string;
    product_name?: string;
    quantity?: number;
    unit_price?: string | number;
    total_price?: string | number;
    discount?: string | number;
    notes?: string;
  }>;
}

export interface PosSalesListResponse {
  data: Array<{ sale: RawPosSale } | RawPosSale>;
  meta?: {
    currentPage?: number;
    lastPage?: number;
    total?: number;
    page?: number;
    limit?: number;
  };
}

export interface PosSaleByTrxResponse {
  sale: RawPosSale;
  items?: Array<{
    id: string;
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price: string | number;
    total_price: string | number;
    discount?: string | number;
    notes?: string;
    type_name?: string;
    category_name?: string;
  }>;
  summary?: {
    subtotal?: number;
    surcharge?: number;
    pnbp?: number;
    dpp_before_disc?: number;
    adj_price_after_disc?: number;
    vip?: number;
    promo?: number;
    voucher?: number;
    dpp_after_disc?: number;
    dpp_discount?: number;
    dpp?: number;
    service?: number;
    tax?: number;
    tax_rate?: number;
    grand_total?: number;
    coin_amount?: number;
    rounding_difference?: number;
  };
  transaction?: {
    id?: string;
    method?: string;
    amount?: number;
    timestamp?: string;
    ref_code?: string;
    payment_reference?: string;
    edc_reference_number?: string;
  };
}

export interface PosSaleInvoiceResponse {
  invoice_id: string;
  outlet?: string;
  cashier_id?: string;
  cashier_name?: string;
  payment_method?: string;
  status?: string;
  total?: string | number;
  created_at?: string;
  items?: Array<{
    product_id: string;
    product_name?: string;
    qty: number;
    unit_price: string | number;
    total_price: string | number;
  }>;
}

export interface FetchSalesParams {
  page?: number;
  limit?: number;
  outlet_id?: string;
  status?: string;
  search?: string;
  start_date?: string;
  end_date?: string;
  cashier_shift_id?: string;
  /** Riwayat «Semua transaksi toko»: hanya baris ERP, tanpa merge/fallback SQLite. */
  erp_list_only?: boolean;
}

export interface SalesHistoryAggregate {
  paidCount: number;
  unpaidCount: number;
  totalAmount: number;
}

export interface SalesHistoryResult {
  sales: Sale[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  isOffline: boolean;
  meta?: unknown;
  /** Ringkasan semua baris yang lolos filter (bukan hanya halaman aktif). */
  aggregate?: SalesHistoryAggregate;
}

type ByTrxItemRow = NonNullable<PosSaleByTrxResponse["items"]>[number];

function readByTrxItemRows(json: PosSaleByTrxResponse): ByTrxItemRow[] {
  if (Array.isArray(json.items) && json.items.length > 0) {
    return json.items;
  }
  const saleRecord = json.sale as RawPosSale & { items?: unknown[] };
  if (Array.isArray(saleRecord.items) && saleRecord.items.length > 0) {
    return saleRecord.items as ByTrxItemRow[];
  }
  return [];
}

function mapByTrxRowsToSaleItems(rows: ByTrxItemRow[]): SaleItem[] {
  return enrichSaleItemsWithCatalogNames(
    rows.map((it, idx) => {
      const row = it as Record<string, unknown>;
      const productName = String(row.product_name ?? row.productName ?? "");
      const unitPrice = Number(row.unit_price ?? row.unitPrice ?? 0);
      const qty = Number(row.quantity ?? row.qty ?? 1);
      const totalPrice = Number(
        row.total_price ?? row.totalPrice ?? unitPrice * qty,
      );
      return {
        id: String(row.id || `item-${idx}`),
        productId: String(row.product_id ?? row.productId ?? ""),
        productName,
        barcode: "",
        unitPurchasePrice: 0,
        unitSellingPrice: unitPrice,
        quantity: qty,
        totalPrice,
      };
    }),
  );
}

function mapPosListRowItems(items: unknown[] | undefined): SaleItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  return items.map((it, idx) => {
    const row = it as Record<string, unknown>;
    const unitPrice = Number(row.unit_price ?? 0);
    const qty = Number(row.quantity ?? 1);
    return {
      id: String(row.id || `item-${idx}`),
      productId: String(row.product_id || ""),
      productName: String(row.product_name || ""),
      barcode: "",
      unitPurchasePrice: 0,
      unitSellingPrice: unitPrice,
      quantity: qty,
      totalPrice: Number(row.total_price ?? unitPrice * qty),
    };
  });
}

function aggregateSalesRows(sales: Sale[]): SalesHistoryAggregate {
  let paidCount = 0;
  let unpaidCount = 0;
  let totalAmount = 0;
  for (const s of sales) {
    totalAmount += s.totalAmount || 0;
    const paid = s.status === "Completed" || s.paymentStatus === "Paid";
    const unpaid = s.paymentStatus === "Pending" && s.status !== "Completed";
    if (unpaid) unpaidCount += 1;
    else if (paid) paidCount += 1;
  }
  return { paidCount, unpaidCount, totalAmount };
}

export type SalesHistoryListMode = "local_today" | "erp";

function getApiBaseUrl(): string {
  if (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL) {
    return import.meta.env.VITE_API_URL.replace(/\/+$/, "");
  }
  return "";
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  return buildErpAuthHeaders("jwt-or-eagle");
}

function saleHistoryKey(sale: Sale): string {
  return (sale.invoiceNumber || sale.id).trim().toLowerCase();
}

/** Penjualan yang belum (atau gagal) masuk ERP — harus tetap tampil di Sales History. */
function isLocalPendingSale(sale: Sale): boolean {
  const sync = sale.erpSyncStatus;
  if (sync === "pending" || sync === "failed" || sync === "syncing") {
    return true;
  }
  if (sale.source === "local" && sync !== "synced") {
    return true;
  }
  if (isLegacyLocalInvoiceNumber(sale.invoiceNumber || "")) {
    return true;
  }
  return false;
}

/** Format tanggal lokal perangkat sebagai YYYY-MM-DD (konsisten dengan start_date/end_date yang dikirim ke ERP). */
function toLocalDateStr(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function filterSalesForHistoryParams(
  sales: Sale[],
  params: FetchSalesParams,
  outletId?: string,
): Sale[] {
  let filtered = sales;

  if (outletId) {
    filtered = filtered.filter((s) => !s.branchId || s.branchId === outletId);
  }

  if (params.start_date || params.end_date) {
    filtered = filtered.filter((s) => {
      if (!s.dateTime) return false;
      const saleDateStr = toLocalDateStr(s.dateTime);
      if (params.start_date && saleDateStr < params.start_date) return false;
      if (params.end_date && saleDateStr > params.end_date) return false;
      return true;
    });
  }

  if (params.status && params.status !== "All" && params.status !== "all") {
    const sLower = params.status.toLowerCase();
    filtered = filtered.filter((s) => {
      if (sLower === "paid")
        return s.status === "Completed" || s.paymentStatus === "Paid";
      if (sLower === "unpaid")
        return s.paymentStatus === "Pending" && s.status !== "Cancelled";
      if (sLower === "cancelled") return s.status === "Cancelled";
      if (sLower === "refunded") return s.status === "Refunded";
      if (sLower === "partial_refund" || sLower === "partially_refunded") {
        return s.status === "Partially Refunded";
      }
      return true;
    });
  }

  if (params.search) {
    const q = params.search.toLowerCase();
    filtered = filtered.filter(
      (s) =>
        s.invoiceNumber.toLowerCase().includes(q) ||
        (s.customerName && s.customerName.toLowerCase().includes(q)) ||
        (s.customerPhone && s.customerPhone.includes(q)) ||
        (s.cashierName && s.cashierName.toLowerCase().includes(q)),
    );
  }

  return filtered;
}

/** History lokal: satu baris per sale id. Nomor faktur boleh sama setelah ERP mengganti trx_code. */
function dedupeLocalSalesById(sales: Sale[]): Sale[] {
  const seen = new Set<string>();
  const result: Sale[] = [];
  for (const sale of sales) {
    const key = (sale.id || sale.invoiceNumber || "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(sale);
  }
  return result;
}

/** Dedup berbasis invoice/trx_code — pertahankan kemunculan pertama. */
function dedupeByInvoiceKey(sales: Sale[]): Sale[] {
  const seen = new Set<string>();
  const result: Sale[] = [];
  for (const s of sales) {
    const key = saleHistoryKey(s);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(s);
  }
  return result;
}

function mergeErpPageWithLocalPending(
  erpSales: Sale[],
  params: FetchSalesParams,
  outletId?: string,
  page = 1,
): { sales: Sale[]; localOnlyCount: number } {
  // ERP adalah source of truth; dedup dulu jaga-jaga kalau response ERP sendiri
  // mengandung baris duplikat (mis. akibat bug duplikasi EDC lama sebelum diperbaiki).
  const dedupedErp = dedupeByInvoiceKey(erpSales);
  const erpKeys = new Set(dedupedErp.map(saleHistoryKey));
  const localOnly = dedupeByInvoiceKey(
    filterSalesForHistoryParams(
      sqliteDB.getSales().filter(isLocalPendingSale),
      params,
      outletId,
    ).filter((s) => !erpKeys.has(saleHistoryKey(s))),
  );

  localOnly.forEach((s) => {
    if (!s.source) s.source = "local";
  });

  const merged = page === 1 ? [...localOnly, ...dedupedErp] : dedupedErp;
  merged.sort(
    (a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime(),
  );

  return { sales: merged, localOnlyCount: localOnly.length };
}

/**
 * Konversi RawPosSale (dari ERP) menjadi objek Sale standar POS
 */
export function mapErpSaleToLocalSale(
  raw: RawPosSale,
  defaultItems: SaleItem[] = [],
): Sale {
  const totalAmount = Number(raw.total_amount ?? raw.amount ?? 0);
  const amountPaid = Number(raw.amount_paid ?? totalAmount);
  const changeAmount = Number(raw.change_amount ?? 0);

  // Deteksi metode pembayaran. Default 'Unknown' (bukan 'Cash') saat data payments
  // dari ERP kosong — menampilkan "Cash" di sini tanpa bukti payment record bisa
  // menyesatkan laporan (lihat BUG_REPORT_TRANSAKSI.md, bug #3).
  let paymentMode: Sale["paymentMode"] = "Unknown";
  let paymentNote = "";
  let edcBank = "";

  const payments = raw.payments || [];
  if (payments.length > 0) {
    const firstPay = payments[0];
    const synthetic = erpPaymentLineToSyntheticMethod({
      payment_method: firstPay.payment_method,
      payment_method_name: firstPay.payment_method_name,
      payment_method_type: (firstPay as { payment_method_type?: string })
        .payment_method_type,
    });
    const billingMode = tryResolveErpPaymentMethodMode(synthetic);
    if (billingMode === "Wristband") {
      paymentMode = "Wristband";
      paymentNote = firstPay.payment_method_name || "Store Coin (Wristband)";
    } else if (billingMode === "Cash") {
      paymentMode = "Cash";
    } else if (billingMode === "QRIS" || billingMode === "UPI") {
      paymentMode = "QRIS";
      paymentNote = firstPay.payment_method_name || "QRIS";
    } else if (billingMode === "Card") {
      paymentMode = "Card";
      paymentNote = firstPay.payment_method_name || "Kartu Debit";
      edcBank = firstPay.payment_method_name || synthetic.name || "";
    } else if (billingMode === "Credit") {
      paymentMode = "Credit";
      paymentNote = firstPay.payment_method_name || "Kartu Kredit";
      edcBank = firstPay.payment_method_name || synthetic.name || "";
    }

    if (payments.length > 1) {
      paymentMode = "Split";
      paymentNote = payments
        .map(
          (p) =>
            `${p.payment_method_name || p.payment_method}: Rp${Number(p.amount || 0).toLocaleString()}`,
        )
        .join(", ");
    }
  }

  // Normalisasi Status
  let status: Sale["status"] = "Completed";
  const rawStatus = (raw.status || "").toLowerCase();
  if (rawStatus === "unpaid" || rawStatus === "pending") {
    status = "Completed"; // Untuk display kompatibel jika diperlukan, atau tandai khusus
  } else if (rawStatus === "cancelled" || rawStatus === "void") {
    status = "Cancelled";
  } else if (rawStatus === "refunded") {
    status = "Refunded";
  }

  // Petakan items jika tersedia di raw response
  const items: SaleItem[] =
    raw.items && raw.items.length > 0
      ? raw.items.map((it, idx) => ({
          id: it.id || `item-${idx}`,
          productId: it.product_id || "",
          productName: it.product_name || "Barang POS",
          barcode: "",
          unitPurchasePrice: 0,
          unitSellingPrice: Number(it.unit_price ?? 0),
          quantity: Number(it.quantity ?? 1),
          totalPrice: Number(
            it.total_price ??
              Number(it.unit_price ?? 0) * Number(it.quantity ?? 1),
          ),
        }))
      : defaultItems;

  const existingLocal = sqliteDB.getSaleByInvoice(raw.trx_code || "");
  if (
    existingLocal &&
    (existingLocal.originatedOnTerminal === true ||
      (existingLocal.taxAmount || 0) > 0) &&
    saleHasUsefulLineItems(existingLocal)
  ) {
    return {
      ...existingLocal,
      invoiceNumber: raw.trx_code || existingLocal.invoiceNumber,
      dateTime: raw.created_at || raw.sale_date || existingLocal.dateTime,
      customerName: raw.customer_name || existingLocal.customerName,
      cashierName: raw.cashier_name || existingLocal.cashierName,
      receivedAmount: amountPaid,
      changeAmount,
      paymentMode:
        paymentMode !== "Unknown" ? paymentMode : existingLocal.paymentMode,
      paymentNote: paymentNote || existingLocal.paymentNote,
      edcBank: edcBank || existingLocal.edcBank,
      status,
      notes: raw.notes || existingLocal.notes,
      paymentStatus:
        rawStatus === "paid" ? "Paid" : existingLocal.paymentStatus,
      source: "erp",
    };
  }

  const roundingFromErp = Number(raw.rounding_difference ?? NaN);
  const amounts = resolveRetailTaxBreakdownFromItemLines(
    items,
    totalAmount,
    0,
    10,
    Number.isFinite(roundingFromErp) ? roundingFromErp : undefined,
  );

  return {
    id: raw.id,
    invoiceNumber: raw.trx_code || `INV-${raw.id.slice(0, 8)}`,
    dateTime: raw.created_at || raw.sale_date || new Date().toISOString(),
    branchId: raw.outlet_id,
    customerId: raw.customer_id || undefined,
    customerName: raw.customer_name || "Walk-in Customer",
    items,
    subtotal: amounts.subtotal,
    taxAmount: amounts.taxAmount,
    taxPercent: amounts.taxPercent,
    discountAmount: 0,
    roundingAmount: amounts.roundingAmount,
    totalAmount: amounts.totalAmount,
    receivedAmount: amountPaid,
    changeAmount,
    paymentMode,
    totalProfit: 0,
    status,
    notes: raw.notes || "",
    cashierName: raw.cashier_name || "Kasir",
    paymentNote,
    edcBank,
    paymentStatus: rawStatus === "paid" ? "Paid" : "Pending",
    source: "erp",
    erpSyncStatus:
      rawStatus === "paid" ||
      rawStatus === "cancelled" ||
      rawStatus === "void" ||
      rawStatus === "refunded"
        ? "synced"
        : undefined,
  };
}

export class SalesHistoryApiService {
  /**
   * Daftar penjualan hanya dari SQLite (tanpa merge halaman ERP).
   * Default: filter tanggal hari ini (timezone perangkat).
   */
  static fetchLocalSalesHistory(
    params: FetchSalesParams = {},
  ): SalesHistoryResult {
    sqliteDB.ensureNativeSalesHydrated();
    sqliteDB.tagLegacyMachineSalesAsOriginated();

    const page = params.page && params.page > 0 ? params.page : 1;
    const limit = params.limit && params.limit > 0 ? params.limit : 20;

    const today = toLocalDateStr(new Date());
    const startDate = params.start_date || today;
    const endDate = params.end_date || today;

    // SQLite lokal saja (tanpa panggilan ERP — pusat ada di tab «Semua transaksi toko»).
    const filtered = dedupeLocalSalesById(
      filterSalesForHistoryParams(
        getLocalTodayCompletedSales().filter((s) => !isErpListMirrorSale(s)),
        { ...params, start_date: startDate, end_date: endDate },
      ),
    );

    filtered.sort(
      (a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime(),
    );

    const total = filtered.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const startIdx = (page - 1) * limit;
    const paginatedSales = filtered
      .slice(startIdx, startIdx + limit)
      .map((s) => ({
        ...s,
        source: (s.source || "local") as "erp" | "local",
      }));

    return {
      sales: paginatedSales,
      total,
      page,
      limit,
      totalPages,
      isOffline: true,
      aggregate: aggregateSalesRows(filtered),
    };
  }

  /** Tarik /pos-sales hanya untuk perbarui invoice yang sudah ada di SQLite (tanpa insert baru). */
  static async syncErpSalesToCache(outletId?: string): Promise<void> {
    try {
      await this.fetchSales({
        page: 1,
        limit: 100,
        outlet_id: outletId,
        status: "All",
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Gagal cache penjualan ERP";
      appLogger.debug(LOG, `syncErpSalesToCache: ${message}`);
    }
  }

  /** Simpan satu transaksi ERP ke grocery_pos_sales_v2 (pulihkan baris yang hilang di mesin). */
  static persistErpDetailAsLocalSale(
    rawSale: PosSaleByTrxResponse["sale"],
    mappedItems: SaleItem[],
  ): boolean {
    if (!rawSale?.trx_code?.trim() || mappedItems.length === 0) {
      return false;
    }
    const trxKey = rawSale.trx_code.trim();
    if (sqliteDB.getSaleByInvoice(trxKey)) {
      return true;
    }

    const rawStatus = (rawSale.status || "").toLowerCase();
    let mapped = mapErpSaleToLocalSale(rawSale, mappedItems);
    mapped = {
      ...mapped,
      invoiceNumber: trxKey,
      originatedOnTerminal: true,
      source: "local",
      erpSyncStatus: "synced",
      notes: mapped.notes?.trim()
        ? mapped.notes
        : `Sinkron dari ERP (${trxKey})`,
      paymentStatus:
        rawStatus === "paid" || mapped.paymentStatus === "Paid"
          ? "Paid"
          : mapped.paymentStatus,
      status:
        rawStatus === "paid"
          ? "Completed"
          : rawStatus === "cancelled" || rawStatus === "void"
            ? "Cancelled"
            : rawStatus === "refunded"
              ? "Refunded"
              : mapped.status,
    };

    sqliteDB.cacheErpSales([mapped], { insertNewRows: true });
    return Boolean(sqliteDB.getSaleByInvoice(trxKey));
  }

  /** Tarik by-trx (+ invoice jika perlu) lalu simpan ke SQLite lokal. */
  static async importErpTrxToLocalStorage(trxCode: string): Promise<boolean> {
    const trx = trxCode.trim();
    if (!trx) return false;
    if (sqliteDB.getSaleByInvoice(trx)) return true;

    if (!navigator.onLine) return false;

    try {
      await getAuthHeaders();
    } catch {
      return false;
    }

    const detail = await SalesHistoryApiService.fetchSaleByTrx(trx);
    if (sqliteDB.getSaleByInvoice(trx)) return true;

    if (!detail?.sale) return false;

    let mappedItems = mapByTrxRowsToSaleItems(readByTrxItemRows(detail));
    if (mappedItems.length === 0) {
      const inv = await SalesHistoryApiService.fetchSaleInvoice(trx);
      if (inv?.items?.length) {
        mappedItems = mapByTrxRowsToSaleItems(
          inv.items.map((line, idx) => ({
            id: line.product_id || `inv-${idx}`,
            product_id: line.product_id,
            product_name: line.product_name || "",
            quantity: line.qty,
            unit_price: line.unit_price,
            total_price: line.total_price,
          })),
        );
      }
    }

    const ok = SalesHistoryApiService.persistErpDetailAsLocalSale(
      detail.sale,
      mappedItems,
    );
    if (ok && typeof window !== "undefined") {
      window.dispatchEvent(new Event("sales_updated"));
    }
    return ok;
  }

  /** Insert ke SQLite lokal transaksi ERP yang belum ada di mesin (contoh seq 000001 hilang). */
  static async backfillLocalSalesFromErp(options?: {
    outletId?: string;
    startDate?: string;
    endDate?: string;
    max?: number;
  }): Promise<{ restored: string[]; failed: string[] }> {
    return SalesHistoryApiService.restoreMissingLocalSalesFromErp(options);
  }

  /**
   * Bandingkan daftar ERP (tanggal/outlet) dengan SQLite; impor trx yang belum ada di mesin.
   */
  static async restoreMissingLocalSalesFromErp(options?: {
    outletId?: string;
    startDate?: string;
    endDate?: string;
    max?: number;
  }): Promise<{ restored: string[]; failed: string[] }> {
    const restored: string[] = [];
    const failed: string[] = [];

    if (!navigator.onLine) {
      return { restored, failed };
    }

    try {
      await getAuthHeaders();
    } catch {
      return { restored, failed };
    }

    const outletId =
      options?.outletId ||
      OutletApiService.getActiveOutlet()?.id ||
      sqliteDB.getActiveBranch()?.id ||
      sqliteDB.getSettings()?.activeBranchId;

    const today = toLocalDateStr(new Date());
    const startDate = options?.startDate || today;
    const endDate = options?.endDate || today;
    const max = options?.max && options.max > 0 ? options.max : 50;

    let erpList: Sale[] = [];
    try {
      const res = await SalesHistoryApiService.fetchSales({
        page: 1,
        limit: 100,
        outlet_id: outletId,
        start_date: startDate,
        end_date: endDate,
        status: "All",
        erp_list_only: true,
      });
      erpList = res.sales;
    } catch (err: unknown) {
      appLogger.warn(
        LOG,
        "restoreMissingLocalSalesFromErp: gagal tarik daftar ERP",
        err,
      );
      return { restored, failed };
    }

    for (const row of erpList) {
      if (restored.length >= max) break;
      const trx = (row.invoiceNumber || "").trim();
      if (!trx) continue;
      if (sqliteDB.getSaleByInvoice(trx)) continue;

      try {
        const ok = await SalesHistoryApiService.importErpTrxToLocalStorage(trx);
        if (ok) {
          restored.push(trx);
        } else {
          failed.push(trx);
        }
      } catch {
        failed.push(trx);
      }
    }

    return { restored, failed };
  }

  /**
   * 1. GET /pos-sales?page&limit&outletId&status
   * Online: Ambil dari API ERP dan simpan/cache ke SQLite.
   * Offline: Ambil langsung dari SQLite lokal dengan filter yang sama.
   */
  static async fetchSales(
    params: FetchSalesParams = {},
  ): Promise<SalesHistoryResult> {
    const page = params.page && params.page > 0 ? params.page : 1;
    const limit = params.limit && params.limit > 0 ? params.limit : 20;
    const outletId =
      params.outlet_id ||
      OutletApiService.getActiveOutlet()?.id ||
      sqliteDB.getActiveBranch()?.id ||
      sqliteDB.getSettings()?.activeBranchId ||
      (typeof import.meta !== "undefined"
        ? import.meta.env?.VITE_OUTLET_ID
        : undefined);
    const baseUrl = getApiBaseUrl();

    const queryParams: Record<string, string> = {
      page: String(page),
      limit: String(limit),
      lengthPage: String(limit),
    };

    if (outletId) {
      queryParams["outletId"] = outletId;
    }
    if (params.cashier_shift_id) {
      queryParams["cashier_shift_id"] = params.cashier_shift_id;
    }
    if (params.status && params.status !== "All" && params.status !== "all") {
      queryParams["status"] = params.status.toLowerCase();
    }
    if (params.search) {
      queryParams["search"] = params.search.trim();
    }
    if (params.start_date) {
      queryParams["start_date"] = params.start_date;
    }
    if (params.end_date) {
      queryParams["end_date"] = params.end_date;
    }

    const query = new URLSearchParams(queryParams);
    const url = `${baseUrl}${ERP_API_PATHS.posSales.root}?${query.toString()}`;

    try {
      appLogger.debug(LOG, "Fetching sales from ERP:", url);
      const headers = await getAuthHeaders();
      const response = await erpHttpRequest(url, {
        method: "GET",
        headers,
        cache: "no-store",
      });

      if (!response.ok) {
        if (response.status === 304) {
          throw new Error(
            "HTTP 304 — respons cache kosong; muat ulang daftar penjualan",
          );
        }
        if (response.status === 429) {
          throw new Error("HTTP 429 Too Many Requests — ERP rate limit");
        }
        throw new Error(
          `HTTP error ${response.status}: ${response.statusText}`,
        );
      }

      const body: unknown = await response.json();
      const { rows, meta } = normalizePosSalesListResponse(body);

      const filteredRows = rows.filter((row) => {
        const s = row.sale;
        if (outletId) {
          const sOutlet =
            s.outlet_id ||
            (s as { outlet?: { id?: string } }).outlet?.id ||
            (s as { branch_id?: string }).branch_id;
          if (sOutlet && sOutlet !== outletId) return false;
        }
        if (
          params.cashier_shift_id &&
          s.cashier_shift_id &&
          s.cashier_shift_id !== params.cashier_shift_id
        ) {
          return false;
        }
        return true;
      });

      const mappedSales: Sale[] = filteredRows.map((row) => {
        const raw = row.sale as RawPosSale;
        const rowItems = mapPosListRowItems(row.items);
        const existingLocal = sqliteDB.getSaleByInvoice(raw.trx_code || raw.id);
        const defaultItems =
          rowItems.length > 0
            ? rowItems
            : existingLocal?.items?.length
              ? existingLocal.items
              : [];
        const mapped = mapErpSaleToLocalSale(raw, defaultItems);
        return { ...mapped, source: "erp" as const };
      });

      if (!params.erp_list_only) {
        try {
          sqliteDB.cacheErpSales(mappedSales, { insertNewRows: false });
        } catch (cacheErr) {
          appLogger.warn(LOG, "Failed to cache ERP sales to SQLite:", cacheErr);
        }
      }

      let mergedSales: Sale[];
      let localOnlyCount = 0;

      if (params.erp_list_only) {
        mergedSales = dedupeByInvoiceKey(mappedSales);
      } else {
        const merged = mergeErpPageWithLocalPending(
          mappedSales,
          params,
          outletId,
          page,
        );
        mergedSales = merged.sales;
        localOnlyCount = merged.localOnlyCount;

        if (mergedSales.length === 0 && page === 1) {
          const localFallback = dedupeByInvoiceKey(
            filterSalesForHistoryParams(sqliteDB.getSales(), params, outletId),
          );
          if (localFallback.length > 0) {
            mergedSales = localFallback.slice(0, limit).map((s) => ({
              ...s,
              source: (s.source || "local") as "erp" | "local",
            }));
            localOnlyCount = localFallback.length;
          }
        }
      }

      const erpTotal = meta?.total ?? mappedSales.length;
      const total = params.erp_list_only ? erpTotal : erpTotal + localOnlyCount;
      const erpLastPage =
        meta?.lastPage ?? Math.max(1, Math.ceil(erpTotal / limit) || 1);
      const totalPages = Math.max(erpLastPage, Math.ceil(total / limit) || 1);

      return {
        sales: mergedSales,
        total,
        page: meta?.currentPage ?? meta?.page ?? page,
        limit: meta?.limit ?? limit,
        totalPages: totalPages > 0 ? totalPages : 1,
        isOffline: false,
        meta,
        aggregate: aggregateSalesRows(mergedSales),
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "ERP request failed";
      appLogger.warn(LOG, "ERP sales fetch failed:", message);

      if (params.erp_list_only) {
        return {
          sales: [],
          total: 0,
          page,
          limit,
          totalPages: 1,
          isOffline: true,
          aggregate: { paidCount: 0, unpaidCount: 0, totalAmount: 0 },
        };
      }

      const filtered = dedupeByInvoiceKey(
        filterSalesForHistoryParams(sqliteDB.getSales(), params, outletId),
      );

      const total = filtered.length;
      const totalPages = Math.ceil(total / limit) || 1;
      const startIdx = (page - 1) * limit;
      const paginatedSales = filtered
        .slice(startIdx, startIdx + limit)
        .map((s) => ({
          ...s,
          source: (s.source || "local") as "erp" | "local",
        }));

      return {
        sales: paginatedSales,
        total,
        page,
        limit,
        totalPages,
        isOffline: true,
        aggregate: aggregateSalesRows(filtered),
      };
    }
  }

  static mapLocalSalePaymentStatusToErp(sale: Sale): string {
    if (sale.paymentStatus === "Paid" || sale.status === "Completed") {
      return "paid";
    }
    if (sale.status === "Cancelled" || sale.status === "Refunded") {
      return "cancelled";
    }
    return "unpaid";
  }

  static mapLocalSaleToTrxDetail(sale: Sale): PosSaleByTrxResponse {
    const settings = sqliteDB.getSettings();
    const normalized = applyRetailInclusiveTaxToSale(sale, {
      defaultTaxPercent: settings.defaultTaxPercent,
      showTaxOnReceipt: settings.showTaxOnReceipt,
    });
    return {
      sale: {
        id: normalized.id,
        trx_code: normalized.invoiceNumber,
        total_amount: normalized.totalAmount,
        amount_paid: normalized.receivedAmount,
        change_amount: normalized.changeAmount,
        status:
          SalesHistoryApiService.mapLocalSalePaymentStatusToErp(normalized),
        customer_name: normalized.customerName,
        cashier_name: normalized.cashierName,
        tax_percent: normalized.taxPercent,
        created_at: normalized.dateTime,
        outlet_id: normalized.branchId,
      },
      items: (normalized.items || []).map((it) => ({
        id: it.id,
        product_id: it.productId,
        product_name: it.productName,
        quantity: it.quantity,
        unit_price: it.unitSellingPrice,
        total_price: it.totalPrice,
      })),
      summary: {
        subtotal: normalized.subtotal,
        dpp: normalized.subtotal,
        tax: normalized.taxAmount,
        tax_rate: normalized.taxPercent,
        rounding_difference: normalized.roundingAmount,
        grand_total: normalized.totalAmount,
      },
    };
  }

  /**
   * 2. GET /pos-sales/by-trx/:trxCode
   * Mengambil rincian transaksi lengkap (termasuk item detail & breakdown)
   */
  static async fetchSaleByTrx(
    trxCode: string,
  ): Promise<PosSaleByTrxResponse | null> {
    const trxTrimmed = trxCode.trim();
    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.posSales.byTrx(trxTrimmed)}`;

    try {
      appLogger.debug(LOG, "GET /pos-sales/by-trx:", url);
      const headers = await getAuthHeaders();
      const response = await erpHttpRequest(url, { method: "GET", headers });

      if (!response.ok) {
        throw new Error(`HTTP error ${response.status}`);
      }

      const body: unknown = await response.json();
      const json = unwrapErpEnvelope<PosSaleByTrxResponse>(body);
      if (json?.sale) {
        const erpItemRows = readByTrxItemRows(json);
        const mappedItems: SaleItem[] = mapByTrxRowsToSaleItems(erpItemRows);

        const trxKey = (json.sale.trx_code || trxTrimmed).trim();
        const trxKeyLower = trxKey.toLowerCase();
        const local =
          sqliteDB.getSaleByInvoice(trxKey) ||
          sqliteDB.getSales().find((s) => {
            if (s.originatedOnTerminal !== true) return false;
            const inv = (s.invoiceNumber || "").trim().toLowerCase();
            if (inv === trxKeyLower) return true;
            const ref = (s.notes?.match(/Ref\s+lokal:\s*(\S+)/i)?.[1] || "")
              .trim()
              .toLowerCase();
            return ref === trxKeyLower;
          });
        const localPaidOnTerminal =
          local?.originatedOnTerminal === true &&
          (local.paymentStatus === "Paid" || local.status === "Completed");

        if (local && mappedItems.length > 0 && !saleHasUsefulLineItems(local)) {
          sqliteDB.patchSaleLineItems(local.id, mappedItems);
        } else if (!local && mappedItems.length > 0) {
          SalesHistoryApiService.persistErpDetailAsLocalSale(
            json.sale,
            mappedItems,
          );
        }

        const localAfterPatch = local
          ? sqliteDB.getSales().find((s) => s.id === local.id) || local
          : undefined;

        if (mappedItems.length > 0) {
          const saleHeader =
            localPaidOnTerminal && localAfterPatch
              ? {
                  ...json.sale,
                  status:
                    SalesHistoryApiService.mapLocalSalePaymentStatusToErp(
                      localAfterPatch,
                    ),
                  amount_paid: localAfterPatch.receivedAmount,
                  change_amount: localAfterPatch.changeAmount,
                }
              : json.sale;
          return {
            ...json,
            sale: saleHeader,
            items: erpItemRows.length > 0 ? erpItemRows : json.items,
          };
        }

        if (
          localPaidOnTerminal &&
          localAfterPatch &&
          saleHasUsefulLineItems(localAfterPatch)
        ) {
          return SalesHistoryApiService.mapLocalSaleToTrxDetail(
            localAfterPatch,
          );
        }
      }

      return json;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "request failed";
      appLogger.warn(
        LOG,
        `Failed to fetch sale by trx (${trxCode}), checking local cache:`,
        message,
      );

      const local = sqliteDB.getSaleByInvoice(trxCode);
      if (local) {
        return SalesHistoryApiService.mapLocalSaleToTrxDetail(local);
      }
      return null;
    }
  }

  /**
   * 3. GET /pos-sales/:trx_code/invoice
   * Mengambil invoice resmi dari ERP untuk representasi cetak
   */
  static async fetchSaleInvoice(
    trxCode: string,
  ): Promise<PosSaleInvoiceResponse | null> {
    const cleanTrx = encodeURIComponent(trxCode.trim());
    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.posSales.invoice(cleanTrx)}`;

    try {
      appLogger.debug(LOG, "GET /pos-sales/:trx_code/invoice:", url);
      const headers = await getAuthHeaders();
      const response = await erpHttpRequest(url, { method: "GET", headers });

      if (!response.ok) {
        throw new Error(`HTTP error ${response.status}`);
      }

      const body: unknown = await response.json();
      const payload = unwrapErpEnvelope<PosSaleInvoiceResponse>(body);
      return enrichInvoiceProductNames(payload);
    } catch (err: any) {
      appLogger.warn(
        LOG,
        `Failed to fetch sale invoice (${trxCode}):`,
        err?.message,
      );
      return null;
    }
  }

  /**
   * Lengkapi item struk dari by-trx ERP + katalog lokal bila baris kosong.
   */
  static async hydrateSaleForReceipt(sale: Sale): Promise<Sale> {
    const base = attachLocalSaleForReceipt(sale);
    const withCatalogNames = mergeSaleForReceipt(base, base.items || []);
    const trxCode = extractErpTrxCodeFromSale(base);
    const needsErpLines = !saleHasUsefulLineItems(withCatalogNames);

    if (!trxCode || !needsErpLines) {
      return withCatalogNames;
    }

    const detail = await SalesHistoryApiService.fetchSaleByTrx(trxCode);
    let detailItems = detail?.items;

    if (!detailItems || detailItems.length === 0) {
      const inv = await SalesHistoryApiService.fetchSaleInvoice(trxCode);
      if (inv?.items?.length) {
        detailItems = inv.items.map((line, idx) => ({
          id: line.product_id || `inv-${idx}`,
          product_id: line.product_id,
          product_name: line.product_name || "",
          quantity: line.qty,
          unit_price: line.unit_price,
          total_price: line.total_price,
        }));
      }
    }

    if (!detailItems || detailItems.length === 0) {
      return withCatalogNames;
    }

    const mapped = mapByTrxRowsToSaleItems(detailItems as ByTrxItemRow[]);

    const hydrated = mergeSaleForReceipt(withCatalogNames, mapped);
    const patchKey = base.id || base.invoiceNumber || trxCode;
    sqliteDB.patchSaleLineItems(patchKey, hydrated.items);
    return hydrated;
  }

  /** Tarik baris item by-trx bila transaksi mesin/import belum punya detail baris. */
  static async ensureLocalSaleItemsFromErp(trxCode: string): Promise<void> {
    const trx = trxCode.trim();
    if (!trx) return;

    const local = sqliteDB.getSaleByInvoice(trx);
    if (local && saleHasUsefulLineItems(local)) {
      return;
    }

    try {
      await getAuthHeaders();
    } catch {
      return;
    }

    await SalesHistoryApiService.fetchSaleByTrx(trx);
  }

  /** Perbaiki backup/export: isi ulang item kosong dari ERP (mesin kasir saja, terbatas per batch). */
  static async hydrateMissingItemsForMachineSales(options?: {
    max?: number;
  }): Promise<number> {
    sqliteDB.tagLegacyMachineSalesAsOriginated();
    const max = options?.max && options.max > 0 ? options.max : 25;

    const candidates = sqliteDB.getSales().filter((sale) => {
      if (!isMachineOriginatedSale(sale)) return false;
      const trx = extractErpTrxCodeFromSale(sale);
      if (!trx) return false;
      return !saleHasUsefulLineItems(sale);
    });

    let hydrated = 0;
    for (const sale of candidates.slice(0, max)) {
      const trx = extractErpTrxCodeFromSale(sale);
      if (!trx) continue;
      await SalesHistoryApiService.fetchSaleByTrx(trx);
      hydrated += 1;
    }
    return hydrated;
  }
}
