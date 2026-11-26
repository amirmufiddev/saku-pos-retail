/**
 * Expense & AP Opex API Service (EAL-POS ERP Finance Module)
 * Endpoints:
 * - GET  /vendor-opex-requests (List VOR / AP-Vouchers)
 * - POST /vendor-opex-requests (Create VOR / AP-Voucher Opex)
 * - GET  /vendor-opex-requests/:id (Detail VOR)
 * - POST /vendor-opex-requests/:id/submit (Submit VOR to Approval workflow)
 * - GET  /coa/expense/list (List Expense Accounts / COA)
 */

import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import { erpFetch, asList, IncomingStockApiService } from './incomingStockApi.service';

export interface ErpCoaItem {
  id: string;
  code: string;
  name: string;
  gl_type?: string;
  category?: string;
}

export interface ErpOpexItem {
  id?: string;
  item_name: string;
  quantity: number;
  unit_price: number;
  description?: string;
  coa_id?: string;
  coa_name?: string;
  tax_rate?: number;
  total_amount?: number;
}

export interface ErpVendorOpexRequest {
  id: string;
  vor_number: string;
  request_date: string;
  type: 'LAYANAN' | 'PROJECT';
  entity_type: 'VENDOR' | 'EMPLOYEE';
  vendor_id?: string;
  vendor_name?: string;
  company_id?: string;
  department_id?: string;
  requested_by?: string;
  justification?: string;
  currency: string;
  grand_total: number;
  status: 'draft' | 'waiting_approval' | 'approved' | 'rejected' | 'submitted_partial' | 'submitted' | 'overdue' | 'void' | 'completed';
  is_ap_voucher: boolean;
  created_at?: string;
  items?: ErpOpexItem[];
}

export class ExpenseOpexApiService {
  /**
   * GET /coa/expense/list
   * Ambil daftar COA beban operasional (OPEX)
   */
  static async getExpenseCoaList(): Promise<{ ok: boolean; message: string; coaList: ErpCoaItem[] }> {
    try {
      const res = await erpFetch(ERP_API_PATHS.coa.expenseList);
      const rawList = asList(res.data);
      const coaList: ErpCoaItem[] = rawList.map((c: any) => ({
        id: String(c.id),
        code: c.code || c.account_code || '',
        name: c.name || c.account_name || 'Beban Operasional',
        gl_type: c.gl_type,
        category: c.category || c.sub_category,
      }));

      return {
        ok: res.ok,
        message: res.message,
        coaList,
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || 'Gagal mengambil daftar COA',
        coaList: [],
      };
    }
  }

  /**
   * GET /vendor-opex-requests
   * Daftar pengajuan opex / voucher keuangan
   */
  static async listOpexRequests(params?: {
    search?: string;
    status?: string;
    page?: number;
    limit?: number;
    startDate?: string;
    endDate?: string;
  }): Promise<{ ok: boolean; message: string; requests: ErpVendorOpexRequest[]; total: number }> {
    try {
      const ctx = IncomingStockApiService.getContext();
      const q = new URLSearchParams({
        page: String(params?.page || 1),
        limit: String(params?.limit || 20),
        sort_by: 'created_at',
        sort_order: 'DESC',
      });

      if (ctx.companyId) q.set('company_id', ctx.companyId);
      if (params?.search) q.set('search', params.search);
      if (params?.status && params.status !== 'ALL') q.set('status', params.status);
      if (params?.startDate) q.set('start_date', params.startDate);
      if (params?.endDate) q.set('end_date', params.endDate);

      const res = await erpFetch(`${ERP_API_PATHS.vendorOpex.list}?${q}`);
      const rawList = asList(res.data);

      const requests: ErpVendorOpexRequest[] = rawList.map((r: any) => ({
        id: String(r.id),
        vor_number: r.vor_number || r.request_number || `VOR-${r.id}`,
        request_date: r.request_date ? String(r.request_date).split('T')[0] : '',
        type: r.type || 'LAYANAN',
        entity_type: r.entity_type || 'VENDOR',
        vendor_id: r.vendor_id ? String(r.vendor_id) : undefined,
        vendor_name: r.vendor?.name || r.vendor_name || r.requested_by || 'Vendor Umum',
        company_id: r.company_id,
        department_id: r.department_id,
        requested_by: r.requested_by || r.creator?.name || 'Staff POS',
        justification: r.justification || '',
        currency: r.currency || 'IDR',
        grand_total: Number(r.grand_total || r.total_amount || 0),
        status: r.status || 'draft',
        is_ap_voucher: Boolean(r.is_ap_voucher),
        created_at: r.created_at,
        items: Array.isArray(r.items)
          ? r.items.map((it: any) => ({
              id: String(it.id),
              item_name: it.item_name || 'Beban Toko',
              quantity: Number(it.quantity || 1),
              unit_price: Number(it.unit_price || 0),
              description: it.description || '',
              coa_id: it.coa_id ? String(it.coa_id) : undefined,
              tax_rate: Number(it.tax_rate || 0),
              total_amount: Number(it.total_invoice || it.payment_amount || (it.quantity * it.unit_price) || 0),
            }))
          : [],
      }));

      return {
        ok: res.ok,
        message: res.message,
        requests,
        total: res.data?.total || requests.length,
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || 'Gagal memuat daftar pengajuan opex',
        requests: [],
        total: 0,
      };
    }
  }

  /**
   * GET /vendor-opex-requests/:id
   */
  static async getOpexRequest(id: string): Promise<{ ok: boolean; message: string; request?: ErpVendorOpexRequest }> {
    try {
      const res = await erpFetch(ERP_API_PATHS.vendorOpex.byId(id));
      if (!res.ok || !res.data) {
        return { ok: false, message: res.message };
      }
      const r = res.data;
      const request: ErpVendorOpexRequest = {
        id: String(r.id),
        vor_number: r.vor_number || r.request_number || `VOR-${r.id}`,
        request_date: r.request_date ? String(r.request_date).split('T')[0] : '',
        type: r.type || 'LAYANAN',
        entity_type: r.entity_type || 'VENDOR',
        vendor_id: r.vendor_id ? String(r.vendor_id) : undefined,
        vendor_name: r.vendor?.name || r.vendor_name || r.requested_by,
        company_id: r.company_id,
        department_id: r.department_id,
        requested_by: r.requested_by,
        justification: r.justification || '',
        currency: r.currency || 'IDR',
        grand_total: Number(r.grand_total || 0),
        status: r.status || 'draft',
        is_ap_voucher: Boolean(r.is_ap_voucher),
        created_at: r.created_at,
        items: Array.isArray(r.items)
          ? r.items.map((it: any) => ({
              id: String(it.id),
              item_name: it.item_name,
              quantity: Number(it.quantity || 1),
              unit_price: Number(it.unit_price || 0),
              description: it.description,
              coa_id: it.coa_id ? String(it.coa_id) : undefined,
              total_amount: Number(it.total_invoice || (it.quantity * it.unit_price) || 0),
            }))
          : [],
      };
      return { ok: true, message: res.message, request };
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Gagal mengambil detail opex request' };
    }
  }

  /**
   * POST /vendor-opex-requests
   * Buat draft VOR / AP-Voucher pengeluaran operasional toko
   */
  static async createOpexRequest(data: {
    vendor_id?: string;
    entity_type?: 'VENDOR' | 'EMPLOYEE';
    justification: string;
    request_date?: string;
    is_ap_voucher?: boolean;
    coa_id?: string;
    items: {
      item_name: string;
      quantity: number;
      unit_price: number;
      description?: string;
      coa_id?: string;
    }[];
  }): Promise<{ ok: boolean; message: string; vorNumber?: string; id?: string }> {
    try {
      const ctx = IncomingStockApiService.getContext();
      const cashierName = localStorage.getItem('cashier_name') || ctx.userId || 'Staff POS Retail';
      const payload: any = {
        type: 'LAYANAN',
        entity_type: data.entity_type || (data.vendor_id ? 'VENDOR' : 'EMPLOYEE'),
        vendor_id: data.vendor_id || undefined,
        company_id: ctx.companyId || undefined,
        department_id: ctx.outletId || undefined, // Gunakan outlet ID sebagai department scope jika tersedia
        request_date: data.request_date || new Date().toISOString().split('T')[0],
        requested_by: cashierName,
        justification: data.justification,
        currency: 'IDR',
        is_ap_voucher: data.is_ap_voucher ?? true,
        coa_id: data.coa_id || undefined,
        items: data.items.map(it => ({
          item_name: it.item_name,
          quantity: it.quantity,
          unit_price: it.unit_price,
          description: it.description || data.justification,
          coa_id: it.coa_id || data.coa_id || undefined,
          is_manual: true,
        })),
      };

      const res = await erpFetch(ERP_API_PATHS.vendorOpex.list, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        return { ok: false, message: res.message };
      }

      const vorId = res.data?.id ? String(res.data.id) : undefined;
      const vorNumber = res.data?.vor_number || res.data?.request_number;

      return {
        ok: true,
        message: 'Pengajuan Opex (AP-Voucher) berhasil dibuat di ERP.',
        id: vorId,
        vorNumber,
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || 'Gagal mengajukan opex request ke ERP',
      };
    }
  }

  /**
   * POST /vendor-opex-requests/:id/submit
   * Kirim draft VOR ke workflow persetujuan Keuangan
   */
  static async submitOpexRequest(id: string): Promise<{ ok: boolean; message: string }> {
    try {
      const res = await erpFetch(ERP_API_PATHS.vendorOpex.submit(id), {
        method: 'POST',
      });
      return {
        ok: res.ok,
        message: res.message || (res.ok ? 'VOR berhasil disubmit untuk approval.' : 'Gagal submit VOR'),
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || 'Gagal submit pengajuan opex ke approval workflow',
      };
    }
  }
}
