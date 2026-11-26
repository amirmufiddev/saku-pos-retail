/**
 * Mirror write operasional: setelah simpan lokal, push ke eal-erp bila online & relevan.
 * Modul yang tidak punya padanan ERP (settings, petty cash khata) tidak dipanggil dari sini.
 */

import { Customer, Product, PurchaseOrder, Supplier } from '../types';
import { CustomerApiService } from './customerApi.service';
import { VendorApiService } from './vendorApi.service';
import { ProductApiService } from './productApi.service';
import { PurchaseOrderApiService } from './purchaseOrderApi.service';
import { IncomingStockApiService } from './incomingStockApi.service';
import { isUuid } from './posBillingApi.service';
import { traceErpSync } from './erpSyncTrace.service';

export type LocalErpPushResult = {
  ok: boolean;
  message: string;
  skipped?: boolean;
  erpId?: string;
};

export function shouldMirrorLocalWritesToErp(): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  return import.meta.env.VITE_DISABLE_LOCAL_ERP_MIRROR !== 'true';
}

function resolveErpProductId(product: Product): string {
  const erpId = (product.erpProductId || product.id || '').trim();
  return isUuid(erpId) ? erpId : '';
}

export class LocalWriteErpPushService {
  /** Hapus dari katalog POS — master ERP: sold out (bukan DELETE master). */
  static async beforeDeleteProductFromPos(product: Product): Promise<LocalErpPushResult> {
    if (!shouldMirrorLocalWritesToErp()) {
      return { ok: true, message: 'Offline — hapus hanya dari SQLite.', skipped: true };
    }
    const erpId = resolveErpProductId(product);
    if (!erpId) {
      return { ok: true, message: 'Produk lokal (belum di ERP) — hapus SQLite saja.', skipped: true };
    }
    const res = await ProductApiService.toggleSoldOut(erpId, true);
    traceErpSync({
      entity: 'product',
      operation: 'delete',
      localId: product.id,
      status: res.success ? 'success' : 'failed',
      message: res.message || 'Sold out di ERP setelah hapus lokal',
      erpRef: erpId,
    });
    return {
      ok: res.success,
      message:
        res.message ||
        'Produk ditandai Sold Out di ERP; dihapus dari daftar lokal POS.',
    };
  }

  static async pushCustomerToErp(
    customer: Customer,
    mode: 'create' | 'update',
  ): Promise<LocalErpPushResult> {
    if (!shouldMirrorLocalWritesToErp()) {
      return { ok: false, message: 'Offline — pelanggan hanya tersimpan di khata lokal.', skipped: true };
    }
    if (customer.erpCustomerId && isUuid(customer.erpCustomerId)) {
      if (mode === 'update') {
        const res = await CustomerApiService.updateCustomer(customer.erpCustomerId, {
          name: customer.name,
          phone: customer.phone,
          email: customer.email,
          address: customer.address,
          notes: customer.notes,
          is_vip: customer.tag === 'VIP',
        });
        return { ok: res.ok, message: res.message, erpId: customer.erpCustomerId };
      }
      return { ok: true, message: 'Pelanggan sudah terhubung ERP.', skipped: true, erpId: customer.erpCustomerId };
    }
    const res = await CustomerApiService.createCustomer({
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
      address: customer.address,
      notes: customer.notes,
      customer_type: customer.tag === 'VIP' ? 'VIP' : 'Regular',
      is_vip: customer.tag === 'VIP',
    });
    const erpId = res.customer?.id;
    return {
      ok: res.ok,
      message: res.ok
        ? 'Pelanggan terdaftar di ERP.'
        : res.message || 'Gagal POST /customers.',
      erpId: erpId && isUuid(erpId) ? erpId : undefined,
    };
  }

  static async pushSupplierToErp(
    supplier: Supplier,
    mode: 'create' | 'update',
  ): Promise<LocalErpPushResult> {
    if (!shouldMirrorLocalWritesToErp()) {
      return { ok: false, message: 'Offline — supplier hanya direktori lokal.', skipped: true };
    }
    if (supplier.erpVendorId && isUuid(supplier.erpVendorId)) {
      return { ok: true, message: 'Supplier sudah terhubung vendor ERP.', skipped: true, erpId: supplier.erpVendorId };
    }
    if (mode === 'update' && supplier.erpVendorId) {
      return { ok: true, message: 'Update vendor ERP belum diimplementasi — buat baru di panel ERP.', skipped: true };
    }
    const res = await VendorApiService.createVendor({
      name: supplier.companyName || supplier.name,
      contact_person: supplier.name,
      phone: supplier.phone,
      email: supplier.email,
      address: supplier.address,
    });
    const erpId = res.vendor?.id;
    return {
      ok: res.ok,
      message: res.ok ? 'Vendor terdaftar di ERP.' : res.message || 'Gagal POST /vendors.',
      erpId: erpId && isUuid(erpId) ? erpId : undefined,
    };
  }

  /** Goods receipt untuk PO yang sudah punya erpPoId. */
  static async receivePurchaseOrderOnErp(po: PurchaseOrder): Promise<LocalErpPushResult> {
    if (!po.erpPoId || !isUuid(po.erpPoId)) {
      return {
        ok: false,
        message: 'PO belum punya erpPoId — sync ke ERP dulu atau buat PO dari panel ERP.',
        skipped: true,
      };
    }
    if (!shouldMirrorLocalWritesToErp()) {
      return { ok: false, message: 'Offline — tidak bisa posting GR di ERP.' };
    }

    const detail = await PurchaseOrderApiService.detail(po.erpPoId);
    if (!detail.ok || !detail.po) {
      return { ok: false, message: detail.message || 'Gagal memuat detail PO ERP.' };
    }

    const whRes = await IncomingStockApiService.listWarehouses();
    const warehouseId = whRes.warehouses[0]?.id;
    if (!warehouseId) {
      return { ok: false, message: 'Gudang ERP tidak ditemukan untuk GR.' };
    }

    const items = detail.po.items
      .map(it => ({
        poItemId: it.id,
        quantity: Math.max(0, Math.floor(it.qty - it.received)),
      }))
      .filter(it => it.quantity > 0);

    if (items.length === 0) {
      return { ok: true, message: 'PO ERP sudah fully received — lanjut update stok lokal.', skipped: true };
    }

    const gr = await IncomingStockApiService.receiveGoods({
      poId: po.erpPoId,
      warehouseId,
      note: `GR dari POS — PO lokal ${po.poNumber}`,
      items,
      postNow: true,
    });

    return { ok: gr.ok, message: gr.message };
  }

  /**
   * Stok masuk manual (tab lokal): adjustment warehouse jika produk punya UUID ERP.
   * Fallback: caller tetap boleh pakai PUT katalog via ErpProductSyncService.
   */
  static async pushManualStockIncrease(
    product: Product,
    qtyAdded: number,
    reason: string,
  ): Promise<LocalErpPushResult> {
    const itemId = resolveErpProductId(product);
    if (!itemId || qtyAdded <= 0) {
      return { ok: true, message: 'Tidak ada item ERP untuk adjustment.', skipped: true };
    }
    if (!shouldMirrorLocalWritesToErp()) {
      return { ok: false, message: 'Offline — stok hanya bertambah di SQLite.', skipped: true };
    }

    const whRes = await IncomingStockApiService.listWarehouses();
    const warehouseId = whRes.warehouses[0]?.id;
    if (!warehouseId) {
      return { ok: false, message: 'Gudang tidak ditemukan — gunakan tab Stok Masuk ERP (GR).' };
    }

    const adj = await IncomingStockApiService.requestAdjustment({
      itemId,
      warehouseId,
      type: 'MANUAL',
      qty: qtyAdded,
      reason: reason || 'Penyesuaian stok masuk dari POS retail',
    });

    return {
      ok: adj.ok,
      message: adj.ok
        ? 'Permintaan penyesuaian stok dikirim ke ERP (perlu approval jika policy aktif).'
        : adj.message,
    };
  }
}
