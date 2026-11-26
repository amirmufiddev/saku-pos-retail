/**
 * Registry path API eal-erp (en-retail-pos).
 * Satu sumber path; auth mode di `erpHttpClient`.
 */

import type { ErpAuthMode } from '../services/erpHttpClient';

export const ERP_API_PATHS = {
  shifts: {
    meActive: '/shifts/me/active',
    cashierShifts: '/cashier-shifts',
    cashierShiftsActive: '/cashier-shifts/active',
    cashierShiftsOpen: (cashierId: string) =>
      `/cashier-shifts/open/${encodeURIComponent(cashierId)}`,
    cashierShiftsCloseByCashier: '/cashier-shifts/close/by-cashier',
    cashierShiftsByCashier: (cashierId: string) =>
      `/cashier-shifts/cashier/${encodeURIComponent(cashierId)}`,
  },
  posSales: {
    root: '/pos-sales',
    config: '/pos-sales/config',
    paymentByTrx: '/pos-sales/payment-by-trx',
    paymentStatusByTrx: (trxCode: string) =>
      `/pos-sales/payment-by-trx/${encodeURIComponent(trxCode)}/status`,
    topupNfcAccess: '/pos-sales/topup-nfc-access',
    byTrx: (trxCode: string) => `/pos-sales/by-trx/${encodeURIComponent(trxCode)}`,
    invoice: (trxOrId: string) => `/pos-sales/${encodeURIComponent(trxOrId)}/invoice`,
    void: (saleId: string) => `/pos-sales/${encodeURIComponent(saleId)}/void`,
    revise: (saleId: string) => `/pos-sales/${encodeURIComponent(saleId)}/revise`,
    removeItemsByTrx: (trxCode: string) =>
      `/pos-sales/by-trx/${encodeURIComponent(trxCode)}/remove-items`,
    edcInquiryCallback: '/pos-sales/edc-inquiry-callback',
  },
  products: {
    allType: '/products/all-type',
    create: '/products',
    byId: (productId: string) => `/products/${encodeURIComponent(productId)}`,
    stockSum: (productId: string) => `/product-stock/sum/${encodeURIComponent(productId)}`,
    soldOut: (productId: string) => `/products/${encodeURIComponent(productId)}/sold-out`,
  },
  paymentMethods: {
    list: '/payment-methods',
  },
  outlets: {
    list: '/outlets',
    byId: (outletId: string) => `/outlets/${encodeURIComponent(outletId.trim())}`,
  },
  reports: {
    dailyCashier: '/report/pos/daily-cashier',
    dailyCashierExport: '/report/pos/daily-cashier/export',
    generalCashier: '/report/pos/general-cashier',
    soldItemsSummary: '/report/pos/sold-items/summary',
    soldItemsExport: '/report/pos/sold-items/export',
  },
  eodClosing: {
    snapshot: '/pos/eod-closing/snapshot',
    submit: '/pos/eod-closing',
  },
  master: {
    itemTypes: '/item-types',
    productTypes: '/product-types',
    productCategories: '/product-categories',
    departmentsByCompany: (companyId: string) =>
      `/departments/company/${encodeURIComponent(companyId)}`,
  },
  edc: {
    configurations: '/pos-edc-configurations',
  },
  wristbands: {
    checkBalanceAccess: '/wristbands/check-balance-access',
    topupBalance: (wristbandCode: string) =>
      `/wristbands/${encodeURIComponent(wristbandCode)}/topup/balance`,
    dashboardStats: '/wristbands/pos/dashboard-stats',
  },
  promotions: {
    list: '/promotions',
  },
  inventory: {
    warehouses: '/inventory-warehouse/warehouses',
    stock: '/inventory-warehouse/stock',
    stockTransfer: '/inventory-warehouse/stock-transfer',
    stockTransferSend: (transferId: string) =>
      `/inventory-warehouse/stock-transfer/${encodeURIComponent(transferId)}/send`,
    stockTransferReceive: (transferId: string) =>
      `/inventory-warehouse/stock-transfer/${encodeURIComponent(transferId)}/receive`,
    adjustmentRequest: '/inventory-warehouse/stock/adjustment-request',
  },
  purchaseOrders: {
    list: '/purchase-orders',
    byId: (id: string) => `/purchase-orders/${encodeURIComponent(id)}`,
    workflowAction: (id: string, action: string) =>
      `/purchase-orders/${encodeURIComponent(id)}/${encodeURIComponent(action)}`,
  },
  goodsReceipts: {
    create: '/goods-receipts',
    post: (id: string) => `/goods-receipts/${encodeURIComponent(id)}/post`,
  },
  purchaseRequests: {
    list: '/purchase-requests',
    byId: (id: string) => `/purchase-requests/${encodeURIComponent(id)}`,
  },
  vendors: {
    list: '/vendors',
    byId: (id: string) => `/vendors/${encodeURIComponent(id)}`,
  },
  customers: {
    list: '/customers',
    byId: (id: string) => `/customers/${encodeURIComponent(id)}`,
  },
  members: {
    list: '/members',
  },
  vendorOpex: {
    list: '/vendor-opex-requests',
    byId: (id: string) => `/vendor-opex-requests/${encodeURIComponent(id)}`,
    submit: (id: string) => `/vendor-opex-requests/${encodeURIComponent(id)}/submit`,
  },
  auditTrails: {
    list: '/audit-trails',
  },
  coa: {
    expenseList: '/coa/expense/list',
  },
} as const;

/** Default auth untuk grup endpoint (override per call jika perlu). */
export const ERP_DEFAULT_AUTH_BY_GROUP: Record<string, ErpAuthMode> = {
  shiftsRead: 'jwt-only',
  checkoutWrite: 'jwt-only',
  catalogRead: 'jwt-or-eagle',
  tenantRead: 'eagle-with-optional-jwt',
  edcMaster: 'jwt-only',
};
