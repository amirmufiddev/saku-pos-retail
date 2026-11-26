/**
 * Employee & Staff Auth API Service (EAL-POS ERP / SSO)
 * Endpoints:
 * - POST /api/direct-auth/sign-in/pin (Kasir SSO PIN Direct Auth)
 * - GET  /roles/:id (Izin & Detail Role Akses SSO)
 * - Sesi JWT kasir & sinkronisasi dengan SQLite lokal
 */

import { SsoAuthService } from "./ssoAuthService";
import { sqliteDB } from "../db/sqliteStorage";
import { Employee, EmployeeRole } from "../types";

export interface SsoRoleDetail {
  id: string;
  name: string;
  code?: string;
  description?: string;
  permissions?: string[];
}

export class EmployeeAuthApiService {
  private static readonly ssoService = new SsoAuthService();

  /**
   * Mengambil sesi login kasir yang sedang aktif dari SSO / ERP
   */
  public static getActiveSsoSession() {
    const ssoToken = localStorage.getItem("eal_sso_token");
    const erpToken = localStorage.getItem("eal_erp_token");
    const userJson = localStorage.getItem("eal_auth_user");
    let user: any = null;
    try {
      if (userJson) user = JSON.parse(userJson);
    } catch (_) {}

    return {
      isAuthenticated: Boolean(ssoToken || erpToken),
      ssoToken,
      erpToken,
      user,
      cashierName:
        user?.name ||
        localStorage.getItem("cashier_name") ||
        sqliteDB.getCurrentUser()?.name ||
        "Kasir",
      roles: user?.roles || [],
      permissions: user?.permissions || [],
    };
  }

  /**
   * GET /roles/:id (dari SSO Base URL)
   */
  public static async fetchRoleDetail(roleId: string): Promise<{
    ok: boolean;
    message: string;
    role?: SsoRoleDetail;
  }> {
    if (!roleId) return { ok: false, message: "Role ID tidak valid" };

    const ssoBaseUrl = (
      import.meta.env.VITE_API_URL_SSO ||
      ""
    ).replace(/\/$/, "");
    const ssoToken = localStorage.getItem("eal_sso_token");

    try {
      const res = await fetch(
        `${ssoBaseUrl}/api/roles/${encodeURIComponent(roleId)}`,
        {
          headers: {
            Authorization: `Bearer ${ssoToken || ""}`,
            Accept: "application/json",
          },
        },
      );

      if (!res.ok) {
        return { ok: false, message: `Gagal memuat role (HTTP ${res.status})` };
      }

      const json = await res.json();
      const d = json?.data || json;

      return {
        ok: true,
        message: "Role berhasil dimuat",
        role: {
          id: String(d.id || roleId),
          name: d.name || d.title || "Role",
          code: d.code,
          description: d.description,
          permissions: Array.isArray(d.permissions)
            ? d.permissions.map((p: any) =>
                typeof p === "string" ? p : p.name || p.code,
              )
            : [],
        },
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || "Gagal koneksi ke SSO Roles",
      };
    }
  }

  /**
   * Login Kasir via SSO Direct PIN
   */
  public static async loginWithPin(pin: string) {
    const result = await this.ssoService.loginWithPin(pin);

    // Jika berhasil, sinkronkan ke SQLite current user
    if (result.success && result.user) {
      const mappedRole: EmployeeRole =
        result.roles &&
        result.roles.some((r: any) => {
          const rName =
            typeof r === "string"
              ? r.toLowerCase()
              : (r.name || "").toLowerCase();
          return (
            rName.includes("admin") ||
            rName.includes("owner") ||
            rName.includes("supervisor")
          );
        })
          ? "Manager"
          : "Cashier";

      const employee: Employee = {
        id: String(result.user.id || `EMP-${Date.now()}`),
        name: result.user.name || result.user.email || "Kasir SSO",
        phone: result.user.phone || "",
        address: result.selectedOutlet?.name || "Outlet EAL",
        joiningDate: new Date().toISOString().split("T")[0],
        status: "Active",
        role: mappedRole,
        pin: pin,
        branchId:
          result.selectedOutlet?.id || sqliteDB.getSettings()?.activeBranchId,
      };

      sqliteDB.saveEmployee(employee);
      sqliteDB.setCurrentUser(employee);
      window.dispatchEvent(new Event("user_session_changed"));
    }

    return result;
  }
}
