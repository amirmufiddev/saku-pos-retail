import { Sale } from '../types';
import { isUuid } from '../services/posBillingApi.service';
import { SalesHistoryApiService } from '../services/salesHistoryApi.service';

/** UUID penjualan di eal-erp untuk POST /pos-sales/:id/void|revise */
export async function resolveErpPosSaleId(sale: Sale): Promise<string | null> {
  if (isUuid(sale.id)) {
    return sale.id;
  }

  const trx = sale.invoiceNumber?.trim();
  if (!trx || trx.startsWith('INV-') || /^EM-\d+/.test(trx)) {
    return null;
  }

  try {
    const detail = await SalesHistoryApiService.fetchSaleByTrx(trx);
    const erpId = detail?.sale?.id;
    if (erpId && isUuid(String(erpId))) {
      return String(erpId);
    }
  } catch {
    return null;
  }

  return null;
}
