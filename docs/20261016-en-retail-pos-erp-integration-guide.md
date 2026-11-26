# Panduan Integrasi FE — en-retail-pos × eal-erp

**Audience:** tim FE en-retail-pos, QA, integrator API  
**Backend:** eal-erp + eal-rbac-api (SSO)  
**Dokumen terkait:**

- Preview arsitektur + **matriks sync fitur**: [`../previews/20261015-en-retail-pos-erp-api-integration-preview.html`](../previews/20261015-en-retail-pos-erp-api-integration-preview.html) (tab **Status Sync**)
- Postman: [`../postman/en-retail-pos-erp.postman_collection.json`](../postman/en-retail-pos-erp.postman_collection.json)
- Environment dev: [`../postman/en-retail-pos-erp-dev.postman_environment.json`](../postman/en-retail-pos-erp-dev.postman_environment.json)
- SSO Postman: [`../postman/POSTMAN-SSO-AUTH-SETUP.md`](../postman/POSTMAN-SSO-AUTH-SETUP.md)
- Referensi implementasi login PIN (Electron): `eal-pos/electron/main/index.ts` (`start-sso-pin-login`)

> **Catatan:** Repo ini mendokumentasikan kontrak dan alur. Patch kode `en-retail-pos` dilakukan tim FE; baseline saat ini masih **PIN 4 digit lokal SQLite** (`PinLockModal`) dan checkout wristband **tanpa** `POST /pos-sales` terlebih dahulu — lihat §10 gap wajib diperbaiki.

---

## 1. Tujuan

Menghubungkan terminal **en-retail-pos** ke **eal-erp** sebagai source of truth untuk:

| Domain                 | ERP                                  | Auth disarankan                                  |
| ---------------------- | ------------------------------------ | ------------------------------------------------ |
| Login kasir            | SSO PIN → JWT ERP                    | SSO (main/Electron) + Bearer                     |
| Katalog & harga retail | `GET /products/all-type`             | Eagle **atau** JWT                               |
| Stok tampilan POS      | `products.stock`, `product-stock`    | JWT (opsional Eagle jika endpoint publik tenant) |
| Gudang / SOH           | `inventory-warehouse/*`              | JWT                                              |
| Transaksi              | `POST /pos-sales` → `payment-by-trx` | **Eagle** (tenant headers)                       |
| Wristband / Store Coin   | `wristbands/*`, redenom config       | Eagle                                            |
| Shift & laporan        | `cashier-shifts`, `report/pos/*`     | JWT                                              |

Envelope standar ERP: `{ "statusCode", "message", "data", "meta?" }`. Field JSON API **snake_case**; mapper FE → camelCase di layer service/hook.

---

## 2. Environment

### 2.1 Renderer (Vite) — `.env`

Salin dari `en-retail-pos/.env.example` dan tambahkan:

| Variabel                          | Wajib          | Keterangan                                                                                          |
| --------------------------------- | -------------- | --------------------------------------------------------------------------------------------------- |
| `VITE_API_URL`                    | Ya             | Base ERP, contoh `https://api.example.com/api`                                     |
| `VITE_EAL_APP_NAME`               | Ya (Eagle)     | Tenant, contoh `RETAILPOS`                                                                        |
| `VITE_EAL_API_KEY`                | Ya             | Pertahankan karakter `$` jika ada                                                                   |
| `VITE_EAL_APP_KEY`                | Ya             | App key tenant                                                                                      |
| `VITE_STORE_COIN_PAYMENT_METHOD_ID` | Opsional       | UUID atau key metode bayar, default `wristband`                                                     |
| `VITE_OUTLET_ID`                  | Disarankan     | UUID outlet terminal (fallback jika SSO tidak mengembalikan outlet)                                 |
| `VITE_SALES_CHANNEL`              | Disarankan     | Default `retail`                                                                                    |
| `VITE_API_URL_SSO`                | Ya (login SSO) | Base SSO **tanpa** `/api` di akhir path fetch — lihat §3.2 (eal-pos: host + `/api/direct-auth/...`) |

Referensi header tenant: `en-retail-pos/src/services/AppCoinApi.service.ts`.

### 2.2 Main process (Electron) — rahasia OAuth

**Jangan** taruh `OAUTH_CLIENT_SECRET` di Vite/renderer. Pola eal-pos:

| Variabel (main)         | Keterangan                                                             |
| ----------------------- | ---------------------------------------------------------------------- |
| `OAUTH_CLIENT_ID`       | OAuth app SSO untuk app retail (sama dengan Postman `oauth_client_id`) |
| `OAUTH_CLIENT_SECRET`   | Plain secret dari SSO Apps                                             |
| `ERP_API_URL`           | Sama dengan `VITE_API_URL` (tanpa trailing slash opsional)             |
| `ERP_SSO_EXCHANGE_PATH` | Default `/api/auth/sso/exchange`                                       |
| `VITE_API_URL_SSO`      | Host SSO untuk `POST .../api/direct-auth/sign-in/pin`                  |

Prasyarat infra: `client_id` retail terdaftar di **ALLOWED_SSO_CLIENT_IDS** di eal-erp; user kasir punya PIN di SSO dan role/permission POS (mis. `pos:cashier`).

### 2.3 OAuth SSO — Retail POS **DEV** (en-retail-pos)

Credentials aplikasi OAuth di **eal-rbac-api** untuk terminal mart dev. Secret **hanya** di Electron main / Postman environment — jangan commit ke `.env` publik atau log.

| Item                                              | Nilai                                                                              |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Nama app**                                      | Retail POS dev (en-retail-pos)                                                       |
| **SSO base**                                      | `https://api.example.com/api`                                     |
| **`OAUTH_CLIENT_ID` / `oauth_client_id`**         | `lcBJzhWscSFYAJgezFehNBzWeuSklVLD`                                                 |
| **`OAUTH_CLIENT_SECRET` / `oauth_client_secret`** | `xHcPeJFImnTWKMNoYKnVgCGKQapyDrjg`                                                 |
| **Exchange ERP**                                  | `POST {VITE_API_URL}/auth/sso/exchange?client_id=lcBJzhWscSFYAJgezFehNBzWeuSklVLD` |

Sudah prefilled di [`en-retail-pos-erp-dev.postman_environment.json`](../postman/en-retail-pos-erp-dev.postman_environment.json). Production/Eagle memakai OAuth app terpisah — jangan reuse secret dev di prod.

### 2.4 Tenant Eagle — Retail POS **DEV** (checkout / wristband)

Header integrasi tenant untuk `POST /pos-sales`, `payment-by-trx`, `wristbands/*`, dan sebagian GET katalog. Map ke env Vite / Postman:

| Header HTTP | Env / Postman                    | Nilai dev                              |
| ----------- | -------------------------------- | -------------------------------------- |
| `app-name`  | `VITE_EAL_APP_NAME` / `app_name` | `RETAILPOS`                          |
| `api-key`   | `VITE_EAL_API_KEY` / `api_key`   | `$2b$10$6sSMCbkyed7ZEllNeD2gR.`        |
| `app-key`   | `VITE_EAL_APP_KEY` / `app_key`   | `c40a01b7-9940-4e55-b230-e45ef48dd59c` |

**Penting:** `api-key` mengandung `$` — di `.env` jangan di-quote salah; di Postman paste apa adanya. Prefilled di environment Postman dev.

### 2.5 User SSO dev — karyawan Retail POS (PIN login)

Di-import dari backup mart ke **`dev-eal-sso.users`** (2026-10-16) via `docs/scripts/mart-employees-import-sso.py`. PIN backup 4 digit di-pad menjadi **6 digit** untuk `POST …/direct-auth/sign-in/pin`. **Belum ada role** (`user_companies` kosong) — assign permission POS di Admin RBAC sebelum exchange ERP / operasi JWT penuh.

| Nama                         | Legacy ID | Role (backup lokal) | SSO PIN  | Email SSO (dev)                                    | NIK    |
| ---------------------------- | --------- | ------------------- | -------- | -------------------------------------------------- | ------ |
| Admin Toko                   | EMP-01    | Owner               | `001234` | `retail.emp01.001234@example.local` | —      |
| Kavitha S (Head Cashier)     | EMP-02    | Cashier             | `001111` | `retail.emp02.001111@example.local` | —      |
| Ramesh Gowda (Stock Manager) | EMP-03    | Inventory Staff     | `002222` | `retail.emp03.002222@example.local` | —      |
| Rahayu                       | EMP-04    | Cashier             | `003201` | `retail.emp04.003201@example.local` | —      |
| Admin Toko             | EMP-01    | Owner               | `007788` | `retail.emp01.007788@example.local` | —      |
| Jaka Saputra                 | EMP-02    | Manager             | `001702` | `retail.emp02.001702@example.local` | 260572 |
| Siti Rahayu                  | EMP-03    | Cashier             | `001122` | `retail.emp03.001122@example.local` | 260717 |
| Adinda Delia Putri           | EMP-04    | Cashier             | `001123` | `retail.emp04.001123@example.local` | —      |
| Siti Nandita Febriani        | EMP-05    | Cashier             | `001124` | `retail.emp05.001124@example.local` | —      |
| Sismelati Kartika            | EMP-06    | Cashier             | `001125` | `retail.emp06.001125@example.local` | 261120 |
| Syalkha Raihan Ramadhan      | EMP-07    | Cashier             | `001126` | `retail.emp07.001126@example.local` | 260679 |
| Muhammad Maulana             | EMP-08    | Inventory Staff     | `001127` | `retail.emp08.001127@example.local` | —      |
| Fathin Abdurrahim            | EMP-09    | Cashier             | `001128` | `retail.emp09.001128@example.local` | —      |

**Uji Postman:** folder Auth → A1 PIN sign-in — body `{ "pin": "007788" }` + header `x-client-id` / `x-client-secret` dari §2.3.

**Re-import / tambah user:** salin `mart-sso-employees-import.env.example` → `mart-sso-employees-import.env`, lalu `python docs/scripts/mart-employees-import-sso.py --execute` (skip jika email sudah ada).

---

## 3. Auth — Eagle, JWT, dan SSO PIN

### 3.1 Dua mode HTTP

| Mode               | Header                                                             | Dipakai untuk                                                   |
| ------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------- |
| **Eagle / tenant** | `app-name`, `api-key`, `app-key`, `Content-Type: application/json` | Checkout, wristband, beberapa GET katalog (selaras FE existing) |
| **JWT kasir**      | `Authorization: Bearer {erp_jwt}`                                  | Products admin, inventory gudang, shift, laporan                |

Checkout retail **tetap Eagle** meskipun kasir sudah login JWT — kecuali tim memutuskan unify ke JWT dan backend mengizinkan guard yang sama (saat ini integrasi mart mengikuti pola Eagle untuk `pos-sales`).

### 3.2 Alur login kasir — SSO PIN (target FE)

Ganti verifikasi `sqliteDB.verifyEmployeePin` (4 digit lokal) dengan alur terpusat SSO, **mirror eal-pos**:

```mermaid
sequenceDiagram
  autonumber
  actor Kasir
  participant UI as en-retail-pos UI
  participant Main as Electron main
  participant SSO as eal-rbac-api
  participant ERP as eal-erp

  Kasir->>UI: Masukkan PIN (6 digit SSO)
  UI->>Main: IPC start-sso-pin-login(pin)
  Main->>SSO: POST /api/direct-auth/sign-in/pin
  Note over Main,SSO: x-client-id, x-client-secret (main only)
  SSO-->>Main: access_token (OAuth)
  Main->>ERP: POST /api/auth/sso/exchange?client_id=...
  Note over Main,ERP: Authorization Bearer OAuth access_token
  ERP-->>Main: access_token (JWT ERP) + user
  Main->>SSO: GET /api/auth/oauth2/user-context (optional)
  SSO-->>Main: permissions, outlets[]
  Main-->>UI: erp JWT, user, outlets, permissions
  UI->>UI: Simpan session, set outlet aktif
```

**Langkah 1 — SSO PIN**

- **URL:** `POST {sso_host}/api/direct-auth/sign-in/pin`  
  Contoh dev: `https://api.example.com/api/direct-auth/sign-in/pin`
- **Headers:**

| Header            | Nilai                   |
| ----------------- | ----------------------- |
| `Content-Type`    | `application/json`      |
| `x-client-id`     | `{OAUTH_CLIENT_ID}`     |
| `x-client-secret` | `{OAUTH_CLIENT_SECRET}` |

- **Body:**

```json
{ "pin": "007788" }
```

(PIN dev contoh: Admin Toko — daftar lengkap §2.5.)

- **Response 200 (OAuth2):** gunakan field **`access_token`** (bukan `token` session Better Auth).

```json
{
  "access_token": "…",
  "refresh_token": "…",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "openid profile email offline_access"
}
```

- **Error:** `401` PIN salah; `403` user banned / tidak punya akses client; `400` header client kosong.

**Catatan panjang PIN:** API SSO mendefinisikan **minimal 6 digit** (`DirectSignInWithPinDto`). UI saat ini 4 digit lokal — FE harus ubah keypad + validasi ke 6 digit (koordinasi dengan PIN yang di-set di SSO Admin).

**Langkah 2 — Exchange JWT ERP**

- **URL:** `POST {VITE_API_URL}/auth/sso/exchange?client_id={OAUTH_CLIENT_ID}`
- **Headers:** `Authorization: Bearer {sso_access_token}` (OAuth, bukan JWT ERP)
- **Body:** kosong

**Response 200:**

```json
{
  "access_token": "eyJ…",
  "user": {
    "id": "uuid",
    "name": "Kasir Retail",
    "email": "kasir@…",
    "roles": [
      {
        "company_id": "…",
        "company_code": "…",
        "company_name": "…",
        "role_name": "Cashier",
        "department_id": null,
        "division_id": null
      }
    ],
    "company_id": "51087f8e-e282-43d6-8280-d428c7c4bc52",
    "department_id": null,
    "outlet_id": null
  }
}
```

Simpan **`access_token`** sebagai JWT ERP untuk request §5.2–5.4. Decode expiry di FE atau refresh via SSO refresh token (fase 2).

**Langkah 3 — User context (disarankan)**

- **URL:** `GET {sso_host}/api/auth/oauth2/user-context`
- **Headers:** `Authorization: Bearer {sso_access_token}`

**Response (contoh):**

```json
{
  "permissions": ["pos:cashier", "pos:…"],
  "outlets": [
    { "id": "9b11c5fd-53ec-4a01-a558-205364f9fba3", "name": "Retail POS" }
  ]
}
```

Aturan outlet (sama eal-pos main):

- `outlets.length === 1` → auto `selectedOutlet`
- `outlets.length > 1` → kasir pilih di setting terminal
- Fallback: `VITE_OUTLET_ID`

**Alternatif QA — email/password:** `POST {sso}/api/direct-auth/sign-in` body `{ "email", "password" }` + header client yang sama → lanjut exchange ERP (Postman folder **0.1**).

### 3.3 Penyimpanan session FE

| Data                               | Where                            | Keterangan                   |
| ---------------------------------- | -------------------------------- | ---------------------------- |
| ERP JWT                            | secure storage / encrypted local | Header Bearer                |
| SSO OAuth token                    | main process only                | Refresh / user-context       |
| `user`, `permissions`, `outlet_id` | Zustand atau SQLite session      | Ganti `setCurrentUser` lokal |
| Eagle keys                         | `.env` / config                  | Tetap untuk checkout         |

**401 JWT:** interceptor logout + tampilkan login PIN (jangan campur dengan 401 Eagle checkout).

---

## 4. Alur aplikasi (end-to-end)

```text
1. Login PIN SSO → JWT + outlet
2. (Opsional) GET /cashier-shifts/active → buka shift jika belum ada
3. Sync katalog: GET /products/all-type?outlet_id&sales_channel=retail
   → cache SQLite: simpan products.id (UUID ERP), harga, stok tampilan
4. Kasir scan/barcode → cart lokal
5. Checkout:
   a. POST /pos-sales (unpaid, items[], outlet_id)  ← wajib sebelum bayar
   b. POST /pos-sales/payment-by-trx (trx_code dari step a)
   c. GET /pos-sales/by-trx/{trx_code} verifikasi paid
6. Mirror struk ke SQLite (nomor struk, trx_code ERP, ref_code lokal)
```

Stok setelah sale paid: ERP kurangi `product_stock` (+ sync inventory 1:1 jika produk punya recipe/item).

---

## 5. Kontrak API — request & response (integrasi FE)

Base: `{{base_url}}` = `VITE_API_URL`. Semua contoh body **snake_case**.

### 5.0 Error envelope

```json
{
  "statusCode": 400,
  "message": "Validation failed",
  "data": null
}
```

atau array pesan validasi di `message`. Tampilkan `message` ke kasir; log detail di main/logger.

---

### 5.1 Auth (SSO + ERP)

| Step         | Method | Path                                 | Auth               |
| ------------ | ------ | ------------------------------------ | ------------------ |
| PIN login    | POST   | `{sso}/api/direct-auth/sign-in/pin`  | x-client-id/secret |
| Email login  | POST   | `{sso}/api/direct-auth/sign-in`      | x-client-id/secret |
| ERP exchange | POST   | `/auth/sso/exchange?client_id=`      | Bearer OAuth       |
| User context | GET    | `{sso}/api/auth/oauth2/user-context` | Bearer OAuth       |

(Lihat §3.2 untuk body/response.)

---

### 5.2 Config & katalog (Eagle atau JWT)

#### GET `/pos-sales/config`

**Headers:** Eagle tenant.

**Response `data` / root:**

```json
{
  "redenomination": {
    "enabled": true,
    "rate": 1000,
    "label": "Store Coin"
  }
}
```

FE: `AppCoinApiService.getConfig()` — map ke `RedenominationConfig`.

#### GET `/products/all-type`

**Query:**

| Param           | Wajib       | Contoh      |
| --------------- | ----------- | ----------- |
| `outlet_id`     | Ya          | UUID outlet |
| `sales_channel` | Ya (retail) | `retail`    |

**Headers:** Eagle (existing) atau Bearer JWT.

**Response:** struktur bertingkat per **product type** → array produk (id UUID, name, price, stock, barcode, dll.). FE wajib persist **`id`** sebagai `erp_product_id` di SQLite; jangan generate `PRD-*` lokal untuk item yang sudah di ERP.

#### GET `/payment-methods`

**Query:** `outlet_id`, `usable_in=retail`, `limit=50`

**Response:** list metode bayar; wristband/Store Coin: `payment_method_id` = env `VITE_STORE_COIN_PAYMENT_METHOD_ID` atau key `wristband`.

---

### 5.3 Products & stok POS (JWT)

#### GET `/products`

**Query:** `company_id`, `outlet_id`, `sales_channel`, `page`, `limit`, `sort_by`, `sort_order`

**Response:**

```json
{
  "statusCode": 200,
  "message": "…",
  "data": [ { "id", "name", "sku", "stock", "sale_price", … } ],
  "meta": { "total", "page", "limit" }
}
```

Filter `company_id` mengacu ke **`product_types.company_id`** — pastikan type company ter-scope (mart dev sudah di-ETL).

#### GET `/products/{product_id}`

Detail satu produk.

#### GET `/product-stock/sum/{product_id}`

Agregat ledger stok POS untuk produk.

#### PUT `/products/{product_id}/assign-outlets`

**Body:**

```json
{ "outlet_ids": ["9b11c5fd-53ec-4a01-a558-205364f9fba3"] }
```

Admin/ops — jarang di terminal kasir.

---

### 5.4 Inventory gudang (JWT)

Prefix controller: `/inventory-warehouse/…`

#### GET `/inventory-warehouse/warehouses`

**Query:** `company_id`, `page`, `limit`

#### GET `/inventory-warehouse/warehouses/{warehouse_id}`

#### GET `/inventory-warehouse/stock`

**Query:** `company_id`, `warehouse_id`, `page`, `limit`, `sort_by`, `sort_order`

**Response row (contoh field):** `id`, `item_id`, `warehouse_id`, `quantity_on_hand`, `item` (nested).

#### GET `/inventory-warehouse/stock/{inventory_stock_id}`

#### POST `/inventory-warehouse/stock/adjust`

**Body:**

```json
{
  "company_id": "51087f8e-e282-43d6-8280-d428c7c4bc52",
  "warehouse_id": "uuid-gudang",
  "item_id": "uuid-item",
  "adjustment_qty": 1,
  "direction": "IN",
  "notes": "Opname / koreksi",
  "transaction_type": "MANUAL_ADJUSTMENT"
}
```

Backend sync ke `products.stock` bila produk punya recipe 1:1 (`product-inventory-sync`).

#### GET `/inventory-warehouse/ledger`

**Query:** `company_id`, `warehouse_id`, `item_id`, `page`, `limit`

Terminal retail biasanya **read-only** SOH; adjust untuk supervisor dengan permission inventory.

---

### 5.5 Checkout retail (Eagle)

#### POST `/pos-sales`

**Headers:** Eagle + `Content-Type: application/json`

**Body (minimal retail):**

```json
{
  "items": [{ "product_id": "uuid-erp", "quantity": 2, "notes": null }],
  "status": "unpaid",
  "outlet_id": "9b11c5fd-53ec-4a01-a558-205364f9fba3",
  "customer_name": "Walk-in",
  "notes": "en-retail-pos",
  "dining_option": null
}
```

**Response `data` (utama):**

```json
{
  "trx_code": "POS-20261016-…",
  "status": "unpaid",
  "total_amount": 50000,
  "coin_total_amount": 50,
  "items": [ … ]
}
```

Simpan `trx_code` — **jangan** buat `EM-{timestamp}` lokal untuk payment ERP.

#### POST `/pos-sales/payment-by-trx`

**Headers:** Eagle, `Idempotency-Key: {uuid v4}`, `Content-Type: application/json`

**Body:**

```json
{
  "trx_code": "POS-…",
  "payment_method_id": "wristband",
  "amount_paid": 50,
  "nfc_code": "A1B2C3D4",
  "enrypted_key": "…",
  "ref_code": "INV-LOCAL-123"
}
```

| Field               | Keterangan                                                |
| ------------------- | --------------------------------------------------------- |
| `amount_paid`       | Untuk wristband: **coin** (setelah redenom), bukan rupiah |
| `enrypted_key`      | Typo historis API — jangan rename di FE                   |
| `payment_method_id` | Key atau UUID dari `/payment-methods`                     |

**Response `data` (contoh):**

```json
{
  "sale": { "trx_code": "…", "status": "paid", "total_amount": … },
  "wallet_balance": 120,
  "remaining_balance": 120
}
```

Ulangi request dengan **Idempotency-Key sama** → tidak double charge.

#### GET `/pos-sales?page&limit&outlet_id&status`

Mengambil riwayat transaksi penjualan terpaginasi dari ERP Cloud:

- Query parameters: `page`, `limit` (atau `lengthPage`), `outlet_id`, `status` (`paid`, `unpaid`, `cancelled`), `search`.
- Diintegrasikan di `SalesHistoryView` dengan automatic fallback ke local SQLite database (`sqliteDB.cacheErpSales`).

#### GET `/pos-sales/by-trx/{trx_code}`

Verifikasi status & rincian lengkap transaksi: line items, summary (subtotal, diskon, tax, grand total), serta rincian metode pembayaran.

#### GET `/pos-sales/{trx_code}/invoice`

Mengambil representasi invoice penjualan resmi dari ERP untuk preview dan pencetakan struk thermal.

#### GET `/pos-sales/payment-by-trx/{trx_code}/status`

Status gateway / payment row.

---

### 5.6 Wristband (Eagle)

#### POST `/wristbands/check-balance-access`

**Body:**

```json
{ "nfc_code": "UID", "enrypted_key": "…" }
```

**Response (setelah unwrap `data`):** `remaining_balance`, `remaining_bonus`, `member` (`id`, `name`), dll. Map ke `WristbandAccount` di `AppCoinApi.service.ts`.

#### PUT `/wristbands/{nfc_code}/topup/balance`

**Body:**

```json
{
  "amount": 100000,
  "coin_amount": 100,
  "payment_method": "cash"
}
```

---

### 5.7 Shift & laporan (JWT)

Siklus lengkap shift kasir telah terintegrasi di `ShiftApiService` (`src/services/shiftApi.service.ts`) dan UI `CashRegisterView` (`src/components/CashRegisterView.tsx`):

#### 1. GET `/cashier-shifts/active`

- **Query:** `?outletId={outletId}` (dengan fallback `GET /cashier-shifts/open/:cashierId`)
- **Fungsi:** Memeriksa shift terbuka kasir di ERP saat login PIN dan saat membuka `CashRegisterView`.
- **Response:** Data shift aktif (`status: "open"`), ID UUID shift, opening balance, dan waktu buka.

#### 2. POST `/cashier-shifts`

- **Body:**
  ```json
  {
    "outlet_id": "9b11c5fd-53ec-4a01-a558-205364f9fba3",
    "outlet_name": "Retail POS",
    "opening_balance": 200000,
    "notes": "Open Shift Kasir POS"
  }
  ```
- **Fungsi:** Membuka shift baru di server ERP dan menduplikasi statusnya ke drawer lokal SQLite.

#### 3. PUT `/cashier-shifts/close/by-cashier`

- **Body:**
  ```json
  {
    "closing_balance": 1500000,
    "closing_notes": "Tutup Shift & Rekonsiliasi EOD"
  }
  ```
- **Fungsi:** Menutup shift aktif kasir yang sedang login di server ERP, mencatat nominal uang fisik akhir, dan menghapus sesi shift aktif dari storage kasir.

#### 4. GET `/cashier-shifts/cashier/:cashierId`

- **Query:** `?page=1&lengthPage=30&outletId={outletId}`
- **Fungsi:** Menampilkan riwayat daftar shift kasir dari server ERP di tab _Server ERP_ pada `CashRegisterView`.

#### 5. GET `/report/pos/daily-cashier`

- **Query:** `outlet_id`
- **Fungsi:** Laporan ringkasan kas harian per outlet kasir.

---

## 6. Pola implementasi FE (layer)

Selaras eal-pos / engineering standards:

```text
constants/erp-api-endpoints.ts   → path registry
services/
  erp-tenant.client.ts           → Eagle headers (checkout, wristband)
  erp-auth.service.ts            → IPC → main SSO (no secret in renderer)
  erp-catalog.service.ts         → all-type, payment-methods
  erp-pos.service.ts             → create sale, payment-by-trx
  erp-inventory.service.ts       → optional SOH read
hooks/
  useRetailAuth.ts               → session, outlet, permissions
  useRetailCatalogSync.ts        → pull ERP → SQLite
  useRetailCheckout.ts           → createSale → pay → verify
types/erp/*.ts                   → DTO snake_case + domain camelCase
mappers/erp-product.mapper.ts
```

- **Komponen:** hanya UI + hook; tidak `fetch` langsung.
- **Electron:** `preload` expose `startSsoPinLogin(pin)` → main process.
- **Idempotency-Key:** generate sekali per attempt payment; reuse saat retry network.
- **Checkout wristband:** urutan **create sale → payment**; hitung `amount_paid` coin dari `coin_total_amount` / redenom config response sale.

---

## 7. Cara pakai Postman

1. Import `docs/postman/en-retail-pos-erp.postman_collection.json`.
2. Import environment **dev** atau **eagle**; pilih environment aktif.
3. Isi secret: `api_key`, `app_key`, `oauth_client_secret`, `cashier_pin` (6 digit) atau email/password.
4. Urutan uji mart dev: **0 Auth → 2 Products → 3 Inventory → 4 Checkout → 5 Wristband**.
5. Detail SSO: [`POSTMAN-SSO-AUTH-SETUP.md`](../postman/POSTMAN-SSO-AUTH-SETUP.md).

| Folder                  | Auth  | Isi                                         |
| ----------------------- | ----- | ------------------------------------------- |
| **0. Auth**             | SSO   | Email atau PIN → `access_token` JWT ERP     |
| **1. Config & Katalog** | Eagle | config, all-type, payment-methods           |
| **2. Products**         | JWT   | list, detail, product-stock, assign outlets |
| **3. Inventory gudang** | JWT   | warehouses, SOH, adjust, ledger             |
| **4. Retail checkout**  | Eagle | create sale → payment → inquiry             |
| **5. Wristband**        | Eagle | balance, top-up                             |
| **6. Shift & Laporan**  | JWT   | active shift, daily cashier                 |

---

## 8. Verifikasi manual (QA)

- [ ] PIN SSO 6 digit → JWT ERP tersimpan; outlet mart benar
- [ ] `GET all-type` → produk punya UUID ERP; stok masuk akal
- [ ] Postman / FE: **create sale** → `trx_code` ERP
- [ ] Payment wristband → `data.sale.status` = `paid`; saldo coin turun
- [ ] Idempotency payment: key sama tidak double-charge
- [ ] (Opsional) SOH gudang selaras `products.stock` setelah adjust
- [ ] 401 JWT → kembali ke layar login PIN

---

## 9. Referensi kode ERP

| Area                     | Path eal-erp                                                          |
| ------------------------ | --------------------------------------------------------------------- |
| SSO exchange             | `src/auth/controller/sso-exchange.controller.ts`                      |
| Create sale DTO          | `src/pos/dto/create-pos-sale.dto.ts`                                  |
| Payment DTO              | `src/pos/dto/payment-pos-sale.dto.ts`                                 |
| POS controller           | `src/pos/controller/pos.controller.ts`                                |
| Direct auth PIN (SSO)    | `eal-rbac-api/src/modules/direct-auth/direct-sign-in.controller.ts`   |
| Stock On Hand            | `src/inventory-werehouse/controller/stock.controller.ts`              |
| Product ↔ inventory sync | `src/common/product-inventory-sync/product-inventory-sync.service.ts` |

Collection FnB lengkap: `docs/postman/eal-pos-cashier.postman_collection.json`.

---

## 10. Gap baseline en-retail-pos (wajib diperbaiki tim FE)

| Area          | Baseline sekarang                  | Target integrasi                                |
| ------------- | ---------------------------------- | ----------------------------------------------- |
| Login         | `PinLockModal` + SQLite 4 digit    | SSO PIN 6 digit + JWT (§3.2)                    |
| Payment coin  | `trx_code` buatan `EM-{timestamp}` | `POST /pos-sales` dulu, pakai `trx_code` ERP    |
| `amount_paid` | Kadang pakai rupiah                | Coin dari sale / redenom                        |
| Katalog       | SQLite seed lokal                  | Sync `all-type`; map `erp_product_id`           |
| Dual client   | Hanya Eagle di `AppCoinApi`        | Tambah Axios/fetch Bearer untuk shift/inventory |

Setelah perbaikan, uji end-to-end di dev dengan environment Postman mart (`company_id` / `outlet_id` di env dev).
