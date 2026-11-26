/**
 * Inventory Intelligence API Service (EAL-POS ERP)
 * Endpoints:
 * 1. GET /report/pos/sold-items/summary (EH sold item summary & ranking)
 * 2. GET /inventory-warehouse/stock (Level stok riil per gudang/outlet di ERP)
 * 3. GET /inventory-warehouse/warehouses (Daftar gudang ERP)
 */

import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import { erpFetch, asList, IncomingStockApiService } from './incomingStockApi.service';

export interface ErpSoldItemSummary {
  productId: string;
  productName: string;
  categoryName?: string;
  totalQuantitySold: number;
  totalRevenue: number;
  averagePrice: number;
}

export interface ErpWarehouseStockItem {
  id: string;
  itemId: string;
  itemName: string;
  warehouseId?: string;
  warehouseName?: string;
  currentStock: number;
  minimumStock?: number;
  unitCost?: number;
}

export class InventoryIntelligenceApiService {
  /**
   * Mengambil rangkuman produk terjual dari ERP POS Reporting (/report/pos/sold-items/summary)
   */
  static async getSoldItemsSummary(params?: {
    startDate?: string;
    endDate?: string;
    search?: string;
  }): Promise<{ ok: boolean; message: string; items: ErpSoldItemSummary[] }> {
    const ctx = IncomingStockApiService.getContext();
    const q = new URLSearchParams({
      page: '1',
      limit: '100',
      sort_by: 'total_quantity',
      sort_order: 'DESC',
    });

    if (ctx.companyId) q.set('company_id', ctx.companyId);
    if (ctx.outletId) q.set('outlet_id', ctx.outletId);
    if (params?.startDate) q.set('start_date', params.startDate);
    if (params?.endDate) q.set('end_date', params.endDate);
    if (params?.search) q.set('search', params.search);

    const res = await erpFetch(`${ERP_API_PATHS.reports.soldItemsSummary}?${q}`);
    const rawList = asList(res.data);

    const items: ErpSoldItemSummary[] = rawList.map((it: any) => {
      const qty = Number(it.total_quantity ?? it.total_qty ?? it.quantity ?? it.total_sold ?? 0);
      const revenue = Number(it.total_revenue ?? it.total_amount ?? it.revenue ?? it.subtotal ?? 0);
      return {
        productId: String(it.product_id || it.item_id || it.id || ''),
        productName: it.product_name || it.item_name || it.name || 'Produk',
        categoryName: it.category_name || it.category || 'Retail',
        totalQuantitySold: qty,
        totalRevenue: revenue,
        averagePrice: qty > 0 ? Math.round(revenue / qty) : Number(it.price || 0),
      };
    });

    return {
      ok: res.ok,
      message: res.message,
      items,
    };
  }

  /**
   * Mengambil level stok gudang ERP (/inventory-warehouse/stock)
   */
  static async getWarehouseStock(params?: {
    warehouseId?: string;
    search?: string;
  }): Promise<{ ok: boolean; message: string; stockItems: ErpWarehouseStockItem[] }> {
    const ctx = IncomingStockApiService.getContext();
    const q = new URLSearchParams({
      page: '1',
      limit: '150',
    });

    if (ctx.companyId) q.set('company_id', ctx.companyId);
    if (params?.warehouseId) q.set('warehouse_id', params.warehouseId);
    if (params?.search) q.set('search', params.search);

    const res = await erpFetch(`${ERP_API_PATHS.inventory.stock}?${q}`);
    const rawList = asList(res.data);

    const stockItems: ErpWarehouseStockItem[] = rawList.map((it: any) => ({
      id: String(it.id || ''),
      itemId: String(it.item_id || it.product_id || it.id || ''),
      itemName: it.item?.name || it.item_name || it.name || 'Item',
      warehouseId: it.warehouse_id ? String(it.warehouse_id) : undefined,
      warehouseName: it.warehouse?.name || it.warehouse_name,
      currentStock: Number(it.quantity ?? it.stock ?? it.current_stock ?? 0),
      minimumStock: it.minimum_stock != null ? Number(it.minimum_stock) : undefined,
      unitCost: it.unit_cost != null ? Number(it.unit_cost) : undefined,
    }));

    return {
      ok: res.ok,
      message: res.message,
      stockItems,
    };
  }
}
