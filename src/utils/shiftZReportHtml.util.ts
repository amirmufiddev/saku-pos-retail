import type { CashRegisterShift, ShopSettings } from "../types";

export type ShiftReportCalc = {
  openingCash: number;
  totalCashSales: number;
  cashInTotal: number;
  cashOutTotal: number;
  safeDepositTotal: number;
  expectedCash: number;
};

export type ShiftReportBreakdown = {
  cashSales: number;
  upiSales: number;
  cardSales: number;
  creditSales: number;
  otherSales: number;
  totalSales: number;
};

export type ShiftReportSalesSummary = {
  orderCount: number;
  grossSales: number;
  discount: number;
  tax: number;
  netSales: number;
};

export type ShiftReportPaymentTrx = {
  cash: number;
  qris: number;
  edc: number;
  other: number;
};

export type ShiftReportPrintMeta = {
  terminalId?: string;
  siteCode?: string;
};

const escapeHTML = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const generateShiftReportHTML = (
  shift: CashRegisterShift,
  settings: ShopSettings,
  shiftCalc: ShiftReportCalc,
  breakdown: ShiftReportBreakdown,
  salesSummary: ShiftReportSalesSummary,
  meta: ShiftReportPrintMeta = {},
  paymentTrx?: ShiftReportPaymentTrx,
): string => {
  const formatRp = (num: number) =>
    `Rp ${Number(num || 0).toLocaleString("id-ID")}`;

  const openedDate = new Date(shift.startTime);
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, "0");
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const businessDate = `${openedDate.getDate()} ${months[openedDate.getMonth()]} ${openedDate.getFullYear()}`;
  const formattedPrint = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

  const siteCode =
    (meta.siteCode || import.meta.env.VITE_OUTLET_TRX_PREFIX || "POS")
      .toString()
      .trim()
      .toUpperCase() || "POS";
  const dateNum = `${openedDate.getFullYear()}${pad(openedDate.getMonth() + 1)}${pad(openedDate.getDate())}`;
  const shiftKey =
    shift.id
      .replace(/^shift[-_]?/i, "")
      .slice(0, 6)
      .toUpperCase() || "001";
  const eodNo = shift.id.startsWith("EOD")
    ? shift.id
    : `EOD-${siteCode.slice(0, 4)}-${dateNum}-${shiftKey}`;

  const terminalId =
    meta.terminalId ||
    (import.meta.env.VITE_TERMINAL_ID as string | undefined)?.trim() ||
    "TERM-01";

  const diff =
    shift.closingCash !== undefined && shift.expectedCash !== undefined
      ? shift.closingCash - shift.expectedCash
      : (shift.cashDifference ?? 0);

  const physicalCash = shift.closingCash ?? 0;
  const expectedCash = shift.expectedCash ?? shiftCalc.expectedCash;

  const dpp = Math.max(0, salesSummary.netSales - salesSummary.tax);
  const pb1 = salesSummary.tax;
  const serviceCharge = 0;
  const totalTaxService = pb1 + serviceCharge;

  const trx: ShiftReportPaymentTrx = paymentTrx ?? {
    cash: breakdown.cashSales > 0 ? Math.max(1, salesSummary.orderCount) : 0,
    qris: breakdown.upiSales > 0 ? 1 : 0,
    edc: breakdown.cardSales + breakdown.creditSales > 0 ? 1 : 0,
    other: breakdown.otherSales > 0 ? 1 : 0,
  };

  interface PaymentRow {
    name: string;
    trx: number;
    amount: number;
  }
  const paymentRows: PaymentRow[] = [];
  if (breakdown.cashSales > 0) {
    paymentRows.push({
      name: "CASH",
      trx: trx.cash || 1,
      amount: breakdown.cashSales,
    });
  }
  if (breakdown.upiSales > 0) {
    paymentRows.push({
      name: "QRIS",
      trx: trx.qris || 1,
      amount: breakdown.upiSales,
    });
  }
  const edcAmount = breakdown.cardSales + breakdown.creditSales;
  if (edcAmount > 0) {
    paymentRows.push({
      name: "EDC / CARD",
      trx: trx.edc || 1,
      amount: edcAmount,
    });
  }
  if (breakdown.otherSales > 0) {
    paymentRows.push({
      name: "OTHER",
      trx: trx.other || 1,
      amount: breakdown.otherSales,
    });
  }

  const totalPaymentTrx = paymentRows.reduce((sum, r) => sum + r.trx, 0);
  const totalPaymentAmount = paymentRows.reduce((sum, r) => sum + r.amount, 0);

  const varianceText =
    diff === 0 ? "Rp 0" : (diff > 0 ? "+" : "-") + formatRp(Math.abs(diff));

  const statusLabel =
    shift.status === "Closed" ? "CLOSED" : shift.status.toUpperCase();

  const notesSection = shift.notes?.trim()
    ? `
      <div class="dashed-line"></div>
      <div class="text-left" style="font-size: 10px; margin: 4px 0;">
        <span class="bold">NOTES:</span><br/>
        <span>${escapeHTML(shift.notes.trim())}</span>
      </div>
    `
    : "";

  const cashAdjustRows =
    shiftCalc.cashInTotal > 0 ||
    shiftCalc.cashOutTotal > 0 ||
    shiftCalc.safeDepositTotal > 0
      ? `
      ${shiftCalc.cashInTotal > 0 ? `<tr><td class="text-left">CASH IN</td><td class="text-right">+${formatRp(shiftCalc.cashInTotal)}</td></tr>` : ""}
      ${shiftCalc.cashOutTotal > 0 ? `<tr><td class="text-left">CASH OUT</td><td class="text-right">-${formatRp(shiftCalc.cashOutTotal)}</td></tr>` : ""}
      ${shiftCalc.safeDepositTotal > 0 ? `<tr><td class="text-left">SAFE DEPOSIT</td><td class="text-right">-${formatRp(shiftCalc.safeDepositTotal)}</td></tr>` : ""}
    `
      : "";

  const shopTitle = escapeHTML(settings.shopName || "SakuPOS - Retail");
  const companyLine = settings.companyName?.trim()
    ? `<div style="font-size: 11px;" class="bold">${escapeHTML(settings.companyName.trim())}</div>`
    : "";

  const paymentRowsHtml =
    paymentRows.length > 0
      ? paymentRows
          .map(
            (r, i) => `
        <tr>
          <td style="width: 8%;">${i + 1}</td>
          <td style="width: 44%;">${escapeHTML(r.name)}</td>
          <td class="text-center" style="width: 14%;">${r.trx}</td>
          <td class="text-right" style="width: 34%;">${formatRp(r.amount)}</td>
        </tr>`,
          )
          .join("")
      : `
        <tr>
          <td colspan="4" class="text-center" style="padding: 4px 0; font-size: 10px;">- TIDAK ADA TRANSAKSI -</td>
        </tr>`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>POS End Of Day Closing Summary ${escapeHTML(shift.id)}</title>
  <style>
    @page { margin: 0; size: 80mm auto; }
    html, body {
      width: 68mm;
      max-width: 68mm;
      margin: 0 auto;
      padding: 0 2mm 0 1mm;
      background: #ffffff;
      color: #000000;
      font-family: monospace;
      font-size: 11px;
      line-height: 1.35;
      overflow-x: hidden;
    }
    * { box-sizing: border-box; }
    table { width: 100%; max-width: 100%; border-collapse: collapse; table-layout: fixed; }
    td, th {
      padding: 2px 0;
      vertical-align: top;
      font-size: 11px;
      color: #000;
      font-family: monospace;
      word-wrap: break-word;
      overflow-wrap: anywhere;
    }
    .text-center { text-align: center; }
    .text-right { text-align: right; white-space: nowrap; }
    .text-left { text-align: left; }
    .bold { font-weight: bold; }
    .dashed-line { border-bottom: 1px dashed #000; margin: 5px 0; }
    .section-title { font-size: 12px; margin: 4px 0; letter-spacing: 0.5px; }
  </style>
</head>
<body>
  <div class="text-center">
    <div style="font-size: 15px;" class="bold">${shopTitle}</div>
    ${companyLine}
    ${settings.address ? `<div style="font-size: 9px; line-height: 1.25; margin-top: 2px;">${escapeHTML(settings.address)}</div>` : ""}
  </div>

  <div class="text-center bold" style="margin-top: 6px;">
    <div style="font-size: 13px; letter-spacing: 1px;">POS</div>
    <div style="font-size: 12px; letter-spacing: 0.5px;" class="bold">END OF DAY CLOSING SUMMARY</div>
  </div>

  <div class="dashed-line"></div>

  <table>
    <tr>
      <td class="text-left" style="width: 38%;">EOD NO</td>
      <td style="width: 4%;">:</td>
      <td class="text-left bold" style="width: 58%; font-size: 10px;">${escapeHTML(eodNo)}</td>
    </tr>
    <tr>
      <td class="text-left">BUSINESS DATE</td>
      <td>:</td>
      <td class="text-left">${escapeHTML(businessDate)}</td>
    </tr>
    <tr>
      <td class="text-left">SITE</td>
      <td>:</td>
      <td class="text-left">${escapeHTML(siteCode)}</td>
    </tr>
    <tr>
      <td class="text-left">POS</td>
      <td>:</td>
      <td class="text-left">${escapeHTML(terminalId)}</td>
    </tr>
    <tr>
      <td class="text-left">CASHIER</td>
      <td>:</td>
      <td class="text-left bold">${escapeHTML(shift.cashierName || "Kasir")}</td>
    </tr>
    <tr>
      <td class="text-left">PRINTED AT</td>
      <td>:</td>
      <td class="text-left">${escapeHTML(formattedPrint)}</td>
    </tr>
  </table>

  <div class="dashed-line"></div>

  <div class="text-center bold section-title">SALES SUMMARY</div>
  <table>
    <tr>
      <td class="text-left" style="width: 55%;">GROSS SALES</td>
      <td class="text-right" style="width: 45%;">${formatRp(salesSummary.grossSales)}</td>
    </tr>
    <tr>
      <td class="text-left">DISCOUNT</td>
      <td class="text-right">${salesSummary.discount > 0 ? `-${formatRp(salesSummary.discount)}` : "Rp 0"}</td>
    </tr>
    <tr>
      <td class="text-left">REFUND</td>
      <td class="text-right">Rp 0</td>
    </tr>
  </table>

  <div class="dashed-line"></div>

  <table>
    <tr>
      <td class="text-left bold">NET SALES</td>
      <td class="text-right bold">${formatRp(salesSummary.netSales)}</td>
    </tr>
    <tr>
      <td class="text-left">TOTAL TRANSACTIONS</td>
      <td class="text-right bold">${salesSummary.orderCount}</td>
    </tr>
  </table>

  <div class="dashed-line"></div>

  <div class="text-center bold section-title">TAX &amp; SERVICE SUMMARY</div>
  <table>
    <tr class="bold" style="font-size: 10px;">
      <td class="text-left" style="width: 60%;">Description</td>
      <td class="text-right" style="width: 40%;">Amount</td>
    </tr>
  </table>

  <div class="dashed-line"></div>

  <table>
    <tr>
      <td class="text-left" style="width: 60%;">DPP (Dasar Pengenaan Pajak)</td>
      <td class="text-right" style="width: 40%;">${formatRp(dpp)}</td>
    </tr>
    <tr>
      <td class="text-left">PPN / Tax (${settings.defaultTaxPercent || 11}%)</td>
      <td class="text-right">${formatRp(pb1)}</td>
    </tr>
    <tr>
      <td class="text-left">Service Charge</td>
      <td class="text-right">${formatRp(serviceCharge)}</td>
    </tr>
  </table>

  <div class="dashed-line"></div>

  <table>
    <tr class="bold">
      <td class="text-left" style="width: 60%;">TOTAL TAX &amp; SERVICE</td>
      <td class="text-right" style="width: 40%;">${formatRp(totalTaxService)}</td>
    </tr>
  </table>

  <div class="dashed-line"></div>

  <div class="text-center bold section-title">PAYMENT SUMMARY</div>
  <table>
    <tr class="bold" style="font-size: 10px;">
      <td style="width: 8%;">No</td>
      <td style="width: 44%;">Payment Method</td>
      <td class="text-center" style="width: 14%;">Trx</td>
      <td class="text-right" style="width: 34%;">Amount</td>
    </tr>
  </table>

  <div class="dashed-line"></div>

  <table>
    ${paymentRowsHtml}
  </table>

  <div class="dashed-line"></div>

  <table>
    <tr class="bold">
      <td style="width: 52%;">TOTAL PAYMENT</td>
      <td class="text-center" style="width: 14%;">${totalPaymentTrx}</td>
      <td class="text-right" style="width: 34%;">${formatRp(totalPaymentAmount)}</td>
    </tr>
  </table>

  <div class="dashed-line"></div>

  <div class="text-center bold section-title">CASH RECONCILIATION</div>
  <table>
    <tr>
      <td class="text-left" style="width: 55%;">OPENING FLOAT</td>
      <td class="text-right" style="width: 45%;">${formatRp(shiftCalc.openingCash)}</td>
    </tr>
    <tr>
      <td class="text-left">CASH SALES</td>
      <td class="text-right">${formatRp(shiftCalc.totalCashSales)}</td>
    </tr>
    ${cashAdjustRows}
    <tr>
      <td class="text-left">EXPECTED CASH</td>
      <td class="text-right">${formatRp(expectedCash)}</td>
    </tr>
    <tr>
      <td class="text-left">PHYSICAL CASH</td>
      <td class="text-right">${formatRp(physicalCash)}</td>
    </tr>
    <tr>
      <td class="text-left bold">VARIANCE</td>
      <td class="text-right bold">${varianceText}</td>
    </tr>
  </table>

  ${notesSection}

  <div class="dashed-line"></div>

  <div style="border: 1px solid #000; text-align: center; padding: 4px 0; margin: 8px 12px; font-weight: bold; font-size: 11px; letter-spacing: 0.5px;">
    STATUS: ${escapeHTML(statusLabel)}
  </div>

  <table style="margin-top: 18px; margin-bottom: 5px; width: 100%;">
    <tr>
      <td class="text-center" style="width: 45%; font-size: 10px;">Kasir</td>
      <td style="width: 10%;"></td>
      <td class="text-center" style="width: 45%; font-size: 10px;">Supervisor / PIC</td>
    </tr>
    <tr>
      <td class="text-center" style="padding-top: 35px; white-space: nowrap; font-size: 10px;">( ___________ )</td>
      <td></td>
      <td class="text-center" style="padding-top: 35px; white-space: nowrap; font-size: 10px;">( ___________ )</td>
    </tr>
    <tr>
      <td class="text-center" style="font-size: 9px; padding-top: 2px;">${escapeHTML(shift.cashierName || "Kasir")}</td>
      <td></td>
      <td class="text-center" style="font-size: 9px; padding-top: 2px;">&nbsp;</td>
    </tr>
  </table>
</body>
</html>`;
};

/** Body HTML saja untuk pratinjau di modal (tanpa iframe full document). */
export const SHIFT_Z_REPORT_PREVIEW_STYLES = `
.preview-root { font-family: monospace; font-size: 11px; color: #000; }
.preview-root table { width: 100%; max-width: 100%; border-collapse: collapse; table-layout: fixed; }
.preview-root td, .preview-root th {
  padding: 2px 0; vertical-align: top; font-size: 11px;
  word-wrap: break-word; overflow-wrap: anywhere;
}
.preview-root .text-right { text-align: right; white-space: nowrap; }
.preview-root .text-left { text-align: left; }
.preview-root .text-center { text-align: center; }
.preview-root .bold { font-weight: bold; }
.preview-root .section-title { font-size: 12px; margin: 4px 0; letter-spacing: 0.5px; }
.preview-root .dashed-line { border-bottom: 1px dashed #000; margin: 5px 0; }
`;

export const wrapShiftReportPreviewHtml = (bodyHtml: string): string =>
  `<style>${SHIFT_Z_REPORT_PREVIEW_STYLES}</style><div class="preview-root">${bodyHtml}</div>`;

export const extractShiftReportBodyHtml = (fullHtml: string): string => {
  const match = fullHtml.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  return match ? match[1].trim() : fullHtml;
};

export const buildShiftReportPrintPayload = (
  shift: CashRegisterShift,
  settings: ShopSettings,
  shiftCalc: ShiftReportCalc,
  breakdown: ShiftReportBreakdown,
  salesSummary: ShiftReportSalesSummary,
  paymentTrx: ShiftReportPaymentTrx,
  meta?: ShiftReportPrintMeta,
): string =>
  generateShiftReportHTML(
    shift,
    settings,
    shiftCalc,
    breakdown,
    salesSummary,
    meta,
    paymentTrx,
  );
