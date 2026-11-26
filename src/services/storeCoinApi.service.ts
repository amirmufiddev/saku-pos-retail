import {
  RedenominationConfig,
  DEFAULT_REDENOMINATION_CONFIG,
} from "../utils/storeCoin.util";
import { PosBillingApiService } from "./posBillingApi.service";
import {
  clearPaymentIdempotencyKey,
  getOrCreatePaymentIdempotencyKey,
} from "../utils/checkoutIdempotency";
import { ERP_API_PATHS } from "../constants/erp-api-endpoints";
import {
  buildErpAuthHeaders,
  erpHttpRequest,
  getErpApiBaseUrl,
} from "./erpHttpClient";
import { appLogger } from "../libs/appLogger";

function apiBaseUrl(): string {
  return getErpApiBaseUrl();
}

async function wristbandAuthHeaders(): Promise<Record<string, string>> {
  return buildErpAuthHeaders("eagle-with-optional-jwt");
}

export function resolveStoreCoinPaymentMethodId(): string {
  try {
    const cached = localStorage.getItem("erp_payment_methods");
    if (cached) {
      const list = JSON.parse(cached);
      if (Array.isArray(list)) {
        const wb = list.find(
          (m: any) =>
            String(m.key || "").toLowerCase() === "wristband" ||
            String(m.name || "")
              .toLowerCase()
              .includes("coin") ||
            String(m.name || "")
              .toLowerCase()
              .includes("wristband"),
        );
        if (wb?.id) return wb.id;
      }
    }
  } catch (_) {}
  return (
    import.meta.env.VITE_STORE_COIN_PAYMENT_METHOD_ID?.trim() ||
    "c3e0696d-09d3-428b-8e30-0df2982b8232"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readApiMessage(body: unknown, fallback: string): string {
  if (!isRecord(body)) return fallback;
  const message = body.message;
  if (typeof message === "string" && message.trim()) return message;
  if (Array.isArray(message)) {
    const text = message.filter((item) => typeof item === "string").join(", ");
    if (text) return text;
  }
  return fallback;
}

function unwrapPayload(body: unknown): Record<string, unknown> {
  if (!isRecord(body)) return {};
  if (
    isRecord(body.data) &&
    ("remaining_balance" in body.data ||
      "sale" in body.data ||
      "wallet_balance" in body.data)
  ) {
    return body.data;
  }
  return body;
}

export interface WristbandAccount {
  id: string;
  nfc_code: string;
  customer_id: string;
  customer_name: string;
  balance: number;
  bonus_balance?: number;
  wallet_status: "active" | "blocked" | "expired";
  encrypted_key?: string;
  last_updated?: string;
}

export interface CoinCheckoutPayload {
  payment_method: "wristband";
  is_redenominated: boolean;
  total_amount: number;
  coin_amount: number;
  nfc_code: string;
  enrypted_key: string;
  customer_name?: string;
  customer_id?: string;
  outlet_id?: string;
  cashier_shift_id?: string | null;
  trx_code?: string;
  ref_code?: string;
  items: Array<{
    product_id: string;
    product_name?: string;
    quantity: number;
    price: number;
    coin_unit_price: number;
    coin_total_price: number;
  }>;
}

export function sanitizeCustomerName(name?: string): string {
  if (!name) return "Pengunjung Wristband";
  const cleaned = name.replace(/\s*\([A-F0-9]{4,16}\)/gi, "").trim();
  return cleaned || "Pengunjung Wristband";
}

export class AppCoinApiService {
  /**
   * Fetch Konfigurasi Redenomination Rate
   * Endpoint: GET /pos-sales/config
   */
  static async getConfig(): Promise<RedenominationConfig> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      const res = await erpHttpRequest(
        `${apiBaseUrl()}${ERP_API_PATHS.posSales.config}`,
        {
          method: "GET",
          headers: await wristbandAuthHeaders(),
          signal: controller.signal,
        },
      );
      clearTimeout(timeoutId);
      if (res.ok) {
        const data = await res.json();
        return data.redenomination || DEFAULT_REDENOMINATION_CONFIG;
      }
    } catch (e) {
      // Offline fallback
    }
    return DEFAULT_REDENOMINATION_CONFIG;
  }

  /**
   * Cek Saldo & Akses Wristband NFC
   * Endpoint: POST /wristbands/check-balance-access
   */
  static async checkWristbandBalance(
    nfcCode: string,
    encryptedKey: string,
  ): Promise<WristbandAccount> {
    const cleanCode = nfcCode.trim().toUpperCase();
    const key = encryptedKey.trim();
    if (!cleanCode || !key) {
      throw new Error(
        "Tempelkan gelang pada reader NFC. UID dan kunci kartu wajib terbaca.",
      );
    }

    const res = await erpHttpRequest(
      `${apiBaseUrl()}${ERP_API_PATHS.wristbands.checkBalanceAccess}`,
      {
        method: "POST",
        headers: await wristbandAuthHeaders(),
        body: JSON.stringify({ nfc_code: cleanCode, enrypted_key: key }),
      },
    );
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(readApiMessage(body, "Gagal memeriksa saldo Store Coin."));
    }

    const data = unwrapPayload(body);
    const member = isRecord(data.member) ? data.member : null;
    const memberId = typeof member?.id === "string" ? member.id.trim() : "";
    const memberName =
      typeof member?.name === "string" && member.name.trim()
        ? member.name.trim()
        : "";
    if (!memberId) {
      throw new Error(
        "Gelang tidak terhubung ke member aktif. Assign gelang ke member di ERP sebelum bayar dengan Store Coin.",
      );
    }
    const balance = Number(data.remaining_balance ?? data.balance ?? 0);
    const bonus = Number(data.remaining_bonus ?? 0);

    return {
      id: memberId,
      nfc_code: cleanCode,
      customer_id: memberId,
      customer_name: sanitizeCustomerName(memberName),
      balance: Number.isFinite(balance) ? balance : 0,
      bonus_balance: Number.isFinite(bonus) ? bonus : 0,
      wallet_status: "active",
      encrypted_key: key,
      last_updated: new Date().toISOString(),
    };
  }

  /**
   * Top-Up Saldo Store Coin Langsung (Direct Balance)
   * Endpoint: PUT /wristbands/{nfcCode}/topup/balance
   */
  static async topupWristband(
    nfcCode: string,
    amountIdr: number,
    coinAmount: number,
    paymentMethod: string = "cash",
  ): Promise<WristbandAccount> {
    const cleanCode = nfcCode.trim().toUpperCase();

    const res = await erpHttpRequest(
      `${apiBaseUrl()}${ERP_API_PATHS.wristbands.topupBalance(cleanCode)}`,
      {
        method: "PUT",
        headers: await wristbandAuthHeaders(),
        body: JSON.stringify({
          amount: amountIdr,
          coin_amount: coinAmount,
          payment_method: paymentMethod,
        }),
      },
    );

    const body = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(readApiMessage(body, "Gagal top-up saldo Store Coin."));
    }

    const data = unwrapPayload(body);
    const balance = Number(data.balance ?? data.remaining_balance ?? 0);

    return {
      id: typeof data.id === "string" ? data.id : `wst_${cleanCode}`,
      nfc_code: cleanCode,
      customer_id:
        typeof data.customer_id === "string"
          ? data.customer_id
          : "cust_registered",
      customer_name: sanitizeCustomerName(
        typeof data.customer_name === "string" ? data.customer_name : undefined,
      ),
      balance: Number.isFinite(balance) ? balance : 0,
      wallet_status: "active",
      last_updated: new Date().toISOString(),
    };
  }

  /**
   * Top-Up NFC Access Berdasarkan Transaksi Sale Produk Top-Up
   * Endpoint: POST /pos-sales/topup-nfc-access
   */
  static async topupNfcAccess(payload: {
    sale_id?: string;
    trx_code?: string;
    nfc_code: string;
    encrypted_key: string;
  }): Promise<{ success: boolean; message: string; data?: any }> {
    const cleanCode = payload.nfc_code.trim().toUpperCase();
    const key = payload.encrypted_key.trim();
    if (!cleanCode || !key) {
      throw new Error("NFC code dan kunci gelang wajib diisi.");
    }

    const saleRef = (payload.trx_code || payload.sale_id || "").trim();
    if (!saleRef) {
      throw new Error(
        "Kode transaksi penjualan (sale_id / trx_code) wajib disertakan.",
      );
    }

    const res = await erpHttpRequest(
      `${apiBaseUrl()}${ERP_API_PATHS.posSales.topupNfcAccess}`,
      {
        method: "POST",
        headers: await wristbandAuthHeaders(),
        body: JSON.stringify({
          sale_id: saleRef,
          trx_code: saleRef,
          nfc_code: cleanCode,
          encrypted_key: key,
          enrypted_key: key,
        }),
      },
    );

    const body = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        readApiMessage(
          body,
          "Gagal mengaitkan saldo top-up tiket ke gelang NFC.",
        ),
      );
    }

    return {
      success: true,
      message:
        "Top-up akses koin dari transaksi POS berhasil dikonfirmasi ke gelang NFC!",
      data: unwrapPayload(body),
    };
  }

  /**
   * Checkout Transaksi Menggunakan Koin (payment-by-trx)
   * Endpoint: POST /pos-sales/payment-by-trx
   */
  static async processPaymentByTrx(
    payload: CoinCheckoutPayload,
  ): Promise<{
    success: boolean;
    transaction_code: string;
    remaining_balance: number;
  }> {
    const cleanNfcCode = payload.nfc_code.trim().toUpperCase();
    const encryptedKey = payload.enrypted_key.trim();
    if (!cleanNfcCode || !encryptedKey) {
      throw new Error(
        "NFC code dan kunci gelang wajib untuk pembayaran Store Coin.",
      );
    }

    // Utamakan trx_code resmi dari ERP (E1 POST /pos-sales) jika tersedia di ref_code atau trx_code
    let trxCode =
      payload.trx_code ||
      (payload.ref_code && !payload.ref_code.startsWith("INV-")
        ? payload.ref_code
        : null);

    // Jika belum ada trx_code resmi dari ERP dan ada daftar items, buat sale ERP terlebih dahulu (POST /pos-sales)
    if (!trxCode && payload.items && payload.items.length > 0) {
      try {
        const saleRes = await PosBillingApiService.createPosSale({
          items: payload.items.map((it) => ({
            product_id: it.product_id,
            quantity: it.quantity,
            price: it.price,
          })),
          customer_name: sanitizeCustomerName(payload.customer_name),
          customer_id: payload.customer_id || null,
          outlet_id: payload.outlet_id,
          cashier_shift_id: payload.cashier_shift_id,
          notes: `Store Coin (${payload.coin_amount} Coin) - Ref: ${payload.ref_code || ""}`,
          status: "unpaid",
        });
        if (saleRes && saleRes.trx_code) {
          trxCode = saleRes.trx_code;
        }
      } catch (err: any) {
        appLogger.warn(
          "AppCoinApiService",
          "Pembuatan sale ERP online mengalami kendala",
          err?.message,
        );
        // Fallback transaksi offline lokal
        trxCode = payload.ref_code || `EM-${Date.now()}`;
      }
    }

    if (!trxCode) {
      trxCode = `EM-${Date.now()}`;
    }
    // Sesuai kontrak ERP: Wristband amount_paid = coin (bukan Rupiah)
    const wristbandAmount =
      payload.coin_amount > 0 ? payload.coin_amount : payload.total_amount;

    const paymentHeaders = await buildErpAuthHeaders("jwt-only");
    paymentHeaders["Idempotency-Key"] =
      getOrCreatePaymentIdempotencyKey(trxCode);

    const res = await erpHttpRequest(
      `${apiBaseUrl()}${ERP_API_PATHS.posSales.paymentByTrx}`,
      {
        method: "POST",
        headers: paymentHeaders,
        body: JSON.stringify({
          trx_code: trxCode,
          payment_method_id: resolveStoreCoinPaymentMethodId(),
          amount_paid: wristbandAmount,
          nfc_code: cleanNfcCode,
          enrypted_key: encryptedKey,
          ref_code: payload.ref_code ?? null,
        }),
      },
    );

    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        readApiMessage(body, "Gagal memproses pembayaran Store Coin."),
      );
    }

    const data = unwrapPayload(body);
    const sale = isRecord(data.sale) ? data.sale : null;
    const saleStatus = typeof sale?.status === "string" ? sale.status : "";
    if (saleStatus !== "paid") {
      throw new Error(
        readApiMessage(body, "Pembayaran Store Coin belum berstatus paid."),
      );
    }

    const trx = typeof sale?.trx_code === "string" ? sale.trx_code : trxCode;
    clearPaymentIdempotencyKey(trx);
    const remaining = Number(data.wallet_balance ?? 0);
    return {
      success: true,
      transaction_code: trx,
      remaining_balance: Number.isFinite(remaining) ? remaining : 0,
    };
  }

  static async submitCoinCheckout(
    payload: CoinCheckoutPayload,
  ): Promise<{
    success: boolean;
    transaction_code: string;
    remaining_balance: number;
  }> {
    return this.processPaymentByTrx(payload);
  }
}
