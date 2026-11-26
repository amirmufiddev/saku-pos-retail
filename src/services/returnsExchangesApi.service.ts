/**
 * Returns & Exchanges API Service (EAL-POS ERP)
 * Endpoints integrated:
 * 1. POST /pos-sales/:id/void (Void transaksi dengan Manager PIN)
 * 2. POST /pos-sales/:id/revise (Revisi transaksi dengan Manager PIN)
 * 3. POST /pos-sales/by-trx/:trx/remove-items (Koreksi / retur item pesanan)
 * 
 * Mengikuti aturan inventory & jurnal ERP resmi.
 */

import { sqliteDB } from '../db/sqliteStorage';
import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import { buildErpAuthHeaders, erpHttpRequest, getErpApiBaseUrl } from './erpHttpClient';
import { appLogger } from '../libs/appLogger';

const LOG = 'ReturnsExchangesApi';

function getApiBaseUrl(): string {
  return getErpApiBaseUrl();
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  return buildErpAuthHeaders('jwt-or-eagle');
}

export interface VoidSaleInput {
  saleId: string;
  trxCode?: string;
  managerPin: string;
  reason: string;
}

export interface ReviseSaleInput {
  saleId: string;
  trxCode?: string;
  managerPin: string;
  reason?: string;
  details?: any;
}

export interface RemoveItemsInput {
  trxCode: string;
  items: Array<{
    product_id: string;
    quantity: number;
    reason?: string;
  }>;
}

export interface ApiActionResult {
  success: boolean;
  message: string;
  statusCode?: number;
  data?: any;
  errors?: any;
}

export class ReturnsExchangesApiService {
  /**
   * 1. POST /pos-sales/:id/void
   * Membatalkan transaksi secara keseluruhan di server ERP dengan otorisasi Manager PIN.
   */
  static async voidSale(input: VoidSaleInput): Promise<ApiActionResult> {
    const baseUrl = getApiBaseUrl();
    const cleanId = encodeURIComponent(input.saleId.trim());
    const url = `${baseUrl}${ERP_API_PATHS.posSales.void(cleanId)}`;

    const payload = {
      manager_pin: input.managerPin.trim(),
      reason: input.reason?.trim() || 'Void Transaction via POS Terminal',
    };

    appLogger.debug(LOG,'POST /pos-sales/:id/void:', url, payload);

    try {
      const headers = await getAuthHeaders();
      const response = await erpHttpRequest(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const json = await response.json();
      appLogger.debug(LOG,'Void response:', response.status, json);

      if (!response.ok) {
        const errorMsg = json?.message || (Array.isArray(json?.errors) ? json.errors.map((e: any) => e.message || e.field).join(', ') : `Gagal void transaksi (HTTP ${response.status})`);
        return {
          success: false,
          statusCode: response.status,
          message: errorMsg,
          errors: json?.errors,
        };
      }

      try {
        const localKey = input.trxCode?.trim() || input.saleId;
        sqliteDB.markSaleStatusByInvoice(localKey, 'Refunded');
      } catch (dbErr) {
        appLogger.warn(LOG,'Local DB sync failed for void:', dbErr);
      }

      return {
        success: true,
        statusCode: response.status,
        message: json?.message || 'Transaksi berhasil di-void dan dibatalkan resmi di ERP.',
        data: json?.data || json,
      };
    } catch (err: unknown) {
      appLogger.error(LOG, 'Void network error', err);
      const message = err instanceof Error ? err.message : 'Koneksi ke server ERP terputus saat memproses void.';
      return {
        success: false,
        message,
      };
    }
  }

  /**
   * 2. POST /pos-sales/:id/revise
   * Melakukan revisi transaksi dengan otorisasi Manager PIN.
   */
  static async reviseSale(input: ReviseSaleInput): Promise<ApiActionResult> {
    const baseUrl = getApiBaseUrl();
    const cleanId = encodeURIComponent(input.saleId.trim());
    const url = `${baseUrl}${ERP_API_PATHS.posSales.revise(cleanId)}`;

    const payload: Record<string, any> = {
      manager_pin: input.managerPin.trim(),
    };
    if (input.reason) {
      payload['reason'] = input.reason.trim();
    }
    if (input.details) {
      Object.assign(payload, input.details);
    }

    appLogger.debug(LOG,'POST /pos-sales/:id/revise:', url, payload);

    try {
      const headers = await getAuthHeaders();
      const response = await erpHttpRequest(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const json = await response.json();
      appLogger.debug(LOG,'Revise response:', response.status, json);

      if (!response.ok) {
        const errorMsg = json?.message || (Array.isArray(json?.errors) ? json.errors.map((e: any) => e.message || e.field).join(', ') : `Gagal revisi transaksi (HTTP ${response.status})`);
        return {
          success: false,
          statusCode: response.status,
          message: errorMsg,
          errors: json?.errors,
        };
      }

      return {
        success: true,
        statusCode: response.status,
        message: json?.message || 'Transaksi berhasil direvisi di ERP.',
        data: json?.data || json,
      };
    } catch (err: any) {
      console.error('Revise network error:', err);
      return {
        success: false,
        message: err?.message || 'Koneksi ke server ERP terputus saat memproses revisi.',
      };
    }
  }

  /**
   * 3. POST /pos-sales/by-trx/:trx/remove-items
   * Mengoreksi / meretur item tertentu dari transaksi di ERP.
   */
  static async removeItems(input: RemoveItemsInput): Promise<ApiActionResult> {
    const baseUrl = getApiBaseUrl();
    const cleanTrx = encodeURIComponent(input.trxCode.trim());
    const url = `${baseUrl}${ERP_API_PATHS.posSales.removeItemsByTrx(cleanTrx)}`;

    const payload = {
      items: input.items.map(it => ({
        product_id: it.product_id,
        quantity: it.quantity,
      })),
    };

    appLogger.debug(LOG,'POST /pos-sales/by-trx/:trx/remove-items:', url, payload);

    try {
      const headers = await getAuthHeaders();
      const response = await erpHttpRequest(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const json = await response.json();
      appLogger.debug(LOG,'Remove items response:', response.status, json);

      if (!response.ok) {
        const errorMsg = json?.message || (Array.isArray(json?.errors) ? json.errors.map((e: any) => e.message || e.field).join(', ') : `Gagal mengoreksi item transaksi (HTTP ${response.status})`);
        return {
          success: false,
          statusCode: response.status,
          message: errorMsg,
          errors: json?.errors,
        };
      }

      return {
        success: true,
        statusCode: response.status,
        message: json?.message || 'Item berhasil dihapus / dikoreksi dari pesanan ERP.',
        data: json?.data || json,
      };
    } catch (err: any) {
      console.error('Remove items network error:', err);
      return {
        success: false,
        message: err?.message || 'Koneksi ke server ERP terputus saat mengoreksi item pesanan.',
      };
    }
  }
}
