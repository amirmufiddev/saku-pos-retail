/**
 * Incoming Stock API Service (EAL-POS ERP)
 * Endpoints (diverifikasi dari OpenAPI staging /api-json):
 *  - GET  /purchase-orders, GET /purchase-orders/:id
 *  - POST /goods-receipts (draft) -> POST /goods-receipts/:id/post (commit stok)
 *  - GET  /inventory-warehouse/warehouses
 *  - POST /inventory-warehouse/stock-transfer (+ /:id/send) — mutasi antar gudang/outlet
 *  - POST /inventory-warehouse/stock/adjustment-request — adjustment sesuai policy (butuh approval)
 *
 * Stok resmi hanya berubah di ERP; POS tidak menambah qty SQLite langsung.
 */

import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import { sqliteDB } from "../db/sqliteStorage";
import { readCompanyIdFromSession } from "../utils/jwtPayload.util";
import {
  erpHttpRequest,
  resolveErpBearerToken,
  type ErpHttpRequestOptions,
} from "./erpHttpClient";
import { isUuid } from "./posBillingApi.service";

function getApiBaseUrl(): string {
  if (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL) {
    return import.meta.env.VITE_API_URL.replace(/\/+$/, "");
  }
  return "";
}

function extractEntityId(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const row = payload as Record<string, unknown>;
  const id = row.id;
  if (typeof id === "string" && id.trim()) return id.trim();
  const nested = row.data;
  if (nested && typeof nested === "object") {
    const nestedId = (nested as Record<string, unknown>).id;
    if (typeof nestedId === "string" && nestedId.trim()) return nestedId.trim();
  }
  return undefined;
}

function isPoEligibleForGoodsReceipt(po: ErpPo): boolean {
  const status = po.status.toLowerCase();
  if (
    [
      "draft",
      "cancelled",
      "canceled",
      "rejected",
      "closed",
      "received",
    ].includes(status)
  ) {
    return false;
  }
  const receiving = (po.receivingStatus || "").toLowerCase();
  if (receiving === "fully_received") return false;
  return true;
}

export function decodeJwt(token: string | null): Record<string, any> {
  if (!token) return {};
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(decodeURIComponent(escape(atob(payload))));
  } catch {
    return {};
  }
}

export async function erpFetch(
  path: string,
  init: RequestInit = {},
  requestOptions?: ErpHttpRequestOptions,
): Promise<{ ok: boolean; status: number; data: any; message: string }> {
  const token = await resolveErpBearerToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  else if (init.method && init.method !== "GET") {
    return {
      ok: false,
      status: 401,
      data: null,
      message: "Sesi ERP habis — login PIN ulang.",
    };
  }
  try {
    const res = await erpHttpRequest(
      `${getApiBaseUrl()}${path}`,
      {
        ...init,
        headers: { ...headers, ...(init.headers as Record<string, string>) },
      },
      requestOptions,
    );
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      /* empty */
    }
    const msg = body?.message;
    return {
      ok: res.ok,
      status: res.status,
      data: body?.data ?? body,
      message: Array.isArray(msg)
        ? msg.join(", ")
        : msg || (res.ok ? "OK" : `HTTP ${res.status}`),
    };
  } catch (e: any) {
    return {
      ok: false,
      status: 0,
      data: null,
      message: e?.message || "Koneksi ke ERP gagal (offline)",
    };
  }
}

export interface ErpPoItem {
  id: string; // po_item_id
  name: string;
  orderedQty: number;
  receivedQty: number;
  remainingQty: number;
  unitPrice: number;
}

export interface ErpPo {
  id: string;
  number: string;
  vendorName: string;
  status: string;
  receivingStatus?: string;
  items: ErpPoItem[];
}

export interface ErpWarehouse {
  id: string;
  name: string;
}

export const asList = (d: any): any[] =>
  Array.isArray(d)
    ? d
    : Array.isArray(d?.items)
      ? d.items
      : Array.isArray(d?.data)
        ? d.data
        : Array.isArray(d?.rows)
          ? d.rows
          : [];

function mapPo(raw: any): ErpPo {
  const rawItems: any[] =
    raw.items || raw.po_items || raw.purchase_order_items || [];
  return {
    id: String(raw.id),
    number:
      raw.po_number || raw.number || raw.code || String(raw.id).slice(0, 8),
    vendorName: raw.vendor?.name || raw.vendor_name || "-",
    status: String(raw.status || ""),
    receivingStatus: raw.receiving_status,
    items: rawItems.map((it: any) => {
      const ordered = Number(it.quantity ?? it.qty ?? it.ordered_qty ?? 0);
      const received = Number(
        it.received_quantity ?? it.received_qty ?? it.qty_received ?? 0,
      );
      return {
        id: String(it.id),
        name:
          it.item?.name || it.item_name || it.name || it.description || "Item",
        orderedQty: ordered,
        receivedQty: received,
        remainingQty: Math.max(0, ordered - received),
        unitPrice: Number(it.unit_price ?? it.price ?? 0),
      };
    }),
  };
}

export class IncomingStockApiService {
  static getContext() {
    const claims = decodeJwt(
      localStorage.getItem("eal_erp_token") ||
        localStorage.getItem("eal_sso_token"),
    );
    const userId =
      (typeof claims.sub === "string" && claims.sub.trim()
        ? claims.sub.trim()
        : undefined) ||
      (typeof claims.user_id === "string" && claims.user_id.trim()
        ? claims.user_id.trim()
        : undefined);
    return {
      userId,
      companyId: readCompanyIdFromSession(),
      outletId:
        (claims.outlet_id as string | undefined) ||
        sqliteDB.getSettings()?.activeBranchId,
    };
  }

  private static requireCompanyScope():
    | { ok: true; companyId: string }
    | { ok: false; message: string } {
    const companyId = this.getContext().companyId;
    if (!companyId || !isUuid(companyId)) {
      return {
        ok: false,
        message:
          "Company belum terdeteksi. Login ulang, pilih outlet, atau set VITE_COMPANY_ID di env terminal.",
      };
    }
    return { ok: true, companyId };
  }

  static async listPurchaseOrders() {
    const scope = this.requireCompanyScope();
    if (!scope.ok)
      return {
        ok: false,
        message: (scope as { ok: false; message: string }).message,
        pos: [] as ErpPo[],
      };
    const q = new URLSearchParams({
      page: "1",
      limit: "100",
      receiving_status: "not_received,partially_received,on_draft_gr",
      status: "approved,sent,on_gr",
    });
    q.set("company_id", scope.companyId);
    let r = await erpFetch(`${ERP_API_PATHS.purchaseOrders.list}?${q}`);
    let pos = asList(r.data).map(mapPo).filter(isPoEligibleForGoodsReceipt);
    if (r.ok && pos.length === 0) {
      const relaxed = new URLSearchParams({
        page: "1",
        limit: "100",
        receiving_status: "not_received,partially_received,on_draft_gr",
      });
      relaxed.set("company_id", scope.companyId);
      r = await erpFetch(`${ERP_API_PATHS.purchaseOrders.list}?${relaxed}`);
      pos = asList(r.data).map(mapPo).filter(isPoEligibleForGoodsReceipt);
    }
    return { ok: r.ok, message: r.message, pos };
  }

  static async getPurchaseOrder(id: string) {
    const r = await erpFetch(ERP_API_PATHS.purchaseOrders.byId(id));
    return {
      ok: r.ok,
      message: r.message,
      po: r.ok && r.data ? mapPo(r.data) : null,
    };
  }

  static async listWarehouses() {
    const scope = this.requireCompanyScope();
    if (!scope.ok)
      return {
        ok: false,
        message: (scope as { ok: false; message: string }).message,
        warehouses: [] as ErpWarehouse[],
      };
    const q = new URLSearchParams({ limit: "100", page: "1" });
    q.set("company_id", scope.companyId);
    const r = await erpFetch(`${ERP_API_PATHS.inventory.warehouses}?${q}`);
    const list: ErpWarehouse[] = asList(r.data).map((w: any) => ({
      id: String(w.id),
      name: w.name || w.code || String(w.id),
    }));
    return { ok: r.ok, message: r.message, warehouses: list };
  }

  /** POST /goods-receipts (draft) lalu POST /goods-receipts/:id/post (commit stok) */
  static async receiveGoods(params: {
    poId: string;
    warehouseId: string;
    deliveryNote?: string;
    note?: string;
    items: { poItemId: string; quantity: number }[];
    postNow?: boolean;
  }) {
    const ctx = this.getContext();
    const scope = this.requireCompanyScope();
    if (!scope.ok)
      return {
        ok: false,
        message: (scope as { ok: false; message: string }).message,
      };
    if (!ctx.userId || !isUuid(ctx.userId)) {
      return {
        ok: false,
        message: "User ERP tidak ditemukan di token. Login PIN ulang.",
      };
    }
    if (!isUuid(params.poId) || !isUuid(params.warehouseId)) {
      return {
        ok: false,
        message: "PO atau gudang tidak valid (harus UUID ERP).",
      };
    }
    const items = params.items
      .filter((i) => i.quantity > 0)
      .map((i) => ({
        po_item_id: i.poItemId,
        quantity: i.quantity,
        stock_type: "stock" as const,
      }));
    if (items.length === 0)
      return { ok: false, message: "Isi qty diterima minimal satu item." };

    const created = await erpFetch(ERP_API_PATHS.goodsReceipts.create, {
      method: "POST",
      body: JSON.stringify({
        company_id: scope.companyId,
        po_id: params.poId,
        received_by: ctx.userId,
        warehouse_id: params.warehouseId,
        delivery_note_number: params.deliveryNote || undefined,
        received_date: new Date().toISOString(),
        note: params.note || "Penerimaan barang dari POS Retail",
        items,
      }),
    });
    if (!created.ok)
      return { ok: false, message: `Buat GR gagal: ${created.message}` };
    const grId = extractEntityId(created.data);
    if (params.postNow === false || !grId)
      return { ok: true, message: "GR draft dibuat di ERP.", grId };

    const posted = await erpFetch(ERP_API_PATHS.goodsReceipts.post(grId), {
      method: "POST",
    });
    return posted.ok
      ? { ok: true, message: "GR berhasil di-post. Stok ERP bertambah.", grId }
      : {
          ok: false,
          message: `GR draft dibuat, tetapi posting gagal: ${posted.message}`,
          grId,
        };
  }

  /** POST /inventory-warehouse/stock-transfer lalu /send */
  static async transferStock(params: {
    sourceWarehouseId: string;
    destinationWarehouseId: string;
    notes?: string;
    items: { itemId: string; qty: number }[];
    /** Mart POS: selesaikan receive di gudang tujuan (satu tombol). */
    completeReceive?: boolean;
  }) {
    const scope = this.requireCompanyScope();
    if (!scope.ok)
      return {
        ok: false,
        message: (scope as { ok: false; message: string }).message,
      };
    if (params.sourceWarehouseId === params.destinationWarehouseId) {
      return { ok: false, message: "Gudang asal dan tujuan tidak boleh sama." };
    }
    const lineItems = params.items.filter((i) => i.qty > 0 && isUuid(i.itemId));
    if (lineItems.length === 0) {
      return {
        ok: false,
        message: "Pilih produk dengan ID ERP (UUID) dan qty > 0.",
      };
    }

    const created = await erpFetch(ERP_API_PATHS.inventory.stockTransfer, {
      method: "POST",
      body: JSON.stringify({
        company_id: scope.companyId,
        source_warehouse_id: params.sourceWarehouseId,
        destination_warehouse_id: params.destinationWarehouseId,
        notes: params.notes,
        items: lineItems.map((i) => ({
          item_id: i.itemId,
          transfer_qty: i.qty,
        })),
      }),
    });
    if (!created.ok)
      return { ok: false, message: `Buat transfer gagal: ${created.message}` };
    const id = extractEntityId(created.data);
    if (!id) return { ok: true, message: "Transfer draft dibuat di ERP." };

    const sent = await erpFetch(ERP_API_PATHS.inventory.stockTransferSend(id), {
      method: "PUT",
    });
    if (!sent.ok) {
      return {
        ok: false,
        message: `Draft transfer dibuat, kirim gagal: ${sent.message}`,
        transferId: id,
      };
    }

    const complete = params.completeReceive !== false;
    if (!complete) {
      return {
        ok: true,
        message: "Transfer IN_TRANSIT — terima manual di gudang tujuan.",
        transferId: id,
      };
    }

    const received = await erpFetch(
      ERP_API_PATHS.inventory.stockTransferReceive(id),
      { method: "PUT" },
    );
    return received.ok
      ? {
          ok: true,
          message:
            "Transfer selesai (kirim + terima). Stok gudang tujuan bertambah.",
          transferId: id,
        }
      : {
          ok: false,
          message: `Transfer terkirim (IN_TRANSIT) tetapi receive gagal: ${received.message}. Terima manual di ERP.`,
          transferId: id,
        };
  }

  /** POST /inventory-warehouse/stock/adjustment-request (perlu approval manager) */
  static async requestAdjustment(params: {
    itemId: string;
    warehouseId: string;
    type: "MANUAL" | "STOCK_OPNAME" | "WASTE";
    qty: number;
    reason: string;
  }) {
    const ctx = this.getContext();
    const body: Record<string, any> = {
      company_id: ctx.companyId,
      item_id: params.itemId,
      warehouse_id: params.warehouseId,
      type: params.type,
      reason: params.reason,
    };
    if (params.type === "STOCK_OPNAME") body.physical_qty = params.qty;
    else
      body.adjustment_qty =
        params.type === "WASTE" ? -Math.abs(params.qty) : params.qty;
    const r = await erpFetch(ERP_API_PATHS.inventory.adjustmentRequest, {
      method: "POST",
      body: JSON.stringify(body),
    });
    return {
      ok: r.ok,
      message: r.ok
        ? "Pengajuan adjustment terkirim, menunggu approval manager."
        : `Gagal: ${r.message}`,
    };
  }
}
