/**
 * Customer & Membership API Service (EAL-POS ERP)
 * Endpoints:
 * - GET  /customers (Pagination & Search)
 * - POST /customers (Create ERP Customer)
 * - PUT  /customers/:id (Update ERP Customer)
 * - GET  /members (Member / Loyalty synchronization)
 */

import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import { erpFetch, asList } from './incomingStockApi.service';

export interface ErpCustomer {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  status: 'active' | 'inactive';
  is_vip?: boolean;
  is_member?: boolean;
  customer_type?: string;
  notes?: string;
  address?: string;
  loyalty_points?: number;
  created_at?: string;
}

export interface ErpMember {
  id: string;
  member_id: string;
  name: string;
  email?: string;
  phone?: string;
  points: number;
  status?: string;
}

export class CustomerApiService {
  /**
   * GET /customers (with search, pagination)
   */
  static async listCustomers(params?: {
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<{ ok: boolean; message: string; customers: ErpCustomer[]; total?: number }> {
    const q = new URLSearchParams({
      page: String(params?.page || 1),
      limit: String(params?.limit || 50),
      sort_by: 'created_at',
      order: 'DESC',
    });
    if (params?.search) q.set('search', params.search);

    const res = await erpFetch(`${ERP_API_PATHS.customers.list}?${q}`);
    const rawList = asList(res.data);

    const customers: ErpCustomer[] = rawList.map((it: any) => ({
      id: String(it.id),
      name: it.name || 'Pelanggan',
      email: it.email || '',
      phone: it.phone || it.phone_number || '',
      status: (it.status === 'inactive' ? 'inactive' : 'active') as 'active' | 'inactive',
      is_vip: Boolean(it.is_vip),
      is_member: Boolean(it.is_member),
      customer_type: it.customer_type || 'Regular',
      notes: it.notes || '',
      address: it.address || '',
      loyalty_points: Number(it.loyalty_points ?? it.points ?? 0),
      created_at: it.created_at,
    }));

    return {
      ok: res.ok,
      message: res.message,
      customers,
      total: res.data?.total || customers.length,
    };
  }

  /**
   * POST /customers
   */
  static async createCustomer(data: {
    name: string;
    phone?: string;
    email?: string;
    address?: string;
    notes?: string;
    customer_type?: 'Group' | 'VIP' | 'VVIP' | 'Corporate' | 'Employee' | string;
    is_vip?: boolean;
    is_member?: boolean;
  }): Promise<{ ok: boolean; message: string; customer?: ErpCustomer }> {
    const res = await erpFetch(ERP_API_PATHS.customers.list, {
      method: 'POST',
      body: JSON.stringify({
        name: data.name,
        phone: data.phone || undefined,
        email: data.email || undefined,
        address: data.address || undefined,
        notes: data.notes || undefined,
        status: 'active',
        is_vip: Boolean(data.is_vip),
        is_member: Boolean(data.is_member),
        customer_type: data.customer_type || undefined,
      }),
    });

    return {
      ok: res.ok,
      message: res.message,
      customer: res.ok && res.data ? res.data : undefined,
    };
  }

  /**
   * PUT /customers/:id
   */
  static async updateCustomer(
    id: string,
    data: Partial<{
      name: string;
      phone?: string;
      email?: string;
      address?: string;
      notes?: string;
      status?: 'active' | 'inactive';
      customer_type?: string;
      is_vip?: boolean;
      is_member?: boolean;
    }>
  ): Promise<{ ok: boolean; message: string }> {
    const res = await erpFetch(ERP_API_PATHS.customers.byId(id), {
      method: 'PUT',
      body: JSON.stringify(data),
    });

    return {
      ok: res.ok,
      message: res.message,
    };
  }

  /**
   * GET /members (Daftar loyalty member)
   */
  static async listMembers(search?: string): Promise<{ ok: boolean; message: string; members: ErpMember[] }> {
    const q = new URLSearchParams({ page: '1', limit: '50' });
    if (search) q.set('search', search);

    const res = await erpFetch(`${ERP_API_PATHS.members.list}?${q}`);
    const rawList = asList(res.data);

    const members: ErpMember[] = rawList.map((m: any) => ({
      id: String(m.id),
      member_id: m.member_id || m.card_number || String(m.id).slice(0, 8),
      name: m.name || m.full_name || 'Member',
      email: m.email || '',
      phone: m.phone || '',
      points: Number(m.points ?? m.loyalty_points ?? 0),
      status: m.status || 'Active',
    }));

    return {
      ok: res.ok,
      message: res.message,
      members,
    };
  }
}
