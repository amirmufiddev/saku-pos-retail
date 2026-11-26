import React, { useState, useRef, useEffect, useMemo } from "react";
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
import html2canvas from "html2canvas";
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

import {
  generateCustomerThermalDocumentHTML,
  generateCustomerThermalReceiptBody,
  isCardPaymentMode,
  formatMaskedCardNo,
  buildReceiptPaymentDetailLines,
} from "../utils/customerReceiptHtml.util";

export const resolveAutoPrintReceiptCopy = (_sale?: Sale): ReceiptCopyType => {
  // ponytail: Struk tunggal standar kasir retail tanpa lembar ganda customer/merchant copy.
  return "customer";
};

export { isCardPaymentMode, formatMaskedCardNo };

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
  _copyType: "customer" | "merchant",
): string => {
  const cashierName = getReceiptCashierName(sale);
  return generateCustomerThermalReceiptBody(sale, settings, cashierName);
};

const generateThermalDocumentHTML = (
  contentHtml: string,
  title: string,
): string => generateCustomerThermalDocumentHTML(contentHtml, title);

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
  const normalized = applyRetailInclusiveTaxToSale(sale, {
    defaultTaxPercent: settings.defaultTaxPercent,
    showTaxOnReceipt: settings.showTaxOnReceipt,
  });
  if (isThermal) {
    const body = generateThermalReceiptBody(normalized, settings, copyType);
    return generateThermalDocumentHTML(body, `Receipt ${sale.invoiceNumber}`);
  }
  return generateA4DocumentHTML(normalized, settings, copyType);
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

/** Lebar viewport saat render HTML struk → PDF (selaras CSS 72mm thermal / A4). */
const THERMAL_RECEIPT_WINDOW_WIDTH_PX = 272;
const A4_RECEIPT_WINDOW_WIDTH_PX = 794;

const waitForReceiptIframeReady = (iframe: HTMLIFrameElement): Promise<void> =>
  new Promise((resolve) => {
    const finish = () =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    if (iframe.contentWindow?.document.readyState === "complete") {
      finish();
      return;
    }
    iframe.addEventListener("load", finish, { once: true });
  });

/** html2canvas tidak mendukung oklch() dari stylesheet app (Tailwind v4). */
const sanitizeDocumentForHtml2Canvas = (doc: Document): void => {
  doc
    .querySelectorAll('link[rel="stylesheet"]')
    .forEach((link) => link.remove());
  doc.querySelectorAll("style").forEach((styleEl) => {
    const text = styleEl.textContent;
    if (!text || !/oklch\s*\(/i.test(text)) return;
    styleEl.textContent = text
      .replace(/oklch\([^)]*\)/gi, "#000000")
      .replace(/color-mix\([^)]*\)/gi, "#000000");
  });
  doc.documentElement.style.setProperty("color", "#000000");
  doc.documentElement.style.setProperty("background-color", "#ffffff");
  if (doc.body) {
    doc.body.style.setProperty("color", "#000000");
    doc.body.style.setProperty("background-color", "#ffffff");
  }
};

const forceLegacyColorsOnTree = (root: HTMLElement): void => {
  const nodes = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
  for (const el of nodes) {
    el.style.setProperty("color", "#000000", "important");
    el.style.setProperty("border-color", "#000000", "important");
    el.style.setProperty(
      "background-color",
      el === root && root.tagName === "BODY" ? "#ffffff" : "transparent",
      "important",
    );
  }
};

/** Ruang ekstra bawah saat raster HTML → canvas/PDF (hindari teks footer terpotong). */
const PDF_CAPTURE_BOTTOM_PADDING_PX = 36;
const PDF_PAGE_BOTTOM_MARGIN_MM = 8;

/** PDF unduhan memakai HTML struk cetak yang sama (generateSingleReceiptHTML). */
export async function saveReceiptPdfFromPrintHtml(
  html: string,
  invoiceNumber: string,
  format: "thermal" | "a4",
): Promise<void> {
  const isThermal = format === "thermal";
  const windowWidth = isThermal
    ? THERMAL_RECEIPT_WINDOW_WIDTH_PX
    : A4_RECEIPT_WINDOW_WIDTH_PX;
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.style.cssText =
    "position:fixed;left:-10000px;top:0;border:0;visibility:hidden;";
  iframe.style.width = `${windowWidth}px`;
  iframe.srcdoc = html;
  document.body.appendChild(iframe);

  try {
    await waitForReceiptIframeReady(iframe);
    const win = iframe.contentWindow;
    const doc = win?.document;
    const body = doc?.body;
    if (!win || !doc || !body) {
      throw new Error("Gagal menyiapkan struk untuk PDF.");
    }

    sanitizeDocumentForHtml2Canvas(doc);
    body.style.paddingBottom = `${PDF_CAPTURE_BOTTOM_PADDING_PX}px`;
    body.style.boxSizing = "border-box";

    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );

    const contentHeightPx = Math.max(
      body.scrollHeight,
      body.offsetHeight,
      doc.documentElement.scrollHeight,
      doc.documentElement.offsetHeight,
      1,
    );
    const captureHeightPx = contentHeightPx + PDF_CAPTURE_BOTTOM_PADDING_PX;

    const pageWidthMm = isThermal ? 80 : 210;
    const marginX = isThermal ? 4 : 10;
    const targetWidthMm = isThermal ? 72 : 190;

    const canvas = await html2canvas(body, {
      scale: 2,
      backgroundColor: "#ffffff",
      useCORS: true,
      logging: false,
      windowWidth,
      width: body.scrollWidth,
      height: captureHeightPx,
      scrollX: 0,
      scrollY: 0,
      onclone: (clonedDoc) => {
        sanitizeDocumentForHtml2Canvas(clonedDoc);
        if (clonedDoc.body) {
          clonedDoc.body.style.paddingBottom = `${PDF_CAPTURE_BOTTOM_PADDING_PX}px`;
          clonedDoc.body.style.boxSizing = "border-box";
          clonedDoc.body.style.lineHeight = "1.5";
          clonedDoc
            .querySelectorAll<HTMLElement>(".dashed-line")
            .forEach((el) => {
              el.style.margin = "10px 0";
            });
          clonedDoc
            .querySelectorAll<HTMLElement>(".receipt-footer > div")
            .forEach((el) => {
              el.style.marginTop = el.previousElementSibling ? "6px" : "0";
            });
          forceLegacyColorsOnTree(clonedDoc.body);
        }
      },
    });

    const imgHeightMm = (canvas.height / canvas.width) * targetWidthMm;
    const pdfPageHeightMm = imgHeightMm + PDF_PAGE_BOTTOM_MARGIN_MM;
    const pdfFormat: string | number[] = isThermal
      ? [pageWidthMm, Math.max(80, pdfPageHeightMm)]
      : pdfPageHeightMm > 297
        ? [210, pdfPageHeightMm]
        : "a4";

    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: pdfFormat,
    });

    pdf.addImage(
      canvas.toDataURL("image/png"),
      "PNG",
      marginX,
      0,
      targetWidthMm,
      imgHeightMm,
      undefined,
      "FAST",
    );

    pdf.save(`${invoiceNumber}.pdf`);
  } finally {
    iframe.remove();
  }
}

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
  const [isSavingPdf, setIsSavingPdf] = useState(false);
  const [displaySale, setDisplaySale] = useState<Sale | null>(null);
  const [isHydratingItems, setIsHydratingItems] = useState(false);
  const printableAreaRef = useRef<HTMLDivElement>(null);
  const autoPrintedSaleIdRef = useRef<string | null>(null);
  const receiptFooterTaxCollector = getReceiptFooterTaxCollectorLines(settings);

  useEffect(() => {
    if (!isOpen || !sale) {
      setDisplaySale(null);
      setIsHydratingItems(false);
      autoPrintedSaleIdRef.current = null;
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
    const saleId = sale?.id;
    if (
      isOpen &&
      sale &&
      saleId &&
      autoPrint &&
      autoPrintedSaleIdRef.current !== saleId &&
      !isHydratingItems
    ) {
      autoPrintedSaleIdRef.current = saleId;
      const timer = setTimeout(() => {
        void handlePrint();
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [isOpen, sale, autoPrint, isHydratingItems]);

  const previewSale = displaySale ?? sale;
  const thermalReceiptPreviewHtml = useMemo(() => {
    if (!previewSale) return "";
    return generateCustomerThermalReceiptBody(
      previewSale,
      settings,
      getReceiptCashierName(previewSale),
    );
  }, [previewSale, settings]);

  if (!isOpen || !sale) return null;

  const receiptSale = displaySale ?? sale;
  const currency = settings.currencySymbol || "Rp";
  const formatMoney = (val: number) =>
    `${currency} ${Number(val || 0).toLocaleString("id-ID")}`;
  const cashierName = getReceiptCashierName(receiptSale);
  const previewPaymentLines = buildReceiptPaymentDetailLines(receiptSale);
  const previewTotalPayment =
    previewPaymentLines.reduce((s, l) => s + l.amount, 0) ||
    receiptSale.totalAmount;
  const previewDpp = Math.max(
    0,
    receiptSale.subtotal - (receiptSale.discountAmount || 0),
  );
  const previewTaxPercent =
    typeof receiptSale.taxPercent === "number" && receiptSale.taxPercent > 0
      ? receiptSale.taxPercent
      : DEFAULT_RETAIL_TAX_PERCENT;
  const previewTaxAmount =
    receiptSale.taxAmount > 0
      ? receiptSale.taxAmount
      : Math.round(previewDpp * (previewTaxPercent / 100));
  const showPreviewTax =
    settings.showTaxOnReceipt !== false && previewTaxPercent > 0;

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

  const handleDownloadPDF = async () => {
    setPrintError(null);
    const s = receiptSale;
    setIsSavingPdf(true);
    try {
      const isThermal = printFormat === "thermal";
      const receiptHtml = generateSingleReceiptHTML(
        s,
        settings,
        isThermal,
        "customer",
      );
      await saveReceiptPdfFromPrintHtml(
        receiptHtml,
        s.invoiceNumber,
        printFormat,
      );
    } catch (pdfErr: unknown) {
      const message =
        pdfErr instanceof Error ? pdfErr.message : "Terjadi kesalahan.";
      console.error("[InvoicePDF] Error:", pdfErr);
      setPrintError(`Gagal membuat PDF: ${message}`);
    } finally {
      setIsSavingPdf(false);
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

        {/* Modal Visual Preview — thermal = HTML struk cetak (sama generateCustomerThermalReceiptBody) */}
        <div className="p-6 overflow-y-auto max-h-[65vh] bg-slate-50 dark:bg-slate-900/50 flex justify-center">
          <div
            ref={printableAreaRef}
            className={`printable-area mx-auto bg-white rounded-xl shadow-sm border border-slate-200 p-6 ${
              printFormat === "thermal"
                ? "max-w-[340px] text-[11px] leading-snug font-sans h-fit text-black [&_.dashed-line]:border-b [&_.dashed-line]:border-dashed [&_.dashed-line]:border-slate-800 [&_.dashed-line]:my-1 [&_table]:w-full [&_table]:border-collapse [&_table]:table-fixed [&_.text-right]:text-right [&_.text-left]:text-left [&_.bold]:font-bold [&_.text-center]:text-center"
                : "max-w-xl text-sm font-sans text-slate-800 dark:text-slate-200 dark:bg-slate-800 dark:border-slate-700"
            }`}
          >
            {printFormat === "thermal" ? (
              isHydratingItems && receiptSale.items.length === 0 ? (
                <div className="py-6 text-center text-slate-400 text-xs">
                  <Loader2 className="w-5 h-5 animate-spin inline-block mr-2" />
                  Memuat item transaksi…
                </div>
              ) : (
                <div
                  dangerouslySetInnerHTML={{
                    __html: thermalReceiptPreviewHtml,
                  }}
                />
              )
            ) : (
              <>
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

                {/* Bill Meta — selaras struk cetak lama */}
                <div className="py-3 border-b border-dashed border-slate-300 dark:border-slate-600 flex justify-between items-start text-xs text-slate-600 dark:text-slate-400">
                  <div className="space-y-0.5">
                    <p>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        No:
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
                      {new Date(receiptSale.dateTime).toLocaleDateString(
                        "id-ID",
                      )}
                    </p>
                    <p>
                      {new Date(receiptSale.dateTime).toLocaleTimeString(
                        "id-ID",
                        { hour: "2-digit", minute: "2-digit" },
                      )}
                    </p>
                  </div>
                </div>

                {/* Items — format baris lama (nama + qty x harga | total) */}
                <div className="py-3 border-b border-dashed border-slate-300 dark:border-slate-600 space-y-2">
                  {isHydratingItems && receiptSale.items.length === 0 ? (
                    <div className="py-6 text-center text-slate-400 text-xs">
                      <Loader2 className="w-5 h-5 animate-spin inline-block mr-2" />
                      Memuat item transaksi…
                    </div>
                  ) : null}
                  {receiptSale.items.map((item, i) => (
                    <div key={i} className="text-xs">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        {item.productName}
                      </p>
                      <div className="flex justify-between pl-1.5 text-slate-600 dark:text-slate-400">
                        <span>
                          {item.quantity} x {formatMoney(item.unitSellingPrice)}
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {formatMoney(item.totalPrice)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="py-3 border-b border-dashed border-slate-300 dark:border-slate-600 space-y-1 text-xs text-slate-600 dark:text-slate-400">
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
                  {showPreviewTax && (
                    <div className="flex justify-between">
                      <span>PPN ({previewTaxPercent}%)</span>
                      <span>{formatMoney(previewTaxAmount)}</span>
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
                    <span>Total Sales</span>
                    <span>{formatMoney(receiptSale.totalAmount)}</span>
                  </div>
                </div>

                <div className="py-3 border-b border-dashed border-slate-300 dark:border-slate-600 space-y-1 text-xs">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    Payment Detail
                  </p>
                  {previewPaymentLines.map((line, idx) => (
                    <div
                      key={idx}
                      className="flex justify-between text-slate-600 dark:text-slate-400"
                    >
                      <span>{line.label}</span>
                      <span>{formatMoney(line.amount)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between font-bold text-slate-900 dark:text-slate-100 pt-1 border-t border-slate-200 dark:border-slate-700">
                    <span>Total Payment</span>
                    <span>{formatMoney(previewTotalPayment)}</span>
                  </div>
                  {receiptSale.changeAmount > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>Change</span>
                      <span>{formatMoney(receiptSale.changeAmount)}</span>
                    </div>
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
                    {isCardPaymentMode(receiptSale) &&
                      receiptSale.edcCardNo && (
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

                {showPreviewTax ? (
                  <div className="py-2 text-[10px] text-slate-600 dark:text-slate-400 space-y-0.5 border-b border-dashed border-slate-300 dark:border-slate-600">
                    <p>* Harga sudah termasuk PPN</p>
                    <div className="flex justify-between">
                      <span>DPP</span>
                      <span>{formatMoney(previewDpp)}</span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[10px] text-left text-slate-600 dark:text-slate-400 whitespace-pre-line leading-relaxed font-sans">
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
                        {settings.upiReceiptFooter ||
                          "Pembayaran QRIS Berhasil"}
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
              </>
            )}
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
              type="button"
              disabled={isSavingPdf}
              onClick={() => void handleDownloadPDF()}
              className="px-3 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 rounded-xl font-medium text-xs flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              title="Unduh PDF Struk"
            >
              {isSavingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {isSavingPdf ? "Menyimpan…" : "Simpan PDF"}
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
