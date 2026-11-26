# SakuPOS - Retail 🛒⚡

> 🚀 Aplikasi **Point of Sale (POS), Inventaris, Kasir & Manajemen Toko Retail** berbasis *offline-first* yang dibangun dengan React 19, TypeScript, Tailwind CSS v4, Electron, dan SQLite. Dirancang khusus untuk **UMKM, minimarket, toko kelontong modern, dan jaringan retail multi-cabang**.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-38BDF8?logo=tailwindcss)](https://tailwindcss.com/)
[![Electron](https://img.shields.io/badge/Electron-43-47848F?logo=electron)](https://www.electronjs.org/)

> 📄 Lihat dokumen profil produk lengkap (7 bagian) di [`docs/PRODUCT_DETAILS.md`](docs/PRODUCT_DETAILS.md).

---

## 1. Description

**SakuPOS - Retail** adalah sistem kasir (*Point of Sale*) dan manajemen operasional toko retail berkinerja tinggi dengan arsitektur **100% Offline-First**. Seluruh proses transaksi kasir, pengelolaan stok barang, manajemen shift laci kas, pencatatan piutang pelanggan, pencetakan struk & label barcode, hingga laporan laba rugi dijalankan secara lokal di SQLite tanpa bergantung pada koneksi internet.

## 2. Overview

Aplikasi ini menggabungkan antarmuka web modern berbasis React + Vite dengan ketahanan penyimpanan lokal **SQLite (`node:sqlite` WAL mode)** di Electron Desktop maupun browser. Kasir dapat melayani antrean dengan pemindai barcode USB (<100ms) atau kamera webcam, memproses pembayaran multi-metode (Tunai, QRIS/UPI, Kartu via EDC, Kredit Pelanggan, NFC), dan mencetak struk thermal 58mm/80mm maupun invoice A4 PDF. Untuk kebutuhan multi-outlet, **SakuPOS - Retail** juga mendukung mode hybrid sinkronisasi katalog & transaksi ke server ERP/SSO bila konfigurasi cloud diaktifkan.

## 3. Client

- **Target Segmen:** **UMKM & Minimarket**
- Cocok untuk minimarket mandiri, toko kelontong modern, toko pakaian/aksesoris retail, kedai makanan & minuman kemasan, serta bisnis retail yang mengelola satu maupun banyak cabang.

## 4. Service

- **Deployment Kasir Desktop (`.exe`) & Web App:** Paket installer Windows offline via Electron Builder serta bundle web statis untuk mode kiosk lokal atau cloud hosting.
- **Integrasi Hardware Kasir:** Dukungan *USB HID Barcode Scanner*, *Webcam Scanner*, printer thermal 58mm/80mm & label barcode, mesin EDC (`serialport`), dan NFC/RFID reader (`nfc-pcsc`).
- **Manajemen Operasional & Inventaris End-to-End:** Kontrol stok SKU/batch, *Purchase Order*, *Smart Reorder* berbasis AI, manajemen shift kasir (X-Report & EOD Z-Report), piutang pelanggan, serta backup & restore database.

## 5. Tech Stack

- **Frontend:** React 19, TypeScript 5.8, Tailwind CSS v4, Lucide React Icons, Motion
- **Barcode, QR & PDF:** `@zxing/browser`, `@zxing/library`, `html5-qrcode`, `JsBarcode`, `qrcode`, `jsPDF`, `html2canvas`
- **Desktop & Hardware Runtime:** Electron 43, `electron-builder`, `electron-updater`, `serialport`, `nfc-pcsc`
- **Local Persistence:** Native SQLite (`node:sqlite` WAL mode) & client-side SQLite/LocalStorage wrapper (`src/db/sqliteStorage.ts`)
- **AI Integration:** `@google/genai` (Google Gemini API)
- **Build & Server:** Vite 6, Express 4, `dotenv`

## 6. Features

- **⚡ Ultra-Fast POS Billing:** Pencarian instan, barcode scanner USB (<100ms), kamera scanner (`F4`), *Hold Bill*, shortcut keyboard (`F2`, `F3`, `Ctrl+K`), perhitungan DPP & PPN otomatis, serta proteksi PIN Manajer untuk diskon besar.
- **💳 Multi-Payment & EDC Integration:** Pembayaran Tunai, Dynamic QRIS/UPI QR (`upi://pay`), Kartu Debit/Kredit via mesin EDC (`serialport`), Kredit Pelanggan (*Dues*), dan Store Coin/NFC.
- **💰 Cash Register Drawer & Shift Reconciliation:** Modal awal shift, kas masuk/keluar, *safe drops*, perhitungan selisih kas (*variance*), cetak X-Report & tutup shift End-of-Day (Z-Report).
- **📦 Inventory, Batch & Purchase Orders:** Pelacakan stok SKU, harga pokok, margin otomatis, harga bertingkat (retail/grosir/VIP), peringatan stok menipis & kadaluwarsa, *Quick Restock*, dan PO supplier.
- **🤖 AI Smart Reorder & Analytics:** Integrasi Google Gemini API untuk proyeksi kebutuhan stok ulang dan deteksi barang lambat laku (*deadstock*).
- **🏷️ Barcode Studio & Thermal Receipt Engine:** Desainer label harga/barcode Code128 siap cetak (*Orange Tag*, *Classic White*, *Rack Designer*) serta cetak struk 58mm/80mm & A4 PDF.
- **👥 CRM, Multi-Cabang & Role PIN Karyawan:** Buku piutang pelanggan & poin loyalitas, direktori supplier, absensi harian staf, hak akses PIN (`Owner`, `Manager`, `Cashier`), serta manajemen multi-cabang.
- **🛡️ Audit Trail, Recycle Bin & Backup/Restore:** Log aktivitas keamanan, pemulihan data terhapus, *System Health Monitor*, serta ekspor/impor database lokal satu klik.

## 7. Screenshots

| Dashboard & Ringkasan Toko | Terminal Kasir (POS Billing) |
| :---: | :---: |
| ![Dashboard](screenshots/01-dashboard.png) | ![POS Billing](screenshots/02-pos-billing.png) |

| Katalog Produk & Stok | Manajemen Shift & Laci Kasir |
| :---: | :---: |
| ![Products Inventory](screenshots/03-inventory-products.png) | ![Cash Drawer Shifts](screenshots/04-cash-register-shift.png) |

| Laporan Penjualan & Laba Rugi | Studio Barcode & Label Harga |
| :---: | :---: |
| ![Reports & Analytics](screenshots/05-reports-analytics.png) | ![Label Designer](screenshots/06-barcode-generator.png) |

---

## 📁 Project Folder Structure

```text
sakupos-retail/
├── assets/                     # Icon & logo aplikasi (.png, .ico)
├── docs/                       # Dokumentasi teknis & profil produk
│   ├── PRODUCT_DETAILS.md      # Deskripsi & detail produk (7 bagian)
│   ├── API.md                  # Referensi internal API SQLite
│   ├── BUILD.md                # Panduan build web & desktop
│   ├── CONFIGURATION.md        # Pengaturan konfigurasi
│   ├── DEPLOYMENT.md           # Panduan deployment web & lokal
│   ├── HARDWARE_SPECIFICATION.md
│   └── INSTALLATION.md         # Panduan instalasi awal
├── electron/                   # Electron main, preload, SQLite, EDC & NFC
│   ├── db/                     # Engine SQLite native (node:sqlite)
│   ├── edc/                    # Integrasi serial mesin EDC
│   ├── nfc/                    # Integrasi NFC PC/SC
│   ├── sso/                    # OAuth 2.0 PKCE SSO manager
│   ├── main.js                 # Electron main process
│   └── preload.js              # Electron preload bridge
├── public/                     # Aset statis publik (favicon & logo)
├── screenshots/                # Screenshot fitur unggulan aplikasi
├── src/                        # Kode sumber aplikasi React
│   ├── components/             # Seluruh modul tampilan & modal POS
│   ├── db/                     # Layer penyimpanan lokal & adapter SQLite
│   ├── services/               # Layanan pembayaran, sync & API
│   ├── utils/                  # Helper struk, pajak, audio & sesi
│   ├── App.tsx                 # Controller utama aplikasi
│   ├── main.tsx                # Entry point React
│   └── types.ts                # Definisi tipe TypeScript global
├── .env.example                # Template variabel environment
├── CHANGELOG.md                # Catatan perubahan versi
├── index.html                  # Template HTML utama
├── LICENSE                     # Lisensi MIT
├── package.json                # Dependensi & skrip build
├── tsconfig.json               # Konfigurasi TypeScript
└── vite.config.ts              # Konfigurasi bundler Vite
```

---

## 📋 System Requirements

- **Node.js:** v18.0.0 atau lebih baru
- **Package Manager:** npm v9+ / Bun
- **OS:** Windows 10/11 (x64), macOS, atau Linux
- **Hardware:** USB Barcode Scanner (HID Keyboard Wedge Mode), Thermal Printer 58mm/80mm, Webcam (opsional)

---

## ⚙️ Environment Variables

Salin `.env.example` ke `.env`:

```bash
cp .env.example .env
```

Lalu sesuaikan konfigurasi outlet, terminal, dan (opsional) kunci Gemini API / URL ERP bila menggunakan fitur AI atau sinkronisasi cloud.

---

## 🚀 Quick Start & Build Commands

```bash
# Install dependencies
npm install

# Jalankan development server (http://localhost:3000)
npm run dev

# Build bundle web produksi (dist/)
npx vite build

# Jalankan mode Electron Desktop (development)
npm run electron:dev

# Build Windows Installer (.exe)
npm run build:win:prod
```

Output installer Windows akan tersedia di `release/`:
- `SakuPOS - Retail Setup.exe`

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for more details.

## 💬 Support & Contact

**SakuPOS** — Solusi kasir & manajemen toko retail modern untuk UMKM dan Minimarket.
