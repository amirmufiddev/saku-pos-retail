/**
 * Sinkron penjualan lokal → eal-erp (create unpaid + payment-by-trx).
 * Dipanggil setelah recordSale; gagal ERP tidak menghapus data lokal.
 */

import { sqliteDB } from "../db/sqliteStorage";
import { PosBillingApiService } from "./posBillingApi.service";
import { appLogger } from "../libs/appLogger";
import { DEFAULT_CUSTOMER_NAME } from "../constants/customer";
import {
  dequeuePosSaleSync,
  listPosSaleSyncOutbox,
  PosSaleSyncOutboxEntry,
  upsertPosSaleSyncOutbox,
} from "../utils/posSaleSyncOutbox";
import { getStoredErpBearerToken } from "./erpHttpClient";
import { resolveStoreCoinPaymentMethodId } from "./storeCoinApi.service";
import { traceErpSync } from "./erpSyncTrace.service";
import {
  buildErpSaleLineItemsForSync,
  mapPosSaleSyncErrorMessage,
} from "../utils/posSaleSyncItems.util";
import {
  isErpStyleTrxCode,
  isLegacyLocalInvoiceNumber,
  trxAfterSaleLookup,
} from "../utils/localTrxCode.util";
import {
  isAlreadyPaidSyncError,
  isErpSaleAlreadyPaid,
  resolveAmountPaidForErpPayment,
  type ErpSaleSyncSnapshot,
} from "../utils/posSaleErpSyncPayment.util";
import type { Sale } from "../types";
import { SalesHistoryApiService } from "./salesHistoryApi.service";
import { resolveErpPaymentMethodId } from "../utils/erpPaymentMethod.util";
import { isUuid } from "./posBillingApi.service";

const LOG = "PosSaleErpSync";
const posSaleSyncInFlight = new Set<string>();

function canReuseInvoiceAsErpTrx(sale: {
  invoiceNumber: string;
  erpSyncStatus?: string;
}): boolean {
  if (sale.erpSyncStatus !== "synced") {
    return false;
  }
  const inv = sale.invoiceNumber.trim();
  return isErpStyleTrxCode(inv) && !isLegacyLocalInvoiceNumber(inv);
}

/**
 * Trx ERP yang sudah pernah dibuat — jangan POST /pos-sales lagi saat retry payment.
 * Hanya dari outbox: nomor faktur lokal memakai format PREFIX-YYMMDD-… yang sama dengan ERP
 * tapi header belum ada di server sampai create sukses (payment-by-trx dengan nomor lokal → 404).
 */
function resolveErpTrxForSync(entry: PosSaleSyncOutboxEntry): string {
  return entry.existingErpTrxCode?.trim() || "";
}

function persistOutboxTrx(
  entry: PosSaleSyncOutboxEntry,
  trxCode: string,
): void {
  const trx = trxCode.trim();
  if (!trx) return;
  upsertPosSaleSyncOutbox({
    ...entry,
    existingErpTrxCode: trx,
    enqueuedAt: new Date().toISOString(),
  });
}

async function fetchErpSaleSnapshot(
  trxCode: string,
): Promise<ErpSaleSyncSnapshot | null> {
  const primary = await PosBillingApiService.fetchPosSaleByTrxCode(trxCode);
  if (primary) return primary;
  const alt = trxCode.trim();
  if (alt !== trxCode) {
    return PosBillingApiService.fetchPosSaleByTrxCode(alt);
  }
  return null;
}

async function finalizeLocalSaleSync(
  sale: Sale,
  entry: PosSaleSyncOutboxEntry,
  trx: string,
  message: string,
): Promise<{ ok: boolean; trxCode: string; message: string }> {
  const outboxItem = sqliteDB.getOutboxItemBySaleId(entry.localSaleId);
  sqliteDB.updateSaleErpSync(sale.id, {
    invoiceNumber: trx,
    erpSyncStatus: "synced",
    erpSyncError: null,
  });
  if (outboxItem) {
    await sqliteDB.markOutboxSynced(outboxItem.id, trx);
  }
  dequeuePosSaleSync(entry.localSaleId);
  traceErpSync({
    entity: "sale",
    operation: "payment",
    localId: entry.localSaleId,
    status: "success",
    message,
    erpRef: trx,
  });
  await SalesHistoryApiService.ensureLocalSaleItemsFromErp(trx);
  return { ok: true, trxCode: trx, message };
}

async function reconcileIfAlreadyPaidOnErp(
  sale: Sale,
  entry: PosSaleSyncOutboxEntry,
  trxCode: string,
): Promise<{ ok: boolean; trxCode?: string; message: string } | null> {
  const snapshot = await fetchErpSaleSnapshot(trxCode);
  if (!isErpSaleAlreadyPaid(snapshot)) {
    return null;
  }
  const trx = snapshot!.trx_code || trxCode;
  persistOutboxTrx(entry, trx);
  return finalizeLocalSaleSync(
    sale,
    entry,
    trx,
    "Penjualan sudah lunas di ERP — status lokal diselaraskan.",
  );
}

async function runEntry(
  entry: PosSaleSyncOutboxEntry,
): Promise<{ ok: boolean; trxCode?: string; message: string }> {
  const flightKey = entry.localSaleId.trim();
  if (posSaleSyncInFlight.has(flightKey)) {
    return { ok: true, message: "Sinkron penjualan sudah berjalan." };
  }
  posSaleSyncInFlight.add(flightKey);

  try {
    return await runEntryInner(entry);
  } finally {
    posSaleSyncInFlight.delete(flightKey);
  }
}

async function runEntryInner(
  entry: PosSaleSyncOutboxEntry,
): Promise<{ ok: boolean; trxCode?: string; message: string }> {
  traceErpSync({
    entity: "sale",
    operation: "push",
    localId: entry.localSaleId,
    status: "started",
    message: "Memulai push penjualan ke ERP",
  });

  if (!getStoredErpBearerToken()) {
    traceErpSync({
      entity: "sale",
      operation: "push",
      localId: entry.localSaleId,
      status: "skipped",
      message: "Belum login ERP — sync ditunda",
    });
    return { ok: false, message: "Belum login ERP — sync ditunda." };
  }

  const sale = sqliteDB.getSales().find((s) => s.id === entry.localSaleId);
  if (!sale) {
    dequeuePosSaleSync(entry.localSaleId);
    return { ok: false, message: "Sale lokal tidak ditemukan." };
  }

  if (canReuseInvoiceAsErpTrx(sale)) {
    dequeuePosSaleSync(entry.localSaleId);
    void SalesHistoryApiService.ensureLocalSaleItemsFromErp(sale.invoiceNumber);
    return {
      ok: true,
      trxCode: sale.invoiceNumber,
      message: "Sudah tersinkron.",
    };
  }

  let trx = resolveErpTrxForSync(entry);
  const localInv = sale.invoiceNumber?.trim() || "";

  try {
    if (
      !trx &&
      localInv &&
      isErpStyleTrxCode(localInv) &&
      !isLegacyLocalInvoiceNumber(localInv)
    ) {
      const snap = await fetchErpSaleSnapshot(localInv);
      trx = trxAfterSaleLookup(localInv, snap?.trx_code);
      if (trx) persistOutboxTrx(entry, trx);
    }

    if (trx) {
      const assumed = await fetchErpSaleSnapshot(trx);
      trx = trxAfterSaleLookup(trx, assumed?.trx_code);
    }

    if (!trx) {
      if (sale.erpSyncStatus === "synced") {
        dequeuePosSaleSync(entry.localSaleId);
        return {
          ok: true,
          trxCode: sale.invoiceNumber,
          message: "Sudah tersinkron.",
        };
      }
      const erpItems = await buildErpSaleLineItemsForSync(entry);
      const requestedTrxCode =
        isErpStyleTrxCode(localInv) && !isLegacyLocalInvoiceNumber(localInv)
          ? localInv
          : null;

      const created = await PosBillingApiService.createPosSale({
        items: erpItems,
        status: "unpaid",
        outlet_id: entry.outletId,
        customer_name: entry.customerName || DEFAULT_CUSTOMER_NAME,
        customer_id: entry.wristbandCustomerId?.trim() || null,
        notes: entry.notes || "en-retail-pos local-first sync",
        promotion_id: entry.promotionId,
        promo_code: entry.promoCode,
        discount_amount: entry.discountAmount || null,
        trx_code: requestedTrxCode,
      });
      trx = created.trx_code;
      sqliteDB.updateSaleErpSync(sale.id, {
        invoiceNumber: trx,
        erpSyncStatus: "pending",
        erpSyncError: null,
      });
      persistOutboxTrx(entry, trx);
    }

    const paidOnErp = await reconcileIfAlreadyPaidOnErp(sale, entry, trx);
    if (paidOnErp) {
      return paidOnErp;
    }

    const erpBeforePay = await fetchErpSaleSnapshot(trx);
    if (erpBeforePay?.trx_code) {
      trx = erpBeforePay.trx_code;
      persistOutboxTrx(entry, trx);
    }
    if (isErpSaleAlreadyPaid(erpBeforePay)) {
      return finalizeLocalSaleSync(
        sale,
        entry,
        trx,
        "Penjualan sudah lunas di ERP — status lokal diselaraskan.",
      );
    }

    const isWristband =
      entry.paymentMode === "Wristband" &&
      Boolean(
        entry.wristbandNfcCode?.trim() && entry.wristbandEncryptedKey?.trim(),
      );

    let paymentMethodId =
      entry.paymentMethodId && isUuid(entry.paymentMethodId)
        ? entry.paymentMethodId
        : isWristband
          ? resolveStoreCoinPaymentMethodId()
          : undefined;

    if (!paymentMethodId && entry.paymentMode !== "Wristband") {
      try {
        if (
          entry.paymentMode === "QRIS" ||
          entry.paymentMode === "UPI" ||
          entry.paymentMode === "Card" ||
          entry.paymentMode === "Credit" ||
          entry.paymentMode === "Cash"
        ) {
          const { methods } = await PosBillingApiService.fetchPaymentMethods(
            entry.outletId,
          );
          const modeToResolve =
            entry.paymentMode === "UPI" ? "QRIS" : entry.paymentMode;
          paymentMethodId = resolveErpPaymentMethodId(
            methods,
            modeToResolve,
            null,
          );
          upsertPosSaleSyncOutbox({ ...entry, paymentMethodId });
        } else {
          paymentMethodId = undefined;
        }
      } catch {
        paymentMethodId = undefined;
      }
    }

    if (!paymentMethodId) {
      // Sale sudah dibuat 'unpaid' di ERP (atau sudah ada trx dari percobaan sebelumnya),
      // tapi tanpa payment_method_id valid kita TIDAK BOLEH menandai sync sebagai berhasil —
      // kalau tidak, sale ini akan selamanya 'unpaid' di ERP tapi dianggap tuntas secara lokal
      // dan hilang dari laporan manapun yang memfilter status 'paid'.
      const message =
        "Payment method ID tidak tersedia — penjualan belum ditandai lunas di ERP, akan dicoba lagi.";
      appLogger.warn(LOG, message);
      traceErpSync({
        entity: "sale",
        operation: "payment",
        localId: entry.localSaleId,
        status: "failed",
        message,
        erpRef: trx,
      });
      sqliteDB.updateSaleErpSync(sale.id, {
        invoiceNumber: trx,
        erpSyncStatus: "failed",
        erpSyncError: message,
      });
      persistOutboxTrx(entry, trx);
      return { ok: false, trxCode: trx, message };
    }

    const erpTotalAmount =
      erpBeforePay && erpBeforePay.total_amount > 0
        ? erpBeforePay.total_amount
        : Math.max(
            0,
            Math.round(Number(sale.totalAmount ?? entry.amountPaid) || 0),
          );

    const amountPaid = resolveAmountPaidForErpPayment(
      entry,
      sale,
      erpTotalAmount,
    );

    const outboxItem = sqliteDB.getOutboxItemBySaleId(entry.localSaleId);
    const durableIdempotencyKey =
      outboxItem?.idempotencyKey || `idemp-${entry.localSaleId}`;

    const manualRef = entry.edcApprovalCode?.trim() || "";
    const payResult = await PosBillingApiService.paySaleByTrx({
      trx_code: trx,
      payment_method_id: paymentMethodId,
      amount_paid: amountPaid,
      idempotency_key: durableIdempotencyKey,
      ref_code: manualRef || trx,
      nfc_code: isWristband ? entry.wristbandNfcCode?.trim() : null,
      enrypted_key: isWristband ? entry.wristbandEncryptedKey?.trim() : null,
      edc_approval_code: entry.edcApprovalCode || null,
      edc_rrn: entry.edcRrn || null,
      edc_masked_card: entry.edcMaskedCard || null,
    });

    const serverTotal = payResult?.sale?.total_amount;
    if (serverTotal !== undefined) {
      const erpTotal = Number(serverTotal);
      if (
        Number.isFinite(erpTotal) &&
        erpTotal > 0 &&
        amountPaid + 0.01 < erpTotal
      ) {
        const mismatchMsg = `CRITICAL_RECONCILIATION_MISMATCH: Pembayaran (${amountPaid}) lebih kecil dari total ERP (${erpTotal}).`;
        if (outboxItem) {
          await sqliteDB.markOutboxNeedsReview(outboxItem.id, mismatchMsg);
        }
        throw new Error(mismatchMsg);
      }
    }

    if (entry.sendEdcInquiryCallback && entry.edcApprovalCode) {
      await PosBillingApiService.sendEdcInquiryCallback({
        trx_code: trx,
        approval_code: entry.edcApprovalCode,
        rrn: entry.edcRrn || "",
        card_number: entry.edcMaskedCard || "",
        terminal_id: entry.edcTerminalId || "",
        status: "SUCCESS",
        raw_response: {},
      });
    }

    return finalizeLocalSaleSync(sale, entry, trx, "Sinkron ERP berhasil.");
  } catch (error: unknown) {
    const raw = error instanceof Error ? error.message : "Sinkron ERP gagal.";
    if (trx && isAlreadyPaidSyncError(raw)) {
      const candidates = [
        trx,
        sale.invoiceNumber?.trim(),
        entry.existingErpTrxCode?.trim(),
      ].filter((c): c is string => Boolean(c));
      const seen = new Set<string>();
      for (const candidate of candidates) {
        const key = candidate.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const reconciled = await reconcileIfAlreadyPaidOnErp(
          sale,
          entry,
          candidate,
        );
        if (reconciled?.ok) {
          return reconciled;
        }
      }
    }
    const message = mapPosSaleSyncErrorMessage(raw);
    appLogger.warn(LOG, message);
    traceErpSync({
      entity: "sale",
      operation: "push",
      localId: entry.localSaleId,
      status: "failed",
      message,
      erpRef: trx || undefined,
    });
    sqliteDB.updateSaleErpSync(sale.id, {
      invoiceNumber: trx || sale.invoiceNumber,
      erpSyncStatus: "failed",
      erpSyncError: message,
    });
    const missingHeader = /not found|tidak ditemukan/i.test(raw);
    if (trx && !missingHeader) {
      persistOutboxTrx(entry, trx);
    } else {
      upsertPosSaleSyncOutbox({
        ...entry,
        existingErpTrxCode: missingHeader
          ? undefined
          : entry.existingErpTrxCode,
        enqueuedAt: new Date().toISOString(),
      });
    }
    return { ok: false, trxCode: trx || undefined, message };
  }
}

export async function flushPosSaleSyncForSale(
  localSaleId: string,
): Promise<{ ok: boolean; trxCode?: string; message: string }> {
  const entry = listPosSaleSyncOutbox().find(
    (e) => e.localSaleId === localSaleId,
  );
  if (!entry) {
    return { ok: true, message: "Tidak ada antrian sync." };
  }
  return runEntry(entry);
}

export async function flushAllPendingPosSaleSync(): Promise<void> {
  sqliteDB.requeueNotFoundOutbox();
  const entries = listPosSaleSyncOutbox();
  for (const entry of entries) {
    await runEntry(entry);
  }
}

export function schedulePosSaleErpSync(entry: PosSaleSyncOutboxEntry): void {
  upsertPosSaleSyncOutbox(entry);
  traceErpSync({
    entity: "sale",
    operation: "create",
    localId: entry.localSaleId,
    status: "queued",
    message: "Antrian sync penjualan (local-first)",
  });
  if (!posSaleSyncInFlight.has(entry.localSaleId.trim())) {
    void flushPosSaleSyncForSale(entry.localSaleId);
  }
}
