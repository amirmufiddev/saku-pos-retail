/** Format angka gaya Indonesia: 10000 → 10.000 */
export function formatNumberId(value: number | string | null | undefined, fractionDigits = 0): string {
  const num = typeof value === 'string' ? Number(value.replace(/\./g, '').replace(',', '.')) : Number(value);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('id-ID', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

export function formatCurrencyId(
  value: number | string | null | undefined,
  currencySymbol = 'Rp',
  fractionDigits = 0,
): string {
  return `${currencySymbol} ${formatNumberId(value, fractionDigits)}`;
}

/** Hanya digit, maksimal panjang tertentu (untuk telepon). */
export function sanitizePhoneInput(raw: string, maxDigits = 12): string {
  return raw.replace(/\D/g, '').slice(0, maxDigits);
}

/** Parse input tunai retail: hanya digit (bukan parseFloat dengan titik desimal). */
export function parseRupiahInput(raw: string): number {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return 0;
  const n = Number(digits);
  return Number.isFinite(n) ? n : 0;
}
