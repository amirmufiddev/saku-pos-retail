import assert from 'node:assert/strict';
import test from 'node:test';

import type { Sale } from '../src/types';
import {
  ERP_TRX_CODE_PATTERN,
  computeNextLocalTrxCode,
  dayPrefixForDate,
  existingErpTrxFromOutboxFields,
  formatLocalTrxCode,
  isErpStyleTrxCode,
  isLegacyLocalInvoiceNumber,
  maxSeqFromSalesForDayPrefix,
  trxAfterSaleLookup,
} from '../src/utils/localTrxCode.util';

const baseSale = (invoiceNumber: string): Sale =>
  ({
    id: 's1',
    invoiceNumber,
    dateTime: new Date().toISOString(),
    items: [],
    subtotal: 0,
    taxPercent: 11,
    taxAmount: 0,
    roundingAmount: 0,
    discountAmount: 0,
    totalAmount: 0,
    receivedAmount: 0,
    changeAmount: 0,
    paymentMode: 'Cash',
    totalProfit: 0,
    status: 'Completed',
    cashierName: 'Kasir',
  }) as Sale;

test('format trx mengikuti ERP: prefix-YYMMDD-000001', () => {
  const d = new Date(2026, 10, 8, 18, 3, 0);
  const code = formatLocalTrxCode(d, 4, 'RPOS');
  assert.equal(code, 'RPOS-261108-000004');
  assert.ok(isErpStyleTrxCode(code));
  assert.ok(ERP_TRX_CODE_PATTERN.test(code));
});

test('urutan per hari dari sales in-memory', () => {
  const d = new Date(2026, 10, 8, 12, 0, 0);
  const prefix = 'RPOS';
  const dayPrefix = dayPrefixForDate(d, prefix);
  const sales = [
    baseSale('RPOS-261108-000003'),
    baseSale('RPOS-261107-000099'),
    baseSale('INV-2026-0009'),
  ];
  assert.equal(maxSeqFromSalesForDayPrefix(sales, dayPrefix), 3);
  assert.equal(computeNextLocalTrxCode(sales, prefix, d), 'RPOS-261108-000004');
});

test('faktur lokal berformat ERP bukan bukti header sudah ada di server', () => {
  assert.equal(
    existingErpTrxFromOutboxFields({
      trxCode: 'RPOS-261110-000002',
      serverReference: null,
      payloadTrxCode: 'RPOS-261110-000002',
    }),
    undefined,
  );
  assert.equal(
    existingErpTrxFromOutboxFields({
      trxCode: 'RPOS-261110-000002',
      serverReference: 'RPOS-261110-000009',
      payloadTrxCode: 'RPOS-261110-000002',
    }),
    'RPOS-261110-000009',
  );
});

test('lookup 404 mengosongkan nomor lokal supaya POST /pos-sales dijalankan', () => {
  assert.equal(trxAfterSaleLookup('RPOS-261110-000002', null), '');
  assert.equal(trxAfterSaleLookup('RPOS-261110-000002', 'RPOS-261110-000009'), 'RPOS-261110-000009');
});

test('legacy invoice lokal tidak dianggap ERP-style', () => {
  assert.ok(isLegacyLocalInvoiceNumber('INV-2026-0001'));
  assert.ok(isLegacyLocalInvoiceNumber('RPOS-2026-0001'));
  assert.ok(!isLegacyLocalInvoiceNumber('RPOS-261108-000004'));
  assert.ok(!isErpStyleTrxCode('RPOS-2026-0001'));
});
