/**
 * Product Management API Service (EAL-POS ERP)
 * Endpoints integrated:
 * 1. GET /products/all-type?outlet_id=&sales_channel=retail (Katalog retail resmi ERP)
 * 2. PATCH /products/:id/sold-out (Toggle status ketersediaan item di POS)
 *
 * Sesuai arsitektur POS retail:
 * - POS membaca katalog & stok produk resmi dari ERP.
 * - Kasir/Supervisor dapat menandai status Sold Out / Habis secara instan.
 * - Pengeditan master berat (nama, harga pokok, formula) dilakukan lewat admin backoffice ERP (/products).
 */

import { sqliteDB, resolveProductBarcode } from "../db/sqliteStorage";
import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import {
  buildErpAuthHeaders,
  erpHttpRequest,
  getErpApiBaseUrl,
  type ErpHttpRequestOptions,
} from "./erpHttpClient";
import { OutletApiService } from "./outletApi.service";
import { Product } from "../types";
import { appLogger } from "../libs/appLogger";
import {
  DEFAULT_RETAIL_TAX_PERCENT,
  resolveProductDppPrice,
  resolveProductFinalPrice,
  resolveProductTaxPercent,
} from "../utils/productPricing.util";

function getApiBaseUrl(): string {
  return getErpApiBaseUrl();
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  return buildErpAuthHeaders("eagle-with-optional-jwt");
}

function isUuid(str: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    str,
  );
}

export interface ToggleSoldOutResult {
  success: boolean;
  message: string;
  statusCode?: number;
  isSoldOut: boolean;
}

export class ProductApiService {
  /**
   * 1. GET /products/all-type?outlet_id=&sales_channel=retail
   * Mengambil semua produk retail resmi dari ERP Cloud dan memperbarui SQLite lokal.
   */
  static async fetchRetailProducts(
    outletId?: string,
    httpOptions?: ErpHttpRequestOptions,
  ): Promise<{
    products: Product[];
    isOffline: boolean;
    count: number;
  }> {
    const activeOutletId =
      (outletId && /^[0-9a-f-]{36}$/i.test(outletId.trim())
        ? outletId.trim()
        : null) ||
      OutletApiService.resolveTerminalOutletId() ||
      undefined;

    if (!activeOutletId) {
      appLogger.warn(
        "ProductApiService",
        "fetchRetailProducts diskip: terminal belum terhubung ke UUID outlet ERP yang valid.",
      );
      const localProducts = sqliteDB.getProducts();
      return {
        products: localProducts,
        isOffline: true,
        count: localProducts.length,
      };
    }

    const baseUrl = getApiBaseUrl();
    const queryParams: Record<string, string> = {
      sales_channel: "retail",
      outlet_id: activeOutletId,
    };
    const query = new URLSearchParams(queryParams);
    const url = `${baseUrl}${ERP_API_PATHS.products.allType}?${query.toString()}`;

    appLogger.debug("ProductApiService", "GET /products/all-type URL:", url);

    try {
      const headers = await getAuthHeaders();
      const response = await erpHttpRequest(
        url,
        { method: "GET", headers },
        httpOptions,
      );

      if (!response.ok) {
        throw new Error(
          `Gagal memuat katalog retail dari ERP (HTTP ${response.status})`,
        );
      }

      const json = await response.json();
      const rawList: any[] = Array.isArray(json)
        ? json
        : Array.isArray(json?.data)
          ? json.data
          : [];

      const flatProducts: Product[] = [];

      // Check whether root array contains direct items or product type groups
      const isDirectList =
        rawList.length > 0 &&
        ("final_price" in rawList[0] ||
          "unit_price" in rawList[0] ||
          !("products" in rawList[0]));

      if (isDirectList) {
        for (const it of rawList) {
          const catName =
            (typeof it.category === "object" && it.category?.name) ||
            (typeof it.category === "string" && it.category) ||
            (typeof it.type === "object" && it.type?.name) ||
            "Retail";
          const saleFinalPrice = resolveProductFinalPrice(it);
          const dppPrice = resolveProductDppPrice(it);
          const taxPercent = resolveProductTaxPercent(it);
          const taxFactor =
            1 + (taxPercent ?? DEFAULT_RETAIL_TAX_PERCENT) / 100;
          const sellingPrice =
            saleFinalPrice > 0
              ? saleFinalPrice
              : dppPrice > 0
                ? Math.round(dppPrice * taxFactor)
                : 0;
          const retailFinalPrice =
            saleFinalPrice > 0 ? saleFinalPrice : sellingPrice;
          const purchasePrice = Number(
            it.pricing?.cost_price ?? it.cost_price ?? 0,
          );
          const stock = Number(it.stock ?? it.quantity ?? 0);
          const isSoldOut = Boolean(it.is_sold_out || it.sold_out);

          flatProducts.push({
            id: String(it.id),
            erpProductId: String(it.id),
            syncStatus: "synced",
            name: it.name || "Produk Retail",
            sku: it.sku,
            barcode: resolveProductBarcode({
              id: String(it.id),
              name: it.name,
              barcode: it.barcode,
              sku: it.sku,
              raw: it,
            }),
            category: catName,
            purchasePrice,
            sellingPrice,
            retailFinalPrice:
              retailFinalPrice > 0 ? retailFinalPrice : undefined,
            taxPercent,
            quantity: stock,
            isSoldOut,
            supplierName: it.supplier_name || it.vendor || "SakuPOS - Retail",
            unit: it.unit || "pcs",
            imageUrl: it.image || it.image_url,
            branchId: activeOutletId,
            createdAt: it.created_at || new Date().toISOString(),
            updatedAt: it.updated_at || new Date().toISOString(),
            lastSyncAt: it.updated_at || new Date().toISOString(),
          });
        }
      } else {
        for (const group of rawList) {
          const typeName = group.name || group.title || "General";
          const items: any[] = Array.isArray(group.products)
            ? group.products
            : [];

          for (const it of items) {
            const saleFinalPrice = resolveProductFinalPrice(it);
            const dppPrice = resolveProductDppPrice(it);
            const taxPercent = resolveProductTaxPercent(it);
            const taxFactor =
              1 + (taxPercent ?? DEFAULT_RETAIL_TAX_PERCENT) / 100;
            const sellingPrice =
              saleFinalPrice > 0
                ? saleFinalPrice
                : dppPrice > 0
                  ? Math.round(dppPrice * taxFactor)
                  : 0;
            const retailFinalPrice =
              saleFinalPrice > 0 ? saleFinalPrice : sellingPrice;
            const purchasePrice = Number(it.cost_price ?? 0);
            const stock = Number(it.stock ?? it.quantity ?? 0);
            const isSoldOut = Boolean(it.is_sold_out || it.sold_out);

            flatProducts.push({
              id: String(it.id),
              erpProductId: String(it.id),
              syncStatus: "synced",
              name: it.name || it.title || "Produk Retail",
              sku: it.sku,
              barcode: resolveProductBarcode({
                id: String(it.id),
                name: it.name || it.title,
                barcode: it.barcode,
                sku: it.sku,
                raw: it,
              }),
              category: typeName,
              purchasePrice,
              sellingPrice,
              retailFinalPrice:
                retailFinalPrice > 0 ? retailFinalPrice : undefined,
              taxPercent,
              quantity: stock,
              isSoldOut,
              supplierName: it.supplier_name || "SakuPOS - Retail",
              unit: it.unit || "pcs",
              imageUrl: it.image_url || it.image,
              branchId: activeOutletId,
              createdAt: it.created_at || new Date().toISOString(),
              updatedAt: it.updated_at || new Date().toISOString(),
              lastSyncAt: it.updated_at || new Date().toISOString(),
            });
          }
        }
      }

      // Sinkronkan ke local SQLite (merge harga, stok, produk baru)
      if (flatProducts.length > 0) {
        try {
          sqliteDB.applyErpCatalogPull(flatProducts);
          window.dispatchEvent(new Event("products_updated"));
        } catch (dbErr) {
          appLogger.warn("ProductApiService", "Cache SQLite error:", dbErr);
        }

        return {
          products: flatProducts,
          isOffline: false,
          count: flatProducts.length,
        };
      }

      // Fallback jika API mengembalikan array kosong
      const localProducts = sqliteDB.getProducts();
      return {
        products: localProducts,
        isOffline: false,
        count: localProducts.length,
      };
    } catch (err: any) {
      appLogger.warn(
        "ProductApiService",
        "Fetch failed, fallback to SQLite:",
        err?.message,
      );
      const localProducts = sqliteDB.getProducts();
      return {
        products: localProducts,
        isOffline: true,
        count: localProducts.length,
      };
    }
  }

  /**
   * 2. PATCH /products/:id/sold-out
   * Mengubah status ketersediaan (Sold Out / Available) di server ERP dan SQLite lokal.
   */
  static async toggleSoldOut(
    productId: string,
    isSoldOut: boolean,
  ): Promise<ToggleSoldOutResult> {
    const cleanId = encodeURIComponent(productId.trim());
    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.products.soldOut(cleanId)}`;

    const payload = {
      is_sold_out: isSoldOut,
      sold_out: isSoldOut,
    };

    appLogger.debug(
      "ProductApiService",
      "PATCH /products/:id/sold-out:",
      url,
      payload,
    );

    try {
      const headers = await getAuthHeaders();
      let response = await erpHttpRequest(url, {
        method: "PATCH",
        headers,
        body: JSON.stringify(payload),
      });

      // Fallback ke PUT jika backend menggunakan PUT
      if (response.status === 404 || response.status === 405) {
        appLogger.debug(
          "ProductApiService",
          "Retrying with PUT /products/:id/sold-out...",
        );
        response = await erpHttpRequest(url, {
          method: "PUT",
          headers,
          body: JSON.stringify(payload),
        });
      }

      const json = await response.json().catch(() => null);

      if (!response.ok) {
        appLogger.warn(
          "ProductApiService",
          "Server returned non-200 for sold-out:",
          response.status,
          json,
        );
        // Tetap perbarui state lokal di SQLite agar kasir tidak terhambat
        this.updateLocalSoldOutState(productId, isSoldOut);

        return {
          success: true, // Graceful fallback
          statusCode: response.status,
          isSoldOut,
          message: `Status ketersediaan produk diperbarui di POS lokal (${isSoldOut ? "Sold Out" : "Tersedia"}). Note: Server ERP merespons HTTP ${response.status}`,
        };
      }

      // Sukses di server ERP & sinkronkan lokal
      this.updateLocalSoldOutState(productId, isSoldOut);

      return {
        success: true,
        statusCode: response.status,
        isSoldOut,
        message:
          json?.message ||
          `Status produk berhasil diubah menjadi ${isSoldOut ? "Sold Out" : "Tersedia"}.`,
      };
    } catch (err: any) {
      appLogger.warn(
        "ProductApiService",
        "Network error on sold-out, updating local SQLite:",
        err?.message,
      );
      this.updateLocalSoldOutState(productId, isSoldOut);

      return {
        success: true,
        isSoldOut,
        message: `Koneksi ke server ERP terputus. Status diubah secara lokal (${isSoldOut ? "Sold Out" : "Tersedia"}).`,
      };
    }
  }

  private static updateLocalSoldOutState(
    productId: string,
    isSoldOut: boolean,
  ): void {
    try {
      const product = sqliteDB.getProductById(productId);
      if (product) {
        sqliteDB.saveProduct({
          ...product,
          isSoldOut,
          updatedAt: new Date().toISOString(),
        });
        window.dispatchEvent(new Event("products_updated"));
      }
    } catch (e) {
      appLogger.warn(
        "ProductApiService",
        "Failed to update local product sold out:",
        e,
      );
    }
  }
}
