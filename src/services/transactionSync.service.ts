/**
 * Transaction Sync Worker (SQLite POS -> ERP API)
 * Processes durable Outbox events in background, sending sales transactions
 * to the ERP (`POST /pos-sales/payment-by-trx`) with:
 * - Server-side idempotency (`Idempotency-Key: <UUID>`)
 * - Exponential backoff with jitter on network / 5xx failures
 * - Safe reconciliation via status check on timeouts
 * - Permanent validation failure isolation into `NEEDS_REVIEW`
 * - Stalled `IN_FLIGHT` recovery on application startup
 */

import { sqliteDB } from "../db/sqliteStorage";
import { TransactionOutboxItem, SyncStats } from "../types";
import { isUuid } from "./posBillingApi.service";
import {
  isErpStyleTrxCode,
  isLegacyLocalInvoiceNumber,
} from "../utils/localTrxCode.util";

export interface SyncWorkerConfig {
  intervalMs?: number;
  batchSize?: number;
  maxRetries?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
}

const DEFAULT_CONFIG: Required<SyncWorkerConfig> = {
  intervalMs: 10000, // 10 seconds
  batchSize: 20,
  maxRetries: 10,
  initialBackoffMs: 2000, // 2 seconds base
  maxBackoffMs: 300000, // 5 minutes max backoff
};

function getApiBaseUrl(): string {
  const envUrl =
    (typeof process !== "undefined" && process.env?.VITE_API_URL) ||
    (typeof import.meta !== "undefined" &&
      (import.meta as any).env?.VITE_API_URL) ||
    "";
  return envUrl.trim().replace(/\/$/, "");
}

function getTenantHeaders(idempotencyKey?: string): Record<string, string> {
  const appName =
    (typeof process !== "undefined" && process.env?.VITE_EAL_APP_NAME) ||
    (typeof import.meta !== "undefined" &&
      (import.meta as any).env?.VITE_EAL_APP_NAME) ||
    "RETAILPOS";
  const apiKey =
    (typeof process !== "undefined" && process.env?.VITE_EAL_API_KEY) ||
    (typeof import.meta !== "undefined" &&
      (import.meta as any).env?.VITE_EAL_API_KEY) ||
    "";
  const appKey =
    (typeof process !== "undefined" && process.env?.VITE_EAL_APP_KEY) ||
    (typeof import.meta !== "undefined" &&
      (import.meta as any).env?.VITE_EAL_APP_KEY) ||
    "";

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "app-name": appName,
    "api-key": apiKey,
    "app-key": appKey,
  };

  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  return headers;
}

export type SyncStateListener = (stats: SyncStats) => void;

function shouldDeferToPosSaleErpSync(item: TransactionOutboxItem): boolean {
  const payload = item.payload as TransactionOutboxItem["payload"] & {
    sync_engine?: string;
  };
  if (payload.sync_engine === "pos_sale_v2") {
    return true;
  }
  const paymentMethodId = (payload.payment_method_id || "").trim();
  if (!isUuid(paymentMethodId)) {
    return true;
  }
  const trx = (
    item.serverReference ||
    item.trxCode ||
    payload.trx_code ||
    ""
  ).trim();
  if (!trx || isLegacyLocalInvoiceNumber(trx) || !isErpStyleTrxCode(trx)) {
    return true;
  }
  return false;
}

export class TransactionSyncService {
  private static timerId: any = null;
  private static isProcessing = false;
  private static config: Required<SyncWorkerConfig> = { ...DEFAULT_CONFIG };
  private static listeners: Set<SyncStateListener> = new Set();
  private static onlineStatus =
    typeof navigator !== "undefined" ? navigator.onLine : true;

  public static configure(newConfig: Partial<SyncWorkerConfig>): void {
    this.config = { ...this.config, ...newConfig };
  }

  public static subscribe(listener: SyncStateListener): () => void {
    this.listeners.add(listener);
    listener(sqliteDB.getOutboxStats());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private static notifyListeners(): void {
    const stats = sqliteDB.getOutboxStats();
    for (const listener of this.listeners) {
      try {
        listener(stats);
      } catch (err) {
        console.error("Error in sync listener:", err);
      }
    }
  }

  /**
   * Starts the background outbox worker.
   */
  public static startWorker(): void {
    if (this.timerId) return;

    // Reclaim any stalled IN_FLIGHT events from previous run
    sqliteDB.reclaimStalledInFlightOutbox();
    this.notifyListeners();

    // Setup network change listeners if in browser environment
    if (typeof window !== "undefined") {
      window.addEventListener("online", () => {
        this.onlineStatus = true;
        this.triggerImmediateSync();
      });
      window.addEventListener("offline", () => {
        this.onlineStatus = false;
        this.notifyListeners();
      });
    }

    // Interval tick
    this.timerId = setInterval(() => {
      this.processOutboxBatch().catch((err) => {
        console.error("Unhandled error in outbox processing tick:", err);
      });
    }, this.config.intervalMs);

    // Initial trigger
    this.triggerImmediateSync();
  }

  /**
   * Stops the worker timer.
   */
  public static stopWorker(): void {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  /**
   * Triggers an immediate cycle without waiting for the timer interval.
   */
  public static triggerImmediateSync(): void {
    if (this.isProcessing) return;
    this.processOutboxBatch().catch((err) => {
      console.error("Error during immediate sync trigger:", err);
    });
  }

  /**
   * Processes a single batch of pending outbox items.
   */
  public static async processOutboxBatch(): Promise<{
    processed: number;
    succeeded: number;
    failed: number;
  }> {
    if (this.isProcessing) {
      return { processed: 0, succeeded: 0, failed: 0 };
    }

    // If browser navigator explicitly reports offline, skip network calls
    if (
      typeof navigator !== "undefined" &&
      "onLine" in navigator &&
      (navigator as any).onLine === false
    ) {
      return { processed: 0, succeeded: 0, failed: 0 };
    }

    const pendingItems = sqliteDB.getPendingOutboxItems(this.config.batchSize);
    if (pendingItems.length === 0) {
      return { processed: 0, succeeded: 0, failed: 0 };
    }

    this.isProcessing = true;
    let succeeded = 0;
    let failed = 0;

    try {
      // Mark as IN_FLIGHT to prevent double pick-up
      const ids = pendingItems.map((item) => item.id);
      await sqliteDB.markOutboxInFlight(ids);
      this.notifyListeners();

      for (const item of pendingItems) {
        const result = await this.syncSingleTransaction(item);
        if (result.success) {
          succeeded++;
        } else {
          failed++;
        }
      }
    } finally {
      this.isProcessing = false;
      this.notifyListeners();
    }

    return {
      processed: pendingItems.length,
      succeeded,
      failed,
    };
  }

  /**
   * Synchronizes a single outbox event with ERP API.
   */
  public static async syncSingleTransaction(
    item: TransactionOutboxItem,
  ): Promise<{ success: boolean; error?: string }> {
    if (shouldDeferToPosSaleErpSync(item)) {
      sqliteDB.releaseOutboxInFlightToPending(item.id);
      return { success: false, error: "deferred_pos_sale_sync" };
    }

    try {
      const baseUrl = getApiBaseUrl();
      const targetUrl = `${baseUrl}/pos-sales/payment-by-trx`;

      // If retrying, check if transaction was already committed previously (e.g. lost response, >24h expiry)
      if (item.attemptCount > 0) {
        const preCheck = await this.tryReconcileStatus(
          item.trxCode,
          baseUrl,
          item.payload.amount_paid,
          item.payload.ref_code,
        );
        if (preCheck.isConfirmed) {
          await sqliteDB.markOutboxSynced(
            item.id,
            preCheck.serverReference || item.trxCode,
          );
          return { success: true };
        }
        if (preCheck.isMismatch) {
          await sqliteDB.markOutboxNeedsReview(
            item.id,
            `CRITICAL_RECONCILIATION_MISMATCH: ${preCheck.failureReason}`,
          );
          return { success: false, error: preCheck.failureReason };
        }
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);

      let response: Response;
      try {
        response = await fetch(targetUrl, {
          method: "POST",
          headers: getTenantHeaders(item.idempotencyKey),
          body: JSON.stringify({
            trx_code: item.payload.trx_code,
            payment_method_id: item.payload.payment_method_id,
            amount_paid: item.payload.amount_paid,
            ref_code: item.payload.ref_code,
            nfc_code: item.payload.nfc_code,
            enrypted_key: item.payload.enrypted_key,
            edc_approval_code: item.payload.edc_approval_code,
            edc_rrn: item.payload.edc_rrn,
            edc_card_no: item.payload.edc_card_no,
            edc_terminal_id: item.payload.edc_terminal_id,
            edc_batch_number: item.payload.edc_batch_number,
            edc_bank: item.payload.edc_bank,
            notes: item.payload.notes,
          }),
          signal: controller.signal,
        });
      } catch (networkError) {
        clearTimeout(timeoutId);
        // Possible network disconnect or timeout. Attempt strict reconciliation!
        const reconciled = await this.tryReconcileStatus(
          item.trxCode,
          baseUrl,
          item.payload.amount_paid,
          item.payload.ref_code,
        );
        if (reconciled.isConfirmed) {
          await sqliteDB.markOutboxSynced(
            item.id,
            reconciled.serverReference || item.trxCode,
          );
          return { success: true };
        }
        if (reconciled.isMismatch) {
          await sqliteDB.markOutboxNeedsReview(
            item.id,
            `CRITICAL_RECONCILIATION_MISMATCH: ${reconciled.failureReason}`,
          );
          return { success: false, error: reconciled.failureReason };
        }

        // Apply exponential backoff with jitter
        const delay = this.calculateBackoff(item.attemptCount);
        const errMsg =
          networkError instanceof Error
            ? networkError.message
            : "Network failure";
        await sqliteDB.markOutboxRetryWait(item.id, errMsg, delay);
        return { success: false, error: errMsg };
      }

      clearTimeout(timeoutId);

      const status = response.status;
      const responseBody: any = await response.json().catch(() => null);

      // 1. Success response (HTTP 200 or 201)
      if (response.ok) {
        const serverRef =
          responseBody?.data?.sale?.trx_code ||
          responseBody?.transaction_code ||
          item.trxCode;
        await sqliteDB.markOutboxSynced(item.id, serverRef);
        return { success: true };
      }

      // 2. HTTP 409 Conflict (Idempotency in-flight or already processed)
      if (status === 409) {
        const reconciled = await this.tryReconcileStatus(
          item.trxCode,
          baseUrl,
          item.payload.amount_paid,
          item.payload.ref_code,
        );
        if (reconciled.isConfirmed) {
          await sqliteDB.markOutboxSynced(
            item.id,
            reconciled.serverReference || item.trxCode,
          );
          return { success: true };
        }
        const errorMsg =
          reconciled.failureReason ||
          responseBody?.message ||
          "Idempotency conflict on ERP server";
        await sqliteDB.markOutboxNeedsReview(item.id, errorMsg);
        return { success: false, error: errorMsg };
      }

      // 3. Transient error: HTTP 429 (Rate limit) or HTTP 5xx (Server error)
      if (status === 429 || status >= 500) {
        const errorMsg =
          responseBody?.message || `Server error (HTTP ${status})`;
        if (item.attemptCount >= this.config.maxRetries) {
          await sqliteDB.markOutboxNeedsReview(
            item.id,
            `Max retries (${this.config.maxRetries}) exceeded: ${errorMsg}`,
          );
        } else {
          const delay = this.calculateBackoff(item.attemptCount);
          await sqliteDB.markOutboxRetryWait(item.id, errorMsg, delay);
        }
        return { success: false, error: errorMsg };
      }

      // 4. Handle ERP 400 Duplicate / Settlement rejection (e.g. 24-hour cache expiration)
      if (status === 400) {
        // First: inspect if responseBody directly provides trusted verified transaction data
        const bodyPayload =
          responseBody?.data?.sale || responseBody?.data || responseBody;
        const bodyStatus = bodyPayload?.status;
        const bodyAmount =
          bodyPayload?.amount_paid ?? bodyPayload?.total_amount;
        const bodyTrx = bodyPayload?.trx_code || bodyPayload?.transaction_code;

        if (
          (bodyStatus === "paid" || bodyStatus === "completed") &&
          bodyAmount !== undefined &&
          Number(bodyAmount) === Number(item.payload.amount_paid) &&
          (!bodyTrx ||
            String(bodyTrx).trim().toLowerCase() ===
              item.trxCode.trim().toLowerCase())
        ) {
          await sqliteDB.markOutboxSynced(item.id, bodyTrx || item.trxCode);
          return { success: true };
        }

        // Second: Attempt strict reconciliation with status check endpoint
        const reconciled = await this.tryReconcileStatus(
          item.trxCode,
          baseUrl,
          item.payload.amount_paid,
          item.payload.ref_code,
        );
        if (reconciled.isConfirmed) {
          await sqliteDB.markOutboxSynced(
            item.id,
            reconciled.serverReference || item.trxCode,
          );
          return { success: true };
        }

        if (reconciled.isMismatch) {
          // Critical amount/identity mismatch! Flag immediately for supervisor review
          const mismatchMsg = `CRITICAL_RECONCILIATION_MISMATCH: ${reconciled.failureReason}`;
          await sqliteDB.markOutboxNeedsReview(item.id, mismatchMsg);
          return { success: false, error: mismatchMsg };
        }

        // If status verification could not be confirmed (e.g. 404, untrusted 400, or network down)
        // 4xx client rejection is permanent: move to NEEDS_REVIEW to prevent endless loops
        const errorMsg =
          responseBody?.message ||
          `Unverified settlement rejection (HTTP 400: ${reconciled.failureReason || "unconfirmed"})`;
        await sqliteDB.markOutboxNeedsReview(item.id, errorMsg);
        return { success: false, error: errorMsg };
      }

      // 5. Header belum ada di ERP: jangan kunci NEEDS_REVIEW. Worker v2 membuat sale lalu bayar.
      const permanentErrorMsg =
        responseBody?.message || `Client/Validation rejection (HTTP ${status})`;
      if (
        status === 404 ||
        /not found|tidak ditemukan/i.test(permanentErrorMsg)
      ) {
        sqliteDB.releaseNotFoundOutboxForCreate(item.id, permanentErrorMsg);
        return { success: false, error: permanentErrorMsg };
      }

      // Permanent validation error (HTTP 401, 403, 422, unresolvable client rejection)
      await sqliteDB.markOutboxNeedsReview(item.id, permanentErrorMsg);
      return { success: false, error: permanentErrorMsg };
    } catch (unexpectedError) {
      const errMsg =
        unexpectedError instanceof Error
          ? unexpectedError.message
          : "Unexpected sync error";
      const delay = this.calculateBackoff(item.attemptCount);
      await sqliteDB.markOutboxRetryWait(item.id, errMsg, delay);
      return { success: false, error: errMsg };
    }
  }

  /**
   * Reconciles transaction status via GET /pos-sales/payment-by-trx/:trxCode/status
   * when POST request timed out or returned conflict.
   * Strictly verifies transaction identity, payment status, and nominal amount.
   */
  private static async tryReconcileStatus(
    trxCode: string,
    baseUrl: string,
    expectedAmount: number,
    expectedRefCode?: string,
  ): Promise<{
    isConfirmed: boolean;
    serverReference?: string;
    failureReason?: string;
    isMismatch?: boolean;
  }> {
    try {
      const checkUrl = `${baseUrl}/pos-sales/payment-by-trx/${encodeURIComponent(trxCode)}/status`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const res = await fetch(checkUrl, {
        method: "GET",
        headers: getTenantHeaders(),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const json = await res.json().catch(() => null);
        const payload = json?.data || json;
        const saleStatus = payload?.status;
        const serverTrxCode = payload?.trx_code || payload?.transaction_code;
        const serverAmount =
          payload?.amount_paid ?? payload?.total_amount ?? payload?.amount;

        const isPaidStatus =
          saleStatus === "paid" ||
          saleStatus === "completed" ||
          saleStatus === 200;
        if (!isPaidStatus) {
          return {
            isConfirmed: false,
            failureReason: `Server status '${saleStatus}' is not paid/completed`,
          };
        }

        // Strict nominal verification: server amount must match expected amount
        if (
          serverAmount !== undefined &&
          Number(serverAmount) !== Number(expectedAmount)
        ) {
          return {
            isConfirmed: false,
            isMismatch: true,
            failureReason: `Mismatched nominal: local is ${expectedAmount}, server reports ${serverAmount}`,
          };
        }

        // Strict trx_code verification if returned:
        if (
          serverTrxCode &&
          String(serverTrxCode).trim().toLowerCase() !==
            String(trxCode).trim().toLowerCase()
        ) {
          return {
            isConfirmed: false,
            isMismatch: true,
            failureReason: `Mismatched trx_code: local is ${trxCode}, server reports ${serverTrxCode}`,
          };
        }

        return { isConfirmed: true, serverReference: trxCode };
      }

      if (res.status === 404) {
        return {
          isConfirmed: false,
          failureReason:
            "Status endpoint returned HTTP 404 (transaction not found on ERP)",
        };
      }

      return {
        isConfirmed: false,
        failureReason: `Status endpoint returned HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        isConfirmed: false,
        failureReason:
          err instanceof Error ? err.message : "Network error checking status",
      };
    }
  }

  /**
   * Calculates exponential backoff with full jitter:
   * backoff = min(maxBackoff, initialBackoff * 2^attempt)
   * delay = rand(0, backoff)
   */
  private static calculateBackoff(attempt: number): number {
    const rawBackoff = Math.min(
      this.config.maxBackoffMs,
      this.config.initialBackoffMs * Math.pow(2, attempt),
    );
    // Add jitter between 50% and 100% of rawBackoff
    const jitter = rawBackoff * 0.5 + Math.random() * (rawBackoff * 0.5);
    return Math.round(jitter);
  }
}
