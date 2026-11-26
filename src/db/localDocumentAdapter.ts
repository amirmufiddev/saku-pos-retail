export interface LocalDocumentAdapter {
  get(key: string): string | null;
  set(key: string, json: string): void;
  migrateOnce(documents: Record<string, unknown>): { migrated: boolean };
}

export const LEGACY_DOCUMENT_KEYS = [
  "grocery_pos_edc_configs_v1",
  "grocery_pos_settings_v1",
  "grocery_pos_products_v2",
  "grocery_pos_sales_v2",
  "grocery_pos_stock_logs_v1",
  "grocery_pos_customers_v1",
  "grocery_pos_suppliers_v1",
  "grocery_pos_purchase_orders_v1",
  "grocery_pos_expenses_v1",
  "grocery_pos_employees_v1",
  "grocery_pos_attendance_v1",
  "grocery_pos_held_bills_v1",
  "grocery_pos_returns_v1",
  "grocery_pos_audit_logs_v1",
  "grocery_pos_branches_v1",
  "grocery_pos_cash_shifts_v1",
  "grocery_pos_cash_txns_v1",
  "grocery_pos_price_history_v1",
  "grocery_pos_categories_v2",
  "grocery_pos_customer_ledgers_v1",
  "grocery_pos_recycle_bin_v1",
  "grocery_pos_updates_v1",
] as const;

const SESSION_KEY = "eal_pos_session_employee";

type KeyValueStore = {
  getItem(key: string): string | null;
};

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readLegacyBusinessDocuments(
  storage: KeyValueStore,
): Record<string, unknown> {
  const documents: Record<string, unknown> = {};
  for (const key of LEGACY_DOCUMENT_KEYS) {
    const raw = storage.getItem(key);
    if (raw == null) continue;
    documents[key] = parseJson(raw);
  }
  const sessionRaw = storage.getItem(SESSION_KEY);
  if (sessionRaw != null) {
    documents[SESSION_KEY] = parseJson(sessionRaw);
  }
  return documents;
}

type LocalDocResult = {
  ok: boolean;
  value?: string | null;
  migrated?: boolean;
  error?: string;
};

function assertOk(result: LocalDocResult): LocalDocResult {
  if (!result?.ok) {
    throw new Error(result?.error || "LOCAL_DB_FAILED");
  }
  return result;
}

function createElectronAdapter(
  call: (payload: unknown) => LocalDocResult,
): LocalDocumentAdapter {
  return {
    get(key) {
      return assertOk(call({ op: "get", key })).value ?? null;
    },
    set(key, json) {
      assertOk(call({ op: "set", key, json }));
    },
    migrateOnce(documents) {
      const result = assertOk(call({ op: "migrate", documents }));
      return { migrated: Boolean(result.migrated) };
    },
  };
}

function createDevHttpAdapter(): LocalDocumentAdapter {
  const call = (payload: unknown): LocalDocResult => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/__pos-dev/db", false);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.send(JSON.stringify(payload));
    if (xhr.status < 200 || xhr.status >= 300) {
      throw new Error(`LOCAL_DB_DEV_FAILED: ${xhr.status}`);
    }
    return JSON.parse(xhr.responseText) as LocalDocResult;
  };
  return createElectronAdapter(call);
}

export function installLocalDocumentAdapter(): LocalDocumentAdapter | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & {
    electronAPI?: {
      localDb?: { call?: (payload: unknown) => LocalDocResult };
    };
    electron?: { localDb?: { call?: (payload: unknown) => LocalDocResult } };
  };
  const call = win.electronAPI?.localDb?.call || win.electron?.localDb?.call;
  if (call) return createElectronAdapter(call);
  if (import.meta.env.DEV) return createDevHttpAdapter();
  return null;
}