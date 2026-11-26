# 🛒 Panduan & Spesifikasi Hardware POS Desktop (SakuPOS - Retail)

Dokumen ini berisi panduan pemilihan, integrasi, dan spesifikasi teknis hardware yang kompatibel dengan aplikasi **SakuPOS - Retail (Electron + SQLite)** untuk operasional toko dan retail jangka panjang (5–10 tahun).

---

## 📑 Daftar Isi

1. [🖨️ Printer Kasir & Thermal](#1-printer-kasir--thermal)
2. [🖥️ Mini POS & Terminal Desktop (Local DB Engine)](#2-mini-pos--terminal-desktop-local-db-engine)
3. [🔫 Barcode & QR Scanner](#3-barcode--qr-scanner)
4. [💳 NFC / RFID Reader (Member & Staff)](#4-nfc--rfid-reader-member--staff)
5. [📱 Sunmi L2ks (Handheld Mobile Computer / PDA)](#5-sunmi-l2ks-handheld-mobile-computer--pda)
6. [🔌 Topologi & Diagram Koneksi Perangkat](#6-topologi--diagram-koneksi-perangkat)

---

## 1. 🖨️ Printer Kasir & Thermal

Aplikasi menggunakan protokol native browser/Electron printing (`window.print()` / silent ESC/POS print).

### A. Printer Struk Thermal (Receipt Printer)

- **Spesifikasi Rekomendasi:**
  - **Ukuran Kertas:** **80 mm** (Standar retail/supermarket, memuat rincian transaksi lengkap tanpa terpotong) atau **58 mm** (pilihan hemat).
  - **Konektivitas:** **USB 2.0 / 3.0** (Paling stabil untuk kasir tetap), opsional **LAN (Ethernet)** / **Bluetooth**.
  - **Fitur Wajib:** **Auto-Cutter** (pemotong otomatis) & **Port RJ-11 Cash Drawer** (memicu laci kasir otomatis terbuka saat cetak struk).
  - **Kecepatan Cetak:** $\ge 200\text{ mm/detik}$.

- **Rekomendasi Merk & Tipe:**
  - **Standar Industri (Sangat Awet):** _Epson TM-T82X_, _Epson TM-T88VI_, _Star Micronics TSP143_.
  - **Ekonomis & Handal:** _Xprinter XP-Q200 / XP-N160II (80mm)_, _Iware C-80 / C-58_, _Panda POS-80_.

### B. Printer Label Barcode (Untuk Cetak Stiker Harga Produk)

- **Tipe:** Direct Thermal / Thermal Transfer Label Printer (misal ukuran label $33 \times 15\text{ mm}$ atau $40 \times 30\text{ mm}$).
- **Rekomendasi:** _Xprinter XP-365B / XP-420B_, _Zebra ZD220_, _TSC TE200_.

---

## 2. 🖥️ Mini POS & Terminal Desktop (Local DB Engine)

Sistem database menggunakan **SQLite (WAL Mode)** yang berjalan 100% offline, tahan mati lampu mendadak (ACID Compliant), dan sangat efisien (100.000 transaksi $\approx 50\text{ MB}-100\text{ MB}$).

### Opsi A: All-in-One Windows POS Terminal (Built-in Camera & Layar Sentuh)

Mesin terintegrasi dengan layar sentuh kasir, layar pelanggan (_Customer Display_), dan kamera/scanner built-in:

- **Spesifikasi Minimal:**
  - **Processor:** Intel Celeron J6412 / Intel N100 / Core i3 Generasi 10+
  - **RAM:** **8 GB DDR4** (multitasking lancar tanpa lag)
  - **Storage:** **SSD 128 GB / 256 GB NVMe/SATA** (wajib SSD untuk kecepatan query SQLite)
  - **Sistem Operasi:** **Windows 10 / 11 64-bit (Pro / IoT Enterprise)**
  - **Kamera:** Built-in HD Camera (untuk absensi karyawan & scan QR pelanggan)
- **Rekomendasi Model:**
  - _Sunmi D3 PRO / T2s (Windows Edition)_: Kualitas industri, layar IPS 15.6", thermal printer 80mm Seiko terpasang langsung.
  - _Telpo C1 / C2 / C8 (Windows POS)_: Dilengkapi 2MP Wide Camera / 3D Structured Light Camera, layar ganda.
  - _iMin Swan 1 Pro / D4-503 (Windows Edition)_: Bodi aluminium tahan getaran dan kokoh di meja kasir.

### Opsi B: Mini PC Fanless + Monitor Touchscreen (Pilihan Paling Awet 7–10 Tahun)

- **Kelebihan:** Sistem pendingin pasif (_Fanless_) mencegah debu toko/gudang masuk ke dalam mesin, memperpanjang usia komponen motherboard & SSD.
- **Komponen:**
  - Mini PC Fanless Intel N100 / Core i5, RAM 8GB/16GB, SSD 256GB.
  - Monitor POS Touchscreen 15.6" (_Posiflex_ / _Eyoyo_ / _AOC_).
  - Webcam Eksternal HD (_Logitech C270 / C920_) untuk scan QR/kamera kasir.

---

## 3. 🔫 Barcode & QR Scanner

Aplikasi mengenali scanner sebagai perangkat **USB HID (Human Interface Device / Keyboard Wedge)** sehingga scanner otomatis mengetik barcode dan menekan `Enter` seketika.

### Spesifikasi Rekomendasi:

- **Tipe Sensor:** **2D CMOS Image Sensor** (Wajib 2D agar bisa membaca barcode 1D garis dan 2D QR Code / QRIS / e-wallet di layar HP pelanggan).
- **Mode Scan:** Mendukung _Continuous / Auto-Induction Scan_ (lampu otomatis menyala saat barang mendekat).

### Rekomendasi Model:

1. **Desktop Hands-Free (Meja Kasir Cepat):**
   - _Sunmi 2D Desktop Scanner_, _Honeywell Orbit 7190g_, _Zebra DS9308_, _Kassen 2D Table_.
   - Sangat mempercepat antrean karena kasir tidak perlu memegang scanner.
2. **Handheld USB / Wireless (Fleksibel):**
   - _Kassen KS-605 / KS-606 (Wireless 2.4G)_, _Iware BS-2D_, _Netum W8-X_.
   - Memudahkan scan barang-barang berat/besar di troli tanpa mengangkat barang ke meja.

---

## 4. 💳 NFC / RFID Reader (Member & Staff)

Digunakan untuk:

1. **Kartu Member Loyalitas (Loyalty Points):** Tap kartu untuk panggil data pelanggan secara instan.
2. **Absensi & Login Kasir (Security PIN Override):** Tap kartu staf untuk login ke POS.

### Spesifikasi & Tipe:

- **Frekuensi:** **13.56 MHz High Frequency (HF)**.
- **Standar Kartu:** ISO/IEC 14443 Type A/B, MIFARE Classic 1K/4K, MIFARE Ultralight, NTAG213/215/216.
- **Protokol:** USB CCID / USB HID Emulation (Plug and Play mengeluarkan UID kartu seperti ketikan keyboard).

### Rekomendasi Hardware:

- **ACS ACR122U USB NFC Reader:** Standar internasional, membaca kartu Mifare dan e-money secara stabil.
- **USB RFID/NFC 13.56MHz Emulation Reader (Plug & Play):** Langsung mengeluarkan UID angka ke input form pelanggan / login tanpa perlu driver tambahan.

---

## 5. 📱 Sunmi L2ks (Handheld Mobile Computer / PDA)

**Sunmi L2ks** adalah perangkat PDA / Smart Mobile Computer berbasis Android yang dirancang khusus untuk operasional retail dan pergudangan berat.

### A. Spesifikasi Utama Sunmi L2ks:

- **OS:** Sunmi OS (Android 11 Enterprise).
- **Processor & Memori:** Octa-Core 1.8GHz, RAM 3GB/4GB, ROM 32GB/64GB.
- **Scanner Engine:** **Zebra / Honeywell Professional 1D/2D Scan Engine** (mampu scan jarak jauh, barcode robek, gelap, dan sangat cepat).
- **Baterai:** 5000 mAh Removable Battery (tahan 12–16 jam shift kerja).
- **Durabilitas:** **IP68 Rating** (tahan air, debu, dan jatuh dari ketinggian 1.8 meter ke lantai beton).
- **Konektivitas:** Wi-Fi Dual Band (2.4G/5G), 4G LTE, Bluetooth 5.0 BLE, NFC.

### B. Peran Sunmi L2ks dalam Ekosistem POS Ini:

1. **Stok Opname Cepat (Stock Audit):**
   - Karyawan berjalan di lorong toko/gudang untuk scan seluruh barcode barang.
2. **Penerimaan Barang Masuk (Restock / Goods Receipt):**
   - Memvalidasi surat jalan supplier dengan memindai dus barang yang datang secara massal.
3. **Pengecekan Harga (Mobile Price Checker):**
   - Kasir / staf lantai toko dapat mengecek harga terkini di rak barang langsung di depan pelanggan.
4. **Integrasi Data dengan POS Desktop:**
   - Data hasil scan dari Sunmi L2ks dapat disinkronkan ke Desktop POS melalui:
     - **Export/Import JSON Database** (Menu _Backup & Restore_).
     - **Local REST API / Wi-Fi Sync** yang terhubung ke SQLite Desktop POS.

---

## 6. 🔌 Topologi & Diagram Koneksi Perangkat

```
                       ┌──────────────────────────────────────────────┐
                       │           🖥️ MESIN POS DESKTOP               │
                       │   (Mini PC Fanless / All-in-One POS)        │
                       │   - OS: Windows 10/11 64-bit                 │
                       │   - Engine: Electron + SQLite Local DB       │
                       │   - Branding: SakuPOS - Retail         │
                       └───────┬──────────────┬──────────────┬────────┘
                               │              │              │
         ┌─────────────────────┼──────────────┼──────────────┼─────────────────────┐
         │ (USB / RJ11)        │ (USB HID)    │ (USB HID)    │ (USB / Built-in)    │ (Wi-Fi Local Sync)
         ▼                     ▼              ▼              ▼                     ▼
┌──────────────────┐  ┌────────────────┐ ┌──────────┐ ┌─────────────┐   ┌───────────────────┐
│ 🖨️ Thermal 80mm  │  │ 🔫 Barcode 2D  │ │ 💳 NFC   │ │ 📷 HD Camera│   │ 📱 Sunmi L2ks     │
│ + Cash Drawer    │  │    Scanner     │ │   Reader │ │   (Webcam)  │   │   (Handheld PDA)  │
│ (Cetak Struk)    │  │ (Scan Produk)  │ │ (Member) │ │ (QRIS/Staff)│   │ (Stok Opname/Gudang)│
└──────────────────┘  └────────────────┘ └──────────┘ └─────────────┘   └───────────────────┘
```

---

## 💡 Ringkasan Rekomendasi Paket Siap Pakai

| Perangkat            | Pilihan Rekomendasi                                                                                         | Estimasi Kategori      |
| :------------------- | :---------------------------------------------------------------------------------------------------------- | :--------------------- |
| **Mesin POS**        | **Mini PC Fanless (Intel N100, 8GB, SSD 256GB) + Touch 15.6"** _atau_ **Sunmi D3 PRO / Telpo C1 (Windows)** | All-in-One / Modular   |
| **Printer Struk**    | **Epson TM-T82X (80mm USB)** _atau_ **Xprinter XP-Q200 (80mm Auto-Cutter)**                                 | Direct Thermal 80mm    |
| **Scanner Kasir**    | **Sunmi 2D Desktop Hands-Free** _atau_ **Kassen KS-605 2D USB**                                             | 2D CMOS Image Scanner  |
| **NFC Reader**       | **ACR122U USB NFC Reader (13.56 MHz)**                                                                      | ISO 14443A / Mifare    |
| **Perangkat Mobile** | **Sunmi L2ks Handheld Computer (Zebra 2D Engine)**                                                          | Industrial PDA Android |
| **Laci Uang**        | **Cash Drawer RJ-11 Metal (4-5 Slot Uang Kertas)**                                                          | Terkoneksi ke Printer  |
