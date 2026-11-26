# POS 100% lokal dengan SQLite

Tanggal: 2026-11-26

## Tujuan

Retail POS berjalan tanpa jaringan. Login, katalog, kasir, shift, laporan, riwayat, dan retur membaca serta menulis SQLite. Tidak ada panggilan ke `api-sso.eigernature.com` atau `api-eagle.eigernature.com`.

Wristband dihilangkan. Tunai, QRIS, kartu, kredit, dan UPI tetap, dan semuanya diselesaikan di mesin kasir.

## Keputusan

- UI hanya berbicara dengan batas lokal. Batas itu dibagi lima modul: `localAuth`, `localCatalog`, `localCheckout`, `localReports`, dan `masterDataImport`.
- Mesin penyimpanan adalah SQLite sungguhan yang sudah ada di proses utama Electron: `node:sqlite` pada file `userData/App_mart_pos.sqlite` (`electron/db/database.js`, `electron/main.js`). Jangan menambah `better-sqlite3`.
- `src/db/sqliteStorage.ts` hari ini menyimpan JSON di `localStorage` dan bukan sumber data lagi setelah irisan pertama selesai.
- Saat `bun run dev` di browser, plugin Vite development membuka file `data/pos.dev.sqlite` dengan `node:sqlite` yang sama. Plugin ini tidak ikut build produksi. Renderer memanggil IPC Electron, atau `POST /__pos-dev/db` dengan perintah bernama bila IPC tidak ada. Pilihan transport ada di dalam batas lokal, bukan di komponen UI.
- Data bisnis lama di `localStorage` disalin sekali: produk, penjualan beserta item, karyawan, outlet/cabang, promo, metode bayar, dan sesi kasir yang sedang terbuka. Kunci antrian sync dan token SSO tidak disalin. Baris yang sudah ada di SQLite tidak ditimpa. Setelah salinan selesai, tulis `app_meta.localstorage_migrated_at`.
- Uang disimpan sebagai integer Rupiah, mengikuti tabel `sales` dan `products` yang sudah ada.
- Tabel `transaction_outbox` dan `product_sync_meta` tidak dihapus pada migrasi ini. Kasir tidak menulis baris outbox baru dan tidak membaca status sync.

## Arsitektur

```
UI (PIN, kasir, impor, laporan)
        |
        v
batas lokal (localAuth, localCatalog, localCheckout, localReports, masterDataImport)
        |
        +-- Electron: IPC -> electron/db/database.js -> App_mart_pos.sqlite
        |
        +-- vite dev: POST /__pos-dev/db -> data/pos.dev.sqlite
```

Komponen React tidak mengimpor layanan SSO, ERP, atau `*Api.service`. Operasi yang mengubah stok, penjualan, dan retur berjalan dalam satu transaksi SQL.

## Skema

Migrasi berikutnya adalah versi 4, setelah migrasi 1–3 yang sudah ada.

Tabel yang sudah ada dan tetap dipakai: `sales`, `sale_items`, `products`.

Kolom tambahan:

- `products`: `retail_final_price_idr`, `tax_percent`, `min_stock_level`, `branch_id`
- `sales`: `cashier_id`, `shift_id`, `promotion_id`, `branch_id`

`sales.erp_sync_status` diisi `local` untuk penjualan baru.

Tabel baru:

- `outlets` — id, name, code, address, phone, is_primary
- `employees` — id, name, phone, address, role, pin, status, branch_id, nik, jabatan, joining_date
- `payment_methods` — id, code, name, is_active. `code` salah satu dari `cash`, `qris`, `card`, `credit`, `upi`
- `promotions` — id, name, code, type, value, min_order_amount, max_discount_amount, start_date, end_date, is_active
- `cash_shifts` — id, cashier_id, outlet_id, opening_balance_idr, expected_cash_idr, counted_cash_idr, variance_idr, opened_at, closed_at, notes
- `cash_movements` — id, shift_id, sale_id, kind, amount_idr, created_at
- `sale_returns` — id, sale_id, cashier_id, refund_idr, created_at, notes
- `sale_return_items` — id, return_id, sale_item_id, product_id, quantity, refund_idr
- `app_session` — satu baris: employee_id, unlocked_at
- `app_meta` — key, value, termasuk `localstorage_migrated_at`

Jika `payment_methods` kosong setelah migrasi, isi lima metode default: Tunai, QRIS, Kartu, Kredit, UPI. Jika `employees` kosong, salin karyawan seed yang sekarang ada di `sqliteStorage.ts` supaya PIN tetap bisa membuka aplikasi sebelum impor pertama.

## Login dan sesi

`localAuth.login(pin)` mencocokkan PIN persis dengan karyawan `Active`. PIN berpanjang 4 digit. PIN yang salah atau karyawan nonaktif ditolak dengan pesan "PIN tidak valid." Tidak ada permintaan jaringan dan tidak ada token.

Layar kunci mengirim PIN saat Enter atau saat digit keempat masuk. Tombol login web SSO dihapus.

Sukses login menulis `app_session` dan membuka dialog shift bila kasir itu belum punya shift terbuka di outlet aktif. Saldo awal disimpan di `cash_shifts`. Buka dan tutup shift tidak memanggil API.

Logout mengosongkan `app_session` dan kembali ke layar kunci. Menu mengikuti `EmployeeRole` yang sudah ada di `src/types.ts`.

Kunci SSO di `localStorage` (`eal_erp_token`, `eal_sso_token`, `eal_auth_user`, `eal_auth_roles`, `eal_company_id`, `eal_selected_outlet`) dihapus saat login lokal pertama dan saat logout.

## Impor master data

Format kanonis adalah satu file JSON:

```json
{
  "outlets": [],
  "employees": [],
  "products": [],
  "paymentMethods": [],
  "promotions": []
}
```

Lima file CSV dengan kolom yang sama juga diterima. CSV dipilih bersamaan dalam satu aksi impor.

Impor bersifat semua-atau-tidak-sama-sekali. Validasi seluruh file dulu. Satu baris rusak membatalkan impor dan tidak menulis apa pun. Pesan error menyebut nama bagian dan nomor baris.

Aturan:

- Upsert berdasarkan `id`.
- `employees.pin` unik, 4 digit, dan `branch_id` harus sudah ada di file atau di database.
- `products.branch_id` mengikuti aturan yang sama. Produk wajib punya `name`, `barcode` atau `sku`, `sellingPrice`, `quantity`, dan `category`.
- `paymentMethods.code` hanya `cash`, `qris`, `card`, `credit`, `upi`. Kode `wristband` ditolak.
- Promo disimpan di `promotions` dan dibaca kasir dari situ.
- Layar impor hanya untuk peran Owner dan Manager. Sebelum menulis, tampilkan jumlah baris per bagian.

## Kasir, pembayaran, dan shift

`localCheckout` membaca produk dari `localCatalog`. Sebelum bayar, setiap baris harus punya stok cukup dan harus ada outlet aktif serta shift terbuka. Keranjang kosong ditolak.

Pembayaran yang berhasil menjalankan satu transaksi SQL:

1. sisipkan `sales` dan `sale_items`
2. kurangi `products.quantity`
3. untuk tunai, catat penerimaan dan kembalian di `cash_movements`
4. kaitkan penjualan ke shift terbuka
5. naikkan nomor struk lokal yang sudah ada (`{prefix}-{tahun}-####`)
6. jangan tulis `transaction_outbox`

Metode bayar yang aktif berasal dari `payment_methods`. Perilaku masing-masing:

- Tunai: kasir memasukkan uang diterima, kembalian dihitung lokal.
- QRIS dan UPI: QR dibuat di perangkat dari pengaturan toko. Kasir menekan "Sudah dibayar". Tidak ada polling gateway.
- Kartu dan kredit: dicatat lokal. Kode persetujuan opsional diketik kasir. Tidak ada panggilan API EDC.
- Wristband: tombol, modal, dan layanan koin dihapus.

Tutup shift menghitung uang tunai yang diharapkan dari penjualan tunai shift itu, menyimpan uang yang dihitung kasir, dan menyimpan selisihnya.

## Laporan, riwayat, dan retur

`localReports` hanya membaca SQLite.

- Riwayat penjualan: filter tanggal, kasir, metode bayar, dan nomor struk. Detail menampilkan item. Tidak ada id ERP.
- Retur sebagian: kuantitas retur tidak boleh melebihi sisa item pada struk. Transaksi yang sama mengembalikan stok dan menyimpan `sale_returns` serta `sale_return_items`.
- Laporan kasir harian: shift, total tunai, total non-tunai, uang yang diharapkan, uang dihitung, dan selisih.
- Barang terjual: agregasi `sale_items` pada rentang tanggal.
- Dasbor: penjualan hari ini, jumlah transaksi, dan produk teratas.
- Ekspor CSV dari laporan yang sedang tampil. Rentang kosong menampilkan keadaan kosong, bukan error.

## Yang dihapus

Setelah UI tidak lagi mengimpornya, hapus layanan dan jalur SSO/ERP berikut:

- `src/services/ssoAuthService.ts`, `electron/sso/sso-manager.js`, dan IPC login SSO di `electron/main.js` serta `electron/preload.js`
- `employeeAuthApi.service.ts` untuk login PIN jarak jauh
- klien HTTP ERP dan layanan fetch: produk, sync produk, push katalog, penjualan, sync penjualan, outlet, shift, riwayat, laporan, dasbor, promo, stok masuk, retur, master data, health check, stok ERP, EDC API, dan `eigerCoinApi.service.ts`
- panel laporan yang memanggil endpoint ERP, badge sync, dan health monitor jaringan

Penghasil QR UPI lokal (`paymentService.ts`) tetap.

Variabel lingkungan SSO dan ERP tidak dibaca lagi saat runtime. Jangan mengandalkan nilainya untuk membuka aplikasi.

## Penanganan error

- PIN salah atau karyawan nonaktif: "PIN tidak valid."
- Impor gagal: tidak ada penulisan, sebut bagian dan nomor baris.
- Stok tidak cukup, tidak ada outlet aktif, tidak ada shift terbuka, atau keranjang kosong: tolak pembayaran dan jelaskan penyebabnya.
- Retur melebihi sisa kuantitas: tolak baris itu.
- Database belum siap: tampilkan gagal buka database dan jangan lanjut ke kasir.
- `SQLITE_BUSY` mengikuti `busy_timeout` 5000 ms yang sudah ada. Jika tetap gagal, tampilkan pesan coba lagi. Jangan mengantri ke server.

## Pengujian

- PIN benar membuka sesi. PIN salah, PIN nonaktif, dan PIN bukan 4 digit ditolak tanpa jaringan.
- Migrasi `localStorage` hanya berjalan sekali dan tidak menimpa baris SQLite yang sudah ada.
- Impor valid menulis kelima bagian. Satu baris rusak tidak menulis apa pun. Kode `wristband` ditolak.
- Pembayaran tunai mengurangi stok, menulis penjualan, dan mengisi shift dalam satu transaksi. Kegagalan di tengah mengembalikan stok.
- QRIS, UPI, kartu, dan kredit membuat penjualan lokal tanpa fetch.
- Retur sebagian mengembalikan stok dan menolak kuantitas berlebih.
- Laporan harian dan barang terjual dihitung dari baris SQLite.
- Pemeriksaan impor: komponen UI tidak mengimpor `ssoAuthService` atau berkas `*Api.service`.

## Urutan implementasi

1. Driver SQLite, migrasi versi 4, migrasi sekali dari `localStorage`, dan pengalihan persistensi `sqliteStorage` ke file SQLite. UI yang masih memanggil `sqliteDB` tetap jalan, tetapi datanya ada di file. Modul batas lokal sudah bisa memilih IPC atau `POST /__pos-dev/db`.
2. `localAuth`, layar PIN, dan buka shift lokal.
3. `localCheckout`, lima metode bayar, dan penghapusan wristband dari kasir.
4. `masterDataImport` untuk JSON dan CSV.
5. `localReports` untuk riwayat, retur, laporan, dan dasbor.
6. Hapus layanan SSO/ERP yang tidak terpakai, berhentikan pembacaan URL SSO/ERP, dan hentikan penulisan `localStorage` untuk data bisnis.

Irisan 2–5 memindahkan layar terkait ke modul batas lokal. Setelah irisan 1, `bun run dev` dan Electron sama-sama memakai file SQLite.

## Di luar cakupan

- Wristband, saldo koin, dan NFC pembayaran.
- Login SSO, OAuth, dan menu dari IdP.
- Sinkronisasi penjualan, produk, shift, atau laporan ke ERP.
- Polling status pembayaran ke gateway.
- Menghapus tabel `transaction_outbox`.
- Mengganti skema uang integer Rupiah.
