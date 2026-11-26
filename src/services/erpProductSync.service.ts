/**
 * Flow B — push produk lokal ke ERP (POST/PUT /products).
 * Terisolasi dari checkout/shift; hanya dipanggil dari save produk + outbox worker.
 */

import {
  FlowBProductEnvConfig,
  mapLocalProductToErpCreate,
  mapLocalProductToErpUpdate,
} from '../mappers/product-to-erp-create.mapper';
import { FlowBMasterDataService } from './flowBMasterData.service';
import { Product, ProductSyncStatus } from '../types';
import { isUuid } from './posBillingApi.service';
import { buildErpAuthHeaders, ErpAuthError, erpHttpRequest, getErpApiBaseUrl } from './erpHttpClient';
import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import {
  dequeueProductSync,
  enqueueProductSync,
  isLocalFlowBProduct,
} from '../utils/productSyncOutbox';
import { traceErpSync } from './erpSyncTrace.service';
import { productNeedsErpPush } from '../utils/productErpPush.util';

export type ProductSyncOutcome =
  | { ok: true; mode: 'created' | 'updated' | 'already_synced' | 'skipped_catalog'; erpProductId?: string; message: string }
  | { ok: false; mode: 'not_configured' | 'offline' | 'auth' | 'failed'; message: string };

function readApiErrorMessage(json: unknown, fallback: string): string {
  if (!json || typeof json !== 'object') return fallback;
  const record = json as { message?: string; errors?: unknown };
  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message;
  }
  if (Array.isArray(record.errors)) {
    return record.errors.map(e => String(e)).join(', ');
  }
  return fallback;
}

const productSyncInFlight = new Set<string>();

export class ErpProductSyncService {
  static async isFlowBConfigured(): Promise<boolean> {
    return FlowBMasterDataService.isFlowBReady();
  }

  /** Flow A — produk master dari ERP: push harga/nama/barcode; stok hanya jika pushStockToErp=true */
  static async pushCatalogFieldsToErp(
    product: Product,
    options?: { pushStockToErp?: boolean },
  ): Promise<ProductSyncOutcome> {
    const erpId = (product.erpProductId || product.id).trim();
    if (!isUuid(erpId)) {
      return { ok: false, mode: 'failed', message: 'ID produk ERP tidak valid.' };
    }
    if (!navigator.onLine) {
      return { ok: false, mode: 'offline', message: 'Offline — perubahan hanya tersimpan lokal.' };
    }
    try {
      const headers = await buildErpAuthHeaders('jwt-only');
      const body = mapLocalProductToErpUpdate(product, {
        includeStock: options?.pushStockToErp === true,
      });
      const url = `${getErpApiBaseUrl()}${ERP_API_PATHS.products.create}/${encodeURIComponent(erpId)}`;
      const response = await erpHttpRequest(url, {
        method: 'PUT',
        headers,
        body: JSON.stringify(body),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        return {
          ok: false,
          mode: 'failed',
          message: readApiErrorMessage(json, `Gagal update katalog ERP (HTTP ${response.status})`),
        };
      }
      const price = Number(product.sellingPrice || 0);
      const stockNote =
        options?.pushStockToErp === true
          ? `, stok ${Math.max(0, Math.floor(Number(product.quantity || 0)))} PCS`
          : '';
      return {
        ok: true,
        mode: 'updated',
        erpProductId: erpId,
        message: `Katalog ERP diperbarui (harga Rp${price.toLocaleString('id-ID')}${stockNote}).`,
      };
    } catch (error: unknown) {
      if (error instanceof ErpAuthError) {
        return { ok: false, mode: 'auth', message: error.message };
      }
      const message = error instanceof Error ? error.message : 'Gagal push stok ke ERP.';
      return { ok: false, mode: 'failed', message };
    }
  }

  static catalogProductChanged(
    product: Product,
    previous?: Pick<Product, 'quantity' | 'sellingPrice' | 'purchasePrice' | 'name' | 'barcode'>,
  ): boolean {
    if (!previous) return true;
    return (
      previous.quantity !== product.quantity ||
      previous.sellingPrice !== product.sellingPrice ||
      previous.purchasePrice !== product.purchasePrice ||
      previous.name !== product.name ||
      previous.barcode !== product.barcode
    );
  }

  static async syncAfterLocalSave(
    product: Product,
    options?: {
      previous?: Pick<Product, 'quantity' | 'sellingPrice' | 'purchasePrice' | 'name' | 'barcode'>;
      pushStockToErp?: boolean;
    },
  ): Promise<ProductSyncOutcome> {
    const flightKey = product.id.trim();
    if (productSyncInFlight.has(flightKey)) {
      return {
        ok: true,
        mode: 'skipped_catalog',
        message: 'Sinkron produk ke server sudah berjalan — tidak ada request ganda.',
      };
    }
    productSyncInFlight.add(flightKey);
    try {
      const outcome = await this.syncAfterLocalSaveInner(product, options);
      this.traceProductSyncOutcome(product.id, outcome);
      return outcome;
    } finally {
      productSyncInFlight.delete(flightKey);
    }
  }

  private static traceProductSyncOutcome(localId: string, outcome: ProductSyncOutcome): void {
    const operation =
      outcome.mode === 'created' ? 'create' : outcome.mode === 'updated' ? 'update' : 'push';
    if (outcome.ok) {
      traceErpSync({
        entity: 'product',
        operation,
        localId,
        status: 'success',
        message: outcome.message,
        erpRef: outcome.erpProductId,
      });
      return;
    }
    if (outcome.mode === 'offline' || outcome.mode === 'not_configured') {
      traceErpSync({
        entity: 'product',
        operation,
        localId,
        status: outcome.mode === 'offline' ? 'queued' : 'skipped',
        message: outcome.message,
      });
      return;
    }
    traceErpSync({
      entity: 'product',
      operation,
      localId,
      status: 'failed',
      message: outcome.message,
    });
  }

  private static async syncAfterLocalSaveInner(
    product: Product,
    options?: {
      previous?: Pick<Product, 'quantity' | 'sellingPrice' | 'purchasePrice' | 'name' | 'barcode'>;
      pushStockToErp?: boolean;
    },
  ): Promise<ProductSyncOutcome> {
    if (!isLocalFlowBProduct(product) && isUuid(product.id)) {
      if (!this.catalogProductChanged(product, options?.previous)) {
        return {
          ok: true,
          mode: 'skipped_catalog',
          erpProductId: product.id,
          message: 'Produk katalog ERP — tidak ada perubahan yang perlu di-push.',
        };
      }
      return this.pushCatalogFieldsToErp(product, { pushStockToErp: options?.pushStockToErp });
    }

    const config = await FlowBMasterDataService.resolveFlowBConfig(product);
    if (!config) {
      return {
        ok: false,
        mode: 'not_configured',
        message:
          'Flow B belum siap: pilih kategori ERP di form produk, pastikan outlet aktif, dan department perusahaan sudah ada di ERP (atau isi env fallback).',
      };
    }

    if (product.erpDepartmentId) {
      FlowBMasterDataService.setLastDepartmentId(product.erpDepartmentId);
    }

    if (product.erpProductId && isUuid(product.erpProductId)) {
      return this.updateOnErp(product);
    }

    if (!navigator.onLine) {
      enqueueProductSync(product.id);
      return {
        ok: false,
        mode: 'offline',
        message: 'Offline — produk disimpan lokal (pending_sync). Akan dicoba push saat online dari menu Produk.',
      };
    }

    return this.createOnErp(product, config);
  }

  static async flushOutbox(
    getProductById: (id: string) => Product | undefined,
    applySyncMeta: (localId: string, patch: ProductSyncMetaPatch) => Product | undefined,
    getAllProducts?: () => Product[],
  ): Promise<{ processed: number; failed: number }> {
    const { listProductSyncOutbox } = await import('../utils/productSyncOutbox');
    const queueIds: string[] = [];
    const seen = new Set<string>();

    for (const entry of listProductSyncOutbox()) {
      const id = entry.localProductId.trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        queueIds.push(id);
      }
    }

    if (getAllProducts) {
      for (const product of getAllProducts()) {
        if (!productNeedsErpPush(product)) continue;
        const id = product.id.trim();
        if (id && !seen.has(id)) {
          seen.add(id);
          queueIds.push(id);
          enqueueProductSync(id);
        }
      }
    }

    let processed = 0;
    let failed = 0;

    for (const localId of queueIds) {
      const product = getProductById(localId);
      if (!product) {
        dequeueProductSync(localId);
        continue;
      }
      if (productSyncInFlight.has(product.id)) {
        continue;
      }
      if (product.erpProductId && isUuid(product.erpProductId) && product.syncStatus === 'synced') {
        dequeueProductSync(product.id);
        continue;
      }
      if (!navigator.onLine) {
        enqueueProductSync(product.id);
        break;
      }
      applySyncMeta(product.id, { syncStatus: 'syncing', syncError: null });
      const result = await this.syncAfterLocalSave(product);
      if (result.ok && result.erpProductId) {
        applySyncMeta(product.id, {
          erpProductId: result.erpProductId,
          syncStatus: 'synced',
          syncError: null,
          lastSyncAt: new Date().toISOString(),
        });
        dequeueProductSync(product.id);
        processed += 1;
      } else if (result.mode === 'skipped_catalog' || result.mode === 'already_synced') {
        dequeueProductSync(product.id);
        processed += 1;
      } else if (result.mode === 'offline' || result.mode === 'not_configured') {
        applySyncMeta(product.id, {
          syncStatus: 'pending_sync',
          syncError: result.message,
        });
        enqueueProductSync(product.id);
        break;
      } else {
        applySyncMeta(product.id, {
          syncStatus: 'failed_sync',
          syncError: result.message,
          lastSyncAt: new Date().toISOString(),
        });
        enqueueProductSync(product.id);
        failed += 1;
      }
    }

    return { processed, failed };
  }

  private static async createOnErp(
    product: Product,
    config: FlowBProductEnvConfig,
  ): Promise<ProductSyncOutcome> {
    try {
      const headers = await buildErpAuthHeaders('jwt-only');
      const body = mapLocalProductToErpCreate(product, config);
      const url = `${getErpApiBaseUrl()}${ERP_API_PATHS.products.create}`;
      const response = await erpHttpRequest(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        return {
          ok: false,
          mode: 'failed',
          message: readApiErrorMessage(json, `Gagal POST /products (HTTP ${response.status})`),
        };
      }
      const data = (json as { data?: { id?: string } })?.data;
      const erpId = data?.id;
      if (!erpId || !isUuid(erpId)) {
        return { ok: false, mode: 'failed', message: 'ERP tidak mengembalikan product id (UUID).' };
      }
      dequeueProductSync(product.id);
      return {
        ok: true,
        mode: 'created',
        erpProductId: erpId,
        message: `Produk terdaftar di ERP (${erpId.slice(0, 8)}…).`,
      };
    } catch (error: unknown) {
      if (error instanceof ErpAuthError) {
        return { ok: false, mode: 'auth', message: error.message };
      }
      const message = error instanceof Error ? error.message : 'Gagal sinkron ke ERP.';
      return { ok: false, mode: 'failed', message };
    }
  }

  private static async updateOnErp(product: Product): Promise<ProductSyncOutcome> {
    const erpId = product.erpProductId;
    if (!erpId) {
      return { ok: false, mode: 'failed', message: 'erp_product_id kosong.' };
    }
    try {
      const headers = await buildErpAuthHeaders('jwt-only');
      const body = mapLocalProductToErpUpdate(product, { includeStock: false });
      const url = `${getErpApiBaseUrl()}${ERP_API_PATHS.products.create}/${encodeURIComponent(erpId)}`;
      const response = await erpHttpRequest(url, {
        method: 'PUT',
        headers,
        body: JSON.stringify(body),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        return {
          ok: false,
          mode: 'failed',
          message: readApiErrorMessage(json, `Gagal PUT /products (HTTP ${response.status})`),
        };
      }
      return {
        ok: true,
        mode: 'updated',
        erpProductId: erpId,
        message: 'Perubahan produk di-push ke ERP.',
      };
    } catch (error: unknown) {
      if (error instanceof ErpAuthError) {
        return { ok: false, mode: 'auth', message: error.message };
      }
      const message = error instanceof Error ? error.message : 'Gagal update ERP.';
      return { ok: false, mode: 'failed', message };
    }
  }
}

export interface ProductSyncMetaPatch {
  erpProductId?: string;
  syncStatus?: ProductSyncStatus;
  syncError?: string | null;
  lastSyncAt?: string | null;
}
