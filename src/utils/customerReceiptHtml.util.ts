import {
  Sale,
  ShopSettings,
  getReceiptFooterTaxCollectorLines,
} from "../types";
import { DEFAULT_RETAIL_TAX_PERCENT } from "./productPricing.util";

export const isCardPaymentMode = (sale: Sale): boolean => {
  if (sale.paymentMode === "Card" || sale.paymentMode === "Credit") {
    return true;
  }
  const note = (sale.paymentNote || "").toLowerCase();
  if (
    note.includes("debit") ||
    note.includes("credit") ||
    note.includes("kartu") ||
    note.includes("card")
  ) {
    return true;
  }
  if (
    sale.paymentMode === "QRIS" ||
    sale.paymentMode === "UPI" ||
    note.includes("qris")
  ) {
    return false;
  }
  return Boolean(sale.edcCardNo && !note.includes("qris"));
};

export const formatMaskedCardNo = (cardNo?: string): string => {
  if (!cardNo) return "";
  const trimmed = cardNo.trim();
  if (!trimmed) return "";
  if (/^\d{4}\s+\*{4}\s+\*{4}\s+\d{4}$/.test(trimmed)) {
    return trimmed;
  }
  const clean = trimmed.replace(/\s+/g, "");
  if (clean.length >= 10) {
    const first4 = clean.slice(0, 4);
    const last4 = clean.slice(-4);
    return `${first4} **** **** ${last4}`;
  }
  return trimmed;
};

const escapeHTML = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const formatReceiptAmount = (val: number): string =>
  Number(val || 0).toLocaleString("id-ID");

export const formatReceiptRp = (val: number, currencySymbol = "Rp"): string =>
  `${currencySymbol} ${formatReceiptAmount(val)}`;

const splitModeToReceiptLabel = (mode: string): string => {
  switch (mode) {
    case "Cash":
      return "CASH";
    case "Card":
    case "Credit":
      return "EDC";
    case "QRIS":
    case "UPI":
      return "QRIS";
    case "Wallet":
      return "WALLET";
    case "Gift Voucher":
      return "VOUCHER";
    case "Store Credit":
      return "STORE CREDIT";
    default:
      return String(mode || "CASH").toUpperCase();
  }
};

export type ReceiptPaymentLine = { label: string; amount: number };

/** Baris nominal per metode (EDC/CASH/split) — teks template baru, baris tabel format lama. */
export const buildReceiptPaymentDetailLines = (
  sale: Sale,
): ReceiptPaymentLine[] => {
  if (
    sale.paymentMode === "Split" &&
    Array.isArray(sale.splitPayments) &&
    sale.splitPayments.length > 0
  ) {
    return sale.splitPayments.map((sp) => ({
      label: splitModeToReceiptLabel(sp.mode),
      amount: Number(sp.amount || 0),
    }));
  }

  const total = Number(sale.totalAmount || 0);

  if (sale.paymentMode === "Cash") {
    const tendered =
      sale.receivedAmount > 0 ? Number(sale.receivedAmount) : total;
    return [{ label: "CASH", amount: tendered }];
  }
  if (sale.paymentMode === "Card" || sale.paymentMode === "Credit") {
    return [{ label: "EDC", amount: total }];
  }
  if (sale.paymentMode === "QRIS" || sale.paymentMode === "UPI") {
    return [{ label: "QRIS", amount: total }];
  }
  if (sale.paymentMode === "Wristband") {
    return [{ label: "App COIN", amount: total }];
  }

  return [{ label: "CASH", amount: total }];
};

export interface RetailReceiptTaxBreakdown {
  dpp: number;
  tax: number;
}

/** DPP + TAX untuk footer body struk — tanpa label persen (retail tanpa service charge). */
export function computeRetailReceiptTaxBreakdown(
  sale: Sale,
  settings: ShopSettings,
): RetailReceiptTaxBreakdown {
  const taxPercent =
    typeof sale.taxPercent === "number" && sale.taxPercent > 0
      ? sale.taxPercent
      : DEFAULT_RETAIL_TAX_PERCENT;
  const dpp = Math.max(
    0,
    Number(sale.subtotal || 0) - Number(sale.discountAmount || 0),
  );
  const tax =
    Number(sale.taxAmount || 0) > 0
      ? Number(sale.taxAmount)
      : settings.showTaxOnReceipt === false
        ? 0
        : Math.round(dpp * (taxPercent / 100));
  return { dpp, tax };
}

/** Alokasi total inklusif per baris item — pola sama en-App-coffee. */
export function allocateRetailInclusiveLineTotals(sale: Sale): number[] {
  const items = sale.items || [];
  if (items.length === 0) return [];

  const baseSum =
    items.reduce((sum, item) => sum + (item.totalPrice || 0), 0) ||
    Number(sale.subtotal || 0);
  const target = Number(sale.totalAmount || 0);

  if (baseSum <= 0) {
    return items.map(() => 0);
  }

  const amounts = items.map((item) =>
    Math.round(((item.totalPrice || 0) / baseSum) * target),
  );
  const diff = target - amounts.reduce((a, b) => a + b, 0);
  if (amounts.length > 0 && diff !== 0) {
    amounts[amounts.length - 1] += diff;
  }
  return amounts;
}

function buildReceiptItemRowsTable(
  sale: Sale,
  inclusiveTotals: number[],
  money: (val: number) => string,
): string {
  return sale.items
    .map((item, index) => {
      const lineTotal = inclusiveTotals[index] ?? item.totalPrice ?? 0;
      const qty = item.quantity || 1;
      const unitInclusive = Math.round(lineTotal / qty);

      return `
          <tr>
            <td colspan="2" class="bold text-left" style="padding-top: 3px;">${escapeHTML(item.productName)}</td>
          </tr>
          <tr>
            <td class="text-left" style="padding-left: 6px; width: 55%;">${qty} x ${money(unitInclusive)}</td>
            <td class="text-right" style="width: 45%;">${money(lineTotal)}</td>
          </tr>
        `;
    })
    .join("");
}

/**
 * Section body transaksi — layout/urutan selaras en-App-coffee (ITEM → TOTAL SALES → Payment Detail → pajak).
 * Retail: tanpa baris Service (SakuPOS - Retail).
 */
export function generateCustomerReceiptTransactionBody(
  sale: Sale,
  settings: ShopSettings,
): string {
  const currency = settings.currencySymbol || "Rp";
  const money = (val: number) => formatReceiptRp(val, currency);
  const inclusiveTotals = allocateRetailInclusiveLineTotals(sale);
  const itemRowsTable = buildReceiptItemRowsTable(sale, inclusiveTotals, money);
  const taxBreakdown = computeRetailReceiptTaxBreakdown(sale, settings);

  const paymentLines = buildReceiptPaymentDetailLines(sale);
  const paymentSum = paymentLines.reduce(
    (sum, line) => sum + Number(line.amount || 0),
    0,
  );
  const totalPayment =
    paymentSum > 0 ? paymentSum : Number(sale.totalAmount || 0);
  const changeAmount = Number(sale.changeAmount || 0);

  const paymentDetailRows = paymentLines
    .map(
      (line) => `
        <tr>
          <td class="text-left" style="width: 55%;">${escapeHTML(line.label)}</td>
          <td class="text-right" style="width: 45%;">${money(line.amount)}</td>
        </tr>
      `,
    )
    .join("");

  const changeRow =
    changeAmount > 0
      ? `
        <tr>
          <td class="text-left bold" style="width: 55%; font-size: 12px; padding-top: 2px;">CHANGE</td>
          <td class="text-right bold" style="width: 45%; font-size: 12px; padding-top: 2px;">${money(changeAmount)}</td>
        </tr>
      `
      : "";

  return `
    <div class="bold text-left" style="font-size: 11px; margin-bottom: 2px;">ITEM</div>

    <table>
      ${itemRowsTable}
    </table>

    <div class="dashed-line"></div>

    <table>
      <tr>
        <td class="text-left bold" style="width: 55%; font-size: 13px; padding-top: 3px;">TOTAL SALES</td>
        <td class="text-right bold" style="width: 45%; font-size: 13px; padding-top: 3px;">${money(sale.totalAmount)}</td>
      </tr>
    </table>

    <div class="dashed-line"></div>

    <div class="bold text-left" style="font-size: 11px; margin-bottom: 2px;">Payment Detail</div>

    <table>
      ${paymentDetailRows}
    </table>

    <div class="dashed-line"></div>

    <table>
      <tr>
        <td class="text-left bold" style="width: 55%; font-size: 12px;">TOTAL PAYMENT</td>
        <td class="text-right bold" style="width: 45%; font-size: 12px;">${money(totalPayment)}</td>
      </tr>
      ${changeRow}
    </table>

    <div class="dashed-line"></div>

    <div style="font-size: 9px; margin: 4px 0 6px;">* Harga sudah termasuk tax &amp; service</div>

    <table>
      <tr>
        <td class="text-left" style="width: 55%;">DPP</td>
        <td class="text-right" style="width: 45%;">${money(taxBreakdown.dpp)}</td>
      </tr>
      <tr>
        <td class="text-left" style="width: 55%;">Tax</td>
        <td class="text-right" style="width: 45%;">${money(taxBreakdown.tax)}</td>
      </tr>
    </table>
  `;
}

function buildSupplementaryReceiptSections(
  sale: Sale,
  settings: ShopSettings,
  maskedCard: string,
  mid: string,
  merchantName: string,
): string {
  const qrisRowsTable =
    (sale.paymentMode === "QRIS" || sale.paymentMode === "UPI") &&
    !sale.edcApprovalCode
      ? `
      <div class="dashed-line"></div>
      <div class="text-center receipt-section" style="font-size: 10px;">
        <div>Merchant: ${escapeHTML(settings.merchantName || settings.shopName)}</div>
        ${settings.upiId ? `<div>ID: ${escapeHTML(settings.upiId)}</div>` : ""}
        <div>${escapeHTML(settings.upiReceiptFooter || "Pembayaran QRIS Berhasil")}</div>
      </div>
    `
      : "";

  const wristbandRowsTable =
    sale.paymentMode === "Wristband" ||
    sale.paymentNote?.toLowerCase().includes("coin")
      ? `
      <div class="dashed-line"></div>
      <div class="text-center receipt-section" style="font-size: 10px;">
        <div class="bold">*** App COIN ***</div>
        ${sale.paymentNote ? `<div>${escapeHTML(sale.paymentNote)}</div>` : ""}
        <div class="bold">LUNAS</div>
      </div>
    `
      : "";

  const edcRowsTable =
    sale.edcApprovalCode || sale.edcCardNo || sale.edcRrn
      ? `
      <div class="dashed-line"></div>
      <div class="receipt-section" style="font-size: 10px; line-height: 1.45;">
        <div class="bold text-center">*** TRANSAKSI EDC ***</div>
        ${sale.edcBank ? `<div>Bank / Mesin: ${escapeHTML(sale.edcBank)}</div>` : ""}
        ${maskedCard ? `<div>No. Kartu: ${escapeHTML(maskedCard)}</div>` : ""}
        ${sale.edcApprovalCode ? `<div>Approval Code: <strong>${escapeHTML(sale.edcApprovalCode)}</strong></div>` : ""}
        ${sale.edcRrn ? `<div>RRN: ${escapeHTML(sale.edcRrn)}</div>` : ""}
        ${sale.edcTerminalId ? `<div>TID: ${escapeHTML(sale.edcTerminalId)}</div>` : ""}
        ${mid ? `<div>MID: ${escapeHTML(mid)}</div>` : ""}
        ${merchantName ? `<div>Merchant: ${escapeHTML(merchantName)}</div>` : ""}
        ${sale.edcBatchNumber ? `<div>Batch: ${escapeHTML(sale.edcBatchNumber)}</div>` : ""}
      </div>
    `
      : "";

  return `${edcRowsTable}${qrisRowsTable}${wristbandRowsTable}`;
}

/** Markup header struk thermal existing — jangan ubah teks/layout; hanya dipisah untuk compose body mock. */
function generateCustomerReceiptHeaderSection(
  sale: Sale,
  settings: ShopSettings,
  cashierName: string,
): string {
  const dateFormatted = new Date(sale.dateTime).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  const timeFormatted = new Date(sale.dateTime).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return `
    <div class="dashed-line"></div>

    <div class="text-center">
      <div style="font-size: 15px;" class="bold">${escapeHTML(settings.shopName || "SakuPOS - Retail")}</div>
      ${settings.address ? `<div style="font-size: 10px;">${escapeHTML(settings.address)}</div>` : ""}
      ${settings.phone ? `<div style="font-size: 10px;">Telp: ${escapeHTML(settings.phone)}</div>` : ""}
    </div>

    <div class="dashed-line"></div>

    <table>
      <tr>
        <td class="text-left">No: ${escapeHTML(sale.invoiceNumber)}</td>
        <td class="text-right">${dateFormatted} ${timeFormatted}</td>
      </tr>
      <tr>
        <td class="text-left" colspan="2">Kasir: <strong>${escapeHTML(cashierName)}</strong></td>
      </tr>
      ${
        sale.customerName
          ? `
      <tr>
        <td colspan="2" class="text-left">Pelanggan: ${escapeHTML(sale.customerName)}${sale.customerPhone ? ` (${escapeHTML(sale.customerPhone)})` : ""}</td>
      </tr>
      `
          : ""
      }
    </table>

    <div class="dashed-line"></div>
  `;
}

/** Markup footer struk thermal existing (NPWP + terima kasih) — jangan ubah teks/layout. */
function generateCustomerReceiptFooterSection(settings: ShopSettings): string {
  const [receiptTaxCollectorName, receiptTaxCollectorNpwp] =
    getReceiptFooterTaxCollectorLines(settings);
  return `
    <div class="dashed-line"></div>

    <div class="text-center receipt-footer" style="font-size: 10px; margin-top: 10px; line-height: 1.5;">
      <div style="font-size: 9px; font-weight: bold; line-height: 1.45;">
        ${escapeHTML(receiptTaxCollectorName)}
      </div>
      <div style="font-size: 9px; font-weight: bold; line-height: 1.45;">
        ${escapeHTML(receiptTaxCollectorNpwp)}
      </div>
      <div class="bold">*** Terima Kasih Telah Berbelanja ***</div>
      <div>Simpan struk ini sebagai bukti pembayaran sah</div>
      <div class="bold">SELAMAT BERTUALANG</div>
    </div>
  `;
}

/** CSS struk thermal retail — sama persis generateThermalDocumentHTML sebelum enhancement. */
export const CUSTOMER_THERMAL_RECEIPT_CSS = `
  @page {
    margin: 0;
    size: 80mm 297mm;
  }
  html, body {
    width: 72mm;
    margin: 0 auto;
    padding: 3mm 0;
    background: #ffffff;
    color: #000000;
    font-family: Arial, "Helvetica Neue", sans-serif;
    font-size: 11px;
    line-height: 1.45;
  }
  * {
    box-sizing: border-box;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  td, th {
    padding: 2px 0;
    vertical-align: top;
    font-size: 11px;
    word-wrap: break-word;
    color: #000000;
  }
  .text-center { text-align: center; }
  .text-right { text-align: right; }
  .text-left { text-align: left; }
  .bold { font-weight: bold; }
  .dashed-line {
    border-bottom: 1px dashed #000000;
    margin: 8px 0;
    height: 0;
  }
  .receipt-footer > div + div {
    margin-top: 5px;
  }
  .receipt-section {
    line-height: 1.45;
  }
`;

export const generateCustomerThermalReceiptBody = (
  sale: Sale,
  settings: ShopSettings,
  cashierName: string,
): string => {
  const mid = sale.edcMerchantId || settings.merchantId || "";
  const merchantName =
    sale.edcMerchantName || settings.merchantName || settings.shopName || "";
  const isCard = isCardPaymentMode(sale);
  const maskedCard =
    isCard && sale.edcCardNo ? formatMaskedCardNo(sale.edcCardNo) : "";

  return (
    generateCustomerReceiptHeaderSection(sale, settings, cashierName) +
    generateCustomerReceiptTransactionBody(sale, settings) +
    buildSupplementaryReceiptSections(
      sale,
      settings,
      maskedCard,
      mid,
      merchantName,
    ) +
    generateCustomerReceiptFooterSection(settings)
  );
};

export const generateCustomerThermalDocumentHTML = (
  contentHtml: string,
  title: string,
): string => `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${escapeHTML(title)}</title>
  <style>${CUSTOMER_THERMAL_RECEIPT_CSS}</style>
</head>
<body>
  ${contentHtml}
</body>
</html>`;
