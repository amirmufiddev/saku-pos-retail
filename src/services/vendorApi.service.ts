/**
 * Vendor / Supplier API Service (EAL-POS ERP)
 * Endpoints:
 * - GET  /vendors (List Vendors with search & pagination)
 * - POST /vendors (Create new Vendor)
 * - GET  /vendors/:id (Get Vendor detail)
 * - PUT  /vendors/:id (Update Vendor detail)
 */

import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import { erpFetch, asList, IncomingStockApiService } from './incomingStockApi.service';

export interface ErpVendor {
  id: string;
  name: string;
  code?: string;
  contact_person?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  province?: string;
  npwp?: string;
  is_pkp?: boolean;
  bank_name?: string;
  account_number?: string;
  account_name?: string;
  payment_due?: number; // Days credit
  is_active?: boolean;
  created_at?: string;
}

export class VendorApiService {
  /**
   * GET /vendors
   */
  static async listVendors(params?: {
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<{ ok: boolean; message: string; vendors: ErpVendor[] }> {
    const ctx = IncomingStockApiService.getContext();
    const q = new URLSearchParams({
      page: String(params?.page || 1),
      limit: String(params?.limit || 50),
      sort_by: 'created_at',
      sort_order: 'DESC',
    });
    if (ctx.companyId) q.set('company_id', ctx.companyId);
    if (params?.search) q.set('search', params.search);

    const res = await erpFetch(`${ERP_API_PATHS.vendors.list}?${q}`);
    const rawList = asList(res.data);

    const vendors: ErpVendor[] = rawList.map((it: any) => ({
      id: String(it.id),
      name: it.name || it.company_name || 'Vendor',
      code: it.code || '',
      contact_person: it.contact_person || it.pic || '',
      phone: it.phone || '',
      email: it.email || '',
      address: it.address || '',
      city: it.city || '',
      province: it.province || '',
      npwp: it.npwp || '',
      is_pkp: Boolean(it.is_pkp),
      bank_name: it.bank_name || '',
      account_number: it.account_number || '',
      account_name: it.account_name || '',
      payment_due: it.payment_due != null ? Number(it.payment_due) : undefined,
      is_active: it.is_active !== false,
      created_at: it.created_at,
    }));

    return {
      ok: res.ok,
      message: res.message,
      vendors,
    };
  }

  /**
   * GET /vendors/:id
   */
  static async getVendor(id: string): Promise<{ ok: boolean; message: string; vendor?: ErpVendor }> {
    const res = await erpFetch(ERP_API_PATHS.vendors.byId(id));
    if (!res.ok || !res.data) {
      return { ok: false, message: res.message };
    }
    const it = res.data;
    const vendor: ErpVendor = {
      id: String(it.id),
      name: it.name || it.company_name || 'Vendor',
      code: it.code || '',
      contact_person: it.contact_person || it.pic || '',
      phone: it.phone || '',
      email: it.email || '',
      address: it.address || '',
      city: it.city || '',
      province: it.province || '',
      npwp: it.npwp || '',
      is_pkp: Boolean(it.is_pkp),
      bank_name: it.bank_name || '',
      account_number: it.account_number || '',
      account_name: it.account_name || '',
      payment_due: it.payment_due != null ? Number(it.payment_due) : undefined,
      is_active: it.is_active !== false,
      created_at: it.created_at,
    };

    return { ok: true, message: res.message, vendor };
  }

  /**
   * POST /vendors
   */
  static async createVendor(data: {
    name: string;
    contact_person?: string;
    phone?: string;
    email?: string;
    address?: string;
    city?: string;
    province?: string;
    npwp?: string;
    is_pkp?: boolean;
    bank_name?: string;
    account_number?: string;
    account_name?: string;
    payment_due?: number;
    bank_country?: string;
  }): Promise<{ ok: boolean; message: string; vendor?: ErpVendor }> {
    const ctx = IncomingStockApiService.getContext();
    const res = await erpFetch(ERP_API_PATHS.vendors.list, {
      method: 'POST',
      body: JSON.stringify({
        company_id: ctx.companyId || undefined,
        name: data.name,
        contact_person: data.contact_person || undefined,
        phone: data.phone || undefined,
        email: data.email || undefined,
        address: data.address || undefined,
        city: data.city || undefined,
        province: data.province || undefined,
        npwp: data.npwp || undefined,
        is_pkp: Boolean(data.is_pkp),
        bank_name: data.bank_name || undefined,
        account_number: data.account_number || undefined,
        account_name: data.account_name || undefined,
        bank_country: data.bank_country || 'indo',
        payment_due: data.payment_due != null ? Number(data.payment_due) : 0,
        is_active: true,
      }),
    });

    return {
      ok: res.ok,
      message: res.message,
      vendor: res.ok && res.data ? res.data : undefined,
    };
  }

  /**
   * PUT /vendors/:id
   */
  static async updateVendor(
    id: string,
    data: Partial<{
      name: string;
      contact_person: string;
      phone: string;
      email: string;
      address: string;
      city: string;
      province: string;
      npwp: string;
      is_pkp: boolean;
      bank_name: string;
      account_number: string;
      account_name: string;
      payment_due: number;
      is_active: boolean;
    }>
  ): Promise<{ ok: boolean; message: string }> {
    const res = await erpFetch(ERP_API_PATHS.vendors.byId(id), {
      method: 'PUT',
      body: JSON.stringify(data),
    });

    return {
      ok: res.ok,
      message: res.message,
    };
  }
}
