export interface PosSalesListMeta {
  currentPage?: number;
  lastPage?: number;
  total?: number;
  page?: number;
  limit?: number;
}

export interface PosSalesListRow {
  sale: Record<string, unknown> & {
    id?: string;
    trx_code?: string;
    outlet_id?: string;
    cashier_shift_id?: string;
  };
  items?: unknown[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

/** Normalisasi envelope `GET /pos-sales` (Nest transform + meta). */
export function normalizePosSalesListResponse(payload: unknown): {
  rows: PosSalesListRow[];
  meta?: PosSalesListMeta;
} {
  if (!isRecord(payload)) {
    return { rows: [] };
  }

  let raw: unknown = payload.data;
  let meta: PosSalesListMeta | undefined = isRecord(payload.meta)
    ? (payload.meta as PosSalesListMeta)
    : undefined;

  if (isRecord(raw) && Array.isArray(raw.data)) {
    meta = isRecord(raw.meta) ? (raw.meta as PosSalesListMeta) : meta;
    raw = raw.data;
  }

  if (!Array.isArray(raw)) {
    return { rows: [], meta };
  }

  const rows: PosSalesListRow[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (isRecord(item.sale)) {
      rows.push({
        sale: item.sale as PosSalesListRow['sale'],
        items: Array.isArray(item.items) ? item.items : undefined,
      });
      continue;
    }
    rows.push({ sale: item as PosSalesListRow['sale'] });
  }

  return {
    rows: rows.filter(r => Boolean(r.sale?.id || r.sale?.trx_code)),
    meta,
  };
}
