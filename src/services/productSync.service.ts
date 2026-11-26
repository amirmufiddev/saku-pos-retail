/**
 * Product Catalog Sync Service (ERP API -> SQLite Storage)
 * Pull katalog retail: utamakan GET /products/all-type (JWT + outlet).
 * Fallback GET /products (master list) hanya bila ada Bearer — dev/prod ERP menolak tanpa JWT.
 */

import { sqliteDB } from "../db/sqliteStorage";
import { Product } from "../types";
import { ProductApiService } from "./productApi.service";
import { resolveProductTaxPercent } from "../utils/productPricing.util";
import {
  buildErpAuthHeaders,
  erpHttpRequest,
  getStoredErpBearerToken,
  resolveErpBearerToken,
} from "./erpHttpClient";

export interface ProductSyncOptions {
  batchSize?: number;
  maxPages?: number;
  salesChannel?: string;
  onProgress?: (progress: {
    page: number;
    totalPages: number;
    fetchedCount: number;
  }) => void;
}

export interface ProductSyncResult {
  success: boolean;
  totalFetched: number;
  added: number;
  updated: number;
  unchanged: number;
  errorMessage?: string;
  durationMs: number;
}

function getApiBaseUrl(): string {
  const envUrl =
    (typeof process !== "undefined" && process.env?.VITE_API_URL) ||
    (typeof import.meta !== "undefined" &&
      (import.meta as any).env?.VITE_API_URL) ||
    "";
  return envUrl.trim().replace(/\/$/, "");
}

export class ProductSyncService {
  private static isSyncing = false;

  public static isSyncInProgress(): boolean {
    return this.isSyncing;
  }

  /**
   * Pulls products from ERP API with pagination and applies them atomically.
   */
  public static async syncProducts(
    options: ProductSyncOptions = {},
  ): Promise<ProductSyncResult> {
    if (this.isSyncing) {
      return {
        success: false,
        totalFetched: 0,
        added: 0,
        updated: 0,
        unchanged: 0,
        errorMessage: "Product synchronization is already in progress.",
        durationMs: 0,
      };
    }

    this.isSyncing = true;
    const startTime = Date.now();
    sqliteDB.updateProductSyncMeta({ status: "syncing", lastError: null });

    const batchSize = options.batchSize || 50;
    let currentPage = 1;
    let totalPages = 1;
    let totalFetched = 0;
    let totalAdded = 0;
    let totalUpdated = 0;
    let totalUnchanged = 0;
    const stagedProducts: Partial<Product>[] = [];

    try {
      const token =
        getStoredErpBearerToken() || (await resolveErpBearerToken());
      if (token) {
        const res = await ProductApiService.fetchRetailProducts(undefined, {
          silent: true,
        });
        if (res.isOffline) {
          throw new Error(
            "Gagal memuat katalog retail dari ERP. Periksa login PIN/SSO dan VITE_API_URL (dev).",
          );
        }
        const durationMs = Date.now() - startTime;
        sqliteDB.updateProductSyncMeta({
          status: "idle",
          lastError: null,
          lastSyncAt: new Date().toISOString(),
          totalProducts: sqliteDB.getProducts().length,
        });
        return {
          success: true,
          totalFetched: res.count,
          added: 0,
          updated: res.count,
          unchanged: 0,
          durationMs,
        };
      }

      const baseUrl = getApiBaseUrl();
      const headers = await buildErpAuthHeaders("jwt-or-eagle");

      while (currentPage <= totalPages) {
        if (options.maxPages && currentPage > options.maxPages) {
          break;
        }

        const params = new URLSearchParams({
          page: String(currentPage),
          limit: String(batchSize),
          sort_by: "created_at",
          sort_order: "DESC",
          status: "active",
          lite: "true",
        });
        if (options.salesChannel) {
          params.set("sales_channel", options.salesChannel);
        }

        const targetUrl = `${baseUrl}/products?${params.toString()}`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);

        let response: Response;
        try {
          response = await erpHttpRequest(
            targetUrl,
            {
              method: "GET",
              headers,
              signal: controller.signal,
            },
            { silent: true },
          );
        } finally {
          clearTimeout(timeoutId);
        }

        if (response.status === 401) {
          throw new Error(
            "Unauthorized (401): GET /products membutuhkan login ERP (Bearer JWT). Buka POS → login PIN/SSO, lalu sync lagi.",
          );
        }

        if (!response.ok) {
          throw new Error(
            `ERP API returned HTTP ${response.status}: ${response.statusText}`,
          );
        }

        const json = await response.json();
        if (!json || typeof json !== "object") {
          throw new Error(
            "Invalid JSON response received from ERP product API.",
          );
        }

        const rawItems = Array.isArray(json.data)
          ? json.data
          : Array.isArray(json)
            ? json
            : [];
        if (json.meta && typeof json.meta.totalPages === "number") {
          totalPages = json.meta.totalPages;
        }

        // Collect and validate products into memory staging array
        for (const item of rawItems) {
          if (!item || typeof item !== "object") continue;
          const id = typeof item.id === "string" ? item.id : undefined;
          const name = typeof item.name === "string" ? item.name.trim() : "";
          if (!id && !name) continue;

          const rawSku =
            typeof item.sku === "string" && item.sku.trim()
              ? item.sku.trim()
              : undefined;
          const rawBarcode =
            typeof item.barcode === "string" && item.barcode.trim()
              ? item.barcode.trim()
              : undefined;

          const price = Number(item.price ?? 0);
          const stock = Number(item.stock ?? item.quantity ?? 0);
          const categoryName =
            typeof item.category === "object" && item.category?.name
              ? String(item.category.name)
              : typeof item.category === "string"
                ? item.category
                : "App Gear";

          const rawPurchasePrice =
            item.purchase_price ??
            item.cost_price ??
            item.purchasePrice ??
            item.buy_price;
          const purchasePrice =
            rawPurchasePrice !== undefined &&
            Number.isFinite(Number(rawPurchasePrice))
              ? Number(rawPurchasePrice)
              : undefined;

          const taxPercent = resolveProductTaxPercent(item);
          stagedProducts.push({
            id,
            name: name || "Produk",
            barcode: rawBarcode,
            sku: rawSku,
            ...(purchasePrice !== undefined
              ? { purchasePrice: Math.max(0, purchasePrice) }
              : {}),
            sellingPrice: Number.isFinite(price) ? Math.max(0, price) : 0,
            ...(taxPercent !== undefined ? { taxPercent } : {}),
            quantity: Number.isFinite(stock) ? Math.max(0, stock) : 0,
            category: categoryName,
            imageUrl:
              typeof item.image === "string"
                ? item.image
                : typeof item.image_url === "string"
                  ? item.image_url
                  : undefined,
            supplierName: "SakuPOS - Retail",
          });
        }

        totalFetched = stagedProducts.length;

        if (options.onProgress) {
          options.onProgress({
            page: currentPage,
            totalPages,
            fetchedCount: totalFetched,
          });
        }

        currentPage++;
      }

      // ONLY apply staged snapshot if all pages were fetched successfully
      if (stagedProducts.length > 0) {
        const batchResult = sqliteDB.syncProductsBatch(stagedProducts);
        totalAdded = batchResult.added;
        totalUpdated = batchResult.updated;
        totalUnchanged = batchResult.unchanged;
      }

      const durationMs = Date.now() - startTime;
      sqliteDB.updateProductSyncMeta({
        status: "idle",
        lastError: null,
        lastSyncAt: new Date().toISOString(),
        totalProducts: sqliteDB.getProducts().length,
      });

      return {
        success: true,
        totalFetched,
        added: totalAdded,
        updated: totalUpdated,
        unchanged: totalUnchanged,
        durationMs,
      };
    } catch (error) {
      const durationMs = Date.now() - startTime;
      const message =
        error instanceof Error ? error.message : "Unknown product sync error";
      sqliteDB.updateProductSyncMeta({
        status: "error",
        lastError: message,
      });
      return {
        success: false,
        totalFetched,
        added: totalAdded,
        updated: totalUpdated,
        unchanged: totalUnchanged,
        errorMessage: message,
        durationMs,
      };
    } finally {
      this.isSyncing = false;
    }
  }
}
