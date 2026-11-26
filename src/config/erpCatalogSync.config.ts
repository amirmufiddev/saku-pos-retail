/**
 * Konfigurasi auto-sync katalog retail ERP → SQLite (env VITE_*).
 */

const DEFAULT_INTERVAL_MINUTES = 10;
const MIN_INTERVAL_MINUTES = 1;
const MAX_INTERVAL_MINUTES = 120;

function parseBooleanEnv(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim() === '') {
    return defaultValue;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }
  return defaultValue;
}

function parseIntervalMinutes(): number {
  const raw = import.meta.env.VITE_ERP_CATALOG_AUTO_SYNC_INTERVAL_MINUTES?.trim();
  const parsed = raw ? Number.parseInt(raw, 10) : DEFAULT_INTERVAL_MINUTES;
  if (!Number.isFinite(parsed)) {
    return DEFAULT_INTERVAL_MINUTES;
  }
  return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, parsed));
}

export interface ErpCatalogAutoSyncConfig {
  enabled: boolean;
  intervalMs: number;
  intervalMinutes: number;
  refreshStockBadgesOnSync: boolean;
}

export function readErpCatalogAutoSyncConfig(): ErpCatalogAutoSyncConfig {
  const intervalMinutes = parseIntervalMinutes();
  return {
    enabled: parseBooleanEnv(import.meta.env.VITE_ERP_CATALOG_AUTO_SYNC_ENABLED, true),
    intervalMs: intervalMinutes * 60 * 1000,
    intervalMinutes,
    refreshStockBadgesOnSync: parseBooleanEnv(
      import.meta.env.VITE_ERP_STOCK_BADGE_REFRESH_ON_SYNC,
      true,
    ),
  };
}
