import { PosBillingApiService } from '../services/posBillingApi.service';
import { SalesHistoryApiService } from '../services/salesHistoryApi.service';

export interface PollSalePaidOptions {
  maxAttempts?: number;
  delayMs?: number;
}

function isPaidSaleStatus(status: string): boolean {
  const normalized = status.trim().toLowerCase();
  return normalized === 'paid' || normalized === 'completed';
}

function isPaidFromE4Payload(data: Record<string, unknown> | null): boolean {
  if (!data) {
    return false;
  }
  if (data.already_settled === true) {
    return true;
  }
  const status = String(data.status ?? '');
  return isPaidSaleStatus(status);
}

/**
 * Verifikasi sale paid di ERP setelah E2:
 * 1. GET /pos-sales/by-trx (E3 — jalur utama mart / JWT kasir)
 * 2. GET /pos-sales/payment-by-trx/:trx/status (E4 — partner / settlement eksternal; diabaikan jika 400)
 */
export async function pollSalePaidOnErp(
  trxCode: string,
  options: PollSalePaidOptions = {},
): Promise<void> {
  const maxAttempts = options.maxAttempts ?? 5;
  const delayMs = options.delayMs ?? 700;
  const normalized = trxCode.trim();
  if (!normalized || normalized.startsWith('INV-')) {
    return;
  }

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const byTrx = await SalesHistoryApiService.fetchSaleByTrx(normalized);
    const saleStatus = String(byTrx?.sale?.status || '').toLowerCase();
    if (isPaidSaleStatus(saleStatus)) {
      return;
    }

    const e4 = await PosBillingApiService.fetchPaymentStatusByTrx(normalized);
    if (isPaidFromE4Payload(e4)) {
      return;
    }

    if (attempt < maxAttempts - 1) {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }

  throw new Error(
    'Pembayaran terkirim tetapi status transaksi di ERP belum paid. Cek Sales History atau ulangi dengan koneksi stabil.',
  );
}
