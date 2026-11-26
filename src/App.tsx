/**
 * Main Application Shell for Offline Grocery Shop Management Software (Desktop POS)
 */

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  clearTerminalUnlock,
  isTerminalSessionUnlocked,
  markTerminalUnlocked,
} from "./utils/terminalSession.util";
import {
  TabType,
  ShopSettings,
  Product,
  Sale,
  IncomingStockLog,
  CartItem,
  DashboardMetrics,
  EmployeeRole,
  ROLE_PERMISSIONS,
  DEFAULT_INCLUSIVE_TAX_NOTE,
} from "./types";
import { sqliteDB } from "./db/sqliteStorage";
import { SalesHistoryApiService } from "./services/salesHistoryApi.service";
import {
  ErpProductSyncService,
  ProductSyncOutcome,
} from "./services/erpProductSync.service";
import { pushCatalogProductsToErp } from "./services/productCatalogErpPush.service";
import {
  dequeueProductSync,
  enqueueProductSync,
  isLocalFlowBProduct,
} from "./utils/productSyncOutbox";
import { LocalWriteErpPushService } from "./services/localWriteErpPush.service";
import { syncEdcMasterFromErp } from "./services/edcErpSync.service";
import {
  runErpCatalogAutoSync,
  startErpCatalogAutoSync,
  stopErpCatalogAutoSync,
} from "./services/erpCatalogAutoSync.service";
import { runOnlinePushThenPullLocal } from "./services/erpOnlineBidirectionalSync.service";
import { flushAllPendingPosSaleSync } from "./services/posSaleErpSync.service";
import { TransactionSyncService } from "./services/transactionSync.service";
import { appLogger } from "./libs/appLogger";

// Components
import { NavbarHeader } from "./components/NavbarHeader";
import { Sidebar } from "./components/Sidebar";
import { FirstTimeSetupModal } from "./components/FirstTimeSetupModal";
import { DashboardView } from "./components/DashboardView";
import { POSBillingView } from "./components/POSBillingView";
import { ProductManagementView } from "./components/ProductManagementView";
import { IncomingStockView } from "./components/IncomingStockView";
import { SalesHistoryView } from "./components/SalesHistoryView";
import { ReportsView } from "./components/ReportsView";
import { BarcodeGeneratorView } from "./components/BarcodeGeneratorView";
import { BackupRestoreView } from "./components/BackupRestoreView";
import { InvoiceModal } from "./components/InvoiceModal";
import { CameraScannerModal } from "./components/CameraScannerModal";

// Enterprise Commercial Modules
import { CustomerManagementView } from "./components/CustomerManagementView";
import { SupplierManagementView } from "./components/SupplierManagementView";
import { PurchaseOrderView } from "./components/PurchaseOrderView";
import { ExpenseManagementView } from "./components/ExpenseManagementView";
import { EmployeeManagementView } from "./components/EmployeeManagementView";
import { AttendanceView } from "./components/AttendanceView";
import { InventoryIntelligenceView } from "./components/InventoryIntelligenceView";
import { ReturnsExchangesView } from "./components/ReturnsExchangesView";
import { AuditLogsView } from "./components/AuditLogsView";
import { GlobalSearchModal } from "./components/GlobalSearchModal";
import { PinLockModal } from "./components/PinLockModal";
import { LabelDesignerModal } from "./components/LabelDesignerModal";

// Modules 28-50 Advanced Enterprise Views
import { CashRegisterView } from "./components/CashRegisterView";
import { SmartReorderView } from "./components/SmartReorderView";
import { BranchManagementView } from "./components/BranchManagementView";
import { RecycleBinView } from "./components/RecycleBinView";
import { HealthMonitorView } from "./components/HealthMonitorView";
import { PriceHistoryView } from "./components/PriceHistoryView";
import { UpiSettingsSection } from "./components/UpiSettingsSection";
import { GlobalSettingView } from "./components/GlobalSettingView";
import { UpdaterToast } from "./components/updater/UpdaterToast";

import { Store, Phone, MapPin, FileText, CheckCircle } from "lucide-react";

export default function App() {
  const [settings, setSettings] = useState<ShopSettings>(() =>
    sqliteDB.getSettings(),
  );
  const [products, setProducts] = useState<Product[]>(() =>
    sqliteDB.getProducts(),
  );
  const [sales, setSales] = useState<Sale[]>(() => sqliteDB.getSales());
  const [stockLogs, setStockLogs] = useState<IncomingStockLog[]>(() =>
    sqliteDB.getStockLogs(),
  );

  const [activeTab, setActiveTab] = useState<TabType>("dashboard");

  // Modals
  const [selectedInvoiceForModal, setSelectedInvoiceForModal] =
    useState<Sale | null>(null);
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState<boolean>(false);
  const [autoPrintInvoiceModal, setAutoPrintInvoiceModal] =
    useState<boolean>(false);
  const [isCameraScannerOpen, setIsCameraScannerOpen] =
    useState<boolean>(false);
  const [scannedBarcode, setScannedBarcode] = useState<string | null>(null);
  const [productForBarcodeLabel, setProductForBarcodeLabel] =
    useState<Product | null>(null);

  // Enterprise Modals
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isTerminalLocked, setIsTerminalLocked] = useState(
    () => !isTerminalSessionUnlocked(),
  );
  const tabHistoryRef = useRef<TabType[]>([]);
  const [navHistoryDepth, setNavHistoryDepth] = useState(0);

  const navigateTab = useCallback((tab: TabType) => {
    setActiveTab((prev) => {
      if (tab !== prev) {
        tabHistoryRef.current.push(prev);
        if (tabHistoryRef.current.length > 24) {
          tabHistoryRef.current.shift();
        }
      }
      return tab;
    });
    setNavHistoryDepth(tabHistoryRef.current.length);
  }, []);

  const goBackTab = useCallback(() => {
    const prev = tabHistoryRef.current.pop();
    if (prev) {
      setActiveTab(prev);
    }
    setNavHistoryDepth(tabHistoryRef.current.length);
  }, []);
  const [isLabelDesignerOpen, setIsLabelDesignerOpen] = useState(false);
  const [settingsResetModal, setSettingsResetModal] = useState<
    "clear" | "sample" | null
  >(null);
  const [settingsToast, setSettingsToast] = useState<string | null>(null);

  // Keyboard Shortcuts (Ctrl+K for Search, F2 for POS)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
      if (e.key === "F2") {
        e.preventDefault();
        if (activeTab === "pos") {
          window.dispatchEvent(new CustomEvent("pos-billing-checkout"));
        } else {
          navigateTab("pos");
        }
      }
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBackTab();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTab, goBackTab, navigateTab]);

  const [currentUser, setCurrentUser] = useState(() =>
    sqliteDB.getCurrentUser(),
  );

  useEffect(() => {
    const handleSessionChange = () => {
      setCurrentUser(sqliteDB.getCurrentUser());
    };
    window.addEventListener("user_session_changed", handleSessionChange);
    return () =>
      window.removeEventListener("user_session_changed", handleSessionChange);
  }, []);

  useEffect(() => {
    const handleOutletChanged = () => {
      if (isTerminalLocked) return;
      void syncEdcMasterFromErp().catch(() => undefined);
      void runErpCatalogAutoSync().then(() => refreshAllState());
    };
    window.addEventListener("outlet_changed", handleOutletChanged);
    return () =>
      window.removeEventListener("outlet_changed", handleOutletChanged);
  }, [isTerminalLocked]);

  useEffect(() => {
    if (isTerminalLocked) {
      stopErpCatalogAutoSync();
      TransactionSyncService.stopWorker();
      return;
    }
    startErpCatalogAutoSync();
    TransactionSyncService.startWorker();
    const flushLocalProductsToErp = async () => {
      await ErpProductSyncService.flushOutbox(
        (id) => sqliteDB.getProductById(id),
        (id, patch) => sqliteDB.updateProductSyncMeta(id, patch),
        () => sqliteDB.getProducts(),
      );
      await pushCatalogProductsToErp(sqliteDB.getProducts(), (id, patch) =>
        sqliteDB.updateProductSyncMeta(id, patch),
      );
    };

    const flushProductOutbox = () => {
      void flushLocalProductsToErp().then(() => refreshAllState());
    };

    const syncPushThenPullForOffline = () => {
      void runOnlinePushThenPullLocal(flushLocalProductsToErp).then(() =>
        refreshAllState(),
      );
    };

    syncPushThenPullForOffline();

    let productSyncDebounce: ReturnType<typeof setTimeout> | null = null;
    const onProductsUpdated = () => {
      refreshAllState();
      if (productSyncDebounce) {
        clearTimeout(productSyncDebounce);
      }
      productSyncDebounce = setTimeout(() => {
        productSyncDebounce = null;
        void flushProductOutbox();
      }, 800);
    };
    let saleSyncDebounce: ReturnType<typeof setTimeout> | null = null;
    const onSalesUpdated = () => {
      refreshAllState();
      if (saleSyncDebounce) {
        clearTimeout(saleSyncDebounce);
      }
      saleSyncDebounce = setTimeout(() => {
        saleSyncDebounce = null;
        void flushAllPendingPosSaleSync().then(() => refreshAllState());
        TransactionSyncService.triggerImmediateSync();
      }, 2500);
    };
    const onBackupRestored = () => {
      refreshAllState();
    };

    window.addEventListener("products_updated", onProductsUpdated);
    window.addEventListener("sales_updated", onSalesUpdated);
    window.addEventListener("backup_restored", onBackupRestored);
    const onBrowserOnline = () => {
      syncPushThenPullForOffline();
      TransactionSyncService.triggerImmediateSync();
    };
    window.addEventListener("online", onBrowserOnline);
    const saleSyncTimer = window.setInterval(() => {
      syncPushThenPullForOffline();
    }, 120_000);
    return () => {
      stopErpCatalogAutoSync();
      TransactionSyncService.stopWorker();
      window.clearInterval(saleSyncTimer);
      window.removeEventListener("products_updated", onProductsUpdated);
      window.removeEventListener("sales_updated", onSalesUpdated);
      window.removeEventListener("backup_restored", onBackupRestored);
      window.removeEventListener("online", onBrowserOnline);
      if (saleSyncDebounce) {
        clearTimeout(saleSyncDebounce);
      }
      if (productSyncDebounce) {
        clearTimeout(productSyncDebounce);
      }
    };
  }, [isTerminalLocked]);

  // Enforce role-based access control redirect
  useEffect(() => {
    if (activeTab === "global_settings") return; // Open to all users without login/role validation
    const role: EmployeeRole = currentUser?.role || "Owner";
    const allowed = ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS["Owner"];
    if (!allowed.includes(activeTab)) {
      setActiveTab(allowed[0] || "pos");
    }
  }, [currentUser, activeTab]);

  // Enforce light theme always, independent of OS settings
  useEffect(() => {
    document.documentElement.classList.remove("dark");
  }, []);

  // Refresh local memory state from SQLite storage
  const refreshAllState = () => {
    setSettings(sqliteDB.getSettings());
    setProducts(sqliteDB.getProducts());
    setSales(sqliteDB.getSales());
    setStockLogs(sqliteDB.getStockLogs());
  };

  // --- Handlers ---
  const handleUpdateSettings = (newSettings: Partial<ShopSettings>) => {
    const updated = sqliteDB.saveSettings(newSettings);
    setSettings(updated);
  };

  const applyProductErpSyncMeta = (
    localId: string,
    product: Product,
    outcome: ProductSyncOutcome,
  ) => {
    if (outcome.ok && outcome.erpProductId) {
      dequeueProductSync(localId);
      sqliteDB.updateProductSyncMeta(localId, {
        erpProductId: outcome.erpProductId,
        syncStatus: "synced",
        syncError: null,
        lastSyncAt: new Date().toISOString(),
      });
      return;
    }
    if (outcome.ok) {
      dequeueProductSync(localId);
      sqliteDB.updateProductSyncMeta(localId, {
        syncStatus: "synced",
        syncError: null,
        lastSyncAt: new Date().toISOString(),
      });
      return;
    }
    if (outcome.mode === "offline" || outcome.mode === "not_configured") {
      sqliteDB.updateProductSyncMeta(localId, {
        syncStatus: "pending_sync",
        syncError: outcome.message,
      });
    } else {
      sqliteDB.updateProductSyncMeta(localId, {
        syncStatus: "failed_sync",
        syncError: outcome.message,
        lastSyncAt: new Date().toISOString(),
      });
    }
    if (isLocalFlowBProduct(product)) {
      enqueueProductSync(localId);
    }
  };

  const pushProductSyncToServerInBackground = (
    localId: string,
    product: Product,
    previous?: Pick<
      Product,
      "quantity" | "sellingPrice" | "purchasePrice" | "name" | "barcode"
    >,
    pushStockToErp = false,
  ) => {
    void (async () => {
      try {
        const current = sqliteDB.getProductById(localId);
        if (!current) return;
        sqliteDB.updateProductSyncMeta(localId, {
          syncStatus: "syncing",
          syncError: null,
        });
        refreshAllState();

        const outcome = await ErpProductSyncService.syncAfterLocalSave(
          current,
          {
            previous,
            pushStockToErp,
          },
        );
        const latest = sqliteDB.getProductById(localId);
        if (latest) {
          applyProductErpSyncMeta(localId, latest, outcome);
        }
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Sinkron ke server gagal.";
        sqliteDB.updateProductSyncMeta(localId, {
          syncStatus: "failed_sync",
          syncError: message,
          lastSyncAt: new Date().toISOString(),
        });
        if (isLocalFlowBProduct(product)) {
          enqueueProductSync(localId);
        }
      } finally {
        refreshAllState();
      }
    })();
  };

  const handleSaveProduct = async (
    productData: Partial<Product> & {
      name: string;
      barcode: string;
      purchasePrice: number;
      sellingPrice: number;
      quantity: number;
    },
  ): Promise<string> => {
    const existing = productData.id
      ? sqliteDB.getProductById(productData.id)
      : undefined;
    const previous = existing
      ? {
          quantity: existing.quantity,
          sellingPrice: existing.sellingPrice,
          purchasePrice: existing.purchasePrice,
          name: existing.name,
          barcode: existing.barcode,
        }
      : undefined;

    let saved: Product;
    try {
      saved = sqliteDB.saveProduct({
        ...productData,
        name: productData.name.trim(),
        barcode: productData.barcode.trim(),
        syncStatus:
          existing?.syncStatus || productData.syncStatus || "pending_sync",
        erpProductId: existing?.erpProductId ?? productData.erpProductId,
        erpCategoryId: productData.erpCategoryId ?? existing?.erpCategoryId,
        erpDepartmentId:
          productData.erpDepartmentId ?? existing?.erpDepartmentId,
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Gagal menyimpan produk.";
      throw new Error(message);
    }

    sqliteDB.updateProductSyncMeta(saved.id, {
      syncStatus: "pending_sync",
      syncError: null,
    });
    refreshAllState();
    window.dispatchEvent(new Event("products_updated"));

    if (isLocalFlowBProduct(saved) || saved.id.startsWith("PRD-")) {
      enqueueProductSync(saved.id);
    }

    if (navigator.onLine) {
      const pushStockToErp = Boolean(
        previous && previous.quantity !== saved.quantity,
      );
      pushProductSyncToServerInBackground(
        saved.id,
        saved,
        previous,
        pushStockToErp,
      );
      return "Produk tersimpan di katalog lokal. Sinkron ke ERP berjalan di belakang.";
    }

    return "Produk tersimpan lokal (offline). Saat online, POS akan push ke ERP satu per satu otomatis.";
  };

  const handleRetryProductErpSync = async (
    productId: string,
  ): Promise<string> => {
    const product = sqliteDB.getProductById(productId);
    if (!product) {
      return "Produk tidak ditemukan di SQLite.";
    }
    sqliteDB.updateProductSyncMeta(productId, {
      syncStatus: "syncing",
      syncError: null,
    });
    const outcome = await ErpProductSyncService.syncAfterLocalSave(product);
    applyProductErpSyncMeta(productId, product, outcome);
    refreshAllState();
    if (outcome.ok) {
      return outcome.message;
    }
    return `Gagal push ERP. ${outcome.message}`;
  };

  const handleDeleteProduct = async (id: string) => {
    const product = sqliteDB.getProductById(id);
    if (product) {
      const erpOutcome =
        await LocalWriteErpPushService.beforeDeleteProductFromPos(product);
      if (!erpOutcome.ok && !erpOutcome.skipped) {
        appLogger.warn("App", `Hapus produk — ERP: ${erpOutcome.message}`);
      }
    }
    sqliteDB.deleteProduct(id);
    dequeueProductSync(id);
    refreshAllState();
    window.dispatchEvent(new Event("products_updated"));
  };

  const handleAddExistingStock = async (
    productId: string,
    qtyToAdd: number,
    newPurchasePrice?: number,
    newSellingPrice?: number,
    supplierName?: string,
  ) => {
    const before = sqliteDB.getProductById(productId);
    sqliteDB.addStock(
      productId,
      qtyToAdd,
      newPurchasePrice,
      newSellingPrice,
      supplierName,
    );
    const after = sqliteDB.getProductById(productId);
    refreshAllState();
    if (after && before) {
      const adj = await LocalWriteErpPushService.pushManualStockIncrease(
        after,
        qtyToAdd,
        "Stok masuk (incoming stock lokal)",
      );
      if (adj.skipped || !adj.ok) {
        const outcome = await ErpProductSyncService.syncAfterLocalSave(after, {
          previous: before,
        });
        if (!outcome.ok) {
          appLogger.warn(
            "App",
            `Sync stok masuk lokal → server: ${outcome.message}`,
          );
        }
      }
    }
  };

  const handleRecordSale = (
    cartItems: CartItem[],
    customerName: string,
    customerPhone: string,
    paymentMode: "Cash" | "UPI" | "Card" | "Credit" | "Wristband",
    receivedAmount: number,
    discountAmount: number,
    taxPercent: number,
    notes?: string,
    extraPaymentInfo?: {
      paymentMethodId?: string;
      merchantUpiId?: string;
      paymentNote?: string;
      paymentStatus?: "Paid" | "Pending";
      edcApprovalCode?: string;
      edcRrn?: string;
      edcCardNo?: string;
      edcTerminalId?: string;
      edcBatchNumber?: string;
      edcBank?: string;
      erpTrxCode?: string;
      erpSyncStatus?: "pending" | "syncing" | "synced" | "failed";
      erpSyncError?: string;
    },
  ): Sale => {
    const trxFromNotes = notes?.match(/Trx:\s*(\S+)/i)?.[1];
    const mergedExtra = {
      ...extraPaymentInfo,
      erpTrxCode: extraPaymentInfo?.erpTrxCode || trxFromNotes,
    };
    let sale: Sale;
    try {
      sale = sqliteDB.recordSale(
        cartItems,
        customerName,
        customerPhone,
        paymentMode,
        receivedAmount,
        discountAmount,
        taxPercent,
        notes || "",
        undefined,
        undefined,
        mergedExtra,
      );
    } catch (error) {
      console.error("[CRITICAL] Checkout persistence failure:", error);

      const isExternalPayment = !!(
        extraPaymentInfo?.edcApprovalCode ||
        extraPaymentInfo?.edcRrn ||
        paymentMode === "Card" ||
        paymentMode === "UPI" ||
        paymentMode === "Wristband"
      );

      if (isExternalPayment) {
        alert(
          `[PERINGATAN KRITIS AUDIT]\nPembayaran eksternal (${paymentMode}) telah diproses/diotorisasi (Appr: ${extraPaymentInfo?.edcApprovalCode || "N/A"}, RRN: ${extraPaymentInfo?.edcRrn || "N/A"}), TETAPI transaksi GAGAL disimpan ke disk lokal karena memori/kuota penuh.\n\n` +
            `JANGAN lakukan charge ulang ke kartu/perangkat pelanggan!\n` +
            `Penyelesaian: Segera hubungi supervisor dan simpan struk EDC fisik sebagai bukti settlement manual.`,
        );
      } else {
        alert(
          `[GAGAL MENYIMPAN TRANSAKSI]\n` +
            (error instanceof Error
              ? error.message
              : "Penyimpanan lokal penuh atau tidak dapat diakses.") +
            `\n\nTransaksi dibatalkan. Struk tidak dicetak.`,
        );
      }
      throw error;
    }

    refreshAllState();
    window.dispatchEvent(new Event("sales_updated"));

    void SalesHistoryApiService.hydrateSaleForReceipt(sale).then((hydrated) => {
      setSelectedInvoiceForModal(hydrated);
      setAutoPrintInvoiceModal(true);
      setIsInvoiceModalOpen(true);
    });

    return sale;
  };

  const handleCancelSale = (saleId: string) => {
    sqliteDB.cancelSale(saleId);
    refreshAllState();
  };

  const handleExportBackup = () => {
    try {
      const backupJsonStr = sqliteDB.exportBackupJSON();
      const blob = new Blob([backupJsonStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute(
        "download",
        `grocery_pos_backup_${new Date().toISOString().split("T")[0]}.json`,
      );
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        if (link.parentNode) {
          link.parentNode.removeChild(link);
        }
        URL.revokeObjectURL(url);
      }, 500);
    } catch (err) {
      console.error("Backup export failed:", err);
    }
  };

  const handleImportBackup = (
    jsonContent: string,
  ): import("./db/sqliteStorage").ImportBackupResult => {
    let salesCount = 0;
    try {
      const parsed = JSON.parse(jsonContent);
      salesCount = Array.isArray(parsed?.sales) ? parsed.sales.length : 0;
    } catch {}
    const ok = sqliteDB.importBackupJSON(jsonContent);
    if (ok) {
      refreshAllState();
    }
    return {
      success: ok,
      salesInFile: salesCount,
      salesPersisted: ok ? sqliteDB.getSales().length : 0,
    };
  };

  const handleResetToSampleData = () => {
    sqliteDB.resetToSampleData();
    refreshAllState();
  };

  const handleClearAllDataForFreshStart = (
    customSettings?: Partial<ShopSettings>,
  ) => {
    sqliteDB.clearAllDataForFreshStart(customSettings);
    refreshAllState();
  };

  const handleViewInvoice = (sale: Sale) => {
    const trx = sale.invoiceNumber?.trim();
    const local = trx ? sqliteDB.getSaleByInvoice(trx) : undefined;
    const seed =
      local &&
      (local.originatedOnTerminal === true || (local.taxAmount || 0) > 0)
        ? local
        : sale;

    setSelectedInvoiceForModal(seed);
    setAutoPrintInvoiceModal(false);
    setIsInvoiceModalOpen(true);
    void SalesHistoryApiService.hydrateSaleForReceipt(seed).then((hydrated) => {
      setSelectedInvoiceForModal(hydrated);
    });
  };

  const handleOpenBarcodeGeneratorForProduct = (product: Product) => {
    setProductForBarcodeLabel(product);
    setActiveTab("barcodes");
  };

  const metrics: DashboardMetrics = sqliteDB.getMetrics();
  const lowStockProducts = products.filter(
    (p) => p.quantity <= (p.minStockLevel || settings.lowStockThreshold),
  );

  return (
    <div className="h-screen w-screen overflow-hidden bg-slate-100 text-slate-800 flex flex-col font-sans select-none antialiased">
      {/* Top Application Navbar Titlebar */}
      <NavbarHeader
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onNavigate={navigateTab}
        activeTab={activeTab}
        onGoBack={goBackTab}
        canGoBack={navHistoryDepth > 0}
        onOpenSearch={() => setIsSearchOpen(true)}
        onLockTerminal={() => {
          clearTerminalUnlock();
          setIsTerminalLocked(true);
        }}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Sidebar */}
        <Sidebar
          activeTab={activeTab}
          onNavigate={navigateTab}
          lowStockCount={metrics.lowStockCount}
        />

        {/* Main Content Workspace View */}
        <main className="flex-1 min-h-0 overflow-y-auto">
          {activeTab === "dashboard" && (
            <DashboardView
              metrics={metrics}
              recentSales={sales}
              lowStockProducts={lowStockProducts}
              settings={settings}
              onNavigate={setActiveTab}
              onViewInvoice={handleViewInvoice}
              onQuickAddProduct={() => setActiveTab("products")}
            />
          )}

          {activeTab === "pos" && (
            <POSBillingView
              products={products}
              settings={settings}
              onRecordSale={handleRecordSale}
              onOpenCameraScanner={() => setIsCameraScannerOpen(true)}
              scannedBarcode={scannedBarcode}
              onClearScannedBarcode={() => setScannedBarcode(null)}
            />
          )}

          {activeTab === "customers" && (
            <CustomerManagementView
              settings={settings}
              onSelectCustomerForPOS={(cust) => {
                setActiveTab("pos");
              }}
            />
          )}

          {activeTab === "cash_register" && <CashRegisterView />}

          {activeTab === "smart_reorder" && <SmartReorderView />}

          {activeTab === "branches" && <BranchManagementView />}

          {activeTab === "recycle_bin" && <RecycleBinView />}

          {activeTab === "health_monitor" && <HealthMonitorView />}

          {activeTab === "price_history" && <PriceHistoryView />}

          {activeTab === "suppliers" && (
            <SupplierManagementView settings={settings} />
          )}

          {activeTab === "purchase_orders" && (
            <PurchaseOrderView settings={settings} />
          )}

          {activeTab === "expenses" && (
            <ExpenseManagementView settings={settings} />
          )}

          {activeTab === "employees" && (
            <EmployeeManagementView settings={settings} />
          )}

          {activeTab === "attendance" && <AttendanceView settings={settings} />}

          {activeTab === "inventory_intel" && (
            <InventoryIntelligenceView settings={settings} />
          )}

          {activeTab === "returns" && (
            <ReturnsExchangesView
              settings={settings}
              onViewInvoice={handleViewInvoice}
              onReturnProcessed={refreshAllState}
            />
          )}

          {activeTab === "audit_logs" && <AuditLogsView settings={settings} />}

          {activeTab === "products" && (
            <ProductManagementView
              products={products}
              settings={settings}
              onSaveProduct={handleSaveProduct}
              onRetryProductErpSync={handleRetryProductErpSync}
              onDeleteProduct={handleDeleteProduct}
              onOpenBarcodeGenerator={handleOpenBarcodeGeneratorForProduct}
            />
          )}

          {activeTab === "stock_in" && (
            <IncomingStockView
              products={products}
              settings={settings}
              onAddExistingStock={handleAddExistingStock}
              onSaveNewProduct={handleSaveProduct}
              stockLogs={stockLogs}
              onOpenCameraScanner={() => setIsCameraScannerOpen(true)}
              scannedBarcode={scannedBarcode}
              onClearScannedBarcode={() => setScannedBarcode(null)}
            />
          )}

          {activeTab === "sales_history" && (
            <SalesHistoryView
              sales={sales}
              settings={settings}
              onViewInvoice={handleViewInvoice}
              onCancelSale={handleCancelSale}
            />
          )}

          {activeTab === "reports" && (
            <ReportsView
              sales={sales}
              products={products}
              settings={settings}
            />
          )}

          {activeTab === "barcodes" && (
            <BarcodeGeneratorView
              products={products}
              selectedProductForLabel={productForBarcodeLabel}
              settings={settings}
            />
          )}

          {activeTab === "backup" && (
            <BackupRestoreView
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              onResetToSampleData={handleResetToSampleData}
              onClearAllData={handleClearAllDataForFreshStart}
            />
          )}

          {activeTab === "settings" && (
            <div className="p-6 max-w-3xl mx-auto space-y-6">
              <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-4">
                <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 pb-3">
                  Shop Profile & Invoice Settings
                </h2>

                <div className="grid grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-semibold mb-1">
                      Company Name
                    </label>
                    <input
                      type="text"
                      value={settings.companyName || ""}
                      onChange={(e) =>
                        handleUpdateSettings({ companyName: e.target.value })
                      }
                      placeholder="Nama perusahaan"
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      Shop Name
                    </label>
                    <input
                      type="text"
                      value={settings.shopName}
                      onChange={(e) =>
                        handleUpdateSettings({ shopName: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      Owner Name
                    </label>
                    <input
                      type="text"
                      value={settings.ownerName}
                      onChange={(e) =>
                        handleUpdateSettings({ ownerName: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      Phone Number
                    </label>
                    <input
                      type="text"
                      value={settings.phone}
                      onChange={(e) =>
                        handleUpdateSettings({ phone: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      Currency Symbol (Simbol Mata Uang)
                    </label>
                    <input
                      type="text"
                      value={settings.currencySymbol || "Rp"}
                      onChange={(e) =>
                        handleUpdateSettings({ currencySymbol: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl font-bold font-mono"
                      placeholder="e.g. Rp, $, €"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      NPWP / Tax ID
                    </label>
                    <input
                      type="text"
                      value={settings.gstNumber || ""}
                      onChange={(e) =>
                        handleUpdateSettings({ gstNumber: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="block font-semibold mb-1">
                      Shop Address
                    </label>
                    <input
                      type="text"
                      value={settings.address}
                      onChange={(e) =>
                        handleUpdateSettings({ address: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      Low Stock Limit Warning
                    </label>
                    <input
                      type="number"
                      value={settings.lowStockThreshold}
                      onChange={(e) =>
                        handleUpdateSettings({
                          lowStockThreshold: parseInt(e.target.value) || 10,
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      Default Tax / PPN (%)
                    </label>
                    <input
                      type="number"
                      value={settings.defaultTaxPercent}
                      onChange={(e) =>
                        handleUpdateSettings({
                          defaultTaxPercent: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      Merchant ID (EDC MID)
                    </label>
                    <input
                      type="text"
                      value={settings.merchantId || ""}
                      onChange={(e) =>
                        handleUpdateSettings({ merchantId: e.target.value })
                      }
                      placeholder="e.g. 02.107.429.9-073.000 / MID-12345"
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl font-mono text-sm"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">
                      Merchant Name (Nama Usaha/Toko)
                    </label>
                    <input
                      type="text"
                      value={settings.merchantName || ""}
                      onChange={(e) =>
                        handleUpdateSettings({ merchantName: e.target.value })
                      }
                      placeholder="e.g. PT Sari Coffee Indonesia"
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-sm"
                    />
                  </div>

                  <div className="col-span-2 pt-3 border-t border-slate-200 dark:border-slate-700">
                    <label className="flex items-start gap-3 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={settings.showTaxOnReceipt ?? false}
                        onChange={(e) =>
                          handleUpdateSettings({
                            showTaxOnReceipt: e.target.checked,
                          })
                        }
                        className="mt-1 w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer"
                      />
                      <div>
                        <span className="font-semibold text-sm text-slate-800 dark:text-slate-100">
                          Tampilkan Rincian PPN di Struk (Show PPN)
                        </span>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {settings.showTaxOnReceipt
                            ? "Aktif: Rincian PPN akan dimunculkan terpisah pada baris total struk pembayaran."
                            : 'Tidak Aktif (Inclusive Tax): Rincian PPN disembunyikan dan catatan "All Price are Inclusive Tax" akan dimunculkan setelah baris transaksi/EDC seperti pada gambar.'}
                        </p>
                      </div>
                    </label>
                  </div>

                  {!(settings.showTaxOnReceipt ?? false) && (
                    <div className="col-span-2 space-y-1.5 pt-1">
                      <div className="flex items-center justify-between">
                        <label className="block font-semibold text-xs text-slate-700 dark:text-slate-300">
                          Catatan Pajak Inklusif di Struk (Inclusive Tax Note)
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateSettings({
                              inclusiveTaxNote: DEFAULT_INCLUSIVE_TAX_NOTE,
                            })
                          }
                          className="text-[11px] text-emerald-600 hover:underline font-medium cursor-pointer"
                        >
                          Reset ke Default
                        </button>
                      </div>
                      <textarea
                        rows={5}
                        value={
                          settings.inclusiveTaxNote ??
                          DEFAULT_INCLUSIVE_TAX_NOTE
                        }
                        onChange={(e) =>
                          handleUpdateSettings({
                            inclusiveTaxNote: e.target.value,
                          })
                        }
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-mono leading-relaxed"
                        placeholder="All Price are Inclusive Tax&#10;PT Sari Coffee Indonesia..."
                      />
                      <p className="text-[11px] text-slate-500">
                        Catatan ini tercetak di bawah rincian pembayaran /
                        setelah row transaksi EDC jika opsi Show PPN tidak
                        dicentang.
                      </p>
                    </div>
                  )}
                </div>

                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                  <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>
                    Settings automatically saved into local SQLite database.
                  </span>
                </div>
              </div>

              {/* Dynamic UPI Payment Settings Card */}
              <UpiSettingsSection
                settings={settings}
                onUpdateSettings={handleUpdateSettings}
              />

              {/* Fresh Start Store Deployment Card */}
              <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-rose-200 dark:border-rose-900/60 shadow-xs space-y-3">
                <h3 className="text-sm font-bold text-rose-700 dark:text-rose-400 flex items-center gap-2">
                  Store Data Reset & Fresh Start
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  If you are deploying this software for a brand new shop owner,
                  click below to wipe all demo sample data (products, sales
                  history, demo customers) so they can start entering real
                  inventory from scratch.
                </p>

                {settingsToast && (
                  <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-800 dark:text-emerald-200 animate-fadeIn">
                    {settingsToast}
                  </div>
                )}

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSettingsResetModal("clear")}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
                  >
                    Wipe Demo Data & Start Fresh
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsResetModal("sample")}
                    className="px-4 py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-200 font-bold text-xs rounded-xl transition cursor-pointer"
                  >
                    Load Demo Data
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === "global_settings" && <GlobalSettingView />}

          {/* Settings Reset Confirmation Modal */}
          {settingsResetModal && (
            <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 border border-slate-200 dark:border-slate-700 shadow-2xl animate-fadeIn">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  {settingsResetModal === "clear"
                    ? "Wipe All Demo Data & Start Fresh?"
                    : "Reload Sample Grocery Dataset?"}
                </h3>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {settingsResetModal === "clear"
                    ? "Are you sure you want to wipe all demo sample data? All sample products, sales history, customers, and expenses will be cleared so you can enter your real store data from scratch."
                    : "Are you sure you want to reload the initial sample grocery dataset (Atta, Sunflower Oil, Tata Salt, etc.)?"}
                </p>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSettingsResetModal(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (settingsResetModal === "clear") {
                        handleClearAllDataForFreshStart();
                        setSettingsToast(
                          "All demo data wiped! You now have a 100% clean slate to enter real store data.",
                        );
                      } else {
                        handleResetToSampleData();
                        setSettingsToast(
                          "Sample grocery dataset loaded into local database.",
                        );
                      }
                      setSettingsResetModal(null);
                      setTimeout(() => setSettingsToast(null), 4000);
                    }}
                    className={`px-4 py-2 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer ${
                      settingsResetModal === "clear"
                        ? "bg-rose-600 hover:bg-rose-700"
                        : "bg-slate-800 hover:bg-slate-900"
                    }`}
                  >
                    {settingsResetModal === "clear"
                      ? "Yes, Wipe & Start Fresh"
                      : "Yes, Load Demo Data"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Global Search Modal */}
      {isSearchOpen && (
        <GlobalSearchModal
          settings={settings}
          onClose={() => setIsSearchOpen(false)}
          onNavigate={(tab) => setActiveTab(tab)}
        />
      )}

      {/* Terminal PIN Lock Screen */}
      {isTerminalLocked && (
        <PinLockModal
          onUnlock={() => {
            markTerminalUnlocked();
            setIsTerminalLocked(false);
          }}
        />
      )}

      {/* First Time Setup Wizard Modal */}
      <FirstTimeSetupModal
        isOpen={!settings.isSetupCompleted}
        onSave={handleUpdateSettings}
        onClearAllData={handleClearAllDataForFreshStart}
        initialSettings={settings}
      />

      {/* Invoice Modal for Thermal / A4 Print */}
      <InvoiceModal
        sale={selectedInvoiceForModal}
        settings={settings}
        isOpen={isInvoiceModalOpen}
        autoPrint={autoPrintInvoiceModal}
        onClose={() => {
          setIsInvoiceModalOpen(false);
          setAutoPrintInvoiceModal(false);
        }}
      />

      {/* Webcam Camera Barcode Reader Modal */}
      <CameraScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        onScanSuccess={(barcode) => {
          setScannedBarcode(barcode);
        }}
      />

      {/* Label Designer Modal */}
      {isLabelDesignerOpen && (
        <LabelDesignerModal
          settings={settings}
          products={products}
          onClose={() => setIsLabelDesignerOpen(false)}
        />
      )}

      {/* Floating Auto-Update Notification Toast (Bottom-Right) */}
      <UpdaterToast />
    </div>
  );
}
