import { it } from 'node:test';
import assert from 'node:assert';
import { generateSingleReceiptHTML, generateCombinedPrintHTML } from '../src/components/InvoiceModal';
import { DEFAULT_SETTINGS } from '../src/db/sqliteStorage';
import {
  DEFAULT_COMPANY_NAME,
  DEFAULT_RECEIPT_TAX_COLLECTOR_NAME,
  DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP,
  Sale,
} from '../src/types';

it('Receipt formatting: Includes pemungut pajak footer lines and excludes copy labels', () => {
  const dummySale: Sale = {
    id: 'sale-test-001',
    invoiceNumber: 'INV-TEST-001',
    dateTime: new Date('2026-10-28T10:00:00Z').toISOString(),
    customerName: 'Budi Santoso',
    cashierName: 'Siti Nandita',
    subtotal: 50000,
    totalAmount: 50000,
    discountAmount: 0,
    taxAmount: 0,
    taxPercent: 0,
    paymentMode: 'QRIS',
    receivedAmount: 50000,
    changeAmount: 0,
    totalProfit: 10000,
    status: 'Completed',
    items: [
      {
        id: 'item-1',
        productId: 'prod-1',
        productName: 'Aqua Cube 220ml',
        barcode: '8990000001001',
        quantity: 2,
        unitSellingPrice: 25000,
        totalPrice: 50000,
        unitPurchasePrice: 20000,
      },
    ],
  };

  assert.strictEqual(DEFAULT_COMPANY_NAME, 'PT Eiger Ecoretail Nusantara (ERIN)');
  assert.strictEqual(DEFAULT_SETTINGS.companyName, 'PT Eiger Ecoretail Nusantara (ERIN)');
  assert.strictEqual(
    DEFAULT_RECEIPT_TAX_COLLECTOR_NAME,
    'Pemungut Pajak PT Eiger Ecoretail Nusantara (ERIN)'
  );
  assert.strictEqual(DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP, 'NPWP: 1000.0000.0831.0043');

  const thermalHtml = generateSingleReceiptHTML(dummySale, DEFAULT_SETTINGS, true);
  assert.ok(thermalHtml.includes(DEFAULT_RECEIPT_TAX_COLLECTOR_NAME));
  assert.ok(thermalHtml.includes(DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP));
  assert.ok(
    !thermalHtml.includes(`${DEFAULT_RECEIPT_TAX_COLLECTOR_NAME} - ${DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP}`),
    'NPWP must be on a separate line, not concatenated with pemungut name'
  );
  const nameIdx = thermalHtml.indexOf(DEFAULT_RECEIPT_TAX_COLLECTOR_NAME);
  const npwpIdx = thermalHtml.indexOf(DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP);
  const thanksIdx = thermalHtml.indexOf('*** Terima Kasih Telah Berbelanja ***');
  assert.ok(nameIdx > 0 && npwpIdx > nameIdx && thanksIdx > npwpIdx);
  assert.ok(!thermalHtml.toLowerCase().includes('customer copy'));
  assert.ok(!thermalHtml.toLowerCase().includes('merchant copy'));
  assert.ok(!thermalHtml.toLowerCase().includes('lembar kasir'));

  const a4Html = generateSingleReceiptHTML(dummySale, DEFAULT_SETTINGS, false);
  assert.ok(a4Html.includes(DEFAULT_RECEIPT_TAX_COLLECTOR_NAME));
  assert.ok(a4Html.includes(DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP));
  assert.ok(!a4Html.toLowerCase().includes('customer copy'));
  assert.ok(!a4Html.toLowerCase().includes('merchant copy'));

  const combinedHtml = generateCombinedPrintHTML(dummySale, DEFAULT_SETTINGS, true);
  assert.ok(combinedHtml.includes(DEFAULT_RECEIPT_TAX_COLLECTOR_NAME));
  assert.ok(combinedHtml.includes(DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP));
  assert.ok(!combinedHtml.toLowerCase().includes('lembar kasir di bawah'));
  assert.ok(!combinedHtml.toLowerCase().includes('merchant copy'));
});
