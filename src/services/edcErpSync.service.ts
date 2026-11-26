/**
 * Sinkron master EDC dari ERP (GET /pos-edc-configurations) ke SQLite lokal.
 */

import { sqliteDB } from '../db/sqliteStorage';
import { appLogger } from '../libs/appLogger';
import { EdcApiService } from './edcApi.service';
import { OutletApiService } from './outletApi.service';

const LOG = 'edcErpSync';

export async function syncEdcMasterFromErp(
  outletId?: string | null,
): Promise<{ ok: boolean; count: number; message: string }> {
  const resolved =
    (outletId && outletId.trim()) || OutletApiService.resolveTerminalOutletId() || undefined;

  const res = await EdcApiService.fetchErpEdcConfigurations(resolved);
  if (!res.ok) {
    appLogger.warn(LOG, 'Gagal pull master EDC', res.message);
    return { ok: false, count: 0, message: res.message };
  }

  for (const edc of res.edcList) {
    sqliteDB.saveEdcConfiguration(edc);
  }

  appLogger.debug(LOG, `Master EDC tersimpan: ${res.edcList.length} item`, { outletId: resolved });
  return { ok: true, count: res.edcList.length, message: res.message };
}
