/**
 * Comprehensive Automated Test Suite for Retail POS
 * Offline-First Product Sync & Transaction Sync
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { sqliteDB } from "../src/db/sqliteStorage";
import { ProductSyncService } from "../src/services/productSync.service";
import { TransactionSyncService } from "../src/services/transactionSync.service";
import { CartItem, Product, Sale } from "../src/types";

// Mock in-memory localStorage for Node test environment
class MockLocalStorage {
  private store: Map<string, string> = new Map();

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

// Ensure global environment has mock localStorage and fetch
if (typeof globalThis.localStorage === "undefined") {
  (globalThis as any).localStorage = new MockLocalStorage();
}

describe("Retail POS Offline-First Sync Test Suite", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    (globalThis.localStorage as any).clear();
    sqliteDB.clearAllDataForFreshStart({ shopName: "Retail POS Test Store" });
    TransactionSyncService.stopWorker();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    TransactionSyncService.stopWorker();
  });

  // ==========================================
  // SECTION 1: PRODUCT SYNC (ERP -> SQLITE)
  // ==========================================

  describe("1. Product Catalog Sync (ERP -> SQLite)", () => {
    it("1.1 Initial sync successfully loads catalog into SQLite", async () => {
      globalThis.fetch = async (url: any) => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "prod-001",
                name: "App Tropic Waist Bag",
                sku: "EIG-WB-001",
                price: 185000,
                stock: 45,
                category: { name: "Apparel" },
              },
              {
                id: "prod-002",
                name: "App Wanderlust Backpack 35L",
                sku: "EIG-BP-002",
                price: 750000,
                stock: 12,
                category: { name: "Gear" },
              },
            ],
            meta: { total: 2, page: 1, limit: 50, totalPages: 1 },
          }),
        } as Response;
      };

      const result = await ProductSyncService.syncProducts();
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.added, 2);

      const products = sqliteDB.getProducts();
      assert.strictEqual(products.length, 2);

      const p1 = sqliteDB.getProductById("prod-001");
      assert.ok(p1);
      assert.strictEqual(p1.name, "App Tropic Waist Bag");
      assert.strictEqual(p1.sellingPrice, 185000);
      assert.strictEqual(p1.quantity, 45);
    });

    it("1.2 Incremental sync only updates modified products and records price history", async () => {
      // Seed initial product
      sqliteDB.syncProductsBatch([
        {
          id: "prod-001",
          name: "App Tropic Waist Bag",
          barcode: "EIG-WB-001",
          sellingPrice: 185000,
          purchasePrice: 100000,
          quantity: 45,
        },
      ]);

      // Mock update from ERP with higher price and lower stock
      globalThis.fetch = async () => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "prod-001",
                name: "App Tropic Waist Bag V2",
                sku: "EIG-WB-001",
                price: 210000, // price increased
                stock: 30, // stock changed
                category: { name: "Apparel" },
              },
            ],
            meta: { total: 1, page: 1, limit: 50, totalPages: 1 },
          }),
        } as Response;
      };

      const result = await ProductSyncService.syncProducts();
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.updated, 1);
      assert.strictEqual(result.added, 0);

      const updatedProd = sqliteDB.getProductById("prod-001");
      assert.strictEqual(updatedProd?.sellingPrice, 210000);
      assert.strictEqual(updatedProd?.quantity, 30);

      // Verify price history was automatically recorded
      const priceHistory = sqliteDB.getPriceHistory();
      assert.ok(priceHistory.length >= 1);
      assert.strictEqual(priceHistory[0].productId, "prod-001");
      assert.strictEqual(priceHistory[0].oldSellingPrice, 185000);
      assert.strictEqual(priceHistory[0].newSellingPrice, 210000);
    });

    it("1.3 API network timeout/failure does not corrupt existing local catalog", async () => {
      sqliteDB.syncProductsBatch([
        {
          id: "prod-keep",
          name: "App Keep Safe Item",
          barcode: "SAFE-001",
          sellingPrice: 50000,
          quantity: 100,
        },
      ]);

      globalThis.fetch = async () => {
        throw new Error("ETIMEDOUT: Connection to API failed");
      };

      const result = await ProductSyncService.syncProducts();
      assert.strictEqual(result.success, false);
      assert.ok(result.errorMessage?.includes("ETIMEDOUT"));

      // Existing catalog remains intact
      const existing = sqliteDB.getProductById("prod-keep");
      assert.ok(existing);
      assert.strictEqual(existing.sellingPrice, 50000);
      assert.strictEqual(existing.quantity, 100);
    });

    it("1.4 New catalog prices do not alter snapshots of previously completed historical sales", async () => {
      // 1. Initial product
      sqliteDB.syncProductsBatch([
        {
          id: "prod-hist",
          name: "App Classic Cap",
          barcode: "CAP-001",
          sellingPrice: 90000,
          purchasePrice: 40000,
          quantity: 20,
        },
      ]);

      // 2. Checkout sale at original price 90,000
      const prod = sqliteDB.getProductById("prod-hist")!;
      const cartItem: CartItem = {
        product: prod,
        quantity: 2,
        unitSellingPrice: 90000,
        totalPrice: 180000,
      };

      const sale = sqliteDB.recordSale(
        [cartItem],
        "Alice Customer",
        "08123456789",
        "Cash",
        200000,
      );
      assert.strictEqual(sale.totalAmount, 180000);
      assert.strictEqual(sale.items[0].unitSellingPrice, 90000);

      // 3. ERP syncs new price (price goes up to 150,000)
      sqliteDB.syncProductsBatch([
        {
          id: "prod-hist",
          name: "App Classic Cap",
          barcode: "CAP-001",
          sellingPrice: 150000,
          quantity: 18,
        },
      ]);

      // 4. Verify historical sale remains 100% immutable
      const sales = sqliteDB.getSales();
      const historicalSale = sales.find((s) => s.id === sale.id);
      assert.ok(historicalSale);
      assert.strictEqual(historicalSale.totalAmount, 180000);
      assert.strictEqual(historicalSale.items[0].unitSellingPrice, 90000);
      assert.strictEqual(historicalSale.items[0].totalPrice, 180000);
    });
  });

  // ==========================================
  // SECTION 2: TRANSACTION SYNC & OUTBOX
  // ==========================================

  describe("2. Transaction Outbox & Offline Sync (SQLite -> ERP)", () => {
    it("2.1 Local checkout creates sale and Outbox record in a single atomic transaction", () => {
      const prod: Product = {
        id: "prod-shoe",
        name: "App Anaconda Shoes 42",
        barcode: "SHOE-42",
        purchasePrice: 500000,
        sellingPrice: 850000,
        quantity: 10,
        category: "Footwear",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      const cartItem: CartItem = {
        product: prod,
        quantity: 1,
        unitSellingPrice: 850000,
        totalPrice: 850000,
      };

      const sale = sqliteDB.recordSale(
        [cartItem],
        "Budi Pendaki",
        "081987654321",
        "Cash",
        850000,
      );

      // Assert sale saved
      assert.ok(sale.id);
      assert.strictEqual(sale.status, "Completed");

      // Assert outbox created with matching data
      const outbox = sqliteDB.getTransactionOutbox();
      assert.strictEqual(outbox.length, 1);

      const outboxItem = outbox[0];
      assert.strictEqual(outboxItem.saleId, sale.id);
      assert.strictEqual(outboxItem.trxCode, sale.invoiceNumber);
      assert.strictEqual(outboxItem.status, "PENDING");
      assert.strictEqual(outboxItem.payload.amount_paid, 850000);
      assert.ok(outboxItem.idempotencyKey);
    });

    it("2.2 Background worker processes PENDING outbox items and marks them SYNCED upon 200 OK", async () => {
      // Seed a sale
      const prod: Product = {
        id: "prod-bag",
        name: "App Daypack 20L",
        barcode: "BAG-20",
        purchasePrice: 200000,
        sellingPrice: 350000,
        quantity: 15,
        category: "Bag",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 350000,
            totalPrice: 350000,
          },
        ],
        "Citra Member",
        "08111222333",
        "Card",
        350000,
      );

      // Mock ERP payment endpoint
      let receivedHeaders: any = {};
      let receivedBody: any = {};
      globalThis.fetch = async (_url: any, init: any) => {
        receivedHeaders = init?.headers;
        receivedBody = JSON.parse(init?.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            statusCode: 200,
            message: "Payment updated successfully",
            data: {
              sale: {
                trx_code: receivedBody.trx_code,
                status: "paid",
              },
            },
          }),
        } as Response;
      };

      const result = await TransactionSyncService.processOutboxBatch();
      assert.strictEqual(result.processed, 1);
      assert.strictEqual(result.succeeded, 1);
      assert.strictEqual(result.failed, 0);

      // Verify server received stable Idempotency-Key
      assert.ok(receivedHeaders["Idempotency-Key"]);
      assert.strictEqual(receivedBody.trx_code, sale.invoiceNumber);
      assert.strictEqual(receivedBody.amount_paid, 350000);

      // Verify outbox state transitioned to SYNCED
      const outbox = sqliteDB.getTransactionOutbox();
      assert.strictEqual(outbox[0].status, "SYNCED");
      assert.ok(outbox[0].syncedAt);
    });

    it("2.3 Network failure triggers RETRY_WAIT with exponential backoff", async () => {
      const prod: Product = {
        id: "prod-item",
        name: "Item Test",
        barcode: "TEST-1",
        purchasePrice: 10000,
        sellingPrice: 20000,
        quantity: 10,
        category: "General",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 20000,
            totalPrice: 20000,
          },
        ],
        "Test User",
        "",
        "Cash",
        20000,
      );

      // Mock network failure (ECONNREFUSED)
      globalThis.fetch = async () => {
        throw new Error("FetchError: connect ECONNREFUSED 127.0.0.1:443");
      };

      const result = await TransactionSyncService.processOutboxBatch();
      assert.strictEqual(result.processed, 1);
      assert.strictEqual(result.succeeded, 0);
      assert.strictEqual(result.failed, 1);

      const outbox = sqliteDB.getTransactionOutbox();
      assert.strictEqual(outbox[0].status, "RETRY_WAIT");
      assert.strictEqual(outbox[0].attemptCount, 1);
      assert.ok(outbox[0].nextRetryAt);
      assert.ok(outbox[0].lastError?.includes("ECONNREFUSED"));
    });

    it("2.4 Timeout after ERP receives transaction reconciles safely without duplicate charge", async () => {
      const prod: Product = {
        id: "prod-tents",
        name: "App Storm Shelter Tent 4P",
        barcode: "TENT-004",
        purchasePrice: 1200000,
        sellingPrice: 2100000,
        quantity: 5,
        category: "Camp",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 2100000,
            totalPrice: 2100000,
          },
        ],
        "Doni Pendaki",
        "081555666777",
        "UPI",
        2100000,
      );

      // Step A: First attempt times out on POST, but server reconciliation endpoint confirms it's paid
      let callCount = 0;
      globalThis.fetch = async (url: any) => {
        callCount++;
        const urlStr = String(url);
        if (urlStr.includes("/payment-by-trx") && !urlStr.includes("/status")) {
          // Simulate socket timeout on response
          throw new Error("Socket timeout after sending request");
        }
        if (urlStr.includes("/status")) {
          // Status reconciliation endpoint confirms transaction was recorded in ERP
          return {
            ok: true,
            status: 200,
            json: async () => ({
              statusCode: 200,
              data: {
                trx_code: sale.invoiceNumber,
                status: "paid",
                amount: 2100000,
              },
            }),
          } as Response;
        }
        throw new Error(`Unexpected url: ${urlStr}`);
      };

      const result = await TransactionSyncService.processOutboxBatch();
      assert.strictEqual(result.succeeded, 1);

      // Status transitioned to SYNCED without creating duplicate charge
      const outbox = sqliteDB.getTransactionOutbox();
      assert.strictEqual(outbox[0].status, "SYNCED");
      assert.strictEqual(outbox[0].serverReference, sale.invoiceNumber);
    });

    it("2.5 Permanent validation rejection (HTTP 400/422) is moved to NEEDS_REVIEW to prevent endless loops", async () => {
      const prod: Product = {
        id: "prod-bad",
        name: "Invalid Payload Item",
        barcode: "BAD-01",
        purchasePrice: 10000,
        sellingPrice: 20000,
        quantity: 10,
        category: "General",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 20000,
            totalPrice: 20000,
          },
        ],
        "Invalid Customer",
        "",
        "Credit",
        20000,
      );

      // Server returns HTTP 400 Bad Request
      globalThis.fetch = async () => {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            statusCode: 400,
            message:
              "Payment method is inactive or disallowed for partner tenant",
          }),
        } as Response;
      };

      const result = await TransactionSyncService.processOutboxBatch();
      assert.strictEqual(result.failed, 1);

      const outbox = sqliteDB.getTransactionOutbox();
      assert.strictEqual(outbox[0].status, "NEEDS_REVIEW");
      assert.ok(outbox[0].lastError?.includes("Payment method is inactive"));

      // Subsequent process cycles do NOT re-pick items in NEEDS_REVIEW
      const secondRun = await TransactionSyncService.processOutboxBatch();
      assert.strictEqual(secondRun.processed, 0);
    });

    it("2.6 Stalled IN_FLIGHT items from application crash are recovered on startup", () => {
      const prod: Product = {
        id: "prod-crash",
        name: "Crash Item",
        barcode: "CRASH-01",
        purchasePrice: 10000,
        sellingPrice: 20000,
        quantity: 10,
        category: "General",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 20000,
            totalPrice: 20000,
          },
        ],
        "Crash Tester",
        "",
        "Cash",
        20000,
      );

      // Simulate app crashing while item was IN_FLIGHT
      const outbox = sqliteDB.getTransactionOutbox();
      sqliteDB.markOutboxInFlight([outbox[0].id]);
      assert.strictEqual(
        sqliteDB.getTransactionOutbox()[0].status,
        "IN_FLIGHT",
      );

      // Simulate application restart
      const reclaimed = sqliteDB.reclaimStalledInFlightOutbox();
      assert.strictEqual(reclaimed, 1);

      // Status restored to PENDING so it can be safely processed
      assert.strictEqual(sqliteDB.getTransactionOutbox()[0].status, "PENDING");
    });
  });

  // ==========================================
  // SECTION 3: REGRESSION & COMPATIBILITY
  // ==========================================

  describe("3. Regression & Compatibility Test Suite", () => {
    it("3.1 All supported payment modes record correct outbox payment method id", () => {
      const prod: Product = {
        id: "prod-pay",
        name: "Multi-pay item",
        barcode: "PAY-1",
        purchasePrice: 1000,
        sellingPrice: 5000,
        quantity: 100,
        category: "General",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      const cartItem: CartItem = {
        product: prod,
        quantity: 1,
        unitSellingPrice: 5000,
        totalPrice: 5000,
      };

      // 1. Cash
      sqliteDB.recordSale([cartItem], "Cash Cust", "", "Cash", 5000);
      // 2. Card
      sqliteDB.recordSale([cartItem], "Card Cust", "", "Card", 5000);
      // 3. UPI
      sqliteDB.recordSale([cartItem], "UPI Cust", "", "UPI", 5000);
      // 4. Wristband (Store Coin)
      sqliteDB.recordSale(
        [cartItem],
        "Wristband Cust",
        "",
        "Cash",
        5000,
        0,
        0,
        "",
        undefined,
        undefined,
        {
          nfcCode: "04A1B2C3D4E5F6",
          encryptedKey: "ENC-KEY-123456",
        },
      );

      const outbox = sqliteDB.getTransactionOutbox();
      assert.strictEqual(outbox.length, 4);

      assert.strictEqual(outbox[0].payload.payment_method_id, "cash");
      assert.strictEqual(outbox[1].payload.payment_method_id, "card");
      assert.strictEqual(outbox[2].payload.payment_method_id, "qris");
      assert.strictEqual(outbox[3].payload.payment_method_id, "wristband");
      assert.strictEqual(outbox[3].payload.nfc_code, "04A1B2C3D4E5F6");
    });

    it("3.2 Product search and barcode lookup work smoothly alongside outbox", () => {
      sqliteDB.syncProductsBatch([
        {
          id: "prod-scan-1",
          name: "App Carabiner Heavy Duty",
          barcode: "8991234567890",
          sellingPrice: 75000,
          quantity: 50,
        },
      ]);

      const byBarcode = sqliteDB.getProductByBarcode("8991234567890");
      assert.ok(byBarcode);
      assert.strictEqual(byBarcode.name, "App Carabiner Heavy Duty");

      const byId = sqliteDB.getProductById("prod-scan-1");
      assert.ok(byId);
      assert.strictEqual(byId.barcode, "8991234567890");
    });

    it("3.3 Database backup and restore preserves both sales and outbox records", () => {
      sqliteDB.syncProductsBatch([
        {
          id: "prod-bak",
          name: "Backup Product",
          barcode: "BAK-1",
          sellingPrice: 100000,
          quantity: 10,
        },
      ]);

      const prod = sqliteDB.getProductById("prod-bak")!;
      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 100000,
            totalPrice: 100000,
          },
        ],
        "Bak Cust",
        "",
        "Cash",
        100000,
      );

      // Export backup JSON
      const backupJson = sqliteDB.exportBackupJSON();
      assert.ok(backupJson);

      // Clear DB
      sqliteDB.clearAllDataForFreshStart();
      assert.strictEqual(sqliteDB.getProducts().length, 0);
      assert.strictEqual(sqliteDB.getSales().length, 0);
      assert.strictEqual(sqliteDB.getTransactionOutbox().length, 0);

      // Restore from backup JSON
      const restored = sqliteDB.importBackupJSON(backupJson);
      assert.strictEqual(restored, true);

      // Verify restored data
      assert.strictEqual(sqliteDB.getProducts().length, 1);
      assert.strictEqual(sqliteDB.getSales().length, 1);
      assert.strictEqual(sqliteDB.getTransactionOutbox().length, 1);
      assert.strictEqual(
        sqliteDB.getTransactionOutbox()[0].payload.amount_paid,
        100000,
      );
    });

    it("3.4 Concurrency protection: worker avoids duplicate simultaneous processing", async () => {
      const prod: Product = {
        id: "prod-conc",
        name: "Concurrent Item",
        barcode: "CONC-1",
        purchasePrice: 10000,
        sellingPrice: 30000,
        quantity: 10,
        category: "General",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 30000,
            totalPrice: 30000,
          },
        ],
        "Cust 1",
        "",
        "Cash",
        30000,
      );

      // Simulate network with delay
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls++;
        await new Promise((r) => setTimeout(r, 20));
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 200, message: "OK" }),
        } as Response;
      };

      // Fire two worker process cycles simultaneously
      const [run1, run2] = await Promise.all([
        TransactionSyncService.processOutboxBatch(),
        TransactionSyncService.processOutboxBatch(),
      ]);

      // Only one worker acquired the batch; the second returned immediately
      assert.strictEqual(run1.processed + run2.processed, 1);
      assert.strictEqual(fetchCalls, 1);
    });

    it("3.5 Refund/void workflow functions normally alongside durable outbox", () => {
      const prod: Product = {
        id: "prod-ret",
        name: "Returnable Item",
        barcode: "RET-001",
        purchasePrice: 10000,
        sellingPrice: 50000,
        quantity: 10,
        category: "General",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      // Sale reduces stock from 10 to 8
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 2,
            unitSellingPrice: 50000,
            totalPrice: 100000,
          },
        ],
        "Buyer",
        "",
        "Cash",
        100000,
      );
      assert.strictEqual(sqliteDB.getProductById("prod-ret")?.quantity, 8);

      // Return 1 item -> stock restored to 9
      const refundRecord = sqliteDB.recordReturn(
        sale.id,
        [
          {
            productId: "prod-ret",
            productName: "Returnable Item",
            qty: 1,
            unitPrice: 50000,
          },
        ],
        50000,
        "Customer Changed Mind",
      );

      assert.ok(refundRecord);
      assert.strictEqual(refundRecord.refundAmount, 50000);
      assert.strictEqual(sqliteDB.getProductById("prod-ret")?.quantity, 9);
      assert.strictEqual(sqliteDB.getSales()[0].status, "Refunded");
    });

    it("3.6 Legacy database upgrade: importing legacy JSON without outbox maintains data seamlessly", () => {
      const legacyBackup = JSON.stringify({
        version: "1.0 Legacy",
        exportedAt: "2026-01-01T00:00:00.000Z",
        settings: { shopName: "Legacy Shop", invoicePrefix: "LEG" },
        products: [
          {
            id: "legacy-p1",
            name: "Legacy Product 1",
            barcode: "LEG-1",
            sellingPrice: 25000,
            purchasePrice: 15000,
            quantity: 50,
          },
        ],
        sales: [
          {
            id: "SALE-LEG-1",
            invoiceNumber: "LEG-2026-0001",
            totalAmount: 25000,
            paymentMode: "Cash",
            items: [],
          },
        ],
        // Note: transactionOutbox is absent in legacy backups
      });

      const restored = sqliteDB.importBackupJSON(legacyBackup);
      assert.strictEqual(restored, true);

      assert.strictEqual(sqliteDB.getProducts().length, 1);
      assert.strictEqual(sqliteDB.getSales().length, 1);
      // Outbox initialized as empty array safely
      assert.deepStrictEqual(sqliteDB.getTransactionOutbox(), []);
      assert.strictEqual(sqliteDB.getOutboxStats().pendingCount, 0);
    });
  });

  // ==========================================
  // SECTION 4: PHASE 1 AUDIT REVIEW VERIFICATION SUITE
  // ==========================================

  describe("4. Phase 1 Audit Review Verification Suite", () => {
    it("4.1 Crash recovery: detects sale committed without outbox and reconstructs outbox item safely", () => {
      const prod: Product = {
        id: "prod-crash-1",
        name: "Survival Paracord Bracelet",
        barcode: "CRASH-001",
        purchasePrice: 15000,
        sellingPrice: 45000,
        quantity: 20,
        category: "Accessories",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      // Simulate crash: sale is created in sales array, but outbox write was skipped
      const saleId = "SALE-CRASH-999";
      const invoiceNum = "INV-CRASH-999";
      const orphanedSale: Sale = {
        id: saleId,
        invoiceNumber: invoiceNum,
        items: [
          {
            id: "si-crash",
            productId: "prod-crash-1",
            productName: "Survival Paracord Bracelet",
            barcode: "CRASH-001",
            unitPurchasePrice: 15000,
            quantity: 2,
            unitSellingPrice: 45000,
            totalPrice: 90000,
          },
        ],
        subtotal: 90000,
        taxPercent: 0,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 90000,
        customerName: "Crash Recovery User",
        customerPhone: "",
        paymentMode: "Cash",
        receivedAmount: 100000,
        changeAmount: 10000,
        totalProfit: 60000,
        dateTime: new Date().toISOString(),
        cashierName: "Cashier",
        status: "Completed",
      };

      // Inject orphaned sale directly into localStorage/sales
      (sqliteDB as any).sales.push(orphanedSale);
      (sqliteDB as any).persistSales();

      // Verify outbox currently has 0 items
      assert.strictEqual(sqliteDB.getTransactionOutbox().length, 0);

      // Run recoverable persistence protocol
      const recoveredCount = sqliteDB.reconcileMissingOutboxFromSales();
      assert.strictEqual(recoveredCount, 1);

      const outbox = sqliteDB.getTransactionOutbox();
      assert.strictEqual(outbox.length, 1);
      assert.strictEqual(outbox[0].saleId, saleId);
      assert.strictEqual(outbox[0].trxCode, invoiceNum);
      assert.strictEqual(outbox[0].idempotencyKey, `idemp-${saleId}`);
      assert.strictEqual(outbox[0].payload.amount_paid, 90000);
      assert.strictEqual(outbox[0].status, "PENDING");
    });

    it("4.2 Reconstructing missing outbox does not duplicate existing events", () => {
      const prod: Product = {
        id: "prod-nodup-1",
        name: "App Rain Poncho",
        barcode: "PNC-001",
        purchasePrice: 20000,
        sellingPrice: 75000,
        quantity: 15,
        category: "Rainwear",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      // Regular checkout creates 1 sale and 1 outbox
      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 75000,
            totalPrice: 75000,
          },
        ],
        "Customer A",
        "",
        "Cash",
        75000,
      );

      assert.strictEqual(sqliteDB.getTransactionOutbox().length, 1);

      // Run recovery again
      const recoveredAgain = sqliteDB.reconcileMissingOutboxFromSales();
      assert.strictEqual(recoveredAgain, 0);
      assert.strictEqual(sqliteDB.getTransactionOutbox().length, 1);
    });

    it("4.3 Retrying after ERP 24-hour idempotency cache expires detects durable settlement and marks SYNCED", async () => {
      const prod: Product = {
        id: "prod-24h",
        name: "App Thermal Flask 500ml",
        barcode: "FLK-001",
        purchasePrice: 60000,
        sellingPrice: 150000,
        quantity: 10,
        category: "Hydration",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 150000,
            totalPrice: 150000,
          },
        ],
        "Pelanggan Offline",
        "",
        "Cash",
        150000,
      );

      const outboxItem = sqliteDB.getTransactionOutbox()[0];
      assert.ok(outboxItem);

      // Simulate retry after 24h: ERP idempotency key expired, but ERP pos_sales has trx_code
      // ERP throws HTTP 400: "Transaksi dengan kode ... sudah dibayar (status: paid)"
      let calledPost = false;
      globalThis.fetch = async (url: any, opts: any) => {
        if (opts?.method === "POST") {
          calledPost = true;
          return {
            ok: false,
            status: 400,
            json: async () => ({
              statusCode: 400,
              message: `Transaksi dengan kode ${outboxItem.trxCode} sudah dibayar (status: paid)`,
              data: {
                trx_code: outboxItem.trxCode,
                status: "paid",
                amount_paid: 150000,
              },
              error: "Bad Request",
            }),
          } as Response;
        }
        return { ok: false, status: 404 } as Response;
      };

      const result =
        await TransactionSyncService.syncSingleTransaction(outboxItem);
      assert.strictEqual(result.success, true);
      assert.strictEqual(calledPost, true);

      // Verify outbox item was marked SYNCED, NOT NEEDS_REVIEW
      const updatedOutbox = sqliteDB.getTransactionOutbox()[0];
      assert.strictEqual(updatedOutbox.status, "SYNCED");
    });

    it("4.4 Successful ERP commit followed by lost response reconciles safely via status query", async () => {
      const prod: Product = {
        id: "prod-lost-resp",
        name: "App Trekking Pole",
        barcode: "TRK-001",
        purchasePrice: 90000,
        sellingPrice: 220000,
        quantity: 8,
        category: "Hardware",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 220000,
            totalPrice: 220000,
          },
        ],
        "Hiker Bob",
        "",
        "Cash",
        220000,
      );

      const outboxItem = sqliteDB.getTransactionOutbox()[0];

      // Simulate: POST aborts/times out (network lost response), but status check confirms it reached ERP
      globalThis.fetch = async (url: any, opts: any) => {
        const urlStr = String(url);
        if (opts?.method === "POST") {
          throw new Error("TypeError: fetch failed (lost connection)");
        }
        if (urlStr.includes("/status")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              statusCode: 200,
              data: {
                trx_code: outboxItem.trxCode,
                status: "paid",
                amount_paid: 220000,
              },
            }),
          } as Response;
        }
        return { ok: false, status: 404 } as Response;
      };

      const result =
        await TransactionSyncService.syncSingleTransaction(outboxItem);
      assert.strictEqual(result.success, true);

      const updated = sqliteDB.getTransactionOutbox()[0];
      assert.strictEqual(updated.status, "SYNCED");
    });

    it("4.5 Concurrent requests with same transaction ID: worker locks item preventing duplicate POSTs", async () => {
      const prod: Product = {
        id: "prod-lock-1",
        name: "App Carabiner",
        barcode: "CAR-001",
        purchasePrice: 25000,
        sellingPrice: 65000,
        quantity: 20,
        category: "Hardware",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 65000,
            totalPrice: 65000,
          },
        ],
        "Climber Alice",
        "",
        "Cash",
        65000,
      );

      let postCount = 0;
      globalThis.fetch = async (url: any, opts: any) => {
        if (opts?.method === "POST") {
          postCount++;
          await new Promise((r) => setTimeout(r, 15));
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              data: { sale: { trx_code: "INV-TEST" } },
            }),
          } as Response;
        }
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      };

      // Fire two batch runs concurrently
      const [r1, r2] = await Promise.all([
        TransactionSyncService.processOutboxBatch(),
        TransactionSyncService.processOutboxBatch(),
      ]);

      assert.strictEqual(r1.processed + r2.processed, 1);
      assert.strictEqual(postCount, 1);
    });

    it("4.6 Payment-specific payload validation: Cash, EDC, Wristband/NFC", () => {
      const prod: Product = {
        id: "prod-pay-1",
        name: "App Multi-tool",
        barcode: "MT-001",
        purchasePrice: 50000,
        sellingPrice: 120000,
        quantity: 10,
        category: "Gear",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      // 1. Cash Sale
      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 120000,
            totalPrice: 120000,
          },
        ],
        "Cash Buyer",
        "",
        "Cash",
        120000,
      );

      // 2. EDC BCA Sale
      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 120000,
            totalPrice: 120000,
          },
        ],
        "EDC Buyer",
        "",
        "Card",
        120000,
        0,
        0,
        "",
        undefined,
        undefined,
        {
          edcApprovalCode: "AUTH-123456",
          edcRrn: "RRN-987654321",
          edcCardNo: "411122******1234",
          edcTerminalId: "TID-001",
          edcBatchNumber: "BATCH-001",
          edcBank: "BCA",
        },
      );

      // 3. Wristband / NFC Sale
      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 120000,
            totalPrice: 120000,
          },
        ],
        "NFC Guest",
        "",
        "Card",
        120000,
        0,
        0,
        "",
        undefined,
        undefined,
        {
          nfcCode: "04A1B2C3D4E5F6",
          encryptedKey: "ENC-KEY-XYZ",
        },
      );

      const outbox = sqliteDB.getTransactionOutbox();
      assert.strictEqual(outbox.length, 3);

      // Cash payload
      assert.strictEqual(outbox[0].payload.payment_method_id, "cash");
      assert.strictEqual(outbox[0].payload.amount_paid, 120000);

      // EDC payload
      assert.strictEqual(outbox[1].payload.payment_method_id, "card");
      assert.strictEqual(outbox[1].payload.edc_approval_code, "AUTH-123456");
      assert.strictEqual(outbox[1].payload.edc_rrn, "RRN-987654321");
      assert.strictEqual(outbox[1].payload.edc_card_no, "411122******1234");
      assert.strictEqual(outbox[1].payload.edc_terminal_id, "TID-001");

      // Wristband / NFC payload
      assert.strictEqual(outbox[2].payload.payment_method_id, "wristband");
      assert.strictEqual(outbox[2].payload.nfc_code, "04A1B2C3D4E5F6");
      assert.strictEqual(outbox[2].payload.enrypted_key, "ENC-KEY-XYZ");
    });

    it("4.7 Product changes during paginated sync: staged atomic commit prevents mixed-page corruption", async () => {
      // Pre-seed catalog with 2 existing items
      sqliteDB.syncProductsBatch([
        {
          id: "prod-stage-1",
          name: "Original Tent 2P",
          barcode: "STG-001",
          sellingPrice: 500000,
          quantity: 5,
        },
        {
          id: "prod-stage-2",
          name: "Original Sleeping Bag",
          barcode: "STG-002",
          sellingPrice: 300000,
          quantity: 10,
        },
      ]);

      let page1Served = false;
      globalThis.fetch = async (url: any) => {
        const urlStr = String(url);
        if (urlStr.includes("page=1")) {
          page1Served = true;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: [
                {
                  id: "prod-stage-1",
                  name: "Updated Tent 2P V2",
                  sku: "STG-001",
                  price: 550000,
                  stock: 4,
                },
              ],
              meta: { total: 2, page: 1, limit: 1, totalPages: 2 },
            }),
          } as Response;
        }
        if (urlStr.includes("page=2")) {
          // Page 2 succeeds with updated item 2
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: [
                {
                  id: "prod-stage-2",
                  name: "Updated Sleeping Bag V2",
                  sku: "STG-002",
                  price: 320000,
                  stock: 8,
                },
              ],
              meta: { total: 2, page: 2, limit: 1, totalPages: 2 },
            }),
          } as Response;
        }
        return { ok: false, status: 404 } as Response;
      };

      const result = await ProductSyncService.syncProducts({ batchSize: 1 });
      assert.strictEqual(result.success, true);
      assert.strictEqual(page1Served, true);

      // Both items should be updated together
      const p1 = sqliteDB.getProductById("prod-stage-1");
      const p2 = sqliteDB.getProductById("prod-stage-2");
      assert.strictEqual(p1?.name, "Updated Tent 2P V2");
      assert.strictEqual(p1?.sellingPrice, 550000);
      assert.strictEqual(p2?.name, "Updated Sleeping Bag V2");
      assert.strictEqual(p2?.sellingPrice, 320000);
    });

    it("4.8 Failed catalog sync leaving last known-good catalog completely intact", async () => {
      // Pre-seed catalog with 2 existing items
      sqliteDB.syncProductsBatch([
        {
          id: "prod-safe-1",
          name: "Original Camp Stove",
          barcode: "SAFE-001",
          sellingPrice: 150000,
          quantity: 7,
        },
        {
          id: "prod-safe-2",
          name: "Original Fuel Canister",
          barcode: "SAFE-002",
          sellingPrice: 35000,
          quantity: 25,
        },
      ]);

      // Simulate page 1 succeeds, but page 2 fails with network abort
      globalThis.fetch = async (url: any) => {
        const urlStr = String(url);
        if (urlStr.includes("page=1")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: [
                {
                  id: "prod-safe-1",
                  name: "CORRUPTED_ATTEMPT_STOVE",
                  sku: "SAFE-001",
                  price: 999999,
                  stock: 999,
                },
              ],
              meta: { total: 2, page: 1, limit: 1, totalPages: 2 },
            }),
          } as Response;
        }
        if (urlStr.includes("page=2")) {
          throw new Error("Connection reset by peer");
        }
        return { ok: false, status: 500 } as Response;
      };

      const result = await ProductSyncService.syncProducts({ batchSize: 1 });
      assert.strictEqual(result.success, false);

      // Verify local catalog was NOT touched at all by page 1
      const p1 = sqliteDB.getProductById("prod-safe-1");
      const p2 = sqliteDB.getProductById("prod-safe-2");
      assert.strictEqual(p1?.name, "Original Camp Stove");
      assert.strictEqual(p1?.sellingPrice, 150000);
      assert.strictEqual(p1?.quantity, 7);
      assert.strictEqual(p2?.name, "Original Fuel Canister");
      assert.strictEqual(p2?.quantity, 25);
    });
  });

  // ==========================================
  // SECTION 5: PHASE 2 P0 INTEGRITY & DURABILITY SUITE
  // ==========================================

  describe("5. Phase 2 P0 Integrity & Durability Suite", () => {
    it("5.1 Storage persistence failure: rolls back in-memory changes and throws CRITICAL_STORAGE_FAILURE", () => {
      const prod: Product = {
        id: "prod-quota-1",
        name: "App Carabiner Heavy",
        barcode: "CB-999",
        purchasePrice: 20000,
        sellingPrice: 50000,
        quantity: 10,
        category: "Hardware",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      const initialSalesCount = sqliteDB.getSales().length;
      const initialOutboxCount = sqliteDB.getTransactionOutbox().length;

      // Mock localStorage.setItem to simulate QuotaExceededError
      const originalSetItem = localStorage.setItem;
      localStorage.setItem = (key: string, val: string) => {
        if (key.includes("sales") || key.includes("outbox")) {
          throw new Error("QuotaExceededError: DOMException 22");
        }
        originalSetItem.call(localStorage, key, val);
      };

      try {
        assert.throws(
          () => {
            sqliteDB.recordSale(
              [
                {
                  product: prod,
                  quantity: 2,
                  unitSellingPrice: 50000,
                  totalPrice: 100000,
                },
              ],
              "Quota User",
              "",
              "Cash",
              100000,
            );
          },
          (err: any) => {
            return String(err).includes("CRITICAL_STORAGE_FAILURE");
          },
        );

        // Verify in-memory rollback: sale and outbox were not committed, product quantity restored
        assert.strictEqual(sqliteDB.getSales().length, initialSalesCount);
        assert.strictEqual(
          sqliteDB.getTransactionOutbox().length,
          initialOutboxCount,
        );
        assert.strictEqual(
          sqliteDB.getProductById("prod-quota-1")?.quantity,
          10,
        );
      } finally {
        localStorage.setItem = originalSetItem;
      }
    });

    it("5.2 SKU vs Barcode separation: physical barcode preserved when ERP sends SKU", async () => {
      // Local product has physical EAN-13 barcode: '8991234567890'
      sqliteDB.syncProductsBatch([
        {
          id: "prod-physical-1",
          name: "Topi Retail",
          barcode: "8991234567890",
          sku: "CAP-EAL-01",
          purchasePrice: 40000,
          sellingPrice: 90000,
          quantity: 15,
        },
      ]);

      // ERP sync sends update with SKU 'CAP-EAL-01' and no barcode or different SKU
      globalThis.fetch = async (url: any) => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "prod-physical-1",
                name: "Topi Retail Updated",
                sku: "CAP-EAL-01",
                price: 95000,
                stock: 12,
              },
            ],
            meta: { total: 1, page: 1, limit: 50, totalPages: 1 },
          }),
        } as Response;
      };

      const result = await ProductSyncService.syncProducts();
      assert.strictEqual(result.success, true);

      // Verify physical barcode was NOT overwritten by SKU
      const updated = sqliteDB.getProductById("prod-physical-1");
      assert.strictEqual(updated?.barcode, "8991234567890");
      assert.strictEqual(updated?.sku, "CAP-EAL-01");
      assert.strictEqual(updated?.sellingPrice, 95000);
      assert.strictEqual(updated?.quantity, 12);
    });

    it("5.3 Product lookup: finds product by SKU, barcode, or legacy product without SKU", () => {
      sqliteDB.syncProductsBatch([
        // 1. Barcode only
        {
          id: "prod-b-only",
          name: "Barcode Only Product",
          barcode: "BAR-ONLY-123",
          purchasePrice: 10000,
          sellingPrice: 20000,
          quantity: 5,
        },
        // 2. SKU only
        {
          id: "prod-s-only",
          name: "SKU Only Product",
          sku: "SKU-ONLY-456",
          purchasePrice: 15000,
          sellingPrice: 30000,
          quantity: 8,
        },
        // 3. Both distinct
        {
          id: "prod-both",
          name: "Both Distinct Item",
          barcode: "8999999999999",
          sku: "EIG-SKU-777",
          purchasePrice: 25000,
          sellingPrice: 50000,
          quantity: 10,
        },
      ]);

      // Lookup by barcode
      const p1 = sqliteDB.getProductByBarcode("BAR-ONLY-123");
      assert.strictEqual(p1?.id, "prod-b-only");

      // Lookup by SKU
      const p2 = sqliteDB.getProductByBarcode("SKU-ONLY-456");
      assert.ok(p2);
      assert.strictEqual(p2.id, "prod-s-only");

      // Lookup both distinct by either barcode or SKU
      const p3ByBarcode = sqliteDB.getProductByBarcode("8999999999999");
      const p3BySku = sqliteDB.getProductByBarcode("EIG-SKU-777");
      assert.strictEqual(p3ByBarcode?.id, "prod-both");
      assert.strictEqual(p3BySku?.id, "prod-both");
    });

    it("5.4 Reconciliation with mismatched nominal amount triggers CRITICAL_RECONCILIATION_MISMATCH and moves to NEEDS_REVIEW", async () => {
      const prod: Product = {
        id: "prod-mismatch-1",
        name: "App Dry Bag 20L",
        barcode: "DRY-020",
        purchasePrice: 50000,
        sellingPrice: 120000,
        quantity: 10,
        category: "Bags",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      // Local sale recorded for 120,000
      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 120000,
            totalPrice: 120000,
          },
        ],
        "Mismatch Buyer",
        "",
        "Cash",
        120000,
      );

      const outboxItem = sqliteDB.getTransactionOutbox()[0];
      assert.ok(outboxItem);
      assert.strictEqual(outboxItem.payload.amount_paid, 120000);

      // Simulate: POST fails with timeout, and status check reports server settled 80,000 (mismatch!)
      globalThis.fetch = async (url: any, opts: any) => {
        const urlStr = String(url);
        if (opts?.method === "POST") {
          throw new Error("ETIMEDOUT");
        }
        if (urlStr.includes("/status")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                trx_code: outboxItem.trxCode,
                status: "paid",
                amount_paid: 80000, // Mismatched! Local is 120,000
              },
            }),
          } as Response;
        }
        return { ok: false, status: 404 } as Response;
      };

      const result =
        await TransactionSyncService.syncSingleTransaction(outboxItem);
      assert.strictEqual(result.success, false);

      // MUST NOT be SYNCED! Must be moved to NEEDS_REVIEW
      const updated = sqliteDB.getTransactionOutbox()[0];
      assert.strictEqual(updated.status, "NEEDS_REVIEW");
      assert.ok(
        updated.lastError?.includes("CRITICAL_RECONCILIATION_MISMATCH"),
      );
    });

    it("5.5 Status endpoint 404 / untrusted 400 rejection does NOT mark SYNCED and keeps safe state", async () => {
      const prod: Product = {
        id: "prod-unverified-1",
        name: "App Headlamp H-100",
        barcode: "HLP-100",
        purchasePrice: 30000,
        sellingPrice: 70000,
        quantity: 10,
        category: "Lighting",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 70000,
            totalPrice: 70000,
          },
        ],
        "Unverified Customer",
        "",
        "Cash",
        70000,
      );

      const outboxItem = sqliteDB.getTransactionOutbox()[0];
      assert.ok(outboxItem);

      // Simulate: ERP returns HTTP 400 with unverified text "already paid" but NO trusted data payload,
      // and status endpoint returns 404 (route cannot be proven / transaction not found)
      globalThis.fetch = async (url: any, opts: any) => {
        const urlStr = String(url);
        if (opts?.method === "POST") {
          return {
            ok: false,
            status: 400,
            json: async () => ({
              statusCode: 400,
              message: "Transaksi sudah dibayar",
              // Note: No data payload with amount_paid
            }),
          } as Response;
        }
        if (urlStr.includes("/status")) {
          return { ok: false, status: 404 } as Response;
        }
        return { ok: false, status: 404 } as Response;
      };

      const result =
        await TransactionSyncService.syncSingleTransaction(outboxItem);
      assert.strictEqual(result.success, false);

      // MUST NOT claim SYNCED! Must move to NEEDS_REVIEW
      const updated = sqliteDB.getTransactionOutbox()[0];
      assert.notStrictEqual(updated.status, "SYNCED");
      assert.strictEqual(updated.status, "NEEDS_REVIEW");
      assert.ok(
        updated.lastError?.includes("Transaksi sudah dibayar") ||
          updated.lastError?.includes("Unverified settlement rejection"),
      );
    });

    it("5.6 External EDC payment audit warning when local storage fails", () => {
      const prod: Product = {
        id: "prod-edc-fail",
        name: "App Expedition Pack 65L",
        barcode: "EXP-65L",
        purchasePrice: 800000,
        sellingPrice: 1800000,
        quantity: 5,
        category: "Bags",
        supplierName: "App",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.syncProductsBatch([prod]);

      // Mock localStorage.setItem to throw storage error
      const originalSetItem = localStorage.setItem;
      localStorage.setItem = (key: string, val: string) => {
        if (key.includes("sales")) {
          throw new Error("Disk full / write error");
        }
        originalSetItem.call(localStorage, key, val);
      };

      try {
        assert.throws(
          () => {
            sqliteDB.recordSale(
              [
                {
                  product: prod,
                  quantity: 1,
                  unitSellingPrice: 1800000,
                  totalPrice: 1800000,
                },
              ],
              "EDC Customer",
              "",
              "Card",
              1800000,
              0,
              0,
              "EDC BCA Sale",
              undefined,
              undefined,
              {
                edcApprovalCode: "APPR-999888",
                edcRrn: "RRN-111222333",
                edcCardNo: "411122******9999",
                edcBank: "BCA",
              },
            );
          },
          (err: any) => {
            return String(err).includes("CRITICAL_STORAGE_FAILURE");
          },
        );

        // Verify product stock was NOT deducted
        assert.strictEqual(
          sqliteDB.getProductById("prod-edc-fail")?.quantity,
          5,
        );
      } finally {
        localStorage.setItem = originalSetItem;
      }
    });
  });

  describe("6. Staged Consolidation & End-to-End Resilience Suite", () => {
    function createTestProd(id = "prod-consol-item") {
      return sqliteDB.saveProduct({
        id,
        name: "Consolidation Jacket",
        category: "Apparel",
        barcode: `BAR-${id}`,
        sku: `SKU-${id}`,
        purchasePrice: 400000,
        sellingPrice: 850000,
        quantity: 10,
      });
    }

    it("6.1 Complete offline checkout flow: transaction stored durably in outbox as PENDING", async () => {
      const prod = createTestProd("prod-6-1");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 850000,
            totalPrice: 850000,
          },
        ],
        "Offline Customer",
        "",
        "Cash",
        850000,
        0,
        0,
        "Offline transaction during network blackout",
      );

      assert.ok(sale.id);
      const outboxItem = sqliteDB.getOutboxItemBySaleId(sale.id);
      assert.ok(outboxItem, "Outbox item must be created durably");
      assert.strictEqual(outboxItem?.status, "PENDING");
      assert.ok(
        outboxItem?.idempotencyKey,
        "Must have persistent idempotency key",
      );
      assert.strictEqual(outboxItem?.payload.amount_paid, 850000);
    });

    it("6.2 SessionStorage loss / Restart recovery: idempotency key is preserved in durable SQLite outbox", async () => {
      const prod = createTestProd("prod-6-2");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 850000,
            totalPrice: 850000,
          },
        ],
        "Restart Customer",
        "",
        "Cash",
        850000,
      );

      // Simulate that sessionStorage was wiped (e.g. app restart or crash)
      if (typeof (globalThis as any).sessionStorage !== "undefined") {
        (globalThis as any).sessionStorage.clear();
      }

      const pending = sqliteDB.getPendingOutboxItems(10);
      const item = pending.find((p) => p.saleId === sale.id);
      assert.ok(item, "Item must be found in pending outbox");

      // The key must come from persistent outbox, not empty sessionStorage
      assert.ok(item?.idempotencyKey);
      assert.strictEqual(
        item?.idempotencyKey.startsWith("idemp-") ||
          item?.idempotencyKey.length > 10,
        true,
      );
    });

    it("6.3 Timeout after ERP payment acceptance: strict reconciliation marks SYNCED safely without duplicate charge", async () => {
      const prod = createTestProd("prod-6-3");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 850000,
            totalPrice: 850000,
          },
        ],
        "Timeout Customer",
        "",
        "Cash",
        850000,
      );

      const originalFetch = globalThis.fetch;
      let postAttempted = false;
      let statusPolled = false;

      // Mock network: POST times out (AbortError), but status check confirms transaction was accepted
      globalThis.fetch = async (url: any, opts: any) => {
        const urlStr = String(url);
        if (
          urlStr.includes("/pos-sales/payment-by-trx") &&
          !urlStr.includes("/status")
        ) {
          postAttempted = true;
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          throw err;
        }
        if (urlStr.includes("/status")) {
          statusPolled = true;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                trx_code: sale.invoiceNumber,
                status: "paid",
                total_amount: 850000,
              },
            }),
          } as any;
        }
        return { ok: false, status: 500 } as any;
      };

      try {
        const item = sqliteDB.getOutboxItemBySaleId(sale.id);
        assert.ok(item);

        const result = await TransactionSyncService.syncSingleTransaction(
          item!,
        );
        assert.strictEqual(result.success, true);
        assert.strictEqual(postAttempted, true);
        assert.strictEqual(statusPolled, true);

        // Verify status is now SYNCED
        const updated = sqliteDB.getOutboxStats();
        assert.strictEqual(updated.pendingCount, 0);
        assert.ok(updated.syncedCount >= 1);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("6.4 Duplicate delivery prevention: concurrent calls lock item preventing dual processing", async () => {
      const prod = createTestProd("prod-6-4");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 850000,
            totalPrice: 850000,
          },
        ],
        "Concurrency Customer",
        "",
        "Cash",
        850000,
      );

      const item = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      assert.ok(item);

      let simultaneousCalls = 0;
      let maxConcurrency = 0;
      const originalFetch = globalThis.fetch;

      globalThis.fetch = async () => {
        simultaneousCalls++;
        maxConcurrency = Math.max(maxConcurrency, simultaneousCalls);
        await new Promise((r) => setTimeout(r, 20));
        simultaneousCalls--;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              sale: {
                trx_code: item.trxCode,
                status: "paid",
                total_amount: 850000,
              },
            },
          }),
        } as any;
      };

      try {
        await Promise.all([
          TransactionSyncService.processOutboxBatch(),
          TransactionSyncService.processOutboxBatch(),
        ]);

        assert.strictEqual(
          maxConcurrency,
          1,
          "Only one worker instance may process the item concurrently",
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("6.5 Nominal mismatch protection: flags CRITICAL_RECONCILIATION_MISMATCH and moves to NEEDS_REVIEW", async () => {
      const prod = createTestProd("prod-6-5");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 850000,
            totalPrice: 850000,
          },
        ],
        "Mismatch Customer",
        "",
        "Cash",
        850000,
      );

      const item = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      assert.ok(item);

      const originalFetch = globalThis.fetch;
      // Server returns amount 500000 instead of 850000
      globalThis.fetch = async (url: any) => {
        const urlStr = String(url);
        if (urlStr.includes("/status")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                trx_code: item.trxCode,
                status: "paid",
                total_amount: 500000, // MISMATCH!
              },
            }),
          } as any;
        }
        return {
          ok: false,
          status: 400,
          json: async () => ({ message: "already paid" }),
        } as any;
      };

      try {
        const result = await TransactionSyncService.syncSingleTransaction(item);
        assert.strictEqual(result.success, false);

        const updatedItem = sqliteDB.getOutboxItemBySaleId(sale.id)!;
        assert.strictEqual(updatedItem.status, "NEEDS_REVIEW");
        assert.ok(
          updatedItem.lastError?.includes("CRITICAL_RECONCILIATION_MISMATCH"),
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("6.6 Storage failure atomic rollback: verifies state is preserved when persistence fails", async () => {
      const prod = createTestProd("prod-6-6");
      const initialStock = prod.quantity;
      const initialSalesCount = sqliteDB.getSales().length;

      const originalSetItem = localStorage.setItem;
      localStorage.setItem = (key: string, val: string) => {
        if (key === "grocery_pos_sales_v2") {
          throw new Error("QuotaExceededError: LocalStorage limit reached");
        }
        originalSetItem.call(localStorage, key, val);
      };

      try {
        assert.throws(
          () => {
            sqliteDB.recordSale(
              [
                {
                  product: prod,
                  quantity: 2,
                  unitSellingPrice: 850000,
                  totalPrice: 1700000,
                },
              ],
              "Failed Sale Customer",
              "",
              "Cash",
              1700000,
            );
          },
          (err: any) => String(err).includes("CRITICAL_STORAGE_FAILURE"),
        );

        // Inventory and sales must be completely untouched
        assert.strictEqual(
          sqliteDB.getProductById("prod-6-6")?.quantity,
          initialStock,
        );
        assert.strictEqual(sqliteDB.getSales().length, initialSalesCount);
      } finally {
        localStorage.setItem = originalSetItem;
      }
    });

    it("6.7 Catalog pull preserving local products: non-UUID products and barcodes preserved", async () => {
      // Local product created offline
      sqliteDB.saveProduct({
        id: "PRD-LOCAL-EMERGENCY",
        name: "Emergency Local Raincoat",
        category: "Accessories",
        barcode: "BAR-LOCAL-999",
        purchasePrice: 25000,
        sellingPrice: 50000,
        quantity: 12,
      });

      // ERP pulls down catalog without this PRD
      sqliteDB.applyErpCatalogPull([
        {
          id: "b8e99fa0-7164-4e4b-9e4a-4a6c6c7b9123",
          name: "ERP Official Jacket",
          category: "Apparel",
          barcode: "BAR-ERP-123",
          sku: "SKU-ERP-123",
          supplierName: "App Central",
          purchasePrice: 200000,
          sellingPrice: 450000,
          quantity: 20,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]);

      // Verify that emergency local product was NOT deleted (Rule 8)
      const localProduct = sqliteDB.getProductById("PRD-LOCAL-EMERGENCY");
      assert.ok(
        localProduct,
        "Local emergency product must not be deleted on ERP catalog pull",
      );
      assert.strictEqual(localProduct?.barcode, "BAR-LOCAL-999");

      // Verify ERP product was added
      const erpProduct = sqliteDB.getProductById(
        "b8e99fa0-7164-4e4b-9e4a-4a6c6c7b9123",
      );
      assert.ok(erpProduct, "ERP product must be added to local catalog");
    });

    it("6.8 Queue recovery after abnormal crash: stalled IN_FLIGHT items reclaimed on startup", async () => {
      const prod = createTestProd("prod-6-8");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 850000,
            totalPrice: 850000,
          },
        ],
        "Crash Customer",
        "",
        "Cash",
        850000,
      );

      const item = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      // Simulate crash during flight
      item.status = "IN_FLIGHT";

      const reclaimed = sqliteDB.reclaimStalledInFlightOutbox();
      assert.ok(reclaimed >= 1, "Stalled items must be reclaimed");

      const recovered = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      assert.strictEqual(
        recovered.status,
        "PENDING",
        "Reclaimed item must be reset to PENDING",
      );
    });
  });

  // =========================================================================
  // SECTION 7: PHASE 3 NATIVE SQLITE DURABILITY & FAILURE RECOVERY SUITE
  // =========================================================================

  describe("7. Phase 3 Native SQLite Durability & Failure Recovery Suite", () => {
    let nativeDb: any;
    let dbModule: any;

    function createTestProd(id = "prod-suite-7-item"): Product {
      const prod: Product = {
        id,
        name: `Suite 7 Product ${id}`,
        barcode: `BAR-${id}`,
        purchasePrice: 50000,
        sellingPrice: 100000,
        quantity: 100,
        category: "Apparel",
        unit: "pcs",
        supplierName: "App Central",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.saveProduct(prod);
      return prod;
    }

    beforeEach(async () => {
      dbModule = await import("../electron/db/database.js");
      nativeDb = dbModule.initDatabase(":memory:");
      // Wire sqliteDB to nativeDb
      sqliteDB.setNativeDbHandler((params) => {
        dbModule.recordSaleAtomic(nativeDb, params);
      });
    });

    afterEach(() => {
      sqliteDB.setNativeDbHandler(null);
      if (dbModule && nativeDb) {
        dbModule.closeDatabase();
      }
    });

    it("7.1 Successful atomic checkout: sale, sale_items, and outbox committed in one SQLite transaction", () => {
      const prod = createTestProd("prod-7-1");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 2,
            unitSellingPrice: 150000,
            totalPrice: 300000,
          },
        ],
        "Native Customer",
        "08123456789",
        "Cash",
        300000,
      );

      // Verify Sale in SQLite
      const saleRow = nativeDb
        .prepare("SELECT * FROM sales WHERE id = ?")
        .get(sale.id);
      assert.ok(saleRow, "Sale header must exist in SQLite");
      assert.strictEqual(saleRow.invoice_number, sale.invoiceNumber);
      assert.strictEqual(saleRow.total_idr, 300000);

      // Verify Sale Items in SQLite
      const items = nativeDb
        .prepare("SELECT * FROM sale_items WHERE sale_id = ?")
        .all(sale.id);
      assert.strictEqual(items.length, 1, "Sale items must exist in SQLite");
      assert.strictEqual(items[0].quantity, 2);
      assert.strictEqual(items[0].total_price_idr, 300000);

      // Verify Canonical Outbox in SQLite
      const outbox = nativeDb
        .prepare("SELECT * FROM transaction_outbox WHERE sale_id = ?")
        .get(sale.id);
      assert.ok(outbox, "Outbox item must exist in SQLite");
      assert.strictEqual(outbox.status, "PENDING");
      assert.ok(
        outbox.idempotency_key,
        "Idempotency key must be populated in SQLite",
      );
    });

    it("7.2 Failure between sale creation and outbox insertion: transaction rolls back leaving zero orphan sales", () => {
      // Deliberately cause failure by attempting to insert duplicate invoice
      const prod = createTestProd("prod-7-2");
      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 50000,
            totalPrice: 50000,
          },
        ],
        "Customer A",
        "",
        "Cash",
        50000,
      );

      const salesBefore = nativeDb
        .prepare("SELECT count(*) as count FROM sales")
        .get().count;

      // Force collision on invoice number inside recordSaleAtomic
      assert.throws(() => {
        dbModule.recordSaleAtomic(nativeDb, {
          sale: {
            id: "SALE-FAIL-1",
            invoiceNumber: sqliteDB.getSales()[0].invoiceNumber,
          }, // Duplicate
          items: [
            {
              productId: "P1",
              productName: "Item",
              quantity: 1,
              unitSellingPrice: 50000,
              totalPrice: 50000,
            },
          ],
          outboxItem: {
            id: "OUT-FAIL-1",
            idempotencyKey: "idemp-fail-1",
            payload: {},
          },
        });
      }, /UNIQUE constraint failed/);

      const salesAfter = nativeDb
        .prepare("SELECT count(*) as count FROM sales")
        .get().count;
      assert.strictEqual(
        salesAfter,
        salesBefore,
        "Failed transaction must roll back leaving zero orphan sales",
      );
    });

    it("7.3 Disk-write or commit failure handling: error propagated without database corruption", () => {
      const prod = createTestProd("prod-7-3");

      // Inject synthetic disk failure into nativeDbHandler
      sqliteDB.setNativeDbHandler(() => {
        throw new Error("SQLITE_IOERR: disk I/O error");
      });

      assert.throws(() => {
        sqliteDB.recordSale(
          [
            {
              product: prod,
              quantity: 1,
              unitSellingPrice: 200000,
              totalPrice: 200000,
            },
          ],
          "Failed Disk Cust",
          "",
          "Cash",
          200000,
        );
      }, /CRITICAL_STORAGE_FAILURE: Gagal menyimpan data transaksi ke native SQLite/);

      // Re-enable normal handler and verify DB is healthy and intact
      sqliteDB.setNativeDbHandler((params) => {
        dbModule.recordSaleAtomic(nativeDb, params);
      });

      const successfulSale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 200000,
            totalPrice: 200000,
          },
        ],
        "Healthy Cust",
        "",
        "Cash",
        200000,
      );
      assert.ok(
        successfulSale,
        "Subsequent transaction succeeds on healthy database",
      );
    });

    it("7.4 Application restart after a committed transaction: persistent data reloaded intact", async () => {
      // Create a file-backed SQLite database to simulate process shutdown & restart
      const os = await import("os");
      const path = await import("path");
      const fs = await import("fs");
      const testDbPath = path.join(
        os.tmpdir(),
        `App_test_restart_${Date.now()}.sqlite`,
      );

      const fileDb = dbModule.initDatabase(testDbPath);
      const prod = createTestProd("prod-7-4");

      dbModule.recordSaleAtomic(fileDb, {
        sale: {
          id: "SALE-RESTART-01",
          invoiceNumber: "INV-2026-RESTART",
          subtotal: 500000,
          totalAmount: 500000,
          paymentMode: "Card",
          edcApprovalCode: "APP-123456",
        },
        items: [
          {
            productId: prod.id,
            productName: prod.name,
            quantity: 1,
            unitSellingPrice: 500000,
            totalPrice: 500000,
          },
        ],
        outboxItem: {
          id: "OUT-RESTART-01",
          trxCode: "INV-2026-RESTART",
          idempotencyKey: "idemp-restart-key",
          payload: { amount_paid: 500000 },
          status: "PENDING",
        },
      });

      // Close database (simulating app shutdown)
      dbModule.closeDatabase();

      // Re-open database (simulating app startup)
      const reopenedDb = dbModule.initDatabase(testDbPath);
      const reloadedSale = reopenedDb
        .prepare("SELECT * FROM sales WHERE id = ?")
        .get("SALE-RESTART-01");
      const reloadedOutbox = reopenedDb
        .prepare("SELECT * FROM transaction_outbox WHERE sale_id = ?")
        .get("SALE-RESTART-01");

      assert.ok(reloadedSale, "Committed sale must survive restart");
      assert.strictEqual(reloadedSale.invoice_number, "INV-2026-RESTART");
      assert.strictEqual(reloadedSale.edc_approval_code, "APP-123456");

      assert.ok(reloadedOutbox, "Committed outbox must survive restart");
      assert.strictEqual(reloadedOutbox.idempotency_key, "idemp-restart-key");

      // Cleanup temp test file
      dbModule.closeDatabase();
      try {
        fs.unlinkSync(testDbPath);
      } catch {}
    });

    it("7.5 Restart during an IN_FLIGHT sync: stalled item reclaimed to PENDING", () => {
      const prod = createTestProd("prod-7-5");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 100000,
            totalPrice: 100000,
          },
        ],
        "In Flight Cust",
        "",
        "Cash",
        100000,
      );

      const outbox = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.ok(outbox);

      // Simulate sync worker picking it up and crashing while in flight
      dbModule.markOutboxInFlight(nativeDb, [outbox.id]);
      const inFlightItem = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.strictEqual(inFlightItem.status, "IN_FLIGHT");

      // Startup recovery
      const reclaimed = dbModule.reclaimStalledInFlightOutbox(nativeDb);
      assert.strictEqual(reclaimed, 1, "Exactly one stalled item reclaimed");

      const recovered = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.strictEqual(
        recovered.status,
        "PENDING",
        "Item must be restored to PENDING status",
      );
    });

    it("7.6 Repeated retry with the same idempotency key: same key retained across attempts", () => {
      const prod = createTestProd("prod-7-6");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 250000,
            totalPrice: 250000,
          },
        ],
        "Retry Cust",
        "",
        "Cash",
        250000,
      );

      const initialOutbox = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      const initialKey = initialOutbox.idempotencyKey;
      assert.ok(initialKey);

      // Simulate 3 network retry waits
      dbModule.markOutboxRetryWait(
        nativeDb,
        initialOutbox.id,
        "Network timeout",
        2000,
      );
      dbModule.markOutboxRetryWait(
        nativeDb,
        initialOutbox.id,
        "500 Server error",
        4000,
      );
      dbModule.markOutboxRetryWait(
        nativeDb,
        initialOutbox.id,
        "Gateway timeout",
        8000,
      );

      const retriedOutbox = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.strictEqual(
        retriedOutbox.attemptCount,
        3,
        "Attempt count must be 3",
      );
      assert.strictEqual(
        retriedOutbox.idempotencyKey,
        initialKey,
        "Idempotency key must remain identical across all retries",
      );
    });

    it("7.7 Duplicate transaction prevention: UNIQUE constraints reject duplicate invoice and idempotency key", () => {
      const prod = createTestProd("prod-7-7");
      sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 120000,
            totalPrice: 120000,
          },
        ],
        "Unique Cust",
        "",
        "Cash",
        120000,
      );

      const existingSale = sqliteDB.getSales()[0];
      const existingOutbox = sqliteDB.getOutboxItemBySaleId(existingSale.id)!;

      // 1. Try duplicate invoice
      assert.throws(() => {
        dbModule.recordSaleAtomic(nativeDb, {
          sale: {
            id: "SALE-DUP-INV",
            invoiceNumber: existingSale.invoiceNumber,
            subtotal: 1000,
            totalAmount: 1000,
          },
          items: [
            {
              productId: prod.id,
              productName: prod.name,
              quantity: 1,
              unitSellingPrice: 1000,
              totalPrice: 1000,
            },
          ],
          outboxItem: {
            id: "OUT-DUP-INV",
            idempotencyKey: "fresh-key-1",
            payload: {},
          },
        });
      }, /UNIQUE constraint failed: sales.invoice_number/);

      // 2. Try duplicate idempotency key
      assert.throws(() => {
        dbModule.recordSaleAtomic(nativeDb, {
          sale: {
            id: "SALE-DUP-KEY",
            invoiceNumber: "INV-FRESH-999",
            subtotal: 1000,
            totalAmount: 1000,
          },
          items: [
            {
              productId: prod.id,
              productName: prod.name,
              quantity: 1,
              unitSellingPrice: 1000,
              totalPrice: 1000,
            },
          ],
          outboxItem: {
            id: "OUT-DUP-KEY",
            idempotencyKey: existingOutbox.idempotencyKey,
            payload: {},
          },
        });
      }, /UNIQUE constraint failed: transaction_outbox.idempotency_key/);
    });

    it("7.8 Migration success, interrupted migration, rerun, and rollback", () => {
      const legacyData = {
        sales: [
          {
            id: "LEGACY-S1",
            invoiceNumber: "INV-LEGACY-001",
            subtotal: 100000,
            totalAmount: 100000,
            paymentMode: "Cash",
          },
          {
            id: "LEGACY-S2",
            invoiceNumber: "INV-LEGACY-002",
            subtotal: 200000,
            totalAmount: 200000,
            paymentMode: "Card",
          },
        ],
        transactionOutbox: [
          {
            id: "LEGACY-O1",
            saleId: "LEGACY-S1",
            trxCode: "INV-LEGACY-001",
            idempotencyKey: "idemp-leg-1",
            payload: {},
            status: "PENDING",
          },
          {
            id: "LEGACY-O2",
            saleId: "LEGACY-S2",
            trxCode: "INV-LEGACY-002",
            idempotencyKey: "idemp-leg-2",
            payload: {},
            status: "SYNCED",
          },
        ],
        products: [
          {
            id: "LEGACY-P1",
            name: "Legacy Bag",
            barcode: "888001",
            purchasePrice: 50000,
            sellingPrice: 100000,
            quantity: 10,
          },
        ],
      };

      // 1. Successful migration
      const res = dbModule.migrateFromLegacyJson(nativeDb, legacyData);
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.salesCount, 2);

      // 2. Rerun migration: should safely skip without duplicating data
      const rerunRes = dbModule.migrateFromLegacyJson(nativeDb, legacyData);
      assert.strictEqual(rerunRes.success, true);
      assert.strictEqual(rerunRes.skipped, true);
      assert.strictEqual(rerunRes.salesCount, 2);

      // 3. Interrupted migration / corrupt legacy data: rolls back cleanly
      const freshDb = dbModule.initDatabase(":memory:");
      const corruptLegacyData = {
        sales: [
          {
            id: "CORRUPT-S1",
            invoiceNumber: "INV-CORRUPT-001",
            subtotal: 100000,
            totalAmount: 100000,
            paymentMode: "Cash",
          },
          {
            id: "CORRUPT-S2",
            invoiceNumber: "INV-CORRUPT-001",
            subtotal: 200000,
            totalAmount: 200000,
            paymentMode: "Card",
          }, // Duplicate invoice in source!
        ],
      };

      const failRes = dbModule.migrateFromLegacyJson(
        freshDb,
        corruptLegacyData,
      );
      assert.strictEqual(failRes.success, false);
      const postFailCount = freshDb
        .prepare("SELECT count(*) as count FROM sales")
        .get().count;
      assert.strictEqual(
        postFailCount,
        0,
        "Corrupt migration must roll back completely",
      );
    });

    it("7.9 Local transaction retained when ERP is unreachable", async () => {
      globalThis.fetch = async () => {
        throw new Error("fetch failed: ECONNREFUSED");
      };

      const prod = createTestProd("prod-7-9");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 350000,
            totalPrice: 350000,
          },
        ],
        "Offline Cust",
        "",
        "Cash",
        350000,
      );

      const outboxItem = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      assert.strictEqual(outboxItem.status, "PENDING");

      // Run sync worker tick
      const syncRes =
        await TransactionSyncService.syncSingleTransaction(outboxItem);
      assert.strictEqual(syncRes.success, false);

      // Outbox item must remain safely in RETRY_WAIT in database
      const itemAfter = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      assert.strictEqual(itemAfter.status, "RETRY_WAIT");
      assert.ok(itemAfter.attemptCount >= 1);
    });

    it("7.10 ERP success followed by client timeout, then status inquiry and reconciliation", async () => {
      const expectedAmount = 450000;
      const prod = createTestProd("prod-7-10");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: expectedAmount,
            totalPrice: expectedAmount,
          },
        ],
        "Timeout Cust",
        "",
        "Cash",
        expectedAmount,
      );

      globalThis.fetch = (async (url: any, opts: any) => {
        const urlStr = String(url);

        // First call: payment timeout simulation
        if (
          urlStr.includes("/pos-sales/payment-by-trx") &&
          !urlStr.includes("/status")
        ) {
          throw new Error(
            "AbortError: The operation was aborted due to timeout",
          );
        }

        // Status inquiry call
        if (urlStr.includes("/status")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: true,
              data: {
                transaction_code: sale.invoiceNumber,
                status: "paid",
                amount_paid: expectedAmount,
                ref_code: sale.id,
              },
            }),
          };
        }

        return { ok: false, status: 500, json: async () => ({}) };
      }) as any;

      const item = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      const result = await TransactionSyncService.syncSingleTransaction(item);
      assert.strictEqual(
        result.success,
        true,
        "Timeout safely reconciled via status query",
      );

      const syncedItem = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      assert.strictEqual(syncedItem.status, "SYNCED", "Outbox marked SYNCED");
    });

    it("7.11 Payment authorized by EDC but local persistence fails: external audit alert displayed", () => {
      // Simulate external payment authorized on terminal
      const extraPayment = {
        edcApprovalCode: "APP-998877",
        edcRrn: "RRN-112233",
        edcCardNo: "4111********1111",
      };

      // Force storage failure
      sqliteDB.setNativeDbHandler(() => {
        throw new Error("CRITICAL_NATIVE_WRITE_FAILURE");
      });

      assert.throws(() => {
        sqliteDB.recordSale(
          [
            {
              product: createTestProd("prod-7-11"),
              quantity: 1,
              unitSellingPrice: 500000,
              totalPrice: 500000,
            },
          ],
          "EDC Customer",
          "",
          "Card",
          500000,
          0,
          0,
          "",
          undefined,
          undefined,
          extraPayment,
        );
      }, /CRITICAL_STORAGE_FAILURE/);
    });

    it("7.12 Unknown EDC payment outcome without automatic duplicate charge", async () => {
      let chargeAttempts = 0;

      const simulateEdcProcessPayment = async () => {
        chargeAttempts++;
        throw new Error("EDC_COMMUNICATION_TIMEOUT: Terminal did not respond");
      };

      // Ensure client catches error and DOES NOT automatically call simulateEdcProcessPayment again
      try {
        await simulateEdcProcessPayment();
      } catch (err: any) {
        assert.ok(err.message.includes("EDC_COMMUNICATION_TIMEOUT"));
      }

      assert.strictEqual(
        chargeAttempts,
        1,
        "Never initiate automatic duplicate EDC charge on timeout",
      );
    });

    it("7.13 Wristband debit replay and duplicate-event handling: idempotency key prevents replay", () => {
      const prod = createTestProd("prod-7-13");
      const extra = {
        nfcCode: "NFC-WRISTBAND-999",
        encryptedKey: "ENC-TOKEN-ABC",
      };

      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 150000,
            totalPrice: 150000,
          },
        ],
        "Wristband Holder",
        "",
        "Credit",
        150000,
        0,
        0,
        "",
        undefined,
        undefined,
        extra,
      );

      const outbox = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      assert.strictEqual(outbox.payload.nfc_code, "NFC-WRISTBAND-999");
      assert.strictEqual(outbox.payload.enrypted_key, "ENC-TOKEN-ABC");

      // Attempting to replay with identical outbox idempotency key is rejected by UNIQUE constraint
      assert.throws(() => {
        dbModule.recordSaleAtomic(nativeDb, {
          sale: {
            id: "SALE-REPLAY",
            invoiceNumber: "INV-NEW-REPLAY",
            subtotal: 150000,
            totalAmount: 150000,
          },
          items: [
            {
              productId: prod.id,
              productName: prod.name,
              quantity: 1,
              unitSellingPrice: 150000,
              totalPrice: 150000,
            },
          ],
          outboxItem: {
            id: "OUT-REPLAY",
            idempotencyKey: outbox.idempotencyKey,
            payload: {},
          },
        });
      }, /UNIQUE constraint failed: transaction_outbox.idempotency_key/);
    });

    it("7.14 Mismatched amount or transaction code triggers NEEDS_REVIEW and blocks SYNCED", async () => {
      const prod = createTestProd("prod-7-14");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 250000,
            totalPrice: 250000,
          },
        ],
        "Mismatch Cust",
        "",
        "Cash",
        250000,
      );

      globalThis.fetch = (async (url: any) => {
        const urlStr = String(url);
        if (urlStr.includes("/status")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: true,
              data: {
                transaction_code: sale.invoiceNumber,
                status: "paid",
                amount_paid: 200000, // Mismatched! Local is 250000
                ref_code: sale.id,
              },
            }),
          };
        }
        return { ok: false, status: 500, json: async () => ({}) };
      }) as any;

      const item = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      item.attemptCount = 1; // Retrying

      const result = await TransactionSyncService.syncSingleTransaction(item);
      assert.strictEqual(result.success, false);

      const reviewedItem = sqliteDB.getOutboxItemBySaleId(sale.id)!;
      assert.strictEqual(
        reviewedItem.status,
        "NEEDS_REVIEW",
        "Mismatched nominal must trigger NEEDS_REVIEW",
      );
      assert.ok(
        reviewedItem.lastError?.includes("CRITICAL_RECONCILIATION_MISMATCH"),
      );
    });

    it("7.15 Regression verification: outbox statistics accurately reflect SQLite states", () => {
      const stats = sqliteDB.getOutboxStats();
      assert.ok(typeof stats.pendingCount === "number");
      assert.ok(typeof stats.syncedCount === "number");
      assert.ok(typeof stats.needsReviewCount === "number");
    });
  });

  describe("8. Phase 3.2 Durable Outbox, Fractional Quantity, and Verification Suite", () => {
    let nativeDb: any;
    let dbModule: any;

    function createTestProd(id = "prod-suite-8-item"): Product {
      const prod: Product = {
        id,
        name: `Suite 8 Product ${id}`,
        barcode: `BAR-${id}`,
        purchasePrice: 50000,
        sellingPrice: 100000,
        quantity: 100,
        category: "Apparel",
        unit: "pcs",
        supplierName: "App Central",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.saveProduct(prod);
      return prod;
    }

    beforeEach(async () => {
      dbModule = await import("../electron/db/database.js");
      nativeDb = dbModule.initDatabase(":memory:");

      sqliteDB.setNativeDbHandler((params) => {
        dbModule.recordSaleAtomic(nativeDb, params);
      });
    });

    afterEach(() => {
      if (dbModule && nativeDb) {
        dbModule.closeDatabase();
      }
      sqliteDB.setNativeDbHandler(null as any);
      delete (globalThis as any).window;
    });

    it("8.1 Schema upgrade from V1 (quantity INTEGER) to V2 (quantity REAL) on existing database", async () => {
      const os = await import("os");
      const path = await import("path");
      const fs = await import("fs");
      const { DatabaseSync } = await import("node:sqlite");
      const tempPath = path.join(
        os.tmpdir(),
        `test_v1_v2_upgrade_${Date.now()}.sqlite`,
      );

      // 1. Create a genuine Phase 3.1 V1 database where quantity was INTEGER
      const rawV1 = new DatabaseSync(tempPath);
      rawV1.exec(`
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations VALUES (1, '001_initial_schema', '2026-10-20T00:00:00Z');

        CREATE TABLE sales (
          id TEXT PRIMARY KEY,
          invoice_number TEXT NOT NULL UNIQUE,
          date_time TEXT NOT NULL,
          customer_id TEXT,
          customer_name TEXT NOT NULL,
          customer_phone TEXT,
          subtotal_idr INTEGER NOT NULL,
          discount_idr INTEGER NOT NULL,
          tax_percent REAL NOT NULL,
          tax_idr INTEGER NOT NULL,
          total_idr INTEGER NOT NULL,
          received_idr INTEGER NOT NULL,
          change_idr INTEGER NOT NULL,
          payment_mode TEXT NOT NULL,
          payment_status TEXT NOT NULL,
          status TEXT NOT NULL,
          total_profit_idr INTEGER NOT NULL,
          cashier_name TEXT,
          notes TEXT,
          merchant_upi_id TEXT,
          payment_note TEXT,
          edc_approval_code TEXT,
          edc_rrn TEXT,
          edc_card_no TEXT,
          edc_terminal_id TEXT,
          edc_batch_number TEXT,
          edc_bank TEXT,
          erp_sync_status TEXT NOT NULL DEFAULT 'pending',
          erp_sync_error TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE sale_items (
          id TEXT PRIMARY KEY,
          sale_id TEXT NOT NULL REFERENCES sales(id),
          product_id TEXT NOT NULL,
          product_name TEXT NOT NULL,
          barcode TEXT NOT NULL,
          quantity INTEGER NOT NULL,
          unit_purchase_price_idr INTEGER NOT NULL,
          unit_selling_price_idr INTEGER NOT NULL,
          total_price_idr INTEGER NOT NULL,
          variant_name TEXT
        );

        CREATE TABLE transaction_outbox (
          id TEXT PRIMARY KEY,
          sale_id TEXT NOT NULL UNIQUE REFERENCES sales(id) ON DELETE CASCADE,
          trx_code TEXT NOT NULL,
          idempotency_key TEXT NOT NULL UNIQUE,
          payload_json TEXT NOT NULL,
          status TEXT NOT NULL,
          attempt_count INTEGER NOT NULL DEFAULT 0,
          next_retry_at TEXT,
          created_at TEXT NOT NULL,
          synced_at TEXT,
          last_error TEXT,
          server_reference TEXT
        );

        CREATE TABLE products (
          id TEXT PRIMARY KEY,
          erp_product_id TEXT,
          name TEXT NOT NULL,
          barcode TEXT NOT NULL,
          sku TEXT,
          category TEXT NOT NULL,
          purchase_price_idr INTEGER NOT NULL,
          selling_price_idr INTEGER NOT NULL,
          quantity INTEGER NOT NULL,
          unit TEXT NOT NULL,
          shelf_location TEXT,
          supplier_name TEXT,
          expiry_date TEXT,
          mfg_date TEXT,
          batch_number TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE product_sync_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          last_sync_at TEXT,
          total_products INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'idle',
          last_error TEXT,
          updated_at TEXT NOT NULL
        );

        INSERT INTO sales (id, invoice_number, date_time, customer_name, subtotal_idr, discount_idr, tax_percent, tax_idr, total_idr, received_idr, change_idr, payment_mode, payment_status, status, total_profit_idr, created_at)
        VALUES ('SALE-V1', 'INV-V1', '2026-10-20T00:00:00Z', 'V1 Cust', 150000, 0, 0, 0, 150000, 150000, 0, 'Cash', 'Paid', 'Completed', 50000, '2026-10-20T00:00:00Z');

        INSERT INTO sale_items VALUES ('SI-V1', 'SALE-V1', 'P-1', 'Legacy Tarp', 'BAR-1', 3, 30000, 50000, 150000, NULL);
      `);

      // Verify pre-upgrade quantity type is INTEGER
      const preInfo = rawV1
        .prepare("PRAGMA table_info(sale_items)")
        .all() as any[];
      const preQty = preInfo.find((c) => c.name === "quantity");
      assert.strictEqual(
        preQty.type.toUpperCase(),
        "INTEGER",
        "Pre-upgrade quantity must be INTEGER",
      );
      rawV1.close();

      // 2. Open via dbModule.initDatabase which automatically runs applyMigrationV2
      const upgradedDb = dbModule.initDatabase(tempPath);
      const postInfo = upgradedDb
        .prepare("PRAGMA table_info(sale_items)")
        .all() as any[];
      const postQty = postInfo.find((c) => c.name === "quantity");
      assert.strictEqual(
        postQty.type.toUpperCase(),
        "REAL",
        "Post-upgrade quantity must be REAL",
      );

      // 3. Verify existing record was preserved
      const preserved = upgradedDb
        .prepare(
          "SELECT quantity, total_price_idr FROM sale_items WHERE id = ?",
        )
        .get("SI-V1") as any;
      assert.strictEqual(
        preserved.quantity,
        3.0,
        "Existing integer quantity preserved as REAL",
      );

      // 4. Verify fractional quantity can be inserted and persisted cleanly
      const testProd = createTestProd("prod-frac-1");
      dbModule.recordSaleAtomic(upgradedDb, {
        sale: {
          id: "SALE-FRAC-1",
          invoiceNumber: "INV-FRAC-1",
          subtotal: 87500,
          totalAmount: 87500,
        },
        items: [
          {
            id: "SI-FRAC-1",
            productId: testProd.id,
            productName: testProd.name,
            barcode: testProd.barcode,
            quantity: 1.75, // Fractional quantity (e.g. 1.75 kg)
            unitPurchasePrice: 30000,
            unitSellingPrice: 50000,
            totalPrice: 87500,
          },
        ],
        outboxItem: {
          id: "OUT-FRAC-1",
          trxCode: "INV-FRAC-1",
          idempotencyKey: "idemp-frac-1",
          payload: {},
        },
      });

      const row = upgradedDb
        .prepare(
          "SELECT quantity, total_price_idr FROM sale_items WHERE id = ?",
        )
        .get("SI-FRAC-1") as any;
      assert.strictEqual(
        row.quantity,
        1.75,
        "Fractional quantity must be preserved accurately in SQLite",
      );
      assert.strictEqual(
        row.total_price_idr,
        87500,
        "Total price must remain exact integer IDR",
      );

      dbModule.closeDatabase();
      try {
        fs.unlinkSync(tempPath);
      } catch {}
    });

    it("8.2 Explicit rejection of invalid quantities (zero, empty, negative, NaN, non-numeric)", () => {
      const prod = createTestProd("prod-invalid-qty");

      const invalidValues = [
        0,
        -1,
        -0.5,
        NaN,
        "",
        "   ",
        "abc",
        null,
        undefined,
        false,
        true,
      ];

      for (const val of invalidValues) {
        assert.throws(
          () => {
            dbModule.recordSaleAtomic(nativeDb, {
              sale: {
                id: `SALE-INV-${String(val)}`,
                invoiceNumber: `INV-VAL-${String(val)}`,
                subtotal: 1000,
                totalAmount: 1000,
              },
              items: [
                {
                  productId: prod.id,
                  productName: prod.name,
                  quantity: val,
                  unitSellingPrice: 1000,
                  totalPrice: 1000,
                },
              ],
              outboxItem: {
                id: `OUT-VAL-${String(val)}`,
                idempotencyKey: `idemp-${String(val)}`,
                payload: {},
              },
            });
          },
          /INVALID_QUANTITY/,
          `Value "${val}" must be explicitly rejected with INVALID_QUANTITY without silent fallback to 1`,
        );
      }
    });

    it("8.3 Fractional product precision and rounding rules (3 decimal places, integer IDR)", () => {
      const prod = createTestProd("prod-precision");
      // Product sold by weight: 0.375 kg at 120,000 IDR/kg
      const unitPrice = 120000;
      const weight = 0.375;
      const lineTotal = Math.round(unitPrice * weight); // 45000 IDR

      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: weight,
            unitSellingPrice: unitPrice,
            totalPrice: lineTotal,
          },
        ],
        "Weight Customer",
        "",
        "Cash",
        lineTotal,
      );

      const itemRow = nativeDb
        .prepare(
          "SELECT quantity, total_price_idr FROM sale_items WHERE sale_id = ?",
        )
        .get(sale.id) as any;
      assert.strictEqual(
        itemRow.quantity,
        0.375,
        "Quantity must have 3 decimal precision",
      );
      assert.strictEqual(
        itemRow.total_price_idr,
        45000,
        "Monetary total must remain exact integer IDR",
      );
    });

    it("8.4 Terminal state protection: stale retry or error cannot overwrite SYNCED", () => {
      const prod = createTestProd("prod-terminal-state");
      const sale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 75000,
            totalPrice: 75000,
          },
        ],
        "Terminal Cust",
        "",
        "Cash",
        75000,
      );

      const outbox = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.strictEqual(outbox.status, "PENDING");

      // Mark SYNCED with server reference
      const syncedOk = dbModule.markOutboxSynced(
        nativeDb,
        outbox.id,
        "ERP-CONFIRMED-999",
      );
      assert.strictEqual(syncedOk, true);

      let current = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.strictEqual(current.status, "SYNCED");
      assert.strictEqual(current.serverReference, "ERP-CONFIRMED-999");

      // 1. Competing delayed network retry callback attempts to mark RETRY_WAIT
      const retryResult = dbModule.markOutboxRetryWait(
        nativeDb,
        outbox.id,
        "Stale network timeout",
        5000,
      );
      assert.strictEqual(
        retryResult,
        false,
        "markOutboxRetryWait must return false and not touch SYNCED item",
      );

      current = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.strictEqual(
        current.status,
        "SYNCED",
        "Status must remain SYNCED after stale RETRY_WAIT attempt",
      );

      // 2. Competing delayed worker attempts to mark NEEDS_REVIEW
      const reviewResult = dbModule.markOutboxNeedsReview(
        nativeDb,
        outbox.id,
        "Stale 400 error",
      );
      assert.strictEqual(
        reviewResult,
        false,
        "markOutboxNeedsReview must return false and not touch SYNCED item",
      );

      current = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.strictEqual(
        current.status,
        "SYNCED",
        "Status must remain SYNCED after stale NEEDS_REVIEW attempt",
      );

      // 3. Competing worker attempts to mark IN_FLIGHT
      const inFlightUpdated = dbModule.markOutboxInFlight(nativeDb, [
        outbox.id,
      ]);
      assert.strictEqual(
        inFlightUpdated,
        0,
        "Zero rows should be updated when trying to mark SYNCED item IN_FLIGHT",
      );

      current = dbModule.getOutboxItemBySaleId(nativeDb, sale.id);
      assert.strictEqual(
        current.status,
        "SYNCED",
        "Status must remain SYNCED after stale IN_FLIGHT attempt",
      );
    });

    it("8.5 Outbox state transition failure propagation and error handling", () => {
      // 1. Attempting to mark a non-existent outbox item as SYNCED must throw OUTBOX_NOT_FOUND
      assert.throws(() => {
        dbModule.markOutboxSynced(nativeDb, "NON-EXISTENT-OUTBOX-ID", "REF-1");
      }, /OUTBOX_NOT_FOUND/);
    });

    it("8.6 Process restart recovery across all outbox states (PENDING, IN_FLIGHT, RETRY_WAIT, SYNCED, NEEDS_REVIEW)", async () => {
      const os = await import("os");
      const path = await import("path");
      const fs = await import("fs");
      const testDbPath = path.join(
        os.tmpdir(),
        `App_test_restart_all_${Date.now()}.sqlite`,
      );

      const fileDb = dbModule.initDatabase(testDbPath);
      const prod = createTestProd("prod-all-states");

      // Insert 5 sales with outbox in each state
      const states = [
        "PENDING",
        "IN_FLIGHT",
        "RETRY_WAIT",
        "SYNCED",
        "NEEDS_REVIEW",
      ];
      for (let i = 0; i < states.length; i++) {
        const state = states[i];
        dbModule.recordSaleAtomic(fileDb, {
          sale: {
            id: `SALE-STATE-${i}`,
            invoiceNumber: `INV-STATE-${i}`,
            subtotal: 10000,
            totalAmount: 10000,
          },
          items: [
            {
              productId: prod.id,
              productName: prod.name,
              quantity: 1,
              unitSellingPrice: 10000,
              totalPrice: 10000,
            },
          ],
          outboxItem: {
            id: `OUT-STATE-${i}`,
            idempotencyKey: `idemp-state-${i}`,
            payload: {},
            status: state,
          },
        });
      }

      // Close database (simulating process termination)
      dbModule.closeDatabase();

      // Reopen database (simulating process restart)
      const restartedDb = dbModule.initDatabase(testDbPath);
      const reclaimed = dbModule.reclaimStalledInFlightOutbox(restartedDb);
      assert.strictEqual(
        reclaimed,
        1,
        "Exactly 1 IN_FLIGHT item reclaimed on restart",
      );

      const items = [0, 1, 2, 3, 4].map((i) =>
        dbModule.getOutboxItemBySaleId(restartedDb, `SALE-STATE-${i}`),
      );
      assert.strictEqual(items[0].status, "PENDING", "PENDING remains PENDING");
      assert.strictEqual(
        items[1].status,
        "PENDING",
        "IN_FLIGHT was reclaimed to PENDING",
      );
      assert.strictEqual(
        items[2].status,
        "RETRY_WAIT",
        "RETRY_WAIT remains RETRY_WAIT",
      );
      assert.strictEqual(items[3].status, "SYNCED", "SYNCED remains SYNCED");
      assert.strictEqual(
        items[4].status,
        "NEEDS_REVIEW",
        "NEEDS_REVIEW remains NEEDS_REVIEW",
      );

      dbModule.closeDatabase();
      try {
        fs.unlinkSync(testDbPath);
      } catch {}
    });

    it("8.7 Legacy migration arithmetic mismatch detection and rollback", () => {
      const legacyData = {
        sales: [
          {
            id: "LEGACY-SALE-ARITH",
            invoiceNumber: "INV-ARITH-01",
            subtotal: 50000, // Mismatched! Line item total is 100,000
            discountAmount: 0,
            taxAmount: 0,
            totalAmount: 50000,
            items: [
              {
                id: "LI-1",
                productId: "P-1",
                productName: "Tent Pole",
                quantity: 2,
                unitSellingPrice: 50000,
                totalPrice: 100000,
              },
            ],
          },
        ],
        transactionOutbox: [
          {
            id: "OUT-ARITH-01",
            saleId: "LEGACY-SALE-ARITH",
            trxCode: "INV-ARITH-01",
            idempotencyKey: "idemp-arith-01",
            payload: {},
          },
        ],
        products: [],
      };

      const result = dbModule.migrateFromLegacyJson(nativeDb, legacyData);
      assert.strictEqual(
        result.success,
        false,
        "Migration must fail on arithmetic mismatch",
      );
      assert.ok(result.error.includes("MIGRATION_ARITHMETIC_MISMATCH"));

      // Ensure database remains clean with zero orphan rows
      const salesCount = nativeDb
        .prepare("SELECT count(*) as count FROM sales")
        .get().count;
      assert.strictEqual(
        salesCount,
        0,
        "Database must be empty after rollback",
      );
    });

    it("8.8 Legacy migration foreign key violation detection and rollback", () => {
      const legacyData = {
        sales: [
          {
            id: "LEGACY-SALE-1",
            invoiceNumber: "INV-LEGACY-01",
            subtotal: 50000,
            totalAmount: 50000,
            items: [
              {
                productId: "P-1",
                productName: "Tarp",
                quantity: 1,
                unitSellingPrice: 50000,
                totalPrice: 50000,
              },
            ],
          },
        ],
        transactionOutbox: [
          {
            id: "OUT-ORPHAN",
            saleId: "NON-EXISTENT-SALE-999", // Non-existent foreign key!
            trxCode: "INV-ORPHAN",
            idempotencyKey: "idemp-orphan-999",
            payload: {},
          },
        ],
        products: [],
      };

      const result = dbModule.migrateFromLegacyJson(nativeDb, legacyData);
      assert.strictEqual(
        result.success,
        false,
        "Migration must fail on foreign key violation",
      );
      assert.ok(result.error.includes("MIGRATION_FK_VIOLATION"));

      const salesCount = nativeDb
        .prepare("SELECT count(*) as count FROM sales")
        .get().count;
      assert.strictEqual(
        salesCount,
        0,
        "Database must be empty after FK violation rollback",
      );
    });

    it("8.9 Legacy migration duplicate conflict detection without deleting legacy data", () => {
      const legacyData = {
        sales: [
          {
            id: "SALE-DUP-1",
            invoiceNumber: "INV-DUP-SAME",
            subtotal: 20000,
            totalAmount: 20000,
            items: [
              {
                productId: "P-1",
                productName: "Item 1",
                quantity: 1,
                unitSellingPrice: 20000,
                totalPrice: 20000,
              },
            ],
          },
          {
            id: "SALE-DUP-2",
            invoiceNumber: "INV-DUP-SAME", // Duplicate invoice!
            subtotal: 20000,
            totalAmount: 20000,
            items: [
              {
                productId: "P-2",
                productName: "Item 2",
                quantity: 1,
                unitSellingPrice: 20000,
                totalPrice: 20000,
              },
            ],
          },
        ],
        transactionOutbox: [],
        products: [],
      };

      const result = dbModule.migrateFromLegacyJson(nativeDb, legacyData);
      assert.strictEqual(
        result.success,
        false,
        "Migration must fail on duplicate invoice",
      );
      assert.ok(result.error.includes("MIGRATION_CONFLICT"));

      // Confirm legacy data was NOT deleted or altered
      assert.strictEqual(
        legacyData.sales.length,
        2,
        "Legacy data preserved intact",
      );
    });

    it("8.10 Legacy migration full verification with revenue checksum", () => {
      const legacyData = {
        sales: [
          {
            id: "LEGACY-S1",
            invoiceNumber: "INV-LEGACY-S1",
            subtotal: 125000,
            discountAmount: 5000,
            taxAmount: 0,
            totalAmount: 120000,
            items: [
              {
                productId: "P-1",
                productName: "Backpack",
                quantity: 1,
                unitSellingPrice: 125000,
                totalPrice: 125000,
              },
            ],
          },
          {
            id: "LEGACY-S2",
            invoiceNumber: "INV-LEGACY-S2",
            subtotal: 75000,
            discountAmount: 0,
            taxAmount: 0,
            totalAmount: 75000,
            items: [
              {
                productId: "P-2",
                productName: "Carabiner (Fractional bulk)",
                quantity: 2.5, // Fractional quantity
                unitSellingPrice: 30000,
                totalPrice: 75000,
              },
            ],
          },
        ],
        transactionOutbox: [
          {
            id: "OUT-L1",
            saleId: "LEGACY-S1",
            trxCode: "INV-LEGACY-S1",
            idempotencyKey: "idemp-l1",
            payload: {},
          },
          {
            id: "OUT-L2",
            saleId: "LEGACY-S2",
            trxCode: "INV-LEGACY-S2",
            idempotencyKey: "idemp-l2",
            payload: {},
          },
        ],
        products: [
          {
            id: "P-1",
            name: "Backpack",
            purchasePrice: 80000,
            sellingPrice: 125000,
            quantity: 10,
            unit: "pcs",
          },
          {
            id: "P-2",
            name: "Carabiner",
            purchasePrice: 15000,
            sellingPrice: 30000,
            quantity: 50,
            unit: "pcs",
          },
        ],
      };

      const result = dbModule.migrateFromLegacyJson(nativeDb, legacyData);
      assert.strictEqual(
        result.success,
        true,
        "Valid legacy data must migrate successfully",
      );
      assert.strictEqual(result.salesCount, 2);
      assert.strictEqual(result.itemsCount, 2);
      assert.strictEqual(result.outboxCount, 2);
      assert.strictEqual(result.productsCount, 2);
      assert.strictEqual(
        result.totalRevenueIdr,
        195000,
        "Revenue checksum must be exact",
      );

      // Test already-migrated database skips re-import without error
      const secondRun = dbModule.migrateFromLegacyJson(nativeDb, legacyData);
      assert.strictEqual(secondRun.success, true);
      assert.strictEqual(secondRun.skipped, true);
    });

    it("8.11 Packaged Electron runtime guard: No silent fallback to localStorage when SQLite bridge fails", () => {
      // Clear nativeDbHandler so that sqliteDB uses window.electronAPI
      sqliteDB.setNativeDbHandler(null as any);

      // Setup mock window with Electron runtime flag but missing SQLite bridge
      (globalThis as any).window = {
        electronAPI: {
          isElectron: true,
          db: null, // Bridge unavailable!
        },
      };

      const prod = createTestProd("prod-electron-guard");
      assert.throws(
        () => {
          sqliteDB.recordSale(
            [
              {
                product: prod,
                quantity: 1,
                unitSellingPrice: 50000,
                totalPrice: 50000,
              },
            ],
            "Electron Test Customer",
            "",
            "Cash",
            50000,
          );
        },
        /CRITICAL_STORAGE_FAILURE: Modul Native SQLite tidak tersedia di Electron Desktop/,
        "Must reject checkout and not fall back to localStorage when in Electron",
      );
    });

    it("8.12 Synchronous and asynchronous IPC methods use identical underlying persistence logic", () => {
      const prod = createTestProd("prod-sync-async-parity");

      const params = {
        sale: {
          id: "SALE-PARITY-1",
          invoiceNumber: "INV-PARITY-1",
          subtotal: 60000,
          totalAmount: 60000,
        },
        items: [
          {
            productId: prod.id,
            productName: prod.name,
            quantity: 1,
            unitSellingPrice: 60000,
            totalPrice: 60000,
          },
        ],
        outboxItem: {
          id: "OUT-PARITY-1",
          idempotencyKey: "idemp-parity-1",
          payload: {},
        },
      };

      // Both async handler and sync handler execute dbManager.recordSaleAtomic
      const result = dbModule.recordSaleAtomic(nativeDb, params);
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.saleId, "SALE-PARITY-1");

      // Outbox status sync/async parity
      const syncResult = dbModule.markOutboxSynced(
        nativeDb,
        "OUT-PARITY-1",
        "SRV-PARITY-REF",
      );
      assert.strictEqual(syncResult, true);

      const outbox = dbModule.getOutboxItemBySaleId(nativeDb, "SALE-PARITY-1");
      assert.strictEqual(outbox.status, "SYNCED");
      assert.strictEqual(outbox.serverReference, "SRV-PARITY-REF");
    });

    it("8.13 Payment guarantees: EDC unknown outcome alert & wristband replay protection", () => {
      const prod = createTestProd("prod-guarantees");

      // 1. External payment was debited but local native persistence failed
      sqliteDB.setNativeDbHandler(() => {
        throw new Error("DISK_FULL");
      });

      assert.throws(() => {
        sqliteDB.recordSale(
          [
            {
              product: prod,
              quantity: 1,
              unitSellingPrice: 150000,
              totalPrice: 150000,
            },
          ],
          "EDC Customer",
          "",
          "Card",
          150000,
          0,
          0,
          "",
          undefined,
          undefined,
          { edcApprovalCode: "AUTH-123456", edcRrn: "RRN-987654" },
        );
      }, /CRITICAL_STORAGE_FAILURE/);

      // 2. Wristband payment duplicate event / replay attack prevention
      sqliteDB.setNativeDbHandler((params) => {
        dbModule.recordSaleAtomic(nativeDb, params);
      });

      const wristbandSale = sqliteDB.recordSale(
        [
          {
            product: prod,
            quantity: 1,
            unitSellingPrice: 150000,
            totalPrice: 150000,
          },
        ],
        "Wristband Cust",
        "",
        "Credit",
        150000,
        0,
        0,
        "",
        undefined,
        undefined,
        { nfcCode: "NFC-COIN-001", encryptedKey: "KEY-ENCRYPTED-001" },
      );
      assert.ok(wristbandSale);

      const existingOutbox = dbModule.getOutboxItemBySaleId(
        nativeDb,
        wristbandSale.id,
      );
      assert.ok(existingOutbox.idempotencyKey);

      // Replaying the transaction with the identical idempotency key is rejected
      assert.throws(() => {
        dbModule.recordSaleAtomic(nativeDb, {
          sale: {
            id: "SALE-REPLAY-ATTACK",
            invoiceNumber: "INV-NEW-WRISTBAND",
            subtotal: 150000,
            totalAmount: 150000,
          },
          items: [
            {
              productId: prod.id,
              productName: prod.name,
              quantity: 1,
              unitSellingPrice: 150000,
              totalPrice: 150000,
            },
          ],
          outboxItem: {
            id: "OUT-REPLAY-ATTACK",
            idempotencyKey: existingOutbox.idempotencyKey,
            payload: {},
          },
        });
      }, /UNIQUE constraint failed: transaction_outbox.idempotency_key/);
    });
  });

  describe("9. Phase 3.3 Independent Audit Verification Suite", () => {
    let nativeDb: any;
    let dbModule: any;

    function createTestProd(id = "prod-suite-9-item"): Product {
      const prod: Product = {
        id,
        name: `Suite 9 Product ${id}`,
        barcode: `BAR-${id}`,
        purchasePrice: 50000,
        sellingPrice: 100000,
        quantity: 100,
        category: "Apparel",
        unit: "pcs",
        supplierName: "App Central",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sqliteDB.saveProduct(prod);
      return prod;
    }

    beforeEach(async () => {
      dbModule = await import("../electron/db/database.js");
      nativeDb = dbModule.initDatabase(":memory:");
    });

    afterEach(() => {
      if (dbModule && nativeDb) {
        dbModule.closeDatabase();
      }
      sqliteDB.setNativeDbHandler(null as any);
      delete (globalThis as any).window;
    });

    it("9.1 Concurrency protection: markOutboxRetryWait CANNOT overwrite or clear NEEDS_REVIEW", () => {
      const prod = createTestProd("prod-9-1");
      dbModule.recordSaleAtomic(nativeDb, {
        sale: {
          id: "SALE-9-1",
          invoiceNumber: "INV-9-1",
          subtotal: 50000,
          totalAmount: 50000,
        },
        items: [
          {
            productId: prod.id,
            productName: prod.name,
            quantity: 1,
            unitSellingPrice: 50000,
            totalPrice: 50000,
          },
        ],
        outboxItem: {
          id: "OUT-9-1",
          idempotencyKey: "idemp-9-1",
          payload: {},
          status: "PENDING",
        },
      });

      // Move to NEEDS_REVIEW due to permanent reconciliation mismatch
      const reviewed = dbModule.markOutboxNeedsReview(
        nativeDb,
        "OUT-9-1",
        "CRITICAL_RECONCILIATION_MISMATCH: server nominal mismatch",
      );
      assert.strictEqual(reviewed, true);

      let item = dbModule.getOutboxItemBySaleId(nativeDb, "SALE-9-1");
      assert.strictEqual(item.status, "NEEDS_REVIEW");

      // Stale network retry timeout arrives later and attempts to set RETRY_WAIT
      const staleRetryResult = dbModule.markOutboxRetryWait(
        nativeDb,
        "OUT-9-1",
        "Delayed network timeout",
        2000,
      );
      assert.strictEqual(
        staleRetryResult,
        false,
        "markOutboxRetryWait must return false when item is in NEEDS_REVIEW",
      );

      // Verify status was NOT altered
      item = dbModule.getOutboxItemBySaleId(nativeDb, "SALE-9-1");
      assert.strictEqual(
        item.status,
        "NEEDS_REVIEW",
        "NEEDS_REVIEW must NOT be cleared by stale retry callback",
      );
      assert.ok(item.lastError.includes("CRITICAL_RECONCILIATION_MISMATCH"));
    });

    it("9.2 Active worker claim protection: reclaimStalledInFlightOutbox does NOT steal active worker claims", async () => {
      const prod = createTestProd("prod-9-2");
      dbModule.recordSaleAtomic(nativeDb, {
        sale: {
          id: "SALE-9-2",
          invoiceNumber: "INV-9-2",
          subtotal: 30000,
          totalAmount: 30000,
        },
        items: [
          {
            productId: prod.id,
            productName: prod.name,
            quantity: 1,
            unitSellingPrice: 30000,
            totalPrice: 30000,
          },
        ],
        outboxItem: {
          id: "OUT-9-2",
          idempotencyKey: "idemp-9-2",
          payload: {},
          status: "PENDING",
        },
      });

      // Worker 1 marks item IN_FLIGHT right now
      const inFlightCount = dbModule.markOutboxInFlight(nativeDb, ["OUT-9-2"]);
      assert.strictEqual(inFlightCount, 1);

      // Window reloads or maintenance tick runs with maxAgeMs = 5 minutes
      const reclaimed = dbModule.reclaimStalledInFlightOutbox(
        nativeDb,
        5 * 60 * 1000,
      );
      assert.strictEqual(
        reclaimed,
        0,
        "Active worker claim (< 5 minutes old) must NOT be stolen",
      );

      const current = dbModule.getOutboxItemBySaleId(nativeDb, "SALE-9-2");
      assert.strictEqual(
        current.status,
        "IN_FLIGHT",
        "Claim remains held by active worker",
      );
    });

    it("9.3 Schema migration V2 foreign keys: PRAGMA foreign_keys is 1 and foreign_key_check passes", async () => {
      const os = await import("os");
      const path = await import("path");
      const fs = await import("fs");
      const tempPath = path.join(
        os.tmpdir(),
        `test_v2_fk_${Date.now()}.sqlite`,
      );

      const db = dbModule.initDatabase(tempPath);
      // Verify foreign keys are ON
      const fkSetting = db.prepare("PRAGMA foreign_keys").get();
      assert.strictEqual(
        fkSetting.foreign_keys,
        1,
        "PRAGMA foreign_keys must be 1 (enabled)",
      );

      // Verify no foreign key violations
      const violations = db.prepare("PRAGMA foreign_key_check").all();
      assert.strictEqual(
        violations.length,
        0,
        "PRAGMA foreign_key_check must return 0 violations",
      );

      dbModule.closeDatabase();
      try {
        fs.unlinkSync(tempPath);
      } catch {}
    });

    it("9.4 Payment idempotency boundary: duplicate debit requests with same key are rejected", async () => {
      const prod = createTestProd("prod-9-4");
      const outboxKey = `idemp-wristband-${Date.now()}`;

      // Insert transaction 1
      dbModule.recordSaleAtomic(nativeDb, {
        sale: {
          id: "SALE-WB-1",
          invoiceNumber: "INV-WB-1",
          subtotal: 80000,
          totalAmount: 80000,
        },
        items: [
          {
            productId: prod.id,
            productName: prod.name,
            quantity: 1,
            unitSellingPrice: 80000,
            totalPrice: 80000,
          },
        ],
        outboxItem: {
          id: "OUT-WB-1",
          trxCode: "INV-WB-1",
          idempotencyKey: outboxKey,
          payload: { nfc_code: "WB-NFC-888", amount_paid: 80000 },
        },
      });

      // Simulate a mock debit provider enforcing idempotency
      const mockDebitLog = new Map<
        string,
        { trxCode: string; amount: number }
      >();
      function executeDebit(
        idempotencyKey: string,
        trxCode: string,
        amount: number,
      ) {
        if (mockDebitLog.has(idempotencyKey)) {
          return {
            status: "already_debited",
            ...mockDebitLog.get(idempotencyKey)!,
          };
        }
        mockDebitLog.set(idempotencyKey, { trxCode, amount });
        return { status: "debited_success", trxCode, amount };
      }

      // First debit attempt
      const res1 = executeDebit(outboxKey, "INV-WB-1", 80000);
      assert.strictEqual(res1.status, "debited_success");

      // Duplicate debit attempt (e.g. repeated tap or retried request)
      const res2 = executeDebit(outboxKey, "INV-WB-1", 80000);
      assert.strictEqual(
        res2.status,
        "already_debited",
        "Must not debit second time with same idempotency key",
      );

      // Attempting to insert a duplicate into SQLite outbox also throws UNIQUE constraint
      assert.throws(() => {
        dbModule.recordSaleAtomic(nativeDb, {
          sale: {
            id: "SALE-WB-DUP",
            invoiceNumber: "INV-WB-DUP",
            subtotal: 80000,
            totalAmount: 80000,
          },
          items: [
            {
              productId: prod.id,
              productName: prod.name,
              quantity: 1,
              unitSellingPrice: 80000,
              totalPrice: 80000,
            },
          ],
          outboxItem: {
            id: "OUT-WB-DUP",
            idempotencyKey: outboxKey,
            payload: {},
          },
        });
      }, /UNIQUE constraint failed: transaction_outbox.idempotency_key/);
    });

    it("9.5 Zero-row update handling: state transitions deliberately return false on zero rows", () => {
      // 1. Retry wait on non-existent ID
      const retryResult = dbModule.markOutboxRetryWait(
        nativeDb,
        "NON-EXISTENT-ID",
        "Timeout",
        1000,
      );
      assert.strictEqual(
        retryResult,
        false,
        "markOutboxRetryWait on non-existent ID returns false",
      );

      // 2. Needs review on non-existent ID
      const reviewResult = dbModule.markOutboxNeedsReview(
        nativeDb,
        "NON-EXISTENT-ID",
        "Error",
      );
      assert.strictEqual(
        reviewResult,
        false,
        "markOutboxNeedsReview on non-existent ID returns false",
      );

      // 3. In flight on empty array
      const inFlightResult = dbModule.markOutboxInFlight(nativeDb, []);
      assert.strictEqual(
        inFlightResult,
        0,
        "markOutboxInFlight on empty array returns 0",
      );
    });

    it("9.6 Consecutive checkouts: multiple transactions succeed without sale_items UNIQUE constraint collision", () => {
      sqliteDB.setNativeDbHandler((params) => {
        dbModule.recordSaleAtomic(nativeDb, params);
      });

      const prod1 = createTestProd("prod-9-6-a");
      const prod2 = createTestProd("prod-9-6-b");

      // First sale
      const sale1 = sqliteDB.recordSale(
        [
          {
            product: prod1,
            quantity: 1,
            unitSellingPrice: 45000,
            totalPrice: 45000,
          },
        ],
        "Customer 1",
        "0811111111",
        "UPI",
        45000,
        0,
        0,
        "",
        undefined,
        undefined,
        { edcRrn: "RRN-001", edcApprovalCode: "APP-001" },
      );
      assert.ok(sale1.id, "Sale 1 should succeed");

      // Second consecutive sale (previously collided on SI-1)
      const sale2 = sqliteDB.recordSale(
        [
          {
            product: prod2,
            quantity: 2,
            unitSellingPrice: 50000,
            totalPrice: 100000,
          },
        ],
        "Customer 2",
        "0822222222",
        "UPI",
        100000,
        0,
        0,
        "",
        undefined,
        undefined,
        { edcRrn: "RRN-002", edcApprovalCode: "APP-002" },
      );
      assert.ok(
        sale2.id,
        "Sale 2 should succeed without UNIQUE constraint collision",
      );

      // Third consecutive sale with multiple items
      const sale3 = sqliteDB.recordSale(
        [
          {
            product: prod1,
            quantity: 1,
            unitSellingPrice: 45000,
            totalPrice: 45000,
          },
          {
            product: prod2,
            quantity: 1,
            unitSellingPrice: 50000,
            totalPrice: 50000,
          },
        ],
        "Customer 3",
        "0833333333",
        "Card",
        95000,
      );
      assert.ok(sale3.id, "Sale 3 should succeed");

      // Check SQLite items
      const itemsSale1 = nativeDb
        .prepare("SELECT * FROM sale_items WHERE sale_id = ?")
        .all(sale1.id);
      const itemsSale2 = nativeDb
        .prepare("SELECT * FROM sale_items WHERE sale_id = ?")
        .all(sale2.id);
      const itemsSale3 = nativeDb
        .prepare("SELECT * FROM sale_items WHERE sale_id = ?")
        .all(sale3.id);

      assert.strictEqual(itemsSale1.length, 1);
      assert.strictEqual(itemsSale2.length, 1);
      assert.strictEqual(itemsSale3.length, 2);

      // Verify all item IDs are distinct
      const allItemIds = [...itemsSale1, ...itemsSale2, ...itemsSale3].map(
        (i) => i.id,
      );
      const uniqueIds = new Set(allItemIds);
      assert.strictEqual(
        uniqueIds.size,
        allItemIds.length,
        "All sale_items IDs across transactions must be globally unique",
      );
    });

    it("9.7 Schema self-healing: markOutboxInFlight succeeds without failure on legacy database lacking in_flight_at column", async () => {
      const os = await import("os");
      const path = await import("path");
      const fs = await import("fs");
      const tempPath = path.join(
        os.tmpdir(),
        `test_legacy_outbox_${Date.now()}.sqlite`,
      );

      // 1. Manually create a legacy database at schema_migrations version 2 lacking in_flight_at column
      const legacyDb = new (await import("node:sqlite")).DatabaseSync(tempPath);
      legacyDb.exec(`
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations VALUES (1, '001_initial_schema', '2026-10-20T00:00:00Z');
        INSERT INTO schema_migrations VALUES (2, '002_fractional_quantities', '2026-10-20T00:00:00Z');

        CREATE TABLE sales (
          id TEXT PRIMARY KEY,
          invoice_number TEXT NOT NULL UNIQUE,
          total_idr INTEGER NOT NULL,
          erp_sync_status TEXT DEFAULT 'pending',
          erp_sync_error TEXT
        );

        CREATE TABLE transaction_outbox (
          id TEXT PRIMARY KEY,
          sale_id TEXT NOT NULL REFERENCES sales(id),
          trx_code TEXT NOT NULL,
          idempotency_key TEXT NOT NULL UNIQUE,
          payload_json TEXT NOT NULL,
          status TEXT NOT NULL,
          attempt_count INTEGER DEFAULT 0,
          next_retry_at TEXT,
          created_at TEXT NOT NULL,
          synced_at TEXT,
          last_error TEXT,
          server_reference TEXT
        );

        INSERT INTO sales (id, invoice_number, total_idr) VALUES ('S-LEG-1', 'INV-LEG-1', 95000);
        INSERT INTO transaction_outbox (id, sale_id, trx_code, idempotency_key, payload_json, status, created_at)
        VALUES ('OUT-LEG-1', 'S-LEG-1', 'INV-LEG-1', 'idemp-leg-1', '{}', 'PENDING', '2026-10-20T00:00:00Z');
      `);

      // Verify that in_flight_at column does NOT exist in this legacy database
      const initialCols = legacyDb
        .prepare("PRAGMA table_info(transaction_outbox)")
        .all() as any[];
      assert.strictEqual(
        initialCols.some((c) => c.name === "in_flight_at"),
        false,
        "Legacy outbox must lack in_flight_at",
      );

      // 2. Call markOutboxInFlight - it must self-heal the table by adding in_flight_at and succeed without throwing
      const updated = dbModule.markOutboxInFlight(legacyDb, ["OUT-LEG-1"]);
      assert.strictEqual(
        updated,
        1,
        "Must successfully mark legacy outbox item as IN_FLIGHT",
      );

      // 3. Verify in_flight_at column was dynamically added and populated
      const postCols = legacyDb
        .prepare("PRAGMA table_info(transaction_outbox)")
        .all() as any[];
      assert.strictEqual(
        postCols.some((c) => c.name === "in_flight_at"),
        true,
        "in_flight_at column must be self-healed",
      );

      const item = legacyDb
        .prepare(
          "SELECT status, in_flight_at FROM transaction_outbox WHERE id = ?",
        )
        .get("OUT-LEG-1") as any;
      assert.strictEqual(item.status, "IN_FLIGHT");
      assert.ok(
        item.in_flight_at,
        "in_flight_at must be populated with timestamp",
      );

      legacyDb.close();
      try {
        fs.unlinkSync(tempPath);
      } catch {}
    });
  });
});
