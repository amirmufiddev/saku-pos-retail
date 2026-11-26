import { Sale } from '../types';

/**
 * Baris hasil pull daftar ERP ke SQLite (tanpa tender / metode bayar).
 * Bukan transaksi checkout di mesin kasir ini.
 */
export function isErpListMirrorSale(sale: Sale): boolean {
  return sale.source === 'erp' && sale.paymentMode === 'Unknown';
}

/** Satu baris per id penjualan. Nomor faktur boleh sama setelah ERP mengganti trx_code. */
export function dedupeSalesById(sales: Sale[]): Sale[] {
  const byKey = new Map<string, Sale>();
  for (const sale of sales) {
    const key = (sale.id || sale.invoiceNumber || '').trim().toLowerCase();
    if (!key || byKey.has(key)) continue;
    byKey.set(key, sale);
  }
  return Array.from(byKey.values());
}

/** Satu invoice/trx_code — utamakan baris checkout mesin (sama seperti Sales History). */
export function dedupeSalesByInvoicePreferMachine(sales: Sale[]): Sale[] {
  const byKey = new Map<string, Sale>();
  for (const s of sales) {
    const key = (s.invoiceNumber || s.id).trim().toLowerCase();
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, s);
      continue;
    }
    if (s.originatedOnTerminal === true && existing.originatedOnTerminal !== true) {
      byKey.set(key, s);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Transaksi yang boleh tampil di «Hari ini (mesin kasir)».
 * Prioritas: flag checkout/import mesin, bukan baris mirror pull ERP.
 */
export function isMachineOriginatedSale(sale: Sale): boolean {
  if (sale.originatedOnTerminal === true) return true;
  if (isErpListMirrorSale(sale)) return false;
  if (sale.source === 'local') return true;
  if (sale.source === 'erp' && sale.paymentMode !== 'Unknown') return true;
  return false;
}

/** Boleh dihapus dari SQLite (bukan data mesin/import). */
export function isSafeToPurgeErpListMirror(sale: Sale): boolean {
  if (sale.originatedOnTerminal === true) return false;
  return isErpListMirrorSale(sale);
}
