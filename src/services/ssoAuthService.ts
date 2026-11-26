/**
 * SSO Authentication Service (EAL-POS)
 * Handles PIN Direct Auth & OAuth 2.0 PKCE via Electron Main Process (BFF)
 *
 * Note: Functions are prepared for future activation as requested.
 * Do not invoke in active production flow until ready.
 */

import type {
  SsoLoginResult,
  SsoAppMenu,
  SsoOutlet,
  SsoUser,
} from "../types/sso";
import { appLogger } from "../libs/appLogger";
import { pickCompanyIdFromRoles } from "../utils/jwtPayload.util";
import { clearPosSessionEmployee } from "../utils/posSessionEmployee.util";

const LOG = "SSO Service";

function getSsoBridge() {
  const win = window as any;
  return win.electronAPI?.sso || win.electron?.sso || null;
}

function getElectronInvoke() {
  const win = window as any;
  if (typeof win.electron?.invoke === "function") {
    return win.electron.invoke.bind(win.electron);
  }
  if (typeof win.electronAPI?.invoke === "function") {
    return win.electronAPI.invoke.bind(win.electronAPI);
  }
  return null;
}

export class SsoAuthService {
  private static readonly ERP_TOKEN_KEY = "eal_erp_token";
  private static readonly SSO_TOKEN_KEY = "eal_sso_token";
  private static readonly USER_DATA_KEY = "eal_auth_user";
  private static readonly OUTLET_DATA_KEY = "eal_selected_outlet";
  private static readonly COMPANY_ID_KEY = "eal_company_id";
  private static readonly ROLES_KEY = "eal_auth_roles";

  /**
   * Cek apakah berjalan di lingkungan Electron Desktop
   */
  public isElectronAvailable(): boolean {
    const win = window as any;
    return !!(win.electronAPI?.isElectron || win.electron?.isElectron);
  }

  /**
   * Login SSO menggunakan 5-Digit PIN (Direct Auth)
   * Memanggil IPC Main Process: 'start-sso-pin-login'
   * Jika bridge belum tersedia atau di browser, otomatis fallback ke direct HTTP fetch
   */
  public async loginWithPin(pin: string): Promise<SsoLoginResult> {
    const bridge = getSsoBridge();
    const invoker = getElectronInvoke();

    if (bridge?.loginWithPin) {
      try {
        appLogger.debug(LOG, "Calling Electron Bridge loginWithPin...");
        const res = await bridge.loginWithPin(pin);
        appLogger.debug(LOG, "Electron Bridge PIN Login SUCCESS:\n", res);
        return res;
      } catch (err: any) {
        appLogger.warn(
          LOG,
          "Bridge loginWithPin failed, trying direct HTTP fetch:",
          err?.message || err,
        );
      }
    } else if (invoker) {
      try {
        appLogger.debug(
          LOG,
          "Calling Electron IPC invoker start-sso-pin-login...",
        );
        const res = await invoker("start-sso-pin-login", pin);
        appLogger.debug(
          LOG,
          "Electron IPC start-sso-pin-login SUCCESS:\n",
          res,
        );
        return res;
      } catch (err: any) {
        appLogger.warn(
          LOG,
          "Invoker start-sso-pin-login failed, trying direct HTTP fetch:",
          err?.message || err,
        );
      }
    }

    return await this.directPinLogin(pin);
  }

  /**
   * Direct HTTP Auth untuk PIN Login (Bypass Electron IPC jika tidak tersedia)
   */
  public async directPinLogin(pin: string): Promise<SsoLoginResult> {
    const ssoBaseUrl = (
      import.meta.env.VITE_API_URL_SSO ||
      ""
    ).replace(/\/$/, "");
    const clientId =
      import.meta.env.VITE_OAUTH_CLIENT_ID ||
      "lcBJzhWscSFYAJgezFehNBzWeuSklVLD";
    const clientSecret =
      import.meta.env.VITE_OAUTH_CLIENT_SECRET ||
      "xHcPeJFImnTWKMNoYKnVgCGKQapyDrjg";
    const erpApiUrl = (
      import.meta.env.VITE_ERP_API_URL ||
      import.meta.env.VITE_API_URL ||
      ""
    )
      .replace(/\/api\/?$/, "")
      .replace(/\/$/, "");
    const erpExchangePath =
      import.meta.env.VITE_ERP_SSO_EXCHANGE_PATH || "/api/auth/sso/exchange";
    const appMenusUrl = `${ssoBaseUrl}/api/auth/oauth2/app-menus`;

    const pinUrl = `${ssoBaseUrl}/api/direct-auth/sign-in/pin`;
    appLogger.debug(LOG, "Direct POST to SSO PIN endpoint:", pinUrl);
    appLogger.debug(LOG, "Client ID:", clientId);

    const res = await fetch(pinUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-client-id": clientId,
        "x-client-secret": clientSecret,
      },
      body: JSON.stringify({ pin }),
    });

    const rawText = await res.text();
    let resData: any = null;
    try {
      resData = JSON.parse(rawText);
    } catch (_) {
      resData = rawText;
    }

    appLogger.debug(
      LOG,
      `[SSO Service] Direct PIN Auth Status: ${res.status} ${res.statusText}`,
    );
    appLogger.debug(
      LOG,
      "Direct PIN Auth Response Payload:\n",
      typeof resData === "object" ? JSON.stringify(resData, null, 2) : resData,
    );

    if (!res.ok) {
      let errMsg = `PIN Login gagal (Status ${res.status})`;
      if (resData && typeof resData === "object") {
        errMsg = resData.message || resData.error || errMsg;
      }
      appLogger.error(LOG, "Direct PIN Auth Failed:", errMsg);
      throw new Error(errMsg);
    }

    const tokenData = resData;
    const ssoAccessToken = tokenData.access_token;
    if (!ssoAccessToken) {
      appLogger.error(
        LOG,
        "Token SSO tidak ditemukan dalam payload:",
        tokenData,
      );
      throw new Error("Token SSO tidak ditemukan dalam respon server.");
    }

    appLogger.debug(
      LOG,
      "Fetching user-context, erp exchange, and app-menus in parallel...",
    );

    // Parallel fetch user-context, erp exchange, app menus
    const [userCtxRes, erpRes, menusRes] = await Promise.allSettled([
      fetch(`${ssoBaseUrl}/api/auth/oauth2/user-context`, {
        headers: { Authorization: `Bearer ${ssoAccessToken}` },
      }).then(async (r) => {
        const text = await r.text();
        try {
          const json = JSON.parse(text);
          appLogger.debug(LOG, "User Context Response:\n", json);
          return r.ok ? json : null;
        } catch (_) {
          return null;
        }
      }),

      fetch(
        `${erpApiUrl}${erpExchangePath}?client_id=${encodeURIComponent(clientId)}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${ssoAccessToken}` },
        },
      ).then(async (r) => {
        const text = await r.text();
        try {
          const json = JSON.parse(text);
          appLogger.debug(LOG, "ERP Exchange Response:\n", json);
          return r.ok ? json : null;
        } catch (_) {
          return null;
        }
      }),

      fetch(`${appMenusUrl}?client_id=${encodeURIComponent(clientId)}`, {
        headers: { Authorization: `Bearer ${ssoAccessToken}` },
      }).then(async (r) => {
        const text = await r.text();
        try {
          const json = JSON.parse(text);
          appLogger.debug(LOG, "App Menus Response:\n", json);
          return r.ok ? json : { menus: [] };
        } catch (_) {
          return { menus: [] };
        }
      }),
    ]);

    const userContext =
      userCtxRes.status === "fulfilled" ? userCtxRes.value : null;
    const erpSession = erpRes.status === "fulfilled" ? erpRes.value : null;
    const appMenus =
      menusRes.status === "fulfilled" ? menusRes.value : { menus: [] };

    const outlets = userContext?.outlets || [];
    const selectedOutlet = outlets.length > 0 ? outlets[0] : null;

    const result: SsoLoginResult = {
      success: true,
      sso_access_token: ssoAccessToken,
      erp_access_token:
        erpSession?.access_token ||
        erpSession?.data?.access_token ||
        erpSession?.token ||
        null,
      user: erpSession?.user || userContext?.user || null,
      roles: userContext?.roles || erpSession?.user?.roles || [],
      permissions: userContext?.permissions || [],
      outlets: outlets,
      selectedOutlet: selectedOutlet,
      company_id: userContext?.company_id || null,
      department_id: userContext?.department_id || null,
      menus: appMenus?.menus || [],
    };

    appLogger.debug(
      LOG,
      ">>> FINAL DIRECT PIN AUTH RESULT <<<:\n",
      JSON.stringify(result, null, 2),
    );

    return result;
  }

  /**
   * Login SSO menggunakan Web Popup (OAuth 2.0 PKCE Flow)
   * Memanggil IPC Main Process: 'start-sso-login'
   */
  public async loginWithWeb(): Promise<SsoLoginResult> {
    const bridge = getSsoBridge();
    const invoker = getElectronInvoke();

    if (bridge?.loginWithWeb) {
      appLogger.debug(LOG, "Calling Electron Bridge loginWithWeb...");
      const res = await bridge.loginWithWeb();
      appLogger.debug(LOG, "Electron Bridge Web Login SUCCESS:\n", res);
      return res;
    }
    if (invoker) {
      appLogger.debug(LOG, "Calling Electron IPC invoker start-sso-login...");
      const res = await invoker("start-sso-login");
      appLogger.debug(LOG, "Electron IPC start-sso-login SUCCESS:\n", res);
      return res;
    }

    throw new Error("Electron SSO Bridge tidak tersedia pada platform ini.");
  }

  /**
   * Mengambil pembaruan daftar menu navigasi aplikasi POS dari SSO
   */
  public async refreshAppMenus(): Promise<SsoAppMenu[]> {
    const bridge = getSsoBridge();
    const invoker = getElectronInvoke();

    if (bridge?.refreshAppMenus) {
      const res = await bridge.refreshAppMenus();
      return res?.menus || [];
    }
    if (invoker) {
      const res = await invoker("refresh-sso-app-menus");
      return res?.menus || [];
    }

    return [];
  }

  /**
   * Mengambil token SSO tersimpan dari safeStorage Electron
   */
  public async getStoredToken(): Promise<string | null> {
    const bridge = getSsoBridge();
    const invoker = getElectronInvoke();

    if (bridge?.getStoredToken) {
      return await bridge.getStoredToken();
    }
    if (invoker) {
      return await invoker("get-stored-sso-token");
    }
    return null;
  }

  /**
   * Logout dan hapus sesi SSO lokal
   */
  public async logout(): Promise<void> {
    try {
      const bridge = getSsoBridge();
      const invoker = getElectronInvoke();

      if (bridge?.logout) {
        await bridge.logout();
      } else if (invoker) {
        await invoker("clear-sso-session");
      }
    } catch (e) {
      appLogger.warn(LOG, "Failed to clear token on main process:", e);
    } finally {
      localStorage.removeItem(SsoAuthService.ERP_TOKEN_KEY);
      localStorage.removeItem(SsoAuthService.SSO_TOKEN_KEY);
      localStorage.removeItem(SsoAuthService.USER_DATA_KEY);
      localStorage.removeItem(SsoAuthService.OUTLET_DATA_KEY);
      localStorage.removeItem(SsoAuthService.COMPANY_ID_KEY);
      localStorage.removeItem(SsoAuthService.ROLES_KEY);
      clearPosSessionEmployee();
    }
  }

  /**
   * Helper Penyimpanan Token & State Sesi ke LocalStorage
   */
  public saveSessionToStorage(result: SsoLoginResult): void {
    if (result.erp_access_token) {
      localStorage.setItem(
        SsoAuthService.ERP_TOKEN_KEY,
        result.erp_access_token,
      );
    }
    if (result.sso_access_token) {
      localStorage.setItem(
        SsoAuthService.SSO_TOKEN_KEY,
        result.sso_access_token,
      );
    }
    if (result.user) {
      localStorage.setItem(
        SsoAuthService.USER_DATA_KEY,
        JSON.stringify(result.user),
      );
    }
    if (Array.isArray(result.roles)) {
      localStorage.setItem(
        SsoAuthService.ROLES_KEY,
        JSON.stringify(result.roles),
      );
    }
    if (result.selectedOutlet) {
      localStorage.setItem(
        SsoAuthService.OUTLET_DATA_KEY,
        JSON.stringify(result.selectedOutlet),
      );
    }
    const companyId =
      result.company_id?.trim() ||
      pickCompanyIdFromRoles(result.roles) ||
      (
        result.selectedOutlet as { company_id?: string } | null | undefined
      )?.company_id?.trim();
    if (companyId) {
      localStorage.setItem(SsoAuthService.COMPANY_ID_KEY, companyId);
    }
  }

  /**
   * Logika Resolusi Outlet & Penentuan Rute Pasca-Login
   * Sesuai Dokumen Bagian 5 (Logika Auto-Select Outlet & Post-Login Route)
   */
  public resolveOutletAndRoute(result: SsoLoginResult): {
    targetRoute: "/home" | "/settings";
    selectedOutlet: SsoOutlet | null;
  } {
    const roles = Array.isArray(result.roles) ? result.roles : [];
    const isSuperAdmin = roles.some((r) => {
      const name = (
        typeof r === "string"
          ? r
          : (r as any)?.role_name || (r as any)?.name || ""
      ).toLowerCase();
      return name.includes("admin") || name.includes("super");
    });

    // 1. Kasir Super Admin diarahkan ke settings
    if (isSuperAdmin) {
      return {
        targetRoute: "/settings",
        selectedOutlet: result.selectedOutlet || result.outlets[0] || null,
      };
    }

    // 2. Prioritas 1: Single Outlet -> Langsung ke /home
    if (result.outlets.length === 1) {
      return {
        targetRoute: "/home",
        selectedOutlet: result.outlets[0],
      };
    }

    // 3. Prioritas 2: Multi Outlet -> Default outlet pertama, kasir bisa ganti
    if (result.outlets.length > 1) {
      return {
        targetRoute: "/home",
        selectedOutlet: result.selectedOutlet || result.outlets[0],
      };
    }

    // 4. Prioritas 3: Fallback ke cached outlet
    let cachedOutlet: SsoOutlet | null = null;
    try {
      const stored = localStorage.getItem(SsoAuthService.OUTLET_DATA_KEY);
      if (stored) cachedOutlet = JSON.parse(stored);
    } catch (_) {}

    return {
      targetRoute: cachedOutlet ? "/home" : "/settings",
      selectedOutlet: cachedOutlet,
    };
  }
}

export const ssoAuthService = new SsoAuthService();
