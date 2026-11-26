import React, { useState, useRef, useEffect } from "react";
import {
  Sale,
  ShopSettings,
  DEFAULT_INCLUSIVE_TAX_NOTE,
  getReceiptFooterTaxCollectorLines,
} from "../types";
import {
  Printer,
  Download,
  X,
  CheckCircle,
  ShoppingBag,
  AlertCircle,
  Loader2,
  UserCheck,
} from "lucide-react";
import { jsPDF } from "jspdf";
import { SalesHistoryApiService } from "../services/salesHistoryApi.service";
import { sqliteDB } from "../db/sqliteStorage";
import {
  applyRetailInclusiveTaxToSale,
  DEFAULT_RETAIL_TAX_PERCENT,
} from "../utils/productPricing.util";

export interface InvoiceModalProps {
  sale: Sale | null;
  settings: ShopSettings;
  isOpen: boolean;
  onClose: () => void;
  autoPrint?: boolean;
}

export type ReceiptCopyType = "customer" | "merchant" | "both";

export const getReceiptCashierName = (sale: Sale): string => {
  return (
    sale.cashierName ||
    sqliteDB.getCurrentUser()?.name ||
    "Kasir"
  ).trim();
};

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

export const resolveAutoPrintReceiptCopy = (_sale?: Sale): ReceiptCopyType => {
  // ponytail: Struk tunggal standar kasir retail tanpa lembar ganda customer/merchant copy.
  return "customer";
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

const escapeHTML = (value: unknown): string => {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
};

export const formatPaymentMethodLabel = (sale: Sale): string => {
  // 1. Check Wristband / Store Coin
  if (
    sale.paymentMode === "Wristband" ||
    sale.paymentNote?.toLowerCase().includes("coin") ||
    sale.paymentNote?.toLowerCase().includes("wristband") ||
    sale.notes?.toLowerCase().includes("wristband") ||
    sale.notes?.toLowerCase().includes("coin")
  ) {
    return "Store Coin (Wristband NFC)";
  }

  // 2. Check QRIS
  if (sale.paymentMode === "QRIS" || sale.paymentMode === "UPI") {
    if (sale.edcBank) {
      return `QRIS (${sale.edcBank})`;
    }
    return "QRIS";
  }

  // 3. Check Debit Card (EDC)
  if (sale.paymentMode === "Card") {
    const bank = sale.edcBank ? ` (${sale.edcBank})` : "";
    return `Kartu Debit${bank}`;
  }

  // 4. Check Credit Card (EDC)
  if (sale.paymentMode === "Credit") {
    const bank = sale.edcBank ? ` (${sale.edcBank})` : "";
    return `Kartu Kredit${bank}`;
  }

  // 5. Check Cash
  if (sale.paymentMode === "Cash") {
    return "Tunai (Cash)";
  }

  // 6. Split Payment
  if (sale.paymentMode === "Split") {
    return "Split Payment";
  }

  return sale.paymentNote || sale.paymentMode || "Tunai";
};

const generateThermalReceiptBody = (
  sale: Sale,
  settings: ShopSettings,
  copyType: "customer" | "merchant",
): string => {
  sale = applyRetailInclusiveTaxToSale(sale, {
    defaultTaxPercent: settings.defaultTaxPercent,
    showTaxOnReceipt: settings.showTaxOnReceipt,
  });
  const currency = settings.currencySymbol || "Rp";
  const formatMoney = (val: number) =>
    `${currency} ${Number(val || 0).toLocaleString("id-ID")}`;

  const dateFormatted = new Date(sale.dateTime).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  const timeFormatted = new Date(sale.dateTime).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });

  const cashierName = getReceiptCashierName(sale);

  const itemRowsTable = sale.items
    .map(
      (item) => `
    <tr>
      <td colspan="2" class="bold text-left" style="padding-top: 3px;">${escapeHTML(item.productName)}</td>
    </tr>
    <tr>
      <td class="text-left" style="padding-left: 6px;">${item.quantity} x ${formatMoney(item.unitSellingPrice)}</td>
      <td class="text-right">${formatMoney(item.totalPrice)}</td>
    </tr>
  `,
    )
    .join("");

  const qrisRowsTable =
    (sale.paymentMode === "QRIS" || sale.paymentMode === "UPI") &&
    !sale.edcApprovalCode
      ? `
      <div class="dashed-line"></div>
      <div class="text-center" style="font-size: 10px;">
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
      <div class="text-center" style="font-size: 10px;">
        <div class="bold">*** App COIN ***</div>
        ${sale.paymentNote ? `<div>${escapeHTML(sale.paymentNote)}</div>` : ""}
        <div class="bold">LUNAS</div>
      </div>
    `
      : "";

  const mid = sale.edcMerchantId || settings.merchantId || "";
  const merchantName =
    sale.edcMerchantName || settings.merchantName || settings.shopName || "";

  const isCard = isCardPaymentMode(sale);
  const maskedCard =
    isCard && sale.edcCardNo ? formatMaskedCardNo(sale.edcCardNo) : "";

  const edcRowsTable =
    sale.edcApprovalCode || sale.edcCardNo || sale.edcRrn
      ? `
      <div class="dashed-line"></div>
      <div style="font-size: 10px; line-height: 1.4;">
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

  const showTax = settings.showTaxOnReceipt !== false;
  const taxPercent =
    typeof sale.taxPercent === "number" && sale.taxPercent > 0
      ? sale.taxPercent
      : DEFAULT_RETAIL_TAX_PERCENT;
  const taxAmount =
    sale.taxAmount > 0
      ? sale.taxAmount
      : Math.round((sale.subtotal - sale.discountAmount) * (taxPercent / 100));
  const roundingAmount = sale.roundingAmount || 0;
  const hasTaxBreakdown = showTax && taxPercent > 0;
  const inclusiveTaxNote =
    settings.inclusiveTaxNote || DEFAULT_INCLUSIVE_TAX_NOTE;
  const inclusiveNoteHtml =
    !showTax && !hasTaxBreakdown
      ? `
      <div class="dashed-line"></div>
      <div class="text-center" style="font-size: 9.5px; line-height: 1.35; padding: 3px 0; letter-spacing: 0.1px;">
        ${escapeHTML(inclusiveTaxNote).replace(/\n/g, "<br/>")}
      </div>
    `
      : "";

  const [receiptTaxCollectorName, receiptTaxCollectorNpwp] =
    getReceiptFooterTaxCollectorLines(settings);
  const copyFooter = `
    <div class="text-center" style="font-size: 10px; margin-top: 6px;">
      <div style="font-size: 9px; font-weight: bold; line-height: 1.3;">
        ${escapeHTML(receiptTaxCollectorName)}
      </div>
      <div style="font-size: 9px; font-weight: bold; margin-bottom: 3px; line-height: 1.3;">
        ${escapeHTML(receiptTaxCollectorNpwp)}
      </div>
      <div class="bold">*** Terima Kasih Telah Berbelanja ***</div>
      <div>Simpan struk ini sebagai bukti pembayaran sah</div>
      <div style="margin-top: 2px;">SELAMAT BERTUALANG</div>
    </div>
  `;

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

    <table>
      ${itemRowsTable}
    </table>

    <div class="dashed-line"></div>

    <table>
      <tr>
        <td class="text-left">Subtotal</td>
        <td class="text-right">${formatMoney(sale.subtotal)}</td>
      </tr>
      ${
        sale.discountAmount > 0
          ? `
        <tr>
          <td class="text-left">Diskon</td>
          <td class="text-right">-${formatMoney(sale.discountAmount)}</td>
        </tr>
      `
          : ""
      }
      ${
        hasTaxBreakdown
          ? `
        <tr>
          <td class="text-left">PPN (${taxPercent}%)</td>
          <td class="text-right">${formatMoney(taxAmount)}</td>
        </tr>
      `
          : ""
      }
      ${
        roundingAmount !== 0
          ? `
        <tr>
          <td class="text-left">Pembulatan</td>
          <td class="text-right">${formatMoney(roundingAmount)}</td>
        </tr>
      `
          : ""
      }
      <tr>
        <td class="text-left bold" style="font-size: 13px; padding-top: 3px;">TOTAL</td>
        <td class="text-right bold" style="font-size: 13px; padding-top: 3px;">${formatMoney(sale.totalAmount)}</td>
      </tr>
    </table>

    <div class="dashed-line"></div>

    <table>
      <tr>
        <td class="text-left">Pembayaran</td>
        <td class="text-right bold">${escapeHTML(formatPaymentMethodLabel(sale))}</td>
      </tr>
      ${
        sale.paymentMode === "Cash" && sale.receivedAmount > 0
          ? `
        <tr>
          <td class="text-left">Bayar</td>
          <td class="text-right">${formatMoney(sale.receivedAmount)}</td>
        </tr>
        <tr>
          <td class="text-left">Kembali</td>
          <td class="text-right">${formatMoney(sale.changeAmount)}</td>
        </tr>
      `
          : ""
      }
    </table>

    ${edcRowsTable}
    ${qrisRowsTable}
    ${wristbandRowsTable}
    ${inclusiveNoteHtml}

    <div class="dashed-line"></div>

    ${copyFooter}
  `;
};

const generateThermalDocumentHTML = (
  contentHtml: string,
  title: string,
): string => {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${escapeHTML(title)}</title>
  <style>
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
      line-height: 1.3;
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
      padding: 1px 0;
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
      margin: 4px 0;
    }
  </style>
</head>
<body>
  ${contentHtml}
</body>
</html>`;
};

const generateA4ReceiptBody = (
  sale: Sale,
  settings: ShopSettings,
  copyType: "customer" | "merchant",
): string => {
  sale = applyRetailInclusiveTaxToSale(sale, {
    defaultTaxPercent: settings.defaultTaxPercent,
    showTaxOnReceipt: settings.showTaxOnReceipt,
  });
  const currency = settings.currencySymbol || "Rp";
  const formatMoney = (val: number) =>
    `${currency} ${Number(val || 0).toLocaleString("id-ID")}`;

  const dateFormatted = new Date(sale.dateTime).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  const timeFormatted = new Date(sale.dateTime).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });

  const cashierName = getReceiptCashierName(sale);
  const showTax = settings.showTaxOnReceipt !== false;
  const taxPercent =
    typeof sale.taxPercent === "number" && sale.taxPercent > 0
      ? sale.taxPercent
      : DEFAULT_RETAIL_TAX_PERCENT;
  const taxAmount =
    sale.taxAmount > 0
      ? sale.taxAmount
      : Math.round((sale.subtotal - sale.discountAmount) * (taxPercent / 100));
  const roundingAmount = sale.roundingAmount || 0;
  const hasTaxBreakdown = showTax && taxPercent > 0;
  const mid = sale.edcMerchantId || settings.merchantId || "";
  const merchantName =
    sale.edcMerchantName || settings.merchantName || settings.shopName || "";
  const inclusiveTaxNote =
    settings.inclusiveTaxNote || DEFAULT_INCLUSIVE_TAX_NOTE;
  const isCard = isCardPaymentMode(sale);
  const maskedCard =
    isCard && sale.edcCardNo ? formatMaskedCardNo(sale.edcCardNo) : "";
  const [a4TaxCollectorName, a4TaxCollectorNpwp] =
    getReceiptFooterTaxCollectorLines(settings);

  return `
  <div class="center">
    <h2 style="margin: 2px 0 4px 0;">${escapeHTML(settings.shopName || "SakuPOS - Retail")}</h2>
    ${settings.address ? `<div>${escapeHTML(settings.address)}</div>` : ""}
    ${settings.phone ? `<div>Telp: ${escapeHTML(settings.phone)}</div>` : ""}
    ${settings.gstNumber ? `<div>NPWP/GST: ${escapeHTML(settings.gstNumber)}</div>` : ""}
  </div>

  <div class="divider"></div>

  <table>
    <tr>
      <td><strong>No:</strong> ${escapeHTML(sale.invoiceNumber)}</td>
      <td class="right">${dateFormatted} ${timeFormatted}</td>
    </tr>
    <tr>
      <td colspan="2"><strong>Kasir:</strong> ${escapeHTML(cashierName)}</td>
    </tr>
    ${
      sale.customerName
        ? `
      <tr>
        <td colspan="2"><strong>Pelanggan:</strong> ${escapeHTML(sale.customerName)}${sale.customerPhone ? ` (${escapeHTML(sale.customerPhone)})` : ""}</td>
      </tr>
    `
        : ""
    }
  </table>

  <div class="divider"></div>

  <table>
    <thead>
      <tr>
        <th>Produk</th>
        <th>Qty</th>
        <th class="right">Harga</th>
        <th class="right">Total</th>
      </tr>
    </thead>
    <tbody>
      ${sale.items
        .map(
          (item) => `
        <tr>
          <td>${escapeHTML(item.productName)}</td>
          <td>${item.quantity}</td>
          <td class="right">${formatMoney(item.unitSellingPrice)}</td>
          <td class="right bold">${formatMoney(item.totalPrice)}</td>
        </tr>
      `,
        )
        .join("")}
    </tbody>
  </table>

  <div class="divider"></div>

  <table>
    <tr>
      <td>Subtotal</td>
      <td class="right">${formatMoney(sale.subtotal)}</td>
    </tr>
    ${
      sale.discountAmount > 0
        ? `
      <tr>
        <td>Diskon</td>
        <td class="right">-${formatMoney(sale.discountAmount)}</td>
      </tr>
    `
        : ""
    }
    ${
      hasTaxBreakdown
        ? `
      <tr>
        <td>PPN (${taxPercent}%)</td>
        <td class="right">${formatMoney(taxAmount)}</td>
      </tr>
    `
        : ""
    }
    ${
      roundingAmount !== 0
        ? `
      <tr>
        <td>Pembulatan</td>
        <td class="right">${formatMoney(roundingAmount)}</td>
      </tr>
    `
        : ""
    }
    <tr class="grand-total">
      <td>TOTAL</td>
      <td class="right">${formatMoney(sale.totalAmount)}</td>
    </tr>
  </table>

  <div style="margin-top:10px;">
    Pembayaran: <strong>${escapeHTML(formatPaymentMethodLabel(sale))}</strong>
  </div>

  ${
    sale.paymentMode === "Wristband" ||
    sale.paymentNote?.toLowerCase().includes("coin")
      ? `
    <div style="margin-top:6px;font-size:12px;color:#92400e;background:#fef3c7;padding:6px 10px;border-radius:6px;border:1px solid #fde68a;">
      <strong>Store Coin:</strong> LUNAS ${sale.paymentNote ? `(${escapeHTML(sale.paymentNote)})` : ""}
    </div>
  `
      : ""
  }

  ${
    sale.edcApprovalCode || sale.edcCardNo || sale.edcRrn
      ? `
    <div style="margin-top:6px;font-size:12px;color:#334155;background:#f8fafc;padding:6px 10px;border-radius:6px;border:1px solid #e2e8f0;line-height:1.5;">
      <div><strong>*** TRANSAKSI EDC ***</strong></div>
      ${sale.edcBank ? `<div>Bank / Mesin: ${escapeHTML(sale.edcBank)}</div>` : ""}
      ${maskedCard ? `<div>No. Kartu: ${escapeHTML(maskedCard)}</div>` : ""}
      ${sale.edcApprovalCode ? `<div>Approval Code: <strong>${escapeHTML(sale.edcApprovalCode)}</strong></div>` : ""}
      ${sale.edcRrn ? `<div>RRN: ${escapeHTML(sale.edcRrn)}</div>` : ""}
      ${sale.edcTerminalId ? `<div>TID: ${escapeHTML(sale.edcTerminalId)}</div>` : ""}
      ${mid ? `<div>MID: ${escapeHTML(mid)}</div>` : ""}
      ${merchantName ? `<div>Merchant: ${escapeHTML(merchantName)}</div>` : ""}
    </div>
  `
      : ""
  }

  ${
    !showTax && !hasTaxBreakdown
      ? `
    <div style="margin-top:10px;font-size:10.5px;color:#475569;background:#f8fafc;padding:8px 12px;border-radius:6px;border:1px solid #e2e8f0;text-align:center;line-height:1.4;">
      ${escapeHTML(inclusiveTaxNote).replace(/\n/g, "<br/>")}
    </div>
  `
      : ""
  }

  ${
    sale.paymentMode === "Cash" && sale.receivedAmount > 0
      ? `
    <div>Bayar: ${formatMoney(sale.receivedAmount)}</div>
    <div>Kembali: ${formatMoney(sale.changeAmount)}</div>
  `
      : ""
  }

  <div style="margin-top:20px; display:flex; justify-content:space-between; font-size: 11px;">
    <div>
      <div style="font-weight: bold;">${escapeHTML(a4TaxCollectorName)}</div>
      <div style="font-weight: bold; margin-bottom: 3px;">${escapeHTML(a4TaxCollectorNpwp)}</div>
      <div>*** Terima Kasih Telah Berbelanja ***</div>
    </div>
    <div style="text-align:right;">
      <div>Kasir: <strong>${escapeHTML(cashierName)}</strong></div>
      <div style="margin-top:25px;">( .................................... )</div>
    </div>
  </div>
  `;
};

const generateA4DocumentHTML = (
  sale: Sale,
  settings: ShopSettings,
  copyType: "customer" | "merchant",
): string => {
  const body = generateA4ReceiptBody(sale, settings, copyType);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Receipt - ${escapeHTML(sale.invoiceNumber)} (${copyType})</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 13px;
      color: #000;
      background: #fff;
      margin: 0;
      line-height: 1.4;
    }
    * { box-sizing: border-box; color: #000 !important; }
    .center { text-align: center; }
    .right { text-align: right; }
    .bold { font-weight: 700; }
    .divider { border-bottom: 1px solid #000; margin: 8px 0; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 5px 0; vertical-align: top; }
    th { border-bottom: 1px solid #000; text-align: left; }
    .grand-total td {
      font-size: 16px;
      font-weight: 700;
      border-top: 1px solid #000;
      border-bottom: 1px solid #000;
    }
  </style>
</head>
<body>
  ${body}
</body>
</html>`;
};

export const generateSingleReceiptHTML = (
  sale: Sale,
  settings: ShopSettings,
  isThermal: boolean,
  copyType: "customer" | "merchant" = "customer",
): string => {
  if (isThermal) {
    const body = generateThermalReceiptBody(sale, settings, copyType);
    return generateThermalDocumentHTML(body, `Receipt ${sale.invoiceNumber}`);
  }
  return generateA4DocumentHTML(sale, settings, copyType);
};

export const generateCombinedPrintHTML = (
  sale: Sale,
  settings: ShopSettings,
  isThermal: boolean,
): string => {
  return generateSingleReceiptHTML(sale, settings, isThermal, "customer");
};

const generatePrintHTML = (
  sale: Sale,
  settings: ShopSettings,
  isThermal: boolean,
  copyType: ReceiptCopyType = "both",
): string => {
  if (copyType === "customer") {
    return generateSingleReceiptHTML(sale, settings, isThermal, "customer");
  }
  if (copyType === "merchant") {
    return generateSingleReceiptHTML(sale, settings, isThermal, "merchant");
  }
  return generateCombinedPrintHTML(sale, settings, isThermal);
};

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  sale,
  settings,
  isOpen,
  onClose,
  autoPrint = false,
}) => {
  const [printFormat, setPrintFormat] = useState<"thermal" | "a4">(
    settings.receiptType || "thermal",
  );
  const [printError, setPrintError] = useState<string | null>(null);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [displaySale, setDisplaySale] = useState<Sale | null>(null);
  const [isHydratingItems, setIsHydratingItems] = useState(false);
  const printableAreaRef = useRef<HTMLDivElement>(null);
  const hasAutoPrintedRef = useRef<boolean>(false);
  const receiptFooterTaxCollector = getReceiptFooterTaxCollectorLines(settings);

  useEffect(() => {
    if (!isOpen || !sale) {
      setDisplaySale(null);
      setIsHydratingItems(false);
      hasAutoPrintedRef.current = false;
      return;
    }
    setDisplaySale(
      applyRetailInclusiveTaxToSale(sale, {
        defaultTaxPercent: settings.defaultTaxPercent,
        showTaxOnReceipt: settings.showTaxOnReceipt,
      }),
    );
    setIsHydratingItems(true);
    void SalesHistoryApiService.hydrateSaleForReceipt(sale).then((hydrated) => {
      setDisplaySale(
        applyRetailInclusiveTaxToSale(hydrated, {
          defaultTaxPercent: settings.defaultTaxPercent,
          showTaxOnReceipt: settings.showTaxOnReceipt,
        }),
      );
      setIsHydratingItems(false);
    });
  }, [isOpen, sale]);

  // Handle direct automatic print on checkout completion
  useEffect(() => {
    if (
      isOpen &&
      sale &&
      autoPrint &&
      !hasAutoPrintedRef.current &&
      !isHydratingItems
    ) {
      hasAutoPrintedRef.current = true;
      const timer = setTimeout(() => {
        void handlePrint();
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [isOpen, sale, autoPrint, isHydratingItems]);

  if (!isOpen || !sale) return null;

  const receiptSale = displaySale ?? sale;
  const currency = settings.currencySymbol || "Rp";
  const formatMoney = (val: number) =>
    `${currency} ${Number(val || 0).toLocaleString("id-ID")}`;
  const cashierName = getReceiptCashierName(receiptSale);

  const handlePrint = async (_targetCopy: ReceiptCopyType = "customer") => {
    setPrintError(null);
    setIsPrinting(true);
    const isThermal = printFormat === "thermal";
    const isCash = receiptSale.paymentMode === "Cash";

    const receiptHtml = generateSingleReceiptHTML(
      receiptSale,
      settings,
      isThermal,
      "customer",
    );

    try {
      // If running inside Electron desktop app, print directly & silently without showing OS print dialog
      if ((window as any).electronAPI?.printReceipt) {
        const res = await (window as any).electronAPI.printReceipt({
          htmlContent: receiptHtml,
          silent: true,
          deviceName: settings.selectedPrinter || "",
          openCashDrawer: isCash,
          paymentMode: receiptSale.paymentMode,
        });
        if (!res?.success)
          setPrintError(res?.message || "Gagal mencetak struk.");
        return;
      }

      // Browser popup print fallback:
      const printWindow = window.open("", "_blank", "width=450,height=650");
      if (printWindow) {
        printWindow.document.open();
        printWindow.document.write(receiptHtml);
        printWindow.document.close();

        printWindow.onload = () => {
          setTimeout(() => {
            printWindow.focus();
            printWindow.print();
            setTimeout(() => {
              try {
                printWindow.close();
              } catch (e) {
                // Ignore if already closed
              }
            }, 500);
          }, 250);
        };
      } else {
        setPrintError(
          "Printed Error: Browser popup blocked. Please allow popup windows to print.",
        );
      }
    } catch (err: any) {
      setPrintError(
        `Printer Error: ${err?.message || "Terjadi kesalahan saat memproses pencetakan."}`,
      );
    } finally {
      setIsPrinting(false);
    }
  };

  const handleDownloadPDF = () => {
    setPrintError(null);
    const s = receiptSale;
    try {
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: printFormat === "thermal" ? [80, 220] : "a4",
      });

      const font = "helvetica";
      const [pdfTaxCollectorName, pdfTaxCollectorNpwp] =
        getReceiptFooterTaxCollectorLines(settings);

      const renderThermalPage = (footerNote: string) => {
        let y = 8;
        doc.setFont(font, "bold");
        doc.setFontSize(11);
        doc.text(settings.shopName || "SakuPOS - Retail", 40, y, { align: "center" });
        y += 5;

        doc.setFont(font, "normal");
        doc.setFontSize(8);
        if (settings.address) {
          const addrLines = doc.splitTextToSize(settings.address, 70);
          doc.text(addrLines, 40, y, { align: "center" });
          y += addrLines.length * 3.5;
        }
        if (settings.phone) {
          doc.text(`Telp: ${settings.phone}`, 40, y, { align: "center" });
          y += 4;
        }

        doc.line(5, y, 75, y);
        y += 5;

        doc.text(`No: ${s.invoiceNumber}`, 5, y);
        doc.text(new Date(s.dateTime).toLocaleDateString("id-ID"), 75, y, {
          align: "right",
        });
        y += 4;
        doc.setFont(font, "bold");
        doc.text(`Kasir: ${cashierName}`, 5, y);
        doc.setFont(font, "normal");
        y += 4;

        if (s.customerName) {
          doc.text(`Pelanggan: ${s.customerName}`, 5, y);
          y += 4;
        }

        doc.line(5, y, 75, y);
        y += 4;

        s.items.forEach((item) => {
          doc.setFont(font, "bold");
          doc.text(item.productName.substring(0, 32), 5, y);
          y += 3.5;
          doc.setFont(font, "normal");
          doc.text(
            `${item.quantity} x ${formatMoney(item.unitSellingPrice)}`,
            7,
            y,
          );
          doc.text(formatMoney(item.totalPrice), 75, y, { align: "right" });
          y += 4;
        });

        doc.line(5, y, 75, y);
        y += 4;

        doc.text(`Subtotal:`, 5, y);
        doc.text(formatMoney(s.subtotal), 75, y, { align: "right" });
        y += 4;

        if (s.discountAmount > 0) {
          doc.text(`Diskon:`, 5, y);
          doc.text(`-${formatMoney(s.discountAmount)}`, 75, y, {
            align: "right",
          });
          y += 4;
        }

        const showTax = settings.showTaxOnReceipt !== false;
        const hasTaxBreakdown =
          s.taxAmount > 0 || (showTax && (s.taxPercent ?? 0) > 0);
        if (hasTaxBreakdown) {
          const taxPercent =
            typeof s.taxPercent === "number" && s.taxPercent > 0
              ? s.taxPercent
              : DEFAULT_RETAIL_TAX_PERCENT;
          const taxAmt =
            s.taxAmount > 0
              ? s.taxAmount
              : Math.round(
                  (s.subtotal - s.discountAmount) * (taxPercent / 100),
                );
          doc.text(`PPN (${taxPercent}%):`, 5, y);
          doc.text(formatMoney(taxAmt), 75, y, { align: "right" });
          y += 4;
        }

        doc.setFont(font, "bold");
        doc.setFontSize(10);
        doc.text(`TOTAL:`, 45, y);
        doc.text(formatMoney(s.totalAmount), 75, y, { align: "right" });
        y += 5;

        doc.setFontSize(8);
        doc.setFont(font, "normal");
        doc.text(`Bayar: ${formatPaymentMethodLabel(s)}`, 5, y);
        if (s.paymentMode === "Cash" && s.receivedAmount) {
          doc.text(
            `Diterima: ${formatMoney(s.receivedAmount)} | Kembali: ${formatMoney(s.changeAmount)}`,
            75,
            y,
            { align: "right" },
          );
        }
        y += 5;

        if (s.edcApprovalCode || s.edcCardNo || s.edcRrn) {
          doc.setFontSize(7);
          doc.setFont(font, "bold");
          doc.text(`*** TRANSAKSI EDC ***`, 40, y, { align: "center" });
          y += 3.5;
          doc.setFont(font, "normal");
          if (s.edcBank) {
            doc.text(`Bank / Mesin: ${s.edcBank}`, 5, y);
            y += 3.5;
          }
          const isCardPdf = isCardPaymentMode(s);
          const maskedCardPdf =
            isCardPdf && s.edcCardNo ? formatMaskedCardNo(s.edcCardNo) : "";
          if (maskedCardPdf) {
            doc.text(`No. Kartu: ${maskedCardPdf}`, 5, y);
            y += 3.5;
          }
          if (s.edcApprovalCode) {
            doc.text(`Approval Code: ${s.edcApprovalCode}`, 5, y);
            y += 3.5;
          }
          if (s.edcRrn) {
            doc.text(`RRN: ${s.edcRrn}`, 5, y);
            y += 3.5;
          }
          const tid = s.edcTerminalId ? `TID: ${s.edcTerminalId}` : "";
          const midPdf =
            s.edcMerchantId || settings.merchantId
              ? `MID: ${s.edcMerchantId || settings.merchantId}`
              : "";
          if (tid || midPdf) {
            doc.text([tid, midPdf].filter(Boolean).join(" | "), 5, y);
            y += 3.5;
          }
        }

        if (!showTax && !hasTaxBreakdown) {
          doc.setFontSize(6.5);
          const inclusiveLines = doc.splitTextToSize(
            settings.inclusiveTaxNote || DEFAULT_INCLUSIVE_TAX_NOTE,
            70,
          );
          doc.text(inclusiveLines, 40, y, { align: "center" });
          y += inclusiveLines.length * 3 + 2;
        }

        y += 2;
        doc.setFont(font, "bold");
        doc.setFontSize(7);
        const footerNameLines = doc.splitTextToSize(pdfTaxCollectorName, 70);
        doc.text(footerNameLines, 40, y, { align: "center" });
        y += footerNameLines.length * 3;
        doc.text(pdfTaxCollectorNpwp, 40, y, { align: "center" });
        y += 4;
        doc.setFont(font, "normal");
        doc.setFontSize(8);
        doc.text(footerNote, 40, y, { align: "center" });
      };

      if (printFormat === "thermal") {
        renderThermalPage("*** Terima Kasih Telah Berbelanja ***");
      } else {
        // A4 Format (Single page official invoice)
        const renderA4Page = () => {
          let y = 15;
          doc.setFont(font, "bold");
          doc.setFontSize(16);
          doc.text(settings.shopName || "SakuPOS - Retail", 15, y);
          y += 6;

          doc.setFontSize(9);
          doc.setFont(font, "normal");
          if (settings.address) (doc.text(settings.address, 15, y), (y += 4));
          if (settings.phone)
            (doc.text(`Phone: ${settings.phone}`, 15, y), (y += 4));

          doc.setFont(font, "bold");
          doc.setFontSize(14);
          doc.text("FAKTUR PENJUALAN", 195, 18, { align: "right" });
          doc.setFontSize(10);
          doc.setFont(font, "normal");
          doc.text(`No Faktur: ${s.invoiceNumber}`, 195, 24, {
            align: "right",
          });
          doc.text(
            `Tanggal: ${new Date(s.dateTime).toLocaleString("id-ID")}`,
            195,
            29,
            { align: "right" },
          );
          doc.text(`Kasir: ${cashierName}`, 195, 34, { align: "right" });

          y += 6;
          doc.line(15, y, 195, y);
          y += 8;

          if (s.customerName) {
            doc.setFont(font, "bold");
            doc.text("Detail Pelanggan:", 15, y);
            y += 4;
            doc.setFont(font, "normal");
            doc.text(`Nama: ${s.customerName}`, 15, y);
            if (s.customerPhone)
              doc.text(`Telepon: ${s.customerPhone}`, 100, y);
            y += 8;
          }

          // Table Header
          doc.setFillColor(240, 240, 240);
          doc.rect(15, y, 180, 8, "F");
          doc.setFont(font, "bold");
          doc.text("#", 18, y + 5.5);
          doc.text("Nama Produk", 30, y + 5.5);
          doc.text("Harga Satuan", 120, y + 5.5);
          doc.text("Qty", 160, y + 5.5);
          doc.text("Total", 190, y + 5.5, { align: "right" });
          y += 10;

          doc.setFont(font, "normal");
          s.items.forEach((item, idx) => {
            doc.text(`${idx + 1}`, 18, y);
            doc.text(item.productName.substring(0, 40), 30, y);
            doc.text(formatMoney(item.unitSellingPrice), 120, y);
            doc.text(`${item.quantity}`, 160, y);
            doc.text(formatMoney(item.totalPrice), 190, y, { align: "right" });
            y += 6;
          });

          y += 4;
          doc.line(15, y, 195, y);
          y += 8;

          doc.text(`Subtotal:`, 140, y);
          doc.text(formatMoney(s.subtotal), 190, y, { align: "right" });
          y += 5;

          if (s.discountAmount > 0) {
            doc.text(`Diskon:`, 140, y);
            doc.text(`-${formatMoney(s.discountAmount)}`, 190, y, {
              align: "right",
            });
            y += 5;
          }

          const showTax = settings.showTaxOnReceipt !== false;
          const hasTaxBreakdown =
            s.taxAmount > 0 || (showTax && (s.taxPercent ?? 0) > 0);
          if (hasTaxBreakdown) {
            const taxPercent =
              typeof s.taxPercent === "number" && s.taxPercent > 0
                ? s.taxPercent
                : DEFAULT_RETAIL_TAX_PERCENT;
            const taxAmt =
              s.taxAmount > 0
                ? s.taxAmount
                : Math.round(
                    (s.subtotal - s.discountAmount) * (taxPercent / 100),
                  );
            doc.text(`PPN (${taxPercent}%):`, 140, y);
            doc.text(formatMoney(taxAmt), 190, y, { align: "right" });
            y += 5;
          }

          doc.setFont(font, "bold");
          doc.setFontSize(12);
          doc.text(`Grand Total:`, 140, y);
          doc.text(formatMoney(s.totalAmount), 190, y, { align: "right" });
          y += 10;

          doc.setFontSize(9);
          doc.setFont(font, "normal");
          doc.text(`Metode Pembayaran: ${formatPaymentMethodLabel(s)}`, 15, y);
          if (s.paymentMode === "Cash" && s.receivedAmount) {
            doc.text(
              `Diterima: ${formatMoney(s.receivedAmount)} | Kembalian: ${formatMoney(s.changeAmount)}`,
              15,
              y + 4,
            );
          }

          let noteY = y + 8;
          if (s.edcApprovalCode || s.edcCardNo || s.edcRrn) {
            const isCardPdf = isCardPaymentMode(s);
            const cardInfo =
              isCardPdf && s.edcCardNo
                ? ` | No. Kartu: ${formatMaskedCardNo(s.edcCardNo)}`
                : "";
            const edcLine = `*** TRANSAKSI EDC *** | Bank: ${s.edcBank || "Danamon"}${cardInfo} | Appr: ${s.edcApprovalCode || "OK"} | RRN: ${s.edcRrn || "-"}`;
            doc.text(edcLine, 15, noteY);
            noteY += 4;
            const tidMidLine = `TID: ${s.edcTerminalId || "-"} | MID: ${s.edcMerchantId || settings.merchantId || "-"}`;
            doc.text(tidMidLine, 15, noteY);
            noteY += 4;
          }
          if (!showTax && !hasTaxBreakdown) {
            const inclusiveLines = doc.splitTextToSize(
              settings.inclusiveTaxNote || DEFAULT_INCLUSIVE_TAX_NOTE,
              110,
            );
            doc.text(inclusiveLines, 15, noteY);
          }

          doc.setFont(font, "bold");
          doc.setFontSize(8);
          const a4FooterNameLines = doc.splitTextToSize(
            pdfTaxCollectorName,
            110,
          );
          doc.text(a4FooterNameLines, 15, y + 5);
          doc.text(
            pdfTaxCollectorNpwp,
            15,
            y + 5 + a4FooterNameLines.length * 4,
          );
          doc.setFont(font, "normal");
          doc.text(
            "*** Terima Kasih Telah Berbelanja ***",
            15,
            y + 10 + a4FooterNameLines.length * 4,
          );
          doc.text(`Kasir: ${cashierName}`, 195, y + 10, { align: "right" });
          doc.text("( .................................... )", 195, y + 25, {
            align: "right",
          });
        };

        renderA4Page();
      }

      doc.save(`${s.invoiceNumber}.pdf`);
    } catch (pdfErr: any) {
      console.error("[InvoicePDF] Error:", pdfErr);
      setPrintError(
        `Gagal membuat PDF: ${pdfErr?.message || "Terjadi kesalahan."}`,
      );
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in duration-150 my-auto">
        {/* Modal Top Toolbar */}
        <div className="no-print flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 rounded-xl">
              <CheckCircle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-800 dark:text-slate-100 text-base">
                Faktur {receiptSale.invoiceNumber}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <span>Transaksi Berhasil</span>
                <span>•</span>
                <span className="flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                  <UserCheck className="w-3.5 h-3.5" />
                  Kasir: {cashierName}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Format toggle */}
            <div className="bg-slate-200 dark:bg-slate-700 p-0.5 rounded-xl flex text-xs font-medium">
              <button
                onClick={() => setPrintFormat("thermal")}
                className={`px-2.5 py-1 rounded-lg transition ${
                  printFormat === "thermal"
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                }`}
              >
                Struk (80mm)
              </button>
              <button
                onClick={() => setPrintFormat("a4")}
                className={`px-2.5 py-1 rounded-lg transition ${
                  printFormat === "a4"
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                }`}
              >
                Faktur A4
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Visual Preview */}
        <div className="p-6 overflow-y-auto max-h-[65vh] bg-slate-50 dark:bg-slate-900/50">
          <div
            ref={printableAreaRef}
            className={`printable-area mx-auto bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 p-6 ${
              printFormat === "thermal"
                ? "max-w-[340px] text-xs font-sans"
                : "max-w-xl text-sm font-sans"
            }`}
          >
            {/* Header */}
            <div className="text-center pb-4 border-b border-dashed border-slate-300 dark:border-slate-600">
              <div className="flex justify-center items-center gap-2 mb-1">
                <ShoppingBag className="w-5 h-5 text-emerald-600 no-print" />
                <h2 className="font-bold text-lg text-slate-900 dark:text-slate-100 tracking-tight">
                  {settings.shopName}
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {settings.merchantName || "SakuPOS - Retail"}
              </p>
              {settings.address && (
                <p className="text-slate-500 dark:text-slate-400 text-xs mt-1">
                  {settings.address}
                </p>
              )}
              {settings.phone && (
                <p className="text-slate-500 dark:text-slate-400 text-xs">
                  Telp: {settings.phone}
                </p>
              )}
            </div>

            {/* Bill Meta */}
            <div className="py-3 border-b border-dashed border-slate-300 dark:border-slate-600 flex justify-between items-start text-xs text-slate-600 dark:text-slate-400">
              <div className="space-y-0.5">
                <p>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Faktur:
                  </span>{" "}
                  {receiptSale.invoiceNumber}
                </p>
                <p>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Kasir:
                  </span>{" "}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {cashierName}
                  </strong>
                </p>
                {receiptSale.customerName && (
                  <p>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Pelanggan:
                    </span>{" "}
                    {receiptSale.customerName}
                  </p>
                )}
              </div>
              <div className="text-right space-y-0.5">
                <p>
                  {new Date(receiptSale.dateTime).toLocaleDateString("id-ID")}
                </p>
                <p>
                  {new Date(receiptSale.dateTime).toLocaleTimeString("id-ID", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
            </div>

            {/* Itemized Table */}
            <div className="py-3 border-b border-dashed border-slate-300 dark:border-slate-600">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-xs">
                    <th className="pb-1 font-semibold">Produk</th>
                    <th className="pb-1 text-center font-semibold">Qty</th>
                    <th className="pb-1 text-right font-semibold">Harga</th>
                    <th className="pb-1 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                  {isHydratingItems && receiptSale.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-6 text-center text-slate-400"
                      >
                        <Loader2 className="w-5 h-5 animate-spin inline-block mr-2" />
                        Memuat item transaksi…
                      </td>
                    </tr>
                  ) : null}
                  {receiptSale.items.map((item, i) => (
                    <tr key={i} className="text-xs">
                      <td className="py-1.5 pr-1 font-medium text-slate-800 dark:text-slate-200 max-w-[120px] truncate">
                        {item.productName}
                      </td>
                      <td className="py-1.5 text-center">{item.quantity}</td>
                      <td className="py-1.5 text-right">
                        {formatMoney(item.unitSellingPrice)}
                      </td>
                      <td className="py-1.5 text-right font-semibold">
                        {formatMoney(item.totalPrice)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Calculation Totals */}
            <div className="py-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatMoney(receiptSale.subtotal)}</span>
              </div>
              {receiptSale.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-600 font-medium">
                  <span>Diskon</span>
                  <span>-{formatMoney(receiptSale.discountAmount)}</span>
                </div>
              )}
              {(receiptSale.taxAmount > 0 ||
                (settings.showTaxOnReceipt !== false &&
                  (receiptSale.taxPercent ?? 0) > 0)) && (
                <div className="flex justify-between">
                  <span>PPN ({receiptSale.taxPercent || 11}%)</span>
                  <span>
                    {formatMoney(
                      receiptSale.taxAmount ||
                        Math.round(
                          (receiptSale.subtotal - receiptSale.discountAmount) *
                            ((receiptSale.taxPercent || 11) / 100),
                        ),
                    )}
                  </span>
                </div>
              )}
              {receiptSale.roundingAmount !== 0 &&
                receiptSale.roundingAmount !== undefined && (
                  <div className="flex justify-between">
                    <span>Pembulatan</span>
                    <span>{formatMoney(receiptSale.roundingAmount)}</span>
                  </div>
                )}
              <div className="flex justify-between text-sm font-bold text-slate-900 dark:text-slate-100 pt-1 border-t border-slate-200 dark:border-slate-700">
                <span>TOTAL</span>
                <span>{formatMoney(receiptSale.totalAmount)}</span>
              </div>
            </div>

            {/* Payment info */}
            <div className="mt-2 p-2 rounded-lg bg-slate-100 dark:bg-slate-700/50 text-xs flex justify-between items-center text-slate-700 dark:text-slate-300">
              <span>
                Pembayaran:{" "}
                <strong>{formatPaymentMethodLabel(receiptSale)}</strong>
              </span>
              {receiptSale.paymentMode === "Cash" &&
                receiptSale.receivedAmount > 0 && (
                  <span>
                    Bayar: {formatMoney(receiptSale.receivedAmount)} | Kembali:{" "}
                    <strong>{formatMoney(receiptSale.changeAmount)}</strong>
                  </span>
                )}
              {(receiptSale.paymentMode === "QRIS" ||
                receiptSale.paymentMode === "UPI") && (
                <span className="text-emerald-600 dark:text-emerald-400 font-bold text-[11px]">
                  ✓ LUNAS VIA QRIS
                </span>
              )}
              {(receiptSale.paymentMode === "Wristband" ||
                receiptSale.paymentNote?.toLowerCase().includes("coin")) && (
                <span className="text-amber-600 dark:text-amber-400 font-bold text-[11px]">
                  ✓ LUNAS VIA App COIN
                </span>
              )}
              {(receiptSale.paymentMode === "Card" ||
                receiptSale.paymentMode === "Credit") && (
                <span className="text-emerald-600 dark:text-emerald-400 font-bold text-[11px]">
                  ✓ LUNAS VIA EDC{" "}
                  {receiptSale.edcBank ? receiptSale.edcBank.toUpperCase() : ""}
                </span>
              )}
            </div>

            {(receiptSale.paymentMode === "Wristband" ||
              receiptSale.paymentNote?.toLowerCase().includes("coin")) && (
              <div className="mt-1.5 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[10px] space-y-0.5 text-amber-900 dark:text-amber-200 font-mono">
                <div className="flex justify-between font-bold">
                  <span>App COIN (WRISTBAND NFC)</span>
                  <span className="text-amber-700 dark:text-amber-300">
                    LUNAS
                  </span>
                </div>
                {receiptSale.paymentNote && (
                  <div>{receiptSale.paymentNote}</div>
                )}
              </div>
            )}

            {(receiptSale.edcApprovalCode ||
              receiptSale.edcCardNo ||
              receiptSale.edcRrn) && (
              <div className="mt-1.5 p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[10px] space-y-0.5 text-emerald-900 dark:text-emerald-200 font-mono">
                <div className="flex justify-between font-bold">
                  <span>*** TRANSAKSI EDC ***</span>
                  <span className="text-emerald-700 dark:text-emerald-300">
                    {receiptSale.edcApprovalCode
                      ? `APPR: ${receiptSale.edcApprovalCode}`
                      : "LUNAS"}
                  </span>
                </div>
                {receiptSale.edcBank && (
                  <div>Bank / Mesin: {receiptSale.edcBank}</div>
                )}
                {isCardPaymentMode(receiptSale) && receiptSale.edcCardNo && (
                  <div>
                    No. Kartu: {formatMaskedCardNo(receiptSale.edcCardNo)}
                  </div>
                )}
                {receiptSale.edcApprovalCode && (
                  <div>Approval Code: {receiptSale.edcApprovalCode}</div>
                )}
                {receiptSale.edcRrn && <div>RRN: {receiptSale.edcRrn}</div>}
                {receiptSale.edcTerminalId && (
                  <div>TID: {receiptSale.edcTerminalId}</div>
                )}
                {(receiptSale.edcMerchantId || settings.merchantId) && (
                  <div>
                    MID: {receiptSale.edcMerchantId || settings.merchantId}
                  </div>
                )}
                {(receiptSale.edcMerchantName ||
                  settings.merchantName ||
                  settings.shopName) && (
                  <div>
                    Merchant:{" "}
                    {receiptSale.edcMerchantName ||
                      settings.merchantName ||
                      settings.shopName}
                  </div>
                )}
                {receiptSale.edcBatchNumber && (
                  <div>Batch: {receiptSale.edcBatchNumber}</div>
                )}
              </div>
            )}

            {settings.showTaxOnReceipt === false && (
              <div className="mt-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[10px] text-center text-slate-600 dark:text-slate-400 whitespace-pre-line leading-relaxed font-sans">
                {settings.inclusiveTaxNote || DEFAULT_INCLUSIVE_TAX_NOTE}
              </div>
            )}

            {(receiptSale.paymentMode === "QRIS" ||
              receiptSale.paymentMode === "UPI") &&
              !receiptSale.edcApprovalCode && (
                <div className="mt-1.5 p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[10px] space-y-0.5 text-emerald-900 dark:text-emerald-200">
                  <div className="flex justify-between font-semibold">
                    <span>
                      Merchant: {settings.merchantName || settings.shopName}
                    </span>
                    <span>Status: LUNAS</span>
                  </div>
                  {settings.upiId && (
                    <div className="font-mono">ID: {settings.upiId}</div>
                  )}
                  <div className="italic text-[9px] text-emerald-700 dark:text-emerald-400">
                    {settings.upiReceiptFooter || "Pembayaran QRIS Berhasil"}
                  </div>
                </div>
              )}

            {/* Receipt Footer */}
            <div className="text-center mt-4 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
              <p className="font-bold text-slate-800 dark:text-slate-200 text-[10px] leading-snug">
                {receiptFooterTaxCollector[0]}
              </p>
              <p className="font-bold text-slate-800 dark:text-slate-200 text-[10px] leading-snug mb-1">
                {receiptFooterTaxCollector[1]}
              </p>
              <p className="font-bold text-slate-700 dark:text-slate-300">
                *** Terima Kasih Telah Berbelanja ***
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Simpan struk ini sebagai bukti pembayaran sah
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5 font-semibold">
                SELAMAT BERTUALANG
              </p>
            </div>
          </div>
        </div>

        {/* Modal Action Buttons */}
        <div className="no-print p-4 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <span>
              Format struk resmi •{" "}
              <strong className="text-slate-700 dark:text-slate-300 block sm:inline">
                {receiptFooterTaxCollector[0]}
                <br className="hidden sm:inline" />
                {receiptFooterTaxCollector[1]}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownloadPDF}
              className="px-3 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 rounded-xl font-medium text-xs flex items-center gap-1.5 transition cursor-pointer"
              title="Unduh PDF Struk"
            >
              <Download className="w-3.5 h-3.5" />
              Simpan PDF
            </button>

            {/* Main Primary Action: Print Receipt */}
            <button
              disabled={isPrinting}
              onClick={() => handlePrint()}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-md hover:shadow-lg transition cursor-pointer disabled:opacity-50"
              title="Cetak struk penjualan"
            >
              {isPrinting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Mencetak...</span>
                </>
              ) : (
                <>
                  <Printer className="w-4 h-4" />
                  <span>Cetak Struk</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Printing / PDF Error Dialog */}
      {printError && (
        <div className="fixed inset-0 z-60 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl p-6 max-w-md w-full border border-rose-300 dark:border-rose-800 shadow-2xl space-y-4 animate-in fade-in zoom-in duration-150">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400">
              <AlertCircle className="w-7 h-7 shrink-0" />
              <h4 className="text-base font-bold">Pemberitahuan Pencetakan</h4>
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
              {printError}
            </p>
            <div className="flex justify-end pt-1">
              <button
                onClick={() => setPrintError(null)}
                className="px-4 py-2 bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900 rounded-xl text-xs font-bold hover:bg-slate-700 transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
