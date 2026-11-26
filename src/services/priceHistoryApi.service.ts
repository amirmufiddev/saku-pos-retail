/**
 * Price History & Product Pricing Audit API Service (EAL-POS ERP)
 * Endpoints:
 * - GET /products/:id (Master Pricing ERP & pricing breakdown)
 * - GET /audit-trails (Audit trail master produk di ERP jika tersedia)
 * - sqliteDB.getPriceHistory() (Riwayat perubahan lokal toko)
 */

import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import { erpFetch, asList } from './incomingStockApi.service';
import { sqliteDB } from '../db/sqliteStorage';
import { PriceHistoryRecord } from '../types';

export interface ErpProductPricingDetail {
  id: string;
  name: string;
  sku?: string;
  barcode?: string;
  unit?: string;
  price: number;
  costPrice: number;
  finalPrice: number;
  updatedAt: string;
  createdAt: string;
  pricing?: {
    cost_price?: number;
    final_price?: number;
    dpp_before_disc?: number;
    tax?: number;
  };
  taxInclusive?: boolean;
}

export interface ErpAuditTrailItem {
  id: string;
  action: string;
  category: string;
  tableName?: string;
  recordId?: string;
  userName?: string;
  notes?: string;
  createdAt: string;
}

export class PriceHistoryApiService {
  /**
   * GET /products/:id
   * Mengambil detail produk dari master ERP beserta struktur pricing
   */
  static async getProductPricing(productId: string): Promise<{
    ok: boolean;
    message: string;
    product?: ErpProductPricingDetail;
  }> {
    try {
      const res = await erpFetch(ERP_API_PATHS.products.byId(productId));
      if (!res.ok || !res.data) {
        return { ok: false, message: res.message };
      }
      const it = res.data;
      const product: ErpProductPricingDetail = {
        id: String(it.id),
        name: it.name || 'Produk Retail',
        sku: it.sku,
        barcode: it.barcode,
        unit: it.unit,
        price: Number(it.price || it.unit_price || 0),
        costPrice: Number(it.pricing?.cost_price ?? it.cost_price ?? 0),
        finalPrice: Number(it.pricing?.final_price ?? it.final_price ?? it.price ?? 0),
        updatedAt: it.updated_at || it.created_at || new Date().toISOString(),
        createdAt: it.created_at || new Date().toISOString(),
        pricing: it.pricing,
        taxInclusive: Boolean(it.tax_inclusive),
      };

      return { ok: true, message: res.message, product };
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Gagal mengambil detail produk dari ERP' };
    }
  }

  /**
   * GET /audit-trails
   * Mengambil jejak audit perubahan di ERP
   */
  static async getAuditTrails(params?: {
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<{ ok: boolean; message: string; trails: ErpAuditTrailItem[] }> {
    try {
      const q = new URLSearchParams({
        page: String(params?.page || 1),
        limit: String(params?.limit || 20),
      });
      if (params?.search) q.set('search', params.search);

      const res = await erpFetch(`${ERP_API_PATHS.auditTrails.list}?${q}`);
      const rawList = asList(res.data);

      const trails: ErpAuditTrailItem[] = rawList.map((t: any) => ({
        id: String(t.id),
        action: t.action || 'UPDATE',
        category: t.category || 'INVENTORY',
        tableName: t.table_name,
        recordId: t.record_id,
        userName: t.user?.name || t.user_name || t.username || 'System',
        notes: t.notes || t.description || '',
        createdAt: t.created_at,
      }));

      return { ok: res.ok, message: res.message, trails };
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Gagal memuat audit trails ERP', trails: [] };
    }
  }

  /**
   * Ambil log histori harga lokal SQLite
   */
  static getLocalPriceHistory(productId?: string): PriceHistoryRecord[] {
    return sqliteDB.getPriceHistory(productId);
  }
}
