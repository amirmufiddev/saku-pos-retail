/**
 * Saat online: push antrian lokal → ERP, lalu tarik katalog ERP → SQLite (siap offline).
 */

import { runErpCatalogAutoSync } from './erpCatalogAutoSync.service';
import { flushAllPendingPosSaleSync } from './posSaleErpSync.service';
import { SalesHistoryApiService } from './salesHistoryApi.service';
import { appLogger } from '../libs/appLogger';

const LOG = 'ErpOnlineBidirectionalSync';

export type FlushLocalProductsToErp = () => Promise<void>;

export async function runOnlinePushThenPullLocal(
  flushLocalProductsToErp: FlushLocalProductsToErp,
): Promise<void> {
  if (!navigator.onLine) {
    return;
  }

  try {
    await flushAllPendingPosSaleSync();
    await SalesHistoryApiService.hydrateMissingItemsForMachineSales({ max: 30 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Gagal flush penjualan';
    appLogger.warn(LOG, message);
  }

  try {
    await flushLocalProductsToErp();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Gagal flush produk';
    appLogger.warn(LOG, message);
  }

  try {
    await runErpCatalogAutoSync();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Gagal pull katalog ke lokal';
    appLogger.warn(LOG, message);
  }
}
