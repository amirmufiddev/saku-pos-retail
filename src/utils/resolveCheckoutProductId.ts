import { Product } from '../types';
import { isUuid } from '../services/posBillingApi.service';

/** UUID ERP untuk POST /pos-sales — Flow B pakai erpProductId, Flow A pakai id katalog. */
export function resolveCheckoutProductId(product: Product): string {
  const erpId = product.erpProductId?.trim();
  if (erpId && isUuid(erpId)) {
    return erpId;
  }
  return product.id;
}

export function isProductCheckoutReady(product: Product): boolean {
  const checkoutId = resolveCheckoutProductId(product);
  return isUuid(checkoutId);
}

/** Sama seperti isProductCheckoutReady, dengan resolusi barcode → UUID ERP (setelah sync katalog). */
export function isProductCheckoutReadyResolved(
  product: Product,
  resolveSibling?: (p: Product) => Product,
): boolean {
  const resolved = resolveSibling ? resolveSibling(product) : product;
  return isProductCheckoutReady(resolved);
}

export function resolveCheckoutProductIdResolved(
  product: Product,
  resolveSibling?: (p: Product) => Product,
): string {
  const resolved = resolveSibling ? resolveSibling(product) : product;
  return resolveCheckoutProductId(resolved);
}
