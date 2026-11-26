/**
 * Types for Offline Grocery Shop Management Software (Enterprise POS)
 */

export interface ShopSettings {
  companyName?: string;
  shopName: string;
  ownerName: string;
  address: string;
  phone: string;
  gstNumber?: string;
  invoicePrefix: string;
  currencySymbol: string;
  defaultTaxPercent: number; // e.g. 0, 5, 12, 18
  lowStockThreshold: number; // e.g. 10
  receiptType: "thermal" | "a4";
  receiptSize?: "58mm" | "80mm" | "a4";
  receiptTemplate?: "thermal" | "a4" | "compact" | "modern" | "minimal";
  footerMessage?: string;
  returnPolicyText?: string;
  qrCodeText?: string;
  decimalPrecision?: number; // 2, 3
  dateFormat?: string; // YYYY-MM-DD, DD/MM/YYYY
  timeFormat?: "12h" | "24h";
  language?: string;
  selectedPrinter?: string;
  enableCameraScanner: boolean;
  theme: "light" | "dark";
  isSetupCompleted: boolean;
  backupFrequency?: "daily" | "weekly" | "monthly";
  lastBackupDate?: string;
  requireManagerPinForDiscount?: boolean;
  discountThresholdPercent?: number;
  enableLoyalty?: boolean;
  loyaltyPointRatio?: number; // 1 point per X currency spent
  activeBranchId?: string;
  pinnedProductIds?: string[];
  pinnedReportIds?: string[];

  // UPI Payment Settings
  enableUpiPayments?: boolean;
  merchantName?: string;
  upiId?: string;
  defaultPaymentNote?: string;
  upiReceiptFooter?: string;
  merchantLogo?: string;

  // EDC & Merchant Settings
  merchantId?: string;
  showTaxOnReceipt?: boolean;
  inclusiveTaxNote?: string;
  edcConfigurations?: import("./types/edc-config").EdcConfiguration[];
}

export const DEFAULT_COMPANY_NAME = "SakuPOS - Retail";

/** Footer struk: pemungut pajak (baris 1) + NPWP collector (baris 2). */
export const DEFAULT_RECEIPT_TAX_COLLECTOR_NAME = "Pemungut Pajak";
export const DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP = "NPWP: 00.000.000.0-000.000";

export const getReceiptFooterTaxCollectorLines = (
  _settings?: Pick<ShopSettings, "companyName">,
): readonly [string, string] => [
  DEFAULT_RECEIPT_TAX_COLLECTOR_NAME,
  DEFAULT_RECEIPT_TAX_COLLECTOR_NPWP,
];

export const DEFAULT_INCLUSIVE_TAX_NOTE = `Harga sudah termasuk pajak
SakuPOS - Retail`;
export interface Branch {
  id: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  isPrimary?: boolean;
}

export interface ProductBatch {
  id: string;
  batchNumber: string;
  mfgDate?: string;
  expiryDate: string;
  quantity: number;
  purchasePrice: number;
  sellingPrice?: number;
  supplierBatchRef?: string;
}

export interface ProductVariant {
  id: string;
  name: string; // e.g., "1kg", "5kg", "500ml", "1L"
  barcode: string;
  sellingPrice: number;
  purchasePrice: number;
  quantity: number;
}

export interface ComboItem {
  productId: string;
  productName: string;
  qty: number;
}

export interface UnitConversion {
  fromUnit: string;
  toUnit: string;
  factor: number;
}

export type ProductSyncStatus =
  | "pending_sync"
  | "syncing"
  | "synced"
  | "failed_sync";

export interface Product {
  id: string;
  /** UUID master di eal-erp setelah Flow B push */
  erpProductId?: string;
  /** Kategori ERP (Flow B dinamis) */
  erpCategoryId?: string;
  erpDepartmentId?: string;
  syncStatus?: ProductSyncStatus;
  syncError?: string | null;
  lastSyncAt?: string | null;
  name: string;
  category: string;
  parentCategoryId?: string;
  barcode: string;
  sku?: string;
  purchasePrice: number;
  /** DPP / dasar pengenaan pajak (untuk subtotal struk). */
  sellingPrice: number;
  /** Harga jual final inklusif PPN (tampilan & total bayar). */
  retailFinalPrice?: number;
  /** Tarif PPN (%) dari product sync ERP. Lokal hanya cadangan. */
  taxPercent?: number;
  wholesalePrice?: number;
  distributorPrice?: number;
  vipPrice?: number;
  quantity: number;
  supplierName: string;
  expiryDate?: string; // YYYY-MM-DD
  mfgDate?: string;
  batchNumber?: string;
  batches?: ProductBatch[];
  unit?: string; // kg, g, l, ml, pcs, packet, box, bag, sack
  minStockLevel?: number;
  maxStockLevel?: number;
  shelfLocation?: string; // e.g. "Rack A - Row 2"
  imageUrl?: string;
  isCombo?: boolean;
  comboItems?: ComboItem[];
  variants?: ProductVariant[];
  branchId?: string;
  isPinned?: boolean;
  isSoldOut?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  discountPercent?: number;
  discountAmount?: number;
  unitSellingPrice: number;
  totalPrice: number;
  selectedVariant?: ProductVariant;
  selectedBatchId?: string;
  batchNumber?: string;
  selectedUnit?: string;
}

export interface SaleItem {
  id: string;
  productId: string;
  productName: string;
  barcode: string;
  unitPurchasePrice: number;
  unitSellingPrice: number;
  quantity: number;
  totalPrice: number;
  variantName?: string;
  batchNumber?: string;
  unit?: string;
}

export interface SplitPayment {
  mode:
    | "Cash"
    | "QRIS"
    | "Card"
    | "Wallet"
    | "Gift Voucher"
    | "Store Credit"
    | "UPI";
  amount: number;
}

export interface Sale {
  id: string;
  invoiceNumber: string;
  dateTime: string; // ISO string
  branchId?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  items: SaleItem[];
  subtotal: number;
  taxAmount: number;
  taxPercent: number;
  discountAmount: number;
  discountType?: "flat" | "percent" | "loyalty" | "coupon" | "wholesale";
  /** Selisih pembulatan rupiah (±) agar total final selaras harga jual × qty. */
  roundingAmount?: number;
  totalAmount: number;
  receivedAmount: number;
  changeAmount: number;
  paymentMode:
    | "Cash"
    | "QRIS"
    | "Card"
    | "Credit"
    | "Split"
    | "Wristband"
    | "Unknown"
    | "UPI";
  splitPayments?: SplitPayment[];
  totalProfit: number;
  status: "Completed" | "Cancelled" | "Refunded" | "Partially Refunded";
  notes?: string;
  cashierName?: string;
  merchantUpiId?: string;
  paymentNote?: string;
  paymentStatus?: "Paid" | "Pending";
  edcApprovalCode?: string;
  edcRrn?: string;
  edcCardNo?: string;
  edcTerminalId?: string;
  edcMerchantId?: string;
  edcMerchantName?: string;
  edcBatchNumber?: string;
  edcBank?: string;
  source?: "erp" | "local";
  /** Checkout dari mesin kasir ini (bukan mirror pull ERP). */
  originatedOnTerminal?: boolean;
  /** Status push ke eal-erp setelah simpan lokal */
  erpSyncStatus?: "pending" | "syncing" | "synced" | "failed";
  erpSyncError?: string;
}

export interface HeldBill {
  id: string;
  customerName: string;
  customerPhone: string;
  cartItems: CartItem[];
  timestamp: string;
  note?: string;
  cashierName?: string;
  erpTrxCode?: string;
  erpSaleId?: string;
  totalAmount?: number;
  discountAmount?: number;
  taxPercent?: number;
  source?: "erp" | "local";
}

export interface CustomerLedgerEntry {
  id: string;
  customerId: string;
  date: string;
  type: "SaleCredit" | "PaymentReceived" | "Adjustment";
  referenceNo: string;
  debit: number;
  credit: number;
  balance: number;
  notes?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  gstNumber?: string;
  birthday?: string;
  notes?: string;
  totalSpent: number;
  loyaltyPoints: number;
  storeCredit: number;
  outstandingDues: number;
  creditLimit?: number;
  dueDate?: string;
  tag: "VIP" | "Regular" | "Wholesale" | "Distributor";
  branchId?: string;
  erpCustomerId?: string;
  erpSyncError?: string;
  createdAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  companyName: string;
  phone: string;
  email?: string;
  gstin?: string;
  address?: string;
  paymentTerms?: string;
  outstandingBalance: number;
  leadTimeDays?: number;
  erpVendorId?: string;
  erpSyncError?: string;
  createdAt: string;
}

export interface POItem {
  productId: string;
  productName: string;
  qty: number;
  purchasePrice: number;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  orderDate: string;
  receivedDate?: string;
  status: "Draft" | "Ordered" | "Received" | "Cancelled";
  items: POItem[];
  totalAmount: number;
  notes?: string;
  branchId?: string;
  /** PO resmi di eal-erp setelah sync */
  erpPoId?: string;
  erpPrId?: string;
  erpVendorId?: string;
  erpSyncError?: string;
}

export type ExpenseCategory =
  | "Rent"
  | "Electricity"
  | "Salary"
  | "Internet"
  | "Transport"
  | "Miscellaneous";

export interface Expense {
  id: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  date: string; // YYYY-MM-DD
  paymentMode: "Cash" | "QRIS" | "Bank" | "Card" | "UPI";
  notes?: string;
  branchId?: string;
  createdAt: string;
}

export type EmployeeRole =
  | "Owner"
  | "Cashier"
  | "Inventory Staff"
  | "Accountant"
  | "Manager";

export const ROLE_PERMISSIONS: Record<EmployeeRole, TabType[]> = {
  Owner: [
    "dashboard",
    "pos",
    "cash_register",
    "sales_history",
    "returns",
    "products",
    "smart_reorder",
    "stock_in",
    "purchase_orders",
    "inventory_intel",
    "customers",
    "suppliers",
    "expenses",
    "price_history",
    "reports",
    "branches",
    "employees",
    "attendance",
    "barcodes",
    "recycle_bin",
    "health_monitor",
    "audit_logs",
    "backup",
    "settings",
    "global_settings",
  ],
  Manager: [
    "dashboard",
    "pos",
    "cash_register",
    "sales_history",
    "returns",
    "products",
    "smart_reorder",
    "stock_in",
    "purchase_orders",
    "inventory_intel",
    "customers",
    "suppliers",
    "expenses",
    "price_history",
    "reports",
    "branches",
    "employees",
    "attendance",
    "barcodes",
    "recycle_bin",
    "health_monitor",
    "audit_logs",
    "global_settings",
  ],
  Cashier: [
    "pos",
    "cash_register",
    "sales_history",
    "returns",
    "customers",
    "attendance",
    "dashboard",
    "global_settings",
  ],
  "Inventory Staff": [
    "dashboard",
    "products",
    "smart_reorder",
    "stock_in",
    "purchase_orders",
    "inventory_intel",
    "suppliers",
    "barcodes",
    "attendance",
    "global_settings",
  ],
  Accountant: [
    "dashboard",
    "sales_history",
    "cash_register",
    "returns",
    "expenses",
    "reports",
    "customers",
    "suppliers",
    "price_history",
    "attendance",
    "global_settings",
  ],
};

export interface Employee {
  id: string;
  name: string;
  phone: string;
  address: string;
  salary?: number;
  joiningDate: string;
  role: EmployeeRole;
  pin: string; // 4-digit security PIN
  photoUrl?: string;
  status: "Active" | "Inactive";
  branchId?: string;
  nik?: string;
  jabatan?: string;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string; // YYYY-MM-DD
  checkInTime: string; // HH:MM AM/PM
  checkOutTime?: string;
  workingHours?: number;
  status: "Present" | "Late" | "Half Day" | "Absent";
}

export interface SaleReturn {
  id: string;
  returnInvoiceNumber: string;
  originalInvoiceNumber: string;
  saleId: string;
  date: string;
  customerName: string;
  refundAmount: number;
  reason: "Defective" | "Expired" | "Wrong Item" | "Customer Changed Mind";
  items: {
    productId: string;
    productName: string;
    qty: number;
    unitPrice: number;
  }[];
}

export interface AuditLog {
  id: string;
  timestamp: string;
  user: string;
  action: string;
  details: string;
}

export interface IncomingStockLog {
  id: string;
  productId: string;
  productName: string;
  barcode: string;
  quantityAdded: number;
  previousQuantity: number;
  newQuantity: number;
  purchasePrice: number;
  supplierName: string;
  dateTime: string;
}

export interface CashRegisterShift {
  id: string;
  cashierName: string;
  startTime: string; // ISO
  endTime?: string; // ISO
  openingCash: number;
  closingCash?: number;
  expectedCash?: number;
  cashDifference?: number;
  cashInTotal: number;
  cashOutTotal: number;
  safeDepositTotal: number;
  status: "Open" | "Closed";
  notes?: string;
}

export interface CashTransaction {
  id: string;
  shiftId: string;
  timestamp: string;
  type: "CashIn" | "CashOut" | "SafeDeposit";
  amount: number;
  reason: string;
  cashierName: string;
}

export interface PriceHistoryRecord {
  id: string;
  productId: string;
  productName: string;
  oldPurchasePrice: number;
  newPurchasePrice: number;
  oldSellingPrice: number;
  newSellingPrice: number;
  dateChanged: string;
  changedBy: string;
}

export interface CategoryNode {
  id: string;
  name: string;
  parentId?: string;
  description?: string;
}

export interface RecycleBinItem {
  id: string;
  type: "Product" | "Customer" | "Supplier" | "Sale" | "Expense";
  originalId: string;
  title: string;
  data: any;
  deletedAt: string;
  deletedBy: string;
}

export interface UpdatePackage {
  version: string;
  releaseDate: string;
  releaseNotes: string[];
  isApplied: boolean;
}

declare global {
  interface Window {
    electronAPI?: {
      exportDatabaseFile: (
        dataString: string,
      ) => Promise<{ success: boolean; filePath?: string }>;
      importDatabaseFile: () => Promise<{
        success: boolean;
        content?: string;
        filePath?: string;
      }>;
      printReceipt: (options?: {
        htmlContent?: string;
        silent?: boolean;
        deviceName?: string;
        openCashDrawer?: boolean;
        paymentMode?: string;
      }) => Promise<{
        success: boolean;
        failureReason?: string;
        error?: string;
        message?: string;
      }>;
      checkForUpdates?: () => Promise<{
        success: boolean;
        result?: any;
        error?: string;
      }>;
      getInitialUpdateStatus?: () => Promise<any>;
      restartAndInstall?: () => void;
      onUpdateStatus?: (
        callback: (data: {
          status:
            | "available"
            | "not-available"
            | "downloading"
            | "downloaded"
            | "error";
          info?: any;
          progress?: any;
          error?: string;
        }) => void,
      ) => () => void;
      db?: {
        recordSaleAtomic: (params: {
          sale: any;
          items: any[];
          outboxItem: any;
        }) => Promise<{
          success: boolean;
          saleId: string;
          invoiceNumber: string;
        }>;
        recordSaleAtomicSync: (params: {
          sale: any;
          items: any[];
          outboxItem: any;
        }) => { success: boolean; result?: any; error?: string };
        listSalesWithItemsSync?: () => {
          success: boolean;
          sales?: any[];
          error?: string;
        };
        getMaxInvoiceSequenceForYearSync?: (params: {
          dayPrefix?: string;
          prefix?: string;
          year?: number;
        }) => { success: boolean; maxSeq?: number; error?: string };
        getPendingOutboxItems: (limit?: number) => Promise<any[]>;
        getOutboxItemBySaleId: (saleId: string) => Promise<any | null>;
        markOutboxInFlight: (ids: string[]) => Promise<number>;
        markOutboxInFlightSync: (ids: string[]) => {
          success: boolean;
          count?: number;
          error?: string;
        };
        markOutboxSynced: (id: string, serverRef?: string) => Promise<boolean>;
        markOutboxSyncedSync: (params: { id: string; serverRef?: string }) => {
          success: boolean;
          updated?: boolean;
          error?: string;
        };
        markOutboxRetryWait: (
          id: string,
          errorMsg: string,
          backoffMs: number,
        ) => Promise<boolean>;
        markOutboxRetryWaitSync: (params: {
          id: string;
          errorMsg: string;
          backoffMs: number;
        }) => { success: boolean; updated?: boolean; error?: string };
        markOutboxNeedsReview: (id: string, reason: string) => Promise<boolean>;
        markOutboxNeedsReviewSync: (params: { id: string; reason: string }) => {
          success: boolean;
          updated?: boolean;
          error?: string;
        };
        requeueNeedsReviewOutbox: () => Promise<number>;
        reclaimStalledInFlightOutbox: (maxAgeMs?: number) => Promise<number>;
        reconcileMissingOutboxFromSales: () => Promise<number>;
        migrateFromLegacyJson: (
          legacyData: any,
        ) => Promise<{ success: boolean; salesCount?: number; error?: string }>;
      };
      isElectron?: boolean;
      platform?: string;
    };
    electron?: any;
  }
}

export type TabType =
  | "dashboard"
  | "pos"
  | "products"
  | "stock_in"
  | "customers"
  | "suppliers"
  | "purchase_orders"
  | "expenses"
  | "employees"
  | "attendance"
  | "cash_register"
  | "calendar"
  | "reorder_engine"
  | "smart_reorder"
  | "price_history"
  | "branches"
  | "sales_history"
  | "returns"
  | "inventory_intel"
  | "reports"
  | "barcodes"
  | "label_designer"
  | "backup"
  | "audit_logs"
  | "recycle_bin"
  | "health_monitor"
  | "updates"
  | "settings"
  | "global_settings";

export interface DashboardMetrics {
  todaySalesAmount: number;
  todaySalesCount: number;
  todayProfit: number;
  todayExpenses: number;
  netProfitToday: number;
  totalProductsCount: number;
  totalAvailableStock: number;
  lowStockCount: number;
  expiringCount: number;
  totalProfitAllTime: number;
  totalCustomerDues: number;
  heldBillsCount: number;
}

export * from "./types/edc-config";
export * from "./types/sync";
