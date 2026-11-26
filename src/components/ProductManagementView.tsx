import React, { useState, useMemo, useDeferredValue, useEffect } from "react";
import { Product, ShopSettings } from "../types";
import { ProductApiService } from "../services/productApi.service";
import { ErpProductSyncService } from "../services/erpProductSync.service";
import { pushCatalogProductsToErp } from "../services/productCatalogErpPush.service";
import {
  ErpDepartmentOption,
  ErpProductCategoryOption,
  FlowBMasterDataService,
} from "../services/flowBMasterData.service";
import { sqliteDB } from "../db/sqliteStorage";
import { resolveProductBarcode } from "../db/sqliteStorage";
import { productNeedsErpPush } from "../utils/productErpPush.util";
import {
  Package,
  Plus,
  Search,
  Edit3,
  Trash2,
  Barcode,
  AlertTriangle,
  Filter,
  X,
  Check,
  Calendar,
  DollarSign,
  Truck,
  Tag,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Server,
  Database,
  CheckCircle2,
  AlertCircle,
  Ban,
  ToggleLeft,
  ToggleRight,
  ShieldAlert,
  Info,
} from "lucide-react";

interface ProductManagementViewProps {
  products: Product[];
  settings: ShopSettings;
  onSaveProduct: (
    productData: Partial<Product> & {
      name: string;
      barcode: string;
      purchasePrice: number;
      sellingPrice: number;
      quantity: number;
    },
  ) => Promise<string>;
  onRetryProductErpSync: (productId: string) => Promise<string>;
  onDeleteProduct: (id: string) => void | Promise<void>;
  onOpenBarcodeGenerator: (product: Product) => void;
}

export const ProductManagementView: React.FC<ProductManagementViewProps> = ({
  products,
  settings,
  onSaveProduct,
  onRetryProductErpSync,
  onDeleteProduct,
  onOpenBarcodeGenerator,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);

  const [filterType, setFilterType] = useState<
    "all" | "available" | "sold_out" | "low" | "out" | "not_in_erp"
  >("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 50;

  // ERP Sync and Action states
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [togglingProductId, setTogglingProductId] = useState<string | null>(
    null,
  );
  const [retryingProductId, setRetryingProductId] = useState<string | null>(
    null,
  );
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    type: "success" | "error" | "info";
  } | null>(null);

  const showToast = (
    text: string,
    type: "success" | "error" | "info" = "info",
  ) => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  // Reset page when filter or search changes
  useEffect(() => {
    setCurrentPage(1);
  }, [deferredSearchQuery, filterType, selectedCategory]);

  // Modal State for Add / Edit
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  const [erpCategories, setErpCategories] = useState<
    ErpProductCategoryOption[]
  >([]);
  const [erpDepartments, setErpDepartments] = useState<ErpDepartmentOption[]>(
    [],
  );
  const [erpProductTypeName, setErpProductTypeName] = useState<string>("");
  const [loadingErpMaster, setLoadingErpMaster] = useState(false);

  const [formData, setFormData] = useState({
    name: "",
    category: "Retail",
    erpCategoryId: "",
    erpDepartmentId: "",
    barcode: "",
    purchasePrice: "",
    sellingPrice: "",
    quantity: "",
    supplierName: "",
    expiryDate: "",
    unit: "pcs",
  });

  const loadErpMasterForForm = (forceRefresh = false) => {
    setLoadingErpMaster(true);
    return FlowBMasterDataService.refreshMasterData(forceRefresh)
      .then((cache) => {
        const categories = FlowBMasterDataService.getCachedCategories();
        const departments = FlowBMasterDataService.getCachedDepartments();
        setErpCategories(categories);
        setErpDepartments(departments);
        setErpProductTypeName(
          FlowBMasterDataService.getCachedProductTypeName() || "",
        );
        setFormData((prev) => {
          const next = { ...prev };
          if (!next.erpCategoryId && categories[0]?.id) {
            next.erpCategoryId = categories[0].id;
            next.category = categories[0].name;
          }
          if (!next.erpDepartmentId && departments.length === 1) {
            next.erpDepartmentId = departments[0].id;
          }
          return next;
        });
        return categories;
      })
      .catch(() => {
        setErpCategories(FlowBMasterDataService.getCachedCategories());
        setErpDepartments(FlowBMasterDataService.getCachedDepartments());
        return [];
      })
      .finally(() => {
        setLoadingErpMaster(false);
      });
  };

  useEffect(() => {
    if (!isModalOpen) return;
    let cancelled = false;
    const cachedCats = FlowBMasterDataService.getCachedCategories();
    void loadErpMasterForForm(cachedCats.length === 0).then((categories) => {
      if (cancelled) return;
      if (categories.length === 0 && navigator.onLine) {
        void loadErpMasterForForm(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isModalOpen]);

  const currency = settings.currencySymbol || "Rp";

  const categories = useMemo(
    () => ["All", ...Array.from(new Set(products.map((p) => p.category)))],
    [products],
  );

  const notInErpCount = useMemo(
    () => products.filter((p) => productNeedsErpPush(p)).length,
    [products],
  );

  // Handle Sync from ERP Cloud (GET /products/all-type?outlet_id=&sales_channel=retail)
  const handleExportCatalogJson = () => {
    const blob = new Blob([JSON.stringify(sqliteDB.getProducts(), null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `en-retail-pos-products-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Export katalog lokal (JSON) diunduh.", "success");
  };

  const handleSyncFromErp = async () => {
    setIsSyncing(true);
    try {
      const res = await ProductApiService.fetchRetailProducts();
      setIsOnline(!res.isOffline);
      if (res.isOffline) {
        showToast(
          "Koneksi ERP terputus. Menggunakan katalog lokal SQLite.",
          "error",
        );
      } else {
        const flush = await ErpProductSyncService.flushOutbox(
          (id) => sqliteDB.getProductById(id),
          (id, patch) => sqliteDB.updateProductSyncMeta(id, patch),
          () => sqliteDB.getProducts(),
        );
        const catalogPush = await pushCatalogProductsToErp(
          sqliteDB.getProducts(),
          (id, patch) => sqliteDB.updateProductSyncMeta(id, patch),
        );
        const extraParts: string[] = [];
        if (flush.processed > 0) extraParts.push(`${flush.processed} Flow B`);
        if (catalogPush.pushed > 0)
          extraParts.push(`${catalogPush.pushed} harga/stok ke ERP`);
        const extra =
          extraParts.length > 0 ? ` · Push: ${extraParts.join(", ")}` : "";
        showToast(
          `Sinkronisasi berhasil! ${res.count} produk retail dimuat dari ERP Cloud.${extra}`,
          "success",
        );
      }
    } catch (err: any) {
      showToast(
        `Gagal sinkronisasi ERP: ${err?.message || "Koneksi bermasalah"}`,
        "error",
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRetryErpPush = async (product: Product) => {
    setRetryingProductId(product.id);
    try {
      const message = await onRetryProductErpSync(product.id);
      const lower = message.toLowerCase();
      showToast(
        message,
        lower.includes("gagal") || lower.includes("belum")
          ? "error"
          : "success",
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Gagal push ke ERP.";
      showToast(msg, "error");
    } finally {
      setRetryingProductId(null);
    }
  };

  const handleToggleSoldOut = async (product: Product) => {
    const nextStatus = !product.isSoldOut;
    setTogglingProductId(product.id);

    try {
      const res = await ProductApiService.toggleSoldOut(product.id, nextStatus);
      showToast(res.message, res.success ? "success" : "error");
    } catch (err: any) {
      showToast(`Gagal mengubah status: ${err?.message || "Error"}`, "error");
    } finally {
      setTogglingProductId(null);
    }
  };

  const handleOpenAddModal = () => {
    setEditingProduct(null);
    setFormData({
      name: "",
      category: "Retail",
      erpCategoryId: "",
      erpDepartmentId: "",
      barcode: `${Math.floor(8900000000000 + Math.random() * 90000000000)}`,
      purchasePrice: "",
      sellingPrice: "",
      quantity: "",
      supplierName: "",
      expiryDate: "",
      unit: "pcs",
    });
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (product: Product) => {
    setEditingProduct(product);
    setFormData({
      name: product.name,
      category: product.category,
      erpCategoryId: product.erpCategoryId || "",
      erpDepartmentId: product.erpDepartmentId || "",
      barcode: product.barcode,
      purchasePrice: product.purchasePrice.toString(),
      sellingPrice: product.sellingPrice.toString(),
      quantity: product.quantity.toString(),
      supplierName: product.supplierName || "",
      expiryDate: product.expiryDate || "",
      unit: product.unit || "pcs",
    });
    setIsModalOpen(true);
  };

  const handleGenerateBarcode = () => {
    const randomBarcode = `${Math.floor(8900000000000 + Math.random() * 90000000000)}`;
    setFormData((prev) => ({ ...prev, barcode: randomBarcode }));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = formData.name.trim();
    if (
      !trimmedName ||
      !formData.barcode?.trim() ||
      !formData.purchasePrice ||
      !formData.sellingPrice ||
      !formData.quantity
    ) {
      alert("Mohon lengkapi seluruh field wajib produk.");
      return;
    }
    if (erpCategories.length > 0 && !formData.erpCategoryId) {
      alert("Pilih kategori produk (master).");
      return;
    }
    if (navigator.onLine && !editingProduct) {
      if (erpDepartments.length > 0 && !formData.erpDepartmentId) {
        alert("Pilih department — wajib untuk mendaftarkan produk baru.");
        return;
      }
      if (formData.erpDepartmentId) {
        FlowBMasterDataService.setLastDepartmentId(formData.erpDepartmentId);
      }
      let issues = await FlowBMasterDataService.diagnoseFlowB({
        erpCategoryId: formData.erpCategoryId,
        erpDepartmentId: formData.erpDepartmentId,
      });
      if (issues.some((i) => i.includes("Kategori produk"))) {
        await loadErpMasterForForm(true);
        const autoCat =
          formData.erpCategoryId ||
          FlowBMasterDataService.getCachedCategories()[0]?.id ||
          "";
        issues = await FlowBMasterDataService.diagnoseFlowB({
          erpCategoryId: autoCat,
          erpDepartmentId: formData.erpDepartmentId,
        });
        if (issues.length === 0 && autoCat && !formData.erpCategoryId) {
          setFormData((prev) => ({
            ...prev,
            erpCategoryId: autoCat,
            category:
              FlowBMasterDataService.getCachedCategories().find(
                (c) => c.id === autoCat,
              )?.name || prev.category,
          }));
        }
      }
      if (issues.length > 0) {
        alert(`Data master produk belum lengkap:\n\n• ${issues.join("\n• ")}`);
        return;
      }
    }

    const barcodeNorm = formData.barcode.trim().toUpperCase();
    const duplicate = sqliteDB.findProductByBarcode(
      barcodeNorm,
      editingProduct?.id,
    );
    if (duplicate) {
      alert(
        `Barcode "${barcodeNorm}" sudah dipakai produk "${duplicate.name}".\n\nSatu barcode hanya untuk satu produk agar scan POS tidak ambigu.`,
      );
      return;
    }

    const categoryLabel =
      erpCategories.find((c) => c.id === formData.erpCategoryId)?.name ||
      formData.category ||
      "Retail";

    setIsSavingProduct(true);
    try {
      const message = await onSaveProduct({
        id: editingProduct ? editingProduct.id : undefined,
        name: trimmedName,
        category: categoryLabel,
        erpCategoryId: formData.erpCategoryId || undefined,
        erpDepartmentId: formData.erpDepartmentId || undefined,
        barcode: formData.barcode.trim(),
        purchasePrice: parseFloat(formData.purchasePrice),
        sellingPrice: parseFloat(formData.sellingPrice),
        quantity: parseInt(formData.quantity, 10),
        supplierName: formData.supplierName,
        expiryDate: formData.expiryDate || undefined,
        unit: formData.unit,
      });
      setIsModalOpen(false);
      const lower = message.toLowerCase();
      const isError =
        lower.includes("gagal") ||
        lower.includes("belum siap") ||
        lower.includes("belum dikonfigurasi");
      showToast(message, isError ? "error" : "success");
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Gagal menyimpan produk.";
      showToast(msg, "error");
    } finally {
      setIsSavingProduct(false);
    }
  };

  // Filtered list with multi-token search, case-insensitivity, and memoization
  const filteredProducts = useMemo(() => {
    const rawQuery = deferredSearchQuery.trim().toLowerCase();
    const queryTokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
    const lowStockThreshold = settings.lowStockThreshold || 10;

    return products.filter((p) => {
      // 1. Category Filter
      if (selectedCategory !== "All" && p.category !== selectedCategory) {
        return false;
      }

      // 2. Status & Stock Filter
      if (filterType === "available") {
        if (p.isSoldOut || p.quantity <= 0) return false;
      } else if (filterType === "sold_out") {
        if (!p.isSoldOut) return false;
      } else if (filterType === "low") {
        const threshold = p.minStockLevel || lowStockThreshold;
        if (p.quantity <= 0 || p.quantity > threshold) return false;
      } else if (filterType === "out") {
        if (p.quantity > 0) return false;
      } else if (filterType === "not_in_erp") {
        if (!productNeedsErpPush(p)) return false;
      }

      // 3. Search Query Filter (Tokens match across name, barcode, id, category, supplier, sku)
      if (queryTokens.length === 0) return true;

      const resolvedBarcode = resolveProductBarcode(p);
      const searchableTerms: string[] = [
        p.name || "",
        p.barcode || "",
        resolvedBarcode,
        p.id || "",
        p.sku || "",
        p.category || "",
        p.supplierName || "",
        p.shelfLocation || "",
        p.unit || "",
      ];

      if (p.variants && p.variants.length > 0) {
        for (const v of p.variants) {
          if (v.name) searchableTerms.push(v.name);
          if (v.barcode) searchableTerms.push(v.barcode);
        }
      }

      const combinedText = searchableTerms.join(" ").toLowerCase();
      return queryTokens.every((token) => combinedText.includes(token));
    });
  }, [
    products,
    deferredSearchQuery,
    selectedCategory,
    filterType,
    settings.lowStockThreshold,
  ]);

  // Paginated slice for fast, non-laggy DOM rendering
  const totalPages = Math.ceil(filteredProducts.length / itemsPerPage) || 1;
  const paginatedProducts = useMemo(() => {
    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const start = (safePage - 1) * itemsPerPage;
    return filteredProducts.slice(start, start + itemsPerPage);
  }, [filteredProducts, currentPage, itemsPerPage, totalPages]);

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl shadow-lg border flex items-center gap-2 text-xs font-semibold animate-in fade-in slide-in-from-top-4 ${
            toastMessage.type === "success"
              ? "bg-emerald-50 border-emerald-300 text-emerald-800 dark:bg-emerald-950 dark:border-emerald-700 dark:text-emerald-200"
              : toastMessage.type === "error"
                ? "bg-rose-50 border-rose-300 text-rose-800 dark:bg-rose-950 dark:border-rose-700 dark:text-rose-200"
                : "bg-sky-50 border-sky-300 text-sky-800 dark:bg-sky-950 dark:border-sky-700 dark:text-sky-200"
          }`}
        >
          {toastMessage.type === "success" && (
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          )}
          {toastMessage.type === "error" && (
            <AlertCircle className="w-4 h-4 text-rose-600" />
          )}
          {toastMessage.type === "info" && (
            <Info className="w-4 h-4 text-sky-600" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Package className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              Katalog Produk & Ketersediaan (
              {filteredProducts.length !== products.length
                ? `${filteredProducts.length} dari ${products.length}`
                : products.length}{" "}
              SKUs)
            </h2>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 ${
                isOnline
                  ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700"
                  : "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-700"
              }`}
            >
              {isOnline ? (
                <Server className="w-3 h-3" />
              ) : (
                <Database className="w-3 h-3" />
              )}
              {isOnline ? "ERP Online" : "Offline Cache"}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Pantau stok retail, cetak barcode label, dan tandai status
            ketersediaan (Sold Out) langsung ke ERP Cloud.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {/* Sync Button */}
          <button
            type="button"
            onClick={handleExportCatalogJson}
            className="px-3 py-2.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold text-xs border border-slate-200 dark:border-slate-600 transition"
            title="Unduh snapshot katalog lokal untuk reconcile DB staging"
          >
            Export JSON
          </button>

          <button
            onClick={handleSyncFromErp}
            disabled={isSyncing}
            className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-semibold text-xs flex items-center gap-2 border border-slate-200 dark:border-slate-600 transition"
            title="Tarik katalog produk retail terbaru dari ERP Cloud (GET /products/all-type)"
          >
            <RefreshCw
              className={`w-4 h-4 ${isSyncing ? "animate-spin text-emerald-600" : "text-slate-500"}`}
            />
            <span>
              {isSyncing ? "Sinkronisasi ERP..." : "Sync Katalog ERP"}
            </span>
          </button>

          {/* Add Product Button */}
          <button
            onClick={handleOpenAddModal}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs flex items-center gap-2 shadow-md hover:shadow-emerald-500/20 transition"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Produk</span>
          </button>
        </div>
      </div>

      {/* Info Banner: Master Edit di ERP Backoffice */}
      <div className="p-4 bg-sky-50 dark:bg-sky-950/40 rounded-2xl border border-sky-200 dark:border-sky-800/80 flex items-start gap-3 text-xs text-sky-900 dark:text-sky-200">
        <Info className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-bold flex items-center gap-1.5">
            <span>
              Katalog Master Produk Terpusat di ERP Cloud (`/products`)
            </span>
          </div>
          <p className="text-[11px] text-sky-800 dark:text-sky-300 leading-relaxed">
            Data master produk (SKU, nama resmi, harga dasar, formula akuntansi)
            dikelola secara terpusat oleh Admin Backoffice ERP. Terminal POS
            retail membaca katalog resmi (`GET /products/all-type`), menandai{" "}
            <strong>Sold Out</strong> ke ERP, dan saat Anda ubah{" "}
            <strong>harga jual, HPP, stok, nama, atau barcode</strong> lalu
            simpan, POS mengirim <strong>PUT /products/:id</strong> ke API ERP
            (environment <code>VITE_API_URL</code>). Penerimaan besar tetap
            lewat <strong>Stok Masuk / GR</strong>.
          </p>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row items-center gap-3 justify-between">
          {/* Search Input */}
          <div className="relative w-full md:w-96">
            <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="Cari nama barang, barcode, SKU, atau kategori..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-9 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs focus:ring-2 focus:ring-emerald-500 outline-none font-medium"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
                title="Clear Search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Quick Filter Buttons */}
          <div className="flex items-center gap-2 w-full md:w-auto overflow-x-auto">
            <button
              onClick={() => setFilterType("all")}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition ${
                filterType === "all"
                  ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                  : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
              }`}
            >
              Semua ({products.length})
            </button>

            <button
              onClick={() => setFilterType("available")}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition ${
                filterType === "available"
                  ? "bg-emerald-600 text-white"
                  : "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
              }`}
            >
              Tersedia (
              {products.filter((p) => !p.isSoldOut && p.quantity > 0).length})
            </button>

            <button
              onClick={() => setFilterType("sold_out")}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition ${
                filterType === "sold_out"
                  ? "bg-rose-600 text-white"
                  : "bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800"
              }`}
            >
              Sold Out ({products.filter((p) => p.isSoldOut).length})
            </button>

            <button
              onClick={() => setFilterType("low")}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition ${
                filterType === "low"
                  ? "bg-amber-600 text-white"
                  : "bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
              }`}
            >
              Stok Menipis
            </button>

            <button
              onClick={() => setFilterType("out")}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition ${
                filterType === "out"
                  ? "bg-red-600 text-white"
                  : "bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800"
              }`}
            >
              Stok Kosong
            </button>

            <button
              type="button"
              onClick={() => setFilterType("not_in_erp")}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition shrink-0 flex items-center gap-1 ${
                filterType === "not_in_erp"
                  ? "bg-amber-600 text-white"
                  : "bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
              }`}
              title="Produk lokal (PRD-) yang belum terdaftar atau gagal sync ke ERP"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              Belum di ERP ({notInErpCount})
            </button>
          </div>
        </div>

        {/* Category Filter */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-slate-100 dark:border-slate-700/60 scrollbar-none">
          <span className="text-xs text-slate-400 dark:text-slate-500 font-semibold uppercase mr-1">
            Kategori:
          </span>
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                selectedCategory === cat
                  ? "bg-emerald-600 text-white font-semibold"
                  : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Inventory Table */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                <th className="p-3.5">Barcode / SKU</th>
                <th className="p-3.5">Nama Produk</th>
                <th className="p-3.5">Kategori</th>
                <th className="p-3.5 text-right">Harga Pokok</th>
                <th className="p-3.5 text-right">Harga Jual</th>
                <th className="p-3.5 text-right">Margin %</th>
                <th className="p-3.5 text-center">Stok Fisik</th>
                <th className="p-3.5 text-center">Status / Sold Out (ERP)</th>
                <th className="p-3.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-xs">
              {paginatedProducts.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="text-center py-12 text-slate-400 dark:text-slate-500"
                  >
                    Tidak ada produk yang cocok dengan pencarian / filter.
                  </td>
                </tr>
              ) : (
                paginatedProducts.map((p) => {
                  const marginPercent =
                    p.sellingPrice > 0
                      ? Math.round(
                          ((p.sellingPrice - p.purchasePrice) /
                            p.sellingPrice) *
                            100,
                        )
                      : 0;
                  const isLow =
                    p.quantity <=
                    (p.minStockLevel || settings.lowStockThreshold);
                  const isOut = p.quantity <= 0;
                  const isToggling = togglingProductId === p.id;
                  const displayBarcode = resolveProductBarcode(p);

                  return (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                    >
                      <td className="p-3.5">
                        <div className="font-mono font-bold text-slate-800 dark:text-slate-100 text-xs flex items-center gap-1.5">
                          <Barcode className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>{displayBarcode}</span>
                        </div>
                        {p.sku && p.sku !== displayBarcode && (
                          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                            SKU: {p.sku}
                          </div>
                        )}
                        <div
                          className="text-[9px] font-mono text-slate-400/60 truncate max-w-[140px] mt-0.5"
                          title={p.erpProductId || p.id}
                        >
                          ID: {p.id}
                        </div>
                        {productNeedsErpPush(p) && (
                          <div
                            className="text-[9px] font-bold text-amber-700 dark:text-amber-300 mt-1 flex items-center gap-0.5"
                            title={p.syncError || "Belum terdaftar di ERP"}
                          >
                            <AlertCircle className="w-3 h-3 shrink-0" />
                            Belum di ERP
                          </div>
                        )}
                      </td>

                      <td className="p-3.5 font-semibold text-slate-800 dark:text-slate-100 max-w-xs">
                        <div className="flex items-center gap-1.5">
                          <span>{p.name}</span>
                          {p.isSoldOut && (
                            <span className="px-1.5 py-0.2 bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 text-[9px] font-bold rounded">
                              SOLD OUT
                            </span>
                          )}
                        </div>
                        {p.expiryDate && (
                          <div className="text-[10px] text-amber-600 dark:text-amber-400 font-normal mt-0.5">
                            Exp: {p.expiryDate}
                          </div>
                        )}
                      </td>

                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-medium text-[11px]">
                          {p.category}
                        </span>
                      </td>

                      <td className="p-3.5 text-right font-mono text-slate-600 dark:text-slate-400">
                        {currency}{" "}
                        {Number(p.purchasePrice || 0).toLocaleString("id-ID")}
                      </td>

                      <td className="p-3.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                        {currency}{" "}
                        {Number(p.sellingPrice || 0).toLocaleString("id-ID")}
                      </td>

                      <td className="p-3.5 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        +{marginPercent}%
                      </td>

                      <td className="p-3.5 text-center">
                        <span
                          className={`px-2.5 py-1 rounded-full font-mono font-bold text-xs ${
                            isOut
                              ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                              : isLow
                                ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                          }`}
                        >
                          {p.quantity} {p.unit || "pcs"}
                        </span>
                      </td>

                      {/* Status / Sold Out Toggle (PATCH /products/:id/sold-out) */}
                      <td className="p-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleSoldOut(p)}
                          disabled={isToggling}
                          className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition flex items-center justify-center gap-1.5 mx-auto border ${
                            p.isSoldOut
                              ? "bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800"
                              : "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800"
                          }`}
                          title="Klik untuk mengubah status Sold Out di ERP"
                        >
                          {isToggling ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : p.isSoldOut ? (
                            <Ban className="w-3.5 h-3.5 text-rose-600" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          )}
                          <span>{p.isSoldOut ? "Sold Out" : "Tersedia"}</span>
                        </button>
                      </td>

                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => onOpenBarcodeGenerator(p)}
                            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg transition"
                            title="Cetak Barcode Label"
                          >
                            <Barcode className="w-4 h-4" />
                          </button>

                          {productNeedsErpPush(p) && (
                            <button
                              type="button"
                              onClick={() => handleRetryErpPush(p)}
                              disabled={retryingProductId === p.id}
                              className="p-1.5 hover:bg-sky-50 dark:hover:bg-sky-950 text-sky-700 dark:text-sky-300 rounded-lg transition"
                              title="Push produk ke ERP (POST /products)"
                            >
                              {retryingProductId === p.id ? (
                                <RefreshCw className="w-4 h-4 animate-spin" />
                              ) : (
                                <Server className="w-4 h-4" />
                              )}
                            </button>
                          )}

                          <button
                            onClick={() => handleOpenEditModal(p)}
                            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg transition"
                            title="Edit / Lihat Rincian Produk"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => {
                              if (
                                confirm(
                                  `Hapus produk "${p.name}" dari katalog lokal POS?`,
                                )
                              ) {
                                void Promise.resolve(onDeleteProduct(p.id));
                              }
                            }}
                            className="p-1.5 hover:bg-rose-50 dark:hover:bg-rose-950 text-rose-600 rounded-lg transition cursor-pointer"
                            title="Hapus Produk Lokal"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination Controls */}
      {filteredProducts.length > itemsPerPage && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Menampilkan{" "}
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {(currentPage - 1) * itemsPerPage + 1}
            </span>{" "}
            -{" "}
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {Math.min(currentPage * itemsPerPage, filteredProducts.length)}
            </span>{" "}
            dari{" "}
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {filteredProducts.length}
            </span>{" "}
            produk
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Halaman Sebelumnya"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-semibold px-2 text-slate-700 dark:text-slate-300">
              Halaman {currentPage} dari {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Halaman Berikutnya"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in duration-150 my-auto">
            <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
                {editingProduct
                  ? "Rincian & Edit Produk Lokal"
                  : "Tambah Produk Baru ke Inventory Lokal"}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 mx-5 mt-4 bg-amber-50 dark:bg-amber-950/40 rounded-xl border border-amber-200 dark:border-amber-800/80 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>Catatan:</strong> SKU master resmi sebaiknya ditambah
                lewat Admin Backoffice. Dari POS, produk disimpan lokal lalu
                disinkronkan ke server pusat.
              </div>
            </div>

            <form
              onSubmit={handleFormSubmit}
              className="p-5 space-y-4 max-h-[75vh] overflow-y-auto"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nama Produk *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Kaos Hitam L"
                  value={formData.name}
                  onChange={(e) =>
                    setFormData({ ...formData, name: e.target.value })
                  }
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Satuan (Unit Type)
                </label>
                <select
                  value={formData.unit}
                  onChange={(e) =>
                    setFormData({ ...formData, unit: e.target.value })
                  }
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs outline-none"
                >
                  <option value="pcs">Pieces (pcs)</option>
                  <option value="packet">Packet</option>
                  <option value="box">Box / Carton</option>
                  <option value="kg">Kilogram (kg)</option>
                  <option value="set">Set / Pasang</option>
                </select>
              </div>

              <div className="rounded-xl border border-sky-200 dark:border-sky-800/80 bg-sky-50/80 dark:bg-sky-950/30 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-sky-900 dark:text-sky-100 flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5" /> Master produk
                  </span>
                  {loadingErpMaster && (
                    <span className="text-[10px] text-sky-700 dark:text-sky-300">
                      Memuat…
                    </span>
                  )}
                </div>
                {erpProductTypeName ? (
                  <p className="text-[10px] text-sky-800 dark:text-sky-200">
                    Product type ERP: <strong>{erpProductTypeName}</strong>{" "}
                    (otomatis dari{" "}
                    <span className="font-mono">GET /product-types</span>)
                  </p>
                ) : null}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-2">
                    <span>
                      Kategori retail (SakuPOS - Retail){" "}
                      {erpCategories.length > 0 ? "*" : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadErpMasterForForm(true)}
                      disabled={loadingErpMaster}
                      className="text-[10px] font-bold text-sky-700 dark:text-sky-300 hover:underline disabled:opacity-50"
                    >
                      Muat ulang
                    </button>
                  </label>
                  {erpCategories.length > 0 ? (
                    <select
                      required
                      value={formData.erpCategoryId}
                      onChange={(e) => {
                        const id = e.target.value;
                        const picked = erpCategories.find((c) => c.id === id);
                        setFormData({
                          ...formData,
                          erpCategoryId: id,
                          category: picked?.name || formData.category,
                        });
                      }}
                      className="w-full px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      <option value="">— Pilih kategori —</option>
                      {erpCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[10px] text-slate-600 dark:text-slate-400">
                      Kategori diambil dari master produk. Pastikan login +
                      online, lalu klik{" "}
                      <strong>Muat ulang</strong>.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  {erpDepartments.length > 0 ? (
                    <select
                      value={formData.erpDepartmentId}
                      onChange={(e) => {
                        const id = e.target.value;
                        if (id) FlowBMasterDataService.setLastDepartmentId(id);
                        setFormData({ ...formData, erpDepartmentId: id });
                      }}
                      className="w-full px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      <option value="">— Otomatis / terakhir dipakai —</option>
                      {erpDepartments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[10px] text-amber-800 dark:text-amber-200 flex items-start gap-1">
                      <Info className="w-3 h-3 shrink-0 mt-0.5" />
                      Belum ada department untuk company ini — sinkron produk
                      tetap <strong>pending</strong> sampai department tersedia
                      atau env{" "}
                      <code className="text-[9px]">
                        VITE_FLOW_B_DEPARTMENT_ID
                      </code>{" "}
                      diisi.
                    </p>
                  )}
                </div>
              </div>

              {/* Barcode Field with Auto Generator */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
                  <span>Nomor Barcode / SKU *</span>
                  <button
                    type="button"
                    onClick={handleGenerateBarcode}
                    className="text-emerald-600 hover:underline font-semibold text-[11px] flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" /> Auto Generate
                  </button>
                </label>
                <input
                  type="text"
                  required
                  placeholder="Scan USB barcode atau buat otomatis"
                  value={formData.barcode}
                  onChange={(e) =>
                    setFormData({ ...formData, barcode: e.target.value })
                  }
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-mono outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Harga Pokok ({currency}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    placeholder="100000"
                    value={formData.purchasePrice}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        purchasePrice: e.target.value,
                      })
                    }
                    className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-mono outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Harga Jual ({currency}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    placeholder="150000"
                    value={formData.sellingPrice}
                    onChange={(e) =>
                      setFormData({ ...formData, sellingPrice: e.target.value })
                    }
                    className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-mono font-bold outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Stok Fisik *
                  </label>
                  <input
                    type="number"
                    required
                    placeholder="50"
                    value={formData.quantity}
                    onChange={(e) =>
                      setFormData({ ...formData, quantity: e.target.value })
                    }
                    className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-mono outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Supplier / Vendor
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. PT. Contoh Supplier"
                    value={formData.supplierName}
                    onChange={(e) =>
                      setFormData({ ...formData, supplierName: e.target.value })
                    }
                    className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tanggal Kadaluarsa (Opsional)
                  </label>
                  <input
                    type="date"
                    value={formData.expiryDate}
                    onChange={(e) =>
                      setFormData({ ...formData, expiryDate: e.target.value })
                    }
                    className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSavingProduct}
                  className="px-4 py-2 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium text-xs rounded-xl disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingProduct}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-md transition disabled:opacity-60 flex items-center gap-2 min-w-[120px] justify-center"
                >
                  {isSavingProduct ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Menyimpan…
                    </>
                  ) : (
                    "Simpan Produk"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
