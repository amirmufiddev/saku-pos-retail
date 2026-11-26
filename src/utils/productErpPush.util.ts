import { Product } from '../types';
import { isUuid } from '../services/posBillingApi.service';
import { isLocalFlowBProduct } from './productSyncOutbox';

/** Produk lokal / Flow B yang belum terdaftar atau belum selesai sync ke ERP (sama dengan badge di katalog). */
export function productNeedsErpPush(product: Product): boolean {
  if (!isLocalFlowBProduct(product) && !product.id.startsWith('PRD-')) {
    return false;
  }
  if (product.erpProductId && isUuid(product.erpProductId) && product.syncStatus === 'synced') {
    return false;
  }
  return product.syncStatus !== 'synced';
}
