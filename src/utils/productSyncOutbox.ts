import { Product } from '../types';

const OUTBOX_KEY = 'eal_product_sync_outbox';

export interface ProductSyncOutboxEntry {
  localProductId: string;
  enqueuedAt: string;
}

function readOutbox(): ProductSyncOutboxEntry[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ProductSyncOutboxEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOutbox(entries: ProductSyncOutboxEntry[]): void {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(entries));
}

export function enqueueProductSync(localProductId: string): void {
  const id = localProductId.trim();
  if (!id) return;
  const list = readOutbox();
  if (list.some(e => e.localProductId === id)) return;
  list.push({ localProductId: id, enqueuedAt: new Date().toISOString() });
  writeOutbox(list);
}

export function dequeueProductSync(localProductId: string): void {
  const id = localProductId.trim();
  writeOutbox(readOutbox().filter(e => e.localProductId !== id));
}

export function listProductSyncOutbox(): ProductSyncOutboxEntry[] {
  return readOutbox();
}

export function isLocalFlowBProduct(product: Product): boolean {
  if (product.erpProductId && product.id !== product.erpProductId) {
    return true;
  }
  return product.id.startsWith('PRD-');
}

/** Produk lokal yang tidak boleh dihapus saat sync katalog ERP (PRD / pending sync). */
export function shouldPreserveLocalProductOnErpCatalogSync(product: Product): boolean {
  if (isLocalFlowBProduct(product)) {
    return true;
  }
  const status = product.syncStatus;
  if (status === 'pending_sync' || status === 'failed_sync' || status === 'syncing') {
    return true;
  }
  if (product.erpCategoryId && product.id.startsWith('PRD-')) {
    return true;
  }
  return false;
}
