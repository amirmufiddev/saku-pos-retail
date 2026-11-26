import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readLegacyBusinessDocuments } from "../src/db/localDocumentAdapter.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDatabase, initDatabase } from "../electron/db/database.js";
import {
  importBusinessSnapshotOnce,
  kvGet,
  handleLocalDoc,
} from "../electron/db/local-documents.js";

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
    assert.equal(
      Object.prototype.hasOwnProperty.call(docs, "eal_erp_token"),
      false,
    );
    assert.deepEqual(docs.eal_pos_session_employee, { id: "EMP-1" });
  });
});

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