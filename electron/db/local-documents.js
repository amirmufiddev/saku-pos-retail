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