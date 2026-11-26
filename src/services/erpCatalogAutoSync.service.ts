/**
 * Periodic pull katalog retail dari eal-erp → SQLite (konfigurasi .env).
 */

import { readErpCatalogAutoSyncConfig } from '../config/erpCatalogSync.config';
import { appLogger } from '../libs/appLogger';
import { clearErpStockSumCache } from './productErpStock.service';
import { ProductApiService } from './productApi.service';

const LOG = 'ErpCatalogAutoSync';

export type ErpCatalogAutoSyncResult = {
  ok: boolean;
  count: number;
  message: string;
  skipped?: boolean;
};

let intervalId: ReturnType<typeof setInterval> | null = null;
let inFlight = false;
let stockRefreshDebounce: ReturnType<typeof setTimeout> | null = null;

function hasErpSession(): boolean {
  try {
    return Boolean(localStorage.getItem('eal_erp_token')?.trim());
  } catch {
    return false;
  }
}

export async function runErpCatalogAutoSync(): Promise<ErpCatalogAutoSyncResult> {
  const config = readErpCatalogAutoSyncConfig();
  if (!config.enabled) {
    return { ok: true, count: 0, message: 'Auto-sync katalog nonaktif (env).', skipped: true };
  }
  if (!navigator.onLine) {
    return { ok: false, count: 0, message: 'Offline — skip auto-sync katalog.', skipped: true };
  }
  if (!hasErpSession()) {
    return { ok: false, count: 0, message: 'Belum login ERP — skip auto-sync katalog.', skipped: true };
  }
  if (inFlight) {
    return { ok: true, count: 0, message: 'Sync katalog sedang berjalan.', skipped: true };
  }

  inFlight = true;
  try {
    const res = await ProductApiService.fetchRetailProducts(undefined, { silent: true });
    if (config.refreshStockBadgesOnSync) {
      clearErpStockSumCache();
      if (stockRefreshDebounce) {
        clearTimeout(stockRefreshDebounce);
      }
      stockRefreshDebounce = setTimeout(() => {
        stockRefreshDebounce = null;
        window.dispatchEvent(new Event('erp_stock_refresh'));
      }, 500);
    }
    window.dispatchEvent(
      new CustomEvent('erp_catalog_auto_synced', {
        detail: { count: res.count, isOffline: res.isOffline },
      }),
    );
    const message = res.isOffline
      ? 'Auto-sync: ERP tidak terjangkau, data lokal tetap dipakai.'
      : `Auto-sync: ${res.count} produk dari ERP.`;
    appLogger.debug(LOG, message);
    return { ok: !res.isOffline, count: res.count, message };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Gagal auto-sync katalog ERP.';
    appLogger.warn(LOG, msg);
    return { ok: false, count: 0, message: msg };
  } finally {
    inFlight = false;
  }
}

export function startErpCatalogAutoSync(): void {
  stopErpCatalogAutoSync();
  const config = readErpCatalogAutoSyncConfig();
  if (!config.enabled) {
    appLogger.debug(LOG, 'Auto-sync katalog dimatikan via VITE_ERP_CATALOG_AUTO_SYNC_ENABLED.');
    return;
  }

  appLogger.debug(
    LOG,
    `Auto-sync katalog aktif setiap ${config.intervalMinutes} menit.`,
  );

  void runErpCatalogAutoSync();

  intervalId = setInterval(() => {
    void runErpCatalogAutoSync();
  }, config.intervalMs);
}

export function stopErpCatalogAutoSync(): void {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
}
