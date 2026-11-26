/**
 * Shift API Service (EAL-POS ERP)
 * Mengelola siklus Shift Kasir (Buka Shift, Cek Shift Aktif, Tutup Shift, & Riwayat) terintegrasi dengan ERP:
 * 1. GET /cashier-shifts/active (fallback GET /cashier-shifts/open/:cashierId)
 * 2. POST /cashier-shifts (Buka shift)
 * 3. PUT /cashier-shifts/close/by-cashier (Tutup shift)
 * 4. GET /cashier-shifts/cashier/:cashierId (Riwayat shift kasir)
 */

import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import { sqliteDB } from "../db/sqliteStorage";
import {
  buildErpAuthHeaders,
  erpHttpRequest,
  getErpApiBaseUrl,
} from "./erpHttpClient";
import { OutletApiService } from "./outletApi.service";
import { appLogger } from "../libs/appLogger";

const LOG = "ShiftApiService";

export interface ActiveCashierShiftData {
  id: string;
  cashier_id: string;
  outlet_id: string;
  outlet_name: string;
  shift_open_time: string;
  shift_close_time?: string | null;
  opening_balance: number;
  closing_balance?: number | null;
  status: "open" | "closed" | string;
  opening_notes?: string | null;
  closing_notes?: string | null;
  company_id?: string;
  shift_number?: string;
  raw?: any;
}

const ERP_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Kode shift untuk tampilan kasir (bukan UUID panjang dari ERP). */
export function formatCashierShiftDisplayCode(
  shift:
    | Pick<ActiveCashierShiftData, "id" | "shift_number" | "shift_open_time">
    | null
    | undefined,
): string {
  if (!shift) return "-";

  const rawNum = shift.shift_number?.trim();
  if (rawNum && !ERP_UUID_RE.test(rawNum)) return rawNum;

  const opened = shift.shift_open_time ? new Date(shift.shift_open_time) : null;
  if (opened && !Number.isNaN(opened.getTime())) {
    const pad = (n: number) => String(n).padStart(2, "0");
    const dd = pad(opened.getDate());
    const mm = pad(opened.getMonth() + 1);
    const yy = String(opened.getFullYear()).slice(-2);
    const hh = pad(opened.getHours());
    const mi = pad(opened.getMinutes());
    return `S${dd}${mm}${yy}-${hh}${mi}`;
  }

  return shift.id ? shift.id.slice(0, 8).toUpperCase() : "-";
}

export interface OpenShiftPayload {
  cashier_id?: string;
  outlet_id: string;
  outlet_name?: string;
  opening_balance: number;
  notes?: string;
  opening_notes?: string;
  is_override?: boolean;
  override_pin?: string;
}

export interface CloseShiftPayload {
  closing_balance: number;
  closing_notes?: string;
}

export type MeActiveShiftType = "cashier" | "waiter" | "none";

export interface MeActiveShiftPayload {
  type: MeActiveShiftType;
  data?: Record<string, unknown>;
  cashier_name?: string | null;
  waiter_name?: string | null;
  handled_tables?: number;
}

function isUuid(id?: string | null): boolean {
  if (!id) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    id.trim(),
  );
}

export class ShiftApiService {
  /** Shift terakhir yang diketahui dari ERP — dipakai saat offline / API gagal. */
  static readCachedActiveCashierShift(): ActiveCashierShiftData | null {
    try {
      const raw = localStorage.getItem("eal_active_shift");
      if (!raw?.trim()) return null;
      const parsed = JSON.parse(raw) as ActiveCashierShiftData;
      if (!parsed?.id?.trim()) return null;
      if (parsed.status === "closed" || parsed.shift_close_time) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * GET /shifts/me/active — sumber utama (Postman 4.0b / 6.1).
   * Envelope: `{ type: cashier | waiter | none, data? }`.
   */
  static async fetchMyActiveShift(): Promise<MeActiveShiftPayload | null> {
    try {
      const headers = await buildErpAuthHeaders("jwt-only");
      const url = `${getErpApiBaseUrl()}${ERP_API_PATHS.shifts.meActive}`;
      const res = await erpHttpRequest(
        url,
        { method: "GET", headers },
        { silent: true },
      );
      if (!res.ok) {
        return null;
      }
      const json = (await res.json()) as { data?: MeActiveShiftPayload };
      const payload = json?.data;
      if (!payload?.type) {
        return null;
      }
      return payload;
    } catch {
      return null;
    }
  }

  private static persistOpenCashierShift(
    data: Record<string, unknown>,
    fallbackCashierId?: string,
    fallbackOutletId?: string,
  ): ActiveCashierShiftData | null {
    const id = data.id;
    if (typeof id !== "string" || !id.trim()) {
      return null;
    }
    const shiftData = this.mapShiftRecord(
      data,
      fallbackCashierId,
      fallbackOutletId,
    );
    const isOpen = shiftData.status === "open" || !shiftData.shift_close_time;
    if (!isOpen) {
      return null;
    }
    localStorage.setItem("eal_active_shift", JSON.stringify(shiftData));
    return shiftData;
  }

  /**
   * 1. GET /shifts/me/active, lalu fallback legacy /cashier-shifts/*
   */
  static async fetchActiveCashierShift(
    outletId?: string,
    cashierId?: string,
  ): Promise<ActiveCashierShiftData | null> {
    const cached = this.readCachedActiveCashierShift();
    const localSqliteShift = sqliteDB.getCurrentCashShift();

    if (!navigator.onLine) {
      if (cached) return cached;
      if (localSqliteShift) {
        return {
          id: localSqliteShift.id,
          cashier_id: cashierId || "",
          outlet_id: outletId || "",
          outlet_name: sqliteDB.getActiveBranch()?.name || "SakuPOS - Retail",
          shift_open_time: localSqliteShift.startTime,
          opening_balance: localSqliteShift.openingCash,
          status: "open",
        };
      }
      return null;
    }

    const headers = await buildErpAuthHeaders("jwt-only").catch(() => null);
    if (!headers?.Authorization) {
      return cached;
    }

    const resolvedOutletId =
      outletId ||
      OutletApiService.getActiveOutlet()?.id ||
      sqliteDB.getActiveBranch()?.id ||
      import.meta.env.VITE_OUTLET_ID;

    const resolvedCashierId =
      cashierId ||
      (() => {
        try {
          const userStr = localStorage.getItem("eal_auth_user");
          if (userStr) {
            const u = JSON.parse(userStr);
            return u?.id;
          }
        } catch (_) {}
        return sqliteDB.getCurrentUser()?.id;
      })();

    const baseUrl = getErpApiBaseUrl();

    const meActive = await this.fetchMyActiveShift();
    if (meActive?.type === "cashier" && meActive.data) {
      const fromMe = this.persistOpenCashierShift(
        meActive.data,
        resolvedCashierId,
        resolvedOutletId,
      );
      if (fromMe) {
        return fromMe;
      }
    }
    if (meActive?.type === "none") {
      localStorage.removeItem("eal_active_shift");
      return null;
    }

    let serverReachable = meActive !== null;

    // Legacy fallback: GET /cashier-shifts/active?outletId=...
    try {
      const query = resolvedOutletId
        ? `?outletId=${encodeURIComponent(resolvedOutletId)}`
        : "";
      const activeUrl = `${baseUrl}${ERP_API_PATHS.shifts.cashierShiftsActive}${query}`;

      const res = await erpHttpRequest(
        activeUrl,
        { method: "GET", headers },
        { silent: true },
      );
      serverReachable = true;
      if (res.ok) {
        const rawText = await res.text();
        if (rawText && rawText.trim()) {
          const json = JSON.parse(rawText);
          const data = json?.data || json;
          if (
            data &&
            data.id &&
            (data.status === "open" || !data.shift_close_time)
          ) {
            const shiftData = this.mapShiftRecord(
              data,
              resolvedCashierId,
              resolvedOutletId,
            );
            localStorage.setItem("eal_active_shift", JSON.stringify(shiftData));
            return shiftData;
          }
        }
      }
    } catch {
      // try open/:cashierId
    }

    if (resolvedCashierId && isUuid(resolvedCashierId)) {
      try {
        const openUrl = `${baseUrl}${ERP_API_PATHS.shifts.cashierShiftsOpen(resolvedCashierId)}`;

        const res = await erpHttpRequest(
          openUrl,
          { method: "GET", headers },
          { silent: true },
        );
        serverReachable = true;
        if (res.ok) {
          const rawText = await res.text();
          if (rawText && rawText.trim()) {
            const json = JSON.parse(rawText);
            const data = json?.data || json;
            if (
              data &&
              data.id &&
              (data.status === "open" || !data.shift_close_time)
            ) {
              const shiftData = this.mapShiftRecord(
                data,
                resolvedCashierId,
                resolvedOutletId,
              );
              localStorage.setItem(
                "eal_active_shift",
                JSON.stringify(shiftData),
              );
              return shiftData;
            }
          }
        }
      } catch {
        // no open shift
      }
    }

    if (!serverReachable) {
      if (cached) return cached;
      if (localSqliteShift) {
        return {
          id: localSqliteShift.id,
          cashier_id: resolvedCashierId || "",
          outlet_id: resolvedOutletId || "",
          outlet_name: sqliteDB.getActiveBranch()?.name || "SakuPOS - Retail",
          shift_open_time: localSqliteShift.startTime,
          opening_balance: localSqliteShift.openingCash,
          status: "open",
        };
      }
      return null;
    }

    localStorage.removeItem("eal_active_shift");
    return null;
  }

  /**
   * 2. POST /cashier-shifts
   * Membuka shift baru kasir di ERP dan menyinkronkan ke SQLite lokal
   */
  static async openCashierShift(
    payload: OpenShiftPayload,
  ): Promise<ActiveCashierShiftData> {
    const baseUrl = getErpApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.shifts.cashierShifts}`;

    const headers = await buildErpAuthHeaders("jwt-only");
    if (!headers["Authorization"]) {
      throw new Error(
        "Sesi kasir tidak valid (Token ERP tidak ditemukan). Silakan login ulang.",
      );
    }

    const resolvedOutletId =
      payload.outlet_id?.trim() ||
      OutletApiService.requireTerminalOutletId("buka shift kasir");

    const resolvedOutletName =
      payload.outlet_name ||
      OutletApiService.getActiveOutlet()?.name ||
      sqliteDB.getActiveBranch()?.name ||
      "SakuPOS - Retail";

    const notes = payload.notes || payload.opening_notes || "Shift Kasir POS";

    const requestBody: Record<string, any> = {
      outlet_id: resolvedOutletId,
      outlet_name: resolvedOutletName,
      opening_balance: Number(payload.opening_balance || 0),
      notes: notes,
      opening_notes: notes,
    };

    if (payload.cashier_id && isUuid(payload.cashier_id)) {
      requestBody.cashier_id = payload.cashier_id;
    }
    if (payload.is_override) {
      requestBody.is_override = true;
      requestBody.override_pin = payload.override_pin || "";
    }

    const response = await erpHttpRequest(url, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
    });

    const rawText = await response.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (_) {}

    if (!response.ok) {
      const errMsg =
        json?.message ||
        (Array.isArray(json?.errors)
          ? json.errors.map((e: any) => e.message || e).join(", ")
          : `Gagal membuka shift di ERP (HTTP ${response.status})`);
      throw new Error(errMsg);
    }

    const data = json?.data || json;
    const shiftData = this.mapShiftRecord(
      data,
      payload.cashier_id,
      resolvedOutletId,
    );

    // Simpan referensi shift aktif ke storage
    localStorage.setItem("eal_active_shift", JSON.stringify(shiftData));

    // Sinkronkan ke local storage & SQLite offline engine
    try {
      const currentLocal = sqliteDB.getCurrentCashShift();
      if (!currentLocal) {
        sqliteDB.openCashShift(Number(payload.opening_balance || 0), notes);
      }
    } catch {
      // local drawer optional
    }

    await this.fetchMyActiveShift();
    return shiftData;
  }

  /**
   * 3. PUT /cashier-shifts/close/by-cashier
   * Menutup shift aktif kasir di server ERP
   */
  static async closeCashierShift(
    payload: CloseShiftPayload,
  ): Promise<ActiveCashierShiftData> {
    const baseUrl = getErpApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.shifts.cashierShiftsCloseByCashier}`;

    const headers = await buildErpAuthHeaders("jwt-only");
    if (!headers["Authorization"]) {
      throw new Error(
        "Sesi kasir tidak valid (Token ERP tidak ditemukan). Silakan login ulang.",
      );
    }

    const requestBody = {
      closing_balance: Number(payload.closing_balance || 0),
      closing_notes: payload.closing_notes || "Tutup Shift Cash Register POS",
    };

    const response = await erpHttpRequest(url, {
      method: "PUT",
      headers,
      body: JSON.stringify(requestBody),
    });

    const rawText = await response.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (_) {}

    if (!response.ok) {
      const errMsg =
        json?.message ||
        (Array.isArray(json?.errors)
          ? json.errors.map((e: any) => e.message || e).join(", ")
          : `Gagal menutup shift di ERP (HTTP ${response.status})`);
      throw new Error(errMsg);
    }

    const data = json?.data || json;
    const closedShift = this.mapShiftRecord(data);
    closedShift.status = "closed";
    closedShift.closing_balance = Number(payload.closing_balance || 0);
    closedShift.closing_notes = payload.closing_notes;
    closedShift.shift_close_time =
      data?.shift_close_time || new Date().toISOString();

    // Hapus shift aktif dari storage
    localStorage.removeItem("eal_active_shift");
    return closedShift;
  }

  /**
   * 4. GET /cashier-shifts/cashier/:cashierId
   * Mengambil riwayat daftar shift kasir dari ERP
   */
  static async fetchShiftsByCashier(
    cashierId?: string,
    page = 1,
    lengthPage = 20,
    outletId?: string,
  ): Promise<{ data: ActiveCashierShiftData[]; meta?: any }> {
    const baseUrl = getErpApiBaseUrl();
    const resolvedCashierId =
      cashierId ||
      (() => {
        try {
          const userStr = localStorage.getItem("eal_auth_user");
          if (userStr) {
            const u = JSON.parse(userStr);
            return u?.id;
          }
        } catch (_) {}
        return sqliteDB.getCurrentUser()?.id;
      })();

    if (
      !resolvedCashierId ||
      resolvedCashierId.startsWith("sso_") ||
      resolvedCashierId.startsWith("EMP-")
    ) {
      return { data: [] };
    }

    const resolvedOutletId =
      outletId ||
      OutletApiService.getActiveOutlet()?.id ||
      sqliteDB.getActiveBranch()?.id;

    const query = new URLSearchParams({
      page: String(page),
      lengthPage: String(lengthPage),
    });
    if (resolvedOutletId) {
      query.set("outletId", resolvedOutletId);
    }

    const url = `${baseUrl}${ERP_API_PATHS.shifts.cashierShiftsByCashier(resolvedCashierId)}?${query.toString()}`;
    let headers: Record<string, string>;
    try {
      headers = await buildErpAuthHeaders("jwt-only");
    } catch {
      return { data: [] };
    }

    if (!headers.Authorization) {
      return { data: [] };
    }

    try {
      const response = await erpHttpRequest(url, {
        method: "GET",
        headers,
      });

      if (!response.ok) {
        appLogger.warn(
          LOG,
          `Gagal memuat riwayat shift kasir (HTTP ${response.status})`,
        );
        return { data: [] };
      }

      const json = await response.json();
      const rawList = Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json)
          ? json
          : [];

      const list: ActiveCashierShiftData[] = rawList.map((item: any) =>
        this.mapShiftRecord(item, resolvedCashierId, resolvedOutletId),
      );

      return {
        data: list,
        meta: json?.meta || { page, limit: lengthPage, total: list.length },
      };
    } catch (err: any) {
      appLogger.warn(LOG, "Error fetching cashier shifts history", err);
      return { data: [] };
    }
  }

  /**
   * Helper mapping record ERP ke struktur ActiveCashierShiftData
   */
  private static mapShiftRecord(
    data: any,
    fallbackCashierId?: string,
    fallbackOutletId?: string,
  ): ActiveCashierShiftData {
    return {
      id: String(data?.id || ""),
      cashier_id: data?.cashier_id || fallbackCashierId || "",
      outlet_id: data?.outlet_id || fallbackOutletId || "",
      outlet_name: data?.outlet_name || "SakuPOS - Retail",
      shift_open_time:
        data?.shift_open_time || data?.created_at || new Date().toISOString(),
      shift_close_time: data?.shift_close_time || null,
      opening_balance: Number(data?.opening_balance || 0),
      closing_balance:
        data?.closing_balance !== undefined && data?.closing_balance !== null
          ? Number(data.closing_balance)
          : null,
      status: data?.status || (data?.shift_close_time ? "closed" : "open"),
      opening_notes: data?.opening_notes || data?.notes || null,
      closing_notes: data?.closing_notes || null,
      company_id: data?.company_id,
      shift_number: data?.shift_number || data?.shift_code || undefined,
      raw: data,
    };
  }
}
