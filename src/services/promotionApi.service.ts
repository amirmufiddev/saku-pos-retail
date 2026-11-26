/**
 * Promotion API Service (EAL ERP)
 * Endpoints:
 * - GET /promotions?outlet_id=... (Ambil promo aktif untuk outlet ini)
 * - GET /promotions/validate?code=... (Validasi kode promo ERP)
 *
 * Headers:
 * - app-name, api-key, app-key
 * - Authorization: Bearer <token> (Kasir / SSO)
 */

import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import { OutletApiService } from "./outletApi.service";
import { erpHttpRequest } from "./erpHttpClient";

export type PromotionType = "percentage" | "fixed" | "nominal" | "discount";

export interface Promotion {
  id: string;
  name: string;
  code?: string;
  type: PromotionType;
  value: number; // Persen (misal 10 untuk 10%) atau Nominal Rupiah (misal 25000)
  min_order_amount?: number;
  max_discount_amount?: number;
  start_date?: string;
  end_date?: string;
  is_active?: boolean;
  status?: string;
  description?: string;
  usable_in?: string[];
  raw?: any;
}

function getApiBaseUrl(): string {
  if (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL) {
    return import.meta.env.VITE_API_URL.replace(/\/+$/, "");
  }
  return "";
}

function getTenantHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "app-name": import.meta.env.VITE_EAL_APP_NAME || "RETAILPOS",
    "api-key":
      import.meta.env.VITE_EAL_API_KEY || "$2b$10$6sSMCbkyed7ZEllNeD2gR.",
    "app-key":
      import.meta.env.VITE_EAL_APP_KEY ||
      "c40a01b7-9940-4e55-b230-e45ef48dd59c",
  };

  const erpToken =
    localStorage.getItem("eal_erp_token") ||
    localStorage.getItem("eal_sso_token");
  if (erpToken) {
    headers["Authorization"] = `Bearer ${erpToken}`;
  }

  return headers;
}

export class PromotionApiService {
  /**
   * GET /promotions?outlet_id=...
   * Mengambil daftar promo aktif yang berlaku untuk outlet ini dari ERP
   */
  static async listPromotions(outletId?: string): Promise<{
    ok: boolean;
    promotions: Promotion[];
    message: string;
    requiresAuth?: boolean;
  }> {
    const resolvedOutletId =
      outletId ||
      OutletApiService.getActiveOutlet()?.id ||
      import.meta.env.VITE_OUTLET_ID ||
      "";

    try {
      const q = new URLSearchParams();
      if (resolvedOutletId) q.set("outlet_id", resolvedOutletId);
      q.set("is_active", "true");

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const url = `${getApiBaseUrl()}${ERP_API_PATHS.promotions.list}?${q.toString()}`;
      const res = await erpHttpRequest(url, {
        method: "GET",
        headers: getTenantHeaders(),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const body = await res.json().catch(() => null);

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          promotions: [],
          message:
            "Dibutuhkan login SSO / JWT kasir untuk mengakses promo ERP.",
          requiresAuth: true,
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          promotions: [],
          message:
            body?.message ||
            `Gagal mengambil daftar promo (HTTP ${res.status})`,
        };
      }

      const rawItems = Array.isArray(body?.data)
        ? body.data
        : Array.isArray(body)
          ? body
          : [];

      const promotions: Promotion[] = rawItems.map((it: any, index: number) => {
        const rawType = String(it.type || it.discount_type || "").toLowerCase();
        const type: PromotionType =
          rawType.includes("percent") || rawType === "%"
            ? "percentage"
            : "nominal";

        return {
          id: String(it.id || `PROMO-${index + 1}`),
          name: it.name || it.title || "Promo Diskon App",
          code: it.code || it.promo_code || undefined,
          type,
          value: Number(it.value ?? it.discount_value ?? it.amount ?? 0),
          min_order_amount: it.min_order_amount
            ? Number(it.min_order_amount)
            : undefined,
          max_discount_amount: it.max_discount_amount
            ? Number(it.max_discount_amount)
            : undefined,
          start_date: it.start_date,
          end_date: it.end_date,
          is_active: it.is_active !== false && it.status !== "inactive",
          description: it.description || "",
          usable_in: Array.isArray(it.usable_in) ? it.usable_in : ["retail"],
          raw: it,
        };
      });

      return {
        ok: true,
        promotions,
        message: `Berhasil memuat ${promotions.length} promo resmi ERP.`,
      };
    } catch (err: any) {
      return {
        ok: false,
        promotions: [],
        message: err?.message || "Gagal menghubungi server promo ERP.",
      };
    }
  }

  /**
   * Hitung diskon yang dihasilkan oleh sebuah promo terhadap subtotal
   */
  static calculateDiscount(promo: Promotion, subtotal: number): number {
    if (!promo || subtotal <= 0) return 0;

    // Cek minimum belanja
    if (promo.min_order_amount && subtotal < promo.min_order_amount) {
      return 0;
    }

    let calculated = 0;
    if (promo.type === "percentage") {
      calculated = Math.round((subtotal * promo.value) / 100);
      if (promo.max_discount_amount && calculated > promo.max_discount_amount) {
        calculated = promo.max_discount_amount;
      }
    } else {
      // Nominal / fixed
      calculated = Math.min(subtotal, promo.value);
    }

    return Math.max(0, calculated);
  }

  /**
   * Validasi apakah promo dapat diterapkan terhadap subtotal belanja saat ini
   */
  static validatePromo(
    promo: Promotion,
    subtotal: number,
  ): { valid: boolean; reason?: string } {
    if (!promo) return { valid: false, reason: "Promo tidak ditemukan." };
    if (promo.is_active === false) {
      return { valid: false, reason: "Promo ini sedang tidak aktif." };
    }

    if (promo.min_order_amount && subtotal < promo.min_order_amount) {
      return {
        valid: false,
        reason: `Minimum belanja untuk promo ini adalah Rp${promo.min_order_amount.toLocaleString(
          "id-ID",
        )}. Keranjang Anda saat ini: Rp${subtotal.toLocaleString("id-ID")}.`,
      };
    }

    const now = new Date();
    if (promo.end_date && new Date(promo.end_date) < now) {
      return { valid: false, reason: "Promo telah berakhir masa berlakunya." };
    }

    return { valid: true };
  }
}
