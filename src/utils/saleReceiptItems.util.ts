import { sqliteDB } from '../db/sqliteStorage';
import { Sale, SaleItem } from '../types';
import { isErpStyleTrxCode } from './localTrxCode.util';

function catalogNameByProductId(productId: string): string | undefined {
  const id = productId?.trim();
  if (!id) return undefined;
  const product = sqliteDB.getProductById(id);
  return product?.name?.trim() || undefined;
}

export function enrichSaleItemsWithCatalogNames(items: SaleItem[]): SaleItem[] {
  return items.map((item, index) => {
    const productName =
      item.productName?.trim() ||
      catalogNameByProductId(item.productId) ||
      `Produk ${index + 1}`;
    return { ...item, productName };
  });
}

export function saleHasReceiptLineItems(sale: Sale): boolean {
  return Array.isArray(sale.items) && sale.items.length > 0;
}

function isPlaceholderProductName(name: string): boolean {
  const n = name.trim();
  if (!n) return true;
  if (n === 'Produk' || n === 'Barang POS') return true;
  if (/^Produk #/i.test(n)) return true;
  if (/^Produk \d+$/i.test(n)) return true;
  return false;
}

/** Baris item punya nama produk (bukan header ERP kosong / placeholder katalog). */
export function saleHasUsefulLineItems(sale: Sale | SaleItem[]): boolean {
  const items = Array.isArray(sale) ? sale : sale.items;
  return (
    Array.isArray(items) &&
    items.length > 0 &&
    items.some(line => !isPlaceholderProductName(line.productName || ''))
  );
}

/** Gabungkan header dari daftar ERP dengan baris item SQLite mesin kasir (id lokal untuk patch). */
export function attachLocalSaleForReceipt(sale: Sale): Sale {
  const trx = extractErpTrxCodeFromSale(sale);
  if (!trx) return sale;

  const local = sqliteDB.getSaleByInvoice(trx);
  if (!local) return sale;

  const localUseful = saleHasUsefulLineItems(local);
  const incomingUseful = saleHasUsefulLineItems(sale);

  return {
    ...local,
    ...sale,
    id: local.id,
    invoiceNumber: sale.invoiceNumber?.trim() || local.invoiceNumber,
    items: localUseful ? local.items : incomingUseful ? sale.items : local.items?.length ? local.items : sale.items,
    originatedOnTerminal: local.originatedOnTerminal ?? sale.originatedOnTerminal,
    paymentMode:
      local.paymentMode && local.paymentMode !== 'Unknown' ? local.paymentMode : sale.paymentMode,
    receivedAmount: local.receivedAmount ?? sale.receivedAmount,
    changeAmount: local.changeAmount ?? sale.changeAmount,
    cashierName: local.cashierName || sale.cashierName,
    customerName: local.customerName || sale.customerName,
  };
}

export function extractErpTrxCodeFromSale(sale: Sale): string | null {
  const invoice = sale.invoiceNumber?.trim();
  if (invoice && (isErpStyleTrxCode(invoice) || /^EMP\d+/i.test(invoice))) {
    return invoice;
  }
  const fromNotes = sale.notes?.match(/Trx:\s*(\S+)/i)?.[1];
  if (fromNotes?.trim()) {
    return fromNotes.trim();
  }
  const refLocal = sale.notes?.match(/Ref\s+lokal:\s*(\S+)/i)?.[1];
  return refLocal?.trim() || null;
}

export function mergeSaleForReceipt(base: Sale, items: SaleItem[]): Sale {
  const enrichedItems = enrichSaleItemsWithCatalogNames(items);
  const subtotalFromItems = enrichedItems.reduce((sum, line) => sum + Number(line.totalPrice || 0), 0);
  return {
    ...base,
    items: enrichedItems,
    subtotal: subtotalFromItems > 0 ? subtotalFromItems : base.subtotal,
  };
}
