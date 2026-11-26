/**
 * Dorong perubahan katalog lokal (harga/stok/nama/barcode) ke ERP untuk produk master UUID.
 * Dipakai flush outbox + rekonsiliasi manual setelah edit harga di POS.
 */

import { Product } from '../types';
import { isUuid } from './posBillingApi.service';
import { ErpProductSyncService } from './erpProductSync.service';
import { isLocalFlowBProduct } from '../utils/productSyncOutbox';

export type CatalogPushReason = 'pending_sync' | 'failed_sync' | 'local_newer' | 'outbox';

export interface CatalogProductPushCandidate {
  product: Product;
  reason: CatalogPushReason;
}

function parseIsoMs(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

export function listCatalogProductsNeedingErpPush(products: Product[]): CatalogProductPushCandidate[] {
  const out: CatalogProductPushCandidate[] = [];
  for (const product of products) {
    if (isLocalFlowBProduct(product)) continue;
    const erpId = (product.erpProductId || product.id || '').trim();
    if (!isUuid(erpId)) continue;

    const status = product.syncStatus;
    if (status === 'pending_sync' || status === 'failed_sync' || status === 'syncing') {
      out.push({ product, reason: status === 'syncing' ? 'outbox' : status });
      continue;
    }

    const syncedMs = parseIsoMs(product.lastSyncAt ?? null);
    if (syncedMs <= 0) {
      continue;
    }
    const updatedMs = parseIsoMs(product.updatedAt);
    if (updatedMs > syncedMs + 500) {
      out.push({ product, reason: 'local_newer' });
    }
  }
  return out;
}

let catalogPushInFlight: Promise<{ pushed: number; failed: number; skipped: number }> | null = null;

export async function pushCatalogProductsToErp(
  products: Product[],
  applySyncMeta: (localId: string, patch: { syncStatus?: Product['syncStatus']; syncError?: string | null; lastSyncAt?: string | null }) => void,
): Promise<{ pushed: number; failed: number; skipped: number }> {
  if (catalogPushInFlight) {
    return catalogPushInFlight;
  }

  catalogPushInFlight = pushCatalogProductsToErpInner(products, applySyncMeta);
  try {
    return await catalogPushInFlight;
  } finally {
    catalogPushInFlight = null;
  }
}

async function pushCatalogProductsToErpInner(
  products: Product[],
  applySyncMeta: (localId: string, patch: { syncStatus?: Product['syncStatus']; syncError?: string | null; lastSyncAt?: string | null }) => void,
): Promise<{ pushed: number; failed: number; skipped: number }> {
  const candidates = listCatalogProductsNeedingErpPush(products);
  let pushed = 0;
  let failed = 0;
  let skipped = 0;

  for (const { product } of candidates) {
    applySyncMeta(product.id, { syncStatus: 'syncing', syncError: null });
    const outcome = await ErpProductSyncService.syncAfterLocalSave(product);
    if (outcome.ok) {
      applySyncMeta(product.id, {
        syncStatus: 'synced',
        syncError: null,
        lastSyncAt: new Date().toISOString(),
      });
      pushed += 1;
    } else if (outcome.mode === 'skipped_catalog' || outcome.mode === 'already_synced') {
      applySyncMeta(product.id, {
        syncStatus: 'synced',
        syncError: null,
        lastSyncAt: new Date().toISOString(),
      });
      skipped += 1;
    } else {
      applySyncMeta(product.id, {
        syncStatus: outcome.mode === 'offline' || outcome.mode === 'not_configured' ? 'pending_sync' : 'failed_sync',
        syncError: outcome.message,
        lastSyncAt: new Date().toISOString(),
      });
      failed += 1;
    }
  }

  return { pushed, failed, skipped };
}
