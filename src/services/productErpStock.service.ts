/**
 * F11 — stok ERP per produk (GET /product-stock/sum/:product_id)
 */

import { resolveCheckoutProductId } from '../utils/resolveCheckoutProductId';
import { Product } from '../types';
import { isUuid } from './posBillingApi.service';
import { buildErpAuthHeaders, erpHttpRequest, getErpApiBaseUrl } from './erpHttpClient';
import { ERP_API_PATHS } from '../constants/erp-api-endpoints';

const stockCache = new Map<string, { value: number; at: number }>();
const CACHE_MS = 2 * 60 * 1000;
const inFlightByProductId = new Map<string, Promise<number | null>>();
let batchInFlight: Promise<Record<string, number>> | null = null;
let batchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
const BATCH_DEBOUNCE_MS = 2_000;

export function clearErpStockSumCache(): void {
  stockCache.clear();
}

export async function fetchErpStockSum(productId: string): Promise<number | null> {
  const id = productId.trim();
  if (!id || !isUuid(id)) return null;

  const hit = stockCache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return hit.value;
  }

  const pending = inFlightByProductId.get(id);
  if (pending) {
    return pending;
  }

  const request = (async (): Promise<number | null> => {
    try {
      const headers = await buildErpAuthHeaders('jwt-or-eagle');
      const url = `${getErpApiBaseUrl()}${ERP_API_PATHS.products.stockSum(id)}`;
      const res = await erpHttpRequest(url, { method: 'GET', headers }, { silent: true });
      const json = await res.json().catch(() => null);
      if (!res.ok) return null;
      const data = json?.data ?? json;
      const stock = Number(data?.stock ?? data?.quantity ?? 0);
      if (!Number.isFinite(stock)) return null;
      const normalized = Math.max(0, Math.floor(stock));
      stockCache.set(id, { value: normalized, at: Date.now() });
      return normalized;
    } catch {
      return null;
    } finally {
      inFlightByProductId.delete(id);
    }
  })();

  inFlightByProductId.set(id, request);
  return request;
}

export async function batchFetchErpStockSums(
  products: Product[],
  maxProducts = 60,
): Promise<Record<string, number>> {
  if (batchInFlight) {
    return batchInFlight;
  }

  batchInFlight = (async () => {
    const ids = products
      .slice(0, maxProducts)
      .map(p => resolveCheckoutProductId(p))
      .filter(id => isUuid(id));

    const unique = [...new Set(ids)];
    const out: Record<string, number> = {};

    const chunkSize = 8;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const results = await Promise.all(
        chunk.map(async rowId => ({ id: rowId, stock: await fetchErpStockSum(rowId) })),
      );
      for (const row of results) {
        if (row.stock !== null) {
          out[row.id] = row.stock;
        }
      }
    }

    return out;
  })();

  try {
    return await batchInFlight;
  } finally {
    batchInFlight = null;
  }
}

/** Gabungkan beberapa pemicu (sync katalog + event) — hindari badai request per produk. */
export function scheduleBatchFetchErpStockSums(
  products: Product[],
  onResult: (map: Record<string, number>) => void,
  maxProducts = 60,
): void {
  if (batchDebounceTimer) {
    clearTimeout(batchDebounceTimer);
  }
  batchDebounceTimer = setTimeout(() => {
    batchDebounceTimer = null;
    void batchFetchErpStockSums(products, maxProducts)
      .then(onResult)
      .catch(() => onResult({}));
  }, BATCH_DEBOUNCE_MS);
}
