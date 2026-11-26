# SakuPOS - Retail — Deskripsi & Detail Produk

---

## 1. Description

**SakuPOS - Retail** adalah aplikasi **Point of Sale (POS) & Manajemen Toko Retail** berbasis desktop (*Windows/macOS/Linux*) dan web dengan arsitektur ***offline-first***. Aplikasi ini dirancang khusus untuk membantu operasional kasir, pengendalian stok barang, manajemen shift laci kas, pencatatan piutang pelanggan, serta penyusunan laporan laba rugi secara instan, akurat, dan tetap berjalan normal meskipun tanpa koneksi internet.

---

## 2. Overview

**SakuPOS - Retail** menggabungkan kecepatan antarmuka kasir modern berbasis web dengan ketahanan penyimpanan lokal **SQLite** (didukung mekanisme *Write-Ahead Logging / WAL* dan *outbox sync* di level desktop Electron).

Dalam operasional harian toko retail, seluruh alur kerja—mulai dari login kasir via PIN keamanan atau SSO, pembukaan shift & modal awal laci kas, pemindaian barcode sub-100ms, perhitungan pajak PPN/DPP otomatis, diskon & promo, pembayaran multi-metode (Tunai, QRIS, Kartu Debit/Kredit via mesin EDC, maupun kredit pelanggan), pencetakan struk thermal/A4 & label harga barcode, hingga penutupan shift (*End of Day / Z-Report*)—berjalan langsung di perangkat kasir tanpa hambatan latensi jaringan. Jika terhubung dengan backend ERP/Cloud, sistem menyediakan mekanisme sinkronisasi katalog, stok, dan transaksi secara bertahap tanpa mengganggu antrean kasir.

---

## 3. Client

- **Target Segmen Utama:** **UMKM & Minimarket**
- **Profil Pengguna:**
  - Minimarket mandiri & toko kelontong modern (*modern grocery / mini-mart*).
  - Toko retail pakaian, perlengkapan harian, makanan ringan, dan minuman (*apparel & convenience retail*).
  - Pelaku usaha UMKM retail yang berkembang dari 1 toko menjadi jaringan multi-cabang (*multi-branch*) dengan kebutuhan kontrol kasir, stok batch/kadaluwarsa, dan laporan profit real-time.

---

## 4. Service

Cakupan layanan dan kapabilitas solusi yang disediakan oleh ekosistem **SakuPOS - Retail**:

1. **Aplikasi Kasir Desktop Offline-First (`.exe` / Cross-Platform) & Web App**
   - Packaging installer standalone untuk PC kasir Windows melalui Electron serta dukungan web modern berbasis browser.
2. **Integrasi Perangkat Keras Kasir (*POS Hardware Integration*)**
   - Dukungan *USB HID Barcode Scanner*, *Webcam/Camera QR & Barcode Scanner*, printer struk thermal 58mm/80mm & A4 PDF, printer label barcode, mesin EDC serial/TCP-IP (*ECR*), serta pembaca kartu NFC/RFID (`nfc-pcsc`).
3. **Manajemen Inventaris, Supplier & Pengadaan (*Supply Chain*)**
   - Pengelolaan ribuan SKU, stok masuk (*Quick Restock*), *Purchase Order (PO)*, peringatan stok menipis & kadaluwarsa (*batch/FIFO*), serta rekomendasi *Smart Reorder* berbasis AI.
4. **Kontrol Kas, Shift, Akuntansi Ringkas & Keamanan Operasional**
   - Pembukaan/penutupan shift kasir, arus kas masuk/keluar (*petty cash*), pencatatan biaya operasional (*Shop Expenses*), riwayat perubahan harga, audit log keamanan, serta backup & restore database lokal satu klik.
5. **Konektivitas Hybrid Cloud / ERP (Opsional)**
   - Siap berjalan 100% mandiri secara lokal atau terhubung ke layanan SSO & ERP untuk sinkronisasi katalog terpusat, promo, dan pelaporan multi-outlet.

---

## 5. Tech Stack

Dibangun di atas tumpukan teknologi modern sesuai implementasi pada repositori:

| Lapisan | Teknologi |
| :--- | :--- |
| **Frontend Framework** | React 19, TypeScript 5.8 |
| **Styling & UI Motion** | Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React Icons, Motion (`motion`) |
| **Build Tool & Dev Server** | Vite 6 |
| **Desktop Runtime & Packaging** | Electron 43, `electron-builder` (NSIS Windows `.exe` / macOS / Linux) |
| **Database & Persistence** | Node.js native SQLite (`node:sqlite` WAL mode) pada Electron/Dev + Client-side SQLite/LocalStorage engine (`src/db/sqliteStorage.ts`) |
| **Barcode, QR & Dokumen PDF** | `@zxing/browser`, `@zxing/library`, `html5-qrcode`, `JsBarcode`, `qrcode`, `jsPDF`, `html2canvas` |
| **Integrasi Hardware** | `serialport` (Mesin EDC / ECR), `nfc-pcsc` (NFC/RFID Reader), USB HID Wedge Scanner, Thermal ESC/POS Print |
| **AI & Smart Forecasting** | `@google/genai` (Google Gemini API) |
| **Auto-Update & Config** | `electron-updater`, `dotenv`, `express` |

---

## 6. Features

Fitur-fitur unggulan yang telah tersedia dan terintegrasi langsung di **SakuPOS - Retail**:

- **⚡ Terminal Kasir Cepat (*POS Billing*)**
  - Pencarian produk instan, dukungan barcode scanner USB (<100ms) & kamera (`F4`), shortcut keyboard (`F2` checkout, `F3` fokus scan, `Ctrl+K` Global Search), fitur *Hold Bill*, perhitungan DPP & PPN inklusif/eksklusif, serta diskon manual dengan proteksi PIN Manajer.
- **💳 Multi-Metode Pembayaran & EDC**
  - Mendukung pembayaran **Tunai (Cash)** lengkap dengan hitung kembalian otomatis, **QRIS / Dynamic UPI QR**, **Kartu Debit/Kredit via integrasi EDC (`serialport` / manual)**, **Kredit Pelanggan (Kasbon/Ledger)**, dan **Store Coin / NFC**.
- **💰 Manajemen Shift & Laci Kas (*Cash Register Drawer*)**
  - Pencatatan modal awal (*opening float*), arus kas masuk/keluar, *safe drops*, perhitungan kas ekspektasi vs kas fisik saat tutup shift (*variance*), serta cetak laporan **X-Report** & **End-of-Day (EOD) Z-Report**.
- **📦 Katalog Produk, Multi-Harga & Kontrol Stok**
  - Pengelolaan harga beli (HPP), harga jual retail, harga grosir/distributor/VIP, margin otomatis, lokasi rak, nomor batch/expired date, status ketersediaan, peringatan *Low Stock*, serta *Quick Restock* & *Purchase Order (PO)*.
- **🏷️ Barcode Studio & Desainer Label Harga**
  - Desain dan cetak stiker label harga & barcode Code128 (*Orange Tag*, *Classic White*, *Rack Designer*) dalam sheet siap cetak maupun ukuran custom (mm).
- **🧾 Struk Thermal & Invoice PDF Fleksibel**
  - Template struk 58mm, 80mm, dan A4 PDF lengkap dengan logo toko, detail DPP/PPN, catatan pembayaran, serta dukungan cetak struk ganda dan riwayat retur/penukaran barang (*Returns & Refunds*).
- **📊 Dashboard, Laporan Laba Rugi & Smart Analytics**
  - Ringkasan omzet harian, net profit, margin, produk terlaris (*Top 10 Best-Selling Items*), distribusi metode pembayaran, ekspor CSV, serta analisis *Inventory Intelligence* & **AI Smart Reorder** (Google Gemini).
- **👥 Pelanggan, Supplier, Karyawan & Multi-Cabang**
  - Direktori pelanggan lengkap dengan poin loyalitas & piutang (*Customer Dues*), direktori supplier, absensi harian staf (*Daily Attendance*), hak akses berbasis role & PIN (`Owner`, `Manager`, `Cashier`), serta manajemen multi-cabang (*Branch Locations*).
- **🛡️ Keamanan, Audit Trail & Disaster Recovery**
  - Pencatatan *Audit Logs* untuk aksi sensitif, *Recycle Bin* untuk pemulihan data terhapus, *System Health Monitor*, dan fitur *Backup & Restore* database lokal (`.sqlite` / `.json`).

---

## 7. Screenshots

Berikut 6 tangkapan layar fitur unggulan langsung dari aplikasi **SakuPOS - Retail**:

### 1. Dashboard & Ringkasan Operasional Toko
Menampilkan status shift kasir aktif, omzet harian, estimasi net profit, peringatan stok menipis, serta distribusi pembayaran secara *real-time*.

![Dashboard SakuPOS - Retail](../screenshots/01-dashboard.png)

### 2. Terminal Kasir (*POS Billing*)
Antarmuka transaksi kasir cepat dengan daftar keranjang, rincian DPP & PPN 11%, pemindaian barcode USB/kamera, filter kategori, dan pilihan metode pembayaran.

![POS Billing SakuPOS - Retail](../screenshots/02-pos-billing.png)

### 3. Katalog Produk & Manajemen Inventaris
Menampilkan daftar SKU lengkap dengan barcode, harga pokok, harga jual, persentase margin otomatis, stok fisik, filter status stok, dan aksi cetak barcode/edit cepat.

![Products Inventory SakuPOS - Retail](../screenshots/03-inventory-products.png)

### 4. Manajemen Laci Kasir & Shift (*Cash Drawer Shifts*)
Kontrol modal awal shift, pemasukan tunai, kas keluar, *safe drops*, saldo kas ekspektasi, log aktivitas laci kas, serta tombol cetak X-Report & tutup shift (EOD).

![Cash Drawer Shifts SakuPOS - Retail](../screenshots/04-cash-register-shift.png)

### 5. Laporan Penjualan & Laba Rugi (*Reports & P&L*)
Analisis performa penjualan lokal meliputi total pendapatan kotor, laba bersih, margin keuntungan, daftar produk terlaris, rincian per metode pembayaran, dan ekspor CSV.

![Reports & Analytics SakuPOS - Retail](../screenshots/05-reports-analytics.png)

### 6. Studio Barcode & Desainer Label Harga (*Label Designer*)
Fitur desain stiker harga dan barcode Code128 siap cetak dengan pilihan template (*Orange Tag*, *Classic White*, *Rack Designer*), pratinjau langsung, dan tata letak sheet 12 label.

![Label Designer SakuPOS - Retail](../screenshots/06-barcode-generator.png)
