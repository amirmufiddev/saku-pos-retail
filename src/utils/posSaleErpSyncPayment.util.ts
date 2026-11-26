import type { Sale } from '../types';
import type { PosSaleSyncOutboxEntry } from './posSaleSyncOutbox';

export type ErpSaleSyncSnapshot = {
  trx_code: string;
  status: string;
  total_amount: number;
  transaction_id?: string;
};

export function isErpSaleAlreadyPaid(snapshot: ErpSaleSyncSnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  if (snapshot.status === 'paid') return true;
  return Boolean(snapshot.transaction_id);
}

export function resolveAmountPaidForErpPayment(
  entry: PosSaleSyncOutboxEntry,
  sale: Sale,
  erpTotalAmount: number,
): number {
  const erpTotal = Math.max(0, Math.round(Number(erpTotalAmount) || 0));
  const localBill = Math.max(0, Math.round(Number(sale.totalAmount ?? entry.amountPaid) || 0));
  const received = Math.max(0, Math.round(Number(sale.receivedAmount) || 0));

  if (entry.paymentMode === 'Cash') {
    const fromEntry = Math.max(0, Math.round(Number(entry.amountPaid) || 0));
    return Math.max(erpTotal, localBill, received, fromEntry);
  }

  if (entry.paymentMode === 'Wristband') {
    if (entry.wristbandCoinAmount != null && entry.wristbandCoinAmount > 0) {
      return entry.wristbandCoinAmount;
    }
    return erpTotal > 0 ? erpTotal : localBill;
  }

  return erpTotal > 0 ? erpTotal : localBill;
}

export function isAlreadyPaidSyncError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('sudah dibayar') || lower.includes('already paid');
}
