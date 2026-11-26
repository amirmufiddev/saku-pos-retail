/**
 * Purchase Order API Service (modul P2P ERP — Purchasing)
 *  - GET  /purchase-orders, GET /purchase-orders/:id
 *  - POST /purchase-orders (dibuat dari Purchase Request: pr_id + pr_item_id)
 *  - Workflow: POST /purchase-orders/:id/{submit|approve|reject|send|cancel|close}
 *  - Referensi: GET /vendors, GET /purchase-requests, GET /purchase-requests/:id
 */
import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import { erpFetch, asList, IncomingStockApiService } from './incomingStockApi.service';

export interface PoRow {
  id: string;
  number: string;
  vendorName: string;
  status: string;
  receivingStatus?: string;
  date?: string;
  total: number;
  itemCount: number;
}

export interface PoDetail extends PoRow {
  items: { id: string; name: string; qty: number; price: number; received: number }[];
  remarks?: string;
  raw: any;
}

export interface VendorOpt { id: string; name: string; }
export interface PrRow { id: string; number: string; status: string; itemCount: number; }
export interface PrItem {
  id: string;
  name: string;
  qty: number;
  price: number;
  masterItemId?: string;
  productId?: string;
}

export interface LocalPoLineInput {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice?: number;
}

const num = (...v: any[]) => { for (const x of v) if (x !== undefined && x !== null && x !== '') return Number(x) || 0; return 0; };

function toRow(r: any): PoRow {
  const items: any[] = r.items || r.po_items || [];
  return {
    id: String(r.id),
    number: r.po_number || r.number || r.code || String(r.id).slice(0, 8),
    vendorName: r.vendor?.name || r.vendor_name || '-',
    status: String(r.status || '-'),
    receivingStatus: r.receiving_status,
    date: r.po_date || r.created_at,
    total: num(r.grand_total, r.total_amount, r.total),
    itemCount: items.length || num(r.item_count),
  };
}

export class PurchaseOrderApiService {
  static async list(search?: string) {
    const ctx = IncomingStockApiService.getContext();
    const q = new URLSearchParams({ page: '1', limit: '50', sort_by: 'created_at', sort_order: 'DESC' });
    if (ctx.companyId) q.set('company_id', ctx.companyId);
    if (search) q.set('search', search);
    const r = await erpFetch(`${ERP_API_PATHS.purchaseOrders.list}?${q}`);
    return { ok: r.ok, message: r.message, rows: asList(r.data).map(toRow) };
  }

  static async detail(id: string) {
    const r = await erpFetch(ERP_API_PATHS.purchaseOrders.byId(id));
    if (!r.ok || !r.data) return { ok: false, message: r.message, po: null as PoDetail | null };
    const d = r.data;
    const items: any[] = d.items || d.po_items || [];
    return {
      ok: true,
      message: r.message,
      po: {
        ...toRow(d),
        itemCount: items.length,
        remarks: d.remarks,
        raw: d,
        items: items.map(it => ({
          id: String(it.id),
          name: it.item?.name || it.item_name || it.name || it.description || 'Item',
          qty: num(it.quantity, it.qty),
          price: num(it.unit_price, it.price),
          received: num(it.received_quantity, it.received_qty),
        })),
      } as PoDetail,
    };
  }

  static async vendors(): Promise<VendorOpt[]> {
    const ctx = IncomingStockApiService.getContext();
    const q = new URLSearchParams({ page: '1', limit: '100', sort_by: 'created_at', sort_order: 'DESC' });
    if (ctx.companyId) q.set('company_id', ctx.companyId);
    const r = await erpFetch(`${ERP_API_PATHS.vendors.list}?${q}`);
    return asList(r.data).map((v: any) => ({ id: String(v.id), name: v.name || v.company_name || String(v.id) }));
  }

  static async purchaseRequests(): Promise<PrRow[]> {
    const ctx = IncomingStockApiService.getContext();
    const q = new URLSearchParams({ page: '1', limit: '50' });
    if (ctx.companyId) q.set('company_id', ctx.companyId);
    const r = await erpFetch(`${ERP_API_PATHS.purchaseRequests.list}?${q}`);
    return asList(r.data)
      .map((p: any) => ({
        id: String(p.id),
        number: p.pr_number || p.number || String(p.id).slice(0, 8),
        status: String(p.status || ''),
        itemCount: (p.items || []).length,
      }))
      .filter(p => /approv/i.test(p.status));
  }

  static async prItems(prId: string): Promise<PrItem[]> {
    const r = await erpFetch(ERP_API_PATHS.purchaseRequests.byId(prId));
    const items: any[] = r.data?.items || r.data?.pr_items || [];
    return items.map(it => ({
      id: String(it.id),
      name: it.item?.name || it.item_name || it.name || it.description || 'Item',
      qty: num(it.quantity, it.qty),
      price: num(it.estimated_price, it.unit_price, it.price),
      masterItemId: it.master_item_id ? String(it.master_item_id) : undefined,
      productId: it.product_id
        ? String(it.product_id)
        : it.item?.product_id
          ? String(it.item.product_id)
          : undefined,
    }));
  }

  static mapLocalLinesToPrItems(
    lines: LocalPoLineInput[],
    prItems: PrItem[],
  ): { ok: true; items: { prItemId: string; quantity: number; unitPrice?: number }[] } | { ok: false; message: string } {
    const mapped: { prItemId: string; quantity: number; unitPrice?: number }[] = [];

    for (const line of lines) {
      const productId = line.productId.trim();
      const nameKey = line.productName.trim().toLowerCase();
      const match =
        prItems.find(pi => pi.masterItemId && pi.masterItemId === productId) ||
        prItems.find(pi => pi.productId && pi.productId === productId) ||
        prItems.find(pi => pi.name.trim().toLowerCase() === nameKey);

      if (!match) {
        return {
          ok: false,
          message: `Produk "${line.productName}" tidak ada di Purchase Request ERP. Tambahkan ke PR approved terlebih dahulu.`,
        };
      }

      mapped.push({
        prItemId: match.id,
        quantity: line.quantity,
        unitPrice: line.unitPrice ?? match.price,
      });
    }

    return { ok: true, items: mapped };
  }

  /**
   * Buat draft PO resmi di ERP dari baris produk retail (wajib PR approved + vendor UUID).
   */
  static async createPoFromLocalLines(p: {
    vendorId: string;
    prId: string;
    deliveryDate?: string;
    paymentTerms?: string;
    remarks?: string;
    lines: LocalPoLineInput[];
  }): Promise<{ ok: boolean; message: string; erpPoId?: string; erpPoNumber?: string }> {
    const prItems = await PurchaseOrderApiService.prItems(p.prId);
    if (prItems.length === 0) {
      return { ok: false, message: 'Purchase Request tidak memiliki item.' };
    }

    const mapped = PurchaseOrderApiService.mapLocalLinesToPrItems(p.lines, prItems);
    if (mapped.ok === false) {
      return { ok: false, message: mapped.message };
    }

    const created = await PurchaseOrderApiService.createFromPr({
      vendorId: p.vendorId,
      prId: p.prId,
      deliveryDate: p.deliveryDate,
      paymentTerms: p.paymentTerms,
      remarks: p.remarks || 'PO dari en-retail-pos',
      items: mapped.items,
    });

    if (!created.ok || !created.id) {
      return { ok: false, message: created.message };
    }

    const detail = await PurchaseOrderApiService.detail(created.id);
    const erpPoNumber = detail.po?.number;

    return {
      ok: true,
      message: created.message,
      erpPoId: created.id,
      erpPoNumber,
    };
  }

  static async createFromPr(p: {
    vendorId: string; prId: string; deliveryDate?: string; paymentTerms?: string; remarks?: string;
    items: { prItemId: string; quantity: number; unitPrice?: number }[];
  }) {
    const ctx = IncomingStockApiService.getContext();
    const r = await erpFetch(ERP_API_PATHS.purchaseOrders.list, {
      method: 'POST',
      body: JSON.stringify({
        company_id: ctx.companyId,
        vendor_id: p.vendorId,
        pr_id: p.prId,
        type: 'STANDARD',
        delivery_date: p.deliveryDate || undefined,
        payment_terms: p.paymentTerms || undefined,
        remarks: p.remarks || 'PO dari POS Retail',
        items: p.items
          .filter(i => i.quantity > 0)
          .map(i => ({ pr_item_id: i.prItemId, quantity: i.quantity, unit_price: i.unitPrice })),
      }),
    });
    return { ok: r.ok, message: r.ok ? 'PO draft berhasil dibuat di ERP.' : `Gagal membuat PO: ${r.message}`, id: r.data?.id as string | undefined };
  }

  static async action(id: string, act: 'submit' | 'approve' | 'reject' | 'send' | 'cancel' | 'close') {
    const r = await erpFetch(ERP_API_PATHS.purchaseOrders.workflowAction(id, act), { method: 'POST' });
    return { ok: r.ok, message: r.ok ? `Aksi "${act}" berhasil.` : `Gagal ${act}: ${r.message}` };
  }
}
