/**
 * Kebijakan en-retail-pos: local-first + sync on change.
 *
 * - UI & checkout: baca/tulis SQLite (localStorage) dulu; ERP hanya melengkapi / konfirmasi.
 * - Setelah create/update/delete lokal: enqueue + flush sync ke ERP segera (outbox worker).
 * - Jejak: ErpSyncTraceService → Audit Log aksi "ERP Sync".
 */

export const LOCAL_FIRST_POLICY = {
  readPriority: 'local' as const,
  writeOrder: ['sqlite', 'erp_push'] as const,
  syncOnEvents: ['products_updated', 'sales_updated', 'outlet_changed'] as const,
  auditAction: 'ERP Sync',
};
