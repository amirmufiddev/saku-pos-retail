/**
 * POS EDC Configurations & Sales Configuration API Service (EAL ERP)
 * Endpoints: lihat `ERP_API_PATHS.edc` dan `ERP_API_PATHS.posSales.config`
 */

import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import type { EdcConfiguration, EdcConnectionType } from "../types/edc-config";
import { resolveEdcBaudRate } from "../types/edc-config";
import {
  buildErpAuthHeaders,
  erpHttpRequest,
  getErpApiBaseUrl,
} from "./erpHttpClient";
import { OutletApiService } from "./outletApi.service";
import { sqliteDB } from "../db/sqliteStorage";

export interface PosSalesErpConfig {
  API_REQUEST_TIMEOUT_MS?: number;
  min_version?: string;
  redenomination?: {
    is_active: boolean;
    rate: number;
    eligible_methods: string[];
    rounding_mode?: string;
  };
  block_inactive_wristband_transaction?: boolean;
}

export interface ErpEdcItem {
  id?: string;
  name?: string;
  bank?: string;
  connection_type?: string;
  host?: string;
  ip_address?: string;
  ip_pis?: string;
  ip_terminal?: string;
  port?: number;
  baud_rate?: number;
  port_path?: string;
  serial_port?: string;
  terminal_id?: string;
  tid?: string;
  is_default?: boolean;
  is_active?: boolean;
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export class EdcApiService {
  static getTenantInfo() {
    const active = OutletApiService.getActiveOutlet();
    const envOutletId =
      (import.meta.env.VITE_OUTLET_ID as string | undefined)?.trim() || "";
    const outletId = active?.id?.trim() || envOutletId || "";

    let outletName = active?.name?.trim() || "";
    if (!outletName) {
      const branch = sqliteDB.getActiveBranch();
      if (branch?.name?.trim()) {
        outletName = branch.name.trim();
      }
    }
    if (!outletName) {
      outletName = sqliteDB.getSettings()?.shopName?.trim() || "";
    }

    return {
      appName: import.meta.env.VITE_EAL_APP_NAME || "RETAILPOS",
      apiKey: import.meta.env.VITE_EAL_API_KEY
        ? "••••••••••••••••"
        : "Belum diisi",
      appKey: import.meta.env.VITE_EAL_APP_KEY || "Belum diisi",
      outletId: outletId || "Belum diisi",
      outletName: outletName || "Belum dikonfigurasi",
      apiUrl: getErpApiBaseUrl(),
      hasToken: Boolean(
        localStorage.getItem("eal_erp_token") ||
        localStorage.getItem("eal_sso_token"),
      ),
    };
  }

  static async fetchPosSalesConfig(): Promise<{
    ok: boolean;
    config: PosSalesErpConfig | null;
    message: string;
  }> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      const headers = await buildErpAuthHeaders("jwt-or-eagle");

      const res = await erpHttpRequest(
        `${getErpApiBaseUrl()}${ERP_API_PATHS.posSales.config}`,
        {
          method: "GET",
          headers,
          signal: controller.signal,
        },
      );
      clearTimeout(timeoutId);

      const body = await res.json().catch(() => null);

      if (!res.ok) {
        return {
          ok: false,
          config: null,
          message:
            body?.message ||
            `HTTP ${res.status}: Gagal memuat parameter penjualan ERP`,
        };
      }

      return {
        ok: true,
        config: (body?.data ?? body) as PosSalesErpConfig,
        message: "Parameter penjualan ERP Cloud berhasil disinkronkan",
      };
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Gagal terhubung ke ERP Cloud (timeout/offline)";
      return { ok: false, config: null, message };
    }
  }

  static async fetchErpEdcConfigurations(outletId?: string | null): Promise<{
    ok: boolean;
    edcList: EdcConfiguration[];
    message: string;
    requiresAuth?: boolean;
  }> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const headers = await buildErpAuthHeaders("jwt-only");

      const resolvedOutlet =
        (outletId && outletId.trim()) ||
        OutletApiService.resolveTerminalOutletId() ||
        "";
      const query = new URLSearchParams({ page: "1", limit: "100" });
      if (resolvedOutlet) {
        query.set("outlet_id", resolvedOutlet);
      }

      const url = `${getErpApiBaseUrl()}${ERP_API_PATHS.edc.configurations}?${query.toString()}`;
      const res = await erpHttpRequest(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const body = await res.json().catch(() => null);

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          edcList: [],
          message:
            "Sesi kasir kadaluarsa atau otorisasi login SSO / ERP diperlukan untuk mengakses master EDC Cloud.",
          requiresAuth: true,
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          edcList: [],
          message:
            body?.message ||
            `Gagal mengambil konfigurasi EDC dari ERP (HTTP ${res.status})`,
        };
      }

      const rawItems = Array.isArray(body?.data)
        ? body.data
        : Array.isArray(body)
          ? body
          : [];

      const edcList: EdcConfiguration[] = rawItems.map(
        (item: ErpEdcItem, index: number) => {
          const rawConn = String(item.connection_type || "").toUpperCase();
          const connectionType: EdcConnectionType =
            rawConn.includes("SERIAL") || rawConn.includes("USB")
              ? "SERIAL"
              : "TCP_IP";

          return {
            id: item.id ? String(item.id) : `ERP-EDC-${index + 1}`,
            name: item.name || `EDC ${item.bank || "Ingenico"} Cloud`,
            bank: item.bank || "Danamon",
            connectionType,
            host: item.host || item.ip_address || null,
            ipPis: item.ip_pis || null,
            ipTerminal: item.ip_terminal || item.host || null,
            port: item.port
              ? Number(item.port)
              : connectionType === "TCP_IP"
                ? 2001
                : null,
            baudRate: resolveEdcBaudRate(
              item.baud_rate ? Number(item.baud_rate) : undefined,
              connectionType,
            ),
            portPath: item.port_path || item.serial_port || null,
            isDefault: Boolean(item.is_default),
            terminalId: item.terminal_id || item.tid || null,
            lastTestStatus: null,
            lastTestedAt: null,
            lastTestError: null,
            isActive: item.is_active !== false && item.status !== "inactive",
          };
        },
      );

      return {
        ok: true,
        edcList,
        message: `Berhasil sinkronisasi ${edcList.length} mesin EDC dari ERP Cloud.`,
      };
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server ERP untuk konfigurasi EDC.";
      return { ok: false, edcList: [], message };
    }
  }

  static async pushEdcConfiguration(config: EdcConfiguration): Promise<{
    ok: boolean;
    data: unknown;
    message: string;
    requiresAuth?: boolean;
  }> {
    try {
      const outletId = OutletApiService.resolveTerminalOutletId();
      const payload: Record<string, unknown> = {
        name: config.name,
        bank: config.bank || "Danamon",
        connection_type: config.connectionType,
        terminal_id: config.terminalId,
        is_default: config.isDefault,
        is_active: config.isActive,
      };

      if (outletId) {
        payload.outlet_id = outletId;
      }

      if (config.connectionType === "TCP_IP") {
        payload.host = config.host;
        payload.ip_pis = config.ipPis;
        payload.ip_terminal = config.ipTerminal;
        payload.port = config.port;
        payload.baud_rate = config.baudRate;
      } else {
        payload.port_path = config.portPath;
        payload.baud_rate = config.baudRate;
      }

      const headers = await buildErpAuthHeaders("jwt-only");
      const res = await erpHttpRequest(
        `${getErpApiBaseUrl()}${ERP_API_PATHS.edc.configurations}`,
        {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        },
      );

      const body = await res.json().catch(() => null);

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          data: null,
          message:
            "Dibutuhkan otorisasi login SSO / JWT kasir untuk mendaftarkan konfigurasi EDC ke ERP Cloud.",
          requiresAuth: true,
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          data: null,
          message:
            body?.message ||
            `Gagal mendaftarkan EDC ke ERP Cloud (HTTP ${res.status})`,
        };
      }

      return {
        ok: true,
        data: body?.data ?? body,
        message: `Konfigurasi EDC "${config.name}" berhasil didaftarkan ke ERP Cloud!`,
      };
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Gagal mengirim konfigurasi EDC ke ERP Cloud.";
      return { ok: false, data: null, message };
    }
  }
}
