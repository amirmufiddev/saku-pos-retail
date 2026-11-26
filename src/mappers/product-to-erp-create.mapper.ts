import { Product } from '../types';

const PLACEHOLDER_IMAGE = 'https://placehold.co/400x400/png?text=Product';

export interface FlowBProductEnvConfig {
  typeId: string;
  categoryId: string;
  departmentId: string;
  outletId: string;
}

export interface ErpCreateProductBody {
  name: string;
  barcode?: string;
  unit: string;
  type_id: string;
  category_id: string;
  department_id: string;
  price?: number;
  cost_price?: number;
  stock?: number;
  sales_channels?: string;
  outlet_ids?: string;
  image_url: string;
  sku?: string;
}

/** @deprecated Gunakan FlowBMasterDataService.resolveFlowBConfig — env hanya fallback */
export function readFlowBEnvConfig(): FlowBProductEnvConfig | null {
  const typeId = import.meta.env.VITE_FLOW_B_PRODUCT_TYPE_ID?.trim() || '';
  const categoryId = import.meta.env.VITE_FLOW_B_PRODUCT_CATEGORY_ID?.trim() || '';
  const departmentId =
    import.meta.env.VITE_FLOW_B_DEPARTMENT_ID?.trim() ||
    import.meta.env.VITE_DEPARTMENT_ID?.trim() ||
    '';
  const outletId =
    import.meta.env.VITE_OUTLET_ID?.trim() ||
    import.meta.env.VITE_FLOW_B_OUTLET_ID?.trim() ||
    '';

  if (!typeId || !categoryId || !departmentId || !outletId) {
    return null;
  }
  return { typeId, categoryId, departmentId, outletId };
}

export function mapLocalProductToErpCreate(
  product: Product,
  config: FlowBProductEnvConfig,
): ErpCreateProductBody {
  const unit = (product.unit || 'pcs').trim().toUpperCase();
  return {
    name: product.name.trim(),
    barcode: product.barcode?.trim().toUpperCase(),
    unit: unit.length > 0 ? unit : 'PCS',
    type_id: config.typeId,
    category_id: config.categoryId,
    department_id: config.departmentId,
    price: Number(product.sellingPrice || 0),
    cost_price: Number(product.purchasePrice || 0),
    stock: Math.max(0, Math.floor(Number(product.quantity || 0))),
    sales_channels: 'retail',
    outlet_ids: config.outletId,
    image_url: product.imageUrl?.trim() || PLACEHOLDER_IMAGE,
    sku: product.sku?.trim() || undefined,
  };
}

export type LocalProductToErpUpdateOptions = {
  /** Hanya true saat kasir sengaja ubah qty di form produk — bukan setelah penjualan otomatis. */
  includeStock?: boolean;
};

export function mapLocalProductToErpUpdate(
  product: Product,
  options?: LocalProductToErpUpdateOptions,
): Partial<ErpCreateProductBody> {
  const unit = (product.unit || 'pcs').trim().toUpperCase();
  const body: Partial<ErpCreateProductBody> = {
    name: product.name.trim(),
    barcode: product.barcode?.trim().toUpperCase(),
    unit: unit.length > 0 ? unit : 'PCS',
    price: Number(product.sellingPrice || 0),
    cost_price: Number(product.purchasePrice || 0),
    image_url: product.imageUrl?.trim() || PLACEHOLDER_IMAGE,
  };
  if (options?.includeStock) {
    body.stock = Math.max(0, Math.floor(Number(product.quantity || 0)));
  }
  return body;
}
