/**
 * Store Coin & Redenomination Utility
 * Redenomination Rate Standard: 1,000 IDR = 1 Store Coin
 */

export interface RedenominationConfig {
  is_active: boolean;
  rate: number; // e.g. 1000
  rounding_mode: "floor" | "round";
}

export const DEFAULT_REDENOMINATION_CONFIG: RedenominationConfig = {
  is_active: true,
  rate: 1000,
  rounding_mode: "floor",
};

/**
 * Rumus Konversi Nominal Rupiah ke Store Coin
 */
export function convertRupiahToCoins(
  totalRupiah: number,
  rate: number = 1000,
  mode: "floor" | "round" = "floor",
): number {
  if (!rate || rate <= 0) return 0;
  return mode === "floor"
    ? Math.floor(totalRupiah / rate)
    : Math.round(totalRupiah / rate);
}

/**
 * Rumus Konversi Store Coin ke Nominal Rupiah
 */
export function convertCoinsToRupiah(
  coins: number,
  rate: number = 1000,
): number {
  return (coins || 0) * (rate || 1000);
}

/**
 * Format Koin dengan pemisah ribuan
 */
export function formatCoins(coins: number): string {
  return new Intl.NumberFormat("id-ID").format(coins || 0) + " Coin";
}

/**
 * Deteksi apakah sebuah produk merupakan Store Coin / Top-Up Balance
 */
export function isStoreCoinProduct(product: {
  category?: string;
  name?: string;
  walletType?: string;
}): boolean {
  if (!product) return false;

  const categoryMatch = product.category
    ? ["store coin", "store-coin", "eal-wallet-balance", "eal wallet balance"].some(
        (term) => product.category!.toLowerCase().includes(term),
      )
    : false;

  const nameMatch = product.name
    ? ["coin", "balance", "topup", "top up"].some((term) =>
        product.name!.toLowerCase().includes(term),
      )
    : false;

  const walletTypeMatch = product.walletType === "balance";

  return categoryMatch || nameMatch || walletTypeMatch;
}
