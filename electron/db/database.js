/**
 * Native SQLite Database Engine for SakuPOS - Retail (Electron Main Process)
 * Built with node:sqlite (DatabaseSync) for genuine C-level SQLite durability.
 *
 * Features:
 * - WAL mode (PRAGMA journal_mode = WAL)
 * - Synchronous normal (PRAGMA synchronous = NORMAL)
 * - Atomic commits across sales, sale_items, and transaction_outbox
 * - Versioned schema migrations
 * - Exact integer Rupiah monetary representation
 */

import { DatabaseSync } from "node:sqlite";
import path from "path";
import fs from "fs";

let dbInstance = null;
let currentDbPath = null;

export const SCHEMA_VERSION = 4;

/**
 * Durability and Performance Trade-off Documentation:
 * 1. PRAGMA journal_mode = WAL (Write-Ahead Logging):
 *    - Allows concurrent readers while writing occurs.
 *    - Reduces disk I/O latency from fsync on every transaction.
 *    - Provides crash durability on power cut: uncommitted WAL frames are discarded, committed frames survive.
 * 2. PRAGMA synchronous = NORMAL:
 *    - In WAL mode, synchronous=NORMAL syncs WAL file at checkpoint instead of every transaction.
 *    - Safe against application crashes. Protects database from corruption even on OS crash.
 * 3. PRAGMA busy_timeout = 5000:
 *    - Retries locked database operations for up to 5 seconds before throwing SQLITE_BUSY.
 * 4. PRAGMA foreign_keys = ON:
 *    - Enforces referential integrity between sale_items -> sales and transaction_outbox -> sales.
 */
export function initDatabase(dbPath) {
  if (dbPath !== ":memory:" && dbInstance && currentDbPath === dbPath) {
    return dbInstance;
  }

  // Ensure parent directory exists if path is on filesystem
  if (dbPath !== ":memory:") {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);

  // Configure durability pragmas
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
  }

  // Run versioned migrations
  runMigrations(db);

  dbInstance = db;
  currentDbPath = dbPath;
  return dbInstance;
}

export function getDatabase() {
  if (!dbInstance) {
    throw new Error(
      "DATABASE_NOT_INITIALIZED: Database has not been initialized. Call initDatabase() first.",
    );
  }
  return dbInstance;
}

export function closeDatabase() {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch (e) {
      console.warn("[SQLite] Error closing database:", e);
    }
    dbInstance = null;
    currentDbPath = null;
  }
}

/**
 * Schema migrations
 */
function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedVersions = new Set(
    db
      .prepare("SELECT version FROM schema_migrations")
      .all()
      .map((r) => r.version),
  );

  if (!appliedVersions.has(1)) {
    applyMigrationV1(db);
    appliedVersions.add(1);
  }

  if (!appliedVersions.has(2)) {
    applyMigrationV2(db);
    appliedVersions.add(2);
  }

  if (!appliedVersions.has(3)) {
    applyMigrationV3(db);
    appliedVersions.add(3);
  }

  if (!appliedVersions.has(4)) {
    applyMigrationV4(db);
    appliedVersions.add(4);
  }

  // Self-healing: unconditionally ensure outbox has in_flight_at column
  ensureOutboxColumns(db);
}

export function ensureOutboxColumns(db) {
  if (!db) db = getDatabase();
  try {
    const tableInfo = db.prepare("PRAGMA table_info(transaction_outbox)").all();
    if (
      tableInfo &&
      tableInfo.length > 0 &&
      !tableInfo.some((c) => c.name === "in_flight_at")
    ) {
      db.exec("ALTER TABLE transaction_outbox ADD COLUMN in_flight_at TEXT;");
    }
  } catch (err) {
    console.warn(
      "[DB] Error ensuring in_flight_at column on transaction_outbox:",
      err,
    );
  }
}

function columnNames(db, table) {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((col) => col.name);
}

function addColumnIfMissing(db, table, column, ddl) {
  if (!columnNames(db, table).includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

function applyMigrationV4(db) {
  db.exec("BEGIN IMMEDIATE");
  try {
    addColumnIfMissing(db, "products", "retail_final_price_idr", "retail_final_price_idr INTEGER");
    addColumnIfMissing(db, "products", "tax_percent", "tax_percent REAL");
    addColumnIfMissing(db, "products", "min_stock_level", "min_stock_level INTEGER");
    addColumnIfMissing(db, "products", "branch_id", "branch_id TEXT");
    addColumnIfMissing(db, "sales", "cashier_id", "cashier_id TEXT");
    addColumnIfMissing(db, "sales", "shift_id", "shift_id TEXT");
    addColumnIfMissing(db, "sales", "promotion_id", "promotion_id TEXT");
    addColumnIfMissing(db, "sales", "branch_id", "branch_id TEXT");

    db.exec(`
      CREATE TABLE IF NOT EXISTS outlets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        is_primary INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL,
        pin TEXT NOT NULL,
        status TEXT NOT NULL,
        branch_id TEXT,
        nik TEXT,
        jabatan TEXT,
        joining_date TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS payment_methods (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS promotions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT,
        type TEXT NOT NULL,
        value INTEGER NOT NULL,
        min_order_amount INTEGER,
        max_discount_amount INTEGER,
        start_date TEXT,
        end_date TEXT,
        is_active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS cash_shifts (
        id TEXT PRIMARY KEY,
        cashier_id TEXT NOT NULL,
        outlet_id TEXT NOT NULL,
        opening_balance_idr INTEGER NOT NULL,
        expected_cash_idr INTEGER,
        counted_cash_idr INTEGER,
        variance_idr INTEGER,
        opened_at TEXT NOT NULL,
        closed_at TEXT,
        notes TEXT
      );
      CREATE TABLE IF NOT EXISTS cash_movements (
        id TEXT PRIMARY KEY,
        shift_id TEXT NOT NULL REFERENCES cash_shifts(id),
        sale_id TEXT,
        kind TEXT NOT NULL,
        amount_idr INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sale_returns (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL REFERENCES sales(id),
        cashier_id TEXT NOT NULL,
        refund_idr INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        notes TEXT
      );
      CREATE TABLE IF NOT EXISTS sale_return_items (
        id TEXT PRIMARY KEY,
        return_id TEXT NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
        sale_item_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        quantity REAL NOT NULL,
        refund_idr INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_session (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        employee_id TEXT,
        unlocked_at TEXT
      );
      INSERT OR IGNORE INTO app_session (id, employee_id, unlocked_at) VALUES (1, NULL, NULL);
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS kv_documents (
        key TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO payment_methods (id, code, name, is_active) VALUES
        ('pay-cash', 'cash', 'Tunai', 1),
        ('pay-qris', 'qris', 'QRIS', 1),
        ('pay-card', 'card', 'Kartu', 1),
        ('pay-credit', 'credit', 'Kredit', 1),
        ('pay-upi', 'upi', 'UPI', 1);
    `);

    db.prepare(
      `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`,
    ).run(4, "004_local_pos_tables", new Date().toISOString());
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw new Error(`MIGRATION_V4_FAILED: ${err.message}`);
  }
}

function applyMigrationV3(db) {
  db.exec("BEGIN IMMEDIATE");
  try {
    ensureOutboxColumns(db);
    db.prepare(
      `
      INSERT OR IGNORE INTO schema_migrations (version, name, applied_at)
      VALUES (?, ?, ?)
    `,
    ).run(3, "003_add_in_flight_at_column", new Date().toISOString());
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw new Error(`MIGRATION_V3_FAILED: ${err.message}`);
  }
}

function applyMigrationV2(db) {
  // In SQLite, PRAGMA foreign_keys = OFF must be executed outside a multi-statement transaction
  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec("BEGIN IMMEDIATE");
  try {
    const tableInfo = db.prepare("PRAGMA table_info(sale_items)").all();
    const qtyCol = tableInfo.find((c) => c.name === "quantity");

    if (qtyCol && qtyCol.type.toUpperCase() !== "REAL") {
      db.exec(`
        CREATE TABLE sale_items_upgrade_v2 (
          id TEXT PRIMARY KEY,
          sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL,
          product_name TEXT NOT NULL,
          barcode TEXT NOT NULL,
          quantity REAL NOT NULL,
          unit_purchase_price_idr INTEGER NOT NULL,
          unit_selling_price_idr INTEGER NOT NULL,
          total_price_idr INTEGER NOT NULL,
          variant_name TEXT
        );
        INSERT INTO sale_items_upgrade_v2 (id, sale_id, product_id, product_name, barcode, quantity, unit_purchase_price_idr, unit_selling_price_idr, total_price_idr, variant_name)
        SELECT id, sale_id, product_id, product_name, barcode, CAST(quantity AS REAL), unit_purchase_price_idr, unit_selling_price_idr, total_price_idr, variant_name
        FROM sale_items;
        DROP TABLE sale_items;
        ALTER TABLE sale_items_upgrade_v2 RENAME TO sale_items;
        CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id ON sale_items(sale_id);
        CREATE INDEX IF NOT EXISTS idx_sale_items_barcode ON sale_items(barcode);
      `);
    }

    // Add in_flight_at column to transaction_outbox if not present
    const outboxCols = db
      .prepare("PRAGMA table_info(transaction_outbox)")
      .all();
    if (!outboxCols.some((c) => c.name === "in_flight_at")) {
      db.exec("ALTER TABLE transaction_outbox ADD COLUMN in_flight_at TEXT;");
    }

    // Referential integrity check before commit
    const fkViolations = db.prepare("PRAGMA foreign_key_check").all();
    if (fkViolations && fkViolations.length > 0) {
      throw new Error(
        `Foreign key check failed: ${JSON.stringify(fkViolations)}`,
      );
    }

    db.prepare(
      `
      INSERT INTO schema_migrations (version, name, applied_at)
      VALUES (?, ?, ?)
    `,
    ).run(2, "002_fractional_quantities", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw new Error(`MIGRATION_V2_FAILED: ${err.message}`);
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

function applyMigrationV1(db) {
  db.exec("BEGIN IMMEDIATE");
  try {
    // 1. Sales Header Table
    db.exec(`
      CREATE TABLE IF NOT EXISTS sales (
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
      CREATE INDEX IF NOT EXISTS idx_sales_invoice ON sales(invoice_number);
      CREATE INDEX IF NOT EXISTS idx_sales_datetime ON sales(date_time);
    `);

    // 2. Sale Line Items Table
    db.exec(`
      CREATE TABLE IF NOT EXISTS sale_items (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL,
        product_name TEXT NOT NULL,
        barcode TEXT NOT NULL,
        quantity REAL NOT NULL,
        unit_purchase_price_idr INTEGER NOT NULL,
        unit_selling_price_idr INTEGER NOT NULL,
        total_price_idr INTEGER NOT NULL,
        variant_name TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id ON sale_items(sale_id);
      CREATE INDEX IF NOT EXISTS idx_sale_items_barcode ON sale_items(barcode);
    `);

    // 3. Canonical Transaction Outbox Table
    db.exec(`
      CREATE TABLE IF NOT EXISTS transaction_outbox (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL UNIQUE REFERENCES sales(id) ON DELETE CASCADE,
        trx_code TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('PENDING', 'IN_FLIGHT', 'RETRY_WAIT', 'SYNCED', 'NEEDS_REVIEW')),
        attempt_count INTEGER NOT NULL DEFAULT 0,
        next_retry_at TEXT,
        created_at TEXT NOT NULL,
        synced_at TEXT,
        in_flight_at TEXT,
        last_error TEXT,
        server_reference TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_outbox_status_retry ON transaction_outbox(status, next_retry_at);
      CREATE INDEX IF NOT EXISTS idx_outbox_sale_id ON transaction_outbox(sale_id);
    `);

    // 4. Products Table
    db.exec(`
      CREATE TABLE IF NOT EXISTS products (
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
      CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
      CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
    `);

    // 5. Product Sync Metadata Table
    db.exec(`
      CREATE TABLE IF NOT EXISTS product_sync_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_sync_at TEXT,
        total_products INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'idle',
        last_error TEXT,
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO product_sync_meta (id, last_sync_at, total_products, status, last_error, updated_at)
      VALUES (1, NULL, 0, 'idle', NULL, datetime('now'));
    `);

    // Record migration version
    db.prepare(
      `
      INSERT INTO schema_migrations (version, name, applied_at)
      VALUES (?, ?, ?)
    `,
    ).run(1, "001_initial_schema", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw new Error(`MIGRATION_V1_FAILED: ${err.message}`);
  }
}

/**
 * Highest numeric suffix for invoices `{prefix}-{year}-####` already stored in native SQLite.
 */
export function getMaxInvoiceSequenceForYear(db, { prefix, year }) {
  if (!db) db = getDatabase();
  const safePrefix = String(prefix || "INV").trim();
  const yearNum = Number(year);
  if (!Number.isFinite(yearNum)) {
    return 0;
  }
  const token = `${safePrefix}-${yearNum}-`;
  const likePattern = `${token}%`;
  const rows = db
    .prepare(
      `SELECT invoice_number FROM sales WHERE invoice_number LIKE ? ESCAPE '\\'`,
    )
    .all(likePattern);
  let maxSeq = 0;
  for (const row of rows) {
    const inv = String(row.invoice_number || "");
    if (!inv.startsWith(token)) continue;
    const seq = parseInt(inv.slice(token.length), 10);
    if (!Number.isNaN(seq)) {
      maxSeq = Math.max(maxSeq, seq);
    }
  }
  return maxSeq;
}

/**
 * Highest 6-digit suffix for ERP-style invoices `{dayPrefix}{000001}` (e.g. RPOS-261108-).
 */
export function getMaxInvoiceSequenceForDay(db, { dayPrefix }) {
  if (!db) db = getDatabase();
  const token = String(dayPrefix || "").trim();
  if (!token) {
    return 0;
  }
  const likePattern = `${token}%`;
  const rows = db
    .prepare(
      `SELECT invoice_number FROM sales WHERE invoice_number LIKE ? ESCAPE '\\'`,
    )
    .all(likePattern);
  const tokenUpper = token.toUpperCase();
  let maxSeq = 0;
  for (const row of rows) {
    const inv = String(row.invoice_number || "");
    if (!inv.toUpperCase().startsWith(tokenUpper)) continue;
    const tail = inv.slice(-6);
    const seq = parseInt(tail, 10);
    if (!Number.isNaN(seq)) {
      maxSeq = Math.max(maxSeq, seq);
    }
  }
  return maxSeq;
}

/**
 * Atomic Checkout Operation:
 * Persists Sale Header, Sale Items, and Canonical Outbox Item in a single database transaction.
 * If any part fails, the entire transaction is rolled back.
 */
export function recordSaleAtomic(db, { sale, items, outboxItem }) {
  if (!db) db = getDatabase();

  // Validate required fields
  if (!sale || !sale.id || !sale.invoiceNumber) {
    throw new Error(
      "INVALID_SALE_DATA: sale.id and sale.invoiceNumber are required.",
    );
  }
  if (!items || !Array.isArray(items) || items.length === 0) {
    throw new Error(
      "INVALID_SALE_DATA: items array must contain at least one item.",
    );
  }
  if (!outboxItem || !outboxItem.id || !outboxItem.idempotencyKey) {
    throw new Error(
      "INVALID_OUTBOX_DATA: outboxItem.id and outboxItem.idempotencyKey are required.",
    );
  }

  // Strict quantity and price validation for all sale items
  for (const item of items) {
    if (!item.productId || !item.productName) {
      throw new Error(
        "INVALID_SALE_DATA: Each item must have productId and productName",
      );
    }
    const rawQty = item.quantity;
    if (
      rawQty === undefined ||
      rawQty === null ||
      rawQty === "" ||
      typeof rawQty === "boolean"
    ) {
      throw new Error(
        `INVALID_QUANTITY: Item "${item.productName}" has missing or non-numeric quantity`,
      );
    }
    const parsedQty = Number(rawQty);
    if (!Number.isFinite(parsedQty) || Number.isNaN(parsedQty)) {
      throw new Error(
        `INVALID_QUANTITY: Item "${item.productName}" quantity is not finite: ${rawQty}`,
      );
    }
    if (parsedQty <= 0) {
      throw new Error(
        `INVALID_QUANTITY: Item "${item.productName}" quantity must be strictly greater than zero (received ${parsedQty})`,
      );
    }
    // Precision rule: Supported up to 3 decimal places (e.g. 0.001 kg/meter).
    const validatedQty = Math.round(parsedQty * 1000) / 1000;
    if (validatedQty <= 0) {
      throw new Error(
        `INVALID_QUANTITY: Item "${item.productName}" quantity rounds to zero at 3 decimal places`,
      );
    }
  }

  // Ensure exact integer Rupiah
  const subtotalIdr = Math.round(sale.subtotal || 0);
  const discountIdr = Math.round(sale.discountAmount || 0);
  const taxIdr = Math.round(sale.taxAmount || 0);
  const totalIdr = Math.round(sale.totalAmount || 0);
  const receivedIdr = Math.round(sale.receivedAmount || totalIdr);
  const changeIdr = Math.max(0, receivedIdr - totalIdr);
  const profitIdr = Math.round(sale.totalProfit || 0);

  const insertSaleStmt = db.prepare(`
    INSERT INTO sales (
      id, invoice_number, date_time, customer_id, customer_name, customer_phone,
      subtotal_idr, discount_idr, tax_percent, tax_idr, total_idr, received_idr, change_idr,
      payment_mode, payment_status, status, total_profit_idr, cashier_name, notes,
      merchant_upi_id, payment_note, edc_approval_code, edc_rrn, edc_card_no,
      edc_terminal_id, edc_batch_number, edc_bank, erp_sync_status, erp_sync_error, created_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )
  `);

  const insertItemStmt = db.prepare(`
    INSERT INTO sale_items (
      id, sale_id, product_id, product_name, barcode, quantity,
      unit_purchase_price_idr, unit_selling_price_idr, total_price_idr, variant_name
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?
    )
  `);

  const insertOutboxStmt = db.prepare(`
    INSERT INTO transaction_outbox (
      id, sale_id, trx_code, idempotency_key, payload_json, status,
      attempt_count, next_retry_at, created_at, synced_at, last_error, server_reference
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )
  `);

  const deductStockStmt = db.prepare(`
    UPDATE products
    SET quantity = MAX(0, quantity - ?), updated_at = ?
    WHERE id = ?
  `);

  db.exec("BEGIN IMMEDIATE");
  try {
    // 1. Insert Sale Header
    insertSaleStmt.run(
      sale.id,
      sale.invoiceNumber,
      sale.dateTime || new Date().toISOString(),
      sale.customerId || null,
      sale.customerName || "Walk-in Customer",
      sale.customerPhone || null,
      subtotalIdr,
      discountIdr,
      sale.taxPercent || 0,
      taxIdr,
      totalIdr,
      receivedIdr,
      changeIdr,
      sale.paymentMode || "Cash",
      sale.paymentStatus || "Paid",
      sale.status || "Completed",
      profitIdr,
      sale.cashierName || "Cashier",
      sale.notes || null,
      sale.merchantUpiId || null,
      sale.paymentNote || null,
      sale.edcApprovalCode || null,
      sale.edcRrn || null,
      sale.edcCardNo || null,
      sale.edcTerminalId || null,
      sale.edcBatchNumber || null,
      sale.edcBank || null,
      sale.erpSyncStatus || "pending",
      sale.erpSyncError || null,
      new Date().toISOString(),
    );

    // 2. Insert Sale Items and deduct stock
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const parsedQty = Number(item.quantity);
      const validatedQty = Math.round(parsedQty * 1000) / 1000;

      // Assign globally unique ID. Disallow colliding generic IDs like 'SI-1'
      let itemId = item.id;
      if (!itemId || /^SI-\d+$/i.test(itemId)) {
        itemId = `${sale.id}-ITEM-${idx + 1}-${Math.random().toString(36).slice(2, 7)}`;
      } else {
        const existing = db
          .prepare("SELECT id FROM sale_items WHERE id = ?")
          .get(itemId);
        if (existing) {
          itemId = `${sale.id}-${itemId}-${Math.random().toString(36).slice(2, 7)}`;
        }
      }

      insertItemStmt.run(
        itemId,
        sale.id,
        item.productId,
        item.productName,
        item.barcode || "",
        validatedQty,
        Math.round(item.unitPurchasePrice || 0),
        Math.round(item.unitSellingPrice || 0),
        Math.round(item.totalPrice || 0),
        item.variantName || null,
      );

      // Decrement stock in database
      deductStockStmt.run(
        validatedQty,
        new Date().toISOString(),
        item.productId,
      );
    }

    // 3. Insert Canonical Outbox Item
    insertOutboxStmt.run(
      outboxItem.id,
      sale.id,
      outboxItem.trxCode || sale.invoiceNumber,
      outboxItem.idempotencyKey,
      typeof outboxItem.payload === "string"
        ? outboxItem.payload
        : JSON.stringify(outboxItem.payload),
      outboxItem.status || "PENDING",
      outboxItem.attemptCount || 0,
      outboxItem.nextRetryAt || null,
      outboxItem.createdAt || new Date().toISOString(),
      outboxItem.syncedAt || null,
      outboxItem.lastError || null,
      outboxItem.serverReference || null,
    );

    db.exec("COMMIT");
    return {
      success: true,
      saleId: sale.id,
      invoiceNumber: sale.invoiceNumber,
    };
  } catch (err) {
    db.exec("ROLLBACK");
    throw new Error(`ATOMIC_CHECKOUT_FAILED: ${err.message}`);
  }
}

/** Semua header + item di native SQLite. Dipakai mengisi History yang hanya membaca localStorage. */
export function listSalesWithItems(db) {
  if (!db) db = getDatabase();
  const sales = db.prepare("SELECT * FROM sales ORDER BY date_time ASC").all();
  const items = db.prepare("SELECT * FROM sale_items ORDER BY id ASC").all();
  const bySale = new Map();
  for (const item of items) {
    const list = bySale.get(item.sale_id) || [];
    list.push({
      id: item.id,
      productId: item.product_id,
      productName: item.product_name,
      barcode: item.barcode || "",
      quantity: Number(item.quantity || 0),
      unitPurchasePrice: Number(item.unit_purchase_price_idr || 0),
      unitSellingPrice: Number(item.unit_selling_price_idr || 0),
      totalPrice: Number(item.total_price_idr || 0),
      variantName: item.variant_name || undefined,
    });
    bySale.set(item.sale_id, list);
  }
  return sales.map((s) => ({
    id: s.id,
    invoiceNumber: s.invoice_number,
    dateTime: s.date_time,
    customerId: s.customer_id || undefined,
    customerName: s.customer_name || "Walk-in Customer",
    customerPhone: s.customer_phone || "",
    subtotal: Number(s.subtotal_idr || 0),
    discountAmount: Number(s.discount_idr || 0),
    taxPercent: Number(s.tax_percent || 0),
    taxAmount: Number(s.tax_idr || 0),
    totalAmount: Number(s.total_idr || 0),
    receivedAmount: Number(s.received_idr || 0),
    changeAmount: Number(s.change_idr || 0),
    paymentMode: s.payment_mode || "Cash",
    paymentStatus: s.payment_status || "Paid",
    status: s.status || "Completed",
    totalProfit: Number(s.total_profit_idr || 0),
    cashierName: s.cashier_name || "Cashier",
    notes: s.notes || "",
    merchantUpiId: s.merchant_upi_id || undefined,
    paymentNote: s.payment_note || undefined,
    edcApprovalCode: s.edc_approval_code || undefined,
    edcRrn: s.edc_rrn || undefined,
    edcCardNo: s.edc_card_no || undefined,
    edcTerminalId: s.edc_terminal_id || undefined,
    edcBatchNumber: s.edc_batch_number || undefined,
    edcBank: s.edc_bank || undefined,
    erpSyncStatus: s.erp_sync_status || "pending",
    erpSyncError: s.erp_sync_error || undefined,
    items: bySale.get(s.id) || [],
  }));
}

/**
 * Outbox Operations
 */
export function getPendingOutboxItems(db, limit = 50) {
  if (!db) db = getDatabase();
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `
    SELECT * FROM transaction_outbox
    WHERE status = 'PENDING'
       OR (status = 'RETRY_WAIT' AND (next_retry_at IS NULL OR next_retry_at <= ?))
    ORDER BY created_at ASC
    LIMIT ?
  `,
    )
    .all(now, limit);

  return rows.map((r) => ({
    id: r.id,
    saleId: r.sale_id,
    trxCode: r.trx_code,
    idempotencyKey: r.idempotency_key,
    payload: JSON.parse(r.payload_json),
    status: r.status,
    attemptCount: r.attempt_count,
    nextRetryAt: r.next_retry_at,
    createdAt: r.created_at,
    syncedAt: r.synced_at,
    lastError: r.last_error,
    serverReference: r.server_reference,
  }));
}

export function getOutboxItemBySaleId(db, saleId) {
  if (!db) db = getDatabase();
  const r = db
    .prepare("SELECT * FROM transaction_outbox WHERE sale_id = ?")
    .get(saleId);
  if (!r) return null;
  return {
    id: r.id,
    saleId: r.sale_id,
    trxCode: r.trx_code,
    idempotencyKey: r.idempotency_key,
    payload: JSON.parse(r.payload_json),
    status: r.status,
    attemptCount: r.attempt_count,
    nextRetryAt: r.next_retry_at,
    createdAt: r.created_at,
    syncedAt: r.synced_at,
    lastError: r.last_error,
    serverReference: r.server_reference,
  };
}

export function markOutboxInFlight(db, ids) {
  if (!db) db = getDatabase();
  if (!ids || ids.length === 0) return 0;
  ensureOutboxColumns(db);
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    UPDATE transaction_outbox
    SET status = 'IN_FLIGHT', in_flight_at = ?
    WHERE id = ? AND status IN ('PENDING', 'RETRY_WAIT')
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    let updatedCount = 0;
    for (const id of ids) {
      const res = stmt.run(now, id);
      updatedCount += res.changes;
    }
    db.exec("COMMIT");
    return updatedCount;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function markOutboxSynced(db, id, serverRef) {
  if (!db) db = getDatabase();
  ensureOutboxColumns(db);
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    let item = db
      .prepare(
        "SELECT id, sale_id, status FROM transaction_outbox WHERE id = ?",
      )
      .get(id);

    // Fallback: Reconciled synthetic outbox ID (OUTBOX-RECON-<saleId>)
    if (!item && typeof id === "string" && id.startsWith("OUTBOX-RECON-")) {
      const saleId = id.slice(13); // 'OUTBOX-RECON-'.length === 13
      // 1. Check if outbox item exists by sale_id
      item = db
        .prepare(
          "SELECT id, sale_id, status FROM transaction_outbox WHERE sale_id = ?",
        )
        .get(saleId);

      // 2. If still no outbox item, check if sale exists in SQLite sales table
      if (!item) {
        const sale = db
          .prepare(
            "SELECT id, invoice_number, date_time FROM sales WHERE id = ?",
          )
          .get(saleId);
        if (sale) {
          db.prepare(
            `
            INSERT INTO transaction_outbox (
              id, sale_id, trx_code, idempotency_key, payload_json, status,
              attempt_count, next_retry_at, created_at, synced_at, last_error, server_reference
            ) VALUES (
              ?, ?, ?, ?, ?, 'SYNCED',
              0, null, ?, ?, null, ?
            )
          `,
          ).run(
            id,
            sale.id,
            sale.invoice_number,
            `idemp-${sale.id}`,
            JSON.stringify({
              trx_code: sale.invoice_number,
              ref_code: sale.id,
            }),
            sale.date_time || now,
            now,
            serverRef || null,
          );

          db.prepare(
            `
            UPDATE sales
            SET erp_sync_status = 'synced', erp_sync_error = NULL
            WHERE id = ?
          `,
          ).run(sale.id);

          db.exec("COMMIT");
          return true;
        } else {
          // Sale does not exist in native SQLite (legacy localStorage-only record)
          db.exec("COMMIT");
          return true;
        }
      }
    }

    if (!item) {
      throw new Error(`OUTBOX_NOT_FOUND: Outbox record ${id} does not exist`);
    }

    const targetOutboxId = item.id;
    const result = db
      .prepare(
        `
      UPDATE transaction_outbox
      SET status = 'SYNCED', synced_at = ?, server_reference = ?, last_error = NULL, in_flight_at = NULL
      WHERE id = ?
    `,
      )
      .run(now, serverRef || null, targetOutboxId);

    if (item && item.sale_id) {
      db.prepare(
        `
        UPDATE sales
        SET erp_sync_status = 'synced', erp_sync_error = NULL
        WHERE id = ?
      `,
      ).run(item.sale_id);
    }
    db.exec("COMMIT");
    return result.changes > 0;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function markOutboxRetryWait(db, id, errorMsg, backoffMs) {
  if (!db) db = getDatabase();
  ensureOutboxColumns(db);
  const nextRetry = new Date(Date.now() + backoffMs).toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const item = db
      .prepare("SELECT status FROM transaction_outbox WHERE id = ?")
      .get(id);
    if (!item) {
      db.exec("COMMIT");
      return false;
    }
    // Stale protection: A terminal SYNCED state or supervisor NEEDS_REVIEW state must never be downgraded to RETRY_WAIT
    if (item.status === "SYNCED" || item.status === "NEEDS_REVIEW") {
      db.exec("COMMIT");
      return false;
    }
    const result = db
      .prepare(
        `
      UPDATE transaction_outbox
      SET status = 'RETRY_WAIT',
          attempt_count = attempt_count + 1,
          next_retry_at = ?,
          last_error = ?,
          in_flight_at = NULL
      WHERE id = ? AND status NOT IN ('SYNCED', 'NEEDS_REVIEW')
    `,
      )
      .run(nextRetry, errorMsg || "Retry wait", id);
    db.exec("COMMIT");
    return result.changes > 0;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function markOutboxNeedsReview(db, id, reason) {
  if (!db) db = getDatabase();
  ensureOutboxColumns(db);
  db.exec("BEGIN IMMEDIATE");
  try {
    const item = db
      .prepare("SELECT sale_id, status FROM transaction_outbox WHERE id = ?")
      .get(id);
    if (!item) {
      db.exec("COMMIT");
      return false;
    }
    // Stale protection: A terminal SYNCED state must never be downgraded to NEEDS_REVIEW
    if (item.status === "SYNCED") {
      db.exec("COMMIT");
      return false;
    }
    db.prepare(
      `
      UPDATE transaction_outbox
      SET status = 'NEEDS_REVIEW', last_error = ?, in_flight_at = NULL
      WHERE id = ? AND status != 'SYNCED'
    `,
    ).run(reason, id);

    if (item.sale_id) {
      db.prepare(
        `
        UPDATE sales
        SET erp_sync_status = 'failed', erp_sync_error = ?
        WHERE id = ? AND erp_sync_status != 'synced'
      `,
      ).run(reason, item.sale_id);
    }
    db.exec("COMMIT");
    return true;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function requeueNeedsReviewOutbox(db) {
  if (!db) db = getDatabase();
  ensureOutboxColumns(db);
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db
      .prepare(
        `
      UPDATE transaction_outbox
      SET status = 'PENDING', last_error = NULL, in_flight_at = NULL, attempt_count = 0, next_retry_at = NULL
      WHERE status = 'NEEDS_REVIEW'
    `,
      )
      .run();

    db.prepare(
      `
      UPDATE sales
      SET erp_sync_status = 'pending', erp_sync_error = NULL
      WHERE erp_sync_status = 'failed'
    `,
    ).run();

    db.exec("COMMIT");
    return result.changes;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function reclaimStalledInFlightOutbox(db, maxAgeMs = 0) {
  if (!db) db = getDatabase();
  ensureOutboxColumns(db);
  let result;
  if (maxAgeMs > 0) {
    const threshold = new Date(Date.now() - maxAgeMs).toISOString();
    result = db
      .prepare(
        `
      UPDATE transaction_outbox
      SET status = 'PENDING', in_flight_at = NULL
      WHERE status = 'IN_FLIGHT' AND (in_flight_at IS NULL OR in_flight_at <= ?)
    `,
      )
      .run(threshold);
  } else {
    result = db
      .prepare(
        `
      UPDATE transaction_outbox
      SET status = 'PENDING', in_flight_at = NULL
      WHERE status = 'IN_FLIGHT'
    `,
      )
      .run();
  }
  return result.changes;
}

export function reconcileMissingOutboxFromSales(db) {
  if (!db) db = getDatabase();
  const salesMissingOutbox = db
    .prepare(
      `
    SELECT s.* FROM sales s
    LEFT JOIN transaction_outbox o ON s.id = o.sale_id
    WHERE o.id IS NULL
  `,
    )
    .all();

  if (salesMissingOutbox.length === 0) return 0;

  const insertOutboxStmt = db.prepare(`
    INSERT INTO transaction_outbox (
      id, sale_id, trx_code, idempotency_key, payload_json, status,
      attempt_count, next_retry_at, created_at, synced_at, last_error, server_reference
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )
  `);

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const sale of salesMissingOutbox) {
      const items = db
        .prepare("SELECT * FROM sale_items WHERE sale_id = ?")
        .all(sale.id);
      const payload = {
        trx_code: sale.invoice_number,
        payment_method_id:
          sale.payment_mode === "Card"
            ? "edc"
            : sale.payment_mode === "Credit"
              ? "credit"
              : sale.payment_mode === "QRIS" || sale.payment_mode === "UPI"
                ? "qris"
                : sale.payment_mode === "Wristband"
                  ? "wristband"
                  : "cash",
        amount_paid: sale.total_idr,
        ref_code: sale.id,
        customer_name: sale.customer_name,
        notes: sale.notes,
        edc_approval_code: sale.edc_approval_code,
        edc_rrn: sale.edc_rrn,
        edc_card_no: sale.edc_card_no,
        edc_terminal_id: sale.edc_terminal_id,
        edc_batch_number: sale.edc_batch_number,
        edc_bank: sale.edc_bank,
        items_snapshot: items.map((i) => ({
          product_id: i.product_id,
          product_name: i.product_name,
          barcode: i.barcode,
          quantity: i.quantity,
          unit_price: i.unit_selling_price_idr,
          total_price: i.total_price_idr,
        })),
      };

      const isSynced = sale.erp_sync_status === "synced";
      insertOutboxStmt.run(
        `OUTBOX-RECON-${sale.id}`,
        sale.id,
        sale.invoice_number,
        `idemp-${sale.id}`,
        JSON.stringify(payload),
        isSynced ? "SYNCED" : "PENDING",
        0,
        null,
        sale.date_time || new Date().toISOString(),
        isSynced ? sale.date_time || new Date().toISOString() : null,
        null,
        null,
      );
    }
    db.exec("COMMIT");
    return salesMissingOutbox.length;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/**
 * Non-destructive Legacy Migration with Complete Verification:
 * Migrates data from legacy JSON/localStorage into SQLite inside a single atomic transaction.
 * NEVER deletes or alters legacy data.
 * Verifies foreign keys, line-item arithmetic, and aggregate revenue checksum before committing.
 */
export function migrateFromLegacyJson(db, legacyData) {
  if (!db) db = getDatabase();
  const sales = legacyData.sales || [];
  const outbox = legacyData.transactionOutbox || [];
  const products = legacyData.products || [];

  const existingSalesCount = db
    .prepare("SELECT count(*) as count FROM sales")
    .get().count;
  if (existingSalesCount > 0) {
    return {
      success: true,
      skipped: true,
      message:
        "Database already populated. Migration skipped to prevent duplicate imports.",
      salesCount: existingSalesCount,
    };
  }

  // Pre-migration validation: Detect duplicates, foreign key mismatches, arithmetic errors
  const seenSaleIds = new Set();
  const seenInvoices = new Set();
  const seenOutboxKeys = new Set();

  for (const s of sales) {
    if (!s.id || !s.invoiceNumber) {
      return {
        success: false,
        error:
          "MIGRATION_VALIDATION_FAILED: Legacy sale record is missing mandatory id or invoiceNumber",
      };
    }
    if (seenSaleIds.has(s.id)) {
      return {
        success: false,
        error: `MIGRATION_CONFLICT: Duplicate sale id "${s.id}" in legacy sales`,
      };
    }
    seenSaleIds.add(s.id);

    if (seenInvoices.has(s.invoiceNumber)) {
      return {
        success: false,
        error: `MIGRATION_CONFLICT: Duplicate invoice_number "${s.invoiceNumber}" in legacy sales`,
      };
    }
    seenInvoices.add(s.invoiceNumber);

    // Verify per-sale line items and arithmetic
    if (Array.isArray(s.items)) {
      let itemsTotal = 0;
      for (const item of s.items) {
        const qty = Number(item.quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
          return {
            success: false,
            error: `MIGRATION_VALIDATION_FAILED: Invalid quantity ${item.quantity} for item in sale ${s.id}`,
          };
        }
        const unitPrice = Math.round(item.unitSellingPrice || 0);
        const lineTotal = Math.round(item.totalPrice || 0);
        const expectedLineTotal = Math.round(qty * unitPrice);
        if (Math.abs(lineTotal - expectedLineTotal) > 1) {
          return {
            success: false,
            error: `MIGRATION_ARITHMETIC_MISMATCH: Sale ${s.invoiceNumber} item "${item.productName}" line total ${lineTotal} does not match qty*price (${expectedLineTotal})`,
          };
        }
        itemsTotal += lineTotal;
      }
      const subtotal = Math.round(s.subtotal || 0);
      if (Math.abs(itemsTotal - subtotal) > 1) {
        return {
          success: false,
          error: `MIGRATION_ARITHMETIC_MISMATCH: Sale ${s.invoiceNumber} subtotal ${subtotal} does not match sum of items (${itemsTotal})`,
        };
      }
    }
  }

  for (const o of outbox) {
    if (!o.id || !o.idempotencyKey) {
      return {
        success: false,
        error:
          "MIGRATION_VALIDATION_FAILED: Legacy outbox record is missing id or idempotencyKey",
      };
    }
    if (seenOutboxKeys.has(o.idempotencyKey)) {
      return {
        success: false,
        error: `MIGRATION_CONFLICT: Duplicate idempotency_key "${o.idempotencyKey}" in legacy outbox`,
      };
    }
    seenOutboxKeys.add(o.idempotencyKey);

    // Enforce foreign key relationship: outbox.saleId must exist in sales
    if (o.saleId && !seenSaleIds.has(o.saleId)) {
      return {
        success: false,
        error: `MIGRATION_FK_VIOLATION: Outbox entry "${o.id}" references non-existent sale "${o.saleId}"`,
      };
    }
  }

  const insertSaleStmt = db.prepare(`
    INSERT INTO sales (
      id, invoice_number, date_time, customer_id, customer_name, customer_phone,
      subtotal_idr, discount_idr, tax_percent, tax_idr, total_idr, received_idr, change_idr,
      payment_mode, payment_status, status, total_profit_idr, cashier_name, notes,
      merchant_upi_id, payment_note, edc_approval_code, edc_rrn, edc_card_no,
      edc_terminal_id, edc_batch_number, edc_bank, erp_sync_status, erp_sync_error, created_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )
  `);

  const insertItemStmt = db.prepare(`
    INSERT INTO sale_items (
      id, sale_id, product_id, product_name, barcode, quantity,
      unit_purchase_price_idr, unit_selling_price_idr, total_price_idr, variant_name
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?
    )
  `);

  const insertOutboxStmt = db.prepare(`
    INSERT INTO transaction_outbox (
      id, sale_id, trx_code, idempotency_key, payload_json, status,
      attempt_count, next_retry_at, created_at, synced_at, last_error, server_reference
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )
  `);

  const insertProductStmt = db.prepare(`
    INSERT OR REPLACE INTO products (
      id, erp_product_id, name, barcode, sku, category,
      purchase_price_idr, selling_price_idr, quantity, unit,
      shelf_location, supplier_name, expiry_date, mfg_date, batch_number,
      is_active, created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?
    )
  `);

  let totalItemsExpected = 0;
  for (const s of sales) {
    if (Array.isArray(s.items)) {
      totalItemsExpected += s.items.length;
    }
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    // 1. Migrate Products
    for (const p of products) {
      insertProductStmt.run(
        p.id,
        p.erpProductId || null,
        p.name || "Unnamed Product",
        p.barcode || "",
        p.sku || null,
        p.category || "General",
        Math.round(p.purchasePrice || 0),
        Math.round(p.sellingPrice || 0),
        Math.round(p.quantity || 0),
        p.unit || "pcs",
        p.shelfLocation || null,
        p.supplierName || null,
        p.expiryDate || null,
        p.mfgDate || null,
        p.batchNumber || null,
        p.isActive !== false ? 1 : 0,
        p.createdAt || new Date().toISOString(),
        p.updatedAt || new Date().toISOString(),
      );
    }

    // 2. Migrate Sales and Items
    for (const s of sales) {
      insertSaleStmt.run(
        s.id,
        s.invoiceNumber,
        s.dateTime || new Date().toISOString(),
        s.customerId || null,
        s.customerName || "Walk-in Customer",
        s.customerPhone || null,
        Math.round(s.subtotal || 0),
        Math.round(s.discountAmount || 0),
        s.taxPercent || 0,
        Math.round(s.taxAmount || 0),
        Math.round(s.totalAmount || 0),
        Math.round(s.receivedAmount || s.totalAmount || 0),
        Math.round(s.changeAmount || 0),
        s.paymentMode || "Cash",
        s.paymentStatus || "Paid",
        s.status || "Completed",
        Math.round(s.totalProfit || 0),
        s.cashierName || "Cashier",
        s.notes || null,
        s.merchantUpiId || null,
        s.paymentNote || null,
        s.edcApprovalCode || null,
        s.edcRrn || null,
        s.edcCardNo || null,
        s.edcTerminalId || null,
        s.edcBatchNumber || null,
        s.edcBank || null,
        s.erpSyncStatus || "pending",
        s.erpSyncError || null,
        new Date().toISOString(),
      );

      if (Array.isArray(s.items)) {
        for (let idx = 0; idx < s.items.length; idx++) {
          const item = s.items[idx];
          const qty = Number(item.quantity);
          const validatedQty = Math.round(qty * 1000) / 1000;

          let itemId = item.id;
          if (!itemId || /^SI-\d+$/i.test(itemId)) {
            itemId = `${s.id}-ITEM-${idx + 1}-${Math.random().toString(36).slice(2, 7)}`;
          } else {
            const existing = db
              .prepare("SELECT id FROM sale_items WHERE id = ?")
              .get(itemId);
            if (existing) {
              itemId = `${s.id}-${itemId}-${Math.random().toString(36).slice(2, 7)}`;
            }
          }

          insertItemStmt.run(
            itemId,
            s.id,
            item.productId,
            item.productName,
            item.barcode || "",
            validatedQty,
            Math.round(item.unitPurchasePrice || 0),
            Math.round(item.unitSellingPrice || 0),
            Math.round(item.totalPrice || 0),
            item.variantName || null,
          );
        }
      }
    }

    // 3. Migrate Outbox
    for (const o of outbox) {
      insertOutboxStmt.run(
        o.id,
        o.saleId,
        o.trxCode,
        o.idempotencyKey,
        typeof o.payload === "string" ? o.payload : JSON.stringify(o.payload),
        o.status || "PENDING",
        o.attemptCount || 0,
        o.nextRetryAt || null,
        o.createdAt || new Date().toISOString(),
        o.syncedAt || null,
        o.lastError || null,
        o.serverReference || null,
      );
    }

    // Comprehensive Verification Checks inside the transaction
    const expectedRevenue = sales.reduce(
      (sum, s) => sum + Math.round(s.totalAmount || 0),
      0,
    );
    const postSalesCount = db
      .prepare("SELECT count(*) as count FROM sales")
      .get().count;
    const postItemsCount = db
      .prepare("SELECT count(*) as count FROM sale_items")
      .get().count;
    const postOutboxCount = db
      .prepare("SELECT count(*) as count FROM transaction_outbox")
      .get().count;
    const actualRevenue =
      db.prepare("SELECT sum(total_idr) as total FROM sales").get().total || 0;

    if (postSalesCount !== sales.length) {
      throw new Error(
        `MIGRATION_VERIFICATION_FAILED: Expected ${sales.length} sales, found ${postSalesCount}`,
      );
    }
    if (postItemsCount !== totalItemsExpected) {
      throw new Error(
        `MIGRATION_VERIFICATION_FAILED: Expected ${totalItemsExpected} sale items, found ${postItemsCount}`,
      );
    }
    if (postOutboxCount !== outbox.length) {
      throw new Error(
        `MIGRATION_VERIFICATION_FAILED: Expected ${outbox.length} outbox items, found ${postOutboxCount}`,
      );
    }
    if (actualRevenue !== expectedRevenue) {
      throw new Error(
        `MIGRATION_VERIFICATION_FAILED: Revenue checksum mismatch (expected ${expectedRevenue}, found ${actualRevenue})`,
      );
    }

    db.exec("COMMIT");
    return {
      success: true,
      salesCount: postSalesCount,
      itemsCount: postItemsCount,
      outboxCount: postOutboxCount,
      productsCount: products.length,
      totalRevenueIdr: actualRevenue,
    };
  } catch (err) {
    db.exec("ROLLBACK");
    return {
      success: false,
      error: err.message,
    };
  }
}
