import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useDeferredValue,
  useCallback,
} from "react";
import { flushSync } from "react-dom";
import { DEFAULT_CUSTOMER_NAME } from "../constants/customer";
import { Product, CartItem, ShopSettings, Sale } from "../types";
import { CheckoutProcessingOverlay } from "./CheckoutProcessingOverlay";
import { UPIPaymentModal } from "./UPIPaymentModal";
import { WristbandPaymentModal } from "./WristbandPaymentModal";
import { EdcPaymentModal } from "./EdcPaymentModal";
import type { EdcProcessPaymentResult } from "../services/edcService";
import type { EdcConfiguration, EdcPaymentType } from "../types/edc-config";
import { UPIPaymentService } from "../services/paymentService";
import { sqliteDB } from "../db/sqliteStorage";
import { playPosSuccessBeep, playPosErrorBeep } from "../utils/sound";
import {
  convertRupiahToCoins,
  formatCoins,
  isStoreCoinProduct,
} from "../utils/storeCoin.util";
import { resolveStoreCoinPaymentMethodId } from "../services/storeCoinApi.service";
import {
  PosBillingApiService,
  ErpPaymentMethod,
  ErpProductTypeGroup,
  PaymentMethodsSource,
  isUuid,
} from "../services/posBillingApi.service";
import { getStoredErpBearerToken } from "../services/erpHttpClient";
import { OutletApiService } from "../services/outletApi.service";
import { ShiftApiService } from "../services/shiftApi.service";
import { getOrCreatePaymentIdempotencyKey } from "../utils/checkoutIdempotency";
import {
  pickMatchingPaymentMethod,
  resolveErpPaymentMethodId,
  resolveErpPaymentMethodMode,
  isManualEdcPaymentMethod,
  sortErpPaymentMethods,
} from "../utils/erpPaymentMethod.util";
import {
  isProductCheckoutReadyResolved,
  resolveCheckoutProductIdResolved,
} from "../utils/resolveCheckoutProductId";
import { scheduleBatchFetchErpStockSums } from "../services/productErpStock.service";
import {
  formatCurrencyId,
  formatNumberId,
  parseRupiahInput,
  sanitizePhoneInput,
} from "../utils/formatNumberId";
import { EdcService } from "../services/edcService";
import {
  computeInclusiveTaxTotals,
  resolveCartLineDppFromProduct,
  resolveCartTaxPercent,
  resolveProductDisplayFinalPrice,
  resolveEffectiveRetailTaxPercent,
  sumCartFinalInclTax,
} from "../utils/productPricing.util";
import { appLogger } from "../libs/appLogger";
import { schedulePosSaleErpSync } from "../services/posSaleErpSync.service";

const LOG_BILLING = "POSBillingView";
import {
  PromotionApiService,
  Promotion,
} from "../services/promotionApi.service";
import {
  Barcode,
  Search,
  Plus,
  Minus,
  Trash2,
  Camera,
  Printer,
  User,
  Phone,
  CreditCard,
  Banknote,
  Coins,
  QrCode,
  CheckCircle,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  AlertCircle,
  Info,
  Zap,
  Activity,
  Keyboard,
  Nfc,
  Wallet,
  X,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Layers,
  Tag,
  Gift,
  Percent,
  Loader2,
  Bookmark,
  Clock,
} from "lucide-react";
interface POSBillingViewProps {
  products: Product[];
  settings: ShopSettings;
  onRecordSale: (
    cartItems: CartItem[],
    customerName: string,
    customerPhone: string,
    paymentMode: "Cash" | "QRIS" | "Card" | "Credit" | "Wristband" | "UPI",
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
    },
  ) => Sale;
  onOpenCameraScanner: () => void;
  scannedBarcode: string | null;
  onClearScannedBarcode: () => void;
}

export const POSBillingView: React.FC<POSBillingViewProps> = ({
  products,
  settings,
  onRecordSale,
  onOpenCameraScanner,
  scannedBarcode,
  onClearScannedBarcode,
}) => {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [existingErpTrxCode, setExistingErpTrxCode] = useState<
    string | undefined
  >(undefined);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [paymentMode, setPaymentMode] = useState<
    "Cash" | "QRIS" | "Card" | "Credit" | "Wristband"
  >("QRIS");

  const [discountInput, setDiscountInput] = useState<number>(0);
  const [taxPercentInput, setTaxPercentInput] = useState<number>(
    typeof settings.defaultTaxPercent === "number" &&
      settings.defaultTaxPercent > 0
      ? settings.defaultTaxPercent
      : 11,
  );
  const [receivedAmountInput, setReceivedAmountInput] = useState<string>("");
  const [isUpiModalOpen, setIsUpiModalOpen] = useState<boolean>(false);
  const [isWristbandModalOpen, setIsWristbandModalOpen] =
    useState<boolean>(false);
  const [isEdcModalOpen, setIsEdcModalOpen] = useState<boolean>(false);
  const [edcPaymentType, setEdcPaymentType] = useState<EdcPaymentType>("QRIS");
  const [draftInvoiceNumber, setDraftInvoiceNumber] = useState<string>("");
  const [manualEdcRefCode, setManualEdcRefCode] = useState<string>("");
  const [isPricingExpanded, setIsPricingExpanded] = useState<boolean>(false);

  // ERP Promotions State (GET /promotions?outlet_id=...)
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [selectedPromo, setSelectedPromo] = useState<Promotion | null>(null);
  const [isPromoModalOpen, setIsPromoModalOpen] = useState<boolean>(false);
  const [promoCodeInput, setPromoCodeInput] = useState<string>("");
  const [promoCodeError, setPromoCodeError] = useState<string | null>(null);
  const [isLoadingPromos, setIsLoadingPromos] = useState<boolean>(false);

  // Live ERP Catalog & Payment Methods State (prioritaskan produk UUID resmi ERP)
  const [localProducts, setLocalProducts] = useState<Product[]>(() => {
    const validErp = (products || []).filter((p) => isUuid(p.id));
    return validErp.length > 0 ? validErp : products || [];
  });
  const [erpPaymentMethods, setErpPaymentMethods] = useState<
    ErpPaymentMethod[]
  >(() => {
    return sortErpPaymentMethods(
      PosBillingApiService.getDefaultPaymentMethods(),
    );
  });
  const [paymentMethodsSource, setPaymentMethodsSource] =
    useState<PaymentMethodsSource>("local_builtin");
  const [selectedPaymentMethod, setSelectedPaymentMethod] =
    useState<ErpPaymentMethod | null>(() => {
      const defaults = sortErpPaymentMethods(
        PosBillingApiService.getDefaultPaymentMethods(),
      );
      return (
        defaults.find((m) => resolveErpPaymentMethodMode(m) === "QRIS") ||
        defaults[0] ||
        null
      );
    });
  const [isLoadingPaymentMethods, setIsLoadingPaymentMethods] =
    useState<boolean>(false);
  const [isLoadingKatalog, setIsLoadingKatalog] = useState<boolean>(false);
  const [checkoutProcessingMessage, setCheckoutProcessingMessage] = useState<
    string | null
  >(null);
  const isCheckoutProcessing = checkoutProcessingMessage !== null;
  const checkoutBusyRef = useRef(false);
  const handleCheckoutRef = useRef<() => Promise<void>>(async () => undefined);
  const paymentModeRef = useRef(paymentMode);
  paymentModeRef.current = paymentMode;

  const beginCheckoutUi = useCallback((message: string) => {
    checkoutBusyRef.current = true;
    flushSync(() => {
      setCheckoutProcessingMessage(message);
    });
  }, []);

  const endCheckoutUi = useCallback(() => {
    checkoutBusyRef.current = false;
    setCheckoutProcessingMessage(null);
  }, []);

  const localProductsRef = useRef(products);
  localProductsRef.current = localProducts;

  // Gabung katalog ERP + produk lokal baru (PRD-*) agar bisa dicari di grid
  useEffect(() => {
    if (!products?.length) return;
    setLocalProducts((prev) => {
      // ERP (prev, hasil loadRetailCatalog) harus menang atas cache SQLite (products)
      // untuk produk yang sama — SQLite hanya menambah produk lokal (PRD-*) yang belum
      // ada di prev. Urutan terbalik akan membuat harga fresh dari ERP ketimpa cache basi.
      const map = new Map<string, Product>();
      for (const p of products) map.set(p.id, p);
      for (const p of prev) map.set(p.id, p);
      const next = Array.from(map.values());
      if (
        prev.length === next.length &&
        prev.every((p, index) => p.id === next[index]?.id)
      ) {
        return prev;
      }
      return next;
    });
  }, [products]);

  const billingCatalog = useMemo(() => {
    // localProducts (ERP) menang atas products (cache SQLite) untuk id yang sama.
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    for (const p of localProducts) map.set(p.id, p);
    return Array.from(map.values());
  }, [localProducts, products]);

  const resolvePaymentMode = resolveErpPaymentMethodMode;
  const isManualEdcSelected = isManualEdcPaymentMethod(selectedPaymentMethod);

  const handleSelectPaymentMethod = useCallback((method: ErpPaymentMethod) => {
    const mode = resolveErpPaymentMethodMode(method);
    flushSync(() => {
      setSelectedPaymentMethod(method);
      if (!isManualEdcPaymentMethod(method)) {
        setManualEdcRefCode("");
      }
      setPaymentMode(mode as "Cash" | "QRIS" | "Card" | "Credit" | "Wristband");
      if (mode === "Wristband") {
        setTaxPercentInput(0);
      }
      if (mode === "Card") {
        setEdcPaymentType("DEBIT");
      } else if (mode === "Credit") {
        setEdcPaymentType("CREDIT");
      } else if (mode === "QRIS" || (mode as string) === "UPI") {
        setEdcPaymentType("QRIS");
      }
    });
  }, []);

  const applyPaymentMethodsResult = useCallback(
    (methods: ErpPaymentMethod[], source: PaymentMethodsSource) => {
      const sorted = sortErpPaymentMethods(methods);
      setErpPaymentMethods(sorted);
      setPaymentMethodsSource(source);
      setSelectedPaymentMethod((prev) => {
        const next = pickMatchingPaymentMethod(
          sorted,
          prev,
          paymentModeRef.current,
        );
        if (next) {
          const mode = resolveErpPaymentMethodMode(next);
          if (mode !== paymentModeRef.current) {
            setPaymentMode(
              mode as "Cash" | "QRIS" | "Card" | "Credit" | "Wristband",
            );
          }
        }
        return next ?? prev;
      });
    },
    [],
  );

  // Handler khusus untuk reload / ambil ulang payment method dari API ERP
  const handleRefreshPaymentMethods = useCallback(async () => {
    setIsLoadingPaymentMethods(true);
    try {
      const activeOutletId =
        OutletApiService.getActiveOutlet()?.id ||
        sqliteDB.getActiveBranch()?.id;
      const { methods, source } =
        await PosBillingApiService.fetchPaymentMethods(activeOutletId);
      applyPaymentMethodsResult(methods, source);
      if (source === "erp") {
        showToast(
          "success",
          `${methods.length} metode pembayaran dari ERP dimuat.`,
        );
      } else if (source === "local_cache") {
        showToast(
          "info",
          `ERP tidak tersedia — memakai ${methods.length} metode dari cache terakhir.`,
        );
      } else {
        showToast(
          "info",
          `ERP kosong — memakai ${methods.length} metode bayar bawaan lokal.`,
        );
      }
    } catch (err: unknown) {
      appLogger.warn(LOG_BILLING, "Gagal reload payment methods", err);
      showToast("error", "Gagal memuat metode pembayaran ERP.");
    } finally {
      setIsLoadingPaymentMethods(false);
    }
  }, [applyPaymentMethodsResult]);

  // Load retail products, payment methods & promo aktif dari ERP
  const loadRetailCatalog = useCallback(
    async (isManual = false) => {
      setIsLoadingKatalog(true);
      try {
        const activeOutletId =
          OutletApiService.getActiveOutlet()?.id ||
          sqliteDB.getActiveBranch()?.id;
        const [katalogRes, methodsRes, promoRes] = await Promise.allSettled([
          PosBillingApiService.fetchRetailProducts(activeOutletId),
          PosBillingApiService.fetchPaymentMethods(activeOutletId),
          PromotionApiService.listPromotions(activeOutletId),
        ]);

        if (
          katalogRes.status === "fulfilled" &&
          katalogRes.value.flatProducts.length > 0
        ) {
          const flat = katalogRes.value.flatProducts;
          // Harga/data fresh dari ERP (flat) harus menang atas cache SQLite yang bisa basi.
          const merged = new Map<string, Product>();
          for (const p of sqliteDB.getProducts()) merged.set(p.id, p);
          for (const p of flat) merged.set(p.id, p);
          const catalog = Array.from(merged.values());
          setLocalProducts(catalog);
          scheduleBatchFetchErpStockSums(catalog, setErpStockByProductId, 60);
        }

        if (
          methodsRes.status === "fulfilled" &&
          methodsRes.value.methods.length > 0
        ) {
          applyPaymentMethodsResult(
            methodsRes.value.methods,
            methodsRes.value.source,
          );
        }

        if (promoRes.status === "fulfilled" && promoRes.value.ok) {
          setPromotions(promoRes.value.promotions);
        }

        if (isManual) {
          const prodCount =
            katalogRes.status === "fulfilled"
              ? katalogRes.value.flatProducts.length
              : 0;
          const methodCount =
            methodsRes.status === "fulfilled"
              ? methodsRes.value.methods.length
              : 0;
          const promoCount =
            promoRes.status === "fulfilled" && promoRes.value.ok
              ? promoRes.value.promotions.length
              : 0;
          showToast(
            "success",
            `Katalog (${prodCount}), ${methodCount} bayar, & ${promoCount} promo tersinkron!`,
          );
        }
      } catch (err: any) {
        appLogger.warn(LOG_BILLING, "Gagal sinkronisasi katalog ERP", err);
        if (isManual) {
          showToast("error", "Koneksi ERP offline, menggunakan data lokal.");
        }
      } finally {
        setIsLoadingKatalog(false);
      }
    },
    [applyPaymentMethodsResult],
  );

  // Auto load saat mount atau saat outlet berubah
  useEffect(() => {
    loadRetailCatalog();

    const handleOutletChanged = () => {
      appLogger.debug(LOG_BILLING, "Outlet changed, re-syncing retail catalog");
      loadRetailCatalog();
    };

    window.addEventListener("outlet_changed", handleOutletChanged);
    window.addEventListener("user_session_changed", handleOutletChanged);

    return () => {
      window.removeEventListener("outlet_changed", handleOutletChanged);
      window.removeEventListener("user_session_changed", handleOutletChanged);
    };
  }, [loadRetailCatalog]);

  useEffect(() => {
    const refreshStockBadges = () => {
      const catalog = localProductsRef.current;
      if (catalog.length === 0) return;
      scheduleBatchFetchErpStockSums(catalog, setErpStockByProductId, 60);
    };
    window.addEventListener("erp_stock_refresh", refreshStockBadges);
    return () =>
      window.removeEventListener("erp_stock_refresh", refreshStockBadges);
  }, []);

  // Toast & Scanner Status Notification state
  const [toastMessage, setToastMessage] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const lastScannedTimeRef = useRef<{ code: string; time: number }>({
    code: "",
    time: 0,
  });

  const currency = settings.currencySymbol || "Rp";

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [displayLimit, setDisplayLimit] = useState(60);
  const [erpStockByProductId, setErpStockByProductId] = useState<
    Record<string, number>
  >({});

  // Reset display limit on query or category change
  useEffect(() => {
    setDisplayLimit(60);
  }, [deferredSearchQuery, selectedCategory]);

  // Categories list dari produk katalog
  const categories = useMemo(
    () => [
      "All",
      ...Array.from(new Set(billingCatalog.map((p) => p.category))),
    ],
    [billingCatalog],
  );

  // Filtered Products for quick grid with multi-token search, case-insensitivity, and memoization
  const filteredProducts = useMemo(() => {
    const rawQuery = deferredSearchQuery.trim().toLowerCase();
    const queryTokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];

    return billingCatalog.filter((p) => {
      // 1. Category Filter
      if (selectedCategory !== "All" && p.category !== selectedCategory) {
        return false;
      }

      // 2. Search Query Filter (Tokens match across name, barcode, id, category, supplier, shelf, variants)
      if (queryTokens.length === 0) return true;

      const searchableTerms: string[] = [
        p.name || "",
        p.barcode || "",
        p.id || "",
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
  }, [billingCatalog, deferredSearchQuery, selectedCategory]);

  const displayedProducts = useMemo(() => {
    return filteredProducts.slice(0, displayLimit);
  }, [filteredProducts, displayLimit]);

  // Helper function to keep input persistently focused for instant USB scanning
  const focusBarcodeInput = () => {
    setTimeout(() => {
      if (barcodeInputRef.current) {
        barcodeInputRef.current.focus();
      }
    }, 50);
  };

  // Initial Auto Focus on Mount
  useEffect(() => {
    focusBarcodeInput();
  }, []);

  // F2 checkout: App.tsx memicu event `pos-billing-checkout` saat tab POS aktif
  useEffect(() => {
    const onBillingCheckoutEvent = () => {
      void handleCheckoutRef.current();
    };
    window.addEventListener("pos-billing-checkout", onBillingCheckoutEvent);
    return () =>
      window.removeEventListener(
        "pos-billing-checkout",
        onBillingCheckoutEvent,
      );
  }, []);

  // Global Keyboard Shortcuts (F3: Focus Barcode, F4: Camera Scanner, Ctrl+L: Clear Cart)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F3") {
        e.preventDefault();
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
        return;
      }

      if (e.key === "F4") {
        e.preventDefault();
        onOpenCameraScanner();
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        if (cart.length > 0 && confirm("Clear all items from current cart?")) {
          setCart([]);
          showToast("success", "Cart cleared");
        }
        return;
      }

      // Auto focus barcode input if typing numbers or scanning barcode
      if (
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "SELECT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        barcodeInputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    cart,
    customerName,
    customerPhone,
    paymentMode,
    receivedAmountInput,
    discountInput,
    taxPercentInput,
  ]);

  // Handle external camera scanned barcode
  useEffect(() => {
    if (scannedBarcode) {
      handleBarcodeScanned(scannedBarcode);
      onClearScannedBarcode();
    }
  }, [scannedBarcode]);

  useEffect(() => {
    const fromCart = resolveCartTaxPercent(
      cart.map((item) => item.product),
      settings.defaultTaxPercent,
    );
    setTaxPercentInput(fromCart);
  }, [cart, settings.defaultTaxPercent]);

  // Display Brief Toast Banner
  const showToast = (type: "success" | "error" | "info", text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => {
      setToastMessage(null);
    }, 2800);
  };

  // Barcode Submission with USB Wedge Detection & Duplicate Guard (<100ms)
  const handleBarcodeScanned = (barcode: string) => {
    const trimmedInput = barcode.trim();
    if (!trimmedInput) return;
    const cleaned = trimmedInput.replace(/\s+/g, "");

    const now = Date.now();
    // Ignore duplicate scans within 1000ms
    if (
      lastScannedTimeRef.current.code === cleaned &&
      now - lastScannedTimeRef.current.time < 1000
    ) {
      setSearchQuery("");
      focusBarcodeInput();
      return;
    }

    lastScannedTimeRef.current = { code: cleaned, time: now };

    const lowerCleaned = cleaned.toLowerCase();
    const matchedProduct =
      billingCatalog.find(
        (p) =>
          (p.barcode && p.barcode.toLowerCase() === lowerCleaned) ||
          (p.id && p.id.toLowerCase() === lowerCleaned) ||
          p.variants?.some(
            (v) => v.barcode && v.barcode.toLowerCase() === lowerCleaned,
          ),
      ) || (filteredProducts.length === 1 ? filteredProducts[0] : null);

    if (matchedProduct) {
      addToCart(matchedProduct);
      setSearchQuery("");
      playPosSuccessBeep();
      showToast(
        "success",
        `Added: ${matchedProduct.name} (${currency}${resolveProductDisplayFinalPrice(matchedProduct).toLocaleString("id-ID")})`,
      );
    } else {
      playPosErrorBeep();
      showToast("error", `Product Not Found for: "${trimmedInput}"`);
    }

    focusBarcodeInput();
  };

  // Add Product to Cart
  const addToCart = (product: Product) => {
    if (product.quantity <= 0) {
      playPosErrorBeep();
      showToast("error", `"${product.name}" is OUT OF STOCK!`);
      return;
    }

    setCart((prevCart) => {
      const existingIndex = prevCart.findIndex(
        (item) => item.product.id === product.id,
      );
      if (existingIndex !== -1) {
        const existingItem = prevCart[existingIndex];
        if (existingItem.quantity + 1 > product.quantity) {
          playPosErrorBeep();
          showToast("error", `Stock limit reached for ${product.name}!`);
          return prevCart;
        }

        const updated = [...prevCart];
        const newQty = existingItem.quantity + 1;
        updated[existingIndex] = {
          ...existingItem,
          quantity: newQty,
          totalPrice: newQty * existingItem.unitSellingPrice,
        };
        return updated;
      } else {
        return [
          ...prevCart,
          {
            product,
            quantity: 1,
            unitSellingPrice: resolveCartLineDppFromProduct(product),
            totalPrice: resolveCartLineDppFromProduct(product),
          },
        ];
      }
    });

    focusBarcodeInput();
  };

  // Modify Item Quantity in Cart
  const updateCartQuantity = (productId: string, delta: number) => {
    setCart((prevCart) => {
      return prevCart
        .map((item) => {
          if (item.product.id === productId) {
            const newQty = item.quantity + delta;
            if (newQty <= 0) return null;

            if (newQty > item.product.quantity) {
              alert(
                `Stock limit reached! Max available: ${item.product.quantity}`,
              );
              return item;
            }

            return {
              ...item,
              quantity: newQty,
              totalPrice: newQty * item.unitSellingPrice,
            };
          }
          return item;
        })
        .filter(Boolean) as CartItem[];
    });
  };

  const removeCartItem = (productId: string) => {
    setCart((prevCart) =>
      prevCart.filter((item) => item.product.id !== productId),
    );
  };

  const clearCart = () => {
    if (cart.length > 0 && confirm("Clear all items from current cart?")) {
      setCart([]);
      setSelectedPromo(null);
      setDiscountInput(0);
      setDraftInvoiceNumber("");
      setExistingErpTrxCode(undefined);
    }
  };

  // Calculations
  const subtotal = cart.reduce((acc, item) => acc + item.totalPrice, 0);

  /** Nomor EMP01 lokal adalah draft — jika resume dari Open Bill ERP, trx resmi dari ERP */
  const erpTrxForLocalSale = (): string | undefined => existingErpTrxCode;

  type RecordSaleExtra = {
    paymentMethodId?: string;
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
    erpTrxCode?: string;
    erpSyncStatus?: "pending" | "syncing" | "synced" | "failed";
    erpSyncError?: string;
  };

  const withErpTrxExtra = (
    extra?: RecordSaleExtra,
  ): RecordSaleExtra | undefined => {
    const trx = erpTrxForLocalSale();
    if (!trx) {
      return extra;
    }
    return { ...extra, erpTrxCode: trx };
  };
  const cartHasSyncedTax = cart.some(
    (item) =>
      typeof item.product.taxPercent === "number" &&
      Number.isFinite(item.product.taxPercent) &&
      item.product.taxPercent >= 0,
  );
  const productSyncedTax = resolveCartTaxPercent(
    cart.map((item) => item.product),
    settings.defaultTaxPercent,
  );
  const effectiveTaxPercent = cartHasSyncedTax
    ? productSyncedTax
    : resolveEffectiveRetailTaxPercent(
        taxPercentInput,
        settings.defaultTaxPercent,
      );
  const cartFinalGross = sumCartFinalInclTax(cart);
  const targetFinalTotal = Math.max(0, cartFinalGross - discountInput);
  const { taxAmount, grandTotal, roundingAmount } = computeInclusiveTaxTotals(
    subtotal,
    discountInput,
    effectiveTaxPercent,
    cartFinalGross > 0 ? { targetFinalTotal } : undefined,
  );

  const receivedNum = parseRupiahInput(receivedAmountInput);
  const changeDue = Math.max(0, receivedNum - grandTotal);

  // Auto kalkulasi diskon promo jika selectedPromo aktif dan subtotal berubah
  useEffect(() => {
    if (selectedPromo) {
      const disc = PromotionApiService.calculateDiscount(
        selectedPromo,
        subtotal,
      );
      setDiscountInput(disc);
    }
  }, [selectedPromo, subtotal]);

  const handleApplyPromo = (promo: Promotion) => {
    const val = PromotionApiService.validatePromo(promo, subtotal);
    if (!val.valid) {
      showToast("error", val.reason || "Syarat promo belum terpenuhi.");
      return;
    }
    setSelectedPromo(promo);
    const disc = PromotionApiService.calculateDiscount(promo, subtotal);
    setDiscountInput(disc);
    setIsPromoModalOpen(false);
    showToast(
      "success",
      `Promo "${promo.name}" (-${promo.type === "percentage" ? `${promo.value}%` : `Rp${promo.value.toLocaleString()}`}) berhasil diterapkan!`,
    );
  };

  const handleApplyPromoCode = () => {
    const cleanCode = promoCodeInput.trim().toUpperCase();
    if (!cleanCode) return;
    const match = promotions.find(
      (p) => (p.code || "").toUpperCase() === cleanCode,
    );
    if (match) {
      setPromoCodeError(null);
      handleApplyPromo(match);
      setPromoCodeInput("");
    } else {
      setPromoCodeError(
        `Kode promo "${cleanCode}" tidak valid atau belum aktif di master promo.`,
      );
    }
  };

  const handleRemovePromo = () => {
    setSelectedPromo(null);
    setDiscountInput(0);
    showToast("info", "Promo dibatalkan.");
  };

  const handleRefreshPromotions = async () => {
    setIsLoadingPromos(true);
    try {
      const activeOutletId =
        OutletApiService.getActiveOutlet()?.id ||
        sqliteDB.getActiveBranch()?.id;
      const res = await PromotionApiService.listPromotions(activeOutletId);
      if (res.ok) {
        setPromotions(res.promotions);
        showToast("success", `${res.promotions.length} promo ERP termutakhir.`);
      } else {
        showToast("error", res.message || "Gagal memuat promo dari ERP.");
      }
    } catch (e: any) {
      showToast("error", e?.message || "Gagal memuat promo.");
    } finally {
      setIsLoadingPromos(false);
    }
  };

  // Check active EDC configuration
  const activeEdcConfigs = sqliteDB
    .getEdcConfigurations()
    .filter((c) => c.isActive !== false);
  const defaultEdc =
    activeEdcConfigs.find((c) => c.isDefault) || activeEdcConfigs[0] || null;

  const isLocalDraftTrx = (trx?: string | null): boolean => {
    const t = trx?.trim() || "";
    return !t || t.startsWith("INV-") || /^EM-\d+/.test(t);
  };

  const resetCartAfterSale = useCallback(() => {
    setCart([]);
    setSelectedPromo(null);
    setCustomerName("");
    setCustomerPhone("");
    setReceivedAmountInput("");
    setDiscountInput(0);
    setPaymentMode("QRIS");
    setEdcPaymentType("QRIS");
    setSelectedPaymentMethod(() =>
      pickMatchingPaymentMethod(erpPaymentMethods, null, "QRIS"),
    );
    setSearchQuery("");
    setManualEdcRefCode("");
    setDraftInvoiceNumber("");
    setExistingErpTrxCode(undefined);
  }, [erpPaymentMethods]);

  /** Simpan lokal dulu (wajib), sinkron ERP di belakang via outbox. */
  const commitPaidSaleLocalFirst = useCallback(
    (params: {
      paymentMode: "Cash" | "QRIS" | "Card" | "Credit" | "Wristband" | "UPI";
      receivedAmount: number;
      notes?: string;
      extra?: RecordSaleExtra;
      paymentMethodId?: string;
      existingErpTrxCode?: string;
      sendEdcInquiryCallback?: boolean;
      edcTerminalId?: string;
      wristbandNfcCode?: string;
      wristbandEncryptedKey?: string;
      wristbandCoinAmount?: number;
      wristbandCustomerId?: string;
      customerNameOverride?: string;
    }) => {
      let sale: Sale;
      try {
        sale = onRecordSale(
          cart,
          params.customerNameOverride || customerName,
          customerPhone,
          params.paymentMode,
          params.receivedAmount,
          discountInput,
          effectiveTaxPercent,
          params.notes,
          withErpTrxExtra({
            ...params.extra,
            paymentMethodId:
              params.paymentMethodId || params.extra?.paymentMethodId,
            paymentStatus: "Paid",
            erpSyncStatus: params.extra?.erpSyncStatus ?? "pending",
          }),
        );
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        appLogger.error(
          LOG_BILLING,
          "Local persistence failed during checkout:",
          err,
        );

        // Audit alert if external payment was already charged on terminal
        if (params.extra?.edcApprovalCode || params.wristbandNfcCode) {
          const authRef =
            params.extra?.edcApprovalCode ||
            params.extra?.edcRrn ||
            params.wristbandNfcCode ||
            "N/A";
          alert(
            `PERINGATAN KRITIS: Pembayaran eksternal berhasil diproses (Ref: ${authRef}), ` +
              `tetapi transaksi GAGAL disimpan ke memori/database POS (${errorMsg}).\n\n` +
              `JANGAN mengulang gesek kartu nasabah! Catat Ref: ${authRef} dan hubungi supervisor untuk rekonsiliasi manual.`,
          );
        } else {
          alert(`Gagal memproses checkout: ${errorMsg}`);
        }
        throw err;
      }

      const outletId =
        OutletApiService.getActiveOutlet()?.id ||
        sqliteDB.getActiveBranch()?.id;
      const localTrxLabel = draftInvoiceNumber?.trim() || sale.invoiceNumber;

      try {
        schedulePosSaleErpSync({
          localSaleId: sale.id,
          enqueuedAt: new Date().toISOString(),
          outletId,
          customerName:
            params.customerNameOverride ||
            customerName ||
            DEFAULT_CUSTOMER_NAME,
          customerPhone,
          items: cart.map((item) => ({
            product_id: resolveCheckoutProductIdResolved(item.product, (p) =>
              sqliteDB.resolveProductForCheckout(p),
            ),
            quantity: item.quantity,
          })),
          paymentMode: params.paymentMode,
          paymentMethodId: params.paymentMethodId,
          amountPaid:
            params.paymentMode === "Cash"
              ? Math.max(grandTotal, sale.receivedAmount || 0)
              : grandTotal,
          discountAmount: discountInput,
          taxPercent: effectiveTaxPercent,
          notes:
            params.notes ||
            (localTrxLabel
              ? `Ref lokal: ${localTrxLabel}`
              : "en-retail-pos local-first"),
          promotionId: selectedPromo?.id || null,
          promoCode: selectedPromo?.code || null,
          existingErpTrxCode:
            params.existingErpTrxCode?.trim() ||
            existingErpTrxCode ||
            undefined,
          edcApprovalCode: params.extra?.edcApprovalCode,
          edcRrn: params.extra?.edcRrn,
          edcMaskedCard: params.extra?.edcCardNo,
          sendEdcInquiryCallback: params.sendEdcInquiryCallback,
          edcTerminalId: params.edcTerminalId,
          wristbandNfcCode: params.wristbandNfcCode,
          wristbandEncryptedKey: params.wristbandEncryptedKey,
          wristbandCoinAmount: params.wristbandCoinAmount,
          wristbandCustomerId: params.wristbandCustomerId,
        });
      } catch (syncScheduleErr) {
        appLogger.warn(
          LOG_BILLING,
          "Failed to enqueue to ERP outbox:",
          syncScheduleErr,
        );
      }

      window.dispatchEvent(new Event("sales_updated"));
      resetCartAfterSale();
      showToast(
        "success",
        "Transaksi tersimpan di perangkat. Sinkron ERP berjalan di belakang.",
      );
      return sale;
    },
    [
      cart,
      customerName,
      customerPhone,
      discountInput,
      taxPercentInput,
      draftInvoiceNumber,
      grandTotal,
      onRecordSale,
      resetCartAfterSale,
      selectedPromo,
      withErpTrxExtra,
    ],
  );

  // Complete Sale (Mengintegrasikan Endpoint 3: POST /pos-sales untuk membuat sale unpaid di ERP)
  const handleCheckout = async () => {
    if (checkoutBusyRef.current) {
      return;
    }
    if (cart.length === 0) {
      alert("Cart is empty! Scan or select products to start billing.");
      return;
    }

    beginCheckoutUi("Memproses checkout…");

    try {
      type CheckoutPaymentMode =
        | "Cash"
        | "QRIS"
        | "Card"
        | "Credit"
        | "Wristband";
      const checkoutPaymentMode: CheckoutPaymentMode = (
        selectedPaymentMethod
          ? resolveErpPaymentMethodMode(selectedPaymentMethod)
          : paymentMode
      ) as CheckoutPaymentMode;

      if (checkoutPaymentMode !== paymentMode) {
        flushSync(() => {
          setPaymentMode(checkoutPaymentMode);
        });
      }

      if (
        checkoutPaymentMode === "Cash" &&
        receivedNum > 0 &&
        receivedNum < grandTotal
      ) {
        alert(
          `Received cash (${currency}${receivedNum}) is less than total amount (${currency}${grandTotal}).`,
        );
        return;
      }

      // Validasi apakah ada produk demo/lokal (non-UUID) di dalam keranjang
      const resolveForCheckout = (p: Product) =>
        sqliteDB.resolveProductForCheckout(p);
      const nonUuidItems = cart.filter(
        (item) =>
          !isProductCheckoutReadyResolved(item.product, resolveForCheckout),
      );
      if (nonUuidItems.length > 0) {
        const names = nonUuidItems.map((it) => it.product.name).join(", ");
        alert(
          `Produk "${names}" belum punya ID ERP (UUID).\n\n` +
            `Data lokal tetap dipakai, tapi transaksi resmi butuh master dari ERP.\n` +
            `Buka Product Management → "Sync Katalog ERP" (online), lalu scan ulang.\n` +
            `Atau hapus baris demo (ID PRD-…) dan pakai produk yang ID-nya UUID.`,
        );
        return;
      }

      // Validasi Shift Kasir Wajib Sebelum Transaksi Resmi (selaras SOP eal-pos)
      const localShift = sqliteDB.getCurrentCashShift();
      const erpShiftStr = localStorage.getItem("eal_active_shift");
      if (!localShift && !erpShiftStr) {
        alert(
          'Shift Kasir Belum Dibuka!\n\nSesuai standar operasional POS ERP, kasir wajib memiliki shift aktif sebelum memproses transaksi penjualan resmi.\n\nSilakan buka shift kasir di menu "Cash Register".',
        );
        return;
      }

      if (!getStoredErpBearerToken()) {
        showToast(
          "info",
          "Sesi ERP belum aktif — transaksi tetap disimpan lokal; sinkron ERP ditunda.",
        );
      }

      if (!draftInvoiceNumber?.trim()) {
        setDraftInvoiceNumber(sqliteDB.getNextInvoiceNumber());
      }

      if (navigator.onLine && getStoredErpBearerToken()) {
        beginCheckoutUi("Memverifikasi shift kasir di ERP…");
        const outletForShift =
          OutletApiService.getActiveOutlet()?.id ||
          sqliteDB.getActiveBranch()?.id;
        const erpShiftLive =
          await ShiftApiService.fetchActiveCashierShift(outletForShift);
        if (!erpShiftLive) {
          showToast(
            "info",
            "Shift ERP tidak aktif — transaksi tetap disimpan lokal; sinkron ERP mungkin gagal sampai shift dibuka.",
          );
        }
      } else if (!navigator.onLine && (localShift || erpShiftStr)) {
        showToast(
          "info",
          "Offline — memakai shift lokal. Sinkron shift ke ERP saat jaringan kembali.",
        );
      }

      const localDraftTrx =
        draftInvoiceNumber?.trim() || sqliteDB.getNextInvoiceNumber();
      if (!draftInvoiceNumber?.trim()) {
        setDraftInvoiceNumber(localDraftTrx);
      }

      if (isManualEdcPaymentMethod(selectedPaymentMethod)) {
        const refCode = manualEdcRefCode.trim();
        if (!refCode) {
          alert(
            "Ref code / approval code struk EDC wajib diisi untuk metode Manual EDC.",
          );
          return;
        }
        if (grandTotal <= 0) {
          alert("Total transaksi harus lebih dari nol sebelum checkout.");
          return;
        }

        const method = selectedPaymentMethod;
        let paymentMethodId: string | undefined;
        const methodId = (method?.id || "").trim();
        if (isUuid(methodId)) {
          paymentMethodId = methodId;
        } else {
          try {
            paymentMethodId = resolveErpPaymentMethodId(
              erpPaymentMethods,
              "Card",
              method,
            );
          } catch (methodErr: unknown) {
            const msg =
              methodErr instanceof Error
                ? methodErr.message
                : "Metode Manual EDC tidak tersedia.";
            showToast("info", `${msg} — transaksi tetap disimpan lokal.`);
          }
        }

        const bank = method?.name || "Manual EDC";
        const note = `Manual EDC (${bank}) Ref: ${refCode}`;
        commitPaidSaleLocalFirst({
          paymentMode: "Card",
          receivedAmount: grandTotal,
          notes: note,
          paymentMethodId,
          extra: withErpTrxExtra({
            paymentNote: note,
            edcApprovalCode: refCode,
            edcRrn: refCode,
            edcBank: bank,
          }),
        });
        setManualEdcRefCode("");
        return;
      }

      if (
        checkoutPaymentMode === "QRIS" ||
        checkoutPaymentMode === "Card" ||
        checkoutPaymentMode === "Credit"
      ) {
        let checkoutPaymentSource: PaymentMethodsSource = paymentMethodsSource;
        if (
          checkoutPaymentSource !== "erp" &&
          navigator.onLine &&
          getStoredErpBearerToken()
        ) {
          beginCheckoutUi("Memuat metode pembayaran resmi dari ERP…");
          try {
            const activeOutletId =
              OutletApiService.getActiveOutlet()?.id ||
              sqliteDB.getActiveBranch()?.id;
            const refreshed =
              await PosBillingApiService.fetchPaymentMethods(activeOutletId);
            if (refreshed.methods.length > 0) {
              applyPaymentMethodsResult(refreshed.methods, refreshed.source);
              checkoutPaymentSource = refreshed.source;
            }
          } catch (refreshErr: unknown) {
            appLogger.warn(
              LOG_BILLING,
              "Gagal memuat metode pembayaran ERP sebelum EDC",
              refreshErr,
            );
          }
        }
        if (checkoutPaymentSource !== "erp") {
          showToast(
            "info",
            "Mode lokal — EDC/QRIS tetap bisa diproses di mesin. Sinkron ERP memakai cache/bawaan; refresh metode bayar saat online + login ERP agar ID resmi.",
          );
        }
        endCheckoutUi();
        if (checkoutPaymentMode === "QRIS") {
          setEdcPaymentType("QRIS");
        } else {
          setEdcPaymentType(
            checkoutPaymentMode === "Credit" ? "CREDIT" : "DEBIT",
          );
        }
        setIsEdcModalOpen(true);
        return;
      }

      if (checkoutPaymentMode === "Wristband") {
        endCheckoutUi();
        setIsWristbandModalOpen(true);
        return;
      }

      let paymentMethodId: string | undefined;
      try {
        paymentMethodId = resolveErpPaymentMethodId(
          erpPaymentMethods,
          "Cash",
          selectedPaymentMethod &&
            resolvePaymentMode(selectedPaymentMethod) === "Cash"
            ? selectedPaymentMethod
            : null,
        );
      } catch (methodErr: unknown) {
        const msg =
          methodErr instanceof Error
            ? methodErr.message
            : "Metode Cash tidak tersedia.";
        showToast("info", `${msg} — transaksi tetap disimpan lokal.`);
      }

      commitPaidSaleLocalFirst({
        paymentMode: "Cash",
        receivedAmount: receivedNum > 0 ? receivedNum : grandTotal,
        notes: `Ref lokal: ${localDraftTrx}`,
        paymentMethodId,
      });
    } finally {
      endCheckoutUi();
    }
  };

  handleCheckoutRef.current = handleCheckout;

  const finalizeUpiSale = async () => {
    beginCheckoutUi("Menyimpan transaksi…");
    try {
      let paymentMethodId: string | undefined;
      try {
        paymentMethodId = resolveErpPaymentMethodId(
          erpPaymentMethods,
          "QRIS",
          selectedPaymentMethod &&
            resolvePaymentMode(selectedPaymentMethod) === "QRIS"
            ? selectedPaymentMethod
            : null,
        );
      } catch (methodErr: unknown) {
        const msg =
          methodErr instanceof Error
            ? methodErr.message
            : "Metode QRIS tidak tersedia.";
        showToast("info", `${msg} — transaksi tetap disimpan lokal.`);
      }

      commitPaidSaleLocalFirst({
        paymentMode: "QRIS",
        receivedAmount: grandTotal,
        notes: "QRIS Layar POS",
        paymentMethodId,
        extra: withErpTrxExtra({
          merchantUpiId: settings.upiId,
          paymentNote: "QRIS Layar POS",
        }),
      });

      setIsUpiModalOpen(false);
    } finally {
      endCheckoutUi();
    }
  };

  const finalizeEdcSale = async (
    result: EdcProcessPaymentResult,
    edcConfig: EdcConfiguration,
    paymentTypeOverride?: EdcPaymentType,
  ) => {
    beginCheckoutUi("Menyimpan transaksi…");
    try {
      const activePaymentType = paymentTypeOverride || edcPaymentType;
      const approvalCode = result.approvalCode || "";
      const rrn = result.referenceNumber || result.rrn || "";
      const maskedCard = result.maskedCardNo || "";
      const tid = result.terminalId || edcConfig.terminalId || "";
      const bank =
        result.issuerName ||
        edcConfig.bank ||
        edcConfig.name ||
        defaultEdc?.bank ||
        defaultEdc?.name ||
        "Danamon";
      const note =
        `EDC ${activePaymentType} (${bank}) ${approvalCode ? `Appr: ${approvalCode}` : ""}`.trim();

      const mid =
        result.merchantId || edcConfig.terminalId || settings.merchantId || "";
      const merchantName = settings.merchantName || settings.shopName || "";

      // Map EDC payment type accurately: DEBIT -> 'Card', CREDIT -> 'Credit', QRIS -> 'QRIS'
      const finalMode: "Card" | "Credit" | "QRIS" =
        activePaymentType === "CREDIT"
          ? "Credit"
          : activePaymentType === "QRIS"
            ? "QRIS"
            : "Card";

      const erpPayMode: "Card" | "Credit" | "QRIS" = finalMode;
      let erpMethodId: string | undefined;
      try {
        erpMethodId = resolveErpPaymentMethodId(
          erpPaymentMethods,
          erpPayMode,
          selectedPaymentMethod &&
            resolvePaymentMode(selectedPaymentMethod) === erpPayMode
            ? selectedPaymentMethod
            : null,
        );
      } catch (methodErr: unknown) {
        const msg =
          methodErr instanceof Error
            ? methodErr.message
            : `Metode ${erpPayMode} tidak tersedia.`;
        showToast("info", `${msg} — transaksi tetap disimpan lokal.`);
      }

      commitPaidSaleLocalFirst({
        paymentMode: finalMode,
        receivedAmount: grandTotal,
        notes: note,
        paymentMethodId: erpMethodId,
        sendEdcInquiryCallback: Boolean(approvalCode),
        edcTerminalId: tid,
        extra: withErpTrxExtra({
          edcApprovalCode: approvalCode,
          edcRrn: rrn,
          edcCardNo: maskedCard,
          edcTerminalId: tid,
          edcMerchantId: mid,
          edcMerchantName: merchantName,
          edcBatchNumber: result.batchNumber,
          edcBank: bank,
          paymentNote: note,
        }),
      });

      setIsEdcModalOpen(false);
      showToast(
        "success",
        `Pembayaran EDC ${activePaymentType} (${bank}) Berhasil!`,
      );
    } finally {
      endCheckoutUi();
    }
  };

  const finalizeManualBypass = (edcSlipRefCode: string) => {
    const refCode = edcSlipRefCode.trim();
    if (!refCode) {
      alert(
        "Kode referensi struk EDC wajib diisi sebelum menyelesaikan transaksi manual.",
      );
      return;
    }
    const finalMode: "Card" | "Credit" | "QRIS" =
      edcPaymentType === "CREDIT"
        ? "Credit"
        : edcPaymentType === "QRIS"
          ? "QRIS"
          : "Card";
    const bank = defaultEdc?.bank || defaultEdc?.name || "Danamon";
    const note = `Bypass EDC ${edcPaymentType} (${bank}) Ref struk: ${refCode}`;

    let erpMethodId: string | undefined;
    try {
      erpMethodId = resolveErpPaymentMethodId(
        erpPaymentMethods,
        finalMode,
        selectedPaymentMethod &&
          resolvePaymentMode(selectedPaymentMethod) === finalMode
          ? selectedPaymentMethod
          : null,
      );
    } catch (methodErr: unknown) {
      const msg =
        methodErr instanceof Error
          ? methodErr.message
          : `Metode ${finalMode} tidak tersedia.`;
      showToast("info", `${msg} — transaksi tetap disimpan lokal.`);
    }

    commitPaidSaleLocalFirst({
      paymentMode: finalMode,
      receivedAmount: grandTotal,
      notes: note,
      paymentMethodId: erpMethodId,
      extra: withErpTrxExtra({
        paymentNote: note,
        edcBank: bank,
        edcApprovalCode: refCode,
        edcRrn: refCode,
      }),
    });

    setIsEdcModalOpen(false);
    void EdcService.getStatus()
      .then((status) => {
        if (status.state !== "RECOVERY_REQUIRED" && !status.activeOperation) {
          return null;
        }
        return EdcService.resetRecovery(
          "Bypass checkout: transaksi dicatat manual di POS setelah status EDC ambigu atau timeout",
          "SUPERVISOR_OVERRIDE",
        );
      })
      .catch(() => undefined);
    showToast(
      "success",
      `Pembayaran ${finalMode} manual dicatat. Ref: ${refCode}`,
    );
  };

  const finalizeWristbandSale = (
    nfcCode: string,
    customerNameFromNfc: string,
    coinAmount: number,
    encryptedKey: string,
    customerId: string,
  ) => {
    let paymentMethodId: string | undefined;
    try {
      paymentMethodId = resolveStoreCoinPaymentMethodId();
    } catch {
      paymentMethodId = undefined;
    }

    const note = `Store Coin NFC (${coinAmount} Coin)`;
    commitPaidSaleLocalFirst({
      paymentMode: "Wristband",
      receivedAmount: grandTotal,
      notes: note,
      paymentMethodId,
      customerNameOverride:
        customerNameFromNfc || customerName || "Pengunjung Wristband App",
      wristbandNfcCode: nfcCode,
      wristbandEncryptedKey: encryptedKey,
      wristbandCoinAmount: coinAmount,
      wristbandCustomerId: customerId,
      extra: withErpTrxExtra({
        paymentNote: `${note} - NFC: ${nfcCode}`,
        paymentStatus: "Paid",
        erpSyncStatus: "pending",
      }),
    });

    setIsWristbandModalOpen(false);
    showToast(
      "success",
      `Pembayaran tersimpan lokal (${coinAmount} Coin). Sinkron ERP berjalan di belakang.`,
    );
  };

  return (
    <div className="p-4 pos-compact:p-2 pos-mini:p-2 h-[calc(100vh-3.5rem)] pos-compact:h-[calc(100vh-3rem)] pos-mini:h-[calc(100vh-3rem)] flex flex-col-reverse pos-wide:flex-row gap-4 pos-compact:gap-2 pos-mini:gap-2 overflow-hidden relative">
      {checkoutProcessingMessage && (
        <CheckoutProcessingOverlay message={checkoutProcessingMessage} />
      )}

      {/* Toast Popup Notification */}
      {toastMessage && (
        <div
          className={`absolute top-6 right-6 z-50 px-4 py-2.5 rounded-xl shadow-xl font-mono text-xs font-bold flex items-center gap-2 animate-in slide-in-from-top-2 duration-200 border ${
            toastMessage.type === "success"
              ? "bg-emerald-950 text-emerald-200 border-emerald-700/80 shadow-emerald-950/40"
              : toastMessage.type === "info"
                ? "bg-sky-950 text-sky-200 border-sky-700/80 shadow-sky-950/40"
                : "bg-rose-950 text-rose-200 border-rose-700/80 shadow-rose-950/40"
          }`}
        >
          {toastMessage.type === "success" ? (
            <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : toastMessage.type === "info" ? (
            <Info className="w-4 h-4 text-sky-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Left Column: Product Search, Category Filters & Fast Product Grid */}
      <div className="flex-1 min-h-0 pos-mini:min-h-[38vh] flex flex-col bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
        {/* Cart Header */}
        <div className="p-3.5 pos-compact:p-2 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between bg-slate-50/80 dark:bg-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
              Current Billing Cart ({cart.length})
            </h3>
          </div>

          {cart.length > 0 && (
            <button
              onClick={clearCart}
              className="text-xs text-rose-600 hover:text-rose-700 hover:underline flex items-center gap-1 font-medium"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>

        {/* Customer Info Inputs */}
        <div className="p-3 pos-compact:p-2 pos-compact:gap-1.5 bg-slate-100/50 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-700 grid grid-cols-2 gap-2 text-xs shrink-0">
          <div>
            <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
              Customer Name
            </label>
            <input
              type="text"
              placeholder="Walk-in Customer"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="w-full px-2.5 py-1.5 pos-compact:py-1 pos-compact:px-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5 pos-compact:mb-0">
              Phone Number
            </label>
            <input
              type="tel"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={12}
              placeholder="Opsional (maks. 12 digit)"
              value={customerPhone}
              onChange={(e) =>
                setCustomerPhone(sanitizePhoneInput(e.target.value, 12))
              }
              className="w-full px-2.5 py-1.5 pos-compact:py-1 pos-compact:px-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg outline-none"
            />
          </div>
        </div>

        {/* Cart Itemized List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 pos-compact:p-2 space-y-2 pos-compact:space-y-1">
          {cart.length === 0 ? (
            <div className="text-center py-16 text-slate-400 dark:text-slate-500 space-y-2">
              <ShoppingBag className="w-12 h-12 mx-auto stroke-1 opacity-50" />
              <p className="text-sm font-semibold">Cart is currently empty</p>
              <p className="text-xs">
                Scan barcode using USB scanner or tap item cards on the left.
              </p>
            </div>
          ) : (
            cart.map((item) => (
              <div
                key={item.product.id}
                className="p-2.5 pos-compact:p-1.5 pos-compact:rounded-lg rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/80 flex items-center justify-between text-xs"
              >
                <div className="flex-1 min-w-0 pr-2">
                  <h5 className="font-semibold text-slate-800 dark:text-slate-200 truncate pos-compact:text-[11px]">
                    {item.product.name}
                  </h5>
                  <p className="text-[10px] pos-compact:text-[9px] text-slate-500 dark:text-slate-400 mt-0.5 pos-compact:mt-0 font-mono">
                    {formatCurrencyId(item.unitSellingPrice, currency)} x{" "}
                    {item.quantity} ={" "}
                    <strong>
                      {formatCurrencyId(item.totalPrice, currency)}
                    </strong>
                  </p>
                </div>

                {/* Quantity Controls */}
                <div className="flex items-center gap-1.5 pos-compact:gap-1 shrink-0">
                  <button
                    onClick={() => updateCartQuantity(item.product.id, -1)}
                    className="p-1 pos-compact:p-0.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                  >
                    <Minus className="w-3.5 h-3.5 pos-compact:w-3 pos-compact:h-3" />
                  </button>
                  <span className="w-6 pos-compact:w-5 text-center font-bold font-mono text-sm pos-compact:text-xs">
                    {item.quantity}
                  </span>
                  <button
                    onClick={() => updateCartQuantity(item.product.id, 1)}
                    className="p-1 pos-compact:p-0.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                  >
                    <Plus className="w-3.5 h-3.5 pos-compact:w-3 pos-compact:h-3" />
                  </button>
                  <button
                    onClick={() => removeCartItem(item.product.id)}
                    className="p-1 pos-compact:p-0.5 text-slate-400 hover:text-rose-600 transition ml-1"
                    title="Remove item"
                  >
                    <Trash2 className="w-4 h-4 pos-compact:w-3.5 pos-compact:h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Pricing Summary & Checkout Panel */}
        <div className="p-4 pos-compact:p-2 bg-slate-50 dark:bg-slate-900/80 border-t border-slate-200 dark:border-slate-700 space-y-3 pos-compact:space-y-1.5 shrink-0">
          {/* Pricing Summary & Breakdown (Collapsible Drawer) */}
          <div className="bg-white dark:bg-slate-800/90 rounded-2xl pos-compact:rounded-xl border border-slate-200 dark:border-slate-700/80 overflow-hidden shadow-xs transition-all">
            {/* Grand Total Bar / Drawer Toggle Header */}
            <div
              onClick={() => setIsPricingExpanded((prev) => !prev)}
              className="p-3 pos-compact:p-2 flex justify-between items-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-750 transition select-none"
            >
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    Grand Total
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5 rounded-md">
                    <span>
                      {isPricingExpanded ? "Tutup Rincian" : "Rincian & Diskon"}
                    </span>
                    {isPricingExpanded ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </span>
                </div>
                <div className="text-[11px] pos-compact:text-[10px] font-medium text-amber-500 font-mono flex items-center gap-1 mt-0.5 pos-compact:mt-0 pos-compact:hidden">
                  <Coins className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                  <span>
                    {formatCoins(
                      convertRupiahToCoins(grandTotal, 1000, "floor"),
                    )}{" "}
                    (Rate 1:1k)
                  </span>
                  {(discountInput > 0 || taxAmount > 0) && (
                    <span className="text-slate-400 text-[10px] ml-1">
                      {discountInput > 0
                        ? `• ${selectedPromo ? `Promo (${selectedPromo.code || selectedPromo.name})` : "Disc"}: -${formatCurrencyId(discountInput, currency)}`
                        : ""}
                      {taxAmount > 0
                        ? ` • PPN ${effectiveTaxPercent}%: +${formatCurrencyId(Math.round(taxAmount), currency)}`
                        : ""}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 pos-compact:gap-1">
                <span className="font-mono text-xl pos-compact:text-lg font-bold text-emerald-600 dark:text-emerald-400">
                  {formatCurrencyId(grandTotal, currency)}
                </span>
                <div className="p-1 pos-compact:p-0.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition">
                  {isPricingExpanded ? (
                    <ChevronUp className="w-4 h-4 pos-compact:w-3.5 pos-compact:h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 pos-compact:w-3.5 pos-compact:h-3.5" />
                  )}
                </div>
              </div>
            </div>

            {/* Expandable Drawer Body (Subtotal, Promo ERP, Discount Manual, Tax) */}
            {isPricingExpanded && (
              <div className="px-3.5 pb-3.5 pt-2.5 border-t border-slate-100 dark:border-slate-700/60 space-y-2 text-xs bg-slate-50/70 dark:bg-slate-900/50 animate-in slide-in-from-top-1 duration-150">
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Subtotal (DPP)</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {formatCurrencyId(subtotal, currency)}
                  </span>
                </div>

                {/* Promo ERP Selector & Active Promo Badge */}
                <div className="py-0.5">
                  {selectedPromo ? (
                    <div className="flex items-center justify-between p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60">
                      <div className="flex items-center gap-2 overflow-hidden">
                        <Tag className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <div className="truncate">
                          <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 truncate flex items-center gap-1.5">
                            <span>{selectedPromo.name}</span>
                            {selectedPromo.code && (
                              <span className="px-1 py-0.2 bg-emerald-200 dark:bg-emerald-800 text-emerald-900 dark:text-emerald-100 rounded text-[9px] font-mono">
                                {selectedPromo.code}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-mono">
                            Potongan: -{currency}
                            {discountInput.toLocaleString()}{" "}
                            {selectedPromo.type === "percentage"
                              ? `(${selectedPromo.value}%)`
                              : ""}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemovePromo();
                        }}
                        className="p-1 text-slate-400 hover:text-red-500 rounded transition"
                        title="Batalkan Promo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPromoCodeError(null);
                        setIsPromoModalOpen(true);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-dashed border-emerald-500/60 hover:border-emerald-600 bg-emerald-50/50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs font-medium transition cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5 font-semibold">
                        <Tag className="w-3.5 h-3.5 text-emerald-600" />
                        Pilih Promo ERP
                      </span>
                      <span className="text-[10px] bg-emerald-100 dark:bg-emerald-900/60 px-1.5 py-0.5 rounded text-emerald-800 dark:text-emerald-200 font-bold">
                        {promotions.length} Promo Aktif
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">
                    {selectedPromo
                      ? "Potongan Promo ERP"
                      : `Discount Manual (${currency})`}
                  </span>
                  <input
                    type="number"
                    min="0"
                    placeholder="0"
                    value={discountInput || ""}
                    disabled={!!selectedPromo}
                    onChange={(e) =>
                      setDiscountInput(
                        Math.max(0, parseFloat(e.target.value) || 0),
                      )
                    }
                    onClick={(e) => e.stopPropagation()}
                    className={`w-24 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-right font-mono text-xs focus:ring-2 focus:ring-emerald-500 outline-none ${
                      selectedPromo
                        ? "opacity-80 bg-slate-100 dark:bg-slate-900 cursor-not-allowed text-emerald-600 dark:text-emerald-400 font-bold"
                        : ""
                    }`}
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">
                    PPN / Tax Rate (%)
                  </span>
                  <input
                    type="number"
                    min="0"
                    placeholder="0"
                    value={taxPercentInput || ""}
                    disabled={cartHasSyncedTax}
                    onChange={(e) =>
                      setTaxPercentInput(
                        Math.max(0, parseFloat(e.target.value) || 0),
                      )
                    }
                    onClick={(e) => e.stopPropagation()}
                    className={`w-24 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-right font-mono text-xs focus:ring-2 focus:ring-emerald-500 outline-none ${
                      cartHasSyncedTax
                        ? "opacity-80 bg-slate-100 dark:bg-slate-900 cursor-not-allowed"
                        : ""
                    }`}
                  />
                </div>

                {taxAmount > 0 && (
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1.5 border-t border-slate-200/60 dark:border-slate-700/60">
                    <span>Nominal Pajak PPN ({effectiveTaxPercent}%):</span>
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                      {formatCurrencyId(Math.round(taxAmount), currency)}
                    </span>
                  </div>
                )}

                {roundingAmount !== 0 && (
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Pembulatan</span>
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                      {roundingAmount > 0 ? "+" : ""}
                      {formatCurrencyId(Math.round(roundingAmount), currency)}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Payment Method Header with Refresh from API */}
          <div className="flex items-center justify-between pt-1 pos-compact:pt-0 px-0.5">
            <span className="text-[11px] pos-compact:text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              Metode Pembayaran
              {erpPaymentMethods.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold ${
                    paymentMethodsSource === "erp"
                      ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                      : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {paymentMethodsSource === "erp" ? "ERP" : "Lokal"} (
                  {erpPaymentMethods.length})
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={handleRefreshPaymentMethods}
              disabled={isLoadingPaymentMethods}
              className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 hover:underline flex items-center gap-1 transition disabled:opacity-50"
              title="Ambil ulang metode pembayaran dari ERP API"
            >
              <RefreshCw
                className={`w-3 h-3 ${isLoadingPaymentMethods ? "animate-spin" : ""}`}
              />
              <span className="pos-compact:hidden">
                {isLoadingPaymentMethods ? "Memuat..." : "Ambil dari API"}
              </span>
            </button>
          </div>

          {/* Payment Mode Selector Grid */}
          <div
            className={`grid gap-1 pos-compact:gap-0.5 pt-0.5 auto-rows-fr ${
              erpPaymentMethods.length === 4
                ? "grid-cols-4"
                : erpPaymentMethods.length <= 3
                  ? "grid-cols-3"
                  : "grid-cols-5"
            }`}
          >
            {sortErpPaymentMethods(erpPaymentMethods).map((method) => {
              const mode = resolvePaymentMode(method);
              const isSelected = selectedPaymentMethod
                ? selectedPaymentMethod.id === method.id ||
                  selectedPaymentMethod.key === method.key
                : paymentMode === mode;
              const isWristband = mode === "Wristband";
              const label =
                method.name ||
                (isWristband
                  ? "Store Coin"
                  : mode === "QRIS" || (mode as string) === "UPI"
                    ? "QRIS"
                    : isManualEdcPaymentMethod(method)
                      ? "Manual EDC"
                      : mode === "Card"
                        ? "Card"
                        : mode === "Credit"
                          ? "Kredit"
                          : "CASH");

              const Icon = isWristband
                ? Nfc
                : mode === "QRIS" || (mode as string) === "UPI"
                  ? QrCode
                  : mode === "Card" ||
                      mode === "Credit" ||
                      isManualEdcPaymentMethod(method)
                    ? CreditCard
                    : Banknote;

              return (
                <button
                  key={method.id || method.key}
                  type="button"
                  onClick={() => handleSelectPaymentMethod(method)}
                  title={`${method.name} (${method.type || mode})`}
                  className={`min-h-[2.25rem] py-1.5 pos-compact:py-1 px-1 pos-compact:px-0.5 rounded-xl pos-compact:rounded-lg text-[11px] pos-compact:text-[9px] font-semibold border transition flex flex-col pos-compact:flex-row items-center justify-center gap-0.5 pos-compact:gap-1 overflow-visible ${
                    isSelected
                      ? isWristband
                        ? "bg-gradient-to-r from-orange-500 to-amber-500 text-white border-orange-500 shadow-xs"
                        : "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                      : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${isWristband && isSelected ? "text-amber-300" : ""}`}
                  />
                  <span className="w-full min-w-0 flex-1 whitespace-normal text-center leading-tight break-words [overflow-wrap:anywhere]">
                    {label}
                  </span>
                </button>
              );
            })}
          </div>

          {isManualEdcSelected && grandTotal > 0 && (
            <div className="p-2.5 pos-compact:p-1.5 rounded-xl pos-compact:rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs space-y-1.5 pos-compact:space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-amber-900 dark:text-amber-200 pos-compact:text-[11px]">
                  Ref EDC <span className="text-red-600">*</span>
                </span>
              </div>
              <input
                type="text"
                autoComplete="off"
                placeholder="Approval / RRN dari struk mesin EDC"
                value={manualEdcRefCode}
                onChange={(e) =>
                  setManualEdcRefCode(e.target.value.trimStart())
                }
                className="w-full px-2.5 py-2 pos-compact:py-1.5 pos-compact:text-xs bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 rounded-lg font-mono text-sm outline-none focus:ring-2 focus:ring-amber-500"
              />
              <p className="text-[10px] text-amber-800/80 dark:text-amber-200/70 pos-compact:hidden">
                Pembayaran manual di mesin EDC — masukkan kode referensi sebelum
                selesaikan transaksi.
              </p>
            </div>
          )}

          {/* EDC Connection Status Banner for QRIS, Card & Credit (bukan Manual EDC) */}
          {!isManualEdcSelected &&
            (paymentMode === "Card" ||
              paymentMode === "Credit" ||
              paymentMode === "QRIS") && (
              <div className="px-2.5 py-1.5 pos-compact:px-2 pos-compact:py-1 rounded-xl pos-compact:rounded-lg bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600/80 flex items-center justify-between text-[11px] pos-compact:text-[10px]">
                <div className="flex items-center gap-1.5 truncate">
                  {activeEdcConfigs.length > 0 ? (
                    <>
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                      <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                        EDC: {defaultEdc?.name || "Mesin Terhubung"}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono hidden sm:inline">
                        (
                        {defaultEdc?.connectionType === "TCP_IP"
                          ? "LAN"
                          : "USB Serial"}
                        )
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                      <span className="text-slate-500 dark:text-slate-400 truncate">
                        EDC belum ada (Mode Manual)
                      </span>
                    </>
                  )}
                </div>
                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0 ml-1">
                  {paymentMode === "QRIS" ? "QRIS EDC" : "Kartu EDC"}
                </span>
              </div>
            )}

          {/* Cash Received & Change Calculator */}
          {paymentMode === "Cash" && grandTotal > 0 && (
            <div className="p-2.5 pos-compact:p-1.5 rounded-xl pos-compact:rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 text-xs space-y-1.5 pos-compact:space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-emerald-900 dark:text-emerald-200">
                  Amount Received ({currency}):
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder={formatNumberId(grandTotal)}
                  value={receivedAmountInput}
                  onChange={(e) =>
                    setReceivedAmountInput(
                      sanitizePhoneInput(e.target.value, 15),
                    )
                  }
                  className="w-28 px-2 py-1 bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 rounded-lg text-right font-mono font-bold text-sm outline-none"
                />
              </div>
              {receivedNum > 0 && (
                <p className="text-[10px] text-emerald-800/80 dark:text-emerald-200/80 text-right font-mono">
                  Diterima: {formatNumberId(receivedNum)}
                </p>
              )}

              {receivedNum > 0 && (
                <div className="flex justify-between items-center pt-1 border-t border-emerald-200/60 dark:border-emerald-800/60 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">
                    Change Due to Customer:
                  </span>
                  <span className="font-bold font-mono text-sm text-emerald-700 dark:text-emerald-300">
                    {formatCurrencyId(changeDue, currency)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Complete Sale Button */}
          <button
            type="button"
            onClick={handleCheckout}
            disabled={
              cart.length === 0 ||
              isCheckoutProcessing ||
              (isManualEdcSelected && !manualEdcRefCode.trim()) ||
              (isManualEdcSelected && grandTotal <= 0)
            }
            className={`w-full py-3.5 pos-compact:py-2.5 rounded-2xl pos-compact:rounded-xl font-bold text-sm pos-compact:text-xs flex items-center justify-center gap-2 pos-compact:gap-1.5 shadow-lg pos-compact:shadow-md transition ${
              cart.length === 0 || isCheckoutProcessing
                ? "bg-slate-300 dark:bg-slate-700 text-slate-500 cursor-not-allowed shadow-none"
                : paymentMode === "Wristband"
                  ? "bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white shadow-orange-500/20 active:scale-[0.99]"
                  : "bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20 active:scale-[0.99]"
            }`}
          >
            {isCheckoutProcessing ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                <span className="truncate text-xs sm:text-sm">
                  {checkoutProcessingMessage}
                </span>
              </>
            ) : paymentMode === "Wristband" ? (
              <>
                <Nfc className="w-5 h-5 text-amber-200 animate-pulse" />
                <span>Bayar Store Coin</span>
              </>
            ) : (
              <>
                <CheckCircle className="w-5 h-5 pos-compact:w-4 pos-compact:h-4" />
                <span className="pos-compact:hidden">
                  Complete & Print Bill (F2)
                </span>
                <span className="hidden pos-compact:inline">
                  Selesai & Print (F2)
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Right Column: Active Cart Terminal & Checkout */}
      <div className="w-full pos-wide:w-[420px] lg:pos-wide:w-[460px] pos-wide:pos-compact:w-[360px] shrink-0 min-h-0 pos-mini:max-h-[42vh] pos-mini:min-h-[240px] flex flex-col bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
        {/* Top Search & Barcode Bar */}
        <div className="p-3.5 pos-mini:p-2.5 border-b border-slate-200 dark:border-slate-700 space-y-2.5 pos-mini:space-y-2 bg-slate-50/50 dark:bg-slate-800/80">
          {/* Scanner Status Indicator Header */}
          <div className="flex flex-col gap-1.5 pos-wide:flex-row pos-wide:items-center pos-wide:justify-between text-[11px] pos-mini:text-[10px] font-mono border-b border-slate-200/60 dark:border-slate-700/60 pb-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 pos-mini:px-1.5 max-w-full bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 rounded-full font-bold border border-emerald-500/30">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                <span className="truncate">
                  <span className="pos-mini:hidden">
                    USB Scanner Ready (Primary)
                  </span>
                  <span className="hidden pos-mini:inline">USB Scanner</span>
                </span>
              </span>
              <span className="text-slate-400 text-[10px] pos-mini:w-full pos-wide:w-auto whitespace-nowrap">
                Auto-Focus • Scan &lt;100ms
              </span>
            </div>

            {/* Keyboard Shortcuts Legend */}
            <div className="flex flex-wrap items-center gap-1 text-slate-500 dark:text-slate-400 text-[10px] shrink-0">
              <Keyboard
                className="w-3.5 h-3.5 text-slate-400 shrink-0"
                aria-hidden
              />
              <span
                className="px-1.5 py-0.5 bg-slate-200 dark:bg-slate-700 rounded font-bold"
                title="Checkout (F2)"
              >
                F2<span className="pos-mini:hidden">: Checkout</span>
              </span>
              <span
                className="px-1.5 py-0.5 bg-slate-200 dark:bg-slate-700 rounded font-bold"
                title="Focus barcode (F3)"
              >
                F3<span className="pos-mini:hidden">: Focus</span>
              </span>
              <span
                className="px-1.5 py-0.5 bg-slate-200 dark:bg-slate-700 rounded font-bold"
                title="Camera scanner (F4)"
              >
                F4<span className="pos-mini:hidden">: Camera</span>
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="relative w-full">
              <Barcode className="w-5 h-5 absolute left-3 top-2.5 text-emerald-600 dark:text-emerald-400 pointer-events-none" />
              <input
                ref={barcodeInputRef}
                type="text"
                placeholder="Scan barcode / cari produk… (F3)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    handleBarcodeScanned(searchQuery);
                  }
                }}
                className="w-full pl-10 pr-9 py-2.5 bg-white dark:bg-slate-900 border-2 border-emerald-500/50 dark:border-emerald-500/60 rounded-xl text-sm font-mono font-semibold focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 outline-none transition shadow-sm text-slate-900 dark:text-slate-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    focusBarcodeInput();
                  }}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
                  title="Clear Search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Action Buttons Column / Grid di bawah Search */}
            <div className="grid grid-cols-2 gap-2 pos-mini:gap-1.5">
              <button
                type="button"
                onClick={onOpenCameraScanner}
                className="py-2 px-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-bold text-xs flex items-center justify-center gap-1 transition border border-slate-200 dark:border-slate-600 truncate"
                title="Open Webcam Camera Scanner (Backup - F4)"
              >
                <Camera className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate">Camera (F4)</span>
              </button>

              <button
                type="button"
                onClick={() => loadRetailCatalog(true)}
                disabled={isLoadingKatalog}
                className="py-2 px-2 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 rounded-xl font-bold text-xs flex items-center justify-center gap-1 transition border border-emerald-300/60 dark:border-emerald-800 disabled:opacity-50 truncate"
                title="Sinkronisasi Produk Retail dari ERP (GET /products/all-type)"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 ${isLoadingKatalog ? "animate-spin" : ""}`}
                />
                <span className="truncate">
                  {isLoadingKatalog ? "Syncing..." : "Sync ERP"}
                </span>
              </button>
            </div>
          </div>

          {/* Category Pill Filters */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => {
                  setSelectedCategory(cat);
                  focusBarcodeInput();
                }}
                className={`px-3 py-1 rounded-xl text-xs font-medium whitespace-nowrap transition ${
                  selectedCategory === cat
                    ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold shadow-xs"
                    : "bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Product Grid Area */}
        <div className="flex-1 p-3 pos-mini:p-2 overflow-y-auto grid grid-cols-2 pos-wide:grid-cols-2 xl:grid-cols-3 gap-2.5 pos-mini:gap-2 content-start">
          {filteredProducts.length === 0 ? (
            <div className="col-span-full text-center py-12 text-slate-400 dark:text-slate-500 space-y-2">
              <Search className="w-10 h-10 mx-auto stroke-1" />
              <p className="text-sm font-medium">
                No items matched search query.
              </p>
              <p className="text-xs">
                Scan product barcode or select another category.
              </p>
            </div>
          ) : (
            <>
              {displayedProducts.map((product) => {
                const checkoutId = resolveCheckoutProductIdResolved(
                  product,
                  (p) => sqliteDB.resolveProductForCheckout(p),
                );
                const erpStock = erpStockByProductId[checkoutId];
                const isOut = product.quantity <= 0;
                const isLow = product.quantity <= (product.minStockLevel || 10);
                const formattedPrice = `${currency} ${resolveProductDisplayFinalPrice(product).toLocaleString("id-ID")}`;

                return (
                  <button
                    key={product.id}
                    onClick={() => addToCart(product)}
                    disabled={isOut}
                    className={`p-3 rounded-2xl border text-left flex flex-col justify-between transition-all duration-150 relative group ${
                      isOut
                        ? "bg-slate-100/70 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 opacity-60 cursor-not-allowed"
                        : "bg-white dark:bg-slate-800/90 border-slate-200/90 dark:border-slate-700/80 hover:border-emerald-500 dark:hover:border-emerald-500 hover:shadow-md hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer"
                    }`}
                  >
                    <div>
                      {/* Top Badges: Category & Stock Alert */}
                      <div className="flex items-center justify-between gap-1 mb-1.5">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300 truncate max-w-[110px]">
                          {product.category}
                        </span>
                        {isOut ? (
                          <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 px-1.5 py-0.5 rounded">
                            Habis
                          </span>
                        ) : isLow ? (
                          <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.5 rounded">
                            Sisa {product.quantity}
                          </span>
                        ) : null}
                        {erpStock !== undefined && (
                          <span
                            className="text-[10px] font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 px-1.5 py-0.5 rounded"
                            title="Stok ledger ERP"
                          >
                            ERP {erpStock}
                          </span>
                        )}
                      </div>

                      {/* Product Name */}
                      <h4
                        className="font-semibold text-xs text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug min-h-[2.2rem]"
                        title={product.name}
                      >
                        {product.name}
                      </h4>
                    </div>

                    {/* Bottom: Price & Stock Badge */}
                    <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between gap-1">
                      <span className="font-mono font-bold text-sm text-emerald-600 dark:text-emerald-400 truncate">
                        {formattedPrice}
                      </span>

                      <span
                        className={`text-[10px] font-medium font-mono px-2 py-0.5 rounded-full shrink-0 ${
                          isOut
                            ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                            : isLow
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                              : "bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300"
                        }`}
                      >
                        {isOut
                          ? "0"
                          : `${product.quantity} ${product.unit || "pcs"}`}
                      </span>
                    </div>
                  </button>
                );
              })}

              {filteredProducts.length > displayedProducts.length && (
                <div className="col-span-full py-2 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setDisplayLimit((prev) => prev + 60)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-xl transition"
                  >
                    Load More ({displayedProducts.length} of{" "}
                    {filteredProducts.length} items)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Dynamic UPI Payment Modal (Fallback Screen QR) */}
      <UPIPaymentModal
        isOpen={isUpiModalOpen}
        onClose={() => setIsUpiModalOpen(false)}
        onPaymentSuccess={finalizeUpiSale}
        settings={settings}
        invoiceNumber={draftInvoiceNumber || sqliteDB.getNextInvoiceNumber()}
        customerName={customerName}
        amount={grandTotal}
      />

      {/* EDC Machine Payment Modal (QRIS & Card Debit/Credit) */}
      <EdcPaymentModal
        isOpen={isEdcModalOpen}
        onClose={() => setIsEdcModalOpen(false)}
        amount={grandTotal}
        initialPaymentType={edcPaymentType}
        invoiceNumber={draftInvoiceNumber}
        customerName={customerName}
        onPaymentSuccess={finalizeEdcSale}
        onManualBypass={finalizeManualBypass}
        onSwitchToScreenQris={() => {
          setIsEdcModalOpen(false);
          setIsUpiModalOpen(true);
        }}
      />

      {/* Wristband NFC Payment Modal */}
      <WristbandPaymentModal
        isOpen={isWristbandModalOpen}
        onClose={() => setIsWristbandModalOpen(false)}
        totalIdr={grandTotal}
        rate={1000}
        invoiceNumber={draftInvoiceNumber}
        cart={cart}
        customerName={customerName}
        customerPhone={customerPhone}
        onPaymentSuccess={finalizeWristbandSale}
      />

      {/* ERP Promotion & Coupon Modal */}
      {isPromoModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden flex flex-col max-h-[85vh]">
            {/* Header */}
            <div className="p-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between bg-slate-50/70 dark:bg-slate-900/50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <Tag className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    Promo & Voucher Kasir
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-semibold">
                      ERP Live
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Pilih promo resmi outlet atau masukkan kode kupon
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPromoModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Redeem Code Section */}
            <div className="p-4 border-b border-slate-100 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-900/20">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Punya Kode Promo / Voucher?
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={promoCodeInput}
                    onChange={(e) => {
                      setPromoCodeInput(e.target.value.toUpperCase());
                      if (promoCodeError) setPromoCodeError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleApplyPromoCode();
                      }
                    }}
                    placeholder="Contoh: SAKUDISC10"
                    className={`w-full px-3 py-2 bg-white dark:bg-slate-800 border rounded-xl text-xs font-mono font-bold tracking-wider uppercase text-slate-900 dark:text-slate-100 focus:ring-2 outline-none ${
                      promoCodeError
                        ? "border-rose-500 focus:ring-rose-500"
                        : "border-slate-200 dark:border-slate-600 focus:ring-emerald-500"
                    }`}
                  />
                  {promoCodeInput && (
                    <button
                      type="button"
                      onClick={() => setPromoCodeInput("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                    >
                      &times;
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleApplyPromoCode}
                  disabled={!promoCodeInput.trim()}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Terapkan</span>
                </button>
              </div>
              {promoCodeError && (
                <p
                  className="mt-2 text-[11px] font-medium text-rose-600 dark:text-rose-400"
                  role="alert"
                >
                  {promoCodeError}
                </p>
              )}
            </div>

            {/* List Promos Section */}
            <div className="p-4 overflow-y-auto flex-1 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Promo Tersedia ({promotions.length})
                </span>
                <button
                  type="button"
                  onClick={handleRefreshPromotions}
                  disabled={isLoadingPromos}
                  className="text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${isLoadingPromos ? "animate-spin" : ""}`}
                  />
                  <span>Refresh Promo</span>
                </button>
              </div>

              {isLoadingPromos ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  <RefreshCw className="w-5 h-5 mx-auto animate-spin mb-2 text-emerald-500" />
                  Memuat promo dari ERP...
                </div>
              ) : promotions.length === 0 ? (
                <div className="py-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                  <Gift className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Tidak ada promo aktif untuk outlet ini
                  </p>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                    Kasir tetap dapat memasukkan diskon manual pada drawer
                    rincian.
                  </p>
                </div>
              ) : (
                promotions.map((promo) => {
                  const isSelected = selectedPromo?.id === promo.id;
                  const validation = PromotionApiService.validatePromo(
                    promo,
                    subtotal,
                  );
                  const discountValue = PromotionApiService.calculateDiscount(
                    promo,
                    subtotal,
                  );

                  return (
                    <div
                      key={promo.id}
                      className={`p-3.5 rounded-xl border transition-all relative ${
                        isSelected
                          ? "border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/40 ring-2 ring-emerald-500/20 shadow-xs"
                          : validation.valid
                            ? "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-emerald-300 dark:hover:border-emerald-700/60"
                            : "border-slate-200/60 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30 opacity-70"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                              {promo.name}
                            </span>
                            {promo.code && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-mono text-[10px] font-bold border border-slate-200 dark:border-slate-600">
                                {promo.code}
                              </span>
                            )}
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                promo.type === "percentage"
                                  ? "bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300"
                                  : "bg-blue-100 dark:bg-blue-950/80 text-blue-800 dark:text-blue-300"
                              }`}
                            >
                              {promo.type === "percentage"
                                ? `Diskon ${promo.value}%`
                                : `Potongan Rp${promo.value.toLocaleString()}`}
                            </span>
                          </div>

                          {promo.description && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                              {promo.description}
                            </p>
                          )}

                          <div className="flex items-center gap-3 mt-2 text-[10px] text-slate-500 dark:text-slate-400 flex-wrap">
                            {promo.min_order_amount ? (
                              <span>
                                Min. Belanja:{" "}
                                <strong className="font-mono text-slate-700 dark:text-slate-300">
                                  Rp{promo.min_order_amount.toLocaleString()}
                                </strong>
                              </span>
                            ) : (
                              <span>Tanpa Min. Belanja</span>
                            )}
                            {promo.max_discount_amount && (
                              <span>
                                Maks. Potongan:{" "}
                                <strong className="font-mono text-slate-700 dark:text-slate-300">
                                  Rp{promo.max_discount_amount.toLocaleString()}
                                </strong>
                              </span>
                            )}
                          </div>

                          {!validation.valid && (
                            <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 mt-1.5 flex items-center gap-1">
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              <span>{validation.reason}</span>
                            </p>
                          )}
                        </div>

                        <div className="shrink-0 flex flex-col items-end gap-1.5">
                          {isSelected ? (
                            <div className="flex flex-col items-end gap-1">
                              <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                                <CheckCircle className="w-3.5 h-3.5" />
                                Digunakan
                              </span>
                              <button
                                type="button"
                                onClick={handleRemovePromo}
                                className="text-[10px] text-rose-600 hover:text-rose-700 hover:underline cursor-pointer"
                              >
                                Batalkan
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleApplyPromo(promo)}
                              disabled={!validation.valid}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                                validation.valid
                                  ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs"
                                  : "bg-slate-200 dark:bg-slate-700 text-slate-400 cursor-not-allowed"
                              }`}
                            >
                              <span>Gunakan</span>
                            </button>
                          )}
                          {validation.valid && (
                            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                              -{currency}
                              {discountValue.toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="p-3 border-t border-slate-100 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Subtotal Keranjang:{" "}
                <strong className="font-mono text-slate-800 dark:text-slate-200">
                  {currency}
                  {subtotal.toLocaleString()}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setIsPromoModalOpen(false)}
                className="px-4 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
