/**
 * Local Offline Storage Engine simulating SQLite schema tables.
 * Fully persistent, zero external dependencies, supports backup/restore as .sqlite / .db / .json.
 */

import {
  installLocalDocumentAdapter,
  readLegacyBusinessDocuments,
  type LocalDocumentAdapter,
} from './localDocumentAdapter';
import { DEFAULT_CUSTOMER_NAME } from '../constants/customer';
import {
  computeInclusiveTaxTotals,
  resolveEffectiveRetailTaxPercent,
  sumCartFinalInclTax,
} from '../utils/productPricing.util';
import {
  clearPosSessionEmployee,
  persistPosSessionEmployee,
  resolvePersistedPosSessionEmployee,
  loadPosSessionEmployee,
} from '../utils/posSessionEmployee.util';
import { isErpListMirrorSale, dedupeSalesById } from '../utils/machineSalesFilter.util';
import {
  ShopSettings,
  DEFAULT_COMPANY_NAME,
  DEFAULT_INCLUSIVE_TAX_NOTE,
  Product,
  Sale,
  SaleItem,
  IncomingStockLog,
  DashboardMetrics,
  CartItem,
  Customer,
  Supplier,
  PurchaseOrder,
  Expense,
  Employee,
  AttendanceRecord,
  HeldBill,
  SaleReturn,
  AuditLog,
  Branch,
  ProductBatch,
  UnitConversion,
  CashRegisterShift,
  CashTransaction,
  PriceHistoryRecord,
  CategoryNode,
  CustomerLedgerEntry,
  RecycleBinItem,
  UpdatePackage,
  EdcConfiguration,
  EdcConnectionType,
  TransactionOutboxItem,
  ProductSyncMeta,
  SyncStats,
} from '../types';
import { EDC_LEGACY_SERIAL_BAUD_RATE, resolveEdcBaudRate } from '../types/edc-config';
import {
  computeNextLocalTrxCode,
  dayPrefixForDate,
  resolveOutletTrxPrefix,
} from '../utils/localTrxCode.util';

export interface ImportBackupResult {
  success: boolean;
  salesInFile: number;
  salesPersisted: number;
  message?: string;
}

const STORAGE_KEYS = {
  EDC_CONFIGS: 'grocery_pos_edc_configs_v1',
  SETTINGS: 'grocery_pos_settings_v1',
  PRODUCTS: 'grocery_pos_products_v2',
  SALES: 'grocery_pos_sales_v2',
  STOCK_LOGS: 'grocery_pos_stock_logs_v1',
  CUSTOMERS: 'grocery_pos_customers_v1',
  SUPPLIERS: 'grocery_pos_suppliers_v1',
  PURCHASE_ORDERS: 'grocery_pos_purchase_orders_v1',
  EXPENSES: 'grocery_pos_expenses_v1',
  EMPLOYEES: 'grocery_pos_employees_v1',
  ATTENDANCE: 'grocery_pos_attendance_v1',
  HELD_BILLS: 'grocery_pos_held_bills_v1',
  RETURNS: 'grocery_pos_returns_v1',
  AUDIT_LOGS: 'grocery_pos_audit_logs_v1',
  BRANCHES: 'grocery_pos_branches_v1',
  CASH_SHIFTS: 'grocery_pos_cash_shifts_v1',
  CASH_TXNS: 'grocery_pos_cash_txns_v1',
  PRICE_HISTORY: 'grocery_pos_price_history_v1',
  CATEGORIES: 'grocery_pos_categories_v2',
  CUSTOMER_LEDGERS: 'grocery_pos_customer_ledgers_v1',
  RECYCLE_BIN: 'grocery_pos_recycle_bin_v1',
  UPDATES: 'grocery_pos_updates_v1',
  TRANSACTION_OUTBOX: 'grocery_pos_transaction_outbox_v1',
  PRODUCT_SYNC_META: 'grocery_pos_product_sync_meta_v1',
};


export const INITIAL_SAMPLE_BRANCHES: Branch[] = [
  {
    id: 'BRANCH-01',
    name: 'SakuPOS Toko Pusat',
    code: 'MGD',
    address: 'Jl. Raya Puncak KM 87, Megamendung, Bogor',
    phone: '0251-8251234',
    isPrimary: true,
  },
  {
    id: 'BRANCH-02',
    name: 'SakuPOS Cabang Sentul',
    code: 'STL',
    address: 'Sentul City, Jl. MH Thamrin, Citaringgul, Bogor',
    phone: '021-87961200',
    isPrimary: false,
  }
];

export const INITIAL_SAMPLE_CATEGORIES: CategoryNode[] = [
  { id: 'CAT-1', name: 'Retail', description: 'Pakaian, topi, tas, dan perlengkapan outdoor' },
  { id: 'CAT-2', name: 'Food', description: 'Snack, granola, dan kacang YAVA' },
  { id: 'CAT-3', name: 'Beverages', description: 'Minuman kemasan di konter toko' }
];

export const UNIT_CONVERSIONS: UnitConversion[] = [
  { fromUnit: 'kg', toUnit: 'g', factor: 1000 },
  { fromUnit: 'g', toUnit: 'kg', factor: 0.001 },
  { fromUnit: 'litre', toUnit: 'ml', factor: 1000 },
  { fromUnit: 'ml', toUnit: 'litre', factor: 0.001 },
  { fromUnit: 'sack', toUnit: 'kg', factor: 50 },
  { fromUnit: 'box', toUnit: 'pcs', factor: 10 },
  { fromUnit: 'packet', toUnit: 'pcs', factor: 1 }
];

export const INITIAL_SAMPLE_UPDATES: UpdatePackage[] = [
  {
    version: '2.0.0 Commercial',
    releaseDate: '2026-07-28',
    releaseNotes: [
      'Added Multi-Branch support architecture',
      'Implemented FIFO Batch & Lot expiry warnings',
      'Added Cash Register drawer shifts & daily reconciliation',
      'Added Smart Reorder calculations and printable reports',
      'Full offline performance and diagnostics health monitor'
    ],
    isApplied: true,
  }
];

// Initial default shop settings
export const DEFAULT_SETTINGS: ShopSettings = {
  companyName: DEFAULT_COMPANY_NAME,
  shopName: 'SakuPOS - Retail',
  ownerName: 'Hendra Darisman',
  address: 'Jl. Sudirman No. 12, Jakarta Pusat - 10110',
  phone: '+62 812-3456-7890',
  gstNumber: '01.234.567.8-012.000',
  invoicePrefix: 'INV',
  currencySymbol: 'Rp',
  defaultTaxPercent: 11,
  lowStockThreshold: 10,
  receiptType: 'thermal',
  receiptSize: '80mm',
  enableCameraScanner: true,
  theme: 'light',
  isSetupCompleted: true,
  backupFrequency: 'daily',
  requireManagerPinForDiscount: true,
  discountThresholdPercent: 15,
  enableLoyalty: true,
  loyaltyPointRatio: 10000, // 1 pt per Rp10.000
  // UPI Payment Default Settings
  enableUpiPayments: true,
  merchantName: 'SakuPOS - Retail',
  merchantId: '000100012345',
  showTaxOnReceipt: true,
  inclusiveTaxNote: DEFAULT_INCLUSIVE_TAX_NOTE,
  upiId: 'merchant@qris',
  defaultPaymentNote: 'Terima kasih telah berbelanja di SakuPOS - Retail!',
  upiReceiptFooter: 'Pembayaran QRIS Berhasil',
  merchantLogo: '/logo.png',
};

// Initial sample grocery products for immediate testing
export const INITIAL_SAMPLE_PRODUCTS: Product[] = [
  {
    "id": "PRD-1001",
    "name": "T-Shirt (Currently Sunbathing)",
    "category": "Retail",
    "barcode": "8990000001001",
    "purchasePrice": 72500,
    "sellingPrice": 110000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1002",
    "name": "T-Shirt Cotton Combed Daily",
    "category": "Retail",
    "barcode": "8990000001002",
    "purchasePrice": 72500,
    "sellingPrice": 110000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1003",
    "name": "T-shirt (Coordinate)",
    "category": "Retail",
    "barcode": "8990000001003",
    "purchasePrice": 72500,
    "sellingPrice": 110000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1004",
    "name": "T-Shirt (I have Planted One Tree)",
    "category": "Retail",
    "barcode": "8990000001004",
    "purchasePrice": 72500,
    "sellingPrice": 110000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1005",
    "name": "Baseball Cap (Topi) Dewasa",
    "category": "Retail",
    "barcode": "8990000001005",
    "purchasePrice": 44000,
    "sellingPrice": 67000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1006",
    "name": "Baseball Cap (Topi) Kids",
    "category": "Retail",
    "barcode": "8990000001006",
    "purchasePrice": 44000,
    "sellingPrice": 67000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1007",
    "name": "Payung Lipat Otomatis Hitam",
    "category": "Retail",
    "barcode": "8990000001007",
    "purchasePrice": 65000,
    "sellingPrice": 99000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1008",
    "name": "Payung Lipat Otomatis Orange",
    "category": "Retail",
    "barcode": "8990000001008",
    "purchasePrice": 65000,
    "sellingPrice": 99000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1009",
    "name": "Payung Golf Otomatis Hitam",
    "category": "Retail",
    "barcode": "8990000001009",
    "purchasePrice": 103000,
    "sellingPrice": 156000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 1",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1010",
    "name": "Payung Golf Otomatis Orange",
    "category": "Retail",
    "barcode": "8990000001010",
    "purchasePrice": 103000,
    "sellingPrice": 156000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1011",
    "name": "Tumbler Stainless TS-64",
    "category": "Retail",
    "barcode": "8990000001011",
    "purchasePrice": 159000,
    "sellingPrice": 241000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1012",
    "name": "Tumbler Stainless Elite Kayu",
    "category": "Retail",
    "barcode": "8990000001012",
    "purchasePrice": 71000,
    "sellingPrice": 108000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1013",
    "name": "Plush Doll Surili",
    "category": "Retail",
    "barcode": "8990000001013",
    "purchasePrice": 150000,
    "sellingPrice": 189000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1014",
    "name": "Plush Doll Macan Tutul",
    "category": "Retail",
    "barcode": "8990000001014",
    "purchasePrice": 150000,
    "sellingPrice": 189000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1015",
    "name": "Topi Boneka Surili",
    "category": "Retail",
    "barcode": "8990000001015",
    "purchasePrice": 150000,
    "sellingPrice": 189000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1016",
    "name": "Magnet Shoulder Elang Jawa",
    "category": "Retail",
    "barcode": "8990000001016",
    "purchasePrice": 95000,
    "sellingPrice": 120000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1017",
    "name": "YAVA YA'Bites ChocO Banana 35g",
    "category": "Food",
    "barcode": "8997033003622",
    "purchasePrice": 6800,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1018",
    "name": "YAVA YA'Bar Peanut Caramel 28g",
    "category": "Food",
    "barcode": "8997033003837",
    "purchasePrice": 6800,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1019",
    "name": "YAVA YA'Bar Chocolate 28g",
    "category": "Food",
    "barcode": "8997033003820",
    "purchasePrice": 6800,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 2",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1020",
    "name": "YAVA YA'Bar Very Berry 28g",
    "category": "Food",
    "barcode": "8997033004254",
    "purchasePrice": 6800,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1021",
    "name": "YAVA Popcorn Cheezy Cheeze",
    "category": "Food",
    "barcode": "8990000001021",
    "purchasePrice": 12300,
    "sellingPrice": 19000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1022",
    "name": "YAVA Popcorn Choco Peanut 60g",
    "category": "Food",
    "barcode": "8997033001079",
    "purchasePrice": 12300,
    "sellingPrice": 19000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1023",
    "name": "YAVA Popcorn Sea Salt Caramel 60g",
    "category": "Food",
    "barcode": "8997033000973",
    "purchasePrice": 12300,
    "sellingPrice": 19000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1024",
    "name": "YAVA Granola Choco Banana",
    "category": "Food",
    "barcode": "8990000001024",
    "purchasePrice": 23800,
    "sellingPrice": 31000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1025",
    "name": "YAVA Granola Choco Vanilla 125g",
    "category": "Food",
    "barcode": "8997033000737",
    "purchasePrice": 23800,
    "sellingPrice": 31000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1026",
    "name": "YAVA Granola Coconut Banana 125g",
    "category": "Food",
    "barcode": "8997033000829",
    "purchasePrice": 23800,
    "sellingPrice": 31000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1027",
    "name": "YAVA Granola Triple Berry 90g",
    "category": "Food",
    "barcode": "8997033003936",
    "purchasePrice": 20800,
    "sellingPrice": 27000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1028",
    "name": "YAVA Granola Tropical Fruits 125g",
    "category": "Food",
    "barcode": "8997033001086",
    "purchasePrice": 23800,
    "sellingPrice": 31000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1029",
    "name": "Granola YAVA No Oil Sugar Banana Pineapple",
    "category": "Food",
    "barcode": "8990000001029",
    "purchasePrice": 23800,
    "sellingPrice": 31000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 3",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1030",
    "name": "Granola YAVA No Oil No Sugar Fruits & Chia",
    "category": "Food",
    "barcode": "8990000001030",
    "purchasePrice": 23800,
    "sellingPrice": 31000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1031",
    "name": "YAVA Cashew Cacao 32g",
    "category": "Food",
    "barcode": "8997033001505",
    "purchasePrice": 17000,
    "sellingPrice": 26000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1032",
    "name": "YAVA Cashew Chili Lime 32g",
    "category": "Food",
    "barcode": "8997033001529",
    "purchasePrice": 17000,
    "sellingPrice": 26000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1033",
    "name": "YAVA Cashew Garlic Pepper 32g",
    "category": "Food",
    "barcode": "8997033002069",
    "purchasePrice": 17000,
    "sellingPrice": 26000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1034",
    "name": "Cashew Roasted",
    "category": "Food",
    "barcode": "8990000001034",
    "purchasePrice": 17000,
    "sellingPrice": 26000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1035",
    "name": "YAVA Cashew Sea Salt 32g",
    "category": "Food",
    "barcode": "8997033001499",
    "purchasePrice": 17000,
    "sellingPrice": 26000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1036",
    "name": "YAVA Cashew Sweet & Spicy 32g",
    "category": "Food",
    "barcode": "8997033002571",
    "purchasePrice": 17000,
    "sellingPrice": 26000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1037",
    "name": "YAVA Cashew Raw 75g",
    "category": "Food",
    "barcode": "8997033003721",
    "purchasePrice": 17000,
    "sellingPrice": 26000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1038",
    "name": "Cashew Roasted Pieces",
    "category": "Food",
    "barcode": "8990000001038",
    "purchasePrice": 17000,
    "sellingPrice": 26000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1039",
    "name": "Monggo Choco tablet Matcha 80g",
    "category": "Food",
    "barcode": "8997016810858",
    "purchasePrice": 46000,
    "sellingPrice": 75000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 4",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1040",
    "name": "Manggo Choco tablet Coffee 80g",
    "category": "Food",
    "barcode": "8997016810841",
    "purchasePrice": 46000,
    "sellingPrice": 75000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1041",
    "name": "Manggo Choco tablet Orange Peel 80g",
    "category": "Food",
    "barcode": "8997016810292",
    "purchasePrice": 46000,
    "sellingPrice": 75000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1042",
    "name": "Manggo Choco tablet Lime Peel 80g",
    "category": "Food",
    "barcode": "8997016810384",
    "purchasePrice": 46000,
    "sellingPrice": 75000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1043",
    "name": "Monggo Choco Bar Milk 40g",
    "category": "Food",
    "barcode": "8997016810483",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1044",
    "name": "Monggo Choco Bar Salty Caramel 40g",
    "category": "Food",
    "barcode": "8997016811404",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1045",
    "name": "Monggo Choco Bar Crunhcy 40g",
    "category": "Food",
    "barcode": "8997016810407",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1046",
    "name": "Manggo Choco Bar Matcha 40g",
    "category": "Food",
    "barcode": "8997016811107",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1047",
    "name": "Monggo Choco Bar White 40g",
    "category": "Food",
    "barcode": "8997016810582",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1048",
    "name": "Monggo Choco Bar Orange 40g",
    "category": "Food",
    "barcode": "8997016810490",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1049",
    "name": "Monggo Choco Bar Strawberry 40g",
    "category": "Food",
    "barcode": "8997016810261",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 5",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1050",
    "name": "Manggo Choco Bar Hazelnut 40g",
    "category": "Food",
    "barcode": "8997325479807",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1051",
    "name": "Manggo Choco Bar Praline 40g",
    "category": "Food",
    "barcode": "8997016810025",
    "purchasePrice": 27500,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1052",
    "name": "STRIVE Bar Choco 40g",
    "category": "Food",
    "barcode": "8997009310808",
    "purchasePrice": 8500,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1053",
    "name": "STRIVE Bar Selai Nanas 40g",
    "category": "Food",
    "barcode": "8997236750422",
    "purchasePrice": 8500,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1054",
    "name": "STRIVE Bar Coco Pandan 40g",
    "category": "Food",
    "barcode": "8997009310785",
    "purchasePrice": 8500,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1055",
    "name": "STRIVE Bar Peanut Butter Coffee 40g",
    "category": "Food",
    "barcode": "8990000001055",
    "purchasePrice": 8500,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1056",
    "name": "STRIVE Bar Peanut Salted Caramel 40g",
    "category": "Food",
    "barcode": "8997009310761",
    "purchasePrice": 8500,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1057",
    "name": "STRIVE Gel Nanas 24g",
    "category": "Food",
    "barcode": "8997236750392",
    "purchasePrice": 13000,
    "sellingPrice": 16000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1058",
    "name": "STRIVE Gel Mangga 24g",
    "category": "Food",
    "barcode": "8997236750491",
    "purchasePrice": 13000,
    "sellingPrice": 16000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1059",
    "name": "STRIVE Gel Markisa 24g",
    "category": "Food",
    "barcode": "8997236750484",
    "purchasePrice": 13000,
    "sellingPrice": 16000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 6",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1060",
    "name": "STRIVE Protein Bar Original 60g",
    "category": "Food",
    "barcode": "8997236750613",
    "purchasePrice": 15800,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1061",
    "name": "STRIVE Protein Blueberry 24g",
    "category": "Food",
    "barcode": "8997236750590",
    "purchasePrice": 15800,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1062",
    "name": "STRIVE Protein Selai Kacang Choco 24g",
    "category": "Food",
    "barcode": "8997236750620",
    "purchasePrice": 15800,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1063",
    "name": "Beef Chips Original",
    "category": "Food",
    "barcode": "8990000001063",
    "purchasePrice": 68300,
    "sellingPrice": 86000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1064",
    "name": "Beef Chips Classic Pepper",
    "category": "Food",
    "barcode": "8990000001064",
    "purchasePrice": 68300,
    "sellingPrice": 86000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1065",
    "name": "Beef Chips Chili",
    "category": "Food",
    "barcode": "8990000001065",
    "purchasePrice": 68300,
    "sellingPrice": 86000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1066",
    "name": "Beef Chips Teriyaki",
    "category": "Food",
    "barcode": "8990000001066",
    "purchasePrice": 68300,
    "sellingPrice": 86000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1067",
    "name": "Beef Jerky Original",
    "category": "Food",
    "barcode": "8990000001067",
    "purchasePrice": 72200,
    "sellingPrice": 91000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1068",
    "name": "Beef Jerky Classic Pepper",
    "category": "Food",
    "barcode": "8990000001068",
    "purchasePrice": 72200,
    "sellingPrice": 91000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1069",
    "name": "Beef Jerky Chili",
    "category": "Food",
    "barcode": "8990000001069",
    "purchasePrice": 72200,
    "sellingPrice": 91000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 7",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1070",
    "name": "Beef Jerky Teriyaki",
    "category": "Food",
    "barcode": "8990000001070",
    "purchasePrice": 72200,
    "sellingPrice": 91000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1071",
    "name": "Chicken Chip Original",
    "category": "Food",
    "barcode": "8990000001071",
    "purchasePrice": 62400,
    "sellingPrice": 79000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1072",
    "name": "Chicken Chip Chili",
    "category": "Food",
    "barcode": "8990000001072",
    "purchasePrice": 62400,
    "sellingPrice": 79000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1073",
    "name": "OKRA",
    "category": "Food",
    "barcode": "8990000001073",
    "purchasePrice": 28900,
    "sellingPrice": 36000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1074",
    "name": "DJ & A",
    "category": "Food",
    "barcode": "8990000001074",
    "purchasePrice": 22500,
    "sellingPrice": 31000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1075",
    "name": "TROPICANA SLIM BISKUIT",
    "category": "Food",
    "barcode": "8990000001075",
    "purchasePrice": 23500,
    "sellingPrice": 34000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1076",
    "name": "VALENTINA",
    "category": "Food",
    "barcode": "8990000001076",
    "purchasePrice": 27800,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1077",
    "name": "GO LITE",
    "category": "Food",
    "barcode": "8990000001077",
    "purchasePrice": 18000,
    "sellingPrice": 27000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1078",
    "name": "YUMMY BITES",
    "category": "Food",
    "barcode": "8990000001078",
    "purchasePrice": 32900,
    "sellingPrice": 40000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1079",
    "name": "MILNA PROMINA",
    "category": "Food",
    "barcode": "8990000001079",
    "purchasePrice": 39900,
    "sellingPrice": 47000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 8",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1080",
    "name": "MELTING SWEET",
    "category": "Food",
    "barcode": "8990000001080",
    "purchasePrice": 11500,
    "sellingPrice": 17000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1081",
    "name": "KATA OMA TELUR GABUS BALADO",
    "category": "Food",
    "barcode": "8990000001081",
    "purchasePrice": 14900,
    "sellingPrice": 23000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1082",
    "name": "KATA OMA TELUR GABUS KEJU CHEEDAR",
    "category": "Food",
    "barcode": "8990000001082",
    "purchasePrice": 14900,
    "sellingPrice": 23000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1083",
    "name": "KATA OMA TELUR GABUS GULA AREN",
    "category": "Food",
    "barcode": "8990000001083",
    "purchasePrice": 14900,
    "sellingPrice": 23000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1084",
    "name": "KATA OMA TELUR GABUS JAGUNG BAKAR",
    "category": "Food",
    "barcode": "8990000001084",
    "purchasePrice": 14900,
    "sellingPrice": 23000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1085",
    "name": "CASA GRATA CRACKERS CINNAMON",
    "category": "Food",
    "barcode": "8990000001085",
    "purchasePrice": 40000,
    "sellingPrice": 56000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1086",
    "name": "CASA GRATA CRACKERS HERBS",
    "category": "Food",
    "barcode": "8990000001086",
    "purchasePrice": 40000,
    "sellingPrice": 56000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1087",
    "name": "CASA GRATA CRACKERS ONION GARLIC",
    "category": "Food",
    "barcode": "8990000001087",
    "purchasePrice": 40000,
    "sellingPrice": 56000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1088",
    "name": "CASA GRATA CRACKERS SEA SALT",
    "category": "Food",
    "barcode": "8990000001088",
    "purchasePrice": 40000,
    "sellingPrice": 56000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1089",
    "name": "CASA GRATA CRACKERS CAJUN",
    "category": "Food",
    "barcode": "8990000001089",
    "purchasePrice": 40000,
    "sellingPrice": 55000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 9",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1090",
    "name": "CASA GRATA CRACKERS SESAME & CHIA",
    "category": "Food",
    "barcode": "8990000001090",
    "purchasePrice": 40000,
    "sellingPrice": 55000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1091",
    "name": "Granova Nuts & Seeds",
    "category": "Food",
    "barcode": "8990000001091",
    "purchasePrice": 5946,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1092",
    "name": "Granova Peanut Butter & Berry",
    "category": "Food",
    "barcode": "8990000001092",
    "purchasePrice": 5946,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1093",
    "name": "Granova Youghurt Berry Bar",
    "category": "Food",
    "barcode": "8990000001093",
    "purchasePrice": 5946,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1094",
    "name": "Granova Nuts & Chocolate Bar",
    "category": "Food",
    "barcode": "8990000001094",
    "purchasePrice": 5946,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1095",
    "name": "Granova Kenangan Mantan Coffee Bar",
    "category": "Food",
    "barcode": "8990000001095",
    "purchasePrice": 5946,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1096",
    "name": "Kukis Coklat Almond",
    "category": "Food",
    "barcode": "8990000001096",
    "purchasePrice": 14000,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1097",
    "name": "Kukis Peanut Butter",
    "category": "Food",
    "barcode": "8990000001097",
    "purchasePrice": 14000,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1098",
    "name": "Kukis Javanese Coconut Chips",
    "category": "Food",
    "barcode": "8990000001098",
    "purchasePrice": 14000,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1099",
    "name": "Kukis Cinnamon Kismis",
    "category": "Food",
    "barcode": "8990000001099",
    "purchasePrice": 14000,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 10",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1100",
    "name": "Kukis Jahe Cassaland",
    "category": "Food",
    "barcode": "8990000001100",
    "purchasePrice": 14000,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1101",
    "name": "PRINGLES CHEESY CHEESE CAN 42G",
    "category": "Food",
    "barcode": "8990000001101",
    "purchasePrice": 24999,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1102",
    "name": "PRINGLES ORIGINAL CAN 42G",
    "category": "Food",
    "barcode": "8990000001102",
    "purchasePrice": 24999,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1103",
    "name": "PRINGLES CHEESY CHS CAN 107G",
    "category": "Food",
    "barcode": "8990000001103",
    "purchasePrice": 24999,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1104",
    "name": "PRINGLES ORIGINAL CAN 107G",
    "category": "Food",
    "barcode": "8990000001104",
    "purchasePrice": 24999,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1105",
    "name": "ESSENLI BROWNIES KACANG ALMOND",
    "category": "Food",
    "barcode": "8990000001105",
    "purchasePrice": 23700,
    "sellingPrice": 32000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1106",
    "name": "ESSENLI BROWNIES STRAWBERRY",
    "category": "Food",
    "barcode": "8990000001106",
    "purchasePrice": 23700,
    "sellingPrice": 32000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1107",
    "name": "ESSENLI BROWNIES MARTABAK MANIS",
    "category": "Food",
    "barcode": "8990000001107",
    "purchasePrice": 23700,
    "sellingPrice": 32000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1108",
    "name": "ESSENLI BROWNIES COOKIES AND CREAM",
    "category": "Food",
    "barcode": "8990000001108",
    "purchasePrice": 23700,
    "sellingPrice": 32000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1109",
    "name": "ESSENLI BROWNIES COKLAT KEJU",
    "category": "Food",
    "barcode": "8990000001109",
    "purchasePrice": 23700,
    "sellingPrice": 32000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 11",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1110",
    "name": "Ladang Lima Snack",
    "category": "Food",
    "barcode": "8990000001110",
    "purchasePrice": 7696,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1111",
    "name": "Nutify Snack",
    "category": "Food",
    "barcode": "8990000001111",
    "purchasePrice": 32000,
    "sellingPrice": 38000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1112",
    "name": "Fitbar",
    "category": "Food",
    "barcode": "8990000001112",
    "purchasePrice": 20990,
    "sellingPrice": 27000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1113",
    "name": "Soyjoy",
    "category": "Food",
    "barcode": "8990000001113",
    "purchasePrice": 10250,
    "sellingPrice": 14000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1114",
    "name": "L-Men Protein Bar",
    "category": "Food",
    "barcode": "8990000001114",
    "purchasePrice": 9691,
    "sellingPrice": 14000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1115",
    "name": "OATSIDE SNACK",
    "category": "Food",
    "barcode": "8990000001115",
    "purchasePrice": 5250,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1116",
    "name": "MAMA SUKA R.LAUT PGG 2X4.5G",
    "category": "Food",
    "barcode": "8990000001116",
    "purchasePrice": 16500,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1117",
    "name": "MAMA SUKA R.LAUT PEDAS 2X4.5G",
    "category": "Food",
    "barcode": "8990000001117",
    "purchasePrice": 16500,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1118",
    "name": "TAO KAE NOI ORIGINAL 15G",
    "category": "Food",
    "barcode": "8990000001118",
    "purchasePrice": 14000,
    "sellingPrice": 18000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1119",
    "name": "TAO KAE NOI HOT&SPICY 15G",
    "category": "Food",
    "barcode": "8990000001119",
    "purchasePrice": 14000,
    "sellingPrice": 18000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 12",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1120",
    "name": "LEMONILO CHIMI JAGUNG BAKAR 41GR",
    "category": "Food",
    "barcode": "8990000001120",
    "purchasePrice": 13600,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1121",
    "name": "LEMONILO CHIMI JAGUNG BALADO 41GR",
    "category": "Food",
    "barcode": "8990000001121",
    "purchasePrice": 13600,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1122",
    "name": "LEMONILO CHIMI KARAMEL MENTEGA 41GR",
    "category": "Food",
    "barcode": "8990000001122",
    "purchasePrice": 13600,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1123",
    "name": "LEMONILO CHIMI CHEESE BURGER 41GR",
    "category": "Food",
    "barcode": "8990000001123",
    "purchasePrice": 13600,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1124",
    "name": "NOLA - 8 GRAIN PUFFS",
    "category": "Food",
    "barcode": "8990000001124",
    "purchasePrice": 13600,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1125",
    "name": "AQUA REFLECTION STILL 380 ML",
    "category": "Beverages",
    "barcode": "8992752091080",
    "purchasePrice": 10500,
    "sellingPrice": 14000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1126",
    "name": "AQUA REFLECTION SPARKLING 380 ML",
    "category": "Beverages",
    "barcode": "8992752091264",
    "purchasePrice": 11500,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1127",
    "name": "AQUA CUBE BTL 220ML",
    "category": "Beverages",
    "barcode": "8990000001127",
    "purchasePrice": 958,
    "sellingPrice": 2000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1128",
    "name": "AQUALIFE 1100 ML",
    "category": "Beverages",
    "barcode": "8992752091370",
    "purchasePrice": 5583,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1129",
    "name": "POCARI SWEAT ION WATER PET350ML",
    "category": "Beverages",
    "barcode": "8990000001129",
    "purchasePrice": 4291,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 13",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1130",
    "name": "POCARI SWEAT CAN 330ML",
    "category": "Beverages",
    "barcode": "8997035111110",
    "purchasePrice": 6000,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1131",
    "name": "POCARI SWEAT ION WATER PET500ML",
    "category": "Beverages",
    "barcode": "8990000001131",
    "purchasePrice": 7354,
    "sellingPrice": 13000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1132",
    "name": "POCARI SWEAT PET 500ML",
    "category": "Beverages",
    "barcode": "8990000001132",
    "purchasePrice": 7354,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1133",
    "name": "MILK LIFE CHOCO 200ML",
    "category": "Beverages",
    "barcode": "8991999111445",
    "purchasePrice": 4190,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1134",
    "name": "MILK LIFE STRAWBERRY 200ML",
    "category": "Beverages",
    "barcode": "8991999111643",
    "purchasePrice": 4190,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1135",
    "name": "MILK LIFE VANILLA 200ML",
    "category": "Beverages",
    "barcode": "8991999111346",
    "purchasePrice": 4190,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1136",
    "name": "YOU C1000 MANGO BTL 140ML",
    "category": "Beverages",
    "barcode": "8990000001136",
    "purchasePrice": 7433,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1137",
    "name": "YOU C1000 APPLE BTL 140ML",
    "category": "Beverages",
    "barcode": "8990000001137",
    "purchasePrice": 9131,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1138",
    "name": "YOU C1000 LEMON BTL 140ML",
    "category": "Beverages",
    "barcode": "8997009510017",
    "purchasePrice": 4146,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1139",
    "name": "YOU C1000 ORANGE BTL 140ML",
    "category": "Beverages",
    "barcode": "8997009510055",
    "purchasePrice": 4146,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 14",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1140",
    "name": "FIBE MINI BTL 100ML",
    "category": "Beverages",
    "barcode": "8990000001140",
    "purchasePrice": 4146,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1141",
    "name": "ORONAMIN C DRINK BTL 120ML",
    "category": "Beverages",
    "barcode": "8990000001141",
    "purchasePrice": 7816,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1142",
    "name": "AMUNIZER VIT C1000 BTL 140ML",
    "category": "Beverages",
    "barcode": "8990000001142",
    "purchasePrice": 7816,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1143",
    "name": "A&W SARSAPARILA CAN 250ML",
    "category": "Beverages",
    "barcode": "8990000001143",
    "purchasePrice": 7816,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1144",
    "name": "COCA COLA ZERO SUGAR CAN 250ML",
    "category": "Beverages",
    "barcode": "8990000001144",
    "purchasePrice": 7816,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1145",
    "name": "COCA COLA SLIM CAN 250ML",
    "category": "Beverages",
    "barcode": "8992761111014",
    "purchasePrice": 8312,
    "sellingPrice": 13000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1146",
    "name": "COCA COLA PET 250ML",
    "category": "Beverages",
    "barcode": "8990000001146",
    "purchasePrice": 8229,
    "sellingPrice": 13000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1147",
    "name": "FANTA STRAWBERRY PET 250ML",
    "category": "Beverages",
    "barcode": "8992761111045",
    "purchasePrice": 7840,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1148",
    "name": "SPRITE PET 250ML",
    "category": "Beverages",
    "barcode": "8990000001148",
    "purchasePrice": 6166,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1149",
    "name": "SPRITE WATERLYMON PET 425ML",
    "category": "Beverages",
    "barcode": "8990000001149",
    "purchasePrice": 8758,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 15",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1150",
    "name": "COCA COLA ZERO SUGAR PET 390ML",
    "category": "Beverages",
    "barcode": "8990000001150",
    "purchasePrice": 8758,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1151",
    "name": "BEAR BRAND GOLD MALT CAN 140ML",
    "category": "Beverages",
    "barcode": "8990000001151",
    "purchasePrice": 4921,
    "sellingPrice": 9000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1152",
    "name": "BEAR BRAND ORI CAN 189ML",
    "category": "Beverages",
    "barcode": "8992696404441",
    "purchasePrice": 4921,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1153",
    "name": "TUJUHKURMA SUSU STERIL CAN189ML",
    "category": "Beverages",
    "barcode": "8990000001153",
    "purchasePrice": 8758,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1154",
    "name": "NESTLE GOODNES KURMA 189ML",
    "category": "Beverages",
    "barcode": "8990000001154",
    "purchasePrice": 8785,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1155",
    "name": "MILO HIGH CALCIUM CAN 220/240ML",
    "category": "Beverages",
    "barcode": "8990000001155",
    "purchasePrice": 8758,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1156",
    "name": "MILO ENERGY CAN 220/240ML",
    "category": "Beverages",
    "barcode": "8990000001156",
    "purchasePrice": 13700,
    "sellingPrice": 17000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1157",
    "name": "V-SOY MULTIGRAIN BTL 300ML",
    "category": "Beverages",
    "barcode": "8990000001157",
    "purchasePrice": 11700,
    "sellingPrice": 16000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1158",
    "name": "V-SOY MULTIGRAIN COKLAT BTL 300ML",
    "category": "Beverages",
    "barcode": "8990000001158",
    "purchasePrice": 13500,
    "sellingPrice": 17000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1159",
    "name": "KIRANTI SDB ORIGINAL BTL 150ML",
    "category": "Beverages",
    "barcode": "8990000001159",
    "purchasePrice": 11866,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 16",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1160",
    "name": "KIRANTI SDB ORANGE BTL 150ML",
    "category": "Beverages",
    "barcode": "8990000001160",
    "purchasePrice": 11866,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1161",
    "name": "ULTRA MILK  FRESH 200ML",
    "category": "Beverages",
    "barcode": "8998009010552",
    "purchasePrice": 4687,
    "sellingPrice": 8000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1162",
    "name": "ULTRA MILK STRAWBERRY 200ML",
    "category": "Beverages",
    "barcode": "8998009010576",
    "purchasePrice": 4687,
    "sellingPrice": 8000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1163",
    "name": "ULTRA MILK CHOCOLATE 200ML",
    "category": "Beverages",
    "barcode": "8998009010569",
    "purchasePrice": 4687,
    "sellingPrice": 8000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1164",
    "name": "HYDRO COCO PET  250ML",
    "category": "Beverages",
    "barcode": "8992858527308",
    "purchasePrice": 10700,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1165",
    "name": "ROHTO COOL EYE DROPS 7ML (DB)",
    "category": "Retail",
    "barcode": "8992821100118",
    "purchasePrice": 14000,
    "sellingPrice": 22000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1166",
    "name": "INSTO REG EYE DROPS 7.5ML (DB)",
    "category": "Retail",
    "barcode": "8885015220061",
    "purchasePrice": 16100,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1167",
    "name": "FRESH CARE M.ANGIN ORI 10ML",
    "category": "Retail",
    "barcode": "8997021870014",
    "purchasePrice": 11500,
    "sellingPrice": 18000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1168",
    "name": "FRESH CARE M.ANGIN STRONG 10ML",
    "category": "Retail",
    "barcode": "8997021870151",
    "purchasePrice": 11500,
    "sellingPrice": 18000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1169",
    "name": "FRESH CARE M.ANGIN S.FRUITY10ML",
    "category": "Retail",
    "barcode": "8997021870137",
    "purchasePrice": 11500,
    "sellingPrice": 18000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 17",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1170",
    "name": "LANG M.KAYU PUTIH 30ML",
    "category": "Retail",
    "barcode": "8993176110081",
    "purchasePrice": 15000,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1171",
    "name": "LANG M.KAYU PUTIH 60ML",
    "category": "Retail",
    "barcode": "8993176110074",
    "purchasePrice": 30000,
    "sellingPrice": 37000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1172",
    "name": "TRESNO JOYO MADU MURNI 150G",
    "category": "Retail",
    "barcode": "8993365131538",
    "purchasePrice": 15600,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1173",
    "name": "MADURASA MURNI 160G",
    "category": "Retail",
    "barcode": "8990000001173",
    "purchasePrice": 21500,
    "sellingPrice": 29000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1174",
    "name": "CDR EFF 10S",
    "category": "Retail",
    "barcode": "8994591010017",
    "purchasePrice": 76900,
    "sellingPrice": 91000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1175",
    "name": "SIDOMUNCUL ORANGE C-1000 6X4G",
    "category": "Retail",
    "barcode": "8998898842210",
    "purchasePrice": 9600,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1176",
    "name": "SIDOMUNCUL LEMON C-1000 6X4G",
    "category": "Retail",
    "barcode": "8998898842104",
    "purchasePrice": 9600,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1177",
    "name": "REDOXON TRIPLE ACTION ORANGE 10S",
    "category": "Retail",
    "barcode": "8994591070011",
    "purchasePrice": 65000,
    "sellingPrice": 82000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1178",
    "name": "VICKS F-44 SIRUP 54ML (DB)",
    "category": "Retail",
    "barcode": "4987176006882",
    "purchasePrice": 30500,
    "sellingPrice": 37000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1179",
    "name": "OB HERBAL 60ML",
    "category": "Retail",
    "barcode": "8992003782453",
    "purchasePrice": 18900,
    "sellingPrice": 25000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 18",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1180",
    "name": "SILADEX BTK BDHAK 60ML (DB)",
    "category": "Retail",
    "barcode": "8998667300491",
    "purchasePrice": 22400,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1181",
    "name": "ACTIFED EXPECTORANT 60ML (DB)",
    "category": "Retail",
    "barcode": "8993478101077",
    "purchasePrice": 74000,
    "sellingPrice": 86000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1182",
    "name": "WOODS' COUGH EXPECTRN 60ML (DB)",
    "category": "Retail",
    "barcode": "8992858589115",
    "purchasePrice": 33000,
    "sellingPrice": 40000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1183",
    "name": "WOODS' COUGH ANTITSVE 60ML (DB)",
    "category": "Retail",
    "barcode": "8990000001183",
    "purchasePrice": 27500,
    "sellingPrice": 34000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1184",
    "name": "MYLANTA LIQUID 50ML (DH)",
    "category": "Retail",
    "barcode": "8991111152059",
    "purchasePrice": 20500,
    "sellingPrice": 25000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1185",
    "name": "NORIT TAB TUBE 40S",
    "category": "Retail",
    "barcode": "8993176190014",
    "purchasePrice": 19200,
    "sellingPrice": 25000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1186",
    "name": "Q-LIFE MENSTRUAL CARE 1S",
    "category": "Retail",
    "barcode": "8990000001186",
    "purchasePrice": 13800,
    "sellingPrice": 17000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1187",
    "name": "HANSAPLAST KOYO PANAS 10S",
    "category": "Retail",
    "barcode": "8990000001187",
    "purchasePrice": 7500,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1188",
    "name": "SALONPAS PAIN RELIEF PATCH 5S",
    "category": "Retail",
    "barcode": "8990000001188",
    "purchasePrice": 23000,
    "sellingPrice": 29000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1189",
    "name": "ENERVON ACTIVE TAB 4S",
    "category": "Retail",
    "barcode": "8992112000561",
    "purchasePrice": 8000,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 19",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1190",
    "name": "SANGOBION CAPSUL 4S",
    "category": "Retail",
    "barcode": "8994573000807",
    "purchasePrice": 20000,
    "sellingPrice": 25000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1191",
    "name": "SIDOMUNCUL T.LINU HERBL SAC15ML",
    "category": "Retail",
    "barcode": "8998898338416",
    "purchasePrice": 18700,
    "sellingPrice": 24000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1192",
    "name": "NEW DIATABS TAB 4S (DH)",
    "category": "Retail",
    "barcode": "8990000001192",
    "purchasePrice": 3600,
    "sellingPrice": 5000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1193",
    "name": "DIAPET KAPSUL 10S",
    "category": "Retail",
    "barcode": "8998777144060",
    "purchasePrice": 8300,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1194",
    "name": "PANADOL FLU&BTK KAP 10S (DB)",
    "category": "Retail",
    "barcode": "8992695190208",
    "purchasePrice": 20900,
    "sellingPrice": 27000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1195",
    "name": "PANADOL KAP 10S (DH)",
    "category": "Retail",
    "barcode": "8992695100207",
    "purchasePrice": 15600,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1196",
    "name": "PANADOL EXTRA KAP 10",
    "category": "Retail",
    "barcode": "8992695110206",
    "purchasePrice": 15600,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1197",
    "name": "SIDOMUNCUL T.ANGIN SAC 15ML",
    "category": "Retail",
    "barcode": "8998898101409",
    "purchasePrice": 5000,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1198",
    "name": "VEGETA HERBAL SAC 5G",
    "category": "Retail",
    "barcode": "8992772403061",
    "purchasePrice": 21500,
    "sellingPrice": 27000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1199",
    "name": "ANTIMO TAB 10S (DB)",
    "category": "Retail",
    "barcode": "8990000001199",
    "purchasePrice": 5400,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 20",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1200",
    "name": "BODREX EXTRA TAB 4S (DB)",
    "category": "Retail",
    "barcode": "8999908285003",
    "purchasePrice": 2800,
    "sellingPrice": 4000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1201",
    "name": "FATIGON MULTIVITAMIN 6S",
    "category": "Retail",
    "barcode": "8993218627201",
    "purchasePrice": 11400,
    "sellingPrice": 16000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1202",
    "name": "VITACIMIN SWEETLET TAB 2S",
    "category": "Retail",
    "barcode": "8991771200329",
    "purchasePrice": 2000,
    "sellingPrice": 3000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1203",
    "name": "ANTANGIN JRG SAC 15ML",
    "category": "Retail",
    "barcode": "8992003782354",
    "purchasePrice": 4000,
    "sellingPrice": 6000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1204",
    "name": "PROMAG HERBAL SAC 15/10ML",
    "category": "Retail",
    "barcode": "8992858564105",
    "purchasePrice": 17500,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1205",
    "name": "MIXAGRIP FLU&BTK KAP 4S(DB)",
    "category": "Retail",
    "barcode": "8995858192620",
    "purchasePrice": 4000,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1206",
    "name": "PARAMEX TAB 4S (DB)",
    "category": "Retail",
    "barcode": "8998667100206",
    "purchasePrice": 3400,
    "sellingPrice": 6000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1207",
    "name": "STREPSIL ORIGINAL",
    "category": "Retail",
    "barcode": "9556108212001",
    "purchasePrice": 21000,
    "sellingPrice": 28000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1208",
    "name": "BETADINE 15ML",
    "category": "Retail",
    "barcode": "8992843100158",
    "purchasePrice": 19000,
    "sellingPrice": 25000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1209",
    "name": "HANSAPLAST AQUA PROTECT 6S",
    "category": "Retail",
    "barcode": "8999777007690",
    "purchasePrice": 12800,
    "sellingPrice": 20000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 21",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1210",
    "name": "HANSAPLAST ELASTIS 76109 10 S",
    "category": "Retail",
    "barcode": "8990000001210",
    "purchasePrice": 9900,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1211",
    "name": "FISHERMAN'S SF LEMON 25G",
    "category": "Retail",
    "barcode": "8990000001211",
    "purchasePrice": 21400,
    "sellingPrice": 29000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1212",
    "name": "FISHERMAN'S SF SPEARMINT 25G",
    "category": "Retail",
    "barcode": "8990000001212",
    "purchasePrice": 21400,
    "sellingPrice": 29000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1213",
    "name": "MITU B.WIPES REG PINK BGF 50S",
    "category": "Retail",
    "barcode": "8992745540830",
    "purchasePrice": 15900,
    "sellingPrice": 24000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1214",
    "name": "MITU B.WIPES REG PURPLE BGF 50S",
    "category": "Retail",
    "barcode": "8992745545088",
    "purchasePrice": 15900,
    "sellingPrice": 24000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1215",
    "name": "KODOMO B.WIPES ANTI BAC 2X50S",
    "category": "Retail",
    "barcode": "8990000001215",
    "purchasePrice": 25000,
    "sellingPrice": 35000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1216",
    "name": "CUSSONS B.WIPES MG BGF 45S",
    "category": "Retail",
    "barcode": "8990000001216",
    "purchasePrice": 21500,
    "sellingPrice": 33000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1217",
    "name": "PASEO TISSUE TRAVEL PACK 70S",
    "category": "Retail",
    "barcode": "8992931005112",
    "purchasePrice": 4000,
    "sellingPrice": 7000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1218",
    "name": "PASEO FAC TISSUE SOFT PACK 250S",
    "category": "Retail",
    "barcode": "8993053121407",
    "purchasePrice": 18900,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1219",
    "name": "LAURIER SPR SLIMGUARD WING 10P",
    "category": "Retail",
    "barcode": "8990000001219",
    "purchasePrice": 29900,
    "sellingPrice": 41000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 22",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1220",
    "name": "LAURIER PANTY CLEANFRESH NP 40P",
    "category": "Retail",
    "barcode": "8990000001220",
    "purchasePrice": 44900,
    "sellingPrice": 54000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1221",
    "name": "LAURIER ACT DAY S.MAXI 10P",
    "category": "Retail",
    "barcode": "8992727000055",
    "purchasePrice": 8000,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1222",
    "name": "HERS PROTEX DAILY CNMOROL 20+2P",
    "category": "Retail",
    "barcode": "8990000001222",
    "purchasePrice": 32900,
    "sellingPrice": 42000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1223",
    "name": "CHARM COOLING FRS WING 23CM 16P",
    "category": "Retail",
    "barcode": "8990000001223",
    "purchasePrice": 17600,
    "sellingPrice": 25000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1224",
    "name": "CHARM PANTY COOLING FRESH 32P",
    "category": "Retail",
    "barcode": "8990000001224",
    "purchasePrice": 30500,
    "sellingPrice": 40000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1225",
    "name": "SOFTEX D.SIRIH REGFLOW W23CM20P",
    "category": "Retail",
    "barcode": "8990000001225",
    "purchasePrice": 25200,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1226",
    "name": "LAURIER RELAX NIGHT W 35CM 18'S",
    "category": "Retail",
    "barcode": "8992727003087",
    "purchasePrice": 9000,
    "sellingPrice": 12000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1227",
    "name": "TIGER BALM MOSQUITO 10 LBR",
    "category": "Retail",
    "barcode": "8990000001227",
    "purchasePrice": 80000,
    "sellingPrice": 94000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1228",
    "name": "GELANG ANTI NYAMUK KIDS",
    "category": "Retail",
    "barcode": "8990000001228",
    "purchasePrice": 20000,
    "sellingPrice": 27000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1229",
    "name": "TISOO BAMBOO TISSU",
    "category": "Retail",
    "barcode": "8990000001229",
    "purchasePrice": 11900,
    "sellingPrice": 18000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 23",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1230",
    "name": "TISSUE ECOBROWN",
    "category": "Retail",
    "barcode": "8990000001230",
    "purchasePrice": 7000,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1231",
    "name": "CALADINE LOTION 60ML (DB)",
    "category": "Retail",
    "barcode": "8990000001231",
    "purchasePrice": 30000,
    "sellingPrice": 40000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1232",
    "name": "VICKS INHALER KEYCHAIN BOX 0.5ML",
    "category": "Retail",
    "barcode": "4987176018083",
    "purchasePrice": 22500,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1233",
    "name": "VICKS INHALER KEYCHAIN 0.5ML",
    "category": "Retail",
    "barcode": "4987176236777",
    "purchasePrice": 22500,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1234",
    "name": "VICKS VAPORUB 25G",
    "category": "Retail",
    "barcode": "4987176008718",
    "purchasePrice": 22400,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1235",
    "name": "COUNTERPAIN GEL COOL TUBE 15G",
    "category": "Retail",
    "barcode": "8995201800042",
    "purchasePrice": 35000,
    "sellingPrice": 42000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1236",
    "name": "COUNTERPAIN CREAM TUBE 15G",
    "category": "Retail",
    "barcode": "8995201800011",
    "purchasePrice": 35000,
    "sellingPrice": 42000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1237",
    "name": "HOT IN CREAM TUBE 60G",
    "category": "Retail",
    "barcode": "8997021870571",
    "purchasePrice": 21500,
    "sellingPrice": 33000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1238",
    "name": "HOT IN CREAM STRONG TUBE 60G",
    "category": "Retail",
    "barcode": "8997021870908",
    "purchasePrice": 34500,
    "sellingPrice": 49000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1239",
    "name": "SOUJI HS LIQ 100 ML",
    "category": "Retail",
    "barcode": "8990000001239",
    "purchasePrice": 17900,
    "sellingPrice": 28000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 24",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1240",
    "name": "ANTIS HS LIQ  J.NIPIS 55ML",
    "category": "Retail",
    "barcode": "8990000001240",
    "purchasePrice": 20300,
    "sellingPrice": 31000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1241",
    "name": "Wardah UV Shield Aqua Fresh Essence SPF 50 PA ++++ 30 ml",
    "category": "Retail",
    "barcode": "8990000001241",
    "purchasePrice": 57100,
    "sellingPrice": 68000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1242",
    "name": "SKRINEER MASK HIJAB 5S",
    "category": "Retail",
    "barcode": "8990000001242",
    "purchasePrice": 5200,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1243",
    "name": "SKRINEER MASK GREY 5S",
    "category": "Retail",
    "barcode": "8990000001243",
    "purchasePrice": 5200,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1244",
    "name": "NEXCARE MASK CARBON 2S+1S",
    "category": "Retail",
    "barcode": "8990000001244",
    "purchasePrice": 24700,
    "sellingPrice": 33000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1245",
    "name": "NEXCARE MASK DAILY 3S+1S",
    "category": "Retail",
    "barcode": "8990000001245",
    "purchasePrice": 6000,
    "sellingPrice": 11000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1246",
    "name": "POKANA MASK DUCKBILL 2S",
    "category": "Retail",
    "barcode": "8990000001246",
    "purchasePrice": 13900,
    "sellingPrice": 21000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1247",
    "name": "POKANA MASK KN-95 COLOR SRIES2S",
    "category": "Retail",
    "barcode": "8990000001247",
    "purchasePrice": 27000,
    "sellingPrice": 39000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1248",
    "name": "SENSI CONVEX EARLOOP 4PLY 2S",
    "category": "Retail",
    "barcode": "8990000001248",
    "purchasePrice": 19900,
    "sellingPrice": 28000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1249",
    "name": "SENSI MASK DUCKBILL 6S",
    "category": "Retail",
    "barcode": "8990000001249",
    "purchasePrice": 16500,
    "sellingPrice": 24000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 25",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1250",
    "name": "GARNIER MICELLAR WTR PINK 125ML",
    "category": "Retail",
    "barcode": "8990000001250",
    "purchasePrice": 34900,
    "sellingPrice": 47000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1251",
    "name": "GARNIER MICELLAR OIL INFUS 50ML",
    "category": "Retail",
    "barcode": "8990000001251",
    "purchasePrice": 32700,
    "sellingPrice": 44000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1252",
    "name": "GARNIER MICELLAR WTR PINK 50ML",
    "category": "Retail",
    "barcode": "8990000001252",
    "purchasePrice": 24900,
    "sellingPrice": 36000,
    "quantity": 50,
    "supplierName": "Mitra Apparel Nusantara",
    "unit": "pcs",
    "shelfLocation": "Retail Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1253",
    "name": "Ginger orange Spicy",
    "category": "Beverages",
    "barcode": "8990000001253",
    "purchasePrice": 28000,
    "sellingPrice": 34000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1254",
    "name": "Retinol",
    "category": "Beverages",
    "barcode": "8990000001254",
    "purchasePrice": 28000,
    "sellingPrice": 34000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1255",
    "name": "Balnacing Hormones",
    "category": "Beverages",
    "barcode": "8990000001255",
    "purchasePrice": 28000,
    "sellingPrice": 34000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1256",
    "name": "Ocean Boost",
    "category": "Beverages",
    "barcode": "8990000001256",
    "purchasePrice": 28000,
    "sellingPrice": 34000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1257",
    "name": "After Party",
    "category": "Beverages",
    "barcode": "8990000001257",
    "purchasePrice": 28000,
    "sellingPrice": 34000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1258",
    "name": "MUNGBEE ORIGINAL",
    "category": "Beverages",
    "barcode": "8990000001258",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1259",
    "name": "MUNGBEE ES TELER",
    "category": "Beverages",
    "barcode": "8990000001259",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 26",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1260",
    "name": "MUNGBEE ES DOGER",
    "category": "Beverages",
    "barcode": "8990000001260",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1261",
    "name": "MUNGBEE CHOCO CREAM",
    "category": "Beverages",
    "barcode": "8990000001261",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1262",
    "name": "MUNGBEE BLACK STICKY RICE",
    "category": "Beverages",
    "barcode": "8990000001262",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1263",
    "name": "MUNGBEE VEGAN ORIGINAL",
    "category": "Beverages",
    "barcode": "8990000001263",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1264",
    "name": "MUNGBEE VEGAN ES TELER",
    "category": "Beverages",
    "barcode": "8990000001264",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1265",
    "name": "MUNGBEE VEGAN ES DOGER",
    "category": "Beverages",
    "barcode": "8990000001265",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1266",
    "name": "MUNGBEE VEGAN BLACK STICKY RICE",
    "category": "Beverages",
    "barcode": "8990000001266",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1267",
    "name": "JUJA CORN MILK & CHEESE",
    "category": "Beverages",
    "barcode": "8990000001267",
    "purchasePrice": 25000,
    "sellingPrice": 30000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1268",
    "name": "Acaraki Golden Sparkling",
    "category": "Beverages",
    "barcode": "8990000001268",
    "purchasePrice": 11000,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1269",
    "name": "YAKULT 5S",
    "category": "Beverages",
    "barcode": "8990000001269",
    "purchasePrice": 11200,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 27",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1270",
    "name": "YAKULT LIGHT 5X65ML",
    "category": "Beverages",
    "barcode": "8990000001270",
    "purchasePrice": 13700,
    "sellingPrice": 19000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1271",
    "name": "KINO LRTN JAMBU CAN 320ML",
    "category": "Beverages",
    "barcode": "8990000001271",
    "purchasePrice": 5800,
    "sellingPrice": 9000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1272",
    "name": "KINO LRTN LECI CAN 320ML",
    "category": "Beverages",
    "barcode": "8990000001272",
    "purchasePrice": 5800,
    "sellingPrice": 9000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1273",
    "name": "KINO LRTN MELON CAN 320ML",
    "category": "Beverages",
    "barcode": "8990000001273",
    "purchasePrice": 5800,
    "sellingPrice": 9000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1274",
    "name": "KINO LRTN JERUK CAN 320ML",
    "category": "Beverages",
    "barcode": "8990000001274",
    "purchasePrice": 5800,
    "sellingPrice": 9000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1275",
    "name": "KINO LRTN ANGGUR CAN 320ML",
    "category": "Beverages",
    "barcode": "8990000001275",
    "purchasePrice": 5800,
    "sellingPrice": 9000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1276",
    "name": "KINO LRTN STRAWBERRY CAN 320ML",
    "category": "Beverages",
    "barcode": "8990000001276",
    "purchasePrice": 5800,
    "sellingPrice": 9000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1277",
    "name": "SINDE LRTN JERUK CAN 320ML",
    "category": "Beverages",
    "barcode": "8990000001277",
    "purchasePrice": 7500,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1278",
    "name": "SINDE LRTN JAMBU CAN 320ML",
    "category": "Beverages",
    "barcode": "8999988888842",
    "purchasePrice": 7500,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1279",
    "name": "SINDE LRTN LECI CAN 320ML",
    "category": "Beverages",
    "barcode": "8990000001279",
    "purchasePrice": 7500,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 28",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1280",
    "name": "OLATTE PEAR",
    "category": "Beverages",
    "barcode": "8990000001280",
    "purchasePrice": 10000,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1281",
    "name": "OLATTE PEACH",
    "category": "Beverages",
    "barcode": "8990000001281",
    "purchasePrice": 10000,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1282",
    "name": "OLATTE APPLE",
    "category": "Beverages",
    "barcode": "8990000001282",
    "purchasePrice": 10000,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1283",
    "name": "OLATTE STRAWBERRY",
    "category": "Beverages",
    "barcode": "8990000001283",
    "purchasePrice": 10000,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1284",
    "name": "NUTRIVE BENECOL B.CRNT BTL100ML",
    "category": "Beverages",
    "barcode": "8990000001284",
    "purchasePrice": 6900,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1285",
    "name": "NUTRIVE BENECOL LYCHEE BTL100ML",
    "category": "Beverages",
    "barcode": "8990000001285",
    "purchasePrice": 6900,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1286",
    "name": "YEOS CINCAU CAN 300ML",
    "category": "Beverages",
    "barcode": "8990000001286",
    "purchasePrice": 6000,
    "sellingPrice": 9000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1287",
    "name": "CAP PANDA CINCAU CAN 310ML",
    "category": "Beverages",
    "barcode": "899227500582",
    "purchasePrice": 9900,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1288",
    "name": "BUAVITA JUICE LYCHE TP 245ML",
    "category": "Beverages",
    "barcode": "8998009020216",
    "purchasePrice": 8400,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1289",
    "name": "BUAVITA JUICE MANGO TP 245ML",
    "category": "Beverages",
    "barcode": "8998009020193",
    "purchasePrice": 8400,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 29",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1290",
    "name": "BUAVITA JUICE GUAVA TP 250ML",
    "category": "Beverages",
    "barcode": "8998009020186",
    "purchasePrice": 8400,
    "sellingPrice": 10000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1291",
    "name": "REDBULL ENERGY DRINK CAN 250ML",
    "category": "Beverages",
    "barcode": "8990000001291",
    "purchasePrice": 18000,
    "sellingPrice": 25000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1292",
    "name": "KRATINDAENG GOLD CAN 250ML",
    "category": "Beverages",
    "barcode": "8997028440012",
    "purchasePrice": 10000,
    "sellingPrice": 15000,
    "quantity": 50,
    "supplierName": "Distributor Minuman Segar",
    "unit": "botol",
    "shelfLocation": "Beverages Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1293",
    "name": "OISHI SPONGE CRUNCH CHO 100G",
    "category": "Food",
    "barcode": "8997004301429",
    "purchasePrice": 14490,
    "sellingPrice": 20000,
    "quantity": 8,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1294",
    "name": "OISHI SPONGE CRUNCH UBI 100G",
    "category": "Food",
    "barcode": "8997004310063",
    "purchasePrice": 14490,
    "sellingPrice": 20000,
    "quantity": 19,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1295",
    "name": "OISHI PILLOWS CHOCOLATE 100G",
    "category": "Food",
    "barcode": "8997004301108",
    "purchasePrice": 10290,
    "sellingPrice": 15000,
    "quantity": 14,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1296",
    "name": "RICHEESE NABATI WFR 110G",
    "category": "Food",
    "barcode": "8993175537285",
    "purchasePrice": 10390,
    "sellingPrice": 15000,
    "quantity": 31,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1297",
    "name": "RICHOCO NABATI WFR 110G",
    "category": "Food",
    "barcode": "8993175533836",
    "purchasePrice": 7090,
    "sellingPrice": 15000,
    "quantity": 27,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1298",
    "name": "ROMA MALKIST CRACKERS 105G",
    "category": "Food",
    "barcode": "8996001302026",
    "purchasePrice": 9690,
    "sellingPrice": 15000,
    "quantity": 30,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1299",
    "name": "ROMA MALKIST CHOCOLATE 105G",
    "category": "Food",
    "barcode": "8996001302637",
    "purchasePrice": 9890,
    "sellingPrice": 15000,
    "quantity": 25,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 30",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1300",
    "name": "GOODTIME DOUBLE CHOCO 72G",
    "category": "Food",
    "barcode": "8886015203115",
    "purchasePrice": 9590,
    "sellingPrice": 15000,
    "quantity": 13,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1301",
    "name": "OREO SANDWICH ORI 105G",
    "category": "Food",
    "barcode": "8992760221028",
    "purchasePrice": 9990,
    "sellingPrice": 15000,
    "quantity": 24,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1302",
    "name": "OREO SAND CHOCO CREME 105G",
    "category": "Food",
    "barcode": "8992760223015",
    "purchasePrice": 9990,
    "sellingPrice": 15000,
    "quantity": 24,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1303",
    "name": "OREO SAND STRAWBERRY 105G",
    "category": "Food",
    "barcode": "7622300136055",
    "purchasePrice": 9990,
    "sellingPrice": 15000,
    "quantity": 21,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1304",
    "name": "ROMA SLAI O'LAI STRAWBERRY 128G",
    "category": "Food",
    "barcode": "8996001304426",
    "purchasePrice": 7790,
    "sellingPrice": 13000,
    "quantity": 24,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1305",
    "name": "TANGO WFR VANILLA POUCH 99G",
    "category": "Food",
    "barcode": "8991102987899",
    "purchasePrice": 12690,
    "sellingPrice": 18000,
    "quantity": 6,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1306",
    "name": "TANGO WFR CHOCO POUCH 99G",
    "category": "Food",
    "barcode": "8991102987875",
    "purchasePrice": 12690,
    "sellingPrice": 18000,
    "quantity": 12,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1307",
    "name": "FITBAR TIRAMISU 20G",
    "category": "Food",
    "barcode": "8992802063302",
    "purchasePrice": 6058,
    "sellingPrice": 10000,
    "quantity": 5,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1308",
    "name": "FITBAR FRUITS 20G",
    "category": "Food",
    "barcode": "8992802060312",
    "purchasePrice": 6058,
    "sellingPrice": 10000,
    "quantity": 5,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1309",
    "name": "SOYJOY ALMOND CHOCO 30G",
    "category": "Food",
    "barcode": "8997035600928",
    "purchasePrice": 10290,
    "sellingPrice": 15000,
    "quantity": 24,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 31",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1310",
    "name": "BENG-BENG CHOCO 3X20G",
    "category": "Food",
    "barcode": "8886001038011",
    "purchasePrice": 9990,
    "sellingPrice": 15000,
    "quantity": 20,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1311",
    "name": "GLICO POCKY DOUBLE CHOCO 39G",
    "category": "Food",
    "barcode": "8990044000031",
    "purchasePrice": 9690,
    "sellingPrice": 14000,
    "quantity": 10,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1312",
    "name": "GLICO POCKY CHOCOLATE 40G",
    "category": "Food",
    "barcode": "8990044000000",
    "purchasePrice": 9690,
    "sellingPrice": 14000,
    "quantity": 10,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1313",
    "name": "GLICO POCKY STRAWBERRY 39G",
    "category": "Food",
    "barcode": "8990044000017",
    "purchasePrice": 9690,
    "sellingPrice": 14000,
    "quantity": 10,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1314",
    "name": "SILVERQUEEN CHO ALMONDS 22G",
    "category": "Food",
    "barcode": "8991001111296",
    "purchasePrice": 10390,
    "sellingPrice": 15000,
    "quantity": 10,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1315",
    "name": "SILVERQUEEN CHO CASHEWS 22G",
    "category": "Food",
    "barcode": "8991001111289",
    "purchasePrice": 10390,
    "sellingPrice": 15000,
    "quantity": 15,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1316",
    "name": "PRINGLES ORIGINAL 42G",
    "category": "Food",
    "barcode": "8886467100260",
    "purchasePrice": 14490,
    "sellingPrice": 21000,
    "quantity": 12,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1317",
    "name": "PRINGLES CHEESY CHEESE 42G",
    "category": "Food",
    "barcode": "8886467105760",
    "purchasePrice": 14490,
    "sellingPrice": 21000,
    "quantity": 10,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1318",
    "name": "MONDE SNACK GOLD 60G",
    "category": "Food",
    "barcode": "8888166989634",
    "purchasePrice": 5490,
    "sellingPrice": 8000,
    "quantity": 24,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1319",
    "name": "TAO KAE NOI SEAWEED ORI 15G",
    "category": "Food",
    "barcode": "8857107231040",
    "purchasePrice": 21090,
    "sellingPrice": 30000,
    "quantity": 39,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 32",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1320",
    "name": "MAMA SUKA R/L PEDAS 2x4G",
    "category": "Food",
    "barcode": "8995102708171",
    "purchasePrice": 13290,
    "sellingPrice": 19000,
    "quantity": 38,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 33",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1321",
    "name": "KATA OMA TLR GBS GULA AREN 50G",
    "category": "Food",
    "barcode": "8997878700113",
    "purchasePrice": 14190,
    "sellingPrice": 21000,
    "quantity": 10,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 33",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1322",
    "name": "KATA OMA TLR GBS KEJU CHDR 50G",
    "category": "Food",
    "barcode": "8997878700120",
    "purchasePrice": 14190,
    "sellingPrice": 21000,
    "quantity": 5,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 33",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1323",
    "name": "KATA OMA TLR GBS JGNG BKR MNTGA 50G",
    "category": "Food",
    "barcode": "8997878701851",
    "purchasePrice": 13990,
    "sellingPrice": 20000,
    "quantity": 22,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 33",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  },
  {
    "id": "PRD-1324",
    "name": "KATA OMA TLR GBS SAMBAL BALADO 50G",
    "category": "Food",
    "barcode": "8997878700472",
    "purchasePrice": 14190,
    "sellingPrice": 21000,
    "quantity": 17,
    "supplierName": "Distributor Snack Nusantara",
    "unit": "pack",
    "shelfLocation": "Food Shelf 33",
    "createdAt": "2026-10-04T00:00:00.000Z",
    "updatedAt": "2026-10-04T00:00:00.000Z"
  }
];

export const INITIAL_SAMPLE_CUSTOMERS: Customer[] = [
  {
    id: 'CUST-1001',
    name: 'Budi Santoso',
    phone: '081298761001',
    email: 'budi.santoso@gmail.com',
    address: 'Jl. Pahlawan No. 18, Cisarua, Bogor',
    birthday: '1988-11-27',
    notes: 'Sering belanja kaos dan tumbler sebelum hiking.',
    totalSpent: 875000,
    loyaltyPoints: 87,
    storeCredit: 0,
    outstandingDues: 0,
    tag: 'VIP',
    createdAt: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
  },
  {
    id: 'CUST-1002',
    name: 'Dewi Lestari',
    phone: '081387650022',
    email: 'dewi.lestari@yahoo.com',
    address: 'Cluster Melati, Sentul City, Bogor',
    birthday: '1992-05-14',
    notes: 'Pesan snack YAVA untuk kantor.',
    totalSpent: 642000,
    loyaltyPoints: 64,
    storeCredit: 25000,
    outstandingDues: 0,
    tag: 'Wholesale',
    createdAt: new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString(),
  },
  {
    id: 'CUST-1003',
    name: 'Andi Wijaya',
    phone: '082112340033',
    address: 'Gg. Masjid Al-Ikhlas, Megamendung, Bogor',
    totalSpent: 166000,
    loyaltyPoints: 16,
    storeCredit: 0,
    outstandingDues: 0,
    tag: 'Regular',
    createdAt: new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString(),
  },
  {
    id: 'CUST-1004',
    name: 'Rina Kartika',
    phone: '085712340044',
    email: 'rina.kartika@outlook.com',
    address: 'Jl. Raya Cibereum, Megamendung',
    birthday: '1996-08-02',
    notes: 'Pelanggan akhir pekan, biasanya bayar QRIS.',
    totalSpent: 308000,
    loyaltyPoints: 30,
    storeCredit: 0,
    outstandingDues: 0,
    tag: 'Regular',
    createdAt: new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString(),
  }
];

export const INITIAL_SAMPLE_SUPPLIERS: Supplier[] = [
  {
    id: 'SUP-101',
    name: 'Gudang Grosir Nusantara',
    companyName: 'PT Distribusi Retail Nusantara',
    phone: '022-7801290',
    email: 'gudang@retailnusantara.co.id',
    gstin: 'NPWP 01.234.567.8-901.000',
    address: 'Jl. Raya Soreang KM 11, Bandung',
    paymentTerms: 'Konsinyasi 30 hari',
    outstandingBalance: 18500000,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'SUP-102',
    name: 'YAVA Snack Distribution',
    companyName: 'PT Yava Indonesia',
    phone: '021-57940800',
    email: 'order@yava.co.id',
    gstin: 'NPWP 02.345.678.9-012.000',
    address: 'Kawasan Industri Pulogadung, Jakarta Timur',
    paymentTerms: 'Tunai saat terima',
    outstandingBalance: 0,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'SUP-103',
    name: 'Konter Minuman Puncak',
    companyName: 'CV Sumber Segar Bogor',
    phone: '0251-8247700',
    email: 'admin@sumbersegar.co.id',
    gstin: 'NPWP 03.456.789.0-123.000',
    address: 'Jl. Raya Puncak, Cisarua, Bogor',
    paymentTerms: '7 hari',
    outstandingBalance: 1250000,
    createdAt: new Date().toISOString(),
  }
];

export const INITIAL_SAMPLE_EMPLOYEES: Employee[] = [
  {
    id: 'EMP-01',
    name: 'Agus Priyanto',
    phone: '081234567890',
    address: 'Jl. Raya Puncak KM 87, Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Owner',
    pin: '7788',
    status: 'Active',
    jabatan: 'Store Owner',
  },
  {
    id: 'EMP-02',
    name: 'Jaka Saputra',
    phone: '082113784858',
    address: 'Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Manager',
    pin: '1702',
    status: 'Active',
    nik: '260572',
    jabatan: 'Retail Supervisor',
  },
  {
    id: 'EMP-03',
    name: 'Siti Rahayu',
    phone: '085710937867',
    address: 'Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Cashier',
    pin: '1122',
    status: 'Active',
    nik: '260717',
    jabatan: 'Cashier',
  },
  {
    id: 'EMP-04',
    name: 'Adinda Delia Putri',
    phone: '085881749281',
    address: 'Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Cashier',
    pin: '1123',
    status: 'Active',
    nik: '',
    jabatan: 'Cashier',
  },
  {
    id: 'EMP-05',
    name: 'Siti Nandita Febriani',
    phone: '085770254210',
    address: 'Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Cashier',
    pin: '1124',
    status: 'Active',
    nik: '',
    jabatan: 'Cashier',
  },
  {
    id: 'EMP-06',
    name: 'Sismelati Kartika',
    phone: '088294716446',
    address: 'Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Cashier',
    pin: '1125',
    status: 'Active',
    nik: '261120',
    jabatan: 'Retail Assistant',
  },
  {
    id: 'EMP-07',
    name: 'Syalkha Raihan Ramadhan',
    phone: '085218007983',
    address: 'Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Cashier',
    pin: '1126',
    status: 'Active',
    nik: '260679',
    jabatan: 'Retail Assistant',
  },
  {
    id: 'EMP-08',
    name: 'Muhammad Maulana',
    phone: '081224192697',
    address: 'Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Cashier',
    pin: '1127',
    status: 'Active',
    nik: '',
    jabatan: 'Retail Assistant',
  },
  {
    id: 'EMP-09',
    name: 'Fathin Abdurrahim',
    phone: '082192560440',
    address: 'Megamendung, Bogor',
    branchId: 'BRANCH-01',
    joiningDate: '2024-01-01',
    role: 'Cashier',
    pin: '1128',
    status: 'Active',
    nik: '',
    jabatan: 'Retail Assistant',
  },
];

export const INITIAL_SAMPLE_EXPENSES: Expense[] = [
  {
    id: 'EXP-101',
    title: 'Sewa kios Megamendung',
    category: 'Rent',
    amount: 15000000,
    date: new Date().toISOString().split('T')[0],
    paymentMode: 'Bank',
    notes: 'Sewa November, transfer ke rekening pengelola kawasan',
    branchId: 'BRANCH-01',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'EXP-102',
    title: 'Listrik PLN toko',
    category: 'Electricity',
    amount: 1850000,
    date: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString().split('T')[0],
    paymentMode: 'QRIS',
    notes: 'Token dan tagihan AC serta lampu display',
    branchId: 'BRANCH-01',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'EXP-103',
    title: 'Internet IndiHome kasir',
    category: 'Internet',
    amount: 350000,
    date: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString().split('T')[0],
    paymentMode: 'QRIS',
    notes: 'Paket 50 Mbps untuk mesin kasir dan Wi-Fi tamu',
    branchId: 'BRANCH-01',
    createdAt: new Date().toISOString(),
  }
];

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600 * 1000).toISOString();

export const INITIAL_SAMPLE_SALES: Sale[] = [
  {
    id: 'SALE-101',
    invoiceNumber: 'INV-2026-0001',
    dateTime: hoursAgo(2),
    branchId: 'BRANCH-01',
    customerId: 'CUST-1001',
    customerName: 'Budi Santoso',
    customerPhone: '081298761001',
    items: [
      {
        id: 'SI-101',
        productId: 'PRD-1001',
        productName: 'T-Shirt (Currently Sunbathing)',
        barcode: '8990000001001',
        unitPurchasePrice: 72500,
        unitSellingPrice: 110000,
        quantity: 1,
        totalPrice: 110000,
      },
      {
        id: 'SI-102',
        productId: 'PRD-1017',
        productName: "YAVA YA'Bites ChocO Banana 35g",
        barcode: '8997033003622',
        unitPurchasePrice: 6800,
        unitSellingPrice: 12000,
        quantity: 2,
        totalPrice: 24000,
      },
    ],
    subtotal: 134000,
    taxPercent: 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 134000,
    receivedAmount: 150000,
    changeAmount: 16000,
    paymentMode: 'Cash',
    paymentStatus: 'Paid',
    totalProfit: 47900,
    status: 'Completed',
    cashierName: 'Siti Rahayu',
  },
  {
    id: 'SALE-102',
    invoiceNumber: 'INV-2026-0002',
    dateTime: hoursAgo(26),
    branchId: 'BRANCH-01',
    customerId: 'CUST-1003',
    customerName: 'Andi Wijaya',
    customerPhone: '082112340033',
    items: [
      {
        id: 'SI-103',
        productId: 'PRD-1005',
        productName: 'Baseball Cap (Topi) Dewasa',
        barcode: '8990000001005',
        unitPurchasePrice: 44000,
        unitSellingPrice: 67000,
        quantity: 1,
        totalPrice: 67000,
      },
      {
        id: 'SI-104',
        productId: 'PRD-1007',
        productName: 'Payung Lipat Otomatis Hitam',
        barcode: '8990000001007',
        unitPurchasePrice: 65000,
        unitSellingPrice: 99000,
        quantity: 1,
        totalPrice: 99000,
      },
    ],
    subtotal: 166000,
    taxPercent: 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 166000,
    receivedAmount: 166000,
    changeAmount: 0,
    paymentMode: 'QRIS',
    paymentStatus: 'Paid',
    totalProfit: 57000,
    status: 'Completed',
    cashierName: 'Adinda Delia Putri',
  },
  {
    id: 'SALE-103',
    invoiceNumber: 'INV-2026-0003',
    dateTime: hoursAgo(50),
    branchId: 'BRANCH-01',
    customerId: 'CUST-1004',
    customerName: 'Rina Kartika',
    customerPhone: '085712340044',
    items: [
      {
        id: 'SI-105',
        productId: 'PRD-1011',
        productName: 'Tumbler Stainless TS-64',
        barcode: '8990000001011',
        unitPurchasePrice: 159000,
        unitSellingPrice: 241000,
        quantity: 1,
        totalPrice: 241000,
      },
    ],
    subtotal: 241000,
    taxPercent: 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 241000,
    receivedAmount: 241000,
    changeAmount: 0,
    paymentMode: 'Card',
    paymentStatus: 'Paid',
    totalProfit: 82000,
    status: 'Completed',
    cashierName: 'Jaka Saputra',
  },
  {
    id: 'SALE-104',
    invoiceNumber: 'INV-2026-0004',
    dateTime: hoursAgo(5),
    branchId: 'BRANCH-01',
    customerName: 'Pelanggan Umum',
    items: [
      {
        id: 'SI-106',
        productId: 'PRD-1017',
        productName: "YAVA YA'Bites ChocO Banana 35g",
        barcode: '8997033003622',
        unitPurchasePrice: 6800,
        unitSellingPrice: 12000,
        quantity: 3,
        totalPrice: 36000,
      },
    ],
    subtotal: 36000,
    taxPercent: 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 36000,
    receivedAmount: 50000,
    changeAmount: 14000,
    paymentMode: 'Cash',
    paymentStatus: 'Paid',
    totalProfit: 15600,
    status: 'Completed',
    cashierName: 'Siti Rahayu',
  },
  {
    id: 'SALE-105',
    invoiceNumber: 'INV-2026-0005',
    dateTime: hoursAgo(76),
    branchId: 'BRANCH-02',
    customerId: 'CUST-1002',
    customerName: 'Dewi Lestari',
    customerPhone: '081387650022',
    items: [
      {
        id: 'SI-107',
        productId: 'PRD-1006',
        productName: 'Baseball Cap (Topi) Kids',
        barcode: '8990000001006',
        unitPurchasePrice: 44000,
        unitSellingPrice: 67000,
        quantity: 2,
        totalPrice: 134000,
      },
    ],
    subtotal: 134000,
    taxPercent: 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 134000,
    receivedAmount: 134000,
    changeAmount: 0,
    paymentMode: 'UPI',
    paymentStatus: 'Paid',
    totalProfit: 46000,
    status: 'Completed',
    cashierName: 'Muhammad Maulana',
  },
];

class SQLiteStorageEngine {
  private settings: ShopSettings;
  private products: Product[];
  private sales: Sale[];
  private stockLogs: IncomingStockLog[];
  private customers: Customer[];
  private suppliers: Supplier[];
  private purchaseOrders: PurchaseOrder[];
  private expenses: Expense[];
  private employees: Employee[];
  private attendance: AttendanceRecord[];
  private heldBills: HeldBill[];
  private returns: SaleReturn[];
  private auditLogs: AuditLog[];
  private branches: Branch[];
  private cashShifts: CashRegisterShift[];
  private cashTxns: CashTransaction[];
  private priceHistory: PriceHistoryRecord[];
  private categories: CategoryNode[];
  private customerLedgers: CustomerLedgerEntry[];
  private recycleBin: RecycleBinItem[];
  private updates: UpdatePackage[];
  private edcConfigs: EdcConfiguration[];
  private transactionOutbox: TransactionOutboxItem[];
  private productSyncMeta: ProductSyncMeta;
  private currentUser: Employee | null = null;
  private nativeDbHandler: ((params: { sale: Sale; items: SaleItem[]; outboxItem: TransactionOutboxItem }) => void) | null = null;
  private lastNativeHydrateAt = 0;
  private documentAdapter: LocalDocumentAdapter | null = null;

  public setNativeDbHandler(handler: ((params: { sale: Sale; items: SaleItem[]; outboxItem: TransactionOutboxItem }) => void) | null): void {
    this.nativeDbHandler = handler;
  }

  constructor() {
    this.documentAdapter = installLocalDocumentAdapter();
    if (this.documentAdapter) {
      const storage = this.safeGetLocalStorage();
      if (storage) {
        this.documentAdapter.migrateOnce(readLegacyBusinessDocuments(storage));
      }
    }
    this.settings = this.loadData(STORAGE_KEYS.SETTINGS, DEFAULT_SETTINGS);
    // Cadangan lokal: upgrade 0%/10% lama ke PPN 11% (tarif produk tetap dari sync).
    let settingsNeedPersist = false;
    if (
      this.settings.defaultTaxPercent === 0 ||
      this.settings.defaultTaxPercent === 10 ||
      this.settings.defaultTaxPercent === undefined
    ) {
      this.settings.defaultTaxPercent = 11;
      settingsNeedPersist = true;
    }
    if (this.settings.showTaxOnReceipt === false || this.settings.showTaxOnReceipt === undefined) {
      this.settings.showTaxOnReceipt = true;
      settingsNeedPersist = true;
    }
    const legacyShopNames = new Set(['EIGER Mart', 'EIGER MART', 'EIGER Mart & Retail', 'Retail POS']);
    if (legacyShopNames.has(this.settings.shopName)) {
      this.settings.shopName = 'SakuPOS - Retail';
      settingsNeedPersist = true;
    }
    if (this.settings.merchantName && legacyShopNames.has(this.settings.merchantName)) {
      this.settings.merchantName = 'SakuPOS - Retail';
      settingsNeedPersist = true;
    }
    if (this.settings.companyName && legacyShopNames.has(this.settings.companyName)) {
      this.settings.companyName = DEFAULT_COMPANY_NAME;
      settingsNeedPersist = true;
    }
    if (
      this.settings.defaultPaymentNote &&
      /EIGER|Retail POS/i.test(this.settings.defaultPaymentNote)
    ) {
      this.settings.defaultPaymentNote = 'Terima kasih telah berbelanja di SakuPOS - Retail!';
      settingsNeedPersist = true;
    }
    if (
      this.settings.inclusiveTaxNote &&
      /EIGER|Retail POS/i.test(this.settings.inclusiveTaxNote)
    ) {
      this.settings.inclusiveTaxNote = DEFAULT_INCLUSIVE_TAX_NOTE;
      settingsNeedPersist = true;
    }
    if (settingsNeedPersist) {
      this.persistSettings();
    }
    this.products = this.loadData(STORAGE_KEYS.PRODUCTS, INITIAL_SAMPLE_PRODUCTS);

    // Auto-sync updated product inventory if version changed
    const PRODUCT_DB_VERSION = 'v4_sakupos_inventory_20261127';
    try {
      const storage = this.safeGetLocalStorage();
      if (storage) {
        const currentVersion =
          storage.getItem('sakupos_products_version') ||
          storage.getItem('eiger_mart_products_version');
        if (currentVersion !== PRODUCT_DB_VERSION) {
          this.products = INITIAL_SAMPLE_PRODUCTS;
          this.persistProducts();
          storage.setItem('sakupos_products_version', PRODUCT_DB_VERSION);
        }
      }
    } catch (e) {
      console.error('Failed to sync product inventory version:', e);
    }
    this.sales = this.loadData(STORAGE_KEYS.SALES, INITIAL_SAMPLE_SALES);
    this.stockLogs = this.loadData(STORAGE_KEYS.STOCK_LOGS, []);
    this.customers = this.loadData(STORAGE_KEYS.CUSTOMERS, INITIAL_SAMPLE_CUSTOMERS);
    this.suppliers = this.loadData(STORAGE_KEYS.SUPPLIERS, INITIAL_SAMPLE_SUPPLIERS);
    this.purchaseOrders = this.loadData(STORAGE_KEYS.PURCHASE_ORDERS, []);
    this.expenses = this.loadData(STORAGE_KEYS.EXPENSES, INITIAL_SAMPLE_EXPENSES);
    const loadedEmployees: Employee[] = this.loadData(STORAGE_KEYS.EMPLOYEES, INITIAL_SAMPLE_EMPLOYEES);
    const existingPins = new Set(loadedEmployees.map((e: Employee) => e.pin));
    let hasNewEmp = false;
    for (const seedEmp of INITIAL_SAMPLE_EMPLOYEES) {
      if (!existingPins.has(seedEmp.pin)) {
        loadedEmployees.push(seedEmp);
        hasNewEmp = true;
      }
    }
    this.employees = loadedEmployees;
    if (hasNewEmp) {
      this.persistEmployees();
    }
    this.attendance = this.loadData(STORAGE_KEYS.ATTENDANCE, []);
    this.heldBills = this.loadData(STORAGE_KEYS.HELD_BILLS, []);
    this.returns = this.loadData(STORAGE_KEYS.RETURNS, []);
    this.auditLogs = this.loadData(STORAGE_KEYS.AUDIT_LOGS, []);
    this.branches = this.loadData(STORAGE_KEYS.BRANCHES, INITIAL_SAMPLE_BRANCHES);
    this.cashShifts = this.loadData(STORAGE_KEYS.CASH_SHIFTS, []);
    this.cashTxns = this.loadData(STORAGE_KEYS.CASH_TXNS, []);
    this.priceHistory = this.loadData(STORAGE_KEYS.PRICE_HISTORY, []);
    this.categories = this.loadData(STORAGE_KEYS.CATEGORIES, INITIAL_SAMPLE_CATEGORIES);
    this.customerLedgers = this.loadData(STORAGE_KEYS.CUSTOMER_LEDGERS, []);
    this.recycleBin = this.loadData(STORAGE_KEYS.RECYCLE_BIN, []);
    this.updates = this.loadData(STORAGE_KEYS.UPDATES, INITIAL_SAMPLE_UPDATES);
    this.edcConfigs = this.loadData(STORAGE_KEYS.EDC_CONFIGS, []);
    this.migrateLegacyEdcSerialBaudRates();
    this.transactionOutbox = this.loadData(STORAGE_KEYS.TRANSACTION_OUTBOX, []);
    this.productSyncMeta = this.loadData(STORAGE_KEYS.PRODUCT_SYNC_META, {
      lastSyncAt: null,
      totalProducts: this.products.length,
      status: 'idle',
      lastError: null,
    });

    this.applyDemoSeedIfNeeded();

    // Jangan default ke employees[0] (Super Admin) — pulihkan kasir SSO/PIN terakhir.
    this.currentUser = resolvePersistedPosSessionEmployee();
    if (this.currentUser && !loadPosSessionEmployee()) {
      persistPosSessionEmployee(this.currentUser);
    }

    // Auto initialize an open cash register shift if none open today
    this.ensureActiveCashShift();

    // Reclaim stalled in-flight outbox items on startup
    this.reclaimStalledInFlightOutbox();

    // Baris yang sudah commit di native SQLite tapi hilang dari localStorage (origin lain / kuota).
    this.hydrateMissingNativeSales();

    // Reconstruct any missing outbox items from committed sales (crash recovery protocol)
    this.reconcileMissingOutboxFromSales();
  }

  /** Sekali jalan: ganti master demo lama dengan data toko retail SakuPOS. */
  private applyDemoSeedIfNeeded(): void {
    const storage = this.safeGetLocalStorage();
    if (!storage) return;
    const version = 'v2_sakupos_retail_20261127';
    if (storage.getItem('retail_pos_demo_seed') === version) return;

    this.branches = INITIAL_SAMPLE_BRANCHES;
    this.categories = INITIAL_SAMPLE_CATEGORIES;
    this.customers = INITIAL_SAMPLE_CUSTOMERS;
    this.suppliers = INITIAL_SAMPLE_SUPPLIERS;
    this.expenses = INITIAL_SAMPLE_EXPENSES;
    this.employees = INITIAL_SAMPLE_EMPLOYEES.map((employee) => ({ ...employee }));
    if (this.sales.length <= 1) {
      this.sales = INITIAL_SAMPLE_SALES;
      this.persistSales();
    }
    this.stockLogs = [
      {
        id: 'STK-101',
        productId: 'PRD-1001',
        productName: 'T-Shirt (Currently Sunbathing)',
        barcode: '8990000001001',
        quantityAdded: 24,
        previousQuantity: 26,
        newQuantity: 50,
        purchasePrice: 72500,
        supplierName: 'Gudang Grosir Nusantara',
        dateTime: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(),
      },
      {
        id: 'STK-102',
        productId: 'PRD-1017',
        productName: "YAVA YA'Bites ChocO Banana 35g",
        barcode: '8997033003622',
        quantityAdded: 48,
        previousQuantity: 2,
        newQuantity: 50,
        purchasePrice: 6800,
        supplierName: 'YAVA Snack Distribution',
        dateTime: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
      },
    ];
    this.persistBranches();
    this.persistCategories();
    this.persistCustomers();
    this.persistSuppliers();
    this.persistExpenses();
    this.persistEmployees();
    this.persistStockLogs();
    storage.setItem('retail_pos_demo_seed', version);
  }

  /** Tarik ulang penjualan native yang belum ada di memori. Aman dipanggil berulang. */
  public ensureNativeSalesHydrated(): number {
    const now = Date.now();
    if (now - this.lastNativeHydrateAt < 1500) return 0;
    const added = this.hydrateMissingNativeSales();
    if (typeof window !== 'undefined' && typeof window.electronAPI?.db?.listSalesWithItemsSync === 'function') {
      this.lastNativeHydrateAt = now;
    }
    return added;
  }

  /**
   * History membaca localStorage. Salin setiap penjualan native yang belum ada di memori,
   * termasuk yang sudah sync. Status synced tetap synced, jadi tidak dibuat ulang di ERP.
   * Pencocokan pakai id penjualan, bukan nomor faktur.
   */
  private hydrateMissingNativeSales(): number {
    if (typeof window === 'undefined') return 0;
    const list = window.electronAPI?.db?.listSalesWithItemsSync;
    if (typeof list !== 'function') return 0;

    let res: { success: boolean; sales?: Array<Record<string, unknown>>; error?: string };
    try {
      res = list();
    } catch {
      return 0;
    }
    if (!res?.success || !Array.isArray(res.sales) || res.sales.length === 0) return 0;

    const knownIds = new Set<string>();
    for (const sale of this.sales) {
      if (sale.id) knownIds.add(sale.id.trim().toLowerCase());
    }

    let added = 0;
    let sealedSynced = 0;
    for (const row of res.sales) {
      const syncStatus = String(row.erpSyncStatus || 'pending');
      const id = String(row.id || '').trim();
      const invoiceNumber = String(row.invoiceNumber || '').trim();
      if (!id || !invoiceNumber) continue;
      // Cocokkan hanya id. Nomor faktur bisa bentrok setelah ERP mengganti trx_code.
      if (knownIds.has(id.toLowerCase())) {
        if (syncStatus === 'synced') {
          const existing = this.sales.find(sale => sale.id.trim().toLowerCase() === id.toLowerCase());
          if (existing && existing.erpSyncStatus !== 'synced') {
            existing.erpSyncStatus = 'synced';
            existing.erpSyncError = undefined;
            const outbox = this.transactionOutbox.find(item => item.saleId === existing.id);
            if (outbox && outbox.status !== 'SYNCED') {
              outbox.status = 'SYNCED';
              outbox.syncedAt = outbox.syncedAt || new Date().toISOString();
              outbox.lastError = null;
            }
            sealedSynced += 1;
          }
        }
        continue;
      }

      const rawItems = Array.isArray(row.items) ? row.items : [];
      const items: SaleItem[] = rawItems.map((item, index) => {
        const line = item as Record<string, unknown>;
        return {
          id: String(line.id || `${id}-ITEM-${index + 1}`),
          productId: String(line.productId || ''),
          productName: String(line.productName || 'Barang POS'),
          barcode: String(line.barcode || ''),
          unitPurchasePrice: Number(line.unitPurchasePrice || 0),
          unitSellingPrice: Number(line.unitSellingPrice || 0),
          quantity: Number(line.quantity || 0),
          totalPrice: Number(line.totalPrice || 0),
          variantName: line.variantName ? String(line.variantName) : undefined,
        };
      });

      const erpSyncStatus: Sale['erpSyncStatus'] =
        syncStatus === 'synced' || syncStatus === 'failed' || syncStatus === 'syncing' || syncStatus === 'pending'
          ? syncStatus
          : 'pending';
      const paymentMode = String(row.paymentMode || 'Cash') as Sale['paymentMode'];
      const status = String(row.status || 'Completed') as Sale['status'];

      this.sales.push({
        id,
        invoiceNumber,
        dateTime: String(row.dateTime || new Date().toISOString()),
        customerId: row.customerId ? String(row.customerId) : undefined,
        customerName: String(row.customerName || 'Walk-in Customer'),
        customerPhone: String(row.customerPhone || ''),
        items,
        subtotal: Number(row.subtotal || 0),
        taxPercent: Number(row.taxPercent || 0),
        taxAmount: Number(row.taxAmount || 0),
        discountAmount: Number(row.discountAmount || 0),
        totalAmount: Number(row.totalAmount || 0),
        receivedAmount: Number(row.receivedAmount || 0),
        changeAmount: Number(row.changeAmount || 0),
        paymentMode,
        totalProfit: Number(row.totalProfit || 0),
        status,
        notes: String(row.notes || ''),
        cashierName: String(row.cashierName || 'Cashier'),
        paymentNote: row.paymentNote ? String(row.paymentNote) : undefined,
        paymentStatus: row.paymentStatus === 'Pending' ? 'Pending' : 'Paid',
        edcApprovalCode: row.edcApprovalCode ? String(row.edcApprovalCode) : undefined,
        edcRrn: row.edcRrn ? String(row.edcRrn) : undefined,
        edcCardNo: row.edcCardNo ? String(row.edcCardNo) : undefined,
        edcTerminalId: row.edcTerminalId ? String(row.edcTerminalId) : undefined,
        edcBatchNumber: row.edcBatchNumber ? String(row.edcBatchNumber) : undefined,
        edcBank: row.edcBank ? String(row.edcBank) : undefined,
        originatedOnTerminal: true,
        source: 'local',
        erpSyncStatus,
        erpSyncError: row.erpSyncError ? String(row.erpSyncError) : undefined,
      });
      knownIds.add(id.toLowerCase());
      added += 1;
    }

    if (added === 0 && sealedSynced === 0) return 0;
    if (added > 0) {
      this.sales.sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime());
    }
    try {
      if (added > 0 || sealedSynced > 0) this.persistSales();
      if (sealedSynced > 0) this.persistTransactionOutbox();
    } catch (err) {
      console.warn('[SQLite] Gagal menulis ulang localStorage setelah tarik native sales:', err);
    }
    return added;
  }


  private safeGetLocalStorage(): Storage | null {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage;
      }
      if (typeof localStorage !== 'undefined') {
        return localStorage;
      }
    } catch {
      return null;
    }
    return null;
  }

  private loadData<T>(key: string, defaultValue: T): T {
    if (
      this.documentAdapter &&
      key !== STORAGE_KEYS.TRANSACTION_OUTBOX &&
      key !== STORAGE_KEYS.PRODUCT_SYNC_META
    ) {
      const raw = this.documentAdapter.get(key);
      if (raw == null) return defaultValue;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return defaultValue;
      }
    }
    const storage = this.safeGetLocalStorage();
    if (!storage) return defaultValue;
    try {
      const raw = storage.getItem(key);
      if (!raw) {
        try {
          storage.setItem(key, JSON.stringify(defaultValue));
        } catch {}
        return defaultValue;
      }
      return JSON.parse(raw);
    } catch {
      return defaultValue;
    }
  }

  private persistData(key: string, data: unknown): void {
    const json = JSON.stringify(data);
    if (
      this.documentAdapter &&
      key !== STORAGE_KEYS.TRANSACTION_OUTBOX &&
      key !== STORAGE_KEYS.PRODUCT_SYNC_META
    ) {
      this.documentAdapter.set(key, json);
      return;
    }
    const storage = this.safeGetLocalStorage();
    if (!storage) return;
    try {
      storage.setItem(key, json);
    } catch (e) {
      console.error(`Failed to persist data for key ${key}:`, e);
      throw e;
    }
  }

  private persistTransactionOutbox(): void {
    this.persistData(STORAGE_KEYS.TRANSACTION_OUTBOX, this.transactionOutbox);
  }

  private persistProductSyncMeta(): void {
    this.persistData(STORAGE_KEYS.PRODUCT_SYNC_META, this.productSyncMeta);
  }


  // --- Current Active User & Security PIN ---
  public getCurrentUser(): Employee | null {
    return this.currentUser;
  }

  public setCurrentUser(user: Employee | null): void {
    this.currentUser = user;
    if (user) {
      persistPosSessionEmployee(user);
      this.addAuditLog(user.name, 'User Login', `Logged in as ${user.role}`);
    } else {
      clearPosSessionEmployee();
    }
  }

  public verifyEmployeePin(pin: string): Employee | null {
    const emp = this.employees.find(e => e.pin === pin && e.status === 'Active');
    return emp || null;
  }

  // --- Settings ---
  public getSettings(): ShopSettings {
    return { ...this.settings };
  }

  public saveSettings(newSettings: Partial<ShopSettings>): ShopSettings {
    this.settings = { ...this.settings, ...newSettings };
    this.persistData(STORAGE_KEYS.SETTINGS, this.settings);
    this.addAuditLog(this.currentUser?.name || 'System', 'Update Settings', 'Shop settings updated');
    return this.settings;
  }

  // --- Products ---
  public getProducts(): Product[] {
    return [...this.products];
  }

  public getProductByBarcode(barcode: string): Product | undefined {
    const cleaned = barcode.trim();
    return this.products.find(p => 
      p.barcode === cleaned || 
      (p.sku && p.sku.toLowerCase() === cleaned.toLowerCase()) || 
      p.id.toLowerCase() === cleaned.toLowerCase()
    );
  }

  public findProductByBarcode(barcode: string, excludeProductId?: string): Product | undefined {
    const normalized = barcode.trim().toUpperCase();
    if (!normalized) return undefined;
    return this.products.find(p => {
      if (excludeProductId && p.id === excludeProductId) return false;
      const b = (p.barcode || '').trim().toUpperCase();
      const s = (p.sku || '').trim().toUpperCase();
      return b === normalized || s === normalized;
    });
  }

  public getProductById(id: string): Product | undefined {
    return this.products.find(p => p.id === id);
  }

  public saveProduct(productData: Partial<Product> & { name: string; barcode: string; purchasePrice: number; sellingPrice: number; quantity: number }): Product {
    const now = new Date().toISOString();
    let product: Product;

    if (productData.id) {
      const index = this.products.findIndex(p => p.id === productData.id);
      if (index !== -1) {
        const oldProduct = this.products[index];

        // Record Price History if price changed
        if (oldProduct.purchasePrice !== Number(productData.purchasePrice) || oldProduct.sellingPrice !== Number(productData.sellingPrice)) {
          this.recordPriceChange(
            oldProduct.id,
            oldProduct.name,
            oldProduct.purchasePrice,
            Number(productData.purchasePrice),
            oldProduct.sellingPrice,
            Number(productData.sellingPrice)
          );
        }

        product = {
          ...this.products[index],
          ...productData,
          updatedAt: now,
        };
        this.products[index] = product;
        this.addAuditLog(this.currentUser?.name || 'Admin', 'Update Product', `Updated product ${product.name}`);
      } else {
        product = {
          id: productData.id,
          name: productData.name,
          category: productData.category || 'General',
          barcode: productData.barcode,
          purchasePrice: Number(productData.purchasePrice),
          sellingPrice: Number(productData.sellingPrice),
          wholesalePrice: productData.wholesalePrice,
          distributorPrice: productData.distributorPrice,
          vipPrice: productData.vipPrice,
          quantity: Number(productData.quantity),
          supplierName: productData.supplierName || 'General Supplier',
          expiryDate: productData.expiryDate,
          mfgDate: productData.mfgDate,
          batchNumber: productData.batchNumber,
          shelfLocation: productData.shelfLocation || 'Main Display',
          unit: productData.unit || 'pcs',
          createdAt: now,
          updatedAt: now,
        };
        this.products.push(product);
        this.addAuditLog(this.currentUser?.name || 'Admin', 'Add Product', `Created product ${product.name}`);
      }
    } else {
      const nextId = `PRD-${1000 + this.products.length + 1}`;
      product = {
        id: nextId,
        name: productData.name,
        category: productData.category || 'General',
        barcode: productData.barcode || `${Math.floor(1000000000000 + Math.random() * 9000000000000)}`,
        purchasePrice: Number(productData.purchasePrice),
        sellingPrice: Number(productData.sellingPrice),
        wholesalePrice: productData.wholesalePrice,
        distributorPrice: productData.distributorPrice,
        vipPrice: productData.vipPrice,
        quantity: Number(productData.quantity),
        supplierName: productData.supplierName || 'General Supplier',
        expiryDate: productData.expiryDate,
        mfgDate: productData.mfgDate,
        batchNumber: productData.batchNumber,
        shelfLocation: productData.shelfLocation || 'Main Display',
        unit: productData.unit || 'pcs',
        createdAt: now,
        updatedAt: now,
      };
      this.products.push(product);
      this.addAuditLog(this.currentUser?.name || 'Admin', 'Add Product', `Created product ${product.name}`);
    }

    this.persistProducts();
    return product;
  }

  public deleteProduct(id: string): boolean {
    const prod = this.getProductById(id);
    const initialLen = this.products.length;
    this.products = this.products.filter(p => p.id !== id);
    if (this.products.length !== initialLen) {
      this.persistProducts();
      if (prod) {
        this.moveToRecycleBin('Product', prod.id, prod.name, prod);
        this.addAuditLog(this.currentUser?.name || 'Admin', 'Delete Product', `Moved product ${prod.name} to Recycle Bin`);
      }
      return true;
    }
    return false;
  }

  // --- Incoming Stock ---
  public addStock(
    productId: string,
    quantityToAdd: number,
    newPurchasePrice?: number,
    newSellingPrice?: number,
    supplierName?: string
  ): Product | undefined {
    const product = this.getProductById(productId);
    if (!product) return undefined;

    const previousQuantity = product.quantity;
    const newQuantity = previousQuantity + Number(quantityToAdd);

    product.quantity = newQuantity;
    if (newPurchasePrice !== undefined && newPurchasePrice > 0) {
      product.purchasePrice = Number(newPurchasePrice);
    }
    if (newSellingPrice !== undefined && newSellingPrice > 0) {
      product.sellingPrice = Number(newSellingPrice);
    }
    if (supplierName) {
      product.supplierName = supplierName;
    }
    product.updatedAt = new Date().toISOString();

    const log: IncomingStockLog = {
      id: `LOG-${Date.now()}`,
      productId: product.id,
      productName: product.name,
      barcode: product.barcode,
      quantityAdded: Number(quantityToAdd),
      previousQuantity,
      newQuantity,
      purchasePrice: product.purchasePrice,
      supplierName: supplierName || product.supplierName,
      dateTime: new Date().toISOString(),
    };

    this.stockLogs.unshift(log);
    this.persistProducts();
    this.persistStockLogs();
    this.addAuditLog(this.currentUser?.name || 'Staff', 'Add Stock', `Added ${quantityToAdd} units to ${product.name}`);

    return product;
  }

  // --- Customers ---
  public getCustomers(): Customer[] {
    return [...this.customers];
  }

  public getCustomerById(id: string): Customer | undefined {
    return this.customers.find(c => c.id === id);
  }

  public saveCustomer(custData: Partial<Customer> & { name: string; phone: string }): Customer {
    let cust: Customer;
    if (custData.id) {
      const idx = this.customers.findIndex(c => c.id === custData.id);
      if (idx !== -1) {
        cust = { ...this.customers[idx], ...custData };
        this.customers[idx] = cust;
      } else {
        cust = {
          id: custData.id,
          name: custData.name,
          phone: custData.phone,
          email: custData.email,
          address: custData.address,
          gstNumber: custData.gstNumber,
          birthday: custData.birthday,
          notes: custData.notes,
          totalSpent: custData.totalSpent || 0,
          loyaltyPoints: custData.loyaltyPoints || 0,
          storeCredit: custData.storeCredit || 0,
          outstandingDues: custData.outstandingDues || 0,
          tag: custData.tag || 'Regular',
          createdAt: new Date().toISOString(),
        };
        this.customers.push(cust);
      }
    } else {
      cust = {
        id: `CUST-${1000 + this.customers.length + 1}`,
        name: custData.name,
        phone: custData.phone,
        email: custData.email,
        address: custData.address,
        gstNumber: custData.gstNumber,
        birthday: custData.birthday,
        notes: custData.notes,
        totalSpent: 0,
        loyaltyPoints: 0,
        storeCredit: 0,
        outstandingDues: custData.outstandingDues || 0,
        tag: custData.tag || 'Regular',
        createdAt: new Date().toISOString(),
      };
      this.customers.push(cust);
    }
    this.persistCustomers();
    this.addAuditLog(this.currentUser?.name || 'Staff', 'Save Customer', `Saved customer ${cust.name}`);
    return cust;
  }

  public deleteCustomer(id: string): boolean {
    this.customers = this.customers.filter(c => c.id !== id);
    this.persistCustomers();
    return true;
  }

  public payCustomerDues(customerId: string, amount: number): boolean {
    const cust = this.getCustomerById(customerId);
    if (!cust) return false;
    cust.outstandingDues = Math.max(0, cust.outstandingDues - amount);
    this.persistCustomers();
    this.addAuditLog(this.currentUser?.name || 'Cashier', 'Customer Dues Payment', `Cleared ${amount} dues for ${cust.name}`);
    return true;
  }

  // --- Suppliers ---
  public getSuppliers(): Supplier[] {
    return [...this.suppliers];
  }

  public saveSupplier(supData: Partial<Supplier> & { name: string; companyName: string; phone: string }): Supplier {
    let sup: Supplier;
    if (supData.id) {
      const idx = this.suppliers.findIndex(s => s.id === supData.id);
      if (idx !== -1) {
        sup = { ...this.suppliers[idx], ...supData };
        this.suppliers[idx] = sup;
      } else {
        sup = {
          id: supData.id,
          name: supData.name,
          companyName: supData.companyName,
          phone: supData.phone,
          email: supData.email,
          gstin: supData.gstin,
          address: supData.address,
          paymentTerms: supData.paymentTerms,
          outstandingBalance: supData.outstandingBalance || 0,
          createdAt: new Date().toISOString(),
        };
        this.suppliers.push(sup);
      }
    } else {
      sup = {
        id: `SUP-${100 + this.suppliers.length + 1}`,
        name: supData.name,
        companyName: supData.companyName,
        phone: supData.phone,
        email: supData.email,
        gstin: supData.gstin,
        address: supData.address,
        paymentTerms: supData.paymentTerms || 'Cash on Delivery',
        outstandingBalance: 0,
        createdAt: new Date().toISOString(),
      };
      this.suppliers.push(sup);
    }
    this.persistSuppliers();
    return sup;
  }

  public deleteSupplier(id: string): boolean {
    this.suppliers = this.suppliers.filter(s => s.id !== id);
    this.persistSuppliers();
    return true;
  }

  // --- Purchase Orders ---
  public getPurchaseOrders(): PurchaseOrder[] {
    return [...this.purchaseOrders];
  }

  public savePurchaseOrder(poData: Partial<PurchaseOrder> & { supplierId: string; supplierName: string; items: any[]; totalAmount: number }): PurchaseOrder {
    const poNumber = poData.poNumber || `PO-${new Date().getFullYear()}-${String(this.purchaseOrders.length + 1).padStart(4, '0')}`;
    const po: PurchaseOrder = {
      id: poData.id || `PO-${Date.now()}`,
      poNumber,
      supplierId: poData.supplierId,
      supplierName: poData.supplierName,
      orderDate: poData.orderDate || new Date().toISOString().split('T')[0],
      status: poData.status || 'Draft',
      items: poData.items,
      totalAmount: poData.totalAmount,
      notes: poData.notes,
    };

    if (poData.id) {
      const idx = this.purchaseOrders.findIndex(p => p.id === poData.id);
      if (idx !== -1) this.purchaseOrders[idx] = po;
      else this.purchaseOrders.unshift(po);
    } else {
      this.purchaseOrders.unshift(po);
    }

    this.persistPurchaseOrders();
    this.addAuditLog(this.currentUser?.name || 'Manager', 'Purchase Order', `Saved PO #${po.poNumber}`);
    return po;
  }

  public markPOAsReceived(poId: string): boolean {
    const po = this.purchaseOrders.find(p => p.id === poId);
    if (!po || po.status === 'Received') return false;

    // Automatically increase inventory stock for each item in the PO
    po.items.forEach(item => {
      this.addStock(item.productId, item.qty, item.purchasePrice, undefined, po.supplierName);
    });

    po.status = 'Received';
    po.receivedDate = new Date().toISOString().split('T')[0];
    this.persistPurchaseOrders();
    this.addAuditLog(this.currentUser?.name || 'Inventory Staff', 'Receive PO', `Marked PO #${po.poNumber} as Received`);
    return true;
  }

  // --- Expenses ---
  public getExpenses(): Expense[] {
    return [...this.expenses];
  }

  public saveExpense(expData: Partial<Expense> & { title: string; category: any; amount: number; date: string }): Expense {
    const exp: Expense = {
      id: expData.id || `EXP-${Date.now()}`,
      title: expData.title,
      category: expData.category,
      amount: Number(expData.amount),
      date: expData.date,
      paymentMode: expData.paymentMode || 'Cash',
      notes: expData.notes,
      createdAt: new Date().toISOString(),
    };

    if (expData.id) {
      const idx = this.expenses.findIndex(e => e.id === expData.id);
      if (idx !== -1) this.expenses[idx] = exp;
      else this.expenses.unshift(exp);
    } else {
      this.expenses.unshift(exp);
    }

    this.persistExpenses();
    this.addAuditLog(this.currentUser?.name || 'Accountant', 'Save Expense', `Recorded expense: ${exp.title} (${exp.amount})`);
    return exp;
  }

  public deleteExpense(id: string): boolean {
    this.expenses = this.expenses.filter(e => e.id !== id);
    this.persistExpenses();
    return true;
  }

  // --- Employees & Attendance ---
  public getEmployees(): Employee[] {
    return [...this.employees];
  }

  public saveEmployee(empData: Partial<Employee> & { name: string; phone: string; role: any; pin: string }): Employee {
    let emp: Employee;
    if (empData.id) {
      const idx = this.employees.findIndex(e => e.id === empData.id);
      if (idx !== -1) {
        emp = { ...this.employees[idx], ...empData };
        this.employees[idx] = emp;
      } else {
        emp = {
          id: empData.id,
          name: empData.name,
          phone: empData.phone,
          address: empData.address || '',
          joiningDate: empData.joiningDate || new Date().toISOString().split('T')[0],
          role: empData.role,
          pin: empData.pin,
          photoUrl: empData.photoUrl,
          status: empData.status || 'Active',
        };
        this.employees.push(emp);
      }
    } else {
      emp = {
        id: `EMP-${String(this.employees.length + 1).padStart(2, '0')}`,
        name: empData.name,
        phone: empData.phone,
        address: empData.address || '',
        joiningDate: empData.joiningDate || new Date().toISOString().split('T')[0],
        role: empData.role,
        pin: empData.pin,
        photoUrl: empData.photoUrl,
        status: 'Active',
      };
      this.employees.push(emp);
    }
    this.persistEmployees();
    return emp;
  }

  public getAttendance(): AttendanceRecord[] {
    return [...this.attendance];
  }

  public checkInEmployee(employeeId: string): AttendanceRecord | null {
    const emp = this.employees.find(e => e.id === employeeId);
    if (!emp) return null;

    const todayStr = new Date().toISOString().split('T')[0];
    const existing = this.attendance.find(a => a.employeeId === employeeId && a.date === todayStr);

    if (existing) return existing;

    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const isLate = now.getHours() >= 10;

    const record: AttendanceRecord = {
      id: `ATT-${Date.now()}`,
      employeeId: emp.id,
      employeeName: emp.name,
      date: todayStr,
      checkInTime: timeStr,
      status: isLate ? 'Late' : 'Present',
    };

    this.attendance.unshift(record);
    this.persistAttendance();
    this.addAuditLog(emp.name, 'Check In', `Checked in at ${timeStr}`);
    return record;
  }

  public checkOutEmployee(employeeId: string): AttendanceRecord | null {
    const todayStr = new Date().toISOString().split('T')[0];
    const record = this.attendance.find(a => a.employeeId === employeeId && a.date === todayStr);

    if (!record) return null;

    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    record.checkOutTime = timeStr;
    record.workingHours = 8; // Calculated estimate

    this.persistAttendance();
    this.addAuditLog(record.employeeName, 'Check Out', `Checked out at ${timeStr}`);
    return record;
  }

  // --- Held Bills ---
  public getHeldBills(): HeldBill[] {
    return [...this.heldBills];
  }

  public saveHeldBill(
    customerName: string,
    customerPhone: string,
    cartItems: CartItem[],
    note?: string,
    extra?: {
      erpTrxCode?: string;
      erpSaleId?: string;
      totalAmount?: number;
      discountAmount?: number;
      taxPercent?: number;
      source?: 'erp' | 'local';
    }
  ): HeldBill {
    const bill: HeldBill = {
      id: `HOLD-${Date.now()}`,
      customerName: customerName || 'Walk-in Customer',
      customerPhone,
      cartItems,
      timestamp: new Date().toISOString(),
      note,
      cashierName: this.currentUser?.name || 'Cashier',
      erpTrxCode: extra?.erpTrxCode,
      erpSaleId: extra?.erpSaleId,
      totalAmount: extra?.totalAmount,
      discountAmount: extra?.discountAmount,
      taxPercent: extra?.taxPercent,
      source: extra?.source || 'local',
    };
    this.heldBills.unshift(bill);
    this.persistHeldBills();
    this.addAuditLog(this.currentUser?.name || 'Cashier', 'Hold Bill', `Held bill with ${cartItems.length} items (Trx: ${extra?.erpTrxCode || 'local'})`);
    return bill;
  }

  public deleteHeldBill(id: string): void {
    this.heldBills = this.heldBills.filter(h => h.id !== id);
    this.persistHeldBills();
  }

  /**
   * Nomor invoice unik format ERP: `{trx_prefix}-{YYMMDD}-{000001}`.
   * MAX urutan per hari dari memori + native SQLite (bukan sales.length — bisa desync).
   */
  private allocateNextInvoiceNumber(): string {
    const now = new Date();
    const trxPrefix = resolveOutletTrxPrefix(this.settings.invoicePrefix);
    let persistedMaxSeq = 0;

    if (typeof window !== 'undefined') {
      const dayPrefix = dayPrefixForDate(now, trxPrefix);
      const dbApi = (window as Window & { electronAPI?: { db?: { getMaxInvoiceSequenceForYearSync?: (p: {
        dayPrefix?: string;
        prefix?: string;
        year?: number;
      }) => { success: boolean; maxSeq?: number } } } }).electronAPI?.db;
      if (typeof dbApi?.getMaxInvoiceSequenceForYearSync === 'function') {
        try {
          const res = dbApi.getMaxInvoiceSequenceForYearSync({ dayPrefix });
          if (res?.success && typeof res.maxSeq === 'number') {
            persistedMaxSeq = res.maxSeq;
          }
        } catch {
          /* native query optional */
        }
      }
    }

    return computeNextLocalTrxCode(this.sales, trxPrefix, now, persistedMaxSeq);
  }

  public getNextInvoiceNumber(): string {
    return this.allocateNextInvoiceNumber();
  }

  // Helper to map local payment mode to ERP payment method key
  private mapPaymentModeToErpMethod(
    paymentMode: Sale['paymentMode'],
    extraPaymentInfo?: { nfcCode?: string; edcBank?: string; paymentMethodId?: string }
  ): string {
    if (extraPaymentInfo?.paymentMethodId && isUuid(extraPaymentInfo.paymentMethodId)) {
      return extraPaymentInfo.paymentMethodId;
    }
    if (paymentMode === 'Wristband' || extraPaymentInfo?.nfcCode) {
      return (typeof process !== 'undefined' && process.env?.VITE_STORE_COIN_PAYMENT_METHOD_ID) ||
        (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_STORE_COIN_PAYMENT_METHOD_ID) ||
        'wristband';
    }
    switch (paymentMode) {
      case 'Cash':
        return 'cash';
      case 'Card':
        return 'card';
      case 'QRIS':
      case 'UPI':
        return 'qris';
      case 'Credit':
        return 'credit';
      case 'Split':
        return 'split';
      default:
        return 'cash';
    }
  }

  // --- POS Record Sale with Split Payments, Dues, Loyalty, and Durable Outbox ---
  public recordSale(
    cartItems: CartItem[],
    customerName: string = '',
    customerPhone: string = '',
    paymentMode: 'Cash' | 'QRIS' | 'Card' | 'Credit' | 'Split' | 'Wristband' | 'UPI' = 'Cash',
    receivedAmount: number = 0,
    discountAmount: number = 0,
    taxPercent: number = 11,
    notes: string = '',
    customerId?: string,
    splitPayments?: any[],
    extraPaymentInfo?: {
      paymentMethodId?: string;
      merchantUpiId?: string;
      paymentNote?: string;
      paymentStatus?: 'Paid' | 'Pending';
      edcApprovalCode?: string;
      edcRrn?: string;
      edcCardNo?: string;
      edcTerminalId?: string;
      edcMerchantId?: string;
      edcMerchantName?: string;
      edcBatchNumber?: string;
      edcBank?: string;
      nfcCode?: string;
      encryptedKey?: string;
      erpSyncStatus?: 'pending' | 'syncing' | 'synced' | 'failed';
    }
  ): Sale {
    // Snapshots for atomic rollback in memory if persistence fails
    const prevProducts = this.products.map(p => ({ ...p }));
    const prevSales = [...this.sales];
    const prevOutbox = [...this.transactionOutbox];
    const prevCustomers = this.customers.map(c => ({ ...c }));

    const now = new Date();
    const invoiceNumber = this.allocateNextInvoiceNumber();
    const saleId = `SALE-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    let subtotal = 0;
    let totalProfit = 0;

    const saleItems: SaleItem[] = cartItems.map((item, index) => {
      const rawQty = item.quantity;
      if (rawQty === undefined || rawQty === null || (typeof rawQty === 'string' && (rawQty as string).trim() === '') || typeof rawQty === 'boolean') {
        throw new Error(`INVALID_QUANTITY: Item "${item.product?.name || index}" has missing or non-numeric quantity`);
      }
      const parsedQty = Number(rawQty);
      if (!Number.isFinite(parsedQty) || Number.isNaN(parsedQty)) {
        throw new Error(`INVALID_QUANTITY: Item "${item.product?.name || index}" quantity is not finite: ${rawQty}`);
      }
      if (parsedQty <= 0) {
        throw new Error(`INVALID_QUANTITY: Item "${item.product?.name || index}" quantity must be strictly greater than zero (received ${parsedQty})`);
      }
      // Precision rule: Supported up to 3 decimal places (e.g. 0.001 kg)
      const validatedQty = Math.round(parsedQty * 1000) / 1000;
      if (validatedQty <= 0) {
        throw new Error(`INVALID_QUANTITY: Item "${item.product?.name || index}" quantity rounds to zero at 3 decimal places`);
      }

      const lineTotal = Math.round(item.totalPrice || (item.unitSellingPrice * validatedQty));
      subtotal += lineTotal;

      const lineProfit = Math.round((item.unitSellingPrice - item.product.purchasePrice) * validatedQty);
      totalProfit += lineProfit;

      // Automatically reduce stock quantity in inventory
      const product = this.getProductById(item.product.id);
      if (product) {
        product.quantity = Math.max(0, product.quantity - validatedQty);
        product.updatedAt = now.toISOString();
      }

      return {
        id: `${saleId}-ITEM-${index + 1}`,
        productId: item.product.id,
        productName: item.product.name,
        barcode: item.product.barcode,
        unitPurchasePrice: Math.round(item.product.purchasePrice),
        unitSellingPrice: Math.round(item.unitSellingPrice),
        quantity: validatedQty,
        totalPrice: lineTotal,
        variantName: item.selectedVariant?.name,
      };
    });

    const effectiveTaxPercent = resolveEffectiveRetailTaxPercent(
      taxPercent,
      this.settings.defaultTaxPercent,
    );
    const targetFinalTotal = Math.max(0, sumCartFinalInclTax(cartItems) - discountAmount);
    const { taxAmount, grandTotal: totalAmount, roundingAmount } = computeInclusiveTaxTotals(
      subtotal,
      discountAmount,
      effectiveTaxPercent,
      targetFinalTotal > 0 ? { targetFinalTotal } : undefined,
    );
    const actualReceived = receivedAmount > 0 ? receivedAmount : totalAmount;
    const changeAmount = Math.max(0, actualReceived - totalAmount);

    const sale: Sale = {
      id: saleId,
      invoiceNumber,
      dateTime: now.toISOString(),
      customerId,
      customerName: customerName || 'Walk-in Customer',
      customerPhone,
      items: saleItems,
      subtotal,
      taxPercent: effectiveTaxPercent,
      taxAmount,
      roundingAmount,
      discountAmount,
      totalAmount,
      receivedAmount: actualReceived,
      changeAmount,
      paymentMode,
      splitPayments,
      totalProfit: totalProfit - discountAmount,
      status: 'Completed',
      notes,
      cashierName: this.currentUser?.name || 'Cashier',
      merchantUpiId: extraPaymentInfo?.merchantUpiId,
      paymentNote: extraPaymentInfo?.paymentNote,
      paymentStatus: extraPaymentInfo?.paymentStatus || 'Paid',
      edcApprovalCode: extraPaymentInfo?.edcApprovalCode,
      edcRrn: extraPaymentInfo?.edcRrn,
      edcCardNo: extraPaymentInfo?.edcCardNo,
      edcTerminalId: extraPaymentInfo?.edcTerminalId,
      edcMerchantId: extraPaymentInfo?.edcMerchantId || this.settings.merchantId,
      edcMerchantName: extraPaymentInfo?.edcMerchantName || this.settings.merchantName || this.settings.shopName,
      edcBatchNumber: extraPaymentInfo?.edcBatchNumber,
      edcBank: extraPaymentInfo?.edcBank,
      originatedOnTerminal: true,
      source: 'local',
      erpSyncStatus: extraPaymentInfo?.erpSyncStatus,
    };

    // Update customer stats if matched
    if (customerId || customerPhone) {
      const cust = this.customers.find(c => (customerId && c.id === customerId) || (customerPhone && c.phone === customerPhone));
      if (cust) {
        cust.totalSpent += totalAmount;
        if (this.settings.enableLoyalty) {
          cust.loyaltyPoints += Math.floor(totalAmount / (this.settings.loyaltyPointRatio || 100));
        }
        if (paymentMode === 'Credit') {
          cust.outstandingDues += Math.max(0, totalAmount - receivedAmount);
        }
        this.persistCustomers();
      }
    }

    // Atomic Outbox creation: generate stable idempotency key and persistent outbox record
    const idempotencyKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `idemp-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    const outboxItem: TransactionOutboxItem = {
      id: `OUTBOX-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      saleId: sale.id,
      trxCode: sale.invoiceNumber,
      idempotencyKey,
      payload: {
        trx_code: sale.invoiceNumber,
        payment_method_id: this.mapPaymentModeToErpMethod(paymentMode, extraPaymentInfo),
        amount_paid: totalAmount,
        ref_code: sale.id,
        customer_name: customerName || DEFAULT_CUSTOMER_NAME,
        notes: notes || undefined,
        nfc_code: extraPaymentInfo?.nfcCode,
        enrypted_key: extraPaymentInfo?.encryptedKey,
        edc_approval_code: extraPaymentInfo?.edcApprovalCode,
        edc_rrn: extraPaymentInfo?.edcRrn,
        edc_card_no: extraPaymentInfo?.edcCardNo,
        edc_terminal_id: extraPaymentInfo?.edcTerminalId,
        edc_batch_number: extraPaymentInfo?.edcBatchNumber,
        edc_bank: extraPaymentInfo?.edcBank,
        items_snapshot: saleItems.map(si => ({
          product_id: si.productId,
          product_name: si.productName,
          barcode: si.barcode,
          quantity: si.quantity,
          unit_price: si.unitSellingPrice,
          total_price: si.totalPrice,
        })),
      },
      status: 'PENDING',
      attemptCount: 0,
      nextRetryAt: null,
      createdAt: now.toISOString(),
      syncedAt: null,
      lastError: null,
      serverReference: null,
    };

    // Tentatively apply sale and outbox
    this.sales.unshift(sale);
    this.transactionOutbox.push(outboxItem);
    let nativeCommitted = false;

    // 1. Native SQLite Transaction Commit (ACR / WAL Durability)
    if (this.nativeDbHandler) {
      try {
        this.nativeDbHandler({ sale, items: saleItems, outboxItem });
        nativeCommitted = true;
      } catch (nativeErr: any) {
        // Atomic rollback of in-memory state
        this.sales = prevSales;
        this.transactionOutbox = prevOutbox;
        this.products = prevProducts;
        this.customers = prevCustomers;
        const msg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr);
        throw new Error(`CRITICAL_STORAGE_FAILURE: Gagal menyimpan data transaksi ke native SQLite (${msg}). Transaksi di-rollback untuk mencegah ketidaksinkronan data.`);
      }
    } else if (typeof window !== 'undefined' && (window as any).electronAPI?.isElectron) {
      const dbApi = (window as any).electronAPI?.db;
      if (!dbApi || typeof dbApi.recordSaleAtomicSync !== 'function') {
        this.sales = prevSales;
        this.transactionOutbox = prevOutbox;
        this.products = prevProducts;
        this.customers = prevCustomers;
        throw new Error('CRITICAL_STORAGE_FAILURE: Modul Native SQLite tidak tersedia di Electron Desktop. Transaksi dibatalkan untuk mencegah kehilangan data.');
      }
      try {
        const ipcRes = dbApi.recordSaleAtomicSync({ sale, items: saleItems, outboxItem });
        if (!ipcRes || !ipcRes.success) {
          throw new Error(ipcRes?.error || 'IPC call to native SQLite failed');
        }
        nativeCommitted = true;
      } catch (ipcErr: any) {
        // Atomic rollback of in-memory state
        this.sales = prevSales;
        this.transactionOutbox = prevOutbox;
        this.products = prevProducts;
        this.customers = prevCustomers;
        const msg = ipcErr instanceof Error ? ipcErr.message : String(ipcErr);
        throw new Error(`CRITICAL_STORAGE_FAILURE: Gagal menyimpan data transaksi ke native SQLite (${msg}). Transaksi di-rollback untuk mencegah ketidaksinkronan data.`);
      }
    }

    // 2. Persist in-memory state (and preserve legacy localStorage copy non-destructively)
    try {
      this.persistProducts();
      this.persistCustomers();
      this.persistSales();
      this.persistTransactionOutbox();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      if (nativeCommitted) {
        console.warn(
          `[SQLite] localStorage gagal setelah native commit (${detail}). Penjualan ${invoiceNumber} tetap di SQLite dan antrean sync.`,
        );
      } else {
        this.sales = prevSales;
        this.transactionOutbox = prevOutbox;
        this.products = prevProducts;
        this.customers = prevCustomers;
        throw new Error(`CRITICAL_STORAGE_FAILURE: Gagal menyimpan data transaksi ke penyimpanan lokal (${detail}). Transaksi di-rollback untuk mencegah ketidaksinkronan data.`);
      }
    }

    this.addAuditLog(this.currentUser?.name || 'Cashier', 'New Sale', `Invoice ${invoiceNumber} total ${totalAmount} (Queued to Outbox)`);

    return sale;
  }


  // --- Returns & Refunds ---
  public getReturns(): SaleReturn[] {
    return [...this.returns];
  }

  public recordReturn(
    saleId: string,
    itemsToReturn: { productId: string; productName: string; qty: number; unitPrice: number }[],
    refundAmount: number,
    reason: 'Defective' | 'Expired' | 'Wrong Item' | 'Customer Changed Mind'
  ): SaleReturn | null {
    const sale = this.sales.find(s => s.id === saleId);
    if (!sale) return null;

    // Adjust product inventory back into stock
    itemsToReturn.forEach(item => {
      const prod = this.getProductById(item.productId);
      if (prod) {
        prod.quantity += item.qty;
        prod.updatedAt = new Date().toISOString();
      }
    });

    sale.status = 'Refunded';

    const returnRec: SaleReturn = {
      id: `RET-${Date.now()}`,
      returnInvoiceNumber: `RET-${sale.invoiceNumber}`,
      originalInvoiceNumber: sale.invoiceNumber,
      saleId: sale.id,
      date: new Date().toISOString(),
      customerName: sale.customerName || 'Walk-in Customer',
      refundAmount,
      reason,
      items: itemsToReturn,
    };

    this.returns.unshift(returnRec);
    this.persistProducts();
    this.persistSales();
    this.persistReturns();
    this.addAuditLog(this.currentUser?.name || 'Cashier', 'Process Refund', `Refunded ${refundAmount} for bill ${sale.invoiceNumber}`);

    return returnRec;
  }

  // --- Audit Logs ---
  public getAuditLogs(): AuditLog[] {
    return [...this.auditLogs];
  }

  public addAuditLog(user: string, action: string, details: string): void {
    const log: AuditLog = {
      id: `LOG-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      user,
      action,
      details,
    };
    this.auditLogs.unshift(log);
    if (this.auditLogs.length > 200) this.auditLogs.pop(); // Keep latest 200 logs
    this.persistAuditLogs();
  }

  private normalizeSale(s: Sale): Sale {
    if ((s.paymentMode as string) === 'UPI') {
      return { ...s, paymentMode: 'QRIS' };
    }
    return s;
  }

  public getSales(): Sale[] {
    return this.sales.map(s => this.normalizeSale(s));
  }

  public getSaleByInvoice(invoiceNumber: string): Sale | undefined {
    const q = (invoiceNumber || '').trim().toLowerCase();
    if (!q) return undefined;
    const found = this.sales.find(s =>
      s.invoiceNumber.trim().toLowerCase() === q ||
      s.id.trim().toLowerCase() === q
    );
    return found ? this.normalizeSale(found) : undefined;
  }

  public cancelSale(saleId: string): boolean {
    const sale = this.sales.find(s => s.id === saleId);
    if (!sale || sale.status === 'Cancelled') return false;

    // Restore stock back to products
    sale.items.forEach(item => {
      const product = this.getProductById(item.productId);
      if (product) {
        product.quantity += item.quantity;
        product.updatedAt = new Date().toISOString();
      }
    });

    sale.status = 'Cancelled';
    this.persistProducts();
    this.persistSales();
    this.addAuditLog(this.currentUser?.name || 'Cashier', 'Cancel Sale', `Cancelled invoice ${sale.invoiceNumber}`);

    return true;
  }

  public getStockLogs(): IncomingStockLog[] {
    return [...this.stockLogs];
  }

  // --- Metrics ---
  public getMetrics(): DashboardMetrics {
    const todayStr = new Date().toISOString().split('T')[0];

    const todaySalesList = this.sales.filter(s =>
      s.status === 'Completed' && s.dateTime.startsWith(todayStr)
    );

    const todaySalesAmount = todaySalesList.reduce((acc, s) => acc + s.totalAmount, 0);
    const todaySalesCount = todaySalesList.length;
    const todayProfit = todaySalesList.reduce((acc, s) => acc + s.totalProfit, 0);

    const todayExpenses = this.expenses
      .filter(e => e.date === todayStr)
      .reduce((acc, e) => acc + e.amount, 0);

    const netProfitToday = todayProfit - todayExpenses;

    const totalProductsCount = this.products.length;
    const totalAvailableStock = this.products.reduce((acc, p) => acc + p.quantity, 0);
    const lowStockCount = this.products.filter(p => p.quantity <= (p.minStockLevel || this.settings.lowStockThreshold)).length;

    const expiringCount = this.products.filter(p => {
      if (!p.expiryDate) return false;
      const exp = new Date(p.expiryDate).getTime();
      const thirtyDaysFromNow = Date.now() + 30 * 24 * 3600 * 1000;
      return exp <= thirtyDaysFromNow;
    }).length;

    const totalProfitAllTime = this.sales
      .filter(s => s.status === 'Completed')
      .reduce((acc, s) => acc + s.totalProfit, 0);

    const totalCustomerDues = this.customers.reduce((acc, c) => acc + (c.outstandingDues || 0), 0);

    return {
      todaySalesAmount,
      todaySalesCount,
      todayProfit,
      todayExpenses,
      netProfitToday,
      totalProductsCount,
      totalAvailableStock,
      lowStockCount,
      expiringCount,
      totalProfitAllTime,
      totalCustomerDues,
      heldBillsCount: this.heldBills.length,
    };
  }

  // --- MODULE 28: Multi-Branch ---
  public getBranches(): Branch[] {
    return [...this.branches];
  }

  public saveBranch(branchData: Partial<Branch> & { name: string; code: string }): Branch {
    let b: Branch;
    if (branchData.id) {
      const idx = this.branches.findIndex(item => item.id === branchData.id);
      if (idx !== -1) {
        b = { ...this.branches[idx], ...branchData };
        this.branches[idx] = b;
      } else {
        b = {
          id: branchData.id,
          name: branchData.name,
          code: branchData.code,
          address: branchData.address || '',
          phone: branchData.phone || '',
          isPrimary: branchData.isPrimary || false,
        };
        this.branches.push(b);
      }
    } else {
      b = {
        id: `BRANCH-${String(this.branches.length + 1).padStart(2, '0')}`,
        name: branchData.name,
        code: branchData.code,
        address: branchData.address || '',
        phone: branchData.phone || '',
        isPrimary: false,
      };
      this.branches.push(b);
    }
    this.persistBranches();
    this.addAuditLog(this.currentUser?.name || 'Admin', 'Branch Management', `Saved branch ${b.name}`);
    return b;
  }

  public deleteBranch(id: string): boolean {
    if (this.branches.length <= 1) return false;
    this.branches = this.branches.filter(b => b.id !== id);
    this.persistBranches();
    return true;
  }

  // --- MODULE 29: Batches & FIFO ---
  public getBatchesForProduct(productId: string): ProductBatch[] {
    const prod = this.getProductById(productId);
    return prod?.batches || [];
  }

  public addBatchToProduct(productId: string, batchData: Omit<ProductBatch, 'id'>): Product | undefined {
    const prod = this.getProductById(productId);
    if (!prod) return undefined;

    const newBatch: ProductBatch = {
      id: `BATCH-${Date.now()}`,
      ...batchData,
    };

    if (!prod.batches) prod.batches = [];
    prod.batches.push(newBatch);
    prod.quantity += batchData.quantity;
    prod.updatedAt = new Date().toISOString();

    this.persistProducts();
    this.addAuditLog(this.currentUser?.name || 'Inventory', 'Add Batch', `Added batch ${newBatch.batchNumber} to ${prod.name}`);
    return prod;
  }

  public getOldestAvailableBatch(productId: string): ProductBatch | undefined {
    const batches = this.getBatchesForProduct(productId).filter(b => b.quantity > 0);
    if (batches.length === 0) return undefined;
    return batches.sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime())[0];
  }

  // --- MODULE 30: Unit Conversion ---
  public convertUnitQuantity(qty: number, fromUnit: string, toUnit: string): number {
    if (!fromUnit || !toUnit || fromUnit.toLowerCase() === toUnit.toLowerCase()) return qty;
    const rule = UNIT_CONVERSIONS.find(
      u => u.fromUnit.toLowerCase() === fromUnit.toLowerCase() && u.toUnit.toLowerCase() === toUnit.toLowerCase()
    );
    if (rule) return qty * rule.factor;

    const inverse = UNIT_CONVERSIONS.find(
      u => u.fromUnit.toLowerCase() === toUnit.toLowerCase() && u.toUnit.toLowerCase() === fromUnit.toLowerCase()
    );
    if (inverse) return qty / inverse.factor;

    return qty;
  }

  // --- MODULE 32: Wholesale Pricing ---
  public getProductPriceForCustomer(product: Product, customerTag?: string): number {
    if (!customerTag) return product.sellingPrice;
    if (customerTag === 'Wholesale' && product.wholesalePrice && product.wholesalePrice > 0) {
      return product.wholesalePrice;
    }
    if (customerTag === 'Distributor' && product.distributorPrice && product.distributorPrice > 0) {
      return product.distributorPrice;
    }
    if (customerTag === 'VIP' && product.vipPrice && product.vipPrice > 0) {
      return product.vipPrice;
    }
    return product.sellingPrice;
  }

  // --- MODULE 33: Customer Credit & Ledgers ---
  public getCustomerLedger(customerId: string): CustomerLedgerEntry[] {
    return this.customerLedgers.filter(l => l.customerId === customerId);
  }

  public addCustomerLedgerEntry(
    customerId: string,
    type: 'SaleCredit' | 'PaymentReceived' | 'Adjustment',
    referenceNo: string,
    debit: number,
    credit: number,
    notes?: string
  ): CustomerLedgerEntry {
    const cust = this.getCustomerById(customerId);
    const prevLedger = this.getCustomerLedger(customerId);
    const currentBal = prevLedger.length > 0 ? prevLedger[0].balance : (cust?.outstandingDues || 0);
    const newBal = currentBal + debit - credit;

    const entry: CustomerLedgerEntry = {
      id: `LEDGER-${Date.now()}`,
      customerId,
      date: new Date().toISOString(),
      type,
      referenceNo,
      debit,
      credit,
      balance: Math.max(0, newBal),
      notes,
    };

    this.customerLedgers.unshift(entry);
    this.persistCustomerLedgers();
    return entry;
  }

  // --- MODULE 34: Cash Register Drawer Shifts ---
  private ensureActiveCashShift() {
    const openShift = this.cashShifts.find(s => s.status === 'Open');
    if (!openShift) {
      const newShift: CashRegisterShift = {
        id: `SHIFT-${Date.now()}`,
        cashierName: this.currentUser?.name || 'Main Cashier',
        startTime: new Date().toISOString(),
        openingCash: 2000,
        cashInTotal: 0,
        cashOutTotal: 0,
        safeDepositTotal: 0,
        status: 'Open',
      };
      this.cashShifts.unshift(newShift);
      this.persistCashShifts();
    }
  }

  public getCurrentCashShift(): CashRegisterShift | undefined {
    return this.cashShifts.find(s => s.status === 'Open');
  }

  public getCashShifts(): CashRegisterShift[] {
    return [...this.cashShifts];
  }

  public openCashShift(openingCash: number, notes?: string): CashRegisterShift {
    const open = this.getCurrentCashShift();
    if (open) {
      open.status = 'Closed';
      open.endTime = new Date().toISOString();
    }

    const newShift: CashRegisterShift = {
      id: `SHIFT-${Date.now()}`,
      cashierName: this.currentUser?.name || 'Cashier',
      startTime: new Date().toISOString(),
      openingCash: Number(openingCash),
      cashInTotal: 0,
      cashOutTotal: 0,
      safeDepositTotal: 0,
      status: 'Open',
      notes,
    };

    this.cashShifts.unshift(newShift);
    this.persistCashShifts();
    this.addAuditLog(newShift.cashierName, 'Open Cash Register', `Opened shift with ${openingCash} float`);
    return newShift;
  }

  /**
   * EOD dan laci kasir: Completed di mesin ini yang jatuh di jendela shift.
   * History tidak memakai fungsi ini; history memotong per hari kalender.
   * Satu transaksi hanya masuk satu shift. Bila jendela bertumpuk, shift yang masih terbuka yang memegangnya.
   */
  private saleIsInsideShiftBounds(sale: Sale, shift: CashRegisterShift): boolean {
    const saleMs = Date.parse(sale.dateTime);
    const startMs = Date.parse(shift.startTime);
    if (Number.isNaN(saleMs) || Number.isNaN(startMs)) return false;
    if (saleMs < startMs) return false;
    if (shift.endTime) {
      const endMs = Date.parse(shift.endTime);
      if (Number.isNaN(endMs) || saleMs > endMs) return false;
    }
    return true;
  }

  private isCompletedSaleInShiftWindow(sale: Sale, shift: CashRegisterShift): boolean {
    if (sale.status !== 'Completed') return false;
    if (isErpListMirrorSale(sale)) return false;
    if (!this.saleIsInsideShiftBounds(sale, shift)) return false;

    const containers = this.cashShifts.filter(candidate => this.saleIsInsideShiftBounds(sale, candidate));
    if (containers.length <= 1) return true;
    const openOwner = containers.find(candidate => candidate.status === 'Open' && !candidate.endTime);
    if (openOwner) return openOwner.id === shift.id;
    const latest = [...containers].sort(
      (a, b) => Date.parse(b.startTime) - Date.parse(a.startTime),
    )[0];
    return latest?.id === shift.id;
  }

  public getShiftCashSales(shift: CashRegisterShift): number {
    this.ensureNativeSalesHydrated();
    const shiftSales = dedupeSalesById(
      this.sales.filter(s => this.isCompletedSaleInShiftWindow(s, shift)),
    );
    return shiftSales
      .reduce((totalCash, s) => {
        if (s.paymentMode === 'Cash') {
          const netCash = s.receivedAmount > 0 ? (s.receivedAmount - (s.changeAmount || 0)) : s.totalAmount;
          return totalCash + Math.max(0, netCash);
        } else if (s.paymentMode === 'Split' && Array.isArray(s.splitPayments)) {
          const cashSplit = s.splitPayments.find(sp => sp.mode === 'Cash');
          return totalCash + (cashSplit ? Number(cashSplit.amount || 0) : 0);
        }
        return totalCash;
      }, 0);
  }

  public getShiftPaymentBreakdown(shift: CashRegisterShift): {
    cashSales: number;
    upiSales: number;
    cardSales: number;
    creditSales: number;
    otherSales: number;
    totalSales: number;
  } {
    let cashSales = 0;
    let upiSales = 0;
    let cardSales = 0;
    let creditSales = 0;
    let otherSales = 0;

    this.ensureNativeSalesHydrated();
    const shiftSales = dedupeSalesById(
      this.sales.filter(s => this.isCompletedSaleInShiftWindow(s, shift)),
    );

    for (const s of shiftSales) {
      if (s.paymentMode === 'Cash') {
        const netCash = s.receivedAmount > 0 ? (s.receivedAmount - (s.changeAmount || 0)) : s.totalAmount;
        cashSales += Math.max(0, netCash);
      } else if (s.paymentMode === 'QRIS' || s.paymentMode === 'UPI') {
        upiSales += s.totalAmount;
      } else if (s.paymentMode === 'Card') {
        cardSales += s.totalAmount;
      } else if (s.paymentMode === 'Credit') {
        creditSales += s.totalAmount;
      } else if (s.paymentMode === 'Split' && Array.isArray(s.splitPayments)) {
        for (const sp of s.splitPayments) {
          const amt = Number(sp.amount || 0);
          if (sp.mode === 'Cash') cashSales += amt;
          else if (sp.mode === 'QRIS' || sp.mode === 'UPI') upiSales += amt;
          else if (sp.mode === 'Card') cardSales += amt;
          else if (sp.mode === 'Store Credit') creditSales += amt;
          else otherSales += amt;
        }
      } else {
        otherSales += s.totalAmount;
      }
    }

    const totalSales = cashSales + upiSales + cardSales + creditSales + otherSales;
    return { cashSales, upiSales, cardSales, creditSales, otherSales, totalSales };
  }

  public getShiftSalesSummary(shift: CashRegisterShift): {
    orderCount: number;
    itemCount: number;
    grossSales: number;
    discount: number;
    tax: number;
    netSales: number;
  } {
    this.ensureNativeSalesHydrated();
    const shiftSales = dedupeSalesById(
      this.sales.filter(s => this.isCompletedSaleInShiftWindow(s, shift)),
    );

    let itemCount = 0;
    let grossSales = 0;
    let discount = 0;
    let tax = 0;
    let netSales = 0;

    for (const s of shiftSales) {
      itemCount += (s.items || []).reduce((sum, line) => sum + (line.quantity || 0), 0);
      grossSales += Number(s.subtotal || 0);
      discount += Number(s.discountAmount || 0);
      tax += Number(s.taxAmount || 0);
      netSales += Number(s.totalAmount || 0);
    }

    return {
      orderCount: shiftSales.length,
      itemCount,
      grossSales,
      discount,
      tax,
      netSales,
    };
  }

  public getShiftPaymentTrxCounts(shift: CashRegisterShift): {
    cash: number;
    qris: number;
    edc: number;
    other: number;
  } {
    this.ensureNativeSalesHydrated();
    const shiftSales = dedupeSalesById(
      this.sales.filter(s => this.isCompletedSaleInShiftWindow(s, shift)),
    );

    let cash = 0;
    let qris = 0;
    let edc = 0;
    let other = 0;

    for (const s of shiftSales) {
      if (s.paymentMode === 'Cash') cash += 1;
      else if (s.paymentMode === 'QRIS' || s.paymentMode === 'UPI') qris += 1;
      else if (s.paymentMode === 'Card' || s.paymentMode === 'Credit') edc += 1;
      else if (s.paymentMode === 'Split') other += 1;
      else other += 1;
    }

    return { cash, qris, edc, other };
  }

  public getShiftExpectedCash(shift: CashRegisterShift): {
    openingCash: number;
    totalCashSales: number;
    cashInTotal: number;
    cashOutTotal: number;
    safeDepositTotal: number;
    expectedCash: number;
  } {
    const openingCash = shift.openingCash || 0;
    const totalCashSales = this.getShiftCashSales(shift);
    const cashInTotal = shift.cashInTotal || 0;
    const cashOutTotal = shift.cashOutTotal || 0;
    const safeDepositTotal = shift.safeDepositTotal || 0;

    const expectedCash = openingCash + totalCashSales + cashInTotal - cashOutTotal - safeDepositTotal;

    return {
      openingCash,
      totalCashSales,
      cashInTotal,
      cashOutTotal,
      safeDepositTotal,
      expectedCash,
    };
  }

  public closeCashShift(closingCash: number, notes?: string): CashRegisterShift | undefined {
    const shift = this.getCurrentCashShift();
    if (!shift) return undefined;

    const { expectedCash } = this.getShiftExpectedCash(shift);
    const diff = Number(closingCash) - expectedCash;

    shift.endTime = new Date().toISOString();
    shift.closingCash = Number(closingCash);
    shift.expectedCash = expectedCash;
    shift.cashDifference = diff;
    shift.status = 'Closed';
    shift.notes = notes;

    this.persistCashShifts();
    this.addAuditLog(shift.cashierName, 'Close Cash Register', `Closed shift. Count: ${closingCash}, Expected: ${expectedCash}, Diff: ${diff}`);
    return shift;
  }

  public addCashTransaction(type: 'CashIn' | 'CashOut' | 'SafeDeposit', amount: number, reason: string): CashTransaction {
    const shift = this.getCurrentCashShift();
    const txn: CashTransaction = {
      id: `CASHTXN-${Date.now()}`,
      shiftId: shift?.id || 'GLOBAL',
      timestamp: new Date().toISOString(),
      type,
      amount: Number(amount),
      reason,
      cashierName: this.currentUser?.name || 'Cashier',
    };

    if (shift) {
      if (type === 'CashIn') shift.cashInTotal += Number(amount);
      if (type === 'CashOut') shift.cashOutTotal += Number(amount);
      if (type === 'SafeDeposit') shift.safeDepositTotal += Number(amount);
      this.persistCashShifts();
    }

    this.cashTxns.unshift(txn);
    this.persistCashTxns();
    this.addAuditLog(txn.cashierName, `Drawer ${type}`, `${reason}: ${amount}`);
    return txn;
  }

  public getCashTransactions(): CashTransaction[] {
    return [...this.cashTxns];
  }

  // --- MODULE 37: Price History ---
  public getPriceHistory(productId?: string): PriceHistoryRecord[] {
    if (productId) return this.priceHistory.filter(p => p.productId === productId);
    return [...this.priceHistory];
  }

  public recordPriceChange(
    productId: string,
    productName: string,
    oldPurchasePrice: number,
    newPurchasePrice: number,
    oldSellingPrice: number,
    newSellingPrice: number
  ): void {
    if (oldPurchasePrice === newPurchasePrice && oldSellingPrice === newSellingPrice) return;
    const rec: PriceHistoryRecord = {
      id: `PH-${Date.now()}`,
      productId,
      productName,
      oldPurchasePrice,
      newPurchasePrice,
      oldSellingPrice,
      newSellingPrice,
      dateChanged: new Date().toISOString(),
      changedBy: this.currentUser?.name || 'Admin',
    };
    this.priceHistory.unshift(rec);
    this.persistPriceHistory();
  }

  // --- MODULE 38: Smart Reorder Engine ---
  public getSmartReorderSuggestions() {
    return this.products
      .filter(p => p.quantity <= (p.minStockLevel || this.settings.lowStockThreshold))
      .map(p => {
        const avgDailySales = Math.max(1, Math.round(Math.random() * 5 + 1));
        const leadTimeDays = 3;
        const maxLevel = p.maxStockLevel || 50;
        const suggestedQty = Math.max(10, maxLevel - p.quantity);
        const estimatedCost = suggestedQty * p.purchasePrice;

        return {
          productId: p.id,
          productName: p.name,
          supplierName: p.supplierName,
          currentStock: p.quantity,
          minStockLevel: p.minStockLevel || this.settings.lowStockThreshold,
          avgDailySales,
          leadTimeDays,
          suggestedQty,
          estimatedCost,
        };
      });
  }

  // --- MODULE 40: Product Categories ---
  public getCategories(): CategoryNode[] {
    return [...this.categories];
  }

  public saveCategory(catData: Partial<CategoryNode> & { name: string }): CategoryNode {
    let cat: CategoryNode;
    if (catData.id) {
      const idx = this.categories.findIndex(c => c.id === catData.id);
      if (idx !== -1) {
        cat = { ...this.categories[idx], ...catData };
        this.categories[idx] = cat;
      } else {
        cat = { id: catData.id, name: catData.name, parentId: catData.parentId, description: catData.description };
        this.categories.push(cat);
      }
    } else {
      cat = {
        id: `CAT-${this.categories.length + 1}`,
        name: catData.name,
        parentId: catData.parentId,
        description: catData.description,
      };
      this.categories.push(cat);
    }
    this.persistCategories();
    return cat;
  }

  public deleteCategory(id: string): boolean {
    this.categories = this.categories.filter(c => c.id !== id);
    this.persistCategories();
    return true;
  }

  // --- MODULE 41: Favorites Pinning ---
  public togglePinProduct(productId: string): boolean {
    const p = this.getProductById(productId);
    if (!p) return false;
    p.isPinned = !p.isPinned;
    this.persistProducts();
    return p.isPinned;
  }

  // --- MODULE 45: Undo & Recovery Recycle Bin ---
  public getRecycleBin(): RecycleBinItem[] {
    return [...this.recycleBin];
  }

  public moveToRecycleBin(type: RecycleBinItem['type'], originalId: string, title: string, data: any): RecycleBinItem {
    const item: RecycleBinItem = {
      id: `BIN-${Date.now()}`,
      type,
      originalId,
      title,
      data,
      deletedAt: new Date().toISOString(),
      deletedBy: this.currentUser?.name || 'User',
    };
    this.recycleBin.unshift(item);
    this.persistRecycleBin();
    return item;
  }

  public restoreFromRecycleBin(id: string): boolean {
    const item = this.recycleBin.find(i => i.id === id);
    if (!item) return false;

    if (item.type === 'Product') {
      this.products.push(item.data);
      this.persistProducts();
    } else if (item.type === 'Customer') {
      this.customers.push(item.data);
      this.persistCustomers();
    } else if (item.type === 'Supplier') {
      this.suppliers.push(item.data);
      this.persistSuppliers();
    } else if (item.type === 'Expense') {
      this.expenses.push(item.data);
      this.persistExpenses();
    }

    this.recycleBin = this.recycleBin.filter(i => i.id !== id);
    this.persistRecycleBin();
    this.addAuditLog(this.currentUser?.name || 'User', 'Restore Item', `Restored ${item.type}: ${item.title}`);
    return true;
  }

  public emptyRecycleBin(): void {
    this.recycleBin = [];
    this.persistRecycleBin();
  }

  public deletePermanentlyFromRecycleBin(id: string): boolean {
    const item = this.recycleBin.find(i => i.id === id);
    if (!item) return false;
    this.recycleBin = this.recycleBin.filter(i => i.id !== id);
    this.persistRecycleBin();
    this.addAuditLog(this.currentUser?.name || 'User', 'Permanently Delete Item', `Permanently deleted ${item.type}: ${item.title}`);
    return true;
  }

  // --- MODULE 46: Health Diagnostics Monitor ---
  public getHealthDiagnostics() {
    const totalRecords =
      this.products.length +
      this.sales.length +
      this.customers.length +
      this.suppliers.length +
      this.expenses.length +
      this.employees.length +
      this.auditLogs.length;

    const estimatedKb = Math.round((JSON.stringify(this.products).length + JSON.stringify(this.sales).length + 50000) / 1024);

    return {
      databaseName: 'grocery_pos_sqlite_v2.db',
      dbSizeKb: estimatedKb,
      totalRecords,
      totalProducts: this.products.length,
      totalInvoices: this.sales.length,
      totalCustomers: this.customers.length,
      lastBackupDate: this.settings.lastBackupDate || 'Never',
      storageEngine: 'Indexed Local DB / SQLite Simulation',
      status: 'Healthy',
      memoryUsage: 'Optimal',
      appVersion: '2.0 Commercial',
    };
  }

  // --- MODULE 47: Offline Updates ---
  public getUpdatePackages(): UpdatePackage[] {
    return [...this.updates];
  }

  public applyUpdatePackage(version: string): boolean {
    const pkg = this.updates.find(u => u.version === version);
    if (!pkg) return false;
    pkg.isApplied = true;
    this.persistUpdates();
    this.addAuditLog(this.currentUser?.name || 'Admin', 'Apply System Update', `Successfully updated system to ${version}`);
    return true;
  }

  // --- Persistence Handlers ---
  private persistSettings() { this.persistData(STORAGE_KEYS.SETTINGS, this.settings); }
  private persistProducts() { this.persistData(STORAGE_KEYS.PRODUCTS, this.products); }
  private persistSales() { this.persistData(STORAGE_KEYS.SALES, this.sales); }
  private persistStockLogs() { this.persistData(STORAGE_KEYS.STOCK_LOGS, this.stockLogs); }
  private persistCustomers() { this.persistData(STORAGE_KEYS.CUSTOMERS, this.customers); }
  private persistSuppliers() { this.persistData(STORAGE_KEYS.SUPPLIERS, this.suppliers); }
  private persistPurchaseOrders() { this.persistData(STORAGE_KEYS.PURCHASE_ORDERS, this.purchaseOrders); }
  private persistExpenses() { this.persistData(STORAGE_KEYS.EXPENSES, this.expenses); }
  private persistEmployees() { this.persistData(STORAGE_KEYS.EMPLOYEES, this.employees); }
  private persistAttendance() { this.persistData(STORAGE_KEYS.ATTENDANCE, this.attendance); }
  private persistHeldBills() { this.persistData(STORAGE_KEYS.HELD_BILLS, this.heldBills); }
  private persistReturns() { this.persistData(STORAGE_KEYS.RETURNS, this.returns); }
  private persistAuditLogs() { this.persistData(STORAGE_KEYS.AUDIT_LOGS, this.auditLogs); }
  private persistBranches() { this.persistData(STORAGE_KEYS.BRANCHES, this.branches); }
  private persistCashShifts() { this.persistData(STORAGE_KEYS.CASH_SHIFTS, this.cashShifts); }
  private persistCashTxns() { this.persistData(STORAGE_KEYS.CASH_TXNS, this.cashTxns); }
  private persistPriceHistory() { this.persistData(STORAGE_KEYS.PRICE_HISTORY, this.priceHistory); }
  private persistCategories() { this.persistData(STORAGE_KEYS.CATEGORIES, this.categories); }
  private persistCustomerLedgers() { this.persistData(STORAGE_KEYS.CUSTOMER_LEDGERS, this.customerLedgers); }
  private persistRecycleBin() { this.persistData(STORAGE_KEYS.RECYCLE_BIN, this.recycleBin); }
  private persistUpdates() { this.persistData(STORAGE_KEYS.UPDATES, this.updates); }
  private persistEdcConfigs() { this.persistData(STORAGE_KEYS.EDC_CONFIGS, this.edcConfigs); }


  // --- Module 35: EDC Machine Configurations ---
  private migrateLegacyEdcSerialBaudRates(): void {
    let changed = false;
    this.edcConfigs = this.edcConfigs.map((c) => {
      if (c.connectionType !== 'SERIAL' || c.baudRate !== EDC_LEGACY_SERIAL_BAUD_RATE) {
        return c;
      }
      changed = true;
      return { ...c, baudRate: resolveEdcBaudRate(c.baudRate, 'SERIAL') };
    });
    if (changed) {
      this.persistEdcConfigs();
    }
  }

  public getEdcConfigurations(): EdcConfiguration[] {
    return [...this.edcConfigs];
  }

  public saveEdcConfiguration(configData: Partial<EdcConfiguration> & { name: string; connectionType: EdcConnectionType }): EdcConfiguration {
    const existingIndex = configData.id ? this.edcConfigs.findIndex(c => c.id === configData.id) : -1;
    let saved: EdcConfiguration;

    const isFirst = this.edcConfigs.length === 0;
    const shouldBeDefault = isFirst || Boolean(configData.isDefault);

    if (existingIndex !== -1) {
      saved = {
        ...this.edcConfigs[existingIndex],
        ...configData,
        baudRate: resolveEdcBaudRate(
          configData.baudRate ?? this.edcConfigs[existingIndex].baudRate,
          configData.connectionType ?? this.edcConfigs[existingIndex].connectionType,
        ),
        isDefault: shouldBeDefault ? true : (configData.isDefault ?? this.edcConfigs[existingIndex].isDefault),
      };
      this.edcConfigs[existingIndex] = saved;
    } else {
      saved = {
        id: configData.id || `EDC-${Date.now().toString(36).toUpperCase()}`,
        name: configData.name,
        bank: configData.bank || null,
        connectionType: configData.connectionType,
        host: configData.host || null,
        ipPis: configData.ipPis || null,
        ipTerminal: configData.ipTerminal || null,
        port: configData.port || (configData.connectionType === 'TCP_IP' ? 2001 : null),
        baudRate: resolveEdcBaudRate(configData.baudRate, configData.connectionType),
        portPath: configData.portPath || null,
        isDefault: shouldBeDefault,
        terminalId: configData.terminalId || null,
        lastTestStatus: configData.lastTestStatus || null,
        lastTestedAt: configData.lastTestedAt || null,
        lastTestError: configData.lastTestError || null,
        isActive: configData.isActive !== false,
      };
      this.edcConfigs.push(saved);
    }

    if (shouldBeDefault) {
      this.edcConfigs = this.edcConfigs.map(c => ({
        ...c,
        isDefault: c.id === saved.id,
      }));
    }

    this.persistEdcConfigs();
    this.addAuditLog(this.currentUser?.name || 'System', 'EDC Config Saved', `Saved EDC: ${saved.name} (${saved.connectionType})`);
    return saved;
  }

  public deleteEdcConfiguration(id: string): void {
    const target = this.edcConfigs.find(c => c.id === id);
    if (!target) return;

    this.edcConfigs = this.edcConfigs.filter(c => c.id !== id);
    if (target.isDefault && this.edcConfigs.length > 0) {
      this.edcConfigs[0].isDefault = true;
    }
    this.persistEdcConfigs();
    this.addAuditLog(this.currentUser?.name || 'System', 'EDC Config Deleted', `Deleted EDC: ${target.name}`);
  }

  public setDefaultEdcConfiguration(id: string): void {
    this.edcConfigs = this.edcConfigs.map(c => ({
      ...c,
      isDefault: c.id === id,
    }));
    this.persistEdcConfigs();
    this.addAuditLog(this.currentUser?.name || 'System', 'Set Default EDC', `Set default EDC ID: ${id}`);
  }

  public updateEdcTestResult(id: string, result: {
    lastTestStatus: 'CONNECTED' | 'FAILED';
    lastTestedAt: string;
    lastTestError?: string;
    terminalId?: string;
    vendorId?: string;
    productId?: string;
    serialNumber?: string;
    manufacturer?: string;
    portPath?: string;
  }): void {
    const index = this.edcConfigs.findIndex(c => c.id === id);
    if (index === -1) return;

    this.edcConfigs[index] = {
      ...this.edcConfigs[index],
      lastTestStatus: result.lastTestStatus,
      lastTestedAt: result.lastTestedAt,
      lastTestError: result.lastTestError || null,
      terminalId: result.terminalId || this.edcConfigs[index].terminalId,
      vendorId: result.vendorId !== undefined ? result.vendorId : (this.edcConfigs[index].vendorId || null),
      productId: result.productId !== undefined ? result.productId : (this.edcConfigs[index].productId || null),
      serialNumber: result.serialNumber !== undefined ? result.serialNumber : (this.edcConfigs[index].serialNumber || null),
      manufacturer: result.manufacturer !== undefined ? result.manufacturer : (this.edcConfigs[index].manufacturer || null),
      portPath: result.portPath || this.edcConfigs[index].portPath,
    };
    this.persistEdcConfigs();
  }

  // --- Backup & Restore ---
  public exportBackupJSON(): string {
    const backupData = {
      version: '2.0 Enterprise',
      exportedAt: new Date().toISOString(),
      settings: this.settings,
      products: this.products,
      sales: this.sales,
      stockLogs: this.stockLogs,
      customers: this.customers,
      suppliers: this.suppliers,
      purchaseOrders: this.purchaseOrders,
      expenses: this.expenses,
      employees: this.employees,
      attendance: this.attendance,
      heldBills: this.heldBills,
      returns: this.returns,
      auditLogs: this.auditLogs,
      transactionOutbox: this.transactionOutbox,
      productSyncMeta: this.productSyncMeta,
    };
    return JSON.stringify(backupData, null, 2);
  }

  public importBackupJSON(jsonContent: string): boolean {
    try {
      const parsed = JSON.parse(jsonContent);
      if (parsed.settings && parsed.products && parsed.sales) {
        this.settings = parsed.settings;
        this.products = parsed.products;
        this.sales = parsed.sales;
        this.stockLogs = parsed.stockLogs || [];
        this.customers = parsed.customers || INITIAL_SAMPLE_CUSTOMERS;
        this.suppliers = parsed.suppliers || INITIAL_SAMPLE_SUPPLIERS;
        this.purchaseOrders = parsed.purchaseOrders || [];
        this.expenses = parsed.expenses || INITIAL_SAMPLE_EXPENSES;
        this.employees = parsed.employees || INITIAL_SAMPLE_EMPLOYEES;
        this.attendance = parsed.attendance || [];
        this.heldBills = parsed.heldBills || [];
        this.returns = parsed.returns || [];
        this.auditLogs = parsed.auditLogs || [];
        this.transactionOutbox = parsed.transactionOutbox || [];
        this.productSyncMeta = parsed.productSyncMeta || {
          lastSyncAt: null,
          totalProducts: this.products.length,
          status: 'idle',
          lastError: null,
        };

        this.persistProducts();
        this.persistSales();
        this.persistStockLogs();
        this.persistCustomers();
        this.persistSuppliers();
        this.persistPurchaseOrders();
        this.persistExpenses();
        this.persistEmployees();
        this.persistAttendance();
        this.persistHeldBills();
        this.persistReturns();
        this.persistAuditLogs();
        this.persistTransactionOutbox();
        this.persistProductSyncMeta();
        return true;
      }
      return false;
    } catch (e) {
      console.error('Failed to parse backup file', e);
      return false;
    }
  }


  public resetToSampleData(): void {
    this.settings = DEFAULT_SETTINGS;
    this.products = INITIAL_SAMPLE_PRODUCTS;
    this.sales = INITIAL_SAMPLE_SALES;
    this.customers = INITIAL_SAMPLE_CUSTOMERS;
    this.suppliers = INITIAL_SAMPLE_SUPPLIERS;
    this.expenses = INITIAL_SAMPLE_EXPENSES;
    this.employees = INITIAL_SAMPLE_EMPLOYEES;
    this.stockLogs = [];
    this.purchaseOrders = [];
    this.attendance = [];
    this.heldBills = [];
    this.returns = [];
    this.auditLogs = [];
    this.transactionOutbox = [];
    this.productSyncMeta = {
      lastSyncAt: null,
      totalProducts: this.products.length,
      status: 'idle',
      lastError: null,
    };

    this.persistProducts();
    this.persistSales();
    this.persistStockLogs();
    this.persistCustomers();
    this.persistSuppliers();
    this.persistPurchaseOrders();
    this.persistExpenses();
    this.persistEmployees();
    this.persistAttendance();
    this.persistHeldBills();
    this.persistReturns();
    this.persistAuditLogs();
    this.persistTransactionOutbox();
    this.persistProductSyncMeta();
  }

  public clearAllDataForFreshStart(customSettings?: Partial<ShopSettings>): void {
    if (customSettings) {
      this.settings = { ...this.settings, ...customSettings, isSetupCompleted: true };
    } else {
      this.settings = { ...DEFAULT_SETTINGS, shopName: 'SakuPOS - Retail', ownerName: 'Owner Toko', isSetupCompleted: true };
    }

    this.products = [];
    this.sales = [];
    this.customers = [];
    this.suppliers = [];
    this.expenses = [];
    this.purchaseOrders = [];
    this.stockLogs = [];
    this.attendance = [];
    this.heldBills = [];
    this.returns = [];
    this.cashShifts = [];
    this.cashTxns = [];
    this.priceHistory = [];
    this.customerLedgers = [];
    this.recycleBin = [];
    this.transactionOutbox = [];
    this.productSyncMeta = {
      lastSyncAt: null,
      totalProducts: 0,
      status: 'idle',
      lastError: null,
    };

    this.employees = [
      {
        id: 'EMP-01',
        name: this.settings.ownerName || 'Store Owner',
        role: 'Owner',
        phone: this.settings.phone || '+91 98765 00000',
        address: this.settings.address || 'Main Shop',
        joiningDate: new Date().toISOString().split('T')[0],
        pin: '7788',
        status: 'Active',
      }
    ];

    if (this.branches.length > 0) {
      this.branches[0].name = this.settings.shopName || 'Main Store';
      this.branches[0].address = this.settings.address || '';
      this.branches[0].phone = this.settings.phone || '';
    }

    this.auditLogs = [
      {
        id: `AUDIT-${Date.now()}`,
        timestamp: new Date().toISOString(),
        user: this.settings.ownerName || 'Admin',
        action: 'Clean Slate Initialization',
        details: 'Wiped all demo sample data. Application is ready for fresh real-world store operations.',
      }
    ];

    this.persistSettings();
    this.persistProducts();
    this.persistSales();
    this.persistStockLogs();
    this.persistCustomers();
    this.persistSuppliers();
    this.persistPurchaseOrders();
    this.persistExpenses();
    this.persistEmployees();
    this.persistAttendance();
    this.persistHeldBills();
    this.persistReturns();
    this.persistAuditLogs();
    this.persistBranches();
    this.persistCashShifts();
    this.persistCashTxns();
    this.persistPriceHistory();
    this.persistCustomerLedgers();
    this.persistRecycleBin();
    this.persistTransactionOutbox();
    this.persistProductSyncMeta();
  }


  // ==========================================
  // --- TRANSACTION OUTBOX & OFFLINE SYNC ---
  // ==========================================

  public getTransactionOutbox(): TransactionOutboxItem[] {
    return [...this.transactionOutbox];
  }

  public getPendingOutboxItems(limit = 20): TransactionOutboxItem[] {
    const now = Date.now();
    return this.transactionOutbox
      .filter(item => {
        if (item.status === 'PENDING') return true;
        if (item.status === 'RETRY_WAIT') {
          if (!item.nextRetryAt) return true;
          return new Date(item.nextRetryAt).getTime() <= now;
        }
        return false;
      })
      .slice(0, limit);
  }

  public async markOutboxInFlight(ids: string[]): Promise<number> {
    const idSet = new Set(ids);
    let modified = false;
    for (const item of this.transactionOutbox) {
      if (idSet.has(item.id) && (item.status === 'PENDING' || item.status === 'RETRY_WAIT')) {
        item.status = 'IN_FLIGHT';
        modified = true;
      }
    }
    if (modified) {
      this.persistTransactionOutbox();
    }
    if (typeof window !== 'undefined' && (window as any).electronAPI?.db?.markOutboxInFlight) {
      try {
        const count = await (window as any).electronAPI.db.markOutboxInFlight(ids);
        return count;
      } catch (err: any) {
        throw new Error(`PERSISTENCE_ERROR: Failed to mark outbox IN_FLIGHT in native SQLite: ${err.message}`);
      }
    }
    return ids.length;
  }

  public async markOutboxSynced(id: string, serverRef?: string): Promise<boolean> {
    const item = this.transactionOutbox.find(i => i.id === id);
    const prevStatus = item?.status;
    const prevSyncedAt = item?.syncedAt;
    const prevServerRef = item?.serverReference;

    if (item) {
      item.status = 'SYNCED';
      item.syncedAt = new Date().toISOString();
      item.lastError = null;
      if (serverRef) item.serverReference = serverRef;
      this.persistTransactionOutbox();
    }

    if (typeof window !== 'undefined' && (window as any).electronAPI?.db?.markOutboxSynced) {
      try {
        const ok = await (window as any).electronAPI.db.markOutboxSynced(id, serverRef);
        if (!ok) {
          if (item && prevStatus) {
            item.status = prevStatus;
            item.syncedAt = prevSyncedAt ?? null;
            item.serverReference = prevServerRef ?? null;
            this.persistTransactionOutbox();
          }
          throw new Error(`PERSISTENCE_ERROR: Native SQLite rejected outbox SYNCED transition for ${id}`);
        }
        return true;
      } catch (err: any) {
        if (id.startsWith('OUTBOX-RECON-') && err.message?.includes('OUTBOX_NOT_FOUND')) {
          return true;
        }
        if (item && prevStatus) {
          item.status = prevStatus;
          item.syncedAt = prevSyncedAt ?? null;
          item.serverReference = prevServerRef ?? null;
          this.persistTransactionOutbox();
        }
        throw new Error(`PERSISTENCE_ERROR: Failed to persist SYNCED in native SQLite: ${err.message}`);
      }
    }
    return true;
  }

  public async markOutboxRetryWait(id: string, errorMessage: string, delayMs: number): Promise<boolean> {
    const item = this.transactionOutbox.find(i => i.id === id);
    if (item && item.status === 'SYNCED') {
      return false; // Stale protection: never downgrade SYNCED
    }
    if (item) {
      item.status = 'RETRY_WAIT';
      item.attemptCount += 1;
      item.lastError = errorMessage;
      item.nextRetryAt = new Date(Date.now() + delayMs).toISOString();
      this.persistTransactionOutbox();
    }

    if (typeof window !== 'undefined' && (window as any).electronAPI?.db?.markOutboxRetryWait) {
      try {
        return await (window as any).electronAPI.db.markOutboxRetryWait(id, errorMessage, delayMs);
      } catch (err: any) {
        throw new Error(`PERSISTENCE_ERROR: Failed to update outbox to RETRY_WAIT in native SQLite: ${err.message}`);
      }
    }
    return true;
  }

  public async markOutboxNeedsReview(id: string, errorMessage: string): Promise<boolean> {
    const item = this.transactionOutbox.find(i => i.id === id);
    if (item && item.status === 'SYNCED') {
      return false; // Stale protection: never downgrade SYNCED
    }
    if (item) {
      item.status = 'NEEDS_REVIEW';
      item.lastError = errorMessage;
      item.nextRetryAt = null;
      this.persistTransactionOutbox();
    }

    if (typeof window !== 'undefined' && (window as any).electronAPI?.db?.markOutboxNeedsReview) {
      try {
        return await (window as any).electronAPI.db.markOutboxNeedsReview(id, errorMessage);
      } catch (err: any) {
        throw new Error(`PERSISTENCE_ERROR: Failed to update outbox to NEEDS_REVIEW in native SQLite: ${err.message}`);
      }
    }
    return true;
  }

  /** 404 by-trx: header belum dibuat. Kembalikan ke antrian create (pos_sale_v2), bukan NEEDS_REVIEW. */
  public releaseNotFoundOutboxForCreate(outboxId: string, errorMessage: string): void {
    const item = this.transactionOutbox.find(i => i.id === outboxId);
    if (!item || item.status === 'SYNCED') return;
    const payload = item.payload as TransactionOutboxItem['payload'] & { sync_engine?: string };
    payload.sync_engine = 'pos_sale_v2';
    item.status = 'PENDING';
    item.lastError = errorMessage;
    item.nextRetryAt = null;
    this.persistTransactionOutbox();
  }

  public requeueNotFoundOutbox(): number {
    let count = 0;
    for (const item of this.transactionOutbox) {
      if (item.status !== 'NEEDS_REVIEW' && item.status !== 'RETRY_WAIT') continue;
      const err = item.lastError || '';
      if (!/not found|tidak ditemukan/i.test(err)) continue;
      this.releaseNotFoundOutboxForCreate(item.id, err);
      count += 1;
    }
    return count;
  }

  public async requeueNeedsReviewOutbox(): Promise<number> {
    let count = 0;
    for (const item of this.transactionOutbox) {
      if (item.status === 'NEEDS_REVIEW') {
        item.status = 'PENDING';
        item.lastError = null;
        item.attemptCount = 0;
        item.nextRetryAt = null;
        count++;
      }
    }
    if (count > 0) {
      this.persistTransactionOutbox();
    }
    for (const sale of this.sales) {
      if (sale.erpSyncStatus === 'failed') {
        sale.erpSyncStatus = 'pending';
        sale.erpSyncError = undefined;
      }
    }
    this.persistSales();

    if (typeof window !== 'undefined' && (window as any).electronAPI?.db?.requeueNeedsReviewOutbox) {
      try {
        const nativeCount = await (window as any).electronAPI.db.requeueNeedsReviewOutbox();
        return nativeCount > 0 ? nativeCount : count;
      } catch (err: any) {
        console.warn('Failed to requeue in native SQLite:', err.message);
      }
    }
    return count;
  }

  /**
   * Recovers in-flight events that were left hanging due to an unexpected crash or force-close.
   */
  public reclaimStalledInFlightOutbox(maxAgeMs = 5 * 60 * 1000): number {
    let reclaimed = 0;
    const now = Date.now();
    for (const item of this.transactionOutbox) {
      if (item.status === 'IN_FLIGHT') {
        // Recover to PENDING so the worker can reprocess or verify status
        item.status = 'PENDING';
        reclaimed++;
      }
    }
    if (reclaimed > 0) {
      this.persistTransactionOutbox();
    }
    return reclaimed;
  }

  /**
   * Recoverable persistence protocol:
   * Inspects all local sales against existing outbox records.
   * If any sale is missing an outbox entry (e.g., due to a crash between saving sale and saving outbox),
   * reconstructs the missing outbox record deterministically using the immutable sale.id.
   * Never duplicates existing outbox items.
   */
  public reconcileMissingOutboxFromSales(): number {
    const existingSaleIds = new Set(this.transactionOutbox.map(o => o.saleId));
    let reconstructed = 0;

    for (const sale of this.sales) {
      if (!existingSaleIds.has(sale.id)) {
        const isAlreadySynced = sale.erpSyncStatus === 'synced';
        // Deterministic idempotency key derived from immutable sale.id
        const idempotencyKey = `idemp-${sale.id}`;
        const outboxItem: TransactionOutboxItem = {
          id: `OUTBOX-RECON-${sale.id}`,
          saleId: sale.id,
          trxCode: sale.invoiceNumber,
          idempotencyKey,
          payload: {
            trx_code: sale.invoiceNumber,
            payment_method_id: this.mapPaymentModeToErpMethod(sale.paymentMode, {
              edcBank: sale.edcBank,
            }),
            amount_paid: sale.totalAmount,
            ref_code: sale.id,
            customer_name: sale.customerName || DEFAULT_CUSTOMER_NAME,
            notes: sale.notes,
            edc_approval_code: sale.edcApprovalCode,
            edc_rrn: sale.edcRrn,
            edc_card_no: sale.edcCardNo,
            edc_terminal_id: sale.edcTerminalId,
            edc_batch_number: sale.edcBatchNumber,
            edc_bank: sale.edcBank,
            items_snapshot: (sale.items || []).map(si => ({
              product_id: si.productId,
              product_name: si.productName,
              barcode: si.barcode,
              quantity: si.quantity,
              unit_price: si.unitSellingPrice,
              total_price: si.totalPrice,
            })),
          },
          status: isAlreadySynced ? 'SYNCED' : 'PENDING',
          attemptCount: 0,
          nextRetryAt: null,
          createdAt: sale.dateTime || new Date().toISOString(),
          syncedAt: isAlreadySynced ? (sale.dateTime || new Date().toISOString()) : null,
          lastError: null,
          serverReference: null,
        };

        this.transactionOutbox.push(outboxItem);
        existingSaleIds.add(sale.id);
        reconstructed++;
      }
    }

    if (reconstructed > 0) {
      this.persistTransactionOutbox();
    }
    return reconstructed;
  }

  public getOutboxItemBySaleId(saleId: string): TransactionOutboxItem | undefined {
    return this.transactionOutbox.find(o => o.saleId === saleId);
  }

  /** Payload outbox dari antrian posSaleErpSync (UUID payment method + engine v2). */
  public patchOutboxForPosSaleSync(entry: {
    localSaleId: string;
    paymentMethodId?: string;
    wristbandNfcCode?: string;
    wristbandEncryptedKey?: string;
    edcApprovalCode?: string;
    edcRrn?: string;
    edcMaskedCard?: string;
    edcTerminalId?: string;
  }): void {
    const item = this.transactionOutbox.find(o => o.saleId === entry.localSaleId.trim());
    if (!item) return;

    const payload = item.payload as TransactionOutboxItem['payload'] & { sync_engine?: string };
    payload.sync_engine = 'pos_sale_v2';
    if (entry.paymentMethodId?.trim()) {
      payload.payment_method_id = entry.paymentMethodId.trim();
    }
    if (entry.wristbandNfcCode) payload.nfc_code = entry.wristbandNfcCode;
    if (entry.wristbandEncryptedKey) payload.enrypted_key = entry.wristbandEncryptedKey;
    if (entry.edcApprovalCode) payload.edc_approval_code = entry.edcApprovalCode;
    if (entry.edcRrn) payload.edc_rrn = entry.edcRrn;
    if (entry.edcMaskedCard) payload.edc_card_no = entry.edcMaskedCard;
    if (entry.edcTerminalId) payload.edc_terminal_id = entry.edcTerminalId;
    this.persistTransactionOutbox();
  }

  public releaseOutboxInFlightToPending(outboxId: string): void {
    const item = this.transactionOutbox.find(i => i.id === outboxId);
    if (item && item.status === 'IN_FLIGHT') {
      item.status = 'PENDING';
      this.persistTransactionOutbox();
    }
  }


  public getOutboxStats(): SyncStats {
    let pendingCount = 0;
    let inFlightCount = 0;
    let retryWaitCount = 0;
    let syncedCount = 0;
    let needsReviewCount = 0;
    let lastSuccessfulSyncAt: string | null = null;

    for (const item of this.transactionOutbox) {
      if (item.status === 'PENDING') pendingCount++;
      else if (item.status === 'IN_FLIGHT') inFlightCount++;
      else if (item.status === 'RETRY_WAIT') retryWaitCount++;
      else if (item.status === 'SYNCED') {
        syncedCount++;
        if (item.syncedAt && (!lastSuccessfulSyncAt || item.syncedAt > lastSuccessfulSyncAt)) {
          lastSuccessfulSyncAt = item.syncedAt;
        }
      } else if (item.status === 'NEEDS_REVIEW') needsReviewCount++;
    }

    return {
      pendingCount,
      inFlightCount,
      retryWaitCount,
      syncedCount,
      needsReviewCount,
      lastSuccessfulSyncAt,
    };
  }

  public getProductSyncMeta(): ProductSyncMeta {
    return { ...this.productSyncMeta };
  }

  public updateProductSyncMeta(
    arg1: string | Partial<ProductSyncMeta>,
    arg2?: {
      erpProductId?: string;
      syncStatus?: import('../types').ProductSyncStatus;
      syncError?: string | null;
      lastSyncAt?: string | null;
    }
  ): Product | undefined {
    if (typeof arg1 !== 'string') {
      this.productSyncMeta = { ...this.productSyncMeta, ...arg1 };
      this.persistProductSyncMeta();
      return undefined;
    }
    const index = this.products.findIndex(p => p.id === arg1);
    if (index === -1) return undefined;

    const existing = this.products[index];
    this.products[index] = {
      ...existing,
      erpProductId: arg2?.erpProductId !== undefined ? arg2.erpProductId : existing.erpProductId,
      syncStatus: arg2?.syncStatus !== undefined ? arg2.syncStatus : existing.syncStatus,
      syncError: arg2?.syncError !== undefined ? arg2.syncError : existing.syncError,
      lastSyncAt: arg2?.lastSyncAt !== undefined ? arg2.lastSyncAt : existing.lastSyncAt,
      updatedAt: new Date().toISOString(),
    };
    this.persistProducts();
    return this.products[index];
  }

  /**
   * Transactionally applies ERP product catalog batches into the local SQLite store.
   * Preserves historical sales references, updates prices & quantities safely,
   * records price change history, and prevents catalog corruption.
   */
  public syncProductsBatch(
    incomingProducts: Partial<Product>[],
    options?: { deactivateMissing?: boolean }
  ): { added: number; updated: number; unchanged: number } {
    if (!incomingProducts || !Array.isArray(incomingProducts) || incomingProducts.length === 0) {
      return { added: 0, updated: 0, unchanged: 0 };
    }

    const now = new Date().toISOString();
    let added = 0;
    let updated = 0;
    let unchanged = 0;

    // Working copy for atomic batch application
    const productList = [...this.products];

    for (const inc of incomingProducts) {
      if (!inc.name && !inc.id) continue;
      const id = inc.id || (inc.barcode ? `PRD-${inc.barcode}` : (inc.sku ? `PRD-${inc.sku}` : `PRD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`));

      const existingIndex = productList.findIndex(p => 
        (inc.id && p.id === inc.id) || 
        (inc.barcode && p.barcode === inc.barcode) ||
        (inc.sku && p.sku && p.sku === inc.sku)
      );

      if (existingIndex !== -1) {
        const existing = productList[existingIndex];
        const newSellingPrice = inc.sellingPrice !== undefined ? Number(inc.sellingPrice) : existing.sellingPrice;
        const newPurchasePrice = inc.purchasePrice !== undefined ? Number(inc.purchasePrice) : existing.purchasePrice;

        const newRetailFinal =
          inc.retailFinalPrice !== undefined ? Number(inc.retailFinalPrice) : existing.retailFinalPrice;
        const newTaxPercent =
          inc.taxPercent !== undefined ? Number(inc.taxPercent) : existing.taxPercent;

        // Check if price changed -> record history
        if (existing.sellingPrice !== newSellingPrice || existing.purchasePrice !== newPurchasePrice) {
          this.recordPriceChange(
            existing.id,
            existing.name,
            existing.purchasePrice,
            newPurchasePrice,
            existing.sellingPrice,
            newSellingPrice
          );
        }

        const isChanged =
          existing.sellingPrice !== newSellingPrice ||
          existing.retailFinalPrice !== newRetailFinal ||
          existing.taxPercent !== newTaxPercent ||
          existing.quantity !== (inc.quantity !== undefined ? Number(inc.quantity) : existing.quantity) ||
          existing.name !== (inc.name || existing.name);

        const finalBarcode = existing.barcode || inc.barcode || (inc.sku ? inc.sku : '');
        const finalSku = inc.sku !== undefined ? inc.sku : existing.sku;

        if (isChanged || existing.sku !== finalSku || (inc.barcode && existing.barcode !== inc.barcode)) {
          const fromErpCatalog =
            Boolean(inc.erpProductId) ||
            (typeof inc.id === 'string' && /^[0-9a-f-]{36}$/i.test(inc.id));
          productList[existingIndex] = {
            ...existing,
            ...inc,
            id: existing.id, // preserve immutable local ID
            barcode: finalBarcode, // PRESERVE existing physical barcode!
            sku: finalSku,
            sellingPrice: newSellingPrice,
            retailFinalPrice: newRetailFinal,
            taxPercent: newTaxPercent,
            purchasePrice: newPurchasePrice,
            quantity: inc.quantity !== undefined ? Number(inc.quantity) : existing.quantity,
            updatedAt: inc.updatedAt || now,
            ...(fromErpCatalog
              ? { syncStatus: 'synced' as const, lastSyncAt: now, syncError: null }
              : {}),
          };
          updated++;
        } else {
          unchanged++;
        }
      } else {
        const newProd: Product = {
          id,
          name: inc.name || 'Unnamed Product',
          category: inc.category || 'General',
          barcode: inc.barcode || inc.sku || `${Math.floor(1000000000000 + Math.random() * 9000000000000)}`,
          sku: inc.sku,
          purchasePrice: Number(inc.purchasePrice || 0),
          sellingPrice: Number(inc.sellingPrice || 0),
          retailFinalPrice:
            inc.retailFinalPrice !== undefined ? Number(inc.retailFinalPrice) : undefined,
          taxPercent: inc.taxPercent !== undefined ? Number(inc.taxPercent) : undefined,
          wholesalePrice: inc.wholesalePrice,
          distributorPrice: inc.distributorPrice,
          vipPrice: inc.vipPrice,
          quantity: Number(inc.quantity || 0),
          supplierName: inc.supplierName || 'Distributor Pusat',
          expiryDate: inc.expiryDate,
          mfgDate: inc.mfgDate,
          batchNumber: inc.batchNumber,
          shelfLocation: inc.shelfLocation || 'Store Shelf',
          unit: inc.unit || 'pcs',
          imageUrl: inc.imageUrl,
          createdAt: now,
          updatedAt: now,
        };
        productList.push(newProd);
        added++;
      }
    }

    // Atomic commit
    this.products = productList;
    this.persistProducts();

    this.productSyncMeta = {
      ...this.productSyncMeta,
      lastSyncAt: now,
      totalProducts: this.products.length,
      status: 'idle',
      lastError: null,
    };
    this.persistProductSyncMeta();

    return { added, updated, unchanged };
  }

  public getActiveBranch(): Branch | null {
    const activeId = this.settings.activeBranchId;
    if (activeId) {
      const found = this.branches.find(b => b.id === activeId);
      if (found) return found;
    }
    const primary = this.branches.find(b => b.isPrimary);
    if (primary) return primary;
    return this.branches.length > 0 ? this.branches[0] : null;
  }

  public setActiveBranch(branchId: string): boolean {
    const found = this.branches.find(b => b.id === branchId);
    if (!found) return false;
    this.branches = this.branches.map(b => ({
      ...b,
      isPrimary: b.id === branchId,
    }));
    this.persistBranches();
    this.saveSettings({
      activeBranchId: found.id,
      shopName: found.name,
      address: found.address,
      phone: found.phone,
    });
    return true;
  }

  public updateSaleErpSync(
    saleId: string,
    patch: {
      invoiceNumber?: string;
      erpSyncStatus?: Sale['erpSyncStatus'];
      erpSyncError?: string | null;
    },
  ): Sale | null {
    const sale = this.sales.find(s => s.id === saleId);
    if (!sale) return null;
    if (patch.invoiceNumber?.trim()) {
      sale.invoiceNumber = patch.invoiceNumber.trim();
    }
    if (patch.erpSyncStatus) {
      sale.erpSyncStatus = patch.erpSyncStatus;
    }
    if (patch.erpSyncError !== undefined) {
      sale.erpSyncError = patch.erpSyncError || undefined;
    }
    this.persistSales();
    return sale;
  }

  public patchSaleLineItems(saleIdOrInvoice: string, items: SaleItem[]): boolean {
    const key = (saleIdOrInvoice || '').trim().toLowerCase();
    if (!key || !Array.isArray(items) || items.length === 0) return false;

    const idx = this.sales.findIndex(
      s =>
        s.id.trim().toLowerCase() === key ||
        s.invoiceNumber.trim().toLowerCase() === key,
    );
    if (idx < 0) return false;

    const existing = this.sales[idx];
    const subtotalFromItems = items.reduce((sum, line) => sum + Number(line.totalPrice || 0), 0);
    this.sales[idx] = {
      ...existing,
      items,
      subtotal: subtotalFromItems > 0 ? subtotalFromItems : existing.subtotal,
    };
    this.persistSales();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('sales_updated'));
    }
    return true;
  }

  public tagLegacyMachineSalesAsOriginated(): number {
    let tagged = 0;
    this.sales = this.sales.map(s => {
      if (s.originatedOnTerminal === true) return s;
      tagged += 1;
      return { ...s, originatedOnTerminal: true };
    });
    if (tagged > 0) {
      this.persistSales();
    }
    return tagged;
  }

  public markSaleStatusByInvoice(
    saleIdOrInvoice: string,
    status: Sale['status'],
  ): boolean {
    const sale = this.getSaleByInvoice(saleIdOrInvoice);
    if (!sale) return false;
    sale.status = status;
    this.persistSales();
    return true;
  }

  public syncShiftFromErp(erpShift: {
    id: string;
    startTime: string;
    openingCash: number;
    notes?: string;
  }): CashRegisterShift {
    for (const s of this.cashShifts) {
      if (s.status === 'Open' && s.id !== erpShift.id) {
        s.status = 'Closed';
        s.endTime = new Date().toISOString();
      }
    }

    let existing = this.cashShifts.find(s => s.id === erpShift.id);
    if (existing) {
      existing.status = 'Open';
      existing.openingCash = Number(erpShift.openingCash);
      const erpStartMs = Date.parse(erpShift.startTime);
      const prevStartMs = Date.parse(existing.startTime);
      if (!Number.isNaN(erpStartMs) && !Number.isNaN(prevStartMs)) {
        existing.startTime = new Date(Math.min(erpStartMs, prevStartMs)).toISOString();
      } else {
        existing.startTime = erpShift.startTime;
      }
      if (erpShift.notes) existing.notes = erpShift.notes;
    } else {
      existing = {
        id: erpShift.id,
        cashierName: this.currentUser?.name || 'Cashier',
        startTime: erpShift.startTime,
        openingCash: Number(erpShift.openingCash),
        cashInTotal: 0,
        cashOutTotal: 0,
        safeDepositTotal: 0,
        status: 'Open',
        notes: erpShift.notes || 'Synced from ERP',
      };
      this.cashShifts.unshift(existing);
    }

    this.persistCashShifts();
    return existing;
  }

  public resolveProductForCheckout(product: Product): Product {
    if (isUuid(product.erpProductId || '') || isUuid(product.id)) {
      return product;
    }
    const bc = (product.barcode || '').trim().toUpperCase();
    if (!bc) return product;
    const erpRow = this.products.find(p => {
      if (p.id === product.id) return false;
      const pb = (p.barcode || '').trim().toUpperCase();
      if (pb !== bc) return false;
      return isUuid(p.id) || isUuid(p.erpProductId || '');
    });
    return erpRow || product;
  }

  public applyErpCatalogPull(incoming: Product[]): void {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    this.syncProductsBatch(incoming);

    // Bersihkan produk ERP asing dari outlet/tenant lain jika sebelumnya tercampur (580 -> 404).
    // Produk lokal kasir (PRD-*) tetap dipertahankan.
    const incomingErpIds = new Set<string>();
    for (const p of incoming) {
      if (p.id) incomingErpIds.add(p.id.toLowerCase());
      if (p.erpProductId) incomingErpIds.add(p.erpProductId.toLowerCase());
    }

    const filtered = this.products.filter(p => {
      const isErpItem = isUuid(p.id) || isUuid(p.erpProductId || '');
      if (!isErpItem) return true; // produk lokal offline PRD-*
      return (
        incomingErpIds.has((p.id || '').toLowerCase()) ||
        incomingErpIds.has((p.erpProductId || '').toLowerCase())
      );
    });

    if (filtered.length !== this.products.length) {
      this.products = filtered;
      this.persistProducts();
    }
  }

  public cacheErpSales(
    erpSales: Sale[],
    options?: { insertNewRows?: boolean },
  ): void {
    if (!Array.isArray(erpSales) || erpSales.length === 0) return;
    const insertNewRows = options?.insertNewRows === true;

    let changed = false;
    erpSales.forEach(incoming => {
      if (!incoming || (!incoming.id && !incoming.invoiceNumber)) return;
      const incomingKey = (incoming.invoiceNumber || incoming.id).toLowerCase();
      const existingIdx = this.sales.findIndex(
        s => (s.invoiceNumber && s.invoiceNumber.toLowerCase() === incomingKey) ||
             (s.id && s.id.toLowerCase() === (incoming.id || '').toLowerCase())
      );

      if (existingIdx >= 0) {
        const existing = this.sales[existingIdx];
        if (existing.originatedOnTerminal === true) {
          const incomingItemsUseful =
            Array.isArray(incoming.items) &&
            incoming.items.length > 0 &&
            incoming.items.some(line => (line.productName || '').trim().length > 0);
          const items = incomingItemsUseful ? incoming.items : existing.items;
          const localSyncPending =
            existing.erpSyncStatus === 'pending' ||
            existing.erpSyncStatus === 'failed' ||
            existing.erpSyncStatus === 'syncing';
          const erpConfirmsPaid =
            incoming.source === 'erp' &&
            (incoming.paymentStatus === 'Paid' || incoming.status === 'Completed');
          const merged: Sale = {
            ...existing,
            items,
            erpSyncStatus:
              localSyncPending && erpConfirmsPaid
                ? 'synced'
                : existing.erpSyncStatus,
            erpSyncError:
              localSyncPending && erpConfirmsPaid ? undefined : existing.erpSyncError,
          };
          this.sales[existingIdx] = merged;
          changed = true;
          return;
        }

        const incomingItemsUseful =
          Array.isArray(incoming.items) &&
          incoming.items.length > 0 &&
          incoming.items.some(line => (line.productName || '').trim().length > 0);

        const localSyncPending =
          existing.erpSyncStatus === 'pending' ||
          existing.erpSyncStatus === 'failed' ||
          existing.erpSyncStatus === 'syncing';
        const erpConfirmsPaid =
          incoming.source === 'erp' &&
          (incoming.paymentStatus === 'Paid' || incoming.status === 'Completed');

        const merged: Sale = {
          ...existing,
          originatedOnTerminal: existing.originatedOnTerminal ?? incoming.originatedOnTerminal,
          id: isUuid(incoming.id) && !existing.originatedOnTerminal ? incoming.id : existing.id,
          paymentStatus: incoming.paymentStatus ?? existing.paymentStatus,
          paymentMode: (() => {
            const incomingMode =
              incoming.paymentMode && incoming.paymentMode !== 'Unknown' ? incoming.paymentMode : null;
            const existingMode =
              existing.paymentMode && existing.paymentMode !== 'Unknown' ? existing.paymentMode : null;
            if (!incomingMode) return existing.paymentMode;
            if (!existingMode) return incoming.paymentMode;
            if (
              incomingMode === 'Cash' &&
              existingMode !== 'Cash' &&
              (existing.source === 'local' || existing.originatedOnTerminal === true)
            ) {
              return existing.paymentMode;
            }
            return incoming.paymentMode;
          })(),
          paymentNote: incoming.paymentNote?.trim() ? incoming.paymentNote : existing.paymentNote,
          edcBank: incoming.edcBank?.trim() ? incoming.edcBank : existing.edcBank,
          status: incoming.status ?? existing.status,
          cashierName: existing.cashierName || incoming.cashierName,
          customerName: existing.customerName || incoming.customerName,
          items: incomingItemsUseful ? incoming.items : existing.items,
          erpSyncStatus:
            localSyncPending && erpConfirmsPaid
              ? 'synced'
              : localSyncPending
                ? existing.erpSyncStatus
                : incoming.erpSyncStatus ?? existing.erpSyncStatus ?? 'synced',
          erpSyncError: localSyncPending && !erpConfirmsPaid ? existing.erpSyncError : incoming.erpSyncError ?? existing.erpSyncError,
          source: localSyncPending && !erpConfirmsPaid ? existing.source : (incoming.source ?? existing.source ?? 'erp'),
        };
        this.sales[existingIdx] = merged;
        changed = true;
      } else {
        if (!insertNewRows) return;
        this.sales.unshift(incoming);
        changed = true;
      }
    });

    if (changed) {
      this.sales.sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime());
      this.persistSales();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('sales_updated'));
      }
    }
  }
}

export function isUuid(str?: string): boolean {
  if (!str) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str.trim());
}

export function resolveProductBarcode(item: {
  id?: string;
  name?: string;
  barcode?: string;
  sku?: string;
  description?: string;
  raw?: any;
}): string {
  if (item.barcode && typeof item.barcode === 'string') {
    const trimmed = item.barcode.trim();
    if (trimmed && !isUuid(trimmed)) {
      return trimmed;
    }
  }
  if (item.sku && typeof item.sku === 'string') {
    const trimmed = item.sku.trim();
    if (trimmed && !isUuid(trimmed)) {
      return trimmed;
    }
  }
  return item.barcode || item.sku || '';
}

export const sqliteDB = new SQLiteStorageEngine();

