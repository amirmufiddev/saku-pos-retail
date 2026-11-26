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