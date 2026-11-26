/**
 * HTTP client terpusat untuk eal-erp (en-retail-pos).
 * Selaraskan auth dengan Postman folder 4: POST sale/payment = Bearer JWT saja (tanpa header Eagle).
 */

export type ErpAuthMode =
  /** GET katalog: Bearer jika ada, else header tenant Eagle */
  | 'jwt-or-eagle'
  /** POST checkout (E1/E2): wajib Bearer ERP; tanpa Eagle */
  | 'jwt-only'
  /** Wristband / tenant: Eagle + Bearer opsional (GET config, check balance) */
  | 'eagle-with-optional-jwt';

const ERP_TOKEN_KEY = 'eal_erp_token';
const SSO_TOKEN_KEY = 'eal_sso_token';

export function getErpApiBaseUrl(): string {
  const url = import.meta.env.VITE_API_URL || 'https://stag-api.eigeradventureland.dev/api';
  return url.trim().replace(/\/$/, '');
}

export function getStoredErpBearerToken(): string | null {
  const erpToken = localStorage.getItem(ERP_TOKEN_KEY);
  const ssoToken = localStorage.getItem(SSO_TOKEN_KEY);
  const token = (erpToken || ssoToken || '').trim();
  return token.length > 0 ? token : null;
}

export async function resolveErpBearerToken(): Promise<string | null> {
  const existing = getStoredErpBearerToken();
  if (existing) return existing;

  try {
    const win = window as Window & {
      electronAPI?: { sso?: { getStoredToken?: () => Promise<string | null> } };
      electron?: { invoke?: (channel: string) => Promise<string | null> };
    };
    const getStored =
      win.electronAPI?.sso?.getStoredToken ||
      (win.electron?.invoke ? () => win.electron!.invoke!('get-stored-sso-token') : null);
    if (getStored) {
      const stored = await getStored();
      if (stored && String(stored).trim()) {
        localStorage.setItem(SSO_TOKEN_KEY, String(stored).trim());
        return String(stored).trim();
      }
    }
  } catch {
    // ignore — caller handles missing token
  }

  return null;
}

function readEagleTenantHeaders(): Record<string, string> {
  const appName = import.meta.env.VITE_EAL_APP_NAME || 'EALxEIGERMART';
  const apiKey = import.meta.env.VITE_EAL_API_KEY || '';
  const appKey = import.meta.env.VITE_EAL_APP_KEY || '';
  const headers: Record<string, string> = {};
  if (appName) headers['app-name'] = appName;
  if (apiKey) headers['api-key'] = apiKey;
  if (appKey) headers['app-key'] = appKey;
  return headers;
}

export class ErpAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErpAuthError';
  }
}

export class ErpRateLimitError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'ErpRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

let erpRateLimitUntil = 0;
const inFlightGetRequests = new Map<string, Promise<Response>>();
let lastErpRequestAt = 0;
const MIN_ERP_REQUEST_GAP_MS = 120;

export function isErpRateLimited(): boolean {
  return Date.now() < erpRateLimitUntil;
}

export function getErpRateLimitRetryMs(): number {
  return Math.max(0, erpRateLimitUntil - Date.now());
}

function applyRateLimitFromResponse(response: Response): void {
  if (response.status !== 429) return;
  const retryAfterHeader = response.headers.get('Retry-After');
  const parsed = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
  const waitMs = Number.isFinite(parsed) && parsed > 0 ? parsed * 1000 : 90_000;
  erpRateLimitUntil = Date.now() + waitMs;
}

async function sleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Bangun header untuk request ERP.
 * @throws ErpAuthError jika mode jwt-only dan token tidak ada
 */
export async function buildErpAuthHeaders(
  mode: ErpAuthMode = 'jwt-or-eagle',
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const token = await resolveErpBearerToken();

  if (mode === 'jwt-only') {
    if (!token) {
      throw new ErpAuthError(
        'Sesi ERP belum aktif. Login kasir (PIN) dan pastikan exchange JWT (Postman 0.2) berhasil.',
      );
    }
    headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }

  if (mode === 'eagle-with-optional-jwt') {
    Object.assign(headers, readEagleTenantHeaders());
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  // jwt-or-eagle
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }

  Object.assign(headers, readEagleTenantHeaders());
  return headers;
}

export function isOfflineCheckoutAllowed(): boolean {
  return import.meta.env.VITE_ALLOW_OFFLINE_CHECKOUT === 'true';
}

/** Opsional (legacy); loading UI hanya saat checkout/bayar di POSBillingView. */
export type ErpHttpRequestOptions = {
  silent?: boolean;
  loadingMessage?: string;
};

/**
 * Wrapper fetch terpusat ke eal-erp (tanpa overlay global).
 * Loading fullscreen hanya pada alur bayar (F2 / Complete Bill) di billing.
 */
export async function erpHttpRequest(
  url: string,
  init: RequestInit = {},
  _options?: ErpHttpRequestOptions,
): Promise<Response> {
  const now = Date.now();
  if (now < erpRateLimitUntil) {
    throw new ErpRateLimitError(
      `ERP membatasi request (429). Tunggu ~${Math.ceil((erpRateLimitUntil - now) / 1000)} detik.`,
      erpRateLimitUntil - now,
    );
  }

  const method = (init.method || 'GET').toUpperCase();
  const dedupeKey = method === 'GET' ? url : '';

  if (dedupeKey && inFlightGetRequests.has(dedupeKey)) {
    return inFlightGetRequests.get(dedupeKey)!;
  }

  const execute = async (): Promise<Response> => {
    const gap = Date.now() - lastErpRequestAt;
    if (gap < MIN_ERP_REQUEST_GAP_MS) {
      await sleep(MIN_ERP_REQUEST_GAP_MS - gap);
    }
    lastErpRequestAt = Date.now();
    const response = await fetch(url, init);
    applyRateLimitFromResponse(response);
    return response;
  };

  const promise = execute().finally(() => {
    if (dedupeKey) {
      inFlightGetRequests.delete(dedupeKey);
    }
  });

  if (dedupeKey) {
    inFlightGetRequests.set(dedupeKey, promise);
  }

  return promise;
}
