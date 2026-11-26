import { sqliteDB } from '../db/sqliteStorage';
import { ErpProductSyncService } from '../services/erpProductSync.service';
import { isUuid } from '../services/posBillingApi.service';
import { PosSaleSyncOutboxEntry } from './posSaleSyncOutbox';
import { resolveCheckoutProductId } from './resolveCheckoutProductId';

export function mergePosSaleLineItems(
  items: { product_id: string; quantity: number }[],
): { product_id: string; quantity: number }[] {
  const totals = new Map<string, number>();
  for (const line of items) {
    const id = line.product_id.trim();
    if (!id) continue;
    totals.set(id, (totals.get(id) || 0) + Math.max(0, line.quantity));
  }
  return Array.from(totals.entries()).map(([product_id, quantity]) => ({
    product_id,
    quantity,
  }));
}

export function mapPosSaleSyncErrorMessage(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('active shift not found') || lower.includes('start shift first')) {
    return (
      'Shift kasir ERP belum aktif untuk akun yang login. ' +
      'Buka Cash Register → Buka Shift (POST /cashier-shifts), pastikan login PIN kasir yang sama, lalu coba sync lagi.'
    );
  }
  if (lower.includes('not found or inactive')) {
    return (
      'Produk tidak ditemukan atau nonaktif di server ERP. ' +
      'Pastikan katalog di-pull dari environment yang sama dengan VITE_API_URL, ' +
      'produk sudah di-push/sync (menu Produk), dan master produk masih aktif di ERP.'
    );
  }
  if (lower.includes('lebih kecil dari total tagihan')) {
    return (
      'Total tagihan di ERP berbeda dari nominal lokal saat sync. ' +
      'Sync akan mengirim nominal sesuai total ERP; jika masih gagal, cek harga/pajak produk di dev vs struk lokal.'
    );
  }
  return message;
}

/**
 * Siapkan baris POST /pos-sales: merge qty, push produk Flow B jika perlu, pakai erpProductId.
 */
export async function buildErpSaleLineItemsForSync(
  entry: PosSaleSyncOutboxEntry,
): Promise<{ product_id: string; quantity: number }[]> {
  const sale = sqliteDB.getSales().find(s => s.id === entry.localSaleId);
  const rawLines =
    sale?.items?.length
      ? sale.items.map(si => ({
          product_id: si.productId,
          quantity: si.quantity,
        }))
      : entry.items;

  const merged = mergePosSaleLineItems(rawLines);
  if (merged.length === 0) {
    throw new Error('Tidak ada item penjualan untuk disinkronkan ke ERP.');
  }

  const erpLines: { product_id: string; quantity: number }[] = [];

  for (const line of merged) {
    const product =
      sqliteDB.getProductById(line.product_id) ||
      sqliteDB.getProducts().find(
        p => p.id === line.product_id || p.erpProductId === line.product_id,
      );

    if (!product) {
      throw new Error(
        `Produk ID "${line.product_id}" tidak ada di katalog lokal. Tarik ulang katalog ERP atau perbaiki item penjualan.`,
      );
    }

    const needsProductPush =
      !product.erpProductId ||
      product.syncStatus === 'pending_sync' ||
      product.syncStatus === 'failed_sync' ||
      product.syncStatus === 'syncing';

    if (needsProductPush && typeof navigator !== 'undefined' && navigator.onLine) {
      const outcome = await ErpProductSyncService.syncAfterLocalSave(product);
      if (outcome.ok && outcome.erpProductId) {
        sqliteDB.updateProductSyncMeta(product.id, {
          erpProductId: outcome.erpProductId,
          syncStatus: 'synced',
          syncError: null,
          lastSyncAt: new Date().toISOString(),
        });
      }
    }

    const fresh = sqliteDB.getProductById(product.id) || product;
    const erpProductId = resolveCheckoutProductId(fresh);
    if (!isUuid(erpProductId)) {
      throw new Error(
        `Produk "${fresh.name}" belum punya UUID ERP. Sinkronkan produk ke server (Produk → retry ERP) sebelum push penjualan.`,
      );
    }

    erpLines.push({ product_id: erpProductId, quantity: line.quantity });
  }

  return mergePosSaleLineItems(erpLines);
}
