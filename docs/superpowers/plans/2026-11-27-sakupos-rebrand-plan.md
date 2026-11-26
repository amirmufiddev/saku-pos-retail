# SakuPOS - Retail Rebrand & Product Showcase Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebrand the entire application to **SakuPOS - Retail** (removing all **EIGER**, **EAL**, and **Nature** branding plus interim **Retail POS** copy), generate updated logo/icon assets, capture ≥5 real screenshots, and deliver a complete 7-section product description and detail document targeting **UMKM, Minimarket**.

**Architecture:** Option A (Hybrid Rebrand) keeps internal `VITE_EAL_*` env variable names and `eal_*` internal storage key compatibility while replacing 100% of user-facing strings, Electron window/installer metadata, SQLite default database naming (with automatic legacy copy migration), sample seed data, logo/icon assets, and documentation with **SakuPOS - Retail**. Live screenshots are captured from the running Vite app (`vite` dev server) via Chrome, then embedded in `README.md` and `docs/PRODUCT_DETAILS.md`.

**Tech Stack:** React 19, TypeScript 5.8, Vite 6, Tailwind CSS v4, Electron 43 (`electron-builder`), Node `node:sqlite`, Google Chrome / Python PIL (for asset & screenshot verification).

**Spec:** [2026-11-27-sakupos-rebrand-design.md](file:///home/amirmufid/projects/eal/en-retail-pos/docs/superpowers/specs/2026-11-27-sakupos-rebrand-design.md)

## Global Constraints
- Application display name must be **SakuPOS - Retail** everywhere visible to users (`index.html`, `package.json` `productName`/`shortcutName`/`uninstallDisplayName`, `metadata.json`, Electron window & dialogs, Navbar, Sidebar, PinLock, Receipts, Labels, Docs).
- Zero remaining user-facing occurrences of `EIGER`, `EAL`, `Nature`, `Eigerindo`, or `Retail POS`.
- Preserve `VITE_EAL_*` env var names and `eal_*` internal `localStorage` keys (Option A) so `.env` and ERP/EDC integrations continue to work without breaking changes.
- Client profile in product details must target **UMKM, Minimarket**; all listed Tech Stack items and Features must match actual code/dependencies in `package.json` and `src/`.
- `npm run lint`, `npm test`, and `npm run build` must pass after final edits.

## Review Focus
- **Legacy Electron DB Migration**: If `userData/eiger_mart_pos.sqlite` exists and `userData/sakupos_retail.sqlite` does not, Electron main process must migrate/copy it before opening SQLite so existing store data is not lost.
- **Seed Refresh Without Breaking Real Stores**: Bumping demo seed / product version keys in `src/db/sqliteStorage.ts` must replace legacy `EIGER` demo data while not introducing `EIGER`/`Nature`/`EAL` anywhere in `INITIAL_SAMPLE_*` or `clearAllDataForFreshStart()`.
- **Receipt & Label Printing Consistency**: Thermal/A4 invoices, Z-report HTML, barcode labels, and UPI/QRIS default notes must all fall back to `SakuPOS - Retail` when `shopName`/`merchantName` is unset.
- **Asset Dimensions & Transparency**: `public/logo.png`, `assets/logo.png`, `assets/icon.png`, `assets/icon-256.png`, `assets/icon.ico`, `public/icon.png`, `public/favicon.ico` must all be valid PNG/ICO files matching Electron & browser requirements.
- **Screenshot Completeness**: At least 5 distinct, non-blank screenshots of the rebranded **SakuPOS - Retail** UI (e.g., Login/PIN Lock or Dashboard, POS Billing, Product/Inventory, Cash Register/Shift, Reports/Analytics, Label/Barcode) must exist in `screenshots/` and render cleanly without leftover `EIGER`/`EAL`/`Nature` text.

---

### Task 1: App Metadata, Electron Shell & SQLite DB Migration

**Files:**
- Modify: `package.json`
- Modify: `index.html`
- Modify: `metadata.json`
- Modify: `electron/main.js`
- Modify: `electron/db/database.js`
- Modify: `electron/README_ELECTRON_WINDOWS_EXE.md`
- Modify: `.env.example`

- [ ] **Step 1: Update `package.json`, `index.html`, and `metadata.json`**
  - In `package.json`: set `"name": "sakupos-retail"`, `"description": "SakuPOS - Retail POS System"`, `"author": "SakuPOS"`, `"build.appId": "com.sakupos.retail"`, `"build.productName": "SakuPOS - Retail"`, `"build.nsis.shortcutName": "SakuPOS - Retail"`, `"build.nsis.uninstallDisplayName": "SakuPOS - Retail"`.
  - In `index.html`: set `<title>SakuPOS - Retail</title>`.
  - In `metadata.json`: set `"name": "SakuPOS - Retail"` and update description.

- [ ] **Step 2: Update `electron/main.js`, `electron/db/database.js`, `electron/README_ELECTRON_WINDOWS_EXE.md`, and `.env.example`**
  - In `electron/main.js`: update header comment, `BrowserWindow` `title: 'SakuPOS - Retail'`, backup dialog titles (`'Export SakuPOS - Retail Database Backup'`, `'Import SakuPOS - Retail Database Backup'`), default backup filename (`sakupos_retail_backup_...`), and DB path `sakupos_retail.sqlite` with automatic copy from legacy `eiger_mart_pos.sqlite` if `sakupos_retail.sqlite` does not exist yet.
  - In `electron/db/database.js`: update comment header from `Retail POS` to `SakuPOS - Retail`.
  - In `electron/README_ELECTRON_WINDOWS_EXE.md`: update `productName` and `SakuPOS - Retail Setup.exe`.
  - In `.env.example`: update `OUTLET_NAME=SAKUPOS - RETAIL`, `OUTLET_DISPLAY_NAME=SakuPOS - Retail`, and remove `EIGER`/`Eagle` wording in comments while keeping `VITE_EAL_*` variable names intact.

- [ ] **Step 3: Verify metadata & Electron syntax**
  Run: `node --check electron/main.js && node --check electron/db/database.js && npm run lint`
  Expected: Exit code 0 with zero syntax or TypeScript errors.

---

### Task 2: Brand Logo & Icon Assets

**Files:**
- Modify: `public/logo.png`
- Modify: `public/icon.png`
- Modify: `public/favicon.ico`
- Modify: `assets/logo.png`
- Modify: `assets/icon.png`
- Modify: `assets/icon-256.png`
- Modify: `assets/icon.ico`

- [ ] **Step 1: Generate clean **SakuPOS - Retail** logo and app icons**
  - Use a temporary Python script with Pillow (`PIL`) to render:
    - `logo.png` (for `public/logo.png` and `assets/logo.png`): crisp emerald/teal rounded badge icon (wallet/storefront pocket motif matching SakuPOS) + bold `SakuPOS` and subtitle `RETAIL POINT OF SALE` on transparent background.
    - `icon.png` (`512x512`) and `icon-256.png` (`256x256`) and multi-size `.ico` (`16, 32, 48, 64, 128, 256`) for `assets/icon.ico` and `public/favicon.ico`.
  - Verify generated PNG/ICO dimensions and inspect `public/logo.png` & `assets/icon-256.png` visually via `read_file`.

---

### Task 3: Seed Data & Storage Defaults Rebrand

**Files:**
- Modify: `src/types.ts`
- Modify: `src/db/sqliteStorage.ts`

- [ ] **Step 1: Update `src/types.ts` defaults**
  - Set `DEFAULT_COMPANY_NAME = "SakuPOS - Retail"` and `DEFAULT_INCLUSIVE_TAX_NOTE` ending with `SakuPOS - Retail`.

- [ ] **Step 2: Clean all `EIGER`, `Eigerindo`, `Nature`, and `EIGER Mart` references in `src/db/sqliteStorage.ts`**
  - Update `INITIAL_SAMPLE_BRANCHES` to neutral UMKM/Minimarket branches (e.g. `SakuPOS Toko Pusat` / `SakuPOS Cabang Timur` with neutral addresses/codes).
  - Update `DEFAULT_SETTINGS`: `shopName: 'SakuPOS - Retail'`, `merchantName: 'SakuPOS - Retail'`, `defaultPaymentNote: 'Terima kasih telah berbelanja di SakuPOS - Retail!'`.
  - Update `INITIAL_SAMPLE_PRODUCTS`: replace `"T-shirt (Currently In Nature)"` (e.g., `"T-Shirt Cotton Combed Outdoor"`), replace `"EIGER Official Supplier"`, `"EIGER Food & Snack Distribution"`, `"EIGER Beverage Supply"` with neutral UMKM/retail supplier names (`"Mitra Apparel Nusantara"`, `"Distributor Snack Nusantara"`, `"Distributor Minuman Segar"`).
  - Update `INITIAL_SAMPLE_SUPPLIERS`: replace `"Gudang Pusat EIGER"`, `"PT Eigerindo Multi Produk Industri"`, `"gudang.retail@eigerindo.co.id"` with neutral distributor (`"Gudang Grosir Nusantara"`, `"PT Distribusi Retail Nusantara"`, `"gudang@retailnusantara.co.id"`).
  - Update `PRODUCT_DB_VERSION` and `storage.getItem` version key (migrate `v4_sakupos_inventory_20261127` / `sakupos_products_version`) and `applyDemoSeedIfNeeded` (`v2_sakupos_retail_20261127`), plus `clearAllDataForFreshStart()` (`shopName: 'SakuPOS - Retail'`, `ownerName: 'Owner Toko'`) and fallback supplier `'Distributor Pusat'`.

- [ ] **Step 3: Verify no EIGER/Nature references remain in `src/db/` and run tests**
  Run: `grep -rn -iE "eiger|nature|eigerindo|eigermart" src/db/ src/types.ts || true` and `npm test`
  Expected: Zero grep matches; all unit tests pass.

---

### Task 4: UI Components, Receipt/Label Fallbacks & Utilities

**Files:**
- Modify: `src/components/NavbarHeader.tsx`
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/components/PinLockModal.tsx`
- Modify: `src/components/EmployeeManagementView.tsx`
- Modify: `src/components/HealthMonitorView.tsx`
- Modify: `src/components/EdcSettingsSection.tsx`
- Modify: `src/components/ProductManagementView.tsx`
- Modify: `src/components/InvoiceModal.tsx`
- Modify: `src/components/InvoiceModalPdf.tsx`
- Modify: `src/components/LabelDesignerModal.tsx`
- Modify: `src/components/BarcodeGeneratorView.tsx`
- Modify: `src/components/ReturnsExchangesView.tsx`
- Modify: `src/components/CashRegisterView.tsx`
- Modify: `src/components/SalesHistoryView.tsx`
- Modify: `src/components/ReportsErpPanel.tsx`
- Modify: `src/components/UpiSettingsSection.tsx`
- Modify: `src/utils/posSessionEmployee.util.ts`
- Modify: `src/utils/customerReceiptHtml.util.ts`
- Modify: `src/utils/shiftZReportHtml.util.ts`
- Modify: `src/services/productApi.service.ts`
- Modify: `src/services/paymentService.ts`

- [ ] **Step 1: Replace user-facing `EAL` and `Retail POS` strings in UI components & utils**
  - Replace visible `"Retail POS"` fallbacks/titles/labels with `"SakuPOS - Retail"`.
  - Replace `"Outlet EAL"` → `"Outlet Utama"`, `"SSO ERP EAL"` → `"SSO ERP"`, `"Terhubung ke SSO IDP & ERP EAL"` → `"Terhubung ke SSO IDP & ERP Cloud"`, `"Status Konektivitas ERP Cloud EAL"` → `"Status Konektivitas ERP Cloud"`, `"manajemen EAL"` → `"manajemen ERP"`.
  - Keep internal `eal_*` localStorage keys and `VITE_EAL_*` env references untouched per Option A.

- [ ] **Step 2: Verify lint, build, and zero leftover user-facing EIGER/EAL/Nature/Retail POS strings**
  Run: `npm run lint && npm run build && npm test`
  Expected: TypeScript check, Vite production build, and unit tests all pass.

---

### Task 5: Capture ≥5 Featured Live Screenshots

**Files:**
- Create: `screenshots/01-dashboard.png`
- Create: `screenshots/02-pos-billing.png`
- Create: `screenshots/03-inventory-products.png`
- Create: `screenshots/04-cash-register-shift.png`
- Create: `screenshots/05-reports-analytics.png`
- Create: `screenshots/06-barcode-generator.png` (optional 6th bonus screenshot)

- [ ] **Step 1: Start local Vite dev server and unlock/navigate views cleanly**
  - Start `bun run dev` (or `npm run dev`) in background, verify port `3000` is serving.
  - Use Playwright / Chrome DevTools or headless browser automation to unlock the POS terminal (using seeded employee PIN from `INITIAL_SAMPLE_EMPLOYEES`), navigate to at least 5 featured views (`Dashboard`, `POS Billing`, `Product Management`, `Cash Register / Shift`, `Reports & Analytics`, `Barcode Generator`), and save high-resolution (`1440x900`) PNG screenshots into `screenshots/`.
  - Stop the dev server cleanly once screenshots are saved.

- [ ] **Step 2: Visually inspect every screenshot with `read_file`**
  - Confirm each screenshot renders cleanly with **SakuPOS - Retail** branding and zero `EIGER`, `EAL`, `Nature`, or `Retail POS` text.

---

### Task 6: Product Description & Details + Documentation Rebrand

**Files:**
- Create: `docs/PRODUCT_DETAILS.md`
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Modify: `docs/API.md`
- Modify: `docs/BUILD.md`
- Modify: `docs/DEPLOYMENT.md`
- Modify: `docs/HARDWARE_SPECIFICATION.md`
- Modify: `docs/INSTALLATION.md`

- [ ] **Step 1: Write `docs/PRODUCT_DETAILS.md` and update `README.md`**
  - Include all 7 requested sections cleanly in Indonesian (with clear technical terms):
    1. **Description** — Ringkasan produk **SakuPOS - Retail** sebagai aplikasi kasir & manajemen toko retail desktop/web berbasis *offline-first* (`React + Electron + SQLite`).
    2. **Overview** — Arsitektur hybrid *offline-first* (SQLite lokal + optional sync ERP/SSO), alur operasional kasir end-to-end (shift, scan barcode, multi-pembayaran Tunai/QRIS/UPI/EDC/Kredit, cetak struk & label, laporan & audit).
    3. **Client** — Segmen target **UMKM & Minimarket** (toko kelontong modern, minimarket mandiri, hingga jaringan retail multi-cabang).
    4. **Service** — Layanan/kapabilitas solusi (Implementasi POS Desktop Windows `.exe` & Web, Integrasi Hardware Barcode/Thermal Printer/EDC/NFC, Manajemen Stok & Multi-Cabang, Sinkronisasi & Backup Lokal).
    5. **Tech Stack** — Akurat sesuai `package.json`: React 19, TypeScript 5.8, Tailwind CSS v4, Vite 6, Electron 43 (`electron-builder`), Node native SQLite (`node:sqlite`), Lucide React, Motion, ZXing (`@zxing/browser`, `@zxing/library`), `html5-qrcode`, `JsBarcode`, `qrcode`, `jsPDF`, `html2canvas`, `serialport`, `nfc-pcsc`, `@google/genai`.
    6. **Features** — Daftar fitur nyata yang terimplementasi di `src/components/` (POS Billing & Hold Bill, Barcode Scanner USB/Kamera & Label Designer, Multi-Payment Tunai/QRIS/UPI/EDC Serial/Kredit Pelanggan, Manajemen Produk/Stok/Batch/Incoming Stock/PO, Manajemen Shift & Cash Register + EOD Z-Report, Laporan & Analitik Penjualan, Retur & Penukaran, Customer Ledger/Piutang & Loyalty, Multi-Cabang & Role/PIN Karyawan, Audit Log/Recycle Bin/Backup & Health Monitor, Smart Reorder AI).
    7. **Screenshots** — Embed & jelaskan ≥5 screenshot unggulan dari `screenshots/`.

- [ ] **Step 2: Update `CHANGELOG.md` and remaining `docs/*.md` files**
  - Replace `Retail POS` with `SakuPOS - Retail` in `CHANGELOG.md`, `docs/API.md`, `docs/BUILD.md`, `docs/DEPLOYMENT.md`, `docs/HARDWARE_SPECIFICATION.md`, `docs/INSTALLATION.md`.

- [ ] **Step 3: Final Verification**
  Run: `npm run lint && npm test && npm run build` and final grep check across `src/`, `electron/`, `index.html`, `package.json`, `metadata.json`, `README.md`, `docs/PRODUCT_DETAILS.md` for `EIGER`, `Nature`, `Eigerindo`.
  Expected: All checks pass with zero errors.
