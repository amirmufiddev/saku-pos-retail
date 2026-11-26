# SakuPOS - Retail Rebrand & Product Showcase Design

Date: 2026-11-27

## Intent & Why
Rebrand the application completely to **SakuPOS - Retail**, eliminating all remaining **EIGER**, **EAL**, and **Nature** brand references (as well as interim **Retail POS** naming) from user-facing UI, desktop app metadata, sample seed data, logo assets, and documentation. Alongside the rebrand, produce a complete 7-section product profile (targeting **UMKM, Minimarket**) backed by at least 5 real screenshots captured from the running rebranded application.

## Goals
- Replace all visible occurrences of `EIGER`, `EAL`, `Nature`, and `Retail POS` across UI components, Electron desktop window/installer/dialog metadata, `index.html`, `package.json`, `metadata.json`, and documentation with **SakuPOS - Retail** (and neutral retail sample data).
- Replace `logo.png` / app icon assets (`public/` and `assets/`) with **SakuPOS - Retail** branding.
- Capture ≥5 high-resolution screenshots of key workflows (POS Billing, Dashboard, Product & Inventory, Cash Register/Shift, Reports/Analytics, Label/Barcode Designer) in `screenshots/`.
- Deliver a complete 7-part product description & detail document (`1. Description`, `2. Overview`, `3. Client`, `4. Service`, `5. Tech Stack`, `6. Features`, `7. Screenshots`) grounded in actual implemented features and dependencies.

## Non-Goals & Anti-Goals
- **Non-goal**: Breaking `.env` / ERP API header compatibility or wiping existing local browser/Electron session keys.
- **Anti-goal**: Do not invent unimplemented features, fake client names, or unverified tech stack items in the product description.

## Constraints
- Offline-first React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Electron 43 + SQLite application.
- Must continue passing `npm run lint` (`tsc --noEmit`), `vite build`, and existing tests (`npm test`).

## Approaches Considered
- **Option A — Clean UI, Desktop, Sample Data, Logo & Docs Rebrand (Selected)**: Rebrand 100% of visible UI strings, Electron productName/titles/backup dialogs, seed/demo data in `src/db/sqliteStorage.ts`, logo/icons, and docs to **SakuPOS - Retail**, while preserving `VITE_EAL_*` env var names, `eal_*` internal localStorage keys, and safe SQLite DB migration so existing `.env` and ERP/EDC integrations remain intact.
- **Option B — Full Clean Break (Rejected)**: Rename every internal key (`eal_*`), env var (`VITE_EAL_*`), and DB path without compatibility, which risks breaking existing `.env` setups and local sessions.

## Design Summary (What Will Change)
1. **App Metadata & Electron (`package.json`, `index.html`, `metadata.json`, `electron/main.js`, `electron/db/database.js`, `electron/README_ELECTRON_WINDOWS_EXE.md`)**: Update app name/productName/shortcut/title/backup dialogs to `SakuPOS - Retail` (`com.sakupos.retail`), and migrate Electron SQLite filename cleanly (`sakupos_retail.sqlite`, auto-migrating from legacy `eiger_mart_pos.sqlite` if it exists).
2. **Sample Data & Storage Defaults (`src/db/sqliteStorage.ts`, `src/types.ts`, `src/constants/*`)**: Replace `EIGER Mart`, `Eiger Nature`, `EIGER Nature Megamendung`, `EIGER Store Sentul City`, `EIGER Official Supplier`, `EIGER Food & Snack Distribution`, `EIGER Beverage Supply`, `Gudang Pusat EIGER`, `PT Eigerindo Multi Produk Industri`, `T-shirt (Currently In Nature)`, and `Retail POS` defaults with neutral UMKM/Minimarket retail data under `SakuPOS - Retail`, bumping demo seed/product version keys so existing local previews refresh cleanly.
3. **UI Components & Utils (`NavbarHeader.tsx`, `Sidebar.tsx`, `PinLockModal.tsx`, `EmployeeManagementView.tsx`, `HealthMonitorView.tsx`, `EdcSettingsSection.tsx`, `InvoiceModal*.tsx`, `LabelDesignerModal.tsx`, `BarcodeGeneratorView.tsx`, `ReturnsExchangesView.tsx`, `CashRegisterView.tsx`, `SalesHistoryView.tsx`, `UpiSettingsSection.tsx`, `posSessionEmployee.util.ts`, `customerReceiptHtml.util.ts`, `shiftZReportHtml.util.ts`)**: Remove `EAL` / `Retail POS` visible copy and replace with `SakuPOS - Retail` / neutral `Outlet` / `ERP Cloud` copy.
4. **Logo & Icons (`public/logo.png`, `public/icon.png`, `public/favicon.ico`, `assets/logo.png`, `assets/icon.png`, `assets/icon-256.png`, `assets/icon.ico`)**: Generate clean **SakuPOS - Retail** vector-based PNG/ICO brand assets.
5. **Live Screenshots (`screenshots/`) & Product Details (`README.md`, `docs/PRODUCT_DETAILS.md`)**: Run the Vite app locally, capture ≥5 real screenshots of featured screens, and write the 7-section product details (`Description`, `Overview`, `Client: UMKM & Minimarket`, `Service`, `Tech Stack`, `Features`, `Screenshots`).
