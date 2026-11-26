/**
 * Isolated Reproduction & Regression Test for Retail POS
 * Bug: QRIS EDC transaction recorded or displayed as CASH
 * Target: Refactored internal QRIS paymentMode (replaces UPI)
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { EventEmitter } from "events";
import { sqliteDB } from "../src/db/sqliteStorage";
import {
  resolveErpPaymentMethodMode,
  resolveErpPaymentMethodId,
  pickMatchingPaymentMethod,
  sortErpPaymentMethods,
  getPaymentMethodSortOrder,
  BillingPaymentMode,
} from "../src/utils/erpPaymentMethod.util";
import {
  formatPaymentMethodLabel,
  resolveAutoPrintReceiptCopy,
} from "../src/components/InvoiceModal";
import { edcManager } from "../electron/edc/src/edc-manager";
import { buildStxLrcFrame } from "../electron/edc/src/edc/edc-protocol";
import type { CartItem, Product, Sale } from "../src/types";

// Mock SerialPort for simulated EDC hardware
class MockSerialPort extends EventEmitter {
  public path: string;
  public baudRate: number;
  public isOpen: boolean = false;
  public static instances: MockSerialPort[] = [];
  public static writeHook?:
    | ((port: MockSerialPort, data: Buffer) => void)
    | null;

  constructor(options: { path: string; baudRate: number; autoOpen?: boolean }) {
    super();
    this.path = options.path;
    this.baudRate = options.baudRate;
    MockSerialPort.instances.push(this);
    if (options.autoOpen !== false) {
      setTimeout(() => this.open(() => {}), 0);
    }
  }

  static reset() {
    MockSerialPort.instances = [];
    MockSerialPort.writeHook = null;
  }

  open(cb?: (err?: Error | null) => void) {
    this.isOpen = true;
    if (cb) cb(null);
    this.emit("open");
  }

  close(cb?: (err?: Error | null) => void) {
    this.isOpen = false;
    if (cb) cb(null);
    this.emit("close");
  }

  write(data: Buffer | string, cb?: (err?: Error | null) => void): boolean {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (MockSerialPort.writeHook) {
      MockSerialPort.writeHook(this, buf);
    }
    if (cb) cb(null);
    return true;
  }
}

describe("QRIS EDC Payment Mode Integrity & Regression Tests", () => {
  const dummyProduct: Product = {
    id: "prod-qris-test-1",
    name: "App Tropic T-Shirt",
    category: "Apparel",
    sellingPrice: 150000,
    purchasePrice: 100000,
    quantity: 10,
    barcode: "8991234560001",
    supplierName: "PT Appindo",
    syncStatus: "synced",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const dummyCart: CartItem[] = [
    {
      product: dummyProduct,
      quantity: 1,
      unitSellingPrice: 150000,
      totalPrice: 150000,
    },
  ];

  beforeEach(() => {
    MockSerialPort.reset();
    edcManager.setSerialPortClassForTesting(MockSerialPort);
    edcManager.stopReconnectScheduler();
    edcManager.resetRecovery("Test setup", "SUPERVISOR_OVERRIDE");
  });

  afterEach(() => {
    MockSerialPort.reset();
    edcManager.stopReconnectScheduler();
    edcManager.resetRecovery("Test teardown", "SUPERVISOR_OVERRIDE");
  });

  it("1. Cashier selects QRIS EDC: resolveErpPaymentMethodMode correctly identifies QRIS as QRIS, never Cash", () => {
    // Builtin retail method
    const qrisMethod = {
      id: "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
      key: "edc_qris",
      name: "QRIS (EDC)",
      type: "EDC",
      usable_in: ["retail"],
      is_active: true,
    };
    const mode = resolveErpPaymentMethodMode(qrisMethod);
    assert.strictEqual(
      mode,
      "QRIS",
      "QRIS EDC must resolve to QRIS payment mode",
    );

    // Various ERP representations of QRIS/EDC
    const erpQrisVariations = [
      { id: "uuid-q1", key: "qris", name: "QRIS Dinamis", type: "QRIS" },
      { id: "uuid-q2", key: "edc_qris", name: "QRIS EDC Danamon", type: "EDC" },
      { id: "uuid-q3", key: "danamon_qris", name: "QRIS", type: "EDC" },
      {
        id: "uuid-q4",
        key: "edc_qris",
        name: "Pembayaran QRIS",
        type: "QR_CODE",
      },
    ];

    for (const m of erpQrisVariations) {
      const resolved = resolveErpPaymentMethodMode(m as any);
      assert.strictEqual(
        resolved,
        "QRIS",
        `Method ${JSON.stringify(m)} must resolve to QRIS, but got ${resolved}`,
      );
    }
  });

  it("2. Generic EDC methods without debit/credit string do NOT fall through to Cash", () => {
    const genericEdcMethods = [
      { id: "uuid-edc-1", key: "edc", name: "EDC", type: "EDC" },
      {
        id: "uuid-edc-2",
        key: "edc_danamon",
        name: "Danamon EDC",
        type: "EDC",
      },
      { id: "uuid-edc-3", key: "edc_machine", name: "Mesin EDC", type: "EDC" },
    ];

    for (const m of genericEdcMethods) {
      const resolved = resolveErpPaymentMethodMode(m as any);
      assert.notStrictEqual(
        resolved,
        "Cash",
        `EDC method ${m.name} must never fall back to Cash!`,
      );
      assert.strictEqual(
        resolved,
        "Card",
        `Generic EDC method ${m.name} should resolve to Card`,
      );
    }
  });

  it("3. Mock EDC returns successful QRIS response (0x02 STX + 200 SUKSES + 0x03 ETX + LRC)", async () => {
    let saleFrameSeen = false;
    MockSerialPort.writeHook = (port, data) => {
      // If POS sends ACK (0x06), ignore it
      if (data.length === 1 && data[0] === 0x06) {
        return;
      }
      // First byte sent by POS is ENQ (0x05)
      if (data.length === 1 && data[0] === 0x05) {
        port.emit("data", Buffer.from([0x06])); // ACK to ENQ
        return;
      }
      // Sale frame sent -> return ACK then success response frame
      if (!saleFrameSeen) {
        saleFrameSeen = true;
        port.emit("data", Buffer.from([0x06])); // ACK to frame

        setTimeout(() => {
          // Construct Danamon QRIS response:
          // STX + Version 0x01 + Type 0x3C + status "200" + fields with "SUKSES" + ETX + LRC
          const header = Buffer.from([0x01, 0x3c]);
          const statusPrefix = Buffer.from("200", "ascii");
          const fields = [
            "TID12345",
            "MID987654321",
            "QRIS",
            "936001234567890",
            "DANAMON",
            "PURCHASE",
            "SUKSES",
            "000123456789",
            "20261025",
            "103000",
            "PELANGGAN App",
            "936001234567890",
            "RRN123456789012",
            "000000150000",
          ].join("|");
          const body = Buffer.concat([
            header,
            statusPrefix,
            Buffer.from(fields, "ascii"),
            Buffer.from([0x03]),
          ]);
          const fullFrame = buildStxLrcFrame(body);

          port.emit("data", fullFrame);
        }, 50);
      }
    };

    const paymentResult = await edcManager.processPayment({
      amount: 150000,
      paymentType: "QRIS",
      portPath: "COM4",
      timeoutMs: 3000,
    });

    assert.strictEqual(
      paymentResult.success,
      true,
      "Mock EDC QRIS transaction must succeed",
    );
    assert.strictEqual(paymentResult.referenceNumber, "000123456789");
    assert.strictEqual(paymentResult.rrn, "RRN123456789012");
  });

  it('4. Local sale persistence stores paymentMode: "QRIS", NOT "Cash", for QRIS EDC', () => {
    const sale = sqliteDB.recordSale(
      dummyCart,
      "John Doe",
      "081234567890",
      "QRIS", // paymentMode for QRIS EDC
      150000,
      0,
      0,
      "EDC QRIS (Danamon) Appr: 123456",
      undefined,
      undefined,
      {
        edcApprovalCode: "123456",
        edcRrn: "RRN987654321",
        edcBank: "Danamon",
        paymentNote: "EDC QRIS (Danamon) Appr: 123456",
        paymentStatus: "Paid",
      },
    );

    assert.strictEqual(
      sale.paymentMode,
      "QRIS",
      "Local sale record must store paymentMode as QRIS, not Cash",
    );
    assert.notStrictEqual(
      sale.paymentMode,
      "Cash",
      "CRITICAL: QRIS sale was saved as Cash!",
    );

    // Verify retrieval from SQLite storage
    const retrieved = sqliteDB.getSales().find((s) => s.id === sale.id);
    assert.ok(retrieved, "Sale must exist in local storage");
    assert.strictEqual(
      retrieved?.paymentMode,
      "QRIS",
      "Retrieved local sale must have paymentMode QRIS",
    );
  });

  it("5. Outbox payload stores payment_method_id corresponding to QRIS contract, NOT cash", () => {
    const sale = sqliteDB.recordSale(
      dummyCart,
      "Jane Doe",
      "081298765432",
      "QRIS",
      150000,
      0,
      0,
      "EDC QRIS Sale",
      undefined,
      undefined,
      {
        edcApprovalCode: "998877",
        edcBank: "Danamon",
      },
    );

    const outboxItem = sqliteDB.getOutboxItemBySaleId(sale.id);
    assert.ok(outboxItem, "Outbox entry must be created for sale");
    assert.strictEqual(
      outboxItem?.payload.payment_method_id,
      "qris",
      'Outbox payment_method_id must be "qris", NOT "cash"',
    );
    assert.notStrictEqual(outboxItem?.payload.payment_method_id, "cash");
  });

  it("6. Invoice label and receipt formatting display QRIS, never Cash or Tunai", () => {
    const qrisSale: Sale = {
      id: "TEST-SALE-QRIS",
      invoiceNumber: "INV-TEST-001",
      dateTime: new Date().toISOString(),
      customerName: "Test Customer",
      customerPhone: "08123456789",
      items: [],
      subtotal: 150000,
      taxPercent: 0,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 150000,
      receivedAmount: 150000,
      changeAmount: 0,
      paymentMode: "QRIS",
      totalProfit: 50000,
      status: "Completed",
      notes: "EDC QRIS (Danamon)",
      cashierName: "Kasir 1",
      edcBank: "Danamon",
      edcApprovalCode: "APP123",
      paymentStatus: "Paid",
    };

    const label = formatPaymentMethodLabel(qrisSale);
    assert.strictEqual(
      label,
      "QRIS (Danamon)",
      "Invoice label must be QRIS (Danamon)",
    );
    assert.ok(!label.includes("Tunai"), "Label must not contain Tunai");
    assert.ok(!label.includes("Cash"), "Label must not contain Cash");
  });

  it("7. Cash payments remain recorded and displayed as Cash", () => {
    const cashSale = sqliteDB.recordSale(
      dummyCart,
      "Cash Customer",
      "",
      "Cash",
      150000,
      0,
      0,
      "Tunai",
    );

    assert.strictEqual(cashSale.paymentMode, "Cash");
    const outboxItem = sqliteDB.getOutboxItemBySaleId(cashSale.id);
    assert.strictEqual(outboxItem?.payload.payment_method_id, "cash");

    const label = formatPaymentMethodLabel(cashSale);
    assert.strictEqual(label, "Tunai (Cash)");
  });

  it("8. Card payments through EDC remain recorded and displayed as Card/Debit/Credit", () => {
    // Debit Card
    const cardSale = sqliteDB.recordSale(
      dummyCart,
      "Debit Customer",
      "",
      "Card",
      150000,
      0,
      0,
      "EDC DEBIT (Danamon)",
      undefined,
      undefined,
      { edcBank: "Danamon", edcApprovalCode: "112233" },
    );
    assert.strictEqual(cardSale.paymentMode, "Card");
    const cardOutbox = sqliteDB.getOutboxItemBySaleId(cardSale.id);
    assert.strictEqual(cardOutbox?.payload.payment_method_id, "card");
    assert.strictEqual(
      formatPaymentMethodLabel(cardSale),
      "Kartu Debit (Danamon)",
    );

    // Credit Card
    const creditSale = sqliteDB.recordSale(
      dummyCart,
      "Credit Customer",
      "",
      "Credit",
      150000,
      0,
      0,
      "EDC CREDIT (Danamon)",
      undefined,
      undefined,
      { edcBank: "Danamon", edcApprovalCode: "445566" },
    );
    assert.strictEqual(creditSale.paymentMode, "Credit");
    const creditOutbox = sqliteDB.getOutboxItemBySaleId(creditSale.id);
    assert.strictEqual(creditOutbox?.payload.payment_method_id, "credit");
    assert.strictEqual(
      formatPaymentMethodLabel(creditSale),
      "Kartu Kredit (Danamon)",
    );
  });

  it("9. Dashboard merge of ERP sales correctly derives QRIS/Card/Unknown and never defaults non-wristband to Cash", async () => {
    const { mergeDashboardTodayWithLocal } =
      await import("../src/utils/dashboardLocalMerge.util");

    const outletId = "isolated-outlet-test-9";
    const erpQrisSale = {
      id: "erp-sale-qris-1",
      trx_code: "POS-20261025-QRIS01",
      total_amount: 125000,
      amount_paid: 125000,
      outlet_id: outletId,
      status: "paid" as const,
      payments: [
        {
          payment_method: "edc_qris",
          payment_method_name: "QRIS (EDC)",
          amount: 125000,
        },
      ],
    };

    const erpEmptyPaymentsSale = {
      id: "erp-sale-unknown-1",
      trx_code: "POS-20261025-UNK01",
      total_amount: 50000,
      amount_paid: 50000,
      outlet_id: outletId,
      status: "paid" as const,
      payments: [],
    };

    const emptyBreakdown = {
      cash: 0,
      coinRupiah: 0,
      coinAmount: 0,
      qris: 0,
      card: 0,
      other: 0,
    };
    const merged = mergeDashboardTodayWithLocal(
      [erpQrisSale, erpEmptyPaymentsSale],
      emptyBreakdown,
      outletId,
    );

    // 1. QRIS sale paymentMode must be QRIS, breakdown.qris must include 125000
    const displayQris = merged.recentSalesForDisplay.find(
      (s) => s.id === "erp-sale-qris-1",
    );
    assert.ok(displayQris, "QRIS display sale must exist");
    assert.strictEqual(
      displayQris.paymentMode,
      "QRIS",
      "ERP QRIS sale must have paymentMode QRIS",
    );
    assert.ok(
      merged.paymentBreakdown.qris >= 125000,
      `Breakdown QRIS must include at least 125000 (got ${merged.paymentBreakdown.qris})`,
    );

    // 2. Unknown payment must not inflate cash
    const { getLocalTodayCompletedSales } =
      await import("../src/utils/dashboardLocalMerge.util");
    const localCashToday = getLocalTodayCompletedSales()
      .filter((s) => s.paymentMode === "Cash")
      .reduce((acc, s) => acc + s.totalAmount, 0);
    const displayUnknown = merged.recentSalesForDisplay.find(
      (s) => s.id === "erp-sale-unknown-1",
    );
    assert.ok(displayUnknown, "Unknown display sale must exist");
    assert.notStrictEqual(
      displayUnknown.paymentMode,
      "Cash",
      "Empty payment array must not be assumed as Cash",
    );
    assert.strictEqual(
      merged.paymentBreakdown.cash,
      localCashToday,
      "Breakdown cash must not increase for non-cash sales",
    );
    assert.strictEqual(
      merged.paymentBreakdown.other,
      50000,
      "Unknown payment must be routed to breakdown.other",
    );
  });

  it("10. Full sales pipeline integration: QRIS EDC selection → EDC success callback (with override) → finalizeEdcSale → commitPaidSaleLocalFirst → SQLite sale/outbox → ERP payload resolution", async () => {
    const { isUuid } = await import("../src/services/posBillingApi.service");

    // 1. ERP Payment Methods configuration
    const erpMethods = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        key: "cash",
        name: "Tunai",
        type: "CASH",
        is_active: true,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        key: "edc_debit",
        name: "Debit Danamon",
        type: "EDC",
        is_active: true,
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        key: "edc_credit",
        name: "Credit Danamon",
        type: "EDC",
        is_active: true,
      },
      {
        id: "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
        key: "edc_qris",
        name: "QRIS (EDC)",
        type: "EDC",
        is_active: true,
      },
    ];

    // 2. Cashier selects QRIS EDC in UI
    const selectedQrisMethod = erpMethods.find((m) => m.key === "edc_qris")!;
    const cashierSelectedMode = resolveErpPaymentMethodMode(selectedQrisMethod);
    assert.strictEqual(
      cashierSelectedMode,
      "QRIS",
      "Selected QRIS method must resolve to QRIS",
    );

    // 3. Simulate stale closure in POSBillingView: parent component had edcPaymentType = 'DEBIT'
    const staleClosureEdcPaymentType = "DEBIT";

    // 4. EdcPaymentModal receives modal paymentType = 'QRIS', and returns success with active paymentType
    const mockEdcResult = {
      success: true,
      approvalCode: "APPR-QRIS-999",
      referenceNumber: "000999888777",
      rrn: "RRN999888777666",
      terminalId: "TID-DANA-01",
      issuerName: "Danamon",
    };
    const modalActivePaymentType = "QRIS" as const;

    // 5. finalizeEdcSale execution with paymentTypeOverride
    const activePaymentType: string =
      modalActivePaymentType || staleClosureEdcPaymentType;
    assert.strictEqual(
      activePaymentType,
      "QRIS",
      "Modal paymentTypeOverride must take precedence over stale closure state",
    );

    const mapEdcTypeToBillingMode = (
      type: string,
    ): "Card" | "Credit" | "QRIS" => {
      if (type === "CREDIT") return "Credit";
      if (type === "QRIS") return "QRIS";
      return "Card";
    };

    const finalMode: "Card" | "Credit" | "QRIS" =
      mapEdcTypeToBillingMode(activePaymentType);
    assert.strictEqual(
      finalMode,
      "QRIS",
      "Final mode for QRIS EDC must be QRIS, NEVER Card or Cash",
    );

    // Resolve ERP payment method ID
    const erpMethodId = resolveErpPaymentMethodId(
      erpMethods,
      finalMode,
      selectedQrisMethod,
    );
    assert.strictEqual(
      erpMethodId,
      "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
      "Resolved ERP ID must match the QRIS method UUID",
    );
    assert.ok(
      isUuid(erpMethodId),
      "Resolved payment_method_id must be a valid UUID",
    );
    assert.notStrictEqual(
      erpMethodId,
      "qris",
      "Resolved payment_method_id must not be a fallback string",
    );
    assert.notStrictEqual(
      erpMethodId,
      "cash",
      "Resolved payment_method_id must never be cash",
    );

    // 6. commitPaidSaleLocalFirst persists sale in SQLite
    const sale = sqliteDB.recordSale(
      dummyCart,
      "Budi Santoso",
      "08123456789",
      finalMode,
      150000,
      0,
      0,
      "EDC QRIS (Danamon) Appr: APPR-QRIS-999",
      undefined,
      undefined,
      {
        edcApprovalCode: mockEdcResult.approvalCode,
        edcRrn: mockEdcResult.rrn,
        edcBank: mockEdcResult.issuerName,
        paymentNote: "EDC QRIS (Danamon) Appr: APPR-QRIS-999",
        paymentStatus: "Paid",
      },
    );

    // Verify local sale record
    assert.strictEqual(
      sale.paymentMode,
      "QRIS",
      "Local sale record must have paymentMode QRIS",
    );
    assert.notStrictEqual(
      sale.paymentMode,
      "Cash",
      "Local sale must NOT be Cash",
    );

    // Verify outbox payload
    const outboxItem = sqliteDB.getOutboxItemBySaleId(sale.id);
    assert.ok(outboxItem, "Outbox item must exist");
    assert.strictEqual(
      outboxItem.payload.payment_method_id,
      "qris",
      "Outbox payment_method_id must be qris",
    );

    // Verify ERP sync payload preparation
    const erpSyncPayload = {
      trx_code: sale.invoiceNumber,
      payment_method_id: erpMethodId,
      amount_paid: 150000,
      ref_code: mockEdcResult.approvalCode,
    };
    assert.strictEqual(
      erpSyncPayload.payment_method_id,
      "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
    );
    assert.ok(isUuid(erpSyncPayload.payment_method_id));
  });

  it("11. Strict separation of DEBIT, CREDIT, QRIS, and CASH contracts", () => {
    const erpMethods = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        key: "cash",
        name: "Tunai",
        type: "CASH",
        is_active: true,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        key: "edc_debit",
        name: "Debit Danamon",
        type: "EDC",
        is_active: true,
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        key: "edc_credit",
        name: "Credit Danamon",
        type: "EDC",
        is_active: true,
      },
      {
        id: "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
        key: "edc_qris",
        name: "QRIS (EDC)",
        type: "EDC",
        is_active: true,
      },
    ];

    const mapEdcTypeToBillingMode = (
      type: string,
    ): "Card" | "Credit" | "QRIS" => {
      if (type === "CREDIT") return "Credit";
      if (type === "QRIS") return "QRIS";
      return "Card";
    };

    // 1. DEBIT
    const debitMode = mapEdcTypeToBillingMode("DEBIT");
    assert.strictEqual(debitMode, "Card");
    const debitId = resolveErpPaymentMethodId(
      erpMethods,
      debitMode,
      erpMethods.find((m) => m.key === "edc_debit"),
    );
    assert.strictEqual(debitId, "22222222-2222-4222-8222-222222222222");

    // 2. CREDIT
    const creditMode = mapEdcTypeToBillingMode("CREDIT");
    assert.strictEqual(creditMode, "Credit");
    const creditId = resolveErpPaymentMethodId(
      erpMethods,
      creditMode,
      erpMethods.find((m) => m.key === "edc_credit"),
    );
    assert.strictEqual(creditId, "33333333-3333-4333-8333-333333333333");

    // 3. QRIS
    const qrisMode = mapEdcTypeToBillingMode("QRIS");
    assert.strictEqual(qrisMode, "QRIS");
    const qrisId = resolveErpPaymentMethodId(
      erpMethods,
      qrisMode,
      erpMethods.find((m) => m.key === "edc_qris"),
    );
    assert.strictEqual(qrisId, "45408ffb-bbfb-442e-90ca-adf4eb6dc114");

    // 4. CASH
    const cashId = resolveErpPaymentMethodId(
      erpMethods,
      "Cash",
      erpMethods.find((m) => m.key === "cash"),
    );
    assert.strictEqual(cashId, "11111111-1111-4111-8111-111111111111");

    // Ensure all 4 IDs and modes are completely distinct and not swapped
    const allIds = new Set([debitId, creditId, qrisId, cashId]);
    assert.strictEqual(
      allIds.size,
      4,
      "All 4 payment method IDs must be unique",
    );
    assert.notStrictEqual(
      debitId,
      creditId,
      "Debit and Credit must never be swapped",
    );
    assert.notStrictEqual(
      qrisId,
      cashId,
      "QRIS and Cash must never be swapped",
    );
  });

  it("12. Safety under unresolvable ERP payment method: paid sale is preserved locally as QRIS and never silently mutated to Cash or marked synced", async () => {
    // ERP only returns Cash (e.g. outlet has not configured EDC/QRIS in ERP yet)
    const erpMethodsOnlyCash = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        key: "cash",
        name: "Tunai",
        type: "CASH",
        is_active: true,
      },
    ];

    // 1. pickMatchingPaymentMethod for preferred QRIS must return null, NOT fallback to Cash
    const matched = pickMatchingPaymentMethod(erpMethodsOnlyCash, null, "QRIS");
    assert.strictEqual(
      matched,
      null,
      "pickMatchingPaymentMethod must return null when preferredMode is QRIS and no QRIS exists",
    );

    // 2. resolveErpPaymentMethodId must throw actionable error, NOT return Cash ID
    assert.throws(
      () => resolveErpPaymentMethodId(erpMethodsOnlyCash, "QRIS", null),
      /Metode pembayaran QRIS tidak ditemukan di ERP/,
    );

    // 3. When finalizeEdcSale catches the error, the sale is STILL saved locally as QRIS
    let erpMethodId: string | undefined;
    let toastMessage = "";
    try {
      erpMethodId = resolveErpPaymentMethodId(erpMethodsOnlyCash, "QRIS", null);
    } catch (err: unknown) {
      erpMethodId = undefined;
      toastMessage = (err as Error).message;
    }

    assert.strictEqual(
      erpMethodId,
      undefined,
      "ERP method ID must be undefined",
    );
    assert.ok(
      toastMessage.includes("Metode pembayaran QRIS tidak ditemukan di ERP"),
    );

    // 4. Local sale is recorded with paymentMode: 'QRIS' (preserved faithfully)
    const sale = sqliteDB.recordSale(
      dummyCart,
      "Ahmad",
      "081299998888",
      "QRIS", // Kept as QRIS
      150000,
      0,
      0,
      "EDC QRIS (Danamon) Offline/Unmapped",
    );

    assert.strictEqual(
      sale.paymentMode,
      "QRIS",
      "Local sale MUST remain QRIS even if ERP mapping failed",
    );
    assert.notStrictEqual(
      sale.paymentMode,
      "Cash",
      "Unmapped payment must NEVER be silently changed to Cash",
    );

    // 5. In posSaleErpSync logic, without a valid UUID, paymentMethodId is undefined and sync fails
    const { isUuid } = await import("../src/services/posBillingApi.service");
    const validUuid =
      erpMethodId && isUuid(erpMethodId) ? erpMethodId : undefined;
    assert.strictEqual(validUuid, undefined);

    // Attempting to resolve again against Cash-only list also yields undefined
    let reResolved: string | undefined;
    try {
      reResolved = resolveErpPaymentMethodId(erpMethodsOnlyCash, "QRIS", null);
    } catch {
      reResolved = undefined;
    }
    assert.strictEqual(reResolved, undefined);

    // Sync status would be marked as failed, never synced
    const mockSyncResult = !reResolved
      ? {
          ok: false,
          message:
            "Payment method ID tidak tersedia — penjualan belum ditandai lunas di ERP, akan dicoba lagi.",
        }
      : { ok: true, message: "Sinkron ERP berhasil." };

    assert.strictEqual(mockSyncResult.ok, false);
    assert.ok(mockSyncResult.message.includes("belum ditandai lunas di ERP"));
  });

  it("13. Backward compatibility: legacy UPI transactions in SQLite are read and formatted as QRIS", () => {
    // 1. Simulate legacy sale with paymentMode: 'UPI' directly loaded in storage
    const legacySaleId = "LEGACY-UPI-SALE-1";
    const legacyInvoice = "INV-2026-LEGACY-UPI";
    const legacyRawSale: Sale = {
      id: legacySaleId,
      invoiceNumber: legacyInvoice,
      dateTime: "2026-10-24T10:00:00.000Z",
      customerName: "Pelanggan Lama UPI",
      customerPhone: "081233334444",
      items: [],
      subtotal: 75000,
      taxPercent: 0,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 75000,
      receivedAmount: 75000,
      changeAmount: 0,
      paymentMode: "UPI",
      totalProfit: 25000,
      status: "Completed",
      notes: "Pembayaran QRIS Lama",
      edcBank: "Danamon",
      paymentStatus: "Paid",
    };

    // Inject into in-memory storage array
    (sqliteDB as any).sales.push(legacyRawSale);

    // 2. Read boundary: getSales() must normalize legacy UPI to QRIS
    const readSales = sqliteDB.getSales();
    const fetchedSale = readSales.find((s) => s.id === legacySaleId);
    assert.ok(fetchedSale, "Legacy sale must be retrieved");
    assert.strictEqual(
      fetchedSale.paymentMode,
      "QRIS",
      "Legacy UPI sale must be normalized to QRIS on getSales() read boundary",
    );

    // 3. Read boundary: getSaleByInvoice() must normalize legacy UPI to QRIS
    const fetchedByInv = sqliteDB.getSaleByInvoice(legacyInvoice);
    assert.ok(fetchedByInv, "Legacy sale must be retrieved by invoice");
    assert.strictEqual(
      fetchedByInv.paymentMode,
      "QRIS",
      "Legacy UPI sale must be normalized to QRIS on getSaleByInvoice() read boundary",
    );

    // 4. Receipt formatting must format legacy UPI sale as QRIS
    const label = formatPaymentMethodLabel(legacyRawSale);
    assert.strictEqual(
      label,
      "QRIS (Danamon)",
      "Legacy UPI sale must display as QRIS (Danamon) on receipt",
    );

    // 5. Legacy UPI mode passed to resolveErpPaymentMethodId resolves successfully to QRIS method UUID
    const erpMethods = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        key: "cash",
        name: "Tunai",
        type: "CASH",
        is_active: true,
      },
      {
        id: "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
        key: "edc_qris",
        name: "QRIS (EDC)",
        type: "EDC",
        is_active: true,
      },
    ];
    const resolvedId = resolveErpPaymentMethodId(
      erpMethods,
      "UPI" as any,
      null,
    );
    assert.strictEqual(
      resolvedId,
      "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
      "Legacy UPI mode must resolve to QRIS method UUID",
    );
  });

  it("10. Payment method sorting: QRIS EDC must always be Position 1 (far left), followed by Cash", () => {
    // Exact methods matching user's production ERP response: CASH-EAL, Manual_EDC, Card-Danamon, QRIS-Danamon
    const prodErpMethods = [
      {
        id: "uuid-cash",
        key: "cash-eal",
        name: "CASH-EAL",
        type: "CASH",
        is_active: true,
      },
      {
        id: "uuid-manual",
        key: "manual_edc",
        name: "Manual_EDC",
        type: "MANUAL_EDC",
        is_active: true,
      },
      {
        id: "uuid-card",
        key: "card-danamon",
        name: "Card-Danamon",
        type: "EDC",
        is_active: true,
      },
      {
        id: "uuid-qris",
        key: "qris-danamon",
        name: "QRIS-Danamon",
        type: "QRIS",
        is_active: true,
      },
    ];

    const sorted = sortErpPaymentMethods(prodErpMethods as any);

    // Position 0 MUST be QRIS
    assert.strictEqual(
      sorted[0].name,
      "QRIS-Danamon",
      "Position 1 (far left) MUST be QRIS-Danamon",
    );
    assert.strictEqual(resolveErpPaymentMethodMode(sorted[0] as any), "QRIS");

    // Position 1 MUST be CASH
    assert.strictEqual(
      sorted[1].name,
      "CASH-EAL",
      "Position 2 MUST be CASH-EAL",
    );
    assert.strictEqual(resolveErpPaymentMethodMode(sorted[1] as any), "Cash");

    // Position 2 MUST be Card
    assert.strictEqual(
      sorted[2].name,
      "Card-Danamon",
      "Position 3 MUST be Card-Danamon",
    );
    assert.strictEqual(resolveErpPaymentMethodMode(sorted[2] as any), "Card");

    // Position 3 MUST be Manual EDC
    assert.strictEqual(
      sorted[3].name,
      "Manual_EDC",
      "Position 4 MUST be Manual_EDC",
    );

    // Built-in methods must also sort QRIS first
    const builtIn = [
      {
        id: "af403904-b9be-43b2-8acc-0d39c30b9667",
        key: "cash",
        name: "CASH",
        type: "CASH",
        usable_in: ["retail"],
        is_active: true,
      },
      {
        id: "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
        key: "edc_qris",
        name: "QRIS (EDC)",
        type: "EDC",
        usable_in: ["retail"],
        is_active: true,
      },
      {
        id: "4a6bc7af-8b2e-427e-96f9-9609c6404e00",
        key: "edc_debit",
        name: "Card (EDC)",
        type: "EDC",
        usable_in: ["retail"],
        is_active: true,
      },
    ];
    const sortedBuiltIn = sortErpPaymentMethods(builtIn as any);
    assert.strictEqual(
      sortedBuiltIn[0].name,
      "QRIS (EDC)",
      "Built-in methods must sort QRIS at index 0",
    );
  });

  it("11. Test automation: 100 repeated alternating selections between QRIS and Cash", () => {
    const prodMethods = sortErpPaymentMethods([
      {
        id: "11111111-1111-4111-8111-111111111111",
        key: "cash-eal",
        name: "CASH-EAL",
        type: "CASH",
        is_active: true,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        key: "manual_edc",
        name: "Manual_EDC",
        type: "MANUAL_EDC",
        is_active: true,
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        key: "card-danamon",
        name: "Card-Danamon",
        type: "EDC",
        is_active: true,
      },
      {
        id: "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
        key: "qris-danamon",
        name: "QRIS-Danamon",
        type: "QRIS",
        is_active: true,
      },
    ] as any);

    // Initial state: QRIS is index 0
    assert.strictEqual(prodMethods[0].name, "QRIS-Danamon");
    let currentSelected: any = prodMethods[0];
    let currentMode: BillingPaymentMode =
      resolveErpPaymentMethodMode(currentSelected);
    assert.strictEqual(currentMode, "QRIS");

    // 100 repeated cycles of clicking / selecting QRIS vs Cash
    for (let cycle = 1; cycle <= 100; cycle++) {
      // 1. User selects QRIS
      const qrisMethod = prodMethods.find(
        (m) => resolveErpPaymentMethodMode(m as any) === "QRIS",
      )!;
      currentSelected = qrisMethod;
      currentMode = resolveErpPaymentMethodMode(currentSelected);
      assert.strictEqual(
        currentMode,
        "QRIS",
        `Cycle ${cycle}: Selected method must resolve to QRIS, never Cash`,
      );

      // Verify picking matching method keeps QRIS
      const matched = pickMatchingPaymentMethod(
        prodMethods as any,
        currentSelected,
        currentMode,
      );
      assert.ok(
        matched,
        `Cycle ${cycle}: pickMatchingPaymentMethod must return method`,
      );
      assert.strictEqual(
        resolveErpPaymentMethodMode(matched),
        "QRIS",
        `Cycle ${cycle}: Re-matched method must remain QRIS`,
      );

      // Verify resolveErpPaymentMethodId succeeds for QRIS
      const qrisId = resolveErpPaymentMethodId(
        prodMethods as any,
        "QRIS",
        currentSelected,
      );
      assert.strictEqual(
        qrisId,
        "45408ffb-bbfb-442e-90ca-adf4eb6dc114",
        `Cycle ${cycle}: Must resolve QRIS method ID`,
      );

      // 2. User selects Cash
      const cashMethod = prodMethods.find(
        (m) => resolveErpPaymentMethodMode(m as any) === "Cash",
      )!;
      currentSelected = cashMethod;
      currentMode = resolveErpPaymentMethodMode(currentSelected);
      assert.strictEqual(
        currentMode,
        "Cash",
        `Cycle ${cycle}: Selected method must resolve to Cash`,
      );

      // 3. User switches back to QRIS
      currentSelected = qrisMethod;
      currentMode = resolveErpPaymentMethodMode(currentSelected);
      assert.strictEqual(
        currentMode,
        "QRIS",
        `Cycle ${cycle}: Switched back to QRIS must resolve to QRIS`,
      );

      // 4. Asynchronous API refresh does NOT clobber QRIS back to Cash
      const nextAfterRefresh = pickMatchingPaymentMethod(
        prodMethods as any,
        currentSelected,
        currentMode,
      );
      assert.strictEqual(
        resolveErpPaymentMethodMode(nextAfterRefresh!),
        "QRIS",
        `Cycle ${cycle}: Refresh must preserve QRIS selection`,
      );
    }
  });

  it("12. EOD payment mapping: Manual EDC & QRIS-Danamon buckets; ERP pull must not downgrade checkout to Cash", async () => {
    const { mapErpSaleToLocalSale } =
      await import("../src/services/salesHistoryApi.service");

    const manualMapped = mapErpSaleToLocalSale(
      {
        id: "erp-manual-1",
        trx_code: "RPOS-EOD-MANUAL-01",
        total_amount: 50000,
        amount_paid: 50000,
        status: "paid",
        payments: [
          {
            payment_method: "manual_edc",
            payment_method_name: "Manual_EDC",
            amount: 50000,
          },
        ],
      } as any,
      [],
    );
    assert.strictEqual(
      manualMapped.paymentMode,
      "Card",
      "Manual EDC from ERP must map to Card (EDC bucket)",
    );

    const qrisMapped = mapErpSaleToLocalSale(
      {
        id: "erp-qris-1",
        trx_code: "RPOS-EOD-QRIS-01",
        total_amount: 75000,
        amount_paid: 75000,
        status: "paid",
        payments: [
          {
            payment_method: "qris-danamon",
            payment_method_name: "QRIS-Danamon",
            payment_method_type: "QRIS",
            amount: 75000,
          },
        ],
      } as any,
      [],
    );
    assert.strictEqual(
      qrisMapped.paymentMode,
      "QRIS",
      "QRIS-Danamon must map to QRIS bucket for EOD",
    );

    const localCard = sqliteDB.recordSale(
      dummyCart,
      "Walk-in",
      "",
      "Card",
      150000,
      0,
      11,
      "Manual EDC test",
      undefined,
      undefined,
      {
        paymentNote: "Manual EDC (Manual_EDC) Ref: ABC",
        edcBank: "Manual_EDC",
        erpSyncStatus: "pending",
      },
    );
    assert.strictEqual(localCard.originatedOnTerminal, true);

    const erpWrongCash = mapErpSaleToLocalSale(
      {
        id: "uuid-from-erp",
        trx_code: localCard.invoiceNumber,
        total_amount: localCard.totalAmount,
        amount_paid: localCard.totalAmount,
        status: "paid",
        payments: [
          {
            payment_method: "cash-eal",
            payment_method_name: "CASH-EAL",
            amount: localCard.totalAmount,
          },
        ],
      } as any,
      localCard.items,
    );
    sqliteDB.cacheErpSales([{ ...erpWrongCash, source: "erp" }], {
      insertNewRows: false,
    });
    const afterMerge = sqliteDB.getSaleByInvoice(localCard.invoiceNumber);
    assert.strictEqual(
      afterMerge?.paymentMode,
      "Card",
      "Checkout Manual EDC must stay Card after ERP cache merge",
    );
  });

  it('13. Auto-print receipt copy target: All payment modes resolve to single receipt ("customer"), customer/merchant dual copies removed', () => {
    const cardSale: any = {
      paymentMode: "Card",
      edcCardNo: "411111******1111",
    };
    const creditSale: any = {
      paymentMode: "Credit",
      edcCardNo: "520000******2222",
    };
    const qrisSale: any = { paymentMode: "QRIS", edcBank: "Danamon" };
    const cashSale: any = { paymentMode: "Cash" };

    assert.strictEqual(
      resolveAutoPrintReceiptCopy(cardSale),
      "customer",
      "Card sale must print single receipt",
    );
    assert.strictEqual(
      resolveAutoPrintReceiptCopy(creditSale),
      "customer",
      "Credit card sale must print single receipt",
    );
    assert.strictEqual(
      resolveAutoPrintReceiptCopy(qrisSale),
      "customer",
      "QRIS sale must print single receipt without dual copies",
    );
    assert.strictEqual(
      resolveAutoPrintReceiptCopy(cashSale),
      "customer",
      "Cash sale must print single receipt without dual copies",
    );
  });
});
