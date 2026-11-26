/**
 * Types for Offline-First Product Sync & Transaction Sync
 */

export type OutboxEventStatus =
  | 'PENDING'
  | 'IN_FLIGHT'
  | 'RETRY_WAIT'
  | 'SYNCED'
  | 'NEEDS_REVIEW';

export interface TransactionOutboxItem {
  id: string; // Unique Outbox Event ID (UUID)
  saleId: string; // References local Sale.id (e.g. SALE-1740000000000)
  trxCode: string; // Invoice number or unique transaction code (e.g. INV-2026-0001)
  idempotencyKey: string; // Stable UUID for ERP server-side idempotency
  payload: {
    trx_code: string;
    payment_method_id: string;
    amount_paid: number;
    ref_code: string;
    customer_name?: string;
    notes?: string;
    nfc_code?: string;
    enrypted_key?: string;
    edc_approval_code?: string;
    edc_rrn?: string;
    edc_card_no?: string;
    edc_terminal_id?: string;
    edc_batch_number?: string;
    edc_bank?: string;
    items_snapshot: Array<{
      product_id: string;
      product_name: string;
      barcode?: string;
      quantity: number;
      unit_price: number;
      total_price: number;
    }>;
  };
  status: OutboxEventStatus;
  attemptCount: number;
  nextRetryAt: string | null; // ISO string
  createdAt: string; // ISO string
  syncedAt: string | null; // ISO string
  lastError: string | null;
  serverReference: string | null;
}

export interface ProductSyncMeta {
  lastSyncAt: string | null;
  totalProducts: number;
  status: 'idle' | 'syncing' | 'error';
  lastError: string | null;
  pageCursor?: number;
}

export interface SyncStats {
  pendingCount: number;
  inFlightCount: number;
  retryWaitCount: number;
  syncedCount: number;
  needsReviewCount: number;
  lastSuccessfulSyncAt: string | null;
}
