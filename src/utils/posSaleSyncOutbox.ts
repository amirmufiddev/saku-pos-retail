import type { Sale } from '../types';
import { sqliteDB } from '../db/sqliteStorage';
import { existingErpTrxFromOutboxFields } from './localTrxCode.util';
import { isUuid } from '../services/posBillingApi.service';
import { DEFAULT_CUSTOMER_NAME } from '../constants/customer';

export type PosSaleSyncPaymentMode = Sale['paymentMode'];

export interface PosSaleSyncOutboxEntry {
  localSaleId: string;
  enqueuedAt: string;
  outletId?: string;
  customerName: string;
  customerPhone?: string;
  items: { product_id: string; quantity: number }[];
  paymentMode: PosSaleSyncPaymentMode;
  paymentMethodId?: string;
  amountPaid: number;
  discountAmount: number;
  taxPercent: number;
  notes?: string;
  promotionId?: string | null;
  promoCode?: string | null;
  /** Sudah ada unpaid sale di ERP — cukup payment-by-trx */
  existingErpTrxCode?: string;
  edcApprovalCode?: string;
  edcRrn?: string;
  edcMaskedCard?: string;
  sendEdcInquiryCallback?: boolean;
  edcTerminalId?: string;
  wristbandNfcCode?: string;
  wristbandEncryptedKey?: string;
  wristbandCoinAmount?: number;
  wristbandCustomerId?: string;
}

const POS_SALE_SYNC_META_KEY = 'grocery_pos_pos_sale_sync_meta_v1';

type MetaMap = Record<string, PosSaleSyncOutboxEntry>;

function loadMetaMap(): MetaMap {
  try {
    const raw = localStorage.getItem(POS_SALE_SYNC_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as MetaMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveMetaMap(map: MetaMap): void {
  try {
    localStorage.setItem(POS_SALE_SYNC_META_KEY, JSON.stringify(map));
  } catch {
    // quota / private mode — sync tetap bisa dari outbox canonical + checkout langsung
  }
}

function resolveExistingErpTrxFromOutbox(item: {
  trxCode: string;
  serverReference: string | null;
  payload: { trx_code?: string };
}): string | undefined {
  return existingErpTrxFromOutboxFields({
    trxCode: item.trxCode,
    serverReference: item.serverReference,
    payloadTrxCode: item.payload.trx_code,
  });
}

export function upsertPosSaleSyncOutbox(entry: PosSaleSyncOutboxEntry): void {
  const map = loadMetaMap();
  map[entry.localSaleId.trim()] = {
    ...entry,
    enqueuedAt: entry.enqueuedAt || new Date().toISOString(),
  };
  saveMetaMap(map);

  sqliteDB.patchOutboxForPosSaleSync(entry);
}

export function dequeuePosSaleSync(localSaleId: string): void {
  const id = localSaleId.trim();
  const map = loadMetaMap();
  if (map[id]) {
    delete map[id];
    saveMetaMap(map);
  }

  const outboxItem = sqliteDB.getOutboxItemBySaleId(id);
  if (outboxItem && outboxItem.status !== 'SYNCED') {
    void sqliteDB.markOutboxSynced(outboxItem.id, outboxItem.serverReference || outboxItem.trxCode);
  }
}

export function listPosSaleSyncOutbox(): PosSaleSyncOutboxEntry[] {
  const meta = loadMetaMap();
  const pending = sqliteDB.getPendingOutboxItems(50);

  return pending.map(item => {
    const stored = meta[item.saleId];
    if (stored) {
      return {
        ...stored,
        localSaleId: item.saleId,
        existingErpTrxCode:
          stored.existingErpTrxCode?.trim() ||
          resolveExistingErpTrxFromOutbox(item),
      };
    }

    const sale = sqliteDB.getSales().find(s => s.id === item.saleId);
    const pm = item.payload.payment_method_id?.trim() || '';
    let paymentMode: PosSaleSyncPaymentMode = 'Cash';
    if (pm === 'wristband' || item.payload.nfc_code) paymentMode = 'Wristband';
    else if (pm === 'qris' || pm === 'edc') paymentMode = 'QRIS';

    return {
      localSaleId: item.saleId,
      enqueuedAt: item.createdAt,
      customerName: item.payload.customer_name || DEFAULT_CUSTOMER_NAME,
      items: (item.payload.items_snapshot || []).map(i => ({
        product_id: i.product_id,
        quantity: i.quantity,
      })),
      paymentMode,
      paymentMethodId: isUuid(pm) ? pm : undefined,
      amountPaid: sale?.totalAmount ?? item.payload.amount_paid,
      discountAmount: 0,
      taxPercent: 0,
      notes: item.payload.notes,
      existingErpTrxCode: resolveExistingErpTrxFromOutbox(item),
      edcApprovalCode: item.payload.edc_approval_code,
      edcRrn: item.payload.edc_rrn,
      edcMaskedCard: item.payload.edc_card_no,
      wristbandNfcCode: item.payload.nfc_code,
      wristbandEncryptedKey: item.payload.enrypted_key,
    };
  });
}

export function retainPosSaleSyncOutboxForLocalSaleIds(allowedLocalSaleIds: Set<string>): void {
  const map = loadMetaMap();
  let changed = false;
  for (const key of Object.keys(map)) {
    if (!allowedLocalSaleIds.has(key)) {
      delete map[key];
      changed = true;
    }
  }
  if (changed) {
    saveMetaMap(map);
  }
}
