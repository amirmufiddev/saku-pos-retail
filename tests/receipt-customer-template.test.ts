import { it } from "node:test";
import assert from "node:assert";
import {
  buildReceiptPaymentDetailLines,
  generateCustomerThermalReceiptBody,
  generateCustomerReceiptTransactionBody,
} from "../src/utils/customerReceiptHtml.util";
import { generateSingleReceiptHTML } from "../src/components/InvoiceModal";
import { DEFAULT_SETTINGS } from "../src/db/sqliteStorage";
import { Sale } from "../src/types";

const baseSale = (overrides: Partial<Sale>): Sale => ({
  id: "sale-1",
  invoiceNumber: "INV-RCP-001",
  dateTime: new Date("2026-11-04T08:00:00Z").toISOString(),
  subtotal: 95000,
  totalAmount: 95000,
  discountAmount: 0,
  taxAmount: 0,
  taxPercent: 11,
  receivedAmount: 95000,
  changeAmount: 0,
  totalProfit: 0,
  status: "Completed",
  paymentMode: "Card",
  items: [
    {
      id: "i1",
      productId: "p1",
      productName: "Mie Tek Tek Kuah",
      barcode: "1",
      quantity: 1,
      unitPurchasePrice: 50000,
      unitSellingPrice: 95000,
      totalPrice: 95000,
    },
  ],
  ...overrides,
});

it("Payment Detail: EDC sesuai charge", () => {
  const lines = buildReceiptPaymentDetailLines(
    baseSale({ paymentMode: "Card" }),
  );
  assert.deepStrictEqual(lines, [{ label: "EDC", amount: 95000 }]);
});

it("Payment Detail: cash overpay + Change di struk", () => {
  const lines = buildReceiptPaymentDetailLines(
    baseSale({
      paymentMode: "Cash",
      subtotal: 85586,
      taxAmount: 9414,
      taxPercent: 11,
      totalAmount: 95000,
      receivedAmount: 100000,
      changeAmount: 5000,
    }),
  );
  assert.deepStrictEqual(lines, [{ label: "CASH", amount: 100000 }]);

  const html = generateSingleReceiptHTML(
    baseSale({
      paymentMode: "Cash",
      subtotal: 85586,
      taxAmount: 9414,
      taxPercent: 11,
      totalAmount: 95000,
      receivedAmount: 100000,
      changeAmount: 5000,
    }),
    DEFAULT_SETTINGS,
    true,
  );
  assert.ok(html.includes("CASH"));
  assert.ok(html.includes("CHANGE"));
});

const stripTags = (html: string): string =>
  html
    .replace(/<div class="dashed-line"><\/div>/g, " [DASH] ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

it("body struk selaras en-App-coffee: ITEM, dashed, TOTAL SALES, Payment Detail, Tax", () => {
  const body = stripTags(
    generateCustomerReceiptTransactionBody(
      baseSale({
        paymentMode: "Card",
        subtotal: 85586,
        taxAmount: 9414,
        taxPercent: 11,
      }),
      DEFAULT_SETTINGS,
    ),
  );

  assert.match(body, /ITEM/);
  assert.match(body, /Mie Tek Tek Kuah/);
  assert.match(body, /1 x Rp 95\.000/);
  assert.match(body, /Rp 95\.000/);
  assert.match(body, /TOTAL SALES Rp 95\.000/);
  assert.match(body, /Payment Detail EDC Rp 95\.000/);
  assert.match(body, /TOTAL PAYMENT Rp 95\.000/);
  assert.match(body, /\* Harga sudah termasuk tax & service/);
  assert.match(body, /DPP Rp 85\.586/);
  assert.match(body, /Tax Rp 9\.414/);
  assert.doesNotMatch(body, /Service 7/);
  assert.doesNotMatch(body, /PPN \(11%\)/);
  assert.doesNotMatch(body, /Subtotal/);
  assert.equal((body.match(/\[DASH\]/g) || []).length, 4);
});

it("header & footer struk lengkap tetap markup existing (hanya body transaksi yang mock)", () => {
  const sale = baseSale({
    paymentMode: "Card",
    subtotal: 85586,
    taxAmount: 9414,
    taxPercent: 11,
  });
  const html = generateCustomerThermalReceiptBody(
    sale,
    DEFAULT_SETTINGS,
    "Kasir Demo",
  );

  const itemIdx = html.indexOf(">ITEM<");
  assert.ok(itemIdx > 0, "body mock diawali ITEM setelah header");
  const headerPart = html.slice(0, itemIdx);
  assert.match(headerPart, /No: INV-RCP-001/);
  assert.match(headerPart, /Kasir: <strong>Kasir Demo<\/strong>/);
  assert.doesNotMatch(headerPart, />ITEM</);

  assert.match(html, /class="text-center receipt-footer"/);
  assert.match(html, /\*\*\* Terima Kasih Telah Berbelanja \*\*\*/);
  assert.match(html, /Simpan struk ini sebagai bukti pembayaran sah/);
  assert.match(html, /SELAMAT BERTUALANG/);
  assert.doesNotMatch(html, /PPN \(11%\)/);
});

it("Payment Detail: split EDC + CASH", () => {
  const lines = buildReceiptPaymentDetailLines(
    baseSale({
      paymentMode: "Split",
      splitPayments: [
        { mode: "Card", amount: 50000 },
        { mode: "Cash", amount: 45000 },
      ],
    }),
  );
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[0].label, "EDC");
  assert.strictEqual(lines[1].label, "CASH");
});
