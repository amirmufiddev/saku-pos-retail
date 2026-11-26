import { it, describe } from "node:test";
import assert from "node:assert";
import {
  resolveProductDppPrice,
  resolveProductTaxPercent,
  resolveCartTaxPercent,
  resolveCartLineDppFromProduct,
  resolveProductDisplayFinalPrice,
  resolveEffectiveRetailTaxPercent,
  computeInclusiveTaxTotals,
  applyRetailInclusiveTaxToSale,
  DEFAULT_RETAIL_TAX_PERCENT,
} from "../src/utils/productPricing.util";
import { generateSingleReceiptHTML } from "../src/components/InvoiceModal";
import { mergeSaleForReceipt } from "../src/utils/saleReceiptItems.util";
import { mapErpSaleToLocalSale } from "../src/services/salesHistoryApi.service";
import { DEFAULT_SETTINGS } from "../src/db/sqliteStorage";
import { Sale } from "../src/types";

describe("DPP pricing and receipt tax breakdown", () => {
  it("1. resolveProductDppPrice derives DPP from ERP pricing object if available", () => {
    const itemWithDpp = {
      final_price: 110000,
      pricing: {
        dpp_after_disc: 100000,
        final_price: 110000,
      },
    };
    assert.strictEqual(resolveProductDppPrice(itemWithDpp), 100000);

    const itemWithDppBefore = {
      pricing: {
        dpp_before_disc: 90000,
      },
    };
    assert.strictEqual(resolveProductDppPrice(itemWithDppBefore), 90000);
  });

  it("2. resolveProductDppPrice falls back to price / 1.11 when DPP field absent", () => {
    const itemWithoutDpp = {
      final_price: 111000,
    };
    assert.strictEqual(resolveProductDppPrice(itemWithoutDpp), 100000);

    const itemUnit = {
      unit_price: 22200,
    };
    assert.strictEqual(resolveProductDppPrice(itemUnit), 20000);
  });

  it("2b-paper-bag. payload all-type tanpa tax_rate: 297/2703 → 11%", () => {
    const paperBag = {
      id: "66384c1a-1e0a-4736-b7fd-14071ad3d6c4",
      name: "Paper Bag M",
      unit_price: 3000,
      final_price: 3000,
      tax_inclusive: true,
      pricing: {
        cost_price: 0,
        final_price: 3000,
        surcharge: 0,
        vip: 0,
        promo: 0,
        voucher: 0,
        pnbp: 0,
        one_ticket_one_tree: 0,
        service: 0,
        tax: 297,
        dpp_before_disc: 2703,
        adj_price_after_disc: 3000,
        dpp_after_disc: 2703,
        dpp_discount: 0,
      },
    };
    assert.strictEqual(resolveProductTaxPercent(paperBag), 11);

    const withZeroRate = {
      ...paperBag,
      tax_rate: 0,
      pricing: { ...paperBag.pricing, tax_rate: 0 },
    };
    assert.strictEqual(resolveProductTaxPercent(withZeroRate), 11);
  });

  it("2b. resolveProductTaxPercent mengambil tarif dari product sync, bukan hardcode", () => {
    assert.strictEqual(
      resolveProductTaxPercent({
        tax_rate: 11,
        pricing: { tax: 11000, dpp_after_disc: 100000 },
      }),
      11,
    );
    assert.strictEqual(
      resolveProductTaxPercent({
        pricing: { tax_rate: 12, tax: 12000, dpp_after_disc: 100000 },
      }),
      12,
    );
    assert.strictEqual(
      resolveProductTaxPercent({
        pricing: { tax: 11000, dpp_after_disc: 100000 },
      }),
      11,
    );
    assert.strictEqual(
      resolveProductTaxPercent({
        tax_breakdown: [{ type: "tax", rate: 11 }],
      }),
      11,
    );
    assert.strictEqual(
      resolveProductTaxPercent({ final_price: 111000 }),
      undefined,
    );
    assert.strictEqual(DEFAULT_RETAIL_TAX_PERCENT, 11);
  });

  it("2c. checkout memakai tax produk; lokal 11 hanya backup", () => {
    assert.strictEqual(
      resolveCartTaxPercent([{ taxPercent: 11 }, { taxPercent: 11 }], 10),
      11,
    );
    assert.strictEqual(resolveCartTaxPercent([{ taxPercent: 12 }], 11), 12);
    assert.strictEqual(resolveCartTaxPercent([{ taxPercent: 0 }], 11), 0);
    assert.strictEqual(resolveCartTaxPercent([{}], 11), 11);
    assert.strictEqual(resolveCartTaxPercent([], undefined), 11);
  });

  it("2c-offline. backend down / produk tanpa taxPercent → cadangan lokal 11%", () => {
    const offlineProduct = { sellingPrice: 79000, retailFinalPrice: 79000 };
    assert.strictEqual(resolveCartTaxPercent([offlineProduct], 11), 11);
    assert.strictEqual(resolveCartTaxPercent([offlineProduct], undefined), 11);
    assert.strictEqual(resolveEffectiveRetailTaxPercent(undefined, 11), 11);
    assert.strictEqual(
      resolveEffectiveRetailTaxPercent(undefined, undefined),
      11,
    );

    const dpp = resolveCartLineDppFromProduct(offlineProduct);
    assert.strictEqual(dpp, 71171);
    const totals = computeInclusiveTaxTotals(dpp, 0, 11, {
      targetFinalTotal: 79000,
    });
    assert.strictEqual(totals.taxAmount, 7829);
    assert.strictEqual(totals.grandTotal, 79000);
  });

  it("2d. adaptErpProductToLocal menyimpan taxPercent dari payload sync", async () => {
    const { adaptErpProductToLocal } =
      await import("../src/services/posBillingApi.service");
    const mapped = adaptErpProductToLocal(
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Kaos App",
        sale_price: 111000,
        raw: {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Kaos App",
          final_price: 111000,
          tax_rate: 11,
          pricing: {
            tax: 11000,
            dpp_after_disc: 100000,
            tax_rate: 11,
            final_price: 111000,
          },
        },
      },
      "Retail",
    );
    assert.strictEqual(mapped.taxPercent, 11);
    assert.strictEqual(mapped.retailFinalPrice, 111000);
  });

  it("3. Struk thermal: ITEM, TOTAL SALES, Payment Detail, DPP & Tax di footer", () => {
    const dppSubtotal = 100000;
    const taxAmount = 10000;
    const totalAmount = 110000;

    const saleWithTax: Sale = {
      id: "sale-test-dpp-001",
      invoiceNumber: "INV-TEST-DPP-001",
      dateTime: new Date("2026-10-29T01:00:00Z").toISOString(),
      customerName: "Budi Santoso",
      cashierName: "Kasir Retail",
      subtotal: dppSubtotal,
      totalAmount: totalAmount,
      discountAmount: 0,
      taxAmount: taxAmount,
      taxPercent: 10,
      paymentMode: "QRIS",
      receivedAmount: totalAmount,
      changeAmount: 0,
      totalProfit: 30000,
      status: "Completed",
      items: [
        {
          id: "item-dpp-1",
          productId: "prod-dpp-1",
          productName: "T-Shirt Retail",
          barcode: "8990000001001",
          quantity: 1,
          unitPurchasePrice: 70000,
          unitSellingPrice: 100000,
          totalPrice: 100000,
        },
      ],
    };

    const thermalHtml = generateSingleReceiptHTML(
      saleWithTax,
      DEFAULT_SETTINGS,
      true,
    );

    assert.ok(
      thermalHtml.includes("ITEM"),
      "Thermal receipt must include ITEM section",
    );
    assert.ok(
      thermalHtml.includes("TOTAL SALES"),
      "Thermal receipt must include TOTAL SALES",
    );
    assert.ok(
      thermalHtml.includes("Payment Detail"),
      "Thermal receipt must include Payment Detail",
    );
    assert.ok(
      thermalHtml.includes("TOTAL PAYMENT"),
      "Thermal receipt must include TOTAL PAYMENT",
    );
    assert.ok(
      thermalHtml.includes(">Tax</td>"),
      "Thermal receipt must include Tax breakdown",
    );
    assert.ok(
      thermalHtml.includes("DPP"),
      "Thermal receipt must include DPP breakdown",
    );
    assert.ok(
      !thermalHtml.includes("PPN (10%)"),
      "Thermal receipt must not show legacy PPN row in body",
    );

    const itemIdx = thermalHtml.indexOf("ITEM");
    const totalSalesIdx = thermalHtml.indexOf("TOTAL SALES");
    const paymentDetailIdx = thermalHtml.indexOf("Payment Detail");
    const totalPaymentIdx = thermalHtml.indexOf("TOTAL PAYMENT");
    const dppIdx = thermalHtml.indexOf(">DPP</td>");

    assert.ok(
      itemIdx < totalSalesIdx &&
        totalSalesIdx < paymentDetailIdx &&
        paymentDetailIdx < totalPaymentIdx &&
        totalPaymentIdx < dppIdx,
      "Sequence: ITEM -> TOTAL SALES -> Payment Detail -> TOTAL PAYMENT -> DPP footer",
    );
  });

  it("4. resolveCartLineDppFromProduct when shelf price equals final (79k) yields DPP not double tax base", () => {
    const legacyProduct = {
      sellingPrice: 79000,
      retailFinalPrice: 79000,
      taxPercent: 10,
    };
    assert.strictEqual(resolveCartLineDppFromProduct(legacyProduct), 71818);

    const totals = computeInclusiveTaxTotals(71818, 0, 10);
    assert.strictEqual(totals.taxAmount, 7182);
    assert.strictEqual(totals.grandTotal, 79000);
  });

  it("5. Grid produk menampilkan harga jual, bukan DPP", () => {
    assert.strictEqual(
      resolveProductDisplayFinalPrice({ sellingPrice: 79000 }),
      79000,
    );
    assert.strictEqual(
      resolveProductDisplayFinalPrice({
        sellingPrice: 71171,
        retailFinalPrice: 78288,
      }),
      78288,
    );
  });

  it("6. applyRetailInclusiveTaxToSale fixes saved sale with DPP-only grand total", () => {
    const broken: Sale = {
      id: "x",
      invoiceNumber: "RPOS-TEST",
      dateTime: new Date().toISOString(),
      customerName: "Walk-in",
      cashierName: "Kasir",
      subtotal: 71818,
      discountAmount: 0,
      taxAmount: 0,
      taxPercent: 0,
      totalAmount: 71818,
      receivedAmount: 71818,
      changeAmount: 0,
      paymentMode: "Cash",
      totalProfit: 0,
      status: "Completed",
      items: [],
    };
    const fixed = applyRetailInclusiveTaxToSale(broken, {
      showTaxOnReceipt: true,
      defaultTaxPercent: 10,
    });
    assert.strictEqual(fixed.taxAmount, 7182);
    assert.strictEqual(fixed.totalAmount, 79000);
  });

  it("7. Pembulatan 10×79.000 → grand total 790.000", () => {
    const totals = computeInclusiveTaxTotals(718180, 0, 10, {
      targetFinalTotal: 790000,
    });
    assert.strictEqual(totals.grandTotal, 790000);
    assert.strictEqual(totals.roundingAmount, 2);
    assert.strictEqual(totals.taxAmount, 71818);
  });

  it("8. mergeSaleForReceipt preserves DPP header; apply tidak menambah PPN ganda", () => {
    const base: Sale = {
      id: "x",
      invoiceNumber: "RPOS-TEST-2",
      dateTime: new Date().toISOString(),
      customerName: "Walk-in",
      cashierName: "Kasir",
      subtotal: 71818,
      discountAmount: 0,
      taxAmount: 7182,
      taxPercent: 10,
      totalAmount: 79000,
      receivedAmount: 79000,
      changeAmount: 0,
      paymentMode: "Cash",
      totalProfit: 0,
      status: "Completed",
      items: [
        {
          id: "i1",
          productId: "p1",
          productName: "Chicken Chip Original",
          barcode: "",
          quantity: 1,
          unitPurchasePrice: 0,
          unitSellingPrice: 71818,
          totalPrice: 71818,
        },
      ],
    };
    const merged = mergeSaleForReceipt(base, [
      {
        ...base.items[0],
        unitSellingPrice: 79000,
        totalPrice: 79000,
      },
    ]);
    assert.strictEqual(
      merged.subtotal,
      71818,
      "subtotal header DPP must not be overwritten by final line price",
    );

    const fixed = applyRetailInclusiveTaxToSale(merged, {
      showTaxOnReceipt: true,
    });
    assert.strictEqual(fixed.subtotal, 71818);
    assert.strictEqual(fixed.taxAmount, 7182);
    assert.strictEqual(fixed.totalAmount, 79000);
    assert.strictEqual(
      fixed.items[0].unitSellingPrice,
      71818,
      "line unit should align to DPP for struk",
    );
  });

  it("9. mapErpSaleToLocalSale: baris DPP + total final → breakdown sama mesin kasir", () => {
    const mapped = mapErpSaleToLocalSale(
      {
        id: "erp-1",
        trx_code: "RPOS-261030-000003",
        total_amount: 79000,
        amount_paid: 79000,
        change_amount: 0,
        status: "paid",
        items: [
          {
            product_name: "Chicken Chip Original",
            quantity: 1,
            unit_price: 71818,
            total_price: 71818,
          },
        ],
      },
      [],
    );
    assert.strictEqual(mapped.subtotal, 71818);
    assert.strictEqual(mapped.taxAmount, 7182);
    assert.strictEqual(mapped.totalAmount, 79000);
  });
});
