const PAYMENT_KEY_PREFIX = 'eal_idempotency_payment:';

/**
 * Idempotency-Key stabil per trx_code (sessionStorage).
 * Reuse pada retry network — selaras Postman pre-request & F6 trace.
 */
export function getOrCreatePaymentIdempotencyKey(trxCode: string): string {
  const normalized = trxCode.trim();
  if (!normalized) {
    return crypto.randomUUID();
  }
  const storageKey = `${PAYMENT_KEY_PREFIX}${normalized}`;
  const existing = sessionStorage.getItem(storageKey);
  if (existing && existing.trim().length > 0) {
    return existing.trim();
  }
  const newKey = crypto.randomUUID();
  sessionStorage.setItem(storageKey, newKey);
  return newKey;
}

export function clearPaymentIdempotencyKey(trxCode: string): void {
  const normalized = trxCode.trim();
  if (!normalized) return;
  sessionStorage.removeItem(`${PAYMENT_KEY_PREFIX}${normalized}`);
}
