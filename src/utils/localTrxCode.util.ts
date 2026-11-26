import { Sale } from '../types';
import { sqliteDB } from '../db/sqliteStorage';

/** Format resmi ERP: `{trx_prefix}-{YYMMDD}-{000001}` contoh EMP01-261018-000009 */
export const ERP_TRX_CODE_PATTERN = /^[A-Z0-9]+-\d{6}-\d{6}$/i;

export function isErpStyleTrxCode(value: string): boolean {
  return ERP_TRX_CODE_PATTERN.test(value.trim());
}

/** Format lama sebelum selaras ERP (INV-2026-0001, EMART-2026-0001, EM-…). */
export function isLegacyLocalInvoiceNumber(value: string): boolean {
  const t = value.trim();
  if (!t) return true;
  if (t.startsWith('INV-')) return true;
  if (/^EM-\d+/i.test(t)) return true;
  if (/^[A-Z0-9]+-\d{4}-\d{4}$/i.test(t)) return true;
  return false;
}

export function resolveOutletTrxPrefix(settingsInvoicePrefix?: string): string {
  const fromSettings =
    settingsInvoicePrefix?.trim() || sqliteDB.getSettings()?.invoicePrefix?.trim();
  if (fromSettings && fromSettings !== 'INV') {
    return fromSettings;
  }

  const fromEnv =
    typeof import.meta !== 'undefined' ? import.meta.env?.VITE_OUTLET_TRX_PREFIX?.trim() : '';
  if (fromEnv) {
    return fromEnv.toUpperCase();
  }

  try {
    const raw = localStorage.getItem('eal_selected_outlet');
    if (raw) {
      const outlet = JSON.parse(raw) as { trx_prefix?: string; raw?: { trx_prefix?: string } };
      const prefix = outlet.trx_prefix || outlet.raw?.trx_prefix;
      if (prefix?.trim()) {
        return prefix.trim().toUpperCase();
      }
    }
  } catch {
    /* ignore */
  }

  return 'EMP01';
}

export function formatLocalTrxCode(date: Date, sequence: number, trxPrefix?: string): string {
  const prefix = (trxPrefix || resolveOutletTrxPrefix()).trim();
  const yy = date.getFullYear().toString().slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const seq = String(Math.max(1, sequence)).padStart(6, '0');
  return `${prefix}-${yy}${mm}${dd}-${seq}`;
}

export function dayPrefixForDate(date: Date, trxPrefix: string): string {
  const yy = date.getFullYear().toString().slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${trxPrefix.trim()}-${yy}${mm}${dd}-`;
}

export function maxSeqFromSalesForDayPrefix(sales: Sale[], dayPrefix: string): number {
  const dayPrefixUpper = dayPrefix.toUpperCase();
  let maxSeq = 0;
  for (const sale of sales) {
    const inv = (sale.invoiceNumber || '').trim();
    if (!inv.toUpperCase().startsWith(dayPrefixUpper)) continue;
    const tail = inv.slice(-6);
    const seq = parseInt(tail, 10);
    if (!Number.isNaN(seq)) {
      maxSeq = Math.max(maxSeq, seq);
    }
  }
  return maxSeq;
}

/** Nomor trx berikutnya (format ERP) dari daftar sale + urutan tertinggi opsional (mis. native SQLite). */
export function computeNextLocalTrxCode(
  sales: Sale[],
  trxPrefix: string,
  date: Date = new Date(),
  persistedMaxSeq = 0,
): string {
  const dayPrefix = dayPrefixForDate(date, trxPrefix);
  const maxSeq = Math.max(maxSeqFromSalesForDayPrefix(sales, dayPrefix), persistedMaxSeq);
  return formatLocalTrxCode(date, maxSeq + 1, trxPrefix);
}

export function nextLocalTrxCode(existingSales?: Sale[]): string {
  const now = new Date();
  const trxPrefix = resolveOutletTrxPrefix();
  const sales = existingSales ?? sqliteDB.getSales();
  return computeNextLocalTrxCode(sales, trxPrefix, now);
}

/**
 * Hanya `serverReference` yang dikembalikan ERP setelah create.
 * `trxCode` / `payload.trx_code` adalah faktur lokal; formatnya sama dengan ERP
 * tetapi header belum tentu ada di server.
 */
export function existingErpTrxFromOutboxFields(item: {
  trxCode?: string | null;
  serverReference?: string | null;
  payloadTrxCode?: string | null;
}): string | undefined {
  const serverRef = (item.serverReference || '').trim();
  if (!serverRef || isLegacyLocalInvoiceNumber(serverRef) || !isErpStyleTrxCode(serverRef)) {
    return undefined;
  }
  return serverRef;
}

/** Snapshot kosong (404) berarti header belum ada: jangan kirim payment-by-trx. */
export function trxAfterSaleLookup(
  assumedTrx: string | undefined | null,
  snapshotTrx: string | undefined | null,
): string {
  const found = (snapshotTrx || '').trim();
  if (found) return found;
  return '';
}
