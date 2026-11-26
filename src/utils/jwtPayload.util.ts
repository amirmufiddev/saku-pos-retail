function preferredCompanyCode(): string {
  if (typeof import.meta === "undefined") return "";
  return String(import.meta.env?.VITE_COMPANY_CODE || "")
    .trim()
    .toUpperCase();
}

export function decodeJwtPayload(
  token: string | null,
): Record<string, unknown> {
  if (!token) return {};
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(decodeURIComponent(escape(atob(payload)))) as Record<
      string,
      unknown
    >;
  } catch {
    return {};
  }
}

function readOutletCompanyIdFromStorage(): string | undefined {
  for (const key of ["eal_selected_outlet", "eal_active_outlet"]) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as { company_id?: string };
      if (parsed.company_id?.trim()) return parsed.company_id.trim();
    } catch {
      // ignore
    }
  }
  return undefined;
}

/** Company id dari role JWT. Jika VITE_COMPANY_CODE diisi, hanya kode itu yang dipakai. */
export function pickCompanyIdFromRoles(roles: unknown): string | undefined {
  if (!Array.isArray(roles)) return undefined;
  const preferred = preferredCompanyCode();
  let first: string | undefined;
  for (const r of roles) {
    if (!r || typeof r !== "object") continue;
    const row = r as Record<string, unknown>;
    const code = String(row.company_code || row.companyCode || "")
      .trim()
      .toUpperCase();
    const id = row.company_id ?? row.companyId;
    if (typeof id !== "string" || !id.trim()) continue;
    const companyId = id.trim();
    if (!first) first = companyId;
    if (preferred && code === preferred) return companyId;
  }
  return preferred ? undefined : first;
}

function pickCompanyIdFromJwtClaims(
  claims: Record<string, unknown>,
): string | undefined {
  const fromCompanyRole = pickCompanyIdFromRoles(claims.roles);
  if (fromCompanyRole) return fromCompanyRole;

  const fromJwt = claims.company_id;
  if (typeof fromJwt === "string" && fromJwt.trim()) {
    return fromJwt.trim();
  }

  const roles = claims.roles;
  if (Array.isArray(roles) && roles.length === 1) {
    const r = roles[0];
    if (r && typeof r === "object") {
      const id =
        (r as Record<string, unknown>).company_id ??
        (r as Record<string, unknown>).companyId;
      if (typeof id === "string" && id.trim()) return id.trim();
    }
  }

  return undefined;
}

/**
 * UUID company ERP untuk scope API (Purchasing PO/PR, vendor, stok).
 * Urutan: sesi login → JWT → outlet aktif → env terminal.
 */
export function readCompanyIdFromSession(): string | undefined {
  const storedCompany = localStorage.getItem("eal_company_id");
  if (storedCompany?.trim()) return storedCompany.trim();

  const claims = decodeJwtPayload(
    localStorage.getItem("eal_erp_token") ||
      localStorage.getItem("eal_sso_token"),
  );
  const fromJwt = pickCompanyIdFromJwtClaims(claims);
  if (fromJwt) return fromJwt;

  try {
    const userStr = localStorage.getItem("eal_auth_user");
    if (userStr) {
      const user = JSON.parse(userStr) as { company_id?: string };
      if (user.company_id?.trim()) return user.company_id.trim();
    }
  } catch {
    // ignore
  }

  const fromOutlet = readOutletCompanyIdFromStorage();
  if (fromOutlet) return fromOutlet;

  const fromEnv =
    typeof import.meta !== "undefined"
      ? import.meta.env?.VITE_COMPANY_ID?.trim()
      : "";
  if (fromEnv) return fromEnv;

  return undefined;
}
