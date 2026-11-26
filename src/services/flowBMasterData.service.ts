/**
 * Flow B master data — resolve type / category / department / outlet dari ERP (F10b).
 * Env hanya fallback jika API kosong atau offline cache.
 */

import type { FlowBProductEnvConfig } from "../mappers/product-to-erp-create.mapper";
import { Product } from "../types";
import { isUuid } from "./posBillingApi.service";
import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import {
  buildErpAuthHeaders,
  erpHttpRequest,
  getErpApiBaseUrl,
} from "./erpHttpClient";
import { OutletApiService } from "./outletApi.service";
import { readCompanyIdFromSession } from "../utils/jwtPayload.util";

const CACHE_KEY = "eal_flow_b_master_cache_v5";
const LAST_DEPT_KEY = "eal_flow_b_last_department_id";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface ErpProductCategoryOption {
  id: string;
  name: string;
  slug?: string;
  type_id?: string;
}

export interface ErpDepartmentOption {
  id: string;
  name: string;
  code?: string;
}

interface FlowBMasterCache {
  fetchedAt: string;
  companyId: string;
  productTypeId: string;
  productTypeName?: string;
  categories: ErpProductCategoryOption[];
  departments: ErpDepartmentOption[];
}

function readCache(): FlowBMasterCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FlowBMasterCache;
    if (!parsed.fetchedAt || !parsed.productTypeId) return null;
    const age = Date.now() - new Date(parsed.fetchedAt).getTime();
    if (age > CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(cache: FlowBMasterCache): void {
  localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
}

function envFallbackTypeId(): string {
  return import.meta.env.VITE_FLOW_B_PRODUCT_TYPE_ID?.trim() || "";
}

function envFallbackCategoryId(): string {
  return import.meta.env.VITE_FLOW_B_PRODUCT_CATEGORY_ID?.trim() || "";
}

function envFallbackDepartmentId(): string {
  return (
    import.meta.env.VITE_FLOW_B_DEPARTMENT_ID?.trim() ||
    import.meta.env.VITE_DEPARTMENT_ID?.trim() ||
    ""
  );
}

function resolveOutletId(): string {
  return OutletApiService.resolveTerminalOutletId() || "";
}

async function fetchJson(
  url: string,
): Promise<{ ok: boolean; data: unknown; message: string }> {
  const headers = await buildErpAuthHeaders("jwt-only");
  const res = await erpHttpRequest(url, { method: "GET", headers });
  const json = await res.json().catch(() => null);
  const message =
    json &&
    typeof json === "object" &&
    "message" in json &&
    typeof (json as { message: unknown }).message === "string"
      ? (json as { message: string }).message
      : `HTTP ${res.status}`;
  const data =
    json && typeof json === "object" && "data" in json
      ? (json as { data: unknown }).data
      : json;
  return { ok: res.ok, data, message };
}

/** Parse list dari envelope ERP ({ data: [...] } atau { data: { data, meta } }). */
function asArray(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  const record = data as {
    items?: unknown[];
    data?: unknown;
    rows?: unknown[];
  };
  if (Array.isArray(record.items)) return record.items;
  if (Array.isArray(record.rows)) return record.rows;
  if (Array.isArray(record.data)) return record.data;
  if (
    record.data &&
    typeof record.data === "object" &&
    Array.isArray((record.data as { data?: unknown[] }).data)
  ) {
    return (record.data as { data: unknown[] }).data;
  }
  return [];
}

function mapCategoryRows(rows: unknown[]): ErpProductCategoryOption[] {
  return rows
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const r = row as {
        id?: string;
        name?: string;
        slug?: string;
        type_id?: string;
      };
      if (!r.id || !isUuid(r.id)) return null;
      return {
        id: r.id,
        name: String(r.name || r.slug || "Kategori"),
        slug: r.slug,
        type_id: r.type_id,
      };
    })
    .filter(Boolean) as ErpProductCategoryOption[];
}

async function fetchProductCategories(
  base: string,
  productTypeId: string,
): Promise<ErpProductCategoryOption[]> {
  const queryWithType = new URLSearchParams({
    page: "1",
    limit: "200",
    sort_by: "name",
    sort_order: "ASC",
    type_id: productTypeId,
    withChild: "false",
  });
  const catRes = await fetchJson(
    `${base}${ERP_API_PATHS.master.productCategories}?${queryWithType.toString()}`,
  );
  let categories = mapCategoryRows(asArray(catRes.data));

  if (productTypeId) {
    categories = categories.filter(
      (c) => !c.type_id || c.type_id === productTypeId,
    );
  }

  return categories;
}

type MappedProductType = {
  id: string;
  code: string;
  name: string;
  description: string;
  company_id: string;
};

function mapProductTypeRows(rows: unknown[]): MappedProductType[] {
  return rows
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const r = row as {
        id?: string;
        code?: string;
        name?: string;
        description?: string;
        company_id?: string | null;
        company?: { id?: string };
      };
      if (!r.id || !isUuid(r.id)) return null;
      return {
        id: r.id,
        code: (r.code || "").toUpperCase(),
        name: String(r.name || ""),
        description: String(r.description || ""),
        company_id: (r.company_id || r.company?.id || "").trim(),
      };
    })
    .filter(Boolean) as MappedProductType[];
}

function scoreMartProductType(
  m: MappedProductType,
  companyId?: string,
): number {
  let score = 0;
  const name = m.name.toLowerCase();
  const desc = m.description.toLowerCase();
  if (companyId && isUuid(companyId) && m.company_id === companyId) {
    score += 120;
  }
  if (/\bretail\b/.test(name)) score += 80;
  if (/\bretail\b/.test(desc)) score += 40;
  if (m.code.includes("RETAIL")) score += 50;
  if (m.code.includes("POS")) score += 20;
  if (/attraction|coin|f&b|ticket|accommodation/i.test(name)) score -= 40;
  return score;
}

function pickMartProductTypeId(
  rows: unknown[],
  companyId?: string,
): { id: string; name?: string } | null {
  const mapped = mapProductTypeRows(rows);
  if (mapped.length === 0) return null;

  const envId = envFallbackTypeId();
  if (envId && mapped.some((m) => m.id === envId)) {
    const hit = mapped.find((m) => m.id === envId);
    return hit ? { id: hit.id, name: hit.name } : { id: envId };
  }

  let candidates = mapped;
  if (companyId && isUuid(companyId)) {
    const scoped = mapped.filter((m) => m.company_id === companyId);
    if (scoped.length > 0) {
      candidates = scoped;
    }
  }

  const ranked = [...candidates].sort(
    (a, b) =>
      scoreMartProductType(b, companyId) - scoreMartProductType(a, companyId),
  );
  const best = ranked[0];
  if (!best) return null;
  if (scoreMartProductType(best, companyId) < 20) {
    const globalBest = [...mapped].sort(
      (a, b) =>
        scoreMartProductType(b, companyId) - scoreMartProductType(a, companyId),
    )[0];
    if (
      globalBest &&
      scoreMartProductType(globalBest, companyId) >
        scoreMartProductType(best, companyId)
    ) {
      return { id: globalBest.id, name: globalBest.name };
    }
  }
  return { id: best.id, name: best.name };
}

async function fetchProductTypeCandidates(
  base: string,
  companyId: string,
): Promise<{
  typePick: { id: string; name?: string } | null;
  rows: unknown[];
}> {
  const searchTerms = ["Retail", "POS"];
  for (const term of searchTerms) {
    const typeQuery = new URLSearchParams({
      page: "1",
      limit: "100",
      withChild: "false",
      sort_by: "name",
      sort_order: "ASC",
      search: term,
    });
    const typesRes = await fetchJson(
      `${base}${ERP_API_PATHS.master.productTypes}?${typeQuery.toString()}`,
    );
    if (!typesRes.ok) continue;
    const rows = asArray(typesRes.data);
    const typePick = pickMartProductTypeId(rows, companyId);
    if (typePick) return { typePick, rows };
  }

  const fallbackQuery = new URLSearchParams({
    page: "1",
    limit: "200",
    withChild: "false",
    sort_by: "name",
    sort_order: "ASC",
  });
  const typesRes = await fetchJson(
    `${base}${ERP_API_PATHS.master.productTypes}?${fallbackQuery.toString()}`,
  );
  const rows = typesRes.ok ? asArray(typesRes.data) : [];
  return { typePick: pickMartProductTypeId(rows, companyId), rows };
}

export class FlowBMasterDataService {
  static async refreshMasterData(
    force = false,
  ): Promise<FlowBMasterCache | null> {
    if (!force) {
      const cached = readCache();
      if (cached && cached.categories.length > 0) return cached;
      if (cached && cached.categories.length === 0) {
        /* cache kosong kategori — coba fetch ulang (perbaikan parser / type_id) */
      } else if (cached) {
        return cached;
      }
    }

    const companyId = readCompanyIdFromSession();
    if (!companyId) return null;

    const base = getErpApiBaseUrl();

    const { typePick } = await fetchProductTypeCandidates(base, companyId);
    const productTypeId = typePick?.id || envFallbackTypeId();
    if (!productTypeId || !isUuid(productTypeId)) return null;

    const categories = await fetchProductCategories(base, productTypeId);

    const deptQuery = new URLSearchParams({
      page: "1",
      limit: "100",
      classification: "DEPARTMENT",
    });
    const deptRes = await fetchJson(
      `${base}${ERP_API_PATHS.master.departmentsByCompany(companyId)}?${deptQuery.toString()}`,
    );
    const departments: ErpDepartmentOption[] = asArray(deptRes.data)
      .map((row) => {
        if (!row || typeof row !== "object") return null;
        const r = row as {
          id?: string;
          name?: string;
          code?: string;
          classification?: string;
        };
        if (!r.id || !isUuid(r.id)) return null;
        const level = (r.classification || "DEPARTMENT").toUpperCase();
        if (level !== "DEPARTMENT") return null;
        return {
          id: r.id,
          name: String(r.name || r.code || "Department"),
          code: r.code,
        };
      })
      .filter(Boolean) as ErpDepartmentOption[];

    const cache: FlowBMasterCache = {
      fetchedAt: new Date().toISOString(),
      companyId,
      productTypeId,
      productTypeName: typePick?.name,
      categories,
      departments,
    };
    writeCache(cache);
    return cache;
  }

  static getCachedCategories(): ErpProductCategoryOption[] {
    const cache = readCache();
    const categories = cache?.categories ?? [];
    const typeId = cache?.productTypeId;
    if (!typeId) return categories;
    return categories.filter((c) => !c.type_id || c.type_id === typeId);
  }

  static getCachedProductTypeId(): string | undefined {
    return readCache()?.productTypeId;
  }

  static getCachedProductTypeName(): string | undefined {
    return readCache()?.productTypeName;
  }

  static getCachedDepartments(): ErpDepartmentOption[] {
    return readCache()?.departments ?? [];
  }

  static setLastDepartmentId(id: string): void {
    if (id && isUuid(id)) {
      localStorage.setItem(LAST_DEPT_KEY, id);
    }
  }

  static async resolveFlowBConfig(
    product: Product,
  ): Promise<FlowBProductEnvConfig | null> {
    const outletId = resolveOutletId();
    if (!outletId || !isUuid(outletId)) return null;

    const cache = (await this.refreshMasterData()) || readCache();
    const typeId = cache?.productTypeId || envFallbackTypeId();
    if (!typeId || !isUuid(typeId)) return null;

    const categoryId =
      product.erpCategoryId?.trim() ||
      envFallbackCategoryId() ||
      cache?.categories[0]?.id ||
      "";
    if (!categoryId || !isUuid(categoryId)) return null;

    const departmentId =
      product.erpDepartmentId?.trim() ||
      localStorage.getItem(LAST_DEPT_KEY)?.trim() ||
      envFallbackDepartmentId() ||
      cache?.departments[0]?.id ||
      "";
    if (!departmentId || !isUuid(departmentId)) return null;

    return { typeId, categoryId, departmentId, outletId };
  }

  static async isFlowBReady(): Promise<boolean> {
    const issues = await this.diagnoseFlowB();
    return issues.length === 0;
  }

  /** Alasan Flow B belum siap (untuk pesan error yang jelas di UI). */
  static async diagnoseFlowB(partial?: {
    erpCategoryId?: string;
    erpDepartmentId?: string;
  }): Promise<string[]> {
    const issues: string[] = [];
    const outletId = resolveOutletId();
    if (!outletId || !isUuid(outletId)) {
      issues.push(
        "Outlet belum aktif (cek VITE_OUTLET_ID / pilih outlet di header).",
      );
    }

    const companyId = readCompanyIdFromSession();
    if (!companyId) {
      issues.push(
        "Company tidak terbaca dari sesi login — logout lalu login ulang.",
      );
    }

    const cache = (await this.refreshMasterData()) || readCache();
    const hasType = Boolean(cache?.productTypeId || envFallbackTypeId());
    if (!hasType) {
      issues.push(
        "Product type mart belum ditemukan untuk company login (GET /product-types).",
      );
    }

    const categoryId =
      partial?.erpCategoryId?.trim() ||
      envFallbackCategoryId() ||
      cache?.categories[0]?.id ||
      "";
    if (!categoryId || !isUuid(categoryId)) {
      issues.push(
        "Kategori produk belum dipilih — klik «Muat ulang» di form atau isi VITE_FLOW_B_PRODUCT_CATEGORY_ID.",
      );
    }

    const departmentId =
      partial?.erpDepartmentId?.trim() ||
      localStorage.getItem(LAST_DEPT_KEY)?.trim() ||
      envFallbackDepartmentId() ||
      cache?.departments[0]?.id ||
      "";
    if (!departmentId || !isUuid(departmentId)) {
      issues.push("Pilih department (level DEPARTMENT) di form produk.");
    }

    return issues;
  }
}
