import React, { useState, useEffect, useRef, useMemo } from "react";
import { Sale, SaleReturn, ShopSettings, Product } from "../types";
import { sqliteDB } from "../db/sqliteStorage";
import {
  RotateCcw,
  Search,
  CheckCircle2,
  Printer,
  AlertCircle,
  FileText,
  X,
  PackageCheck,
  Eye,
  Mic,
  MicOff,
  Barcode,
  Calendar,
  CreditCard,
  User,
  Phone,
  ShoppingBag,
  Filter,
  Zap,
  ArrowRightLeft,
  Clock,
  Sparkles,
  SlidersHorizontal,
  Coins,
  ChevronRight,
  Receipt,
  Lock,
  KeyRound,
  ShieldAlert,
  Check,
  RefreshCw,
  Trash2,
  Edit3,
  AlertTriangle,
  Server,
  Database,
} from "lucide-react";
import { OutletApiService } from "../services/outletApi.service";
import { SalesHistoryApiService } from "../services/salesHistoryApi.service";
import { ReturnsExchangesApiService } from "../services/returnsExchangesApi.service";

interface ReturnsExchangesViewProps {
  settings: ShopSettings;
  onViewInvoice?: (sale: Sale) => void;
  onReturnProcessed?: () => void;
}

type DateFilterType =
  | "all"
  | "today"
  | "yesterday"
  | "last7"
  | "last30"
  | "custom";
type PaymentFilterType = "all" | "Cash" | "UPI" | "Card" | "Credit";
type StatusFilterType =
  | "all"
  | "Completed"
  | "Refunded"
  | "Partially Refunded"
  | "Cancelled";

interface SearchSuggestion {
  id: string;
  invoiceNumber: string;
  customerName: string;
  amount: number;
  dateTime: string;
  matchReason: string;
  sale: Sale;
}

export const ReturnsExchangesView: React.FC<ReturnsExchangesViewProps> = ({
  settings,
  onViewInvoice,
  onReturnProcessed,
}) => {
  const currency = settings.currencySymbol || "Rp";

  // State Management
  const [sales, setSales] = useState<Sale[]>(() => sqliteDB.getSales());
  const [returns, setReturns] = useState<SaleReturn[]>(() =>
    sqliteDB.getReturns(),
  );
  const [products, setProducts] = useState<Product[]>(() =>
    sqliteDB.getProducts(),
  );
  const [isLoadingSales, setIsLoadingSales] = useState(false);
  const [isOnline, setIsOnline] = useState(true);

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [dateFilter, setDateFilter] = useState<DateFilterType>("all");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilterType>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilterType>("all");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");

  // Voice Search state
  const [isListening, setIsListening] = useState(false);

  // Return Processing modal state
  const [matchedSale, setMatchedSale] = useState<Sale | null>(null);
  const [isLoadingSaleDetail, setIsLoadingSaleDetail] = useState(false);
  const [returnReason, setReturnReason] = useState<string>("Defective / Rusak");
  const [customReasonText, setCustomReasonText] = useState("");
  const [selectedItemReturnQty, setSelectedItemReturnQty] = useState<
    Record<string, number>
  >({});
  const [isSubmittingAction, setIsSubmittingAction] = useState(false);

  // Manager PIN Modal State
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinAction, setPinAction] = useState<"void" | "revise" | null>(null);
  const [managerPin, setManagerPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [isSubmittingPin, setIsSubmittingPin] = useState(false);

  // Notification Toast state
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    type: "success" | "error" | "info";
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const showToast = (
    text: string,
    type: "success" | "error" | "info" = "info",
  ) => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  const refreshAll = () => {
    setReturns(sqliteDB.getReturns());
    setProducts(sqliteDB.getProducts());
  };

  const loadSalesData = async () => {
    setIsLoadingSales(true);
    try {
      const activeOutlet = OutletApiService.getActiveOutlet();
      const result = await SalesHistoryApiService.fetchSales({
        page: 1,
        limit: 50,
        outlet_id: activeOutlet?.id,
      });
      setSales(result.sales);
      setIsOnline(!result.isOffline);
    } catch (err) {
      console.warn("[ReturnsExchangesView] Fallback to local sales:", err);
      setSales(sqliteDB.getSales());
      setIsOnline(false);
    } finally {
      setIsLoadingSales(false);
    }
  };

  useEffect(() => {
    loadSalesData();
  }, []);

  // Keyboard Shortcuts: Ctrl+F, Esc
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        setSearchQuery("");
        setShowSuggestions(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Voice Search Handler (Web Speech API with graceful fallback)
  const toggleVoiceSearch = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert(
        "Voice Search is not supported in this browser environment. Please type your search query.",
      );
      return;
    }

    if (isListening) {
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = "en-US";

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setSearchQuery(transcript);
        setIsListening(false);
        setShowSuggestions(true);
      };

      recognition.onerror = (event: any) => {
        console.warn("Voice recognition error:", event.error);
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognition.start();
    } catch (err) {
      console.error("Failed to start voice recognition:", err);
      setIsListening(false);
    }
  };

  // Open Return Processor for a given Sale
  const openReturnProcessor = async (sale: Sale) => {
    setMatchedSale(sale);
    const initialQtyMap: Record<string, number> = {};
    (sale.items || []).forEach((it) => {
      initialQtyMap[it.productId] = 0;
    });
    setSelectedItemReturnQty(initialQtyMap);

    // If sale items are not loaded or minimal, fetch full item rincian from ERP
    if (
      !sale.items ||
      sale.items.length === 0 ||
      sale.items.some((i) => !i.productName || i.productName === "Barang POS")
    ) {
      setIsLoadingSaleDetail(true);
      try {
        const detail = await SalesHistoryApiService.fetchSaleByTrx(
          sale.invoiceNumber,
        );
        if (detail && detail.items && detail.items.length > 0) {
          const fullSale = sqliteDB.getSaleByInvoice(sale.invoiceNumber);
          if (fullSale) {
            setMatchedSale(fullSale);
            const fullQtyMap: Record<string, number> = {};
            fullSale.items.forEach((it) => {
              fullQtyMap[it.productId] = 0;
            });
            setSelectedItemReturnQty(fullQtyMap);
          }
        }
      } catch (e) {
        console.warn(
          "[ReturnsExchangesView] Failed to fetch full items detail from ERP:",
          e,
        );
      } finally {
        setIsLoadingSaleDetail(false);
      }
    }
  };

  // Barcode / Form Search submit
  const handleSearchSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const query = searchQuery.trim();
    if (!query) return;

    setShowSuggestions(false);

    // 1. Check if query directly matches a product barcode
    const matchedProductsByBarcode = products.filter(
      (p) => p.barcode && p.barcode.toLowerCase() === query.toLowerCase(),
    );

    let barcodeMatchedSales: Sale[] = [];
    if (matchedProductsByBarcode.length > 0) {
      const productIds = new Set(matchedProductsByBarcode.map((p) => p.id));
      barcodeMatchedSales = sales.filter((s) =>
        (s.items || []).some(
          (item) => productIds.has(item.productId) || item.barcode === query,
        ),
      );
    } else {
      barcodeMatchedSales = sales.filter((s) =>
        (s.items || []).some(
          (item) =>
            item.barcode && item.barcode.toLowerCase() === query.toLowerCase(),
        ),
      );
    }

    if (barcodeMatchedSales.length === 1) {
      openReturnProcessor(barcodeMatchedSales[0]);
      return;
    }

    // 2. Lookup online in ERP by Trx Code
    try {
      const erpTrx = await SalesHistoryApiService.fetchSaleByTrx(query);
      if (erpTrx && erpTrx.sale) {
        const fullSale =
          sqliteDB.getSaleByInvoice(erpTrx.sale.trx_code || query) ||
          sales.find(
            (s) => s.invoiceNumber.toLowerCase() === query.toLowerCase(),
          );
        if (fullSale) {
          openReturnProcessor(fullSale);
          return;
        }
      }
    } catch (_) {}

    // 3. Direct local invoice lookup fallback
    const exactSale = sqliteDB.getSaleByInvoice(query);
    if (exactSale) {
      openReturnProcessor(exactSale);
      return;
    }

    showToast(`Invoice atau barcode "${query}" tidak ditemukan.`, "error");
  };

  // Live Multi-Search Filtering Logic
  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return sales.filter((sale) => {
      // 1. Text Search across Invoice #, Customer Name, Phone, Items, Barcodes, Amount, Cashier
      let matchesSearch = true;
      if (q) {
        const matchInvoice = sale.invoiceNumber.toLowerCase().includes(q);
        const matchCustomer = (sale.customerName || "")
          .toLowerCase()
          .includes(q);
        const matchPhone = (sale.customerPhone || "").toLowerCase().includes(q);
        const matchCashier = (sale.cashierName || "").toLowerCase().includes(q);
        const matchAmount =
          sale.totalAmount.toString().includes(q) ||
          `${currency}${sale.totalAmount}`.includes(q);
        const matchPayment = sale.paymentMode.toLowerCase().includes(q);
        const matchItem = (sale.items || []).some(
          (item) =>
            item.productName.toLowerCase().includes(q) ||
            (item.barcode && item.barcode.toLowerCase().includes(q)),
        );

        matchesSearch =
          matchInvoice ||
          matchCustomer ||
          matchPhone ||
          matchCashier ||
          matchAmount ||
          matchPayment ||
          matchItem;
      }

      // 2. Date Filter
      let matchesDate = true;
      const saleDate = new Date(sale.dateTime);
      const now = new Date();

      if (dateFilter === "today") {
        matchesDate = saleDate.toDateString() === now.toDateString();
      } else if (dateFilter === "yesterday") {
        const yest = new Date();
        yest.setDate(now.getDate() - 1);
        matchesDate = saleDate.toDateString() === yest.toDateString();
      } else if (dateFilter === "last7") {
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(now.getDate() - 7);
        matchesDate = saleDate >= sevenDaysAgo;
      } else if (dateFilter === "last30") {
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(now.getDate() - 30);
        matchesDate = saleDate >= thirtyDaysAgo;
      } else if (dateFilter === "custom" && customStartDate && customEndDate) {
        const start = new Date(customStartDate);
        const end = new Date(customEndDate);
        end.setHours(23, 59, 59, 999);
        matchesDate = saleDate >= start && saleDate <= end;
      }

      // 3. Payment Filter
      let matchesPayment = true;
      if (paymentFilter !== "all") {
        matchesPayment = sale.paymentMode === paymentFilter;
      }

      // 4. Status Filter
      let matchesStatus = true;
      if (statusFilter !== "all") {
        matchesStatus = sale.status === statusFilter;
      }

      return matchesSearch && matchesDate && matchesPayment && matchesStatus;
    });
  }, [
    sales,
    searchQuery,
    dateFilter,
    paymentFilter,
    statusFilter,
    customStartDate,
    customEndDate,
    currency,
  ]);

  // Live Search Suggestions List (Max 6 preview results)
  const searchSuggestions = useMemo<SearchSuggestion[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];

    const results: SearchSuggestion[] = [];
    for (const sale of sales) {
      if (results.length >= 6) break;

      let reason = "";
      if (sale.invoiceNumber.toLowerCase().includes(q)) {
        reason = "Matched Invoice #";
      } else if ((sale.customerName || "").toLowerCase().includes(q)) {
        reason = `Customer: ${sale.customerName}`;
      } else if ((sale.customerPhone || "").toLowerCase().includes(q)) {
        reason = `Phone: ${sale.customerPhone}`;
      } else {
        const matchedItem = (sale.items || []).find(
          (i) =>
            i.productName.toLowerCase().includes(q) ||
            (i.barcode && i.barcode.toLowerCase().includes(q)),
        );
        if (matchedItem) {
          reason = `Item: ${matchedItem.productName}`;
        } else if (sale.totalAmount.toString().includes(q)) {
          reason = `Amount: ${currency}${sale.totalAmount}`;
        }
      }

      if (reason) {
        results.push({
          id: sale.id,
          invoiceNumber: sale.invoiceNumber,
          customerName: sale.customerName || "Walk-in Customer",
          amount: sale.totalAmount,
          dateTime: sale.dateTime,
          matchReason: reason,
          sale,
        });
      }
    }
    return results;
  }, [sales, searchQuery, currency]);

  // Quick Action Handlers
  const handleTodaySales = () => {
    setSearchQuery("");
    setDateFilter("today");
    setPaymentFilter("all");
    setStatusFilter("all");
  };

  const handleRecentInvoices = () => {
    setSearchQuery("");
    setDateFilter("all");
    setPaymentFilter("all");
    setStatusFilter("all");
  };

  const handleHighValueBills = () => {
    setSearchQuery("");
    setDateFilter("all");
    setPaymentFilter("all");
    setStatusFilter("all");
    setSales(sqliteDB.getSales().filter((s) => s.totalAmount >= 500));
  };

  const handleLastCustomer = () => {
    const all = sqliteDB.getSales();
    if (all.length > 0 && all[0].customerName) {
      setSearchQuery(all[0].customerName);
    } else {
      alert("No recent registered customer found.");
    }
  };

  const handleRepeatLastBill = () => {
    const all = sqliteDB.getSales();
    if (all.length > 0) {
      if (onViewInvoice) {
        onViewInvoice(all[0]);
      } else {
        openReturnProcessor(all[0]);
      }
    } else {
      alert("No sales found in history.");
    }
  };

  // ==========================================
  // ERP INTEGRATION ACTION HANDLERS
  // ==========================================

  /**
   * 1. POST /pos-sales/by-trx/:trx/remove-items (Koreksi Item)
   * Hanya untuk item yang belum lunas (unpaid/pending draft order).
   * Untuk transaksi Paid, ERP mewajibkan melalui Void / Revisi.
   */
  const handleRemoveItemsCorrection = async () => {
    if (!matchedSale) return;

    const itemsToCorrect = (matchedSale.items || [])
      .filter((item) => (selectedItemReturnQty[item.productId] || 0) > 0)
      .map((item) => ({
        product_id: item.productId,
        quantity: selectedItemReturnQty[item.productId],
      }));

    if (itemsToCorrect.length === 0) {
      alert(
        "Silakan pilih minimal 1 item dengan kuantitas > 0 untuk dikoreksi/dihapus.",
      );
      return;
    }

    // Jika transaksi sudah lunas (Paid), backend ERP akan menolak remove-items
    if (
      matchedSale.paymentStatus === "Paid" ||
      matchedSale.status === "Completed"
    ) {
      alert(
        "⚠️ Transaksi ini sudah berstatus PAID (Lunas).\n\n" +
          "Sesuai aturan inventory & jurnal ERP, item dari transaksi yang sudah lunas tidak dapat dihapus sebagian tanpa otorisasi pembatalan.\n\n" +
          'Silakan gunakan tombol "Void Transaksi (Manager PIN)" untuk membatalkan transaksi dan mengembalikan stok ke inventory ERP.',
      );
      return;
    }

    if (
      !confirm(
        `Konfirmasi koreksi/hapus ${itemsToCorrect.length} item dari transaksi ${matchedSale.invoiceNumber} di ERP?`,
      )
    ) {
      return;
    }

    setIsSubmittingAction(true);
    try {
      const res = await ReturnsExchangesApiService.removeItems({
        trxCode: matchedSale.invoiceNumber,
        items: itemsToCorrect,
      });

      if (!res.success) {
        alert(`Gagal mengoreksi item di ERP: ${res.message}`);
        return;
      }

      showToast(
        `Item berhasil dikoreksi dari transaksi ${matchedSale.invoiceNumber} di ERP.`,
        "success",
      );
      await loadSalesData();
      refreshAll();
      setMatchedSale(null);
    } catch (err: any) {
      alert(
        `Terjadi kesalahan: ${err?.message || "Gagal menghubungi server ERP"}`,
      );
    } finally {
      setIsSubmittingAction(false);
    }
  };

  /**
   * 2 & 3. Void Sale / Revise Sale via Manager PIN Modal
   */
  const handleOpenManagerPinModal = (action: "void" | "revise") => {
    setPinAction(action);
    setManagerPin("");
    setPinError(null);
    setShowPinModal(true);
  };

  const handleConfirmManagerPinAction = async () => {
    if (!matchedSale || !pinAction) return;

    if (!managerPin.trim()) {
      setPinError("PIN Manager / Supervisor wajib diisi");
      return;
    }

    const finalReason = customReasonText.trim() || returnReason;

    setIsSubmittingPin(true);
    setPinError(null);

    try {
      if (pinAction === "void") {
        const { resolveErpPosSaleId } =
          await import("../utils/resolveErpPosSaleId");
        const erpSaleId = await resolveErpPosSaleId(matchedSale);
        if (!erpSaleId) {
          setPinError(
            "Transaksi belum punya ID ERP. Pastikan trx sudah tersinkron (bukan hanya INV lokal) atau cari lewat kode trx ERP.",
          );
          setIsSubmittingPin(false);
          return;
        }

        const res = await ReturnsExchangesApiService.voidSale({
          saleId: erpSaleId,
          trxCode: matchedSale.invoiceNumber,
          managerPin: managerPin.trim(),
          reason: finalReason,
        });

        if (!res.success) {
          setPinError(res.message);
          setIsSubmittingPin(false);
          return;
        }

        // Sukses void di ERP
        setShowPinModal(false);
        setManagerPin("");
        setPinError(null);

        // Rekam retur lokal & perbarui SQLite
        const itemsToReturn = (matchedSale.items || []).map((it) => ({
          productId: it.productId,
          productName: it.productName,
          qty:
            (selectedItemReturnQty[it.productId] || 0) > 0
              ? selectedItemReturnQty[it.productId]
              : it.quantity,
          unitPrice: it.unitSellingPrice,
        }));
        const totalRefund = itemsToReturn.reduce(
          (sum, it) => sum + it.qty * it.unitPrice,
          0,
        );

        sqliteDB.recordReturn(
          matchedSale.id,
          itemsToReturn,
          totalRefund,
          "Defective",
        );
        window.dispatchEvent(new Event("sales_updated"));

        if (onReturnProcessed) onReturnProcessed();

        showToast(
          `Transaksi ${matchedSale.invoiceNumber} berhasil di-VOID di ERP! Stok & jurnal balik telah diproses.`,
          "success",
        );

        // Cetak Bukti Void Slip
        if (
          confirm(
            `Transaksi ${matchedSale.invoiceNumber} BERHASIL DI-VOID di server ERP!\n\nJurnal balik telah dicatat dan stok inventori telah dipulihkan.\n\nCetak Bukti Void Slip thermal sekarang?`,
          )
        ) {
          printVoidReceipt(
            matchedSale,
            itemsToReturn,
            finalReason,
            totalRefund,
          );
        }

        setMatchedSale(null);
        await loadSalesData();
        refreshAll();
      } else if (pinAction === "revise") {
        const { resolveErpPosSaleId } =
          await import("../utils/resolveErpPosSaleId");
        const erpSaleId = await resolveErpPosSaleId(matchedSale);
        if (!erpSaleId) {
          setPinError("ID penjualan ERP tidak ditemukan untuk revisi.");
          setIsSubmittingPin(false);
          return;
        }

        const res = await ReturnsExchangesApiService.reviseSale({
          saleId: erpSaleId,
          trxCode: matchedSale.invoiceNumber,
          managerPin: managerPin.trim(),
          reason: finalReason,
        });

        if (!res.success) {
          setPinError(res.message);
          setIsSubmittingPin(false);
          return;
        }

        // Sukses revise di ERP
        setShowPinModal(false);
        setManagerPin("");
        setPinError(null);

        showToast(
          `Transaksi ${matchedSale.invoiceNumber} berhasil direvisi di ERP.`,
          "success",
        );
        setMatchedSale(null);
        await loadSalesData();
        refreshAll();
      }
    } catch (err: any) {
      setPinError(
        err?.message || "Terjadi kesalahan sistem saat menghubungi ERP",
      );
    } finally {
      setIsSubmittingPin(false);
    }
  };

  /**
   * Cetak Bukti Void / Retur Resmi pada Thermal Printer
   */
  const printVoidReceipt = async (
    sale: Sale,
    items: Array<{
      productId: string;
      productName: string;
      qty: number;
      unitPrice: number;
    }>,
    reason: string,
    totalRefund: number,
  ) => {
    const isCash = sale.paymentMode === "Cash";
    const dateStr = new Date().toLocaleString("id-ID");
    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Bukti Void Transaksi</title>
  <style>
    @page { margin: 0; size: 80mm auto; }
    body {
      font-family: 'Courier New', monospace;
      font-size: 11px;
      line-height: 1.3;
      color: #000;
      margin: 0;
      padding: 8px;
      width: 72mm;
    }
    .center { text-align: center; }
    .bold { font-weight: bold; }
    .dashed { border-top: 1px dashed #000; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    .text-right { text-align: right; }
    .text-left { text-align: left; }
  </style>
</head>
<body>
  <div class="center bold" style="font-size: 13px;">${settings.shopName || "App ADVENTURE LAND"}</div>
  <div class="center" style="font-size: 10px;">${settings.address || "SakuPOS - Retail Terminal"}</div>
  <div class="center" style="font-size: 10px;">Telp: ${settings.phone || "-"}</div>
  <div class="dashed"></div>
  <div class="center bold" style="font-size: 12px; letter-spacing: 0.5px;">*** BUKTI VOID TRANSAKSI ***</div>
  <div class="center" style="font-size: 9px;">(PENGEMBALIAN STOK & JURNAL BALIK ERP)</div>
  <div class="dashed"></div>
  <table>
    <tr><td class="text-left">No. Trx</td><td class="text-right bold">${sale.invoiceNumber}</td></tr>
    <tr><td class="text-left">Waktu Void</td><td class="text-right">${dateStr}</td></tr>
    <tr><td class="text-left">Kasir</td><td class="text-right">${sale.cashierName || "Kasir"}</td></tr>
    <tr><td class="text-left">Pelanggan</td><td class="text-right">${sale.customerName || "Walk-in"}</td></tr>
    <tr><td class="text-left">Pembayaran</td><td class="text-right bold">${sale.paymentMode}</td></tr>
    <tr><td class="text-left">Otorisasi</td><td class="text-right bold">MANAGER PIN (VERIFIED)</td></tr>
    <tr><td class="text-left">Alasan</td><td class="text-right">${reason}</td></tr>
  </table>
  <div class="dashed"></div>
  <div class="bold" style="margin-bottom: 4px;">ITEM YANG DIKEMBALIKAN:</div>
  <table>
    ${items
      .map(
        (it) => `
      <tr>
        <td colspan="2" class="bold">${it.productName}</td>
      </tr>
      <tr>
        <td class="text-left">${it.qty} x ${currency} ${Number(it.unitPrice).toLocaleString("id-ID")}</td>
        <td class="text-right bold">${currency} ${(it.qty * it.unitPrice).toLocaleString("id-ID")}</td>
      </tr>
    `,
      )
      .join("")}
  </table>
  <div class="dashed"></div>
  <table>
    <tr>
      <td class="text-left bold" style="font-size: 12px;">TOTAL NILAI VOID</td>
      <td class="text-right bold" style="font-size: 12px;">${currency} ${Number(totalRefund).toLocaleString("id-ID")}</td>
    </tr>
  </table>
  <div class="dashed"></div>
  <div class="center" style="font-size: 9px; line-height: 1.4;">
    * INVENTORY RESMI ERP TELAH DIPULIHKAN *<br>
    * JURNAL AKUNTANSI DIBALIKKAN SECARA RESMI *<br>
    Simpan bukti ini sebagai arsip kasir & supervisor.<br>
    Waktu Cetak: ${dateStr}
  </div>
</body>
</html>
    `;

    if ((window as any).electronAPI?.printReceipt) {
      try {
        await (window as any).electronAPI.printReceipt({
          htmlContent,
          silent: true,
          deviceName: settings.selectedPrinter || "",
          openCashDrawer: isCash,
          paymentMode: sale.paymentMode,
        });
        return;
      } catch (e) {
        console.warn("Electron print receipt error:", e);
      }
    }

    const pWin = window.open("", "_blank", "width=450,height=650");
    if (pWin) {
      pWin.document.open();
      pWin.document.write(htmlContent);
      pWin.document.close();
      pWin.onload = () => {
        setTimeout(() => {
          pWin.focus();
          pWin.print();
          setTimeout(() => {
            try {
              pWin.close();
            } catch (_) {}
          }, 500);
        }, 250);
      };
    }
  };

  // Recent 10 Purchases for quick access
  const recentTenSales = useMemo(() => sales.slice(0, 10), [sales]);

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
            <AlertTriangle className="w-4 h-4 text-sky-600" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <RotateCcw className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              Returns, Exchanges & Void Center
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
            Terintegrasi dengan Inventory & Akuntansi Jurnal ERP. Void
            Transaksi, Revisi Transaksi & Koreksi Item dengan otorisasi Manager
            PIN.
          </p>
        </div>

        {/* Quick Keyboard Hint & Refresh */}
        <div className="flex items-center gap-2">
          <button
            onClick={loadSalesData}
            disabled={isLoadingSales}
            className="p-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl text-slate-600 dark:text-slate-300 transition"
            title="Refresh Data Transaksi dari ERP"
          >
            <RefreshCw
              className={`w-4 h-4 ${isLoadingSales ? "animate-spin text-emerald-600" : ""}`}
            />
          </button>
          <div className="flex items-center gap-2 text-[11px] font-mono bg-slate-100 dark:bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400">
            <Zap className="w-3.5 h-3.5 text-amber-500" />
            <span>
              <strong className="text-slate-800 dark:text-slate-200">
                Ctrl + F
              </strong>{" "}
              Cari Nota
            </span>
          </div>
        </div>
      </div>

      {/* Quick Actions Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
        <button
          onClick={handleTodaySales}
          className="px-3.5 py-2 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900 text-emerald-800 dark:text-emerald-300 rounded-xl text-xs font-semibold border border-emerald-200 dark:border-emerald-800 flex items-center gap-1.5 shrink-0 transition"
        >
          <Clock className="w-3.5 h-3.5 text-emerald-600" />
          Today's Sales
        </button>

        <button
          onClick={handleRecentInvoices}
          className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 shrink-0 transition"
        >
          <Receipt className="w-3.5 h-3.5 text-sky-500" />
          Recent Invoices
        </button>

        <button
          onClick={handleHighValueBills}
          className="px-3.5 py-2 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-300 rounded-xl text-xs font-semibold border border-amber-200 dark:border-amber-800 flex items-center gap-1.5 shrink-0 transition"
        >
          <Coins className="w-3.5 h-3.5 text-amber-600" />
          High Value Bills (&ge;{currency}500)
        </button>

        <button
          onClick={handleLastCustomer}
          className="px-3.5 py-2 bg-purple-50 dark:bg-purple-950/50 hover:bg-purple-100 dark:hover:bg-purple-900 text-purple-800 dark:text-purple-300 rounded-xl text-xs font-semibold border border-purple-200 dark:border-purple-800 flex items-center gap-1.5 shrink-0 transition"
        >
          <User className="w-3.5 h-3.5 text-purple-600" />
          Last Customer
        </button>

        <button
          onClick={handleRepeatLastBill}
          className="px-3.5 py-2 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900 text-indigo-800 dark:text-indigo-300 rounded-xl text-xs font-semibold border border-indigo-200 dark:border-indigo-800 flex items-center gap-1.5 shrink-0 transition"
        >
          <Eye className="w-3.5 h-3.5 text-indigo-600" />
          View Last Bill
        </button>
      </div>

      {/* Universal Multi-Search Box with Voice & Barcode Support */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs relative">
        <form onSubmit={handleSearchSubmit} className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
              <Search className="w-4 h-4 text-emerald-600" />
              Pencarian Universal No. Transaksi (Trx Code) / Barcode
            </label>
            <span className="text-[11px] text-slate-400">
              Scan barcode, ketik No. Trx (misal EMP01-261016-000001), Nama
              Konsumen, atau HP
            </span>
          </div>

          <div className="relative flex items-center">
            <Search className="w-4 h-4 absolute left-3.5 text-slate-400 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              placeholder="Scan barcode, masukkan Trx Code (EMP01-...), Nama Pelanggan, atau Produk..."
              className="w-full pl-10 pr-24 py-3 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono font-bold"
            />

            <div className="absolute right-2 flex items-center gap-1">
              {/* Voice Search Button */}
              <button
                type="button"
                onClick={toggleVoiceSearch}
                title="Voice Search"
                className={`p-2 rounded-lg text-xs transition ${
                  isListening
                    ? "bg-rose-500 text-white animate-pulse"
                    : "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300"
                }`}
              >
                {isListening ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>

              {/* Submit / Find Button */}
              <button
                type="submit"
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-xs flex items-center gap-1"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Cari</span>
              </button>
            </div>
          </div>
        </form>

        {/* Live Search Suggestions Dropdown */}
        {showSuggestions && searchSuggestions.length > 0 && (
          <div className="absolute left-5 right-5 top-[92px] z-30 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-700">
            <div className="p-2 bg-slate-50 dark:bg-slate-900 text-[10px] font-bold text-slate-400 uppercase tracking-wider flex justify-between items-center">
              <span>Rekomendasi Nota ({searchSuggestions.length})</span>
              <span>Klik untuk membuka transaksi</span>
            </div>
            {searchSuggestions.map((sugg) => (
              <button
                key={sugg.id}
                type="button"
                onClick={() => {
                  setSearchQuery(sugg.invoiceNumber);
                  setShowSuggestions(false);
                  openReturnProcessor(sugg.sale);
                }}
                className="w-full p-3 text-left hover:bg-emerald-50/70 dark:hover:bg-emerald-950/40 flex items-center justify-between transition group"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-xs text-emerald-600 dark:text-emerald-400">
                      {sugg.invoiceNumber}
                    </span>
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {sugg.customerName}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-2">
                    <span className="font-mono">
                      {currency} {Number(sugg.amount).toLocaleString("id-ID")}
                    </span>
                    <span>•</span>
                    <span>
                      {new Date(sugg.dateTime).toLocaleString("id-ID")}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded text-[10px] font-semibold">
                    {sugg.matchReason}
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-emerald-600 transition" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <SlidersHorizontal className="w-4 h-4 text-emerald-600" />
            <span>Filter Transaksi Penjualan</span>
          </div>
          <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
            Menampilkan {filteredSales.length} transaksi
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          {/* Date Filter */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Rentang Waktu
            </label>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as DateFilterType)}
              className="w-full p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-medium"
            >
              <option value="all">Semua Waktu</option>
              <option value="today">Hari Ini</option>
              <option value="yesterday">Kemarin</option>
              <option value="last7">7 Hari Terakhir</option>
              <option value="last30">30 Hari Terakhir</option>
              <option value="custom">Pilih Tanggal Manual</option>
            </select>
          </div>

          {/* Payment Method Filter */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Metode Pembayaran
            </label>
            <select
              value={paymentFilter}
              onChange={(e) =>
                setPaymentFilter(e.target.value as PaymentFilterType)
              }
              className="w-full p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-medium"
            >
              <option value="all">Semua Metode</option>
              <option value="Cash">Cash (Tunai)</option>
              <option value="UPI">QRIS</option>
              <option value="Card">Debit Card</option>
              <option value="Credit">Credit Card</option>
            </select>
          </div>

          {/* Status Filter */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Status Transaksi
            </label>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as StatusFilterType)
              }
              className="w-full p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-medium"
            >
              <option value="all">Semua Status</option>
              <option value="Completed">Completed (Selesai)</option>
              <option value="Refunded">Refunded (Retur)</option>
              <option value="Cancelled">Cancelled / Void</option>
            </select>
          </div>
        </div>

        {/* Custom Date Range Inputs */}
        {dateFilter === "custom" && (
          <div className="flex gap-3 pt-2 border-t border-slate-100 dark:border-slate-700">
            <input
              type="date"
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-slate-50 dark:bg-slate-900"
            />
            <span className="self-center text-xs font-bold text-slate-400">
              sampai
            </span>
            <input
              type="date"
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-slate-50 dark:bg-slate-900"
            />
          </div>
        )}
      </div>

      {/* ========================================================= */}
      {/* ACTIVE RETURN / VOID PROCESSOR MODAL                      */}
      {/* ========================================================= */}
      {matchedSale && (
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border-2 border-emerald-500 shadow-xl space-y-4 animate-in fade-in zoom-in duration-150">
          <div className="flex items-center justify-between border-b pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-mono font-bold text-sm rounded-lg">
                  {matchedSale.invoiceNumber}
                </span>
                <span className="text-xs text-slate-500">
                  {new Date(matchedSale.dateTime).toLocaleString("id-ID")}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    matchedSale.paymentStatus === "Paid" ||
                    matchedSale.status === "Completed"
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                      : matchedSale.status === "Cancelled"
                        ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                  }`}
                >
                  Status:{" "}
                  {matchedSale.paymentStatus === "Paid" ||
                  matchedSale.status === "Completed"
                    ? "PAID (Lunas)"
                    : matchedSale.status === "Cancelled"
                      ? "VOID / BATAL"
                      : "UNPAID / PENDING"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 font-semibold mt-1">
                Pelanggan: {matchedSale.customerName || "Walk-in Customer"} •
                HP: {matchedSale.customerPhone || "N/A"} • Kasir:{" "}
                {matchedSale.cashierName || "Kasir"}
              </p>
            </div>
            <button
              onClick={() => setMatchedSale(null)}
              className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-slate-400 hover:text-slate-600 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Banner Informasi Regulasi ERP */}
          {matchedSale.paymentStatus === "Paid" ||
          matchedSale.status === "Completed" ? (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 rounded-xl border border-amber-200 dark:border-amber-800/80 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">
                  Ketentuan Inventory & Jurnal ERP:
                </span>{" "}
                Transaksi ini telah berstatus <strong>PAID (Lunas)</strong>.
                Sesuai aturan akuntansi POS ERP, retur fisik dan pengembalian
                stok harus diproses melalui otorisasi{" "}
                <strong>Void Transaksi</strong> dengan PIN Manager untuk
                membentuk jurnal balik kas & mutasi stok masuk.
              </div>
            </div>
          ) : (
            <div className="p-3 bg-sky-50 dark:bg-sky-950/40 rounded-xl border border-sky-200 dark:border-sky-800/80 flex items-start gap-2.5 text-xs text-sky-900 dark:text-sky-200">
              <AlertCircle className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Transaksi Draft / Unpaid:</span>{" "}
                Anda dapat menggunakan fitur <strong>Koreksi Item</strong> untuk
                menghapus item sebelum pembayaran, atau melakukan Void langsung.
              </div>
            </div>
          )}

          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Alasan Void / Retur Produk
                </label>
                <select
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="Defective / Rusak">
                    Barang Cacat / Rusak (Defective)
                  </option>
                  <option value="Expired / Kadaluarsa">
                    Mendekati / Lewat Expired
                  </option>
                  <option value="Salah Input Kasir">
                    Salah Input Kasir / Salah Item
                  </option>
                  <option value="Pelanggan Batal Beli">
                    Pelanggan Batal Membeli
                  </option>
                  <option value="Retur Fisik Konsumen">
                    Retur Fisik Konsumen (Exchange)
                  </option>
                  <option value="Lainnya">Alasan Lainnya (Ketik Manual)</option>
                </select>

                {returnReason === "Lainnya" && (
                  <input
                    type="text"
                    value={customReasonText}
                    onChange={(e) => setCustomReasonText(e.target.value)}
                    placeholder="Tulis alasan void / retur di sini..."
                    className="w-full mt-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                )}
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 flex justify-between items-center">
                <div>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    Total Nilai Transaksi
                  </div>
                  <div className="text-base font-mono font-bold text-slate-800 dark:text-slate-100">
                    {currency}{" "}
                    {Number(matchedSale.totalAmount).toLocaleString("id-ID")}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    Metode Pembayaran
                  </div>
                  <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    {matchedSale.paymentMode}
                  </div>
                </div>
              </div>
            </div>

            {/* Item List Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  Daftar Barang dalam Transaksi:
                </span>
                <span className="text-[11px] text-slate-400 font-normal">
                  Pilih kuantitas item yang akan diretur / dikoreksi
                </span>
              </div>

              {isLoadingSaleDetail ? (
                <div className="py-8 text-center text-slate-400 flex flex-col items-center gap-2">
                  <RefreshCw className="w-5 h-5 animate-spin text-emerald-600" />
                  <span>
                    Mengambil rincian item transaksi dari server ERP...
                  </span>
                </div>
              ) : (
                <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold">
                      <tr>
                        <th className="p-3">Nama Produk</th>
                        <th className="p-3 text-center">Qty Beli</th>
                        <th className="p-3 text-center">Qty Retur/Koreksi</th>
                        <th className="p-3 text-right">Harga Satuan</th>
                        <th className="p-3 text-right">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                      {(matchedSale.items || []).map((item) => {
                        const returnQty =
                          selectedItemReturnQty[item.productId] || 0;
                        const subtotalRefund =
                          returnQty * item.unitSellingPrice;

                        return (
                          <tr
                            key={item.id}
                            className="hover:bg-slate-50 dark:hover:bg-slate-700/50"
                          >
                            <td className="p-3">
                              <div className="font-semibold text-slate-800 dark:text-slate-100">
                                {item.productName}
                              </div>
                              {item.barcode && (
                                <div className="text-[10px] font-mono text-slate-400">
                                  Barcode: {item.barcode}
                                </div>
                              )}
                            </td>
                            <td className="p-3 text-center font-bold text-slate-500">
                              {item.quantity}
                            </td>
                            <td className="p-3 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const current =
                                      selectedItemReturnQty[item.productId] ||
                                      0;
                                    setSelectedItemReturnQty((prev) => ({
                                      ...prev,
                                      [item.productId]: Math.max(
                                        0,
                                        current - 1,
                                      ),
                                    }));
                                  }}
                                  className="w-6 h-6 bg-slate-200 dark:bg-slate-700 rounded font-bold hover:bg-slate-300"
                                >
                                  -
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  max={item.quantity}
                                  value={returnQty}
                                  onChange={(e) => {
                                    const val = Math.min(
                                      item.quantity,
                                      Math.max(0, Number(e.target.value)),
                                    );
                                    setSelectedItemReturnQty((prev) => ({
                                      ...prev,
                                      [item.productId]: val,
                                    }));
                                  }}
                                  className="w-12 p-1 border rounded text-center font-bold text-emerald-600 bg-white dark:bg-slate-900"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const current =
                                      selectedItemReturnQty[item.productId] ||
                                      0;
                                    setSelectedItemReturnQty((prev) => ({
                                      ...prev,
                                      [item.productId]: Math.min(
                                        item.quantity,
                                        current + 1,
                                      ),
                                    }));
                                  }}
                                  className="w-6 h-6 bg-slate-200 dark:bg-slate-700 rounded font-bold hover:bg-slate-300"
                                >
                                  +
                                </button>
                              </div>
                            </td>
                            <td className="p-3 text-right font-mono text-slate-600 dark:text-slate-300">
                              {currency}{" "}
                              {Number(item.unitSellingPrice).toLocaleString(
                                "id-ID",
                              )}
                            </td>
                            <td className="p-3 text-right font-mono font-bold text-rose-600">
                              {currency}{" "}
                              {Number(subtotalRefund).toLocaleString("id-ID")}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Total Refund Summary & Operational ERP Action Buttons */}
            <div className="flex flex-col sm:flex-row justify-between items-center gap-3 pt-3 border-t border-slate-200 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 font-semibold">
                  Total Nilai Retur/Koreksi:
                </span>
                <span className="font-bold text-lg text-rose-600 font-mono">
                  {currency}{" "}
                  {Number(
                    (matchedSale.items || []).reduce(
                      (acc, item) =>
                        acc +
                        (selectedItemReturnQty[item.productId] || 0) *
                          item.unitSellingPrice,
                      0,
                    ),
                  ).toLocaleString("id-ID")}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* 1. View Invoice */}
                {onViewInvoice && (
                  <button
                    type="button"
                    onClick={() => onViewInvoice(matchedSale)}
                    className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-bold transition flex items-center gap-1.5 text-xs"
                  >
                    <Eye className="w-4 h-4 text-slate-500" />
                    <span>Lihat Nota</span>
                  </button>
                )}

                {/* 2. Koreksi Item (POST /pos-sales/by-trx/:trx/remove-items) */}
                <button
                  type="button"
                  onClick={handleRemoveItemsCorrection}
                  disabled={
                    isSubmittingAction || matchedSale.status === "Cancelled"
                  }
                  className={`px-3.5 py-2.5 rounded-xl font-bold transition flex items-center gap-1.5 text-xs border ${
                    matchedSale.status === "Cancelled"
                      ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
                      : "bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800 hover:bg-sky-100"
                  }`}
                  title="Koreksi / hapus item terpilih dari transaksi di ERP"
                >
                  <Trash2 className="w-4 h-4 text-sky-600" />
                  <span>Koreksi Item (ERP)</span>
                </button>

                {/* 3. Revisi Transaksi (POST /pos-sales/:id/revise) */}
                <button
                  type="button"
                  onClick={() => handleOpenManagerPinModal("revise")}
                  disabled={
                    isSubmittingAction || matchedSale.status === "Cancelled"
                  }
                  className={`px-3.5 py-2.5 rounded-xl font-bold transition flex items-center gap-1.5 text-xs border ${
                    matchedSale.status === "Cancelled"
                      ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
                      : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:bg-amber-100"
                  }`}
                  title="Revisi transaksi dengan otorisasi Manager PIN"
                >
                  <Edit3 className="w-4 h-4 text-amber-600" />
                  <span>Revisi Transaksi (ERP)</span>
                </button>

                {/* 4. Void Sale (POST /pos-sales/:id/void) */}
                <button
                  type="button"
                  onClick={() => handleOpenManagerPinModal("void")}
                  disabled={
                    isSubmittingAction || matchedSale.status === "Cancelled"
                  }
                  className={`px-4 py-2.5 rounded-xl font-bold shadow-md transition flex items-center gap-2 text-xs text-white ${
                    matchedSale.status === "Cancelled"
                      ? "bg-slate-400 cursor-not-allowed"
                      : "bg-rose-600 hover:bg-rose-700 shadow-rose-200 dark:shadow-none"
                  }`}
                  title="Batalkan transaksi secara resmi di ERP dengan otorisasi Manager PIN"
                >
                  <Lock className="w-4 h-4" />
                  <span>Void Transaksi (Manager PIN)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MANAGER PIN AUTHORIZATION MODAL                           */}
      {/* ========================================================= */}
      {showPinModal && matchedSale && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-800 w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden space-y-4">
            {/* Modal Header */}
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-amber-400" />
                <span className="font-bold text-sm">
                  {pinAction === "void"
                    ? "Otorisasi Void Transaksi (ERP)"
                    : "Otorisasi Revisi Transaksi (ERP)"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowPinModal(false);
                  setPinError(null);
                  setManagerPin("");
                }}
                className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              <div className="p-3 bg-rose-50 dark:bg-rose-950/40 rounded-xl border border-rose-200 dark:border-rose-900 text-xs text-rose-900 dark:text-rose-200 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-rose-600" />
                  <span>Konfirmasi Pembatalan & Jurnal Balik ERP</span>
                </div>
                <p>
                  No. Trx:{" "}
                  <strong className="font-mono">
                    {matchedSale.invoiceNumber}
                  </strong>{" "}
                  • Total:{" "}
                  <strong className="font-mono">
                    {currency}{" "}
                    {Number(matchedSale.totalAmount).toLocaleString("id-ID")}
                  </strong>
                </p>
                <p className="text-[11px] text-rose-700 dark:text-rose-300">
                  Tindakan ini akan membatalkan penjualan di ERP, mencatat
                  jurnal pembalik keuangan, dan mengembalikan stok barang ke
                  inventory ERP.
                </p>
              </div>

              {/* Input PIN Display */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Masukkan PIN Manager / Supervisor:
                </label>
                <input
                  type="password"
                  maxLength={6}
                  value={managerPin}
                  onChange={(e) => {
                    setManagerPin(e.target.value);
                    setPinError(null);
                  }}
                  autoFocus
                  placeholder="● ● ● ●"
                  className="w-full py-3 px-4 text-center text-xl font-mono tracking-widest rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-bold focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              {/* Onscreen Numpad for Touchscreen POS */}
              <div className="grid grid-cols-3 gap-2">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => {
                      if (managerPin.length < 6) {
                        setManagerPin((prev) => prev + num);
                        setPinError(null);
                      }
                    }}
                    className="py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl text-base font-bold text-slate-800 dark:text-slate-100 transition active:scale-95"
                  >
                    {num}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setManagerPin("");
                    setPinError(null);
                  }}
                  className="py-2.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold hover:bg-slate-300"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (managerPin.length < 6) {
                      setManagerPin((prev) => prev + "0");
                      setPinError(null);
                    }
                  }}
                  className="py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl text-base font-bold text-slate-800 dark:text-slate-100 transition active:scale-95"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManagerPin((prev) => prev.slice(0, -1));
                    setPinError(null);
                  }}
                  className="py-2.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold hover:bg-slate-300"
                >
                  ⌫
                </button>
              </div>

              {/* Error Display */}
              {pinError && (
                <div className="p-3 bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200 rounded-xl text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{pinError}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowPinModal(false);
                    setPinError(null);
                    setManagerPin("");
                  }}
                  className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmManagerPinAction}
                  disabled={isSubmittingPin || !managerPin.trim()}
                  className={`flex-1 py-2.5 rounded-xl text-xs font-bold text-white transition flex items-center justify-center gap-1.5 shadow-md ${
                    isSubmittingPin || !managerPin.trim()
                      ? "bg-rose-400 cursor-not-allowed"
                      : "bg-rose-600 hover:bg-rose-700"
                  }`}
                >
                  {isSubmittingPin ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Memproses ERP...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>
                        Konfirmasi & Eksekusi{" "}
                        {pinAction === "void" ? "Void" : "Revisi"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recent Purchases Quick Access Grid (Latest 10 Sales) */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
            <Clock className="w-4 h-4 text-emerald-600" />
            Transaksi Terakhir (Klik Cepat untuk Retur / Void)
          </h3>
          <span className="text-[11px] text-slate-400">
            Klik nota untuk memproses retur atau void
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {recentTenSales.map((sale) => (
            <div
              key={sale.id}
              onClick={() => openReturnProcessor(sale)}
              className="p-3 bg-slate-50 dark:bg-slate-900 hover:bg-emerald-50/80 dark:hover:bg-emerald-950/40 border border-slate-200 dark:border-slate-700 hover:border-emerald-300 rounded-xl cursor-pointer transition space-y-1.5 group"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-xs text-emerald-600 dark:text-emerald-400 group-hover:underline">
                  {sale.invoiceNumber}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                    sale.status === "Completed"
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                      : sale.status === "Cancelled"
                        ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                        : "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300"
                  }`}
                >
                  {sale.status === "Cancelled" ? "VOID" : sale.paymentMode}
                </span>
              </div>

              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                {sale.customerName || "Walk-in Customer"}
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-slate-200/60 dark:border-slate-800 text-[11px]">
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                  {currency} {Number(sale.totalAmount).toLocaleString("id-ID")}
                </span>
                <span className="text-[10px] text-slate-400">
                  {(sale.items || []).length} items
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Filtered Search Results Grid / Cards */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-700 font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center justify-between">
          <span>Daftar Transaksi Penjualan ({filteredSales.length})</span>
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="text-xs font-semibold text-rose-600 hover:underline flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              Reset Pencarian
            </button>
          )}
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredSales.length === 0 ? (
            <div className="col-span-full py-12 text-center text-slate-400 text-xs space-y-2">
              <Search className="w-8 h-8 mx-auto text-slate-300" />
              <p>
                Tidak ada transaksi yang cocok. Silakan ubah kata kunci atau
                filter pencarian.
              </p>
            </div>
          ) : (
            filteredSales.map((sale) => (
              <div
                key={sale.id}
                className="bg-slate-50 dark:bg-slate-900/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 space-y-3 hover:shadow-sm transition"
              >
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2">
                  <div className="space-y-0.5">
                    <span className="font-mono font-bold text-sm text-emerald-600 dark:text-emerald-400">
                      {sale.invoiceNumber}
                    </span>
                    <div className="text-[10px] text-slate-400">
                      {new Date(sale.dateTime).toLocaleString("id-ID")}
                    </div>
                  </div>

                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      sale.status === "Completed"
                        ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300"
                        : sale.status === "Refunded"
                          ? "bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-300"
                          : sale.status === "Cancelled"
                            ? "bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300"
                            : "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
                    }`}
                  >
                    {sale.status === "Cancelled" ? "VOID" : sale.status}
                  </span>
                </div>

                <div className="text-xs space-y-1 text-slate-700 dark:text-slate-300">
                  <div className="flex justify-between font-semibold">
                    <span>Pelanggan:</span>
                    <span>{sale.customerName || "Walk-in Customer"}</span>
                  </div>

                  {sale.customerPhone && (
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>HP:</span>
                      <span className="font-mono">{sale.customerPhone}</span>
                    </div>
                  )}

                  <div className="flex justify-between font-semibold">
                    <span>Kasir:</span>
                    <span>{sale.cashierName || "Kasir"}</span>
                  </div>

                  <div className="flex justify-between font-mono font-bold text-slate-900 dark:text-slate-100 pt-1 border-t border-slate-200 dark:border-slate-800">
                    <span>Total Transaksi:</span>
                    <span>
                      {currency}{" "}
                      {Number(sale.totalAmount).toLocaleString("id-ID")} (
                      {sale.paymentMode})
                    </span>
                  </div>

                  {/* Sample Items preview pill tag */}
                  <div className="pt-1.5 flex flex-wrap gap-1">
                    {(sale.items || []).map((item) => (
                      <span
                        key={item.id}
                        className="px-1.5 py-0.5 bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded text-[9px] font-medium"
                      >
                        {item.productName} ({item.quantity})
                      </span>
                    ))}
                  </div>
                </div>

                {/* Card Action Buttons */}
                <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/80">
                  {onViewInvoice && (
                    <button
                      type="button"
                      onClick={() => onViewInvoice(sale)}
                      className="flex-1 py-1.5 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 text-slate-800 dark:text-slate-200 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition"
                    >
                      <Eye className="w-3.5 h-3.5 text-slate-500" />
                      Lihat
                    </button>
                  )}

                  {onViewInvoice && (
                    <button
                      type="button"
                      onClick={() => onViewInvoice(sale)}
                      className="py-1.5 px-3 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 border border-emerald-200 dark:border-emerald-800 transition"
                      title="Print Invoice"
                    >
                      <Printer className="w-3.5 h-3.5 text-emerald-600" />
                      Cetak
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openReturnProcessor(sale)}
                    className="flex-1 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1 shadow-xs transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Retur / Void
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Return Vouchers History Table */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-xs">
        <div className="p-4 border-b font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center justify-between">
          <span>Log Riwayat Voucher Retur & Void Fisik</span>
          <span className="text-xs font-mono text-slate-400">
            {returns.length} Total Riwayat
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 font-semibold uppercase tracking-wider text-[10px]">
                <th className="py-3 px-4">No. Retur</th>
                <th className="py-3 px-4">No. Trx Asal</th>
                <th className="py-3 px-4">Pelanggan</th>
                <th className="py-3 px-4">Alasan</th>
                <th className="py-3 px-4 text-right">Nilai Retur</th>
                <th className="py-3 px-4 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-slate-700 dark:text-slate-300">
              {returns.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    Belum ada riwayat retur voucher atau void tercatat.
                  </td>
                </tr>
              ) : (
                returns.map((ret) => (
                  <tr
                    key={ret.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-700/40 transition"
                  >
                    <td className="py-3 px-4 font-mono font-bold text-rose-600">
                      {ret.returnInvoiceNumber}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold">
                      {ret.originalInvoiceNumber}
                    </td>
                    <td className="py-3 px-4">{ret.customerName}</td>
                    <td className="py-3 px-4 font-medium">{ret.reason}</td>
                    <td className="py-3 px-4 text-right font-bold text-rose-600 font-mono">
                      {currency}{" "}
                      {Number(ret.refundAmount).toLocaleString("id-ID")}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <button
                        onClick={() => {
                          const sale = sqliteDB.getSaleByInvoice(
                            ret.originalInvoiceNumber,
                          );
                          if (sale && onViewInvoice) {
                            onViewInvoice(sale);
                          } else {
                            alert(
                              `Rincian nota untuk ${ret.originalInvoiceNumber} tidak ditemukan.`,
                            );
                          }
                        }}
                        className="px-2.5 py-1 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition"
                      >
                        <Printer className="w-3.5 h-3.5 text-emerald-600" />
                        Cetak Nota
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
