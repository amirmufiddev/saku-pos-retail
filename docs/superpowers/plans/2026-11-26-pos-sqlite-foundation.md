# Fondasi SQLite POS Lokal — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Memindahkan penyimpanan `sqliteStorage` dari `localStorage` ke file SQLite sungguhan, tanpa mengubah cara layar memanggil `sqliteDB`.

**Architecture:** Migrasi versi 4 menambah tabel bisnis dan tabel dokumen JSON. Proses utama Electron serta plugin Vite development membuka file lewat `node:sqlite`. Renderer tetap sinkron: Electron memakai `ipcRenderer.sendSync`, browser dev memakai `XMLHttpRequest` sinkron ke `POST /__pos-dev/db`. `loadData` dan `persistData` membaca serta menulis file itu. Satu kali, dokumen bisnis di `localStorage` disalin dengan `INSERT OR IGNORE` supaya baris SQLite yang sudah ada tidak ditimpa.

**Tech Stack:** Node `node:sqlite` (`DatabaseSync`), Electron IPC `sendSync`, Vite dev plugin, `tsx --test`.

## Global Constraints

- Mesin penyimpanan produksi adalah `node:sqlite` pada `userData/App_mart_pos.sqlite`. Jangan menambah `better-sqlite3`.
- `bun run dev` menulis `data/pos.dev.sqlite`. Plugin Vite ini tidak ikut build produksi.
- Renderer memilih IPC atau `POST /__pos-dev/db` di dalam adapter, bukan di komponen UI.
- Salin sekali: produk, penjualan beserta item, karyawan, outlet/cabang, promo, metode bayar, dan sesi kasir. Jangan salin antrian sync atau token SSO.
- Baris yang sudah ada di SQLite tidak ditimpa pada salinan pertama.
- Setelah salinan selesai, tulis `app_meta.localstorage_migrated_at`.
- Uang integer Rupiah.
- Jangan tulis `transaction_outbox` baru dan jangan menghapus tabel itu.
- `sales.erp_sync_status` untuk penjualan yang disalin diisi `local` hanya bila nilai lamanya kosong. Jangan mengubah status penjualan yang sudah ada.
- Jika `payment_methods` kosong, isi Tunai, QRIS, Kartu, Kredit, dan UPI.
- PIN karyawan tetap 4 digit. Irisan ini tidak mengubah layar login.
- `vite preview` tanpa Electron bukan runtime kasir. Tanpa IPC dan di luar `import.meta.env.DEV`, adapter boleh `null` dan `localStorage` tetap dipakai supaya tes Node yang sudah ada tidak pecah.

Rencana ini hanya irisan 1 dari spec `docs/superpowers/specs/2026-11-26-pos-offline-sqlite-design.md`. Login, kasir, impor, laporan, dan penghapusan API adalah rencana terpisah.

---

### Task 1: Migrasi skema versi 4

**Files:**
- Modify: `electron/db/database.js` (fungsi `runMigrations` dan konstanta `SCHEMA_VERSION`)
- Test: `tests/local-sqlite-foundation.test.ts`

**Interfaces:**
- Consumes: `initDatabase(dbPath)` dan `closeDatabase()` dari `electron/db/database.js`
- Produces: tabel `outlets`, `employees`, `payment_methods`, `promotions`, `cash_shifts`, `cash_movements`, `sale_returns`, `sale_return_items`, `app_session`, `app_meta`, `kv_documents`. Kolom baru `products.retail_final_price_idr`, `products.tax_percent`, `products.min_stock_level`, `products.branch_id`, `sales.cashier_id`, `sales.shift_id`, `sales.promotion_id`, `sales.branch_id`. Lima baris `payment_methods`.

- [ ] **Step 1: Write the failing test**

Buat `tests/local-sqlite-foundation.test.ts`:

```ts
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDatabase, initDatabase } from "../electron/db/database.js";

function tempDbPath(): string {
  return path.join(
    os.tmpdir(),
    `pos-foundation-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`,
  );
}

describe("schema v4", () => {
  let dbPath = "";

  afterEach(() => {
    closeDatabase();
    if (dbPath) {
      for (const suffix of ["", "-wal", "-shm"]) {
        fs.rmSync(dbPath + suffix, { force: true });
      }
    }
  });

  it("creates business tables and seeds five payment methods", () => {
    dbPath = tempDbPath();
    const db = initDatabase(dbPath);
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all()
      .map((row: { name: string }) => row.name);

    for (const name of [
      "outlets",
      "employees",
      "payment_methods",
      "promotions",
      "cash_shifts",
      "cash_movements",
      "sale_returns",
      "sale_return_items",
      "app_session",
      "app_meta",
      "kv_documents",
    ]) {
      assert.ok(tables.includes(name), `missing table ${name}`);
    }

    const methods = db
      .prepare("SELECT code FROM payment_methods ORDER BY code")
      .all()
      .map((row: { code: string }) => row.code);
    assert.deepEqual(methods, ["card", "cash", "credit", "qris", "upi"]);

    const productCols = db
      .prepare("PRAGMA table_info(products)")
      .all()
      .map((col: { name: string }) => col.name);
    assert.ok(productCols.includes("branch_id"));
    assert.ok(productCols.includes("retail_final_price_idr"));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bunx tsx --test tests/local-sqlite-foundation.test.ts`

Expected: FAIL karena tabel `outlets` belum ada.

- [ ] **Step 3: Write minimal implementation**

Di `electron/db/database.js`, ubah `export const SCHEMA_VERSION = 2;` menjadi `export const SCHEMA_VERSION = 4;`.

Di akhir `runMigrations`, sebelum `ensureOutboxColumns(db);`, tambahkan:

```js
  if (!appliedVersions.has(4)) {
    applyMigrationV4(db);
    appliedVersions.add(4);
  }
```

Tambahkan fungsi ini di atas `applyMigrationV3`:

```js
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bunx tsx --test tests/local-sqlite-foundation.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add electron/db/database.js tests/local-sqlite-foundation.test.ts
git commit -m "feat: add SQLite schema v4 for offline POS tables"
```

---

### Task 2: Salin dokumen bisnis sekali tanpa menimpa baris yang ada

**Files:**
- Create: `electron/db/local-documents.js`
- Modify: `tests/local-sqlite-foundation.test.ts`
- Test: `tests/local-sqlite-foundation.test.ts`

**Interfaces:**
- Consumes: database yang sudah lewat `initDatabase`
- Produces:
  - `SKIP_DOCUMENT_KEYS` = `["grocery_pos_transaction_outbox_v1", "grocery_pos_product_sync_meta_v1"]`
  - `importBusinessSnapshotOnce(db, documents) -> { migrated: boolean }`
  - `kvGet(db, key) -> string | null`
  - `kvSet(db, key, json) -> void`
  - `handleLocalDoc(db, payload) -> { ok: true, value?: string | null, migrated?: boolean } | { ok: false, error: string }`

`documents` adalah objek. Kunci `grocery_pos_*` nilainya array atau objek JSON. Kunci `eal_pos_session_employee` nilainya objek karyawan atau `null`.

- [ ] **Step 1: Write the failing test**

Tambahkan impor berikut di bagian impor yang sudah ada di `tests/local-sqlite-foundation.test.ts`, lalu tambahkan `describe` di bawah tes skema:

```ts
import {
  importBusinessSnapshotOnce,
  kvGet,
  handleLocalDoc,
} from "../electron/db/local-documents.js";

describe("importBusinessSnapshotOnce", () => {
  let dbPath = "";

  afterEach(() => {
    closeDatabase();
    if (dbPath) {
      for (const suffix of ["", "-wal", "-shm"]) {
        fs.rmSync(dbPath + suffix, { force: true });
      }
    }
  });

  it("copies products and employees once and does not overwrite a second time", () => {
    dbPath = tempDbPath();
    const db = initDatabase(dbPath);
    db.prepare(
      `INSERT INTO products (
        id, name, barcode, category, purchase_price_idr, selling_price_idr,
        quantity, unit, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      "P-EXISTING",
      "Sudah ada",
      "111",
      "Umum",
      1000,
      2000,
      9,
      "pcs",
      "2026-11-26T00:00:00.000Z",
      "2026-11-26T00:00:00.000Z",
    );

    const documents = {
      grocery_pos_products_v2: [
        {
          id: "P-EXISTING",
          name: "Jangan timpa",
          barcode: "111",
          category: "Umum",
          purchasePrice: 1,
          sellingPrice: 2,
          quantity: 1,
          unit: "pcs",
          createdAt: "2026-11-26T00:00:00.000Z",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
        {
          id: "P-NEW",
          name: "Baru",
          barcode: "222",
          category: "Umum",
          purchasePrice: 500,
          sellingPrice: 1500,
          retailFinalPrice: 1665,
          taxPercent: 11,
          quantity: 4,
          unit: "pcs",
          branchId: "BRANCH-01",
          createdAt: "2026-11-26T00:00:00.000Z",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
      ],
      grocery_pos_employees_v1: [
        {
          id: "EMP-1",
          name: "Kasir",
          phone: "0800",
          address: "Toko",
          role: "Cashier",
          pin: "1122",
          status: "Active",
          branchId: "BRANCH-01",
          joiningDate: "2026-01-01",
        },
      ],
      grocery_pos_branches_v1: [
        {
          id: "BRANCH-01",
          name: "Utama",
          code: "UTM",
          address: "Jalan 1",
          phone: "021",
          isPrimary: true,
        },
      ],
      grocery_pos_transaction_outbox_v1: [{ id: "OUT-1" }],
      eal_pos_session_employee: { id: "EMP-1" },
    };

    const first = importBusinessSnapshotOnce(db, documents);
    assert.equal(first.migrated, true);

    const existing = db
      .prepare("SELECT name, quantity FROM products WHERE id = ?")
      .get("P-EXISTING") as { name: string; quantity: number };
    assert.equal(existing.name, "Sudah ada");
    assert.equal(existing.quantity, 9);

    const created = db
      .prepare("SELECT name, retail_final_price_idr FROM products WHERE id = ?")
      .get("P-NEW") as { name: string; retail_final_price_idr: number };
    assert.equal(created.name, "Baru");
    assert.equal(created.retail_final_price_idr, 1665);

    const employee = db
      .prepare("SELECT pin FROM employees WHERE id = ?")
      .get("EMP-1") as { pin: string };
    assert.equal(employee.pin, "1122");

    const outlet = db
      .prepare("SELECT code, is_primary FROM outlets WHERE id = ?")
      .get("BRANCH-01") as { code: string; is_primary: number };
    assert.equal(outlet.code, "UTM");
    assert.equal(outlet.is_primary, 1);

    const session = db
      .prepare("SELECT employee_id FROM app_session WHERE id = 1")
      .get() as { employee_id: string };
    assert.equal(session.employee_id, "EMP-1");

    assert.equal(kvGet(db, "grocery_pos_transaction_outbox_v1"), null);
    assert.ok(kvGet(db, "grocery_pos_products_v2")?.includes("P-NEW"));

    const second = importBusinessSnapshotOnce(db, {
      grocery_pos_products_v2: [],
    });
    assert.equal(second.migrated, false);
    assert.equal(
      (
        db.prepare("SELECT COUNT(*) AS n FROM products").get() as { n: number }
      ).n,
      2,
    );
  });

  it("rejects an unknown local-doc operation", () => {
    dbPath = tempDbPath();
    const db = initDatabase(dbPath);
    const result = handleLocalDoc(db, { op: "drop" });
    assert.equal(result.ok, false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bunx tsx --test tests/local-sqlite-foundation.test.ts`

Expected: FAIL dengan kesalahan modul `electron/db/local-documents.js` tidak ditemukan.

- [ ] **Step 3: Write minimal implementation**

Buat `electron/db/local-documents.js`:

```js
export const SKIP_DOCUMENT_KEYS = [
  "grocery_pos_transaction_outbox_v1",
  "grocery_pos_product_sync_meta_v1",
];

const META_MIGRATED_AT = "localstorage_migrated_at";

function rupiah(value) {
  const n = Math.round(Number(value) || 0);
  return Number.isFinite(n) ? n : 0;
}

export function kvGet(db, key) {
  const row = db.prepare("SELECT json FROM kv_documents WHERE key = ?").get(key);
  return row ? row.json : null;
}

export function kvSet(db, key, json) {
  db.prepare(
    `INSERT INTO kv_documents (key, json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
  ).run(key, json, new Date().toISOString());
}

function metaGet(db, key) {
  const row = db.prepare("SELECT value FROM app_meta WHERE key = ?").get(key);
  return row ? row.value : null;
}

function metaSet(db, key, value) {
  db.prepare(
    `INSERT INTO app_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

function mirrorOutlets(db, branches) {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO outlets (id, name, code, address, phone, is_primary)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const branch of branches || []) {
    if (!branch?.id) continue;
    stmt.run(
      String(branch.id),
      String(branch.name || "Outlet"),
      String(branch.code || branch.id),
      String(branch.address || ""),
      String(branch.phone || ""),
      branch.isPrimary ? 1 : 0,
    );
  }
}

function mirrorEmployees(db, employees) {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO employees (
      id, name, phone, address, role, pin, status, branch_id, nik, jabatan, joining_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const employee of employees || []) {
    if (!employee?.id || !employee?.pin) continue;
    stmt.run(
      String(employee.id),
      String(employee.name || "Karyawan"),
      String(employee.phone || ""),
      String(employee.address || ""),
      String(employee.role || "Cashier"),
      String(employee.pin),
      String(employee.status || "Active"),
      employee.branchId ? String(employee.branchId) : null,
      employee.nik ? String(employee.nik) : null,
      employee.jabatan ? String(employee.jabatan) : null,
      String(employee.joiningDate || "2026-01-01"),
    );
  }
}

function mirrorProducts(db, products) {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO products (
      id, erp_product_id, name, barcode, sku, category,
      purchase_price_idr, selling_price_idr, retail_final_price_idr, tax_percent,
      quantity, unit, shelf_location, supplier_name, expiry_date, mfg_date,
      batch_number, is_active, branch_id, min_stock_level, created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )`,
  );
  for (const product of products || []) {
    if (!product?.id) continue;
    stmt.run(
      String(product.id),
      product.erpProductId ? String(product.erpProductId) : null,
      String(product.name || "Produk"),
      String(product.barcode || product.sku || product.id),
      product.sku ? String(product.sku) : null,
      String(product.category || "Umum"),
      rupiah(product.purchasePrice),
      rupiah(product.sellingPrice),
      product.retailFinalPrice == null ? null : rupiah(product.retailFinalPrice),
      product.taxPercent == null ? null : Number(product.taxPercent),
      Math.round(Number(product.quantity) || 0),
      String(product.unit || "pcs"),
      product.shelfLocation ? String(product.shelfLocation) : null,
      product.supplierName ? String(product.supplierName) : null,
      product.expiryDate ? String(product.expiryDate) : null,
      product.mfgDate ? String(product.mfgDate) : null,
      product.batchNumber ? String(product.batchNumber) : null,
      product.isActive === false ? 0 : 1,
      product.branchId ? String(product.branchId) : null,
      product.minStockLevel == null ? null : Math.round(Number(product.minStockLevel)),
      String(product.createdAt || new Date().toISOString()),
      String(product.updatedAt || new Date().toISOString()),
    );
  }
}

function mirrorSales(db, sales) {
  const saleStmt = db.prepare(
    `INSERT OR IGNORE INTO sales (
      id, invoice_number, date_time, customer_id, customer_name, customer_phone,
      subtotal_idr, discount_idr, tax_percent, tax_idr, total_idr, received_idr, change_idr,
      payment_mode, payment_status, status, total_profit_idr, cashier_name, notes,
      merchant_upi_id, payment_note, edc_approval_code, edc_rrn, edc_card_no,
      edc_terminal_id, edc_batch_number, edc_bank, erp_sync_status, erp_sync_error, created_at,
      cashier_id, shift_id, promotion_id, branch_id
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?
    )`,
  );
  const itemStmt = db.prepare(
    `INSERT OR IGNORE INTO sale_items (
      id, sale_id, product_id, product_name, barcode, quantity,
      unit_purchase_price_idr, unit_selling_price_idr, total_price_idr, variant_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const sale of sales || []) {
    if (!sale?.id || !sale?.invoiceNumber) continue;
    saleStmt.run(
      String(sale.id),
      String(sale.invoiceNumber),
      String(sale.dateTime || new Date().toISOString()),
      sale.customerId ? String(sale.customerId) : null,
      String(sale.customerName || "Pelanggan"),
      sale.customerPhone ? String(sale.customerPhone) : null,
      rupiah(sale.subtotal),
      rupiah(sale.discountAmount),
      Number(sale.taxPercent) || 0,
      rupiah(sale.taxAmount),
      rupiah(sale.totalAmount),
      rupiah(sale.receivedAmount),
      rupiah(sale.changeAmount),
      String(sale.paymentMode || "Cash"),
      String(sale.paymentStatus || "Paid"),
      String(sale.status || "Completed"),
      rupiah(sale.totalProfit),
      sale.cashierName ? String(sale.cashierName) : null,
      sale.notes ? String(sale.notes) : null,
      sale.merchantUpiId ? String(sale.merchantUpiId) : null,
      sale.paymentNote ? String(sale.paymentNote) : null,
      sale.edcApprovalCode ? String(sale.edcApprovalCode) : null,
      sale.edcRrn ? String(sale.edcRrn) : null,
      sale.edcCardNo ? String(sale.edcCardNo) : null,
      sale.edcTerminalId ? String(sale.edcTerminalId) : null,
      sale.edcBatchNumber ? String(sale.edcBatchNumber) : null,
      sale.edcBank ? String(sale.edcBank) : null,
      sale.erpSyncStatus ? String(sale.erpSyncStatus) : "local",
      sale.erpSyncError ? String(sale.erpSyncError) : null,
      String(sale.dateTime || new Date().toISOString()),
      sale.cashierId ? String(sale.cashierId) : null,
      sale.shiftId ? String(sale.shiftId) : null,
      sale.promotionId ? String(sale.promotionId) : null,
      sale.branchId ? String(sale.branchId) : null,
    );
    for (const item of sale.items || []) {
      if (!item?.id) continue;
      itemStmt.run(
        String(item.id),
        String(sale.id),
        String(item.productId || ""),
        String(item.productName || ""),
        String(item.barcode || ""),
        Number(item.quantity) || 0,
        rupiah(item.unitPurchasePrice),
        rupiah(item.unitSellingPrice),
        rupiah(item.totalPrice),
        item.variantName ? String(item.variantName) : null,
      );
    }
  }
}

function mirrorSession(db, employee) {
  if (!employee?.id) return;
  db.prepare(
    `UPDATE app_session SET employee_id = ?, unlocked_at = ?
     WHERE id = 1 AND employee_id IS NULL`,
  ).run(String(employee.id), new Date().toISOString());
}

export function importBusinessSnapshotOnce(db, documents) {
  if (metaGet(db, META_MIGRATED_AT)) {
    return { migrated: false };
  }
  const payload = documents && typeof documents === "object" ? documents : {};
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [key, value] of Object.entries(payload)) {
      if (SKIP_DOCUMENT_KEYS.includes(key)) continue;
      if (key === "eal_pos_session_employee") continue;
      kvSet(db, key, JSON.stringify(value ?? null));
    }
    mirrorOutlets(db, payload.grocery_pos_branches_v1);
    mirrorEmployees(db, payload.grocery_pos_employees_v1);
    mirrorProducts(db, payload.grocery_pos_products_v2);
    mirrorSales(db, payload.grocery_pos_sales_v2);
    mirrorSession(db, payload.eal_pos_session_employee);
    metaSet(db, META_MIGRATED_AT, new Date().toISOString());
    db.exec("COMMIT");
    return { migrated: true };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function handleLocalDoc(db, payload) {
  try {
    const op = payload?.op;
    if (op === "get") {
      return { ok: true, value: kvGet(db, String(payload.key || "")) };
    }
    if (op === "set") {
      kvSet(db, String(payload.key || ""), String(payload.json ?? "null"));
      return { ok: true };
    }
    if (op === "migrate") {
      const result = importBusinessSnapshotOnce(db, payload.documents || {});
      return { ok: true, migrated: result.migrated };
    }
    return { ok: false, error: `UNKNOWN_LOCAL_DOC_OP: ${String(op)}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bunx tsx --test tests/local-sqlite-foundation.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add electron/db/local-documents.js tests/local-sqlite-foundation.test.ts
git commit -m "feat: import local POS documents into SQLite once"
```

---

### Task 3: IPC Electron dan endpoint dev

**Files:**
- Modify: `electron/main.js` (setelah inisialisasi database, sekitar pemanggilan `initDatabase`)
- Modify: `electron/preload.js` (objek `electronAPI` dan `electron`)
- Modify: `vite.config.ts`
- Modify: `.gitignore`
- Test: `tests/local-sqlite-foundation.test.ts` (handler sudah ditutup Task 2; task ini dicek manual)

**Interfaces:**
- Consumes: `handleLocalDoc(db, payload)` dan `getDatabase()` dari `electron/db/database.js`
- Produces:
  - kanal sinkron `db:local-doc`
  - `window.electronAPI.localDb.call(payload)` dan `window.electron.localDb.call(payload)`
  - `POST /__pos-dev/db` hanya saat `bun run dev`
  - file `data/pos.dev.sqlite` diabaikan git

- [ ] **Step 1: Write the failing test**

Tes kanal IPC tidak dijalankan di `tsx` karena butuh Electron. Tes fondasi tetap yang di Task 2. Untuk endpoint dev, tambahkan tes Node yang mengimpor plugin tidak praktis. Verifikasi task ini adalah perintah di Step 4.

Jangan menambah tes palsu. Lanjut ke implementasi.

- [ ] **Step 2: Wire Electron**

Di `electron/main.js`, impor:

```js
import { handleLocalDoc } from "./db/local-documents.js";
```

Setelah `dbManager.initDatabase(dbPath)` berhasil, daftarkan:

```js
ipcMain.on("db:local-doc", (event, payload) => {
  try {
    event.returnValue = handleLocalDoc(dbManager.getDatabase(), payload);
  } catch (err) {
    event.returnValue = {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});
```

Di kedua objek `contextBridge` pada `electron/preload.js`, tambahkan:

```js
localDb: {
  call: (payload) => ipcRenderer.sendSync("db:local-doc", payload),
},
```

- [ ] **Step 3: Wire Vite dev plugin**

Di `vite.config.ts`, impor `handleLocalDoc` dan `initDatabase`:

```ts
import { initDatabase } from './electron/db/database.js';
import { handleLocalDoc } from './electron/db/local-documents.js';
```

Tambahkan plugin ini ke array `plugins` hanya bila `envMode !== 'production'` tidak cukup, karena `vite build --mode development` juga memuat config. Pasang plugin hanya ketika `command === 'serve'`.

Ubah tanda tangan config menjadi `defineConfig(({ mode, command }) => {` dan susun plugins:

```ts
function posDevDbPlugin() {
  const dbPath = path.resolve(__dirname, 'data/pos.dev.sqlite');
  let db: ReturnType<typeof initDatabase> | null = null;
  return {
    name: 'pos-dev-sqlite',
    apply: 'serve' as const,
    configureServer(server) {
      server.middlewares.use('/__pos-dev/db', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('method');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        req.on('end', () => {
          try {
            if (!db) db = initDatabase(dbPath);
            const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
            const result = handleLocalDoc(db, payload);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(result));
          } catch (err) {
            res.statusCode = 500;
            res.end(err instanceof Error ? err.message : String(err));
          }
        });
      });
    },
  };
}
```

`plugins: [react(), tailwindcss(), ...(command === 'serve' ? [posDevDbPlugin()] : [])]`

Tambahkan di `.gitignore`:

```
data/*.sqlite
data/*.sqlite-wal
data/*.sqlite-shm
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bunx tsx --test tests/local-sqlite-foundation.test.ts`

Expected: PASS.

Lalu jalankan `bun run dev` dan, dari terminal lain:

```bash
curl -s -X POST http://localhost:3000/__pos-dev/db \
  -H 'Content-Type: application/json' \
  -d '{"op":"get","key":"grocery_pos_products_v2"}'
```

Expected: JSON `{"ok":true,"value":null}` bila belum ada dokumen. Port bisa 3001 bila 3000 sedang terpakai. File `data/pos.dev.sqlite` terbentuk.

- [ ] **Step 5: Commit**

```bash
git add electron/main.js electron/preload.js vite.config.ts .gitignore
git commit -m "feat: expose the local SQLite file to Electron and Vite dev"
```

---

### Task 4: Arahkan sqliteStorage ke file SQLite

**Files:**
- Create: `src/db/localDocumentAdapter.ts`
- Modify: `src/db/sqliteStorage.ts` (`loadData`, `persistData`, awal `constructor`, dan field adapter)
- Test: `tests/local-sqlite-foundation.test.ts`

**Interfaces:**
- Consumes: `window.electronAPI.localDb.call(payload)` atau `POST /__pos-dev/db` dengan payload Task 2
- Produces: `installLocalDocumentAdapter(): LocalDocumentAdapter | null`

```ts
export interface LocalDocumentAdapter {
  get(key: string): string | null;
  set(key: string, json: string): void;
  migrateOnce(documents: Record<string, unknown>): { migrated: boolean };
}
```

- [ ] **Step 1: Write the failing test**

Tes adapter browser membutuhkan `window` dan XHR. Jangan mengimpor `sqliteDB` di tes ini karena konstruktornya akan mencoba endpoint. Tambahkan tes murni untuk pembaca legacy:

Di `src/db/localDocumentAdapter.ts` ekspor juga `readLegacyBusinessDocuments(storage)` supaya bisa dites tanpa UI. Tes:

```ts
import { readLegacyBusinessDocuments } from "../src/db/localDocumentAdapter.ts";

describe("readLegacyBusinessDocuments", () => {
  it("reads business keys and drops the sync outbox", () => {
    const storage = new Map<string, string>();
    storage.set("grocery_pos_products_v2", JSON.stringify([{ id: "P-1" }]));
    storage.set(
      "grocery_pos_transaction_outbox_v1",
      JSON.stringify([{ id: "OUT-1" }]),
    );
    storage.set("eal_erp_token", "secret");
    storage.set("eal_pos_session_employee", JSON.stringify({ id: "EMP-1" }));

    const docs = readLegacyBusinessDocuments({
      getItem(key: string) {
        return storage.get(key) ?? null;
      },
    });

    assert.deepEqual(docs.grocery_pos_products_v2, [{ id: "P-1" }]);
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        docs,
        "grocery_pos_transaction_outbox_v1",
      ),
      false,
    );
    assert.equal(Object.prototype.hasOwnProperty.call(docs, "eal_erp_token"), false);
    assert.deepEqual(docs.eal_pos_session_employee, { id: "EMP-1" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bunx tsx --test tests/local-sqlite-foundation.test.ts`

Expected: FAIL karena `readLegacyBusinessDocuments` belum ada.

- [ ] **Step 3: Write minimal implementation**

Buat `src/db/localDocumentAdapter.ts`:

```ts
export interface LocalDocumentAdapter {
  get(key: string): string | null;
  set(key: string, json: string): void;
  migrateOnce(documents: Record<string, unknown>): { migrated: boolean };
}

export const LEGACY_DOCUMENT_KEYS = [
  "grocery_pos_edc_configs_v1",
  "grocery_pos_settings_v1",
  "grocery_pos_products_v2",
  "grocery_pos_sales_v2",
  "grocery_pos_stock_logs_v1",
  "grocery_pos_customers_v1",
  "grocery_pos_suppliers_v1",
  "grocery_pos_purchase_orders_v1",
  "grocery_pos_expenses_v1",
  "grocery_pos_employees_v1",
  "grocery_pos_attendance_v1",
  "grocery_pos_held_bills_v1",
  "grocery_pos_returns_v1",
  "grocery_pos_audit_logs_v1",
  "grocery_pos_branches_v1",
  "grocery_pos_cash_shifts_v1",
  "grocery_pos_cash_txns_v1",
  "grocery_pos_price_history_v1",
  "grocery_pos_categories_v2",
  "grocery_pos_customer_ledgers_v1",
  "grocery_pos_recycle_bin_v1",
  "grocery_pos_updates_v1",
] as const;

const SESSION_KEY = "eal_pos_session_employee";

type KeyValueStore = {
  getItem(key: string): string | null;
};

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readLegacyBusinessDocuments(
  storage: KeyValueStore,
): Record<string, unknown> {
  const documents: Record<string, unknown> = {};
  for (const key of LEGACY_DOCUMENT_KEYS) {
    const raw = storage.getItem(key);
    if (raw == null) continue;
    documents[key] = parseJson(raw);
  }
  const sessionRaw = storage.getItem(SESSION_KEY);
  if (sessionRaw != null) {
    documents[SESSION_KEY] = parseJson(sessionRaw);
  }
  return documents;
}

type LocalDocResult = {
  ok: boolean;
  value?: string | null;
  migrated?: boolean;
  error?: string;
};

function assertOk(result: LocalDocResult): LocalDocResult {
  if (!result?.ok) {
    throw new Error(result?.error || "LOCAL_DB_FAILED");
  }
  return result;
}

function createElectronAdapter(call: (payload: unknown) => LocalDocResult): LocalDocumentAdapter {
  return {
    get(key) {
      return assertOk(call({ op: "get", key })).value ?? null;
    },
    set(key, json) {
      assertOk(call({ op: "set", key, json }));
    },
    migrateOnce(documents) {
      const result = assertOk(call({ op: "migrate", documents }));
      return { migrated: Boolean(result.migrated) };
    },
  };
}

function createDevHttpAdapter(): LocalDocumentAdapter {
  const call = (payload: unknown): LocalDocResult => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/__pos-dev/db", false);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.send(JSON.stringify(payload));
    if (xhr.status < 200 || xhr.status >= 300) {
      throw new Error(`LOCAL_DB_DEV_FAILED: ${xhr.status}`);
    }
    return JSON.parse(xhr.responseText) as LocalDocResult;
  };
  return createElectronAdapter(call);
}

export function installLocalDocumentAdapter(): LocalDocumentAdapter | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & {
    electronAPI?: { localDb?: { call?: (payload: unknown) => LocalDocResult } };
    electron?: { localDb?: { call?: (payload: unknown) => LocalDocResult } };
  };
  const call = win.electronAPI?.localDb?.call || win.electron?.localDb?.call;
  if (call) return createElectronAdapter(call);
  if (import.meta.env.DEV) return createDevHttpAdapter();
  return null;
}
```

Di `sqliteStorage.ts`:

- impor `installLocalDocumentAdapter`, `readLegacyBusinessDocuments`, dan tipe `LocalDocumentAdapter`
- tambahkan field `private documentAdapter: LocalDocumentAdapter | null = null;`
- baris pertama `constructor`, sebelum `loadData` mana pun:

```ts
this.documentAdapter = installLocalDocumentAdapter();
if (this.documentAdapter) {
  const storage = this.safeGetLocalStorage();
  if (storage) {
    this.documentAdapter.migrateOnce(readLegacyBusinessDocuments(storage));
  }
}
```

Ganti isi `loadData` menjadi:

```ts
private loadData<T>(key: string, defaultValue: T): T {
  if (this.documentAdapter && key !== STORAGE_KEYS.TRANSACTION_OUTBOX && key !== STORAGE_KEYS.PRODUCT_SYNC_META) {
    const raw = this.documentAdapter.get(key);
    if (raw == null) return defaultValue;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return defaultValue;
    }
  }
  const storage = this.safeGetLocalStorage();
  if (!storage) return defaultValue;
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      try {
        storage.setItem(key, JSON.stringify(defaultValue));
      } catch {}
      return defaultValue;
    }
    return JSON.parse(raw);
  } catch {
    return defaultValue;
  }
}
```

Ganti isi `persistData` menjadi:

```ts
private persistData(key: string, data: unknown): void {
  const json = JSON.stringify(data);
  if (
    this.documentAdapter &&
    key !== STORAGE_KEYS.TRANSACTION_OUTBOX &&
    key !== STORAGE_KEYS.PRODUCT_SYNC_META
  ) {
    this.documentAdapter.set(key, json);
    return;
  }
  const storage = this.safeGetLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(key, json);
  } catch (e) {
    console.error(`Failed to persist data for key ${key}:`, e);
    throw e;
  }
}
```

Antrian sync dan meta sync tetap di `localStorage`. Dokumen bisnis tidak lagi ditulis ke `localStorage` bila adapter ada.

- [ ] **Step 4: Run test to verify it passes**

Run: `bunx tsx --test tests/local-sqlite-foundation.test.ts`

Expected: PASS.

Run: `bunx tsc --noEmit --pretty false`

Expected: tidak ada error baru di `src/db/localDocumentAdapter.ts` atau `src/db/sqliteStorage.ts`. Error lama di `sqliteStorage.ts` baris 8784 dan `tests/receipt-dpp-tax.test.ts` boleh tetap ada. Jangan memperbaikinya di irisan ini.

- [ ] **Step 5: Commit**

```bash
git add src/db/localDocumentAdapter.ts src/db/sqliteStorage.ts tests/local-sqlite-foundation.test.ts
git commit -m "feat: persist POS business data in the SQLite file"
```

---

## Rencana berikutnya

Jangan dikerjakan di berkas ini:

1. `2026-11-26-pos-local-auth.md` — PIN 4 digit, hapus SSO, shift lokal
2. `2026-11-26-pos-local-checkout.md` — penjualan atomik, lima metode bayar, hapus wristband
3. `2026-11-26-pos-master-import.md` — impor JSON/CSV semua-atau-tidak
4. `2026-11-26-pos-local-reports.md` — riwayat, retur sebagian, laporan, dasbor
5. `2026-11-26-pos-remove-remote.md` — hapus layanan SSO/ERP dan berhenti membaca URL remote

## Self-review

- Spec irisan 1 tercakup Task 1–4: skema, salinan sekali, IPC, endpoint dev, dan pengalihan `sqliteStorage`.
- Outbox tidak disalin dan tidak dihapus.
- Penjualan dan produk yang sudah ada tidak ditimpa pada salinan pertama.
- Lima metode bayar di-seed.
- Login, kasir, impor, laporan, dan penghapusan API sengaja tidak ada di rencana ini.
