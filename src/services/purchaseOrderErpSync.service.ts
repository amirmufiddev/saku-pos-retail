import { PurchaseOrder } from '../types';
import { LocalPoLineInput, PurchaseOrderApiService } from './purchaseOrderApi.service';
import { sqliteDB } from '../db/sqliteStorage';

export async function syncPurchaseOrderToErp(params: {
  localPoId: string;
  erpVendorId: string;
  erpPrId: string;
  remarks?: string;
}): Promise<{ ok: boolean; message: string }> {
  const local = sqliteDB.getPurchaseOrders().find(p => p.id === params.localPoId);
  if (!local) {
    return { ok: false, message: 'PO lokal tidak ditemukan.' };
  }
  if (local.erpPoId) {
    return { ok: true, message: `Sudah tersinkron ke ERP (${local.poNumber}).` };
  }

  const lines: LocalPoLineInput[] = local.items.map(it => ({
    productId: it.productId,
    productName: it.productName,
    quantity: it.qty,
    unitPrice: it.purchasePrice,
  }));

  const result = await PurchaseOrderApiService.createPoFromLocalLines({
    vendorId: params.erpVendorId,
    prId: params.erpPrId,
    remarks: params.remarks || local.notes,
    lines,
  });

  if (!result.ok) {
    sqliteDB.savePurchaseOrder({
      ...local,
      erpSyncError: result.message,
    });
    return { ok: false, message: result.message };
  }

  sqliteDB.savePurchaseOrder({
    ...local,
    id: local.id,
    poNumber: result.erpPoNumber || local.poNumber,
    status: 'Ordered',
    erpPoId: result.erpPoId,
    erpPrId: params.erpPrId,
    erpVendorId: params.erpVendorId,
    erpSyncError: undefined,
    supplierId: params.erpVendorId,
  });

  return { ok: true, message: result.message || 'PO berhasil dibuat di ERP.' };
}
