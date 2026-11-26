/**
 * POS Billing API Service (EAL-POS ERP)
 * Implementasi Bertahap:
 * 1. GET /products/all-type?outlet_id=&sales_channel=retail
 * 2. GET /payment-methods?outlet_id=&usable_in=retail
 * 3. POST /pos-sales (Create sale unpaid)
 */

import { Product } from "../types";
import { sqliteDB, resolveProductBarcode } from "../db/sqliteStorage";
import { OutletApiService } from "./outletApi.service";
import { DEFAULT_CUSTOMER_NAME } from "../constants/customer";
import { mergePosSaleLineItems } from "../utils/posSaleSyncItems.util";
import { resolveCheckoutProductId } from "../utils/resolveCheckoutProductId";
import {
  clearPaymentIdempotencyKey,
  getOrCreatePaymentIdempotencyKey,
} from "../utils/checkoutIdempotency";
import {
  buildErpAuthHeaders,
  erpHttpRequest,
  getErpApiBaseUrl,
} from "./erpHttpClient";
import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import { appLogger } from "../libs/appLogger";
import {
  resolveProductDppPrice,
  resolveProductFinalPrice,
  resolveProductTaxPercent,
  DEFAULT_RETAIL_TAX_PERCENT,
} from "../utils/productPricing.util";

const LOG = "PosBillingApiService";

export interface ErpProductItem {
  id: string;
  name: string;
  sku?: string;
  barcode?: string;
  sale_price: number;
  price?: number;
  cost_price?: number;
  stock?: number;
  quantity?: number;
  is_sold_out?: boolean;
  sales_channel?: string[];
  product_type_id?: string;
  image_url?: string;
  category_name?: string;
  raw?: any;
}

export interface ErpProductTypeGroup {
  id: string;
  name: string;
  products: ErpProductItem[];
}

/**
 * Validasi apakah sebuah string merupakan UUID v4/v1 yang valid
 */
export function isUuid(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    id.trim(),
  );
}

export interface ErpPaymentMethod {
  id: string;
  key: string; // 'WRISTBAND', 'CASH', 'EDC_QRIS', 'EDC_DEBIT', 'EDC_KREDIT', etc.
  name: string;
  type?: string; // 'CASH', 'EWALLET', 'EDC'
  usable_in?: string[];
  is_active?: boolean;
  raw?: any;
}

export type PaymentMethodsSource = "erp" | "local_builtin" | "local_cache";

export interface PaymentMethodsFetchResult {
  methods: ErpPaymentMethod[];
  source: PaymentMethodsSource;
}

export interface CreatePosSaleItemInput {
  product_id: string;
  quantity: number;
  price?: number;
  notes?: string | null;
  selected_modifiers?: any[];
}

export interface CreatePosSalePayload {
  items: CreatePosSaleItemInput[];
  status?: "unpaid" | "paid" | string;
  outlet_id?: string;
  customer_name?: string | null;
  customer_id?: string | null;
  dining_option?: string | null;
  notes?: string | null;
  trx_code?: string | null;
  cashier_shift_id?: string | null;
  promotion_id?: string | null;
  promo_code?: string | null;
  discount_amount?: number | null;
}

export interface CreatePosSaleResponseData {
  id: string;
  trx_code: string;
  status: string;
  total_amount: number;
  coin_total_amount?: number;
  outlet_id: string;
  items: Array<{
    product_id: string;
    quantity: number;
    price: number;
    subtotal: number;
    product_name?: string;
  }>;
  raw?: any;
}

export function adaptErpProductToLocal(
  item: ErpProductItem,
  categoryName: string,
  outletId?: string,
): Product {
  const now = new Date().toISOString();
  const raw = item.raw ?? item;
  const finalPrice = resolveProductFinalPrice(raw);
  const dpp = resolveProductDppPrice(raw);
  const taxPercent = resolveProductTaxPercent(raw);
  const sellingPrice =
    finalPrice > 0
      ? finalPrice
      : dpp > 0
        ? Math.round(
            dpp * (1 + (taxPercent ?? DEFAULT_RETAIL_TAX_PERCENT) / 100),
          )
        : Number(item.sale_price ?? item.price ?? 0);
  const purchasePrice = Number(item.cost_price ?? 0);
  const stock = Number(item.stock ?? item.quantity ?? 0);

  return {
    id: String(item.id),
    erpProductId: String(item.id),
    syncStatus: "synced",
    name: item.name || "Produk Retail",
    category: categoryName || "Retail",
    parentCategoryId: item.product_type_id,
    barcode: resolveProductBarcode({
      id: item.id,
      name: item.name,
      barcode: item.barcode,
      sku: item.sku,
      raw: item.raw,
    }),
    purchasePrice: purchasePrice,
    sellingPrice: Math.round(sellingPrice),
    retailFinalPrice: finalPrice > 0 ? finalPrice : undefined,
    taxPercent,
    quantity: stock,
    supplierName: "App Distribution",
    branchId: outletId,
    imageUrl: item.image_url,
    createdAt: now,
    updatedAt: now,
  };
}

export class PosBillingApiService {
  /**
   * 1. GET /products/all-type?outlet_id=&sales_channel=retail
   * Mengambil semua tipe dan produk retail dari ERP
   */
  static async fetchRetailProducts(outletId?: string): Promise<{
    typeGroups: ErpProductTypeGroup[];
    flatProducts: Product[];
  }> {
    const activeOutletId =
      (outletId && /^[0-9a-f-]{36}$/i.test(outletId.trim())
        ? outletId.trim()
        : null) ||
      OutletApiService.resolveTerminalOutletId() ||
      undefined;

    if (!activeOutletId) {
      appLogger.warn(
        LOG,
        "fetchRetailProducts diskip: terminal belum terhubung ke UUID outlet ERP yang valid.",
      );
      return {
        typeGroups: [],
        flatProducts: [],
      };
    }

    const baseUrl = getErpApiBaseUrl();
    const queryParams: Record<string, string> = {
      sales_channel: "retail",
      outlet_id: activeOutletId,
    };
    const query = new URLSearchParams(queryParams);
    const url = `${baseUrl}${ERP_API_PATHS.products.allType}?${query.toString()}`;

    appLogger.debug(LOG, "GET /products/all-type URL:", url);
    const headers = await buildErpAuthHeaders("jwt-or-eagle");

    const response = await erpHttpRequest(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      throw new Error(
        `Gagal memuat katalog produk retail (HTTP ${response.status})`,
      );
    }

    const json = await response.json();
    const rawList: any[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.data)
        ? json.data
        : [];

    const typeGroups: ErpProductTypeGroup[] = [];
    const flatProducts: Product[] = [];

    // Cek apakah item di root array adalah produk langsung atau grup tipe produk
    const isDirectProductList =
      rawList.length > 0 &&
      ("final_price" in rawList[0] ||
        "unit_price" in rawList[0] ||
        !("products" in rawList[0]));

    if (isDirectProductList) {
      // 1. Format: Flat Array langsung dari ERP (e.g. 338 retail products)
      const groupMap = new Map<string, ErpProductItem[]>();

      for (const it of rawList) {
        const catName =
          (typeof it.category === "object" && it.category?.name) ||
          (typeof it.category === "string" && it.category) ||
          (typeof it.type === "object" && it.type?.name) ||
          "Retail";
        const typeId = String(
          it.type?.id || it.category?.id || it.product_type_id || "",
        );
        const sellingPrice = resolveProductDppPrice(it);
        const purchasePrice = Number(
          it.pricing?.cost_price ?? it.cost_price ?? 0,
        );
        const stock = Number(it.stock ?? it.quantity ?? 0);

        const parsedItem: ErpProductItem = {
          id: String(it.id),
          name: it.name || "Produk Retail",
          sku: it.sku,
          barcode: resolveProductBarcode({
            id: String(it.id),
            name: it.name,
            barcode: it.barcode,
            sku: it.sku,
            raw: it,
          }),
          sale_price: sellingPrice,
          price: sellingPrice,
          cost_price: purchasePrice,
          stock: stock,
          quantity: stock,
          is_sold_out: Boolean(it.is_sold_out),
          sales_channel: it.sales_channel || ["retail"],
          product_type_id: typeId,
          image_url: it.image || it.image_url,
          category_name: catName,
          raw: it,
        };

        if (!groupMap.has(catName)) {
          groupMap.set(catName, []);
        }
        groupMap.get(catName)!.push(parsedItem);

        flatProducts.push(
          adaptErpProductToLocal(parsedItem, catName, activeOutletId),
        );
      }

      for (const [groupName, items] of groupMap.entries()) {
        typeGroups.push({
          id: items[0]?.product_type_id || groupName,
          name: groupName,
          products: items,
        });
      }
    } else {
      // 2. Format: Array of Product Type Groups [{ id, name, products: [...] }]
      for (const group of rawList) {
        const typeId = String(group.id || "");
        const typeName = group.name || group.title || "General";
        const items: any[] = Array.isArray(group.products)
          ? group.products
          : [];

        const parsedItems: ErpProductItem[] = items.map((it: any) => {
          const sellingPrice = resolveProductDppPrice(it);
          return {
            id: String(it.id),
            name: it.name || it.title || "Produk",
            sku: it.sku,
            barcode: resolveProductBarcode({
              id: String(it.id),
              name: it.name || it.title,
              barcode: it.barcode,
              sku: it.sku,
              raw: it,
            }),
            sale_price: sellingPrice,
            price: sellingPrice,
            cost_price: Number(it.cost_price ?? 0),
            stock: Number(it.stock ?? it.quantity ?? 0),
            is_sold_out: Boolean(it.is_sold_out),
            sales_channel: it.sales_channel || ["retail"],
            product_type_id: typeId,
            image_url: it.image_url || it.image,
            category_name: typeName,
            raw: it,
          };
        });

        typeGroups.push({
          id: typeId,
          name: typeName,
          products: parsedItems,
        });

        for (const erpProduct of parsedItems) {
          flatProducts.push(
            adaptErpProductToLocal(erpProduct, typeName, activeOutletId),
          );
        }
      }
    }

    try {
      sqliteDB.applyErpCatalogPull(flatProducts);
      appLogger.debug(
        LOG,
        `[PosBillingApiService] Merge katalog ERP → SQLite (${flatProducts.length} baris).`,
      );
      window.dispatchEvent(new Event("products_updated"));
    } catch (syncErr) {
      appLogger.warn(LOG, "Gagal sinkronisasi produk ke SQLite:", syncErr);
    }

    return {
      typeGroups,
      flatProducts,
    };
  }

  /**
   * 2. GET /payment-methods?outlet_id=&usable_in=retail
   * Mengambil daftar metode pembayaran yang aktif dan usable_in=retail
   */
  static getBuiltInRetailPaymentMethods(): ErpPaymentMethod[] {
    return [
      {
        id: "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
        key: "edc_qris",
        name: "QRIS (EDC)",
        type: "EDC",
        usable_in: ["retail"],
        is_active: true,
      },
      {
        id: "af403904-b9be-43b2-8acc-0d39c30b9667",
        key: "cash",
        name: "CASH",
        type: "CASH",
        usable_in: ["retail"],
        is_active: true,
      },
      {
        id: "4a6bc7af-8b2e-427e-96f9-9609c6404e00",
        key: "edc_debit",
        name: "Card (EDC)",
        type: "EDC",
        usable_in: ["retail"],
        is_active: true,
      },
      {
        id: "e4607e70-8c6c-4080-9163-b5b712b7dc28",
        key: "edc_kredit",
        name: "Kredit (EDC)",
        type: "EDC",
        usable_in: ["retail"],
        is_active: true,
      },
      {
        id: "c3e0696d-09d3-428b-8e30-0df2982b8232",
        key: "wristband",
        name: "Store Coin",
        type: "EWALLET",
        usable_in: ["retail"],
        is_active: true,
      },
    ];
  }

  static clearErpPaymentMethodsCache(): void {
    try {
      localStorage.removeItem("erp_payment_methods");
    } catch (_) {
      /* ignore */
    }
  }

  static getCachedErpPaymentMethods(): ErpPaymentMethod[] {
    try {
      const cached = localStorage.getItem("erp_payment_methods");
      if (cached) {
        const parsed = JSON.parse(cached) as ErpPaymentMethod[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {
      /* ignore */
    }
    return [];
  }

  /**
   * Fallback saat offline / HTTP error: cache ERP terakhir yang sukses, lalu daftar bawaan POS.
   */
  static getDefaultPaymentMethods(): ErpPaymentMethod[] {
    const cached = this.getCachedErpPaymentMethods();
    if (cached.length > 0) return cached;
    return this.getBuiltInRetailPaymentMethods();
  }

  static async fetchPaymentMethods(
    outletId?: string,
  ): Promise<PaymentMethodsFetchResult> {
    const activeOutletId =
      outletId ||
      OutletApiService.getActiveOutlet()?.id ||
      sqliteDB.getActiveBranch()?.id ||
      sqliteDB.getSettings()?.activeBranchId;

    const baseUrl = getErpApiBaseUrl();
    const queryParams: Record<string, string> = {
      usable_in: "retail",
      limit: "50",
    };
    if (activeOutletId) {
      queryParams["outlet_id"] = activeOutletId;
    }
    const query = new URLSearchParams(queryParams);
    const url = `${baseUrl}${ERP_API_PATHS.paymentMethods.list}?${query.toString()}`;

    appLogger.debug(LOG, "GET /payment-methods URL:", url);
    const headers = await buildErpAuthHeaders("jwt-or-eagle");

    const response = await erpHttpRequest(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      appLogger.warn(
        LOG,
        `[PosBillingApiService] Gagal memuat payment methods (HTTP ${response.status}), menggunakan default.`,
      );
      const cached = this.getCachedErpPaymentMethods();
      if (cached.length > 0) {
        return { methods: cached, source: "local_cache" };
      }
      return {
        methods: this.getBuiltInRetailPaymentMethods(),
        source: "local_builtin",
      };
    }

    const json = await response.json();
    let rawList: unknown[] = [];
    if (Array.isArray(json?.data)) {
      for (const item of json.data) {
        if (
          item &&
          typeof item === "object" &&
          Array.isArray(
            (item as { payment_methods?: unknown[] }).payment_methods,
          )
        ) {
          rawList.push(
            ...(item as { payment_methods: unknown[] }).payment_methods,
          );
        } else {
          rawList.push(item);
        }
      }
    } else if (Array.isArray(json)) {
      rawList = json;
    }

    if (rawList.length === 0) {
      appLogger.warn(
        LOG,
        "ERP payment methods kosong — hapus cache lama, pakai daftar bawaan lokal.",
      );
      this.clearErpPaymentMethodsCache();
      return {
        methods: this.getBuiltInRetailPaymentMethods(),
        source: "local_builtin",
      };
    }

    appLogger.debug(
      LOG,
      `[PosBillingApiService] Berhasil memuat ${rawList.length} payment methods dari API ERP.`,
    );
    const methods = rawList
      .filter((item: unknown) => {
        const row = item as Record<string, unknown>;
        return (
          row.is_active !== false &&
          row.is_enabled !== false &&
          !row.is_maintenance
        );
      })
      .map((item: unknown): ErpPaymentMethod => {
        const row = item as Record<string, unknown>;
        const keyRaw = String(
          row.key || row.code || row.payment_method || row.id || "",
        ).toLowerCase();
        const labelRaw = String(
          row.label || row.name || row.title || row.key || "Metode Pembayaran",
        );
        const labelLower = labelRaw.toLowerCase();
        const inferredType =
          keyRaw.includes("qris") || labelLower.includes("qris")
            ? "QRIS"
            : keyRaw === "cash" ||
                labelLower.includes("cash") ||
                labelLower.includes("tunai")
              ? "CASH"
              : keyRaw === "wristband" ||
                  labelLower.includes("wristband") ||
                  labelLower.includes("coin")
                ? "EWALLET"
                : keyRaw.includes("kredit") || labelLower.includes("kredit")
                  ? "CREDIT_CARD"
                  : keyRaw.includes("debit") || labelLower.includes("debit")
                    ? "DEBIT_CARD"
                    : "EDC";
        return {
          id: String(row.id || row.key || ""),
          key: keyRaw,
          name: labelRaw,
          type: String(row.type || inferredType),
          usable_in: (row.usable_in as string[]) || ["retail"],
          is_active: row.is_active !== false && row.is_enabled !== false,
          raw: item,
        };
      });

    if (methods.length === 0) {
      this.clearErpPaymentMethodsCache();
      return {
        methods: this.getBuiltInRetailPaymentMethods(),
        source: "local_builtin",
      };
    }

    const getPriority = (m: ErpPaymentMethod): number => {
      const key = (m.key || "").toLowerCase();
      const name = (m.name || "").toLowerCase();
      const type = (m.type || "").toUpperCase();

      // 1. QRIS (EDC / Layar) HARUS selalu paling kiri / posisi 1
      if (
        type === "QRIS" ||
        type.includes("QRIS") ||
        type.includes("QR") ||
        key.includes("qris") ||
        key.includes("qr") ||
        name.includes("qris") ||
        name.includes("upi") ||
        name.includes("qr")
      ) {
        return 1;
      }

      // 2. CASH / Tunai
      if (
        key === "cash" ||
        (key.includes("cash") && !key.includes("qris")) ||
        type === "CASH" ||
        name.includes("tunai") ||
        (name.includes("cash") && !name.includes("qris"))
      ) {
        return 2;
      }

      // 4. Manual EDC
      const isManual =
        type === "MANUAL_EDC" ||
        key.includes("manual_edc") ||
        name.includes("manual_edc") ||
        name.includes("manual edc");
      if (isManual) {
        return 4;
      }

      // 3. Card / Debit EDC
      if (
        key.includes("debit") ||
        name.includes("debit") ||
        type === "DEBIT_CARD" ||
        (name.includes("card") && !name.includes("credit")) ||
        name.includes("kartu") ||
        (type === "EDC" && !name.includes("kredit") && !key.includes("kredit"))
      ) {
        return 3;
      }

      // 5. Kredit EDC
      if (
        key.includes("credit") ||
        key.includes("kredit") ||
        name.includes("credit") ||
        name.includes("kredit") ||
        type === "CREDIT_CARD"
      ) {
        return 5;
      }

      // 6. Wristband / Store Coin
      if (
        key === "wristband" ||
        type === "EWALLET" ||
        name.includes("coin") ||
        name.includes("wristband")
      ) {
        return 6;
      }

      return 50;
    };

    methods.sort((a, b) => {
      const diff = getPriority(a) - getPriority(b);
      if (diff !== 0) return diff;
      return (a.name || "").localeCompare(b.name || "");
    });

    try {
      localStorage.setItem("erp_payment_methods", JSON.stringify(methods));
    } catch (_) {
      /* ignore */
    }

    return { methods, source: "erp" };
  }

  /**
   * 3. POST /pos-sales
   * Membuat transaksi penjualan baru di POS ERP dengan status 'unpaid'
   * Mendapatkan trx_code resmi dari ERP (misal: POS-20261016-000123)
   */
  static async createPosSale(
    payload: CreatePosSalePayload,
  ): Promise<CreatePosSaleResponseData> {
    const baseUrl = getErpApiBaseUrl();
    const activeOutletId =
      payload.outlet_id ||
      OutletApiService.getActiveOutlet()?.id ||
      sqliteDB.getActiveBranch()?.id ||
      sqliteDB.getSettings()?.activeBranchId;

    if (!activeOutletId) {
      throw new Error(
        "Outlet aktif belum dipilih. Silakan pilih outlet terlebih dahulu.",
      );
    }

    if (!payload.items || payload.items.length === 0) {
      throw new Error("Keranjang belanja kosong. Masukkan minimal 1 produk.");
    }

    const allDbProducts = sqliteDB.getProducts();
    const mergedPayloadItems = mergePosSaleLineItems(
      payload.items.map((it) => ({
        product_id: it.product_id,
        quantity: it.quantity,
      })),
    );

    const requestBody = {
      items: mergedPayloadItems.map((it) => {
        let resolvedId = it.product_id.trim();
        const byLocalId = allDbProducts.find(
          (p) => p.id === resolvedId || p.erpProductId === resolvedId,
        );
        if (byLocalId) {
          resolvedId = resolveCheckoutProductId(byLocalId);
        }

        if (!isUuid(resolvedId)) {
          const match = allDbProducts.find(
            (p) =>
              p.barcode === resolvedId ||
              p.id === resolvedId ||
              p.name.toLowerCase() === resolvedId.toLowerCase(),
          );
          if (match) {
            resolvedId = resolveCheckoutProductId(match);
          } else {
            throw new Error(
              `Produk ID "${it.product_id}" bukan produk UUID dari katalog ERP. Silakan sinkronkan katalog ERP dengan tombol "Sync ERP" dan pilih produk resmi.`,
            );
          }
        }

        return {
          product_id: resolvedId,
          quantity: it.quantity,
          notes: null,
          selected_modifiers: [],
        };
      }),
      status: payload.status || "unpaid",
      outlet_id: activeOutletId,
      customer_name: payload.customer_name || DEFAULT_CUSTOMER_NAME,
      customer_id: payload.customer_id || null,
      dining_option: payload.dining_option || null,
      notes: payload.notes || "en-retail-pos",
      trx_code: payload.trx_code || null,
      promotion_id: payload.promotion_id || null,
      promo_code: payload.promo_code || null,
      discount_amount: payload.discount_amount || null,
      cashier_shift_id: (() => {
        if (payload.cashier_shift_id) return payload.cashier_shift_id;
        try {
          const shiftStr = localStorage.getItem("eal_active_shift");
          if (shiftStr) {
            const parsed = JSON.parse(shiftStr);
            if (parsed?.id) return parsed.id;
          }
        } catch (_) {}
        return null;
      })(),
    };

    const url = `${baseUrl}${ERP_API_PATHS.posSales.root}`;
    appLogger.debug(LOG, "POST /pos-sales URL:", url, "Payload:", requestBody);
    const headers = await buildErpAuthHeaders("jwt-only");

    const response = await erpHttpRequest(url, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
    });

    const json = await response.json().catch(() => null);

    if (!response.ok) {
      const errMsg =
        json?.message ||
        (Array.isArray(json?.errors)
          ? json.errors.join(", ")
          : `Gagal membuat order pos-sales (HTTP ${response.status})`);
      throw new Error(errMsg);
    }

    const data = json?.data || json;
    if (!data || !data.trx_code) {
      throw new Error(
        "Respon ERP tidak menyertakan kode transaksi (trx_code).",
      );
    }

    return {
      id: String(data.id || ""),
      trx_code: data.trx_code,
      status: data.status || "unpaid",
      total_amount: Number(data.total_amount || 0),
      coin_total_amount: Number(data.coin_total_amount || 0),
      outlet_id: data.outlet_id || activeOutletId,
      items: Array.isArray(data.items)
        ? data.items.map((it: any) => ({
            product_id: it.product_id,
            quantity: Number(it.quantity || 1),
            price: Number(it.price || 0),
            subtotal: Number(it.subtotal || 0),
            product_name: it.product_name || it.name,
          }))
        : [],
      raw: data,
    };
  }

  /**
   * 5. POST /pos-sales/payment-by-trx (E2 Kontrak ERP)
   * Memproses pembayaran transaksi ke ERP dengan header Idempotency-Key
   */
  static async paySaleByTrx(payload: {
    trx_code: string;
    payment_method_id: string; // 'CASH', 'wristband', 'EDC_DEBIT', 'EDC_CREDIT', 'QRIS', dll
    amount_paid: number;
    idempotency_key?: string;
    ref_code?: string | null;
    nfc_code?: string | null;
    enrypted_key?: string | null;
    edc_approval_code?: string | null;
    edc_rrn?: string | null;
    edc_masked_card?: string | null;
    gateway_payment_id?: string | null;
  }): Promise<{
    sale: {
      trx_code: string;
      status: string;
      total_amount: number;
      paid_at?: string;
    };
    wallet_balance?: number;
    remaining_balance?: number;
    payment_id?: string;
    raw?: any;
  }> {
    const baseUrl = getErpApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.posSales.paymentByTrx}`;
    const headers = await buildErpAuthHeaders("jwt-only");
    headers["Idempotency-Key"] = payload.idempotency_key || payload.trx_code;

    const requestBody = {
      trx_code: payload.trx_code,
      payment_method_id: payload.payment_method_id,
      amount_paid: payload.amount_paid,
      ref_code: payload.ref_code || payload.trx_code,
      nfc_code: payload.nfc_code || null,
      enrypted_key: payload.enrypted_key || null,
      edc_approval_code: payload.edc_approval_code || null,
      edc_rrn: payload.edc_rrn || null,
      edc_masked_card: payload.edc_masked_card || null,
      gateway_payment_id: payload.gateway_payment_id || null,
    };

    appLogger.debug(
      LOG,
      "POST /pos-sales/payment-by-trx URL:",
      url,
      "Payload:",
      requestBody,
    );

    const response = await erpHttpRequest(url, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
    });

    const json = await response.json().catch(() => null);

    if (!response.ok) {
      const errMsg =
        json?.message ||
        (Array.isArray(json?.errors)
          ? json.errors.join(", ")
          : `Gagal memproses payment-by-trx (HTTP ${response.status})`);
      throw new Error(errMsg);
    }

    const data = json?.data || json;
    const salePayload = data?.sale || {
      trx_code: payload.trx_code,
      status: "paid",
      total_amount: payload.amount_paid,
    };
    const saleStatus = String(salePayload.status || "").toLowerCase();
    if (saleStatus === "paid") {
      clearPaymentIdempotencyKey(payload.trx_code);
    }

    return {
      sale: salePayload,
      wallet_balance: data?.wallet_balance,
      remaining_balance: data?.remaining_balance,
      payment_id: data?.payment_id,
      raw: data,
    };
  }

  /**
   * GET /pos-sales/by-trx/:trxCode — snapshot ringkas untuk rekonsiliasi sync.
   */
  static async fetchPosSaleByTrxCode(trxCode: string): Promise<{
    trx_code: string;
    status: string;
    total_amount: number;
    transaction_id?: string;
  } | null> {
    const trimmed = trxCode.trim();
    if (!trimmed) return null;

    const baseUrl = getErpApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.posSales.byTrx(trimmed)}`;
    const headers = await buildErpAuthHeaders("jwt-only");
    const response = await erpHttpRequest(url, { method: "GET", headers });
    const json = await response.json().catch(() => null);
    if (!response.ok) {
      return null;
    }
    const data = (json?.data ?? json) as {
      sale?: Record<string, unknown>;
      transaction?: { id?: string };
    };
    const sale = (data?.sale ?? data) as Record<string, unknown>;
    if (!sale || typeof sale !== "object") {
      return null;
    }
    const trx = String(sale.trx_code || trimmed).trim();
    const status = String(sale.status || "unknown").toLowerCase();
    const totalRaw = sale.total_amount ?? sale.amount ?? 0;
    const total_amount = Number(totalRaw);
    const txBlock = data?.transaction as { id?: string } | undefined;
    const transaction_id =
      txBlock?.id ||
      (typeof (data as { transaction?: { id?: string } })?.transaction?.id ===
      "string"
        ? (data as { transaction: { id: string } }).transaction.id
        : undefined);

    return {
      trx_code: trx,
      status,
      total_amount: Number.isFinite(total_amount) ? total_amount : 0,
      transaction_id,
    };
  }

  /**
   * GET /pos-sales/payment-by-trx/:trx/status (Postman 4.4).
   * Dipanggil dari pollSalePaidOnErp setelah E3; BE mengembalikan 400 untuk non-partner sale.
   */
  static async fetchPaymentStatusByTrx(
    trxCode: string,
  ): Promise<Record<string, unknown> | null> {
    const baseUrl = getErpApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.posSales.paymentStatusByTrx(trxCode)}`;
    const headers = await buildErpAuthHeaders("jwt-or-eagle");
    const response = await erpHttpRequest(url, { method: "GET", headers });
    const json = await response.json().catch(() => null);
    if (!response.ok) {
      return null;
    }
    return (json?.data as Record<string, unknown>) ?? null;
  }

  /**
   * 7. POST /pos-sales/edc-inquiry-callback
   * Mengirimkan callback hasil transaksi / inquiry EDC ke backend ERP
   */
  static async sendEdcInquiryCallback(payload: {
    trx_code: string;
    approval_code?: string;
    rrn?: string;
    card_number?: string;
    terminal_id?: string;
    status: "SUCCESS" | "FAILED";
    raw_response?: any;
  }): Promise<any> {
    try {
      const baseUrl = getErpApiBaseUrl();
      const url = `${baseUrl}${ERP_API_PATHS.posSales.edcInquiryCallback}`;
      const headers = await buildErpAuthHeaders("jwt-only");
      const res = await erpHttpRequest(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      return await res.json().catch(() => null);
    } catch (e) {
      appLogger.warn(LOG, "Gagal kirim edc-inquiry-callback:", e);
      return null;
    }
  }
}
