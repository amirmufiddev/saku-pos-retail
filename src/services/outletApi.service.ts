/**
 * ERP Outlet API Service (EAL-POS)
 * Endpoints:
 * 1. GET /outlets (Lists all accessible outlets)
 * 2. GET /outlets/:id (Fetch specific outlet details)
 *
 * Adaptasi:
 * “Branch” mart = outlet ERP;
 * Terminal mengutamakan VITE_OUTLET_ID aktif jika diset di env.
 */

import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import { Branch } from "../types";
import { sqliteDB } from "../db/sqliteStorage";
import { appLogger } from "../libs/appLogger";
import { erpHttpRequest } from "./erpHttpClient";

const LOG = "OutletApiService";

export interface ErpOutlet {
  id: string;
  name: string;
  code?: string;
  /** Prefix trx resmi ERP (contoh EMP01) — kolom outlets.trx_prefix */
  trx_prefix?: string;
  address?: string;
  phone?: string;
  telephone?: string;
  company_id?: string;
  parking_gate_id?: string;
  is_active?: boolean;
  is_primary?: boolean;
  raw?: any;
}

export interface OutletResolutionResult {
  selectedOutlet: ErpOutlet | null;
  outlets: ErpOutlet[];
  isConfiguredViaEnv: boolean;
  hasMultipleOutlets: boolean;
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

/**
 * Adapter: Mengubah objek ERP Outlet menjadi objek Branch (SakuPOS - Retail)
 */
export function adaptErpOutletToBranch(
  outlet: ErpOutlet,
  isPrimary = false,
): Branch {
  const cleanName = outlet.name || "Outlet EAL";
  let defaultCode = outlet.code;
  if (!defaultCode) {
    defaultCode = cleanName
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 6)
      .toUpperCase();
    if (!defaultCode) defaultCode = "OUTLET";
  }

  return {
    id: outlet.id,
    name: cleanName,
    code: defaultCode,
    address: outlet.address || "",
    phone: outlet.phone || outlet.telephone || "",
    isPrimary: Boolean(isPrimary),
  };
}

export class OutletApiService {
  private static readonly SELECTED_OUTLET_STORAGE_KEY = "eal_selected_outlet";

  /**
   * Mengambil VITE_OUTLET_ID dari environment terminal jika dikonfigurasi
   */
  public static getTerminalConfiguredOutletId(): string | null {
    const envVal = import.meta.env.VITE_OUTLET_ID?.trim();
    return envVal && envVal !== "" ? envVal : null;
  }

  /**
   * 1. GET /outlets
   * Mengambil daftar seluruh outlet yang dapat diakses pengguna dari backend ERP
   */
  public static async fetchOutlets(): Promise<ErpOutlet[]> {
    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.outlets.list}`;
    const headers = await getAuthHeaders();

    appLogger.debug(LOG, "Fetching outlets from:", url);
    const response = await erpHttpRequest(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      throw new Error(`Gagal memuat daftar outlet (HTTP ${response.status})`);
    }

    const json = await response.json();
    const rawList = Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.outlets)
        ? json.outlets
        : Array.isArray(json)
          ? json
          : [];

    return rawList
      .map((item: any): ErpOutlet => {
        const name = item.outlet_name || item.name || item.title || "Outlet";
        return {
          id: String(item.id || item.outlet_id || ""),
          name,
          code: item.code || item.outlet_code,
          trx_prefix: item.trx_prefix || item.trxPrefix,
          address: item.address || item.location,
          phone: item.phone || item.telephone,
          company_id: item.company_id,
          parking_gate_id: item.parking_gate_id,
          is_active: item.is_active !== false,
          raw: item,
        };
      })
      .filter((o: ErpOutlet) => Boolean(o.id));
  }

  /**
   * 2. GET /outlets/:id
   * Mengambil detail outlet spesifik berdasarkan ID
   */
  public static async fetchOutletById(
    outletId: string,
  ): Promise<ErpOutlet | null> {
    if (!outletId?.trim()) return null;

    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}${ERP_API_PATHS.outlets.byId(outletId)}`;
    const headers = await getAuthHeaders();

    appLogger.debug(LOG, "Fetching outlet by ID from:", url);
    const response = await erpHttpRequest(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      appLogger.warn(
        LOG,
        `Outlet ${outletId} tidak ditemukan (HTTP ${response.status})`,
      );
      return null;
    }

    const json = await response.json();
    const data = json?.data || json?.outlet || json;
    if (!data || typeof data !== "object") return null;

    const name = data.outlet_name || data.name || data.title || "Outlet";
    return {
      id: String(data.id || data.outlet_id || outletId),
      name,
      code: data.code || data.outlet_code,
      trx_prefix: data.trx_prefix || data.trxPrefix,
      address: data.address || data.location,
      phone: data.phone || data.telephone,
      company_id: data.company_id,
      parking_gate_id: data.parking_gate_id,
      is_active: data.is_active !== false,
      raw: data,
    };
  }

  private static applyOutletTrxPrefixToSettings(outlet: ErpOutlet): void {
    const trxPrefix = (outlet.trx_prefix || outlet.code || "EMP01").trim();
    const current = sqliteDB.getSettings();
    sqliteDB.saveSettings({
      ...current,
      invoicePrefix: trxPrefix,
      shopName: outlet.name || current.shopName,
      activeBranchId: outlet.id,
      address: outlet.address || current.address,
      phone: outlet.phone || outlet.telephone || current.phone,
    });
  }

  /**
   * Mengadaptasikan dan menyinkronkan seluruh outlet ERP ke dalam daftar Branch di SQLite lokal
   */
  public static syncOutletsToBranches(
    outlets: ErpOutlet[],
    activeOutletId?: string,
  ): Branch[] {
    if (!outlets || outlets.length === 0) {
      return sqliteDB.getBranches();
    }

    const syncedBranches: Branch[] = [];

    for (const outlet of outlets) {
      const isPrimary = Boolean(activeOutletId && activeOutletId === outlet.id);
      const branchData = adaptErpOutletToBranch(outlet, isPrimary);
      const saved = sqliteDB.saveBranch(branchData);
      syncedBranches.push(saved);
    }

    return syncedBranches;
  }

  /**
   * Menyimpan outlet yang dipilih sebagai outlet aktif terminal
   * Menyesuaikan:
   * 1. localStorage ('eal_selected_outlet')
   * 2. sqliteDB settings (activeBranchId, shopName, address, phone)
   * 3. sqliteDB active branch (isPrimary = true)
   * 4. Dispatch event 'outlet_changed' & 'user_session_changed'
   */
  public static selectAndActivateOutlet(outlet: ErpOutlet): void {
    if (!outlet || !outlet.id) return;

    appLogger.debug(
      LOG,
      `Mengaktifkan outlet terminal: ${outlet.name} (${outlet.id})`,
    );

    // 1. Simpan ke LocalStorage (+ company id untuk scope API Purchasing)
    localStorage.setItem(
      this.SELECTED_OUTLET_STORAGE_KEY,
      JSON.stringify(outlet),
    );
    if (outlet.company_id?.trim()) {
      localStorage.setItem("eal_company_id", outlet.company_id.trim());
    }

    // 2. Adaptasikan ke Branch & simpan ke SQLite
    const branch = adaptErpOutletToBranch(outlet, true);
    sqliteDB.saveBranch(branch);
    sqliteDB.setActiveBranch(outlet.id);
    this.applyOutletTrxPrefixToSettings(outlet);

    // 3. Update profil karyawan yang sedang login
    const currentEmp = sqliteDB.getCurrentUser();
    if (currentEmp) {
      currentEmp.branchId = outlet.id;
      currentEmp.address = outlet.name;
      sqliteDB.setCurrentUser(currentEmp);
    }

    // 4. Trigger events agar seluruh komponen UI bereaksi
    window.dispatchEvent(new CustomEvent("outlet_changed", { detail: outlet }));
    window.dispatchEvent(new Event("user_session_changed"));
  }

  /**
   * Mengambil outlet yang saat ini sedang aktif
   */
  /**
   * UUID outlet terminal tanpa fallback staging hardcode (R11).
   * Urutan: outlet terpilih → branch aktif → settings → env.
   */
  public static resolveTerminalOutletId(): string | null {
    const isUuid = (val?: string | null) =>
      Boolean(val && /^[0-9a-f-]{36}$/i.test(val.trim()));

    const fromStored = this.getActiveOutlet()?.id?.trim();
    if (isUuid(fromStored)) return fromStored!;

    const fromBranch = sqliteDB.getActiveBranch()?.id?.trim();
    if (isUuid(fromBranch)) return fromBranch!;

    const fromSettings = sqliteDB.getSettings()?.activeBranchId?.trim();
    if (isUuid(fromSettings)) return fromSettings!;

    const fromEnv =
      import.meta.env.VITE_OUTLET_ID?.trim() ||
      import.meta.env.VITE_FLOW_B_OUTLET_ID?.trim() ||
      "";
    if (isUuid(fromEnv)) return fromEnv;
    return null;
  }

  public static requireTerminalOutletId(context = "operasi POS"): string {
    const id = this.resolveTerminalOutletId();
    if (!id) {
      throw new Error(
        `Outlet terminal belum dikonfigurasi (${context}). Pilih outlet di aplikasi atau set VITE_OUTLET_ID di .env.`,
      );
    }
    return id;
  }

  public static getActiveOutlet(): ErpOutlet | null {
    // 1. Cek localStorage
    try {
      const stored = localStorage.getItem(this.SELECTED_OUTLET_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (
          parsed &&
          parsed.id &&
          /^[0-9a-f-]{36}$/i.test(String(parsed.id).trim())
        )
          return parsed;
      }
    } catch (_) {}

    // 2. Cek activeBranch di SQLite (hanya jika valid UUID outlet ERP, bukan dummy branch)
    const activeBranch = sqliteDB.getActiveBranch();
    if (activeBranch && /^[0-9a-f-]{36}$/i.test(activeBranch.id.trim())) {
      return {
        id: activeBranch.id,
        name: activeBranch.name,
        code: activeBranch.code,
        address: activeBranch.address,
        phone: activeBranch.phone,
        is_primary: true,
      };
    }

    return null;
  }

  /**
   * Alur Resolusi Outlet Pasca-Autentikasi (Post-Auth Flow):
   * Dipanggil tepat setelah login (SSO PIN atau SSO Web berhasil)
   *
   * Urutan Prioritas Pemilihan:
   * 1. VITE_OUTLET_ID dari environment terminal (jika diset)
   * 2. ssoResult.selectedOutlet (jika user hanya punya 1 outlet di SSO)
   * 3. Cached outlet dari sesi sebelumnya
   * 4. Outlet pertama dari hasil GET /outlets
   */
  public static async resolveActiveOutletAfterAuth(
    ssoResult?: any,
  ): Promise<OutletResolutionResult> {
    appLogger.debug(LOG, "Memulai resolusi outlet pasca-autentikasi...");

    const terminalEnvOutletId = this.getTerminalConfiguredOutletId();
    let availableOutlets: ErpOutlet[] = [];

    // 1. Ambil list outlet dari ERP endpoint GET /outlets
    try {
      availableOutlets = await this.fetchOutlets();
      appLogger.debug(
        LOG,
        `Berhasil memuat ${availableOutlets.length} outlet dari ERP.`,
      );
    } catch (err) {
      appLogger.warn(
        LOG,
        "Gagal memuat GET /outlets, mencoba fallback context:",
        err,
      );

      // Fallback: gunakan outlets dari ssoResult user-context jika ada
      if (Array.isArray(ssoResult?.outlets) && ssoResult.outlets.length > 0) {
        availableOutlets = ssoResult.outlets.map((o: any) => ({
          id: String(o.id || ""),
          name: o.name || o.outlet_name || "Outlet",
          code: o.code,
          address: o.address,
        }));
      } else {
        // Fallback terakhir: gunakan branch SQLite lokal yang ada
        const localBranches = sqliteDB.getBranches();
        availableOutlets = localBranches.map((b) => ({
          id: b.id,
          name: b.name,
          code: b.code,
          address: b.address,
          phone: b.phone,
          is_primary: b.isPrimary,
        }));
      }
    }

    // 2. Jika VITE_OUTLET_ID dikonfigurasi di terminal (.env):
    if (terminalEnvOutletId) {
      appLogger.debug(
        LOG,
        `Menemukan VITE_OUTLET_ID di environment: ${terminalEnvOutletId}`,
      );

      let matchedOutlet = availableOutlets.find(
        (o) => o.id === terminalEnvOutletId,
      );

      // Jika belum ada di list yang ter-fetch, ambil via GET /outlets/:id
      if (!matchedOutlet) {
        try {
          const fetchedDetail = await this.fetchOutletById(terminalEnvOutletId);
          if (fetchedDetail) {
            matchedOutlet = fetchedDetail;
            availableOutlets.push(fetchedDetail);
          }
        } catch (detailErr) {
          appLogger.warn(LOG, "Gagal mengambil GET /outlets/:id:", detailErr);
        }
      }

      if (matchedOutlet) {
        this.syncOutletsToBranches(availableOutlets, matchedOutlet.id);
        this.selectAndActivateOutlet(matchedOutlet);
        return {
          selectedOutlet: matchedOutlet,
          outlets: availableOutlets,
          isConfiguredViaEnv: true,
          hasMultipleOutlets: availableOutlets.length > 1,
        };
      }
    }

    // 3. Prioritas berikutnya: User context outlet
    let chosenOutlet: ErpOutlet | null = null;

    if (ssoResult?.selectedOutlet?.id) {
      chosenOutlet =
        availableOutlets.find((o) => o.id === ssoResult.selectedOutlet.id) ||
        ssoResult.selectedOutlet;
    } else if (availableOutlets.length === 1) {
      chosenOutlet = availableOutlets[0];
    } else {
      // Cek cached outlet sebelumnya
      const cached = this.getActiveOutlet();
      if (cached && availableOutlets.some((o) => o.id === cached.id)) {
        chosenOutlet =
          availableOutlets.find((o) => o.id === cached.id) || cached;
      } else if (availableOutlets.length > 0) {
        chosenOutlet = availableOutlets[0];
      }
    }

    // Sinkronkan ke Branch SQLite
    this.syncOutletsToBranches(availableOutlets, chosenOutlet?.id);

    if (chosenOutlet) {
      this.selectAndActivateOutlet(chosenOutlet);
    }

    return {
      selectedOutlet: chosenOutlet,
      outlets: availableOutlets,
      isConfiguredViaEnv: false,
      hasMultipleOutlets: availableOutlets.length > 1,
    };
  }
}
