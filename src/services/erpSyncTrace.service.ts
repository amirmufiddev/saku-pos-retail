/**
 * Jejak sinkron lokal → ERP (local-first: simpan SQLite dulu, push terlacak di audit log).
 */

import { sqliteDB } from '../db/sqliteStorage';

export type ErpSyncEntity =
  | 'product'
  | 'sale'
  | 'stock'
  | 'customer'
  | 'vendor'
  | 'purchase_order'
  | 'shift'
  | 'catalog';

export type ErpSyncOperation = 'create' | 'update' | 'delete' | 'push' | 'pull' | 'payment';

export type ErpSyncTraceStatus = 'queued' | 'started' | 'success' | 'failed' | 'skipped';

export const ERP_SYNC_AUDIT_ACTION = 'ERP Sync';

export interface ErpSyncTracePayload {
  entity: ErpSyncEntity;
  operation: ErpSyncOperation;
  localId: string;
  status: ErpSyncTraceStatus;
  message: string;
  erpRef?: string;
}

export function traceErpSync(payload: ErpSyncTracePayload): void {
  const details = JSON.stringify({
    entity: payload.entity,
    operation: payload.operation,
    localId: payload.localId,
    status: payload.status,
    erpRef: payload.erpRef ?? null,
    message: payload.message,
    at: new Date().toISOString(),
  });

  const user = sqliteDB.getCurrentUser()?.name || 'System';
  sqliteDB.addAuditLog(user, ERP_SYNC_AUDIT_ACTION, details);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('erp_sync_traced', { detail: payload }));
  }
}

export function formatErpSyncAuditDetails(details: string): string {
  try {
    const parsed = JSON.parse(details) as {
      entity?: string;
      operation?: string;
      status?: string;
      message?: string;
      erpRef?: string | null;
      localId?: string;
    };
    const parts = [
      parsed.entity && parsed.operation
        ? `${parsed.entity}.${parsed.operation}`
        : null,
      parsed.status,
      parsed.message,
      parsed.erpRef ? `ref=${parsed.erpRef}` : null,
      parsed.localId ? `id=${parsed.localId}` : null,
    ].filter(Boolean);
    return parts.join(' · ') || details;
  } catch {
    return details;
  }
}
