/**
 * Harga retail ERP: final (inklusif PPN) vs DPP (dasar pengenaan pajak).
 * Tarif PPN diambil dari product sync. Lokal 11% hanya cadangan.
 */

import type { Sale, SaleItem } from "../types";

export const DEFAULT_RETAIL_TAX_PERCENT = 11;

/** Pembulatan rupiah: ≥0,5 naik, <0,5 turun (Math.round). */
export function roundIdr(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value);
}

function inclusiveFactor(taxPercent: number): number {
  return 1 + Math.max(0, taxPercent) / 100;
}

function readPricingObject(it: any): Record<string, unknown> | null {
  if (!it || typeof it !== "object") return null;
  const pricingObj =
    it.pricing && typeof it.pricing === "object" ? it.pricing : null;
  return pricingObj as Record<string, unknown> | null;
}

function readOptionalNonNegNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n;
}

function normalizeTaxPercent(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) return 0;
  const rounded = Math.round(raw * 100) / 100;
  const nearestInt = Math.round(rounded);
  if (Math.abs(rounded - nearestInt) < 0.05) return nearestInt;
  return rounded;
}

function sumTaxRatesFromBreakdown(rows: unknown): number | undefined {
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const rates = rows
    .filter((row) => {
      if (!row || typeof row !== "object") return false;
      const type = String(
        (row as { type?: unknown; adjustment_type?: unknown }).type ??
          (row as { adjustment_type?: unknown }).adjustment_type ??
          "",
      ).toLowerCase();
      return !type || type === "tax";
    })
    .map((row) => readOptionalNonNegNumber((row as { rate?: unknown }).rate))
    .filter((n): n is number => n !== undefined);
  if (rates.length === 0) return undefined;
  return normalizeTaxPercent(rates.reduce((sum, n) => sum + n, 0));
}

/** Tarif PPN dari payload product sync. Undefined jika payload tidak membawa pajak. */
export function resolveProductTaxPercent(it: any): number | undefined {
  if (!it || typeof it !== "object") return undefined;
  const pricingObj = readPricingObject(it);

  const explicit = readOptionalNonNegNumber(
    it.tax_rate ??
      it.tax_percent ??
      it.taxPercent ??
      pricingObj?.tax_rate ??
      pricingObj?.tax_percent,
  );
  if (explicit !== undefined && explicit > 0)
    return normalizeTaxPercent(explicit);

  const fromBreakdown =
    sumTaxRatesFromBreakdown(it.tax_breakdown) ??
    sumTaxRatesFromBreakdown(
      it.adjustment_details && typeof it.adjustment_details === "object"
        ? (it.adjustment_details as { tax_detail?: unknown }).tax_detail
        : undefined,
    );
  if (fromBreakdown !== undefined && fromBreakdown > 0) return fromBreakdown;

  const taxAmt = readOptionalNonNegNumber(pricingObj?.tax);
  const dpp = readOptionalNonNegNumber(
    pricingObj?.dpp_after_disc ??
      pricingObj?.dpp ??
      it.dpp_after_disc ??
      it.dpp,
  );
  if (taxAmt !== undefined && dpp !== undefined && dpp > 0 && taxAmt > 0) {
    return normalizeTaxPercent((taxAmt / dpp) * 100);
  }

  if (explicit === 0) return 0;
  return undefined;
}

/** Tarif keranjang: product sync dulu, settings lokal hanya cadangan. */
export function resolveCartTaxPercent(
  products: Array<{ taxPercent?: number } | null | undefined>,
  defaultFromSettings?: number,
): number {
  const rates = (products || [])
    .map((product) => product?.taxPercent)
    .filter(
      (n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0,
    );
  if (rates.length > 0) {
    const positive = rates.filter((rate) => rate > 0);
    return positive[0] ?? 0;
  }
  return resolveEffectiveRetailTaxPercent(undefined, defaultFromSettings);
}

export function resolveEffectiveRetailTaxPercent(
  taxPercent?: number,
  defaultFromSettings?: number,
): number {
  if (typeof taxPercent === "number" && taxPercent > 0) return taxPercent;
  if (typeof defaultFromSettings === "number" && defaultFromSettings > 0) {
    return defaultFromSettings;
  }
  return DEFAULT_RETAIL_TAX_PERCENT;
}

/** Total tersimpan = DPP saja (PPN belum ditambah ke grand total). */
export function saleLooksLikeDppOnlyTotal(
  sale: Pick<Sale, "subtotal" | "discountAmount" | "taxAmount" | "totalAmount">,
): boolean {
  const discount = sale.discountAmount || 0;
  const dppNet = Math.max(0, Math.round(sale.subtotal - discount));
  if ((sale.taxAmount || 0) > 0) return false;
  return (sale.totalAmount || 0) <= dppNet + 1;
}

/**
 * Selaraskan header DPP/PPN mesin kasir dengan baris item (hydrate ERP kadang harga final).
 */
export function reconcileSaleSubtotalWithItems(sale: Sale): Sale {
  if (!sale.items?.length) return sale;

  const rate = resolveEffectiveRetailTaxPercent(sale.taxPercent);

  const fromItems = Math.round(
    sale.items.reduce((sum, line) => sum + Number(line.totalPrice || 0), 0),
  );
  if (fromItems <= 0) return sale;

  const headerSub = Math.round(sale.subtotal || 0);
  if (Math.abs(fromItems - headerSub) <= 1) return sale;

  const tax = Math.round(sale.taxAmount || 0);
  const rounding = Math.round(sale.roundingAmount || 0);
  const total = Math.round(sale.totalAmount || 0);

  if (tax > 0 && Math.abs(fromItems + tax + rounding - total) <= 5) {
    return { ...sale, subtotal: fromItems };
  }

  if (
    tax > 0 &&
    fromItems > headerSub &&
    Math.abs(headerSub + tax + rounding - total) <= 5
  ) {
    return alignSaleLineItemsToDppSubtotal(sale);
  }

  if (
    (sale.taxAmount || 0) === 0 &&
    fromItems > 0 &&
    fromItems < headerSub &&
    Math.abs(headerSub - total) <= 5
  ) {
    const split = computeInclusiveTaxTotals(
      fromItems,
      sale.discountAmount || 0,
      rate,
      {
        targetFinalTotal: total,
      },
    );
    return {
      ...sale,
      subtotal: fromItems,
      taxPercent: rate,
      taxAmount: split.taxAmount,
      roundingAmount: split.roundingAmount,
      totalAmount: split.grandTotal,
    };
  }

  return sale;
}

function alignSaleLineItemsToDppSubtotal(sale: Sale): Sale {
  const rate = resolveEffectiveRetailTaxPercent(sale.taxPercent);
  const factor = 1 + rate / 100;
  const items = (sale.items || []).map((item) => {
    const qty = item.quantity || 1;
    const unit = Number(item.unitSellingPrice || 0);
    const lineTotal = Number(item.totalPrice || unit * qty);
    const dppUnit = Math.round(unit / factor);
    const dppLine = Math.round(lineTotal / factor);
    return {
      ...item,
      unitSellingPrice: dppUnit > 0 ? dppUnit : unit,
      totalPrice: dppLine > 0 ? dppLine : lineTotal,
    };
  });
  return { ...sale, items };
}

/** Pastikan struk/detail: subtotal DPP + PPN = total final (inklusif). */
export function applyRetailInclusiveTaxToSale(
  sale: Sale,
  options?: { defaultTaxPercent?: number; showTaxOnReceipt?: boolean },
): Sale {
  const showTax = options?.showTaxOnReceipt !== false;
  const rate = resolveEffectiveRetailTaxPercent(
    sale.taxPercent,
    options?.defaultTaxPercent,
  );
  if (!showTax || rate <= 0) return sale;

  sale = reconcileSaleSubtotalWithItems(sale);

  const { taxAmount, grandTotal, roundingAmount } = computeInclusiveTaxTotals(
    sale.subtotal,
    sale.discountAmount || 0,
    rate,
  );

  const needsFix =
    saleLooksLikeDppOnlyTotal(sale) ||
    Math.abs((sale.totalAmount || 0) - grandTotal) > 1;

  if (!needsFix && (sale.taxAmount || 0) > 0) {
    return {
      ...sale,
      taxPercent: rate,
      roundingAmount: sale.roundingAmount ?? roundingAmount,
    };
  }

  const received = Math.max(sale.receivedAmount || 0, grandTotal);
  const change = Math.max(0, received - grandTotal);

  return {
    ...sale,
    taxPercent: rate,
    taxAmount,
    roundingAmount,
    totalAmount: grandTotal,
    receivedAmount: received,
    changeAmount: change,
  };
}

/** Derive DPP + PPN + pembulatan dari baris item (DPP) dan grand total ERP. */
export function resolveRetailTaxBreakdownFromItemLines(
  items: Pick<SaleItem, "totalPrice">[],
  grandTotal: number,
  discountAmount: number = 0,
  taxPercent: number = DEFAULT_RETAIL_TAX_PERCENT,
  roundingFromSource?: number,
): {
  subtotal: number;
  taxAmount: number;
  taxPercent: number;
  roundingAmount: number;
  totalAmount: number;
} {
  const itemsSubtotal = Math.round(
    items.reduce((sum, line) => sum + Number(line.totalPrice || 0), 0),
  );
  const total = Math.round(grandTotal || 0);
  const discount = Math.round(discountAmount || 0);

  if (itemsSubtotal <= 0 || total <= 0) {
    return {
      subtotal: total > 0 ? total : itemsSubtotal,
      taxAmount: 0,
      taxPercent: 0,
      roundingAmount: 0,
      totalAmount: total,
    };
  }

  if (itemsSubtotal >= total - 1) {
    return {
      subtotal: itemsSubtotal,
      taxAmount: 0,
      taxPercent: 0,
      roundingAmount: 0,
      totalAmount: total || itemsSubtotal,
    };
  }

  const split = computeInclusiveTaxTotals(itemsSubtotal, discount, taxPercent, {
    targetFinalTotal: total,
  });
  let roundingAmount = split.roundingAmount;
  if (
    roundingFromSource !== undefined &&
    Number.isFinite(roundingFromSource) &&
    Math.abs(roundingFromSource) <= 100
  ) {
    roundingAmount = Math.round(roundingFromSource);
  }

  return {
    subtotal: itemsSubtotal,
    taxAmount: split.taxAmount,
    taxPercent,
    roundingAmount,
    totalAmount: split.grandTotal,
  };
}

export function resolveProductFinalPrice(it: any): number {
  if (!it || typeof it !== "object") return 0;
  const pricingObj = readPricingObject(it);
  const rawFinal = Number(
    it.final_price ??
      pricingObj?.final_price ??
      it.unit_price ??
      it.sale_price ??
      it.price ??
      0,
  );
  if (Number.isFinite(rawFinal) && rawFinal > 0) {
    return Math.round(rawFinal);
  }
  const dpp = resolveProductDppPrice(it);
  if (dpp > 0) {
    const rate = resolveProductTaxPercent(it) ?? DEFAULT_RETAIL_TAX_PERCENT;
    return Math.round(dpp * inclusiveFactor(rate));
  }
  return 0;
}

/**
 * DPP untuk line item / subtotal struk (bukan final inklusif).
 */
export function resolveProductDppPrice(it: any): number {
  if (!it || typeof it !== "object") return 0;
  const pricingObj = readPricingObject(it);
  const rate = resolveProductTaxPercent(it) ?? DEFAULT_RETAIL_TAX_PERCENT;
  const factor = inclusiveFactor(rate);
  const rawFinal = Number(
    it.final_price ??
      pricingObj?.final_price ??
      it.unit_price ??
      it.sale_price ??
      it.price ??
      0,
  );
  const finalRounded =
    Number.isFinite(rawFinal) && rawFinal > 0 ? Math.round(rawFinal) : 0;

  const pricingDpp = Number(
    pricingObj?.dpp_after_disc ??
      pricingObj?.dpp_before_disc ??
      pricingObj?.dpp ??
      it.dpp_after_disc ??
      it.dpp_before_disc ??
      it.dpp,
  );

  let dpp = 0;
  if (Number.isFinite(pricingDpp) && pricingDpp > 0) {
    dpp = Math.round(pricingDpp);
  } else if (finalRounded > 0) {
    dpp = rate > 0 ? Math.round(finalRounded / factor) : finalRounded;
  }

  if (finalRounded > 0 && dpp >= finalRounded && rate > 0) {
    dpp = Math.round(finalRounded / factor);
  }

  return Math.max(0, dpp);
}

export function computeInclusiveTaxTotals(
  dppSubtotal: number,
  discountAmount: number = 0,
  taxPercent: number = DEFAULT_RETAIL_TAX_PERCENT,
  options?: { targetFinalTotal?: number },
): {
  dppAfterDiscount: number;
  taxAmount: number;
  roundingAmount: number;
  grandTotal: number;
} {
  const dppAfterDiscount = Math.max(0, roundIdr(dppSubtotal - discountAmount));
  const rate = Math.max(0, taxPercent) / 100;
  const taxAmount = roundIdr(dppAfterDiscount * rate);
  const rawGrandTotal = dppAfterDiscount + taxAmount;
  let roundingAmount = 0;
  let grandTotal = rawGrandTotal;

  const target = options?.targetFinalTotal;
  if (target !== undefined && Number.isFinite(target) && target >= 0) {
    const targetRounded = roundIdr(target);
    const diff = targetRounded - rawGrandTotal;
    if (Math.abs(diff) <= 5) {
      roundingAmount = diff;
      grandTotal = targetRounded;
      return { dppAfterDiscount, taxAmount, roundingAmount, grandTotal };
    }
  }

  // Pembulatan ke ribuan terdekat (selaras en-App-coffee) jika selisih ≤ Rp5
  const diffToThousand = rawGrandTotal - roundIdr(rawGrandTotal / 1000) * 1000;
  if (Math.abs(diffToThousand) <= 5) {
    roundingAmount = -diffToThousand;
    grandTotal = rawGrandTotal + roundingAmount;
  }

  return { dppAfterDiscount, taxAmount, roundingAmount, grandTotal };
}

/** Harga jual di katalog/master (inklusif PPN) — bukan DPP. */
export function resolveProductSaleFinalPrice(product: {
  sellingPrice?: number;
  retailFinalPrice?: number;
}): number {
  const fromField = Math.round(Number(product.retailFinalPrice) || 0);
  if (fromField > 0) return fromField;
  return Math.max(0, Math.round(Number(product.sellingPrice) || 0));
}

/** DPP unit untuk keranjang / struk / detail transaksi (bukan tampilan grid produk). */
export function resolveCartLineDppFromProduct(product: {
  sellingPrice?: number;
  retailFinalPrice?: number;
  taxPercent?: number;
}): number {
  const final = resolveProductSaleFinalPrice(product);
  if (final <= 0) return 0;

  const rate =
    typeof product.taxPercent === "number" &&
    Number.isFinite(product.taxPercent) &&
    product.taxPercent >= 0
      ? product.taxPercent
      : DEFAULT_RETAIL_TAX_PERCENT;
  const dppFromFinal =
    rate > 0 ? Math.round(final / inclusiveFactor(rate)) : final;
  const shelf = Math.round(Number(product.sellingPrice) || 0);
  const retailFinal = Math.round(Number(product.retailFinalPrice) || 0);

  // Transisi: sellingPrice masih DPP, retailFinalPrice sudah final dari ERP.
  if (
    retailFinal > 0 &&
    shelf > 0 &&
    shelf < retailFinal &&
    shelf >= dppFromFinal - 2
  ) {
    return shelf;
  }

  return dppFromFinal;
}

/** Harga tampilan di grid produk = harga jual (sama master ERP). */
export function resolveProductDisplayFinalPrice(product: {
  sellingPrice?: number;
  retailFinalPrice?: number;
}): number {
  return resolveProductSaleFinalPrice(product);
}

export function sumCartFinalInclTax(
  lines: Array<{
    product: { sellingPrice?: number; retailFinalPrice?: number };
    quantity: number;
  }>,
): number {
  return lines.reduce(
    (acc, line) =>
      acc + resolveProductSaleFinalPrice(line.product) * (line.quantity || 0),
    0,
  );
}
