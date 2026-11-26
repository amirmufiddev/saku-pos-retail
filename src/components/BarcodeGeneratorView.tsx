import React, { useState, useEffect, useRef, useMemo } from "react";
import { Product, ShopSettings } from "../types";
import { sqliteDB } from "../db/sqliteStorage";
import { ProductApiService } from "../services/productApi.service";
import { LabelDesignerModal } from "./LabelDesignerModal";
import {
  Barcode as BarcodeIcon,
  Printer,
  Sparkles,
  RefreshCw,
  LayoutGrid,
  Sliders,
  Search,
  CheckCircle2,
  Info,
  Tag,
  Package,
  Download,
} from "lucide-react";
import JsBarcode from "jsbarcode";
import { jsPDF } from "jspdf";

interface BarcodeGeneratorViewProps {
  products: Product[];
  selectedProductForLabel: Product | null;
  settings: ShopSettings;
}

const StickerItem: React.FC<{
  shopName: string;
  name: string;
  sku?: string;
  barcode: string;
  price: number | string;
  currency: string;
  template?: "orange_tag" | "classic" | "rack_designer";
}> = ({
  shopName,
  name,
  sku,
  barcode,
  price,
  currency,
  template = "orange_tag",
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const numPrice =
    typeof price === "number"
      ? price
      : parseFloat(String(price).replace(/[^0-9]/g, "")) || 0;
  const formattedPrice = numPrice.toLocaleString("id-ID");

  useEffect(() => {
    if (svgRef.current && barcode) {
      try {
        JsBarcode(svgRef.current, barcode, {
          format: "CODE128",
          width: 1.1,
          height: 24,
          displayValue: true,
          fontSize: 8,
          margin: 1,
          background: "#ffffff",
          lineColor: "#000000",
        });
      } catch (err) {
        console.error("Barcode error", err);
      }
    }
  }, [barcode]);

  if (template === "rack_designer") {
    return (
      <div className="bg-[#FF5500] text-black rounded-xl p-3 shadow-sm border border-[#e04b00] flex flex-col justify-between break-inside-avoid font-sans min-h-[145px] select-none text-left relative overflow-hidden">
        <div>
          <div className="bg-black text-white px-2.5 py-1.5 rounded-md text-center font-black text-xs uppercase tracking-wide leading-tight line-clamp-2 shadow-xs">
            {name}
          </div>
        </div>

        {/* Polos / Clean orange middle body */}
        <div className="flex-1" />

        <div className="flex items-baseline justify-end text-black font-black pt-1">
          <span className="text-sm font-bold mr-1">Rp</span>
          <span className="text-2xl font-black tracking-tight">
            {formattedPrice}
          </span>
        </div>
      </div>
    );
  }

  if (template === "orange_tag") {
    return (
      <div className="bg-[#FF5500] text-black rounded-lg p-2.5 shadow-sm border border-[#e04b00] flex flex-col justify-between break-inside-avoid font-sans min-h-[145px] select-none text-left">
        {/* Top Black Header Box */}
        <div>
          <div className="bg-black text-white px-2 py-1.5 rounded-xs text-center font-black text-[11px] tracking-wide uppercase leading-tight line-clamp-2 shadow-xs">
            {name}
          </div>
          {sku && (
            <div className="text-[8.5px] font-bold text-black/80 text-center mt-1 truncate">
              SKU: {sku}
            </div>
          )}
        </div>

        {/* Barcode Box */}
        <div className="my-1 bg-white p-1 rounded flex justify-center items-center shadow-xs">
          <svg ref={svgRef} className="max-w-full h-auto" />
        </div>

        {/* Big Price Display (Bottom Right) */}
        <div className="flex items-baseline justify-end text-black font-black pt-0.5">
          <span className="text-xs font-bold mr-1">Rp</span>
          <span className="text-xl font-black tracking-tight">
            {formattedPrice}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="p-2.5 bg-white text-black rounded-lg border border-slate-300 shadow-2xs text-center font-sans text-xs flex flex-col justify-between break-inside-avoid">
      <div>
        <p className="font-bold text-[10px] text-slate-700 tracking-tight uppercase truncate">
          {shopName}
        </p>
        <p className="font-semibold text-[11px] truncate leading-tight mt-0.5">
          {name}
        </p>
        {sku && (
          <p className="text-[8.5px] text-slate-500 font-mono">SKU: {sku}</p>
        )}
      </div>

      <div className="my-1 flex justify-center">
        <svg ref={svgRef} className="max-w-full h-auto" />
      </div>

      <p className="font-black text-xs font-mono text-slate-900">
        PRICE: {currency}
        {formattedPrice}
      </p>
    </div>
  );
};

export const BarcodeGeneratorView: React.FC<BarcodeGeneratorViewProps> = ({
  products: initialProducts,
  selectedProductForLabel,
  settings,
}) => {
  const [productList, setProductList] = useState<Product[]>(() => {
    return initialProducts && initialProducts.length > 0
      ? initialProducts
      : sqliteDB.getProducts();
  });

  const [selectedProductId, setSelectedProductId] = useState<string>(
    selectedProductForLabel
      ? selectedProductForLabel.id
      : initialProducts[0]?.id || "",
  );

  const [searchTerm, setSearchTerm] = useState<string>("");
  const [customBarcode, setCustomBarcode] = useState<string>("");
  const [customName, setCustomName] = useState<string>("");
  const [customPrice, setCustomPrice] = useState<string>("");
  const [copies, setCopies] = useState<number>(12);
  const [template, setTemplate] = useState<
    "orange_tag" | "classic" | "rack_designer"
  >("orange_tag");

  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncToast, setSyncToast] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [isDesignerModalOpen, setIsDesignerModalOpen] =
    useState<boolean>(false);

  const barcodeSvgRef = useRef<SVGSVGElement | null>(null);
  const currency = settings.currencySymbol || "Rp";

  const activeProduct = productList.find((p) => p.id === selectedProductId);

  const displayBarcode = activeProduct
    ? activeProduct.barcode
    : customBarcode || "8990000001001";
  const displayName = activeProduct
    ? activeProduct.name
    : customName || "T-SHIRT (CURRENTLY SUNBATHING)";
  const displaySku = activeProduct ? activeProduct.sku : "";
  const displayPrice = activeProduct
    ? activeProduct.sellingPrice
    : parseFloat(customPrice) || 110000;
  const formattedDisplayPrice = displayPrice.toLocaleString("id-ID");

  // Filtered product options based on search term
  const filteredProducts = useMemo(() => {
    if (!searchTerm.trim()) return productList;
    const q = searchTerm.toLowerCase();
    return productList.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.category && p.category.toLowerCase().includes(q)),
    );
  }, [productList, searchTerm]);

  useEffect(() => {
    if (selectedProductForLabel) {
      setSelectedProductId(selectedProductForLabel.id);
    }
  }, [selectedProductForLabel]);

  useEffect(() => {
    if (barcodeSvgRef.current && displayBarcode) {
      try {
        JsBarcode(barcodeSvgRef.current, displayBarcode, {
          format: "CODE128",
          width: 1.3,
          height: 30,
          displayValue: true,
          fontSize: 9,
          margin: 2,
          background: "#ffffff",
          lineColor: "#000000",
        });
      } catch (err) {
        console.error("Barcode rendering error", err);
      }
    }
  }, [displayBarcode, selectedProductId, template]);

  // Sync Barcode / SKU data from ERP master (GET /products/all-type)
  const handleSyncErp = async () => {
    setIsSyncing(true);
    setSyncToast(null);
    try {
      const res = await ProductApiService.fetchRetailProducts();
      setProductList(res.products);
      if (res.products.length > 0 && !selectedProductId) {
        setSelectedProductId(res.products[0].id);
      }
      setSyncToast({
        ok: true,
        text: `Berhasil sinkronisasi ${res.count} master barcode & produk retail dari ERP (${res.isOffline ? "Offline Cache" : "ERP Cloud Live"}).`,
      });
    } catch (err: any) {
      console.error("Error syncing products for barcode generator", err);
      setSyncToast({
        ok: false,
        text: err?.message || "Gagal memuat master barcode dari ERP Cloud.",
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveRackPdf = () => {
    try {
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
      });

      const pageWidth = 210;
      const pageHeight = 297;
      const margin = 10;
      const spacingX = 4;
      const spacingY = 4;

      const cardW = 65;
      const cardH = 42;

      const cols = Math.max(
        1,
        Math.floor((pageWidth - margin * 2 + spacingX) / (cardW + spacingX)),
      );
      const rows = Math.max(
        1,
        Math.floor((pageHeight - margin * 2 + spacingY) / (cardH + spacingY)),
      );
      const perPage = cols * rows;

      // Determine items to print (Support ALL products)
      const itemsToPrint: Array<{ name: string; price: number }> = [];
      if (selectedProductId === "ALL") {
        const sourceProducts =
          filteredProducts.length > 0 ? filteredProducts : productList;
        for (const p of sourceProducts) {
          itemsToPrint.push({ name: p.name, price: p.sellingPrice });
        }
      } else {
        for (let i = 0; i < copies; i++) {
          itemsToPrint.push({ name: displayName, price: displayPrice });
        }
      }

      let currentCard = 0;
      let pageNumber = 1;

      while (currentCard < itemsToPrint.length) {
        if (pageNumber > 1) {
          doc.addPage("a4", "portrait");
        }

        const cardsOnThisPage = Math.min(
          perPage,
          itemsToPrint.length - currentCard,
        );

        for (let i = 0; i < cardsOnThisPage; i++) {
          const item = itemsToPrint[currentCard + i];
          const colIndex = i % cols;
          const rowIndex = Math.floor(i / cols);

          const x = margin + colIndex * (cardW + spacingX);
          const y = margin + rowIndex * (cardH + spacingY);

          // Orange background
          doc.setFillColor(255, 85, 0);
          doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, "F");
          doc.setDrawColor(224, 75, 0);
          doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, "S");

          // Header: Black banner with product name
          const headerH = 12;
          doc.setFillColor(0, 0, 0);
          doc.roundedRect(x + 2, y + 2, cardW - 4, headerH, 1.2, 1.2, "F");

          doc.setTextColor(255, 255, 255);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(8);
          const nameLines = doc.splitTextToSize(
            item.name.toUpperCase(),
            cardW - 6,
          );
          doc.text(
            nameLines.slice(0, 2),
            x + cardW / 2,
            y + 2 + headerH / 2 + 0.8,
            { align: "center", baseline: "middle" },
          );

          // Polos (Tanpa SKU, Tanpa Shop Name / toko)

          // Price: Big and bold at bottom right
          doc.setTextColor(0, 0, 0);
          doc.setFont("helvetica", "bold");
          const priceY = y + cardH - 4;
          doc.setFontSize(9);
          const priceStr = item.price.toLocaleString("id-ID");
          const pWidth = doc.getTextWidth(priceStr);
          doc.text("Rp", x + cardW - 4 - pWidth - 2.5, priceY);

          doc.setFontSize(16);
          doc.text(priceStr, x + cardW - 4, priceY, { align: "right" });
        }

        currentCard += cardsOnThisPage;
        pageNumber++;
      }

      const filePrefix =
        selectedProductId === "ALL"
          ? "Rack-Labels-ALL-PRODUCTS"
          : `Rack-Label-${displayName.replace(/[^a-zA-Z0-9]/g, "_").substring(0, 20)}`;
      doc.save(`${filePrefix}.pdf`);
    } catch (err) {
      console.error("Failed to generate rack label PDF", err);
      alert("Gagal membuat file PDF label rak.");
    }
  };

  const handlePrintLabels = async () => {
    if (template === "rack_designer") {
      handleSaveRackPdf();
      return;
    }
    // 1. Direct silent printing in Electron desktop app (no printer picker dialog)
    if (window.electronAPI?.printReceipt) {
      try {
        const res = await window.electronAPI.printReceipt({ silent: true });
        if (res.success) {
          return;
        }
      } catch (e) {
        console.warn(
          "Electron silent print error, falling back to popup print:",
          e,
        );
      }
    }

    // 2. Popup window print for browser fallback
    const printWindow = window.open("", "_blank");
    if (printWindow) {
      const stickersHtml = Array.from({ length: copies })
        .map(() => {
          if (template === "orange_tag") {
            return `
            <div style="
              width: 65mm;
              height: 42mm;
              background-color: #FF5500 !important;
              color: #000;
              padding: 2.5mm;
              border-radius: 4px;
              box-sizing: border-box;
              display: flex;
              flex-direction: column;
              justify-content: space-between;
              font-family: Arial, Helvetica, sans-serif;
              page-break-inside: avoid;
              break-inside: avoid;
              border: 1px solid #e04b00;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            ">
              <div>
                <div style="
                  background-color: #000000;
                  color: #ffffff;
                  padding: 1.5mm 1mm;
                  text-align: center;
                  font-size: 10.5px;
                  font-weight: 900;
                  text-transform: uppercase;
                  border-radius: 2px;
                  line-height: 1.2;
                  letter-spacing: 0.3px;
                  overflow: hidden;
                ">${displayName}</div>
                ${
                  displaySku
                    ? `
                  <div style="font-size: 8px; font-weight: bold; text-align: center; color: #111; margin-top: 1mm;">
                    SKU: ${displaySku}
                  </div>
                `
                    : ""
                }
              </div>

              <div style="
                background-color: #ffffff;
                padding: 1mm;
                border-radius: 4px;
                display: flex;
                justify-content: center;
                align-items: center;
                margin: 1.5mm 0;
              ">
                <svg class="barcode-svg" data-code="${displayBarcode}"></svg>
              </div>

              <div style="
                display: flex;
                align-items: baseline;
                justify-content: flex-end;
                font-weight: 900;
                color: #000000;
                padding-top: 1mm;
              ">
                <span style="font-size: 12px; font-weight: bold; margin-right: 3px;">Rp</span>
                <span style="font-size: 22px; font-weight: 900; letter-spacing: -0.5px;">${formattedDisplayPrice}</span>
              </div>
            </div>
          `;
          }
          return `
          <div style="
            width: 58mm;
            height: 38mm;
            padding: 3mm;
            border: 1px solid #000;
            box-sizing: border-box;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: space-between;
            text-align: center;
            font-family: Arial, sans-serif;
            background: #fff;
            color: #000;
            page-break-inside: avoid;
            break-inside: avoid;
          ">
            <div>
              <div style="font-size: 10px; font-weight: bold; text-transform: uppercase;">${settings.shopName || "SakuPOS - Retail"}</div>
              <div style="font-size: 11px; font-weight: 600; margin: 2px 0;">${displayName}</div>
              ${displaySku ? `<div style="font-size: 8px; color: #444;">SKU: ${displaySku}</div>` : ""}
            </div>
            <svg class="barcode-svg" data-code="${displayBarcode}"></svg>
            <div style="font-size: 11px; font-weight: bold; font-family: monospace;">PRICE: Rp${formattedDisplayPrice}</div>
          </div>
        `;
        })
        .join("");

      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>Price Tag Barcode Label Print</title>
            <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js"></script>
            <style>
              @page { margin: 5mm; size: auto; }
              body { margin: 5mm; padding: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
              .grid {
                display: grid;
                grid-template-columns: repeat(3, 1fr);
                gap: 4mm;
              }
              @media print {
                body { margin: 0; }
                .grid { gap: 3mm; }
              }
            </style>
          </head>
          <body>
            <div class="grid">${stickersHtml}</div>
            <script>
              window.onload = function() {
                document.querySelectorAll('.barcode-svg').forEach(function(el) {
                  try {
                    JsBarcode(el, el.getAttribute('data-code'), {
                      format: "CODE128",
                      width: 1.2,
                      height: 26,
                      displayValue: true,
                      fontSize: 9,
                      margin: 1,
                      background: "#ffffff",
                      lineColor: "#000000"
                    });
                  } catch(e){}
                });
                setTimeout(function() {
                  window.print();
                  window.close();
                }, 350);
              };
            </script>
          </body>
        </html>
      `);
      printWindow.document.close();
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Toast Feedback */}
      {syncToast && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            syncToast.ok
              ? "bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200"
              : "bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="font-medium">{syncToast.text}</span>
          </div>
          <button
            onClick={() => setSyncToast(null)}
            className="p-1 hover:opacity-75"
          >
            &times;
          </button>
        </div>
      )}

      {/* Header */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <BarcodeIcon className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
            Barcode & Price Tag Studio Designer
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Cetak Label Harga Orange POP App & Tag Klasik dari master produk ERP
            (
            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
              {productList.length} SKU terdaftar
            </span>
            ).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-stretch sm:self-auto">
          {/* Sync Button */}
          <button
            type="button"
            onClick={handleSyncErp}
            disabled={isSyncing}
            className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold rounded-xl text-xs flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
            title="Tarik master barcode & SKU terbaru dari ERP (GET /products/all-type)"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`}
            />
            <span>{isSyncing ? "Syncing..." : "Sync Barcode ERP"}</span>
          </button>

          {/* Custom Size Modal Launcher */}
          <button
            type="button"
            onClick={() => setIsDesignerModalOpen(true)}
            className="px-3.5 py-2.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold rounded-xl text-xs flex items-center gap-2 transition cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Custom Ukuran (mm)</span>
          </button>

          {/* Print / Save PDF Button */}
          {template === "rack_designer" ? (
            <button
              onClick={handleSaveRackPdf}
              className="px-5 py-2.5 bg-gradient-to-r from-orange-600 to-[#FF5500] hover:brightness-110 text-white font-bold rounded-xl shadow-md text-xs flex items-center gap-2 transition cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>
                {selectedProductId === "ALL"
                  ? `Save PDF Rack Labels (Semua ${filteredProducts.length} Produk)`
                  : `Save PDF Rack Sheet (${copies} Tag)`}
              </span>
            </button>
          ) : (
            <button
              onClick={handlePrintLabels}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md text-xs flex items-center gap-2 transition cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              {selectedProductId === "ALL"
                ? `Cetak Sheet (${filteredProducts.length} Produk)`
                : `Cetak Sheet (${copies} Label)`}
            </button>
          )}
        </div>
      </div>

      {/* Info Banner: Data Barcode dari ERP vs Layout di FE */}
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-700 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300">
        <Info className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-bold text-slate-800 dark:text-slate-100">
            Arsitektur Barcode Studio: ERP Master Barcode + Local Frontend
            Layout
          </p>
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
            Data master produk, SKU, barcode, dan harga resmi diambil langsung
            dari ERP Cloud via{" "}
            <span className="font-mono text-indigo-600 dark:text-indigo-400">
              GET /products/all-type
            </span>
            . Tata letak stiker (Orange POP / Classic), render grafis Code128,
            dan perintah cetak thermal dijalankan sepenuhnya secara lokal di
            sisi terminal POS.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Controls (5 Cols) */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-4">
          <h3 className="font-bold text-sm text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 pb-2 flex items-center justify-between">
            <span>Konfigurasi Label Produk</span>
            {activeProduct?.sku && (
              <span className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                SKU: {activeProduct.sku}
              </span>
            )}
          </h3>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Desain Template Label
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setTemplate("orange_tag")}
                className={`py-2 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                  template === "orange_tag"
                    ? "bg-[#FF5500] text-black border-[#FF5500] shadow-xs ring-2 ring-[#FF5500]/40"
                    : "bg-slate-50 dark:bg-slate-900 text-slate-600 border-slate-200 dark:border-slate-700"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Orange Tag</span>
              </button>

              <button
                type="button"
                onClick={() => setTemplate("classic")}
                className={`py-2 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                  template === "classic"
                    ? "bg-slate-800 text-white border-slate-800 shadow-xs ring-2 ring-slate-800/40"
                    : "bg-slate-50 dark:bg-slate-900 text-slate-600 border-slate-200 dark:border-slate-700"
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Classic White</span>
              </button>

              <button
                type="button"
                onClick={() => setTemplate("rack_designer")}
                className={`py-2 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                  template === "rack_designer"
                    ? "bg-gradient-to-r from-orange-600 to-[#FF5500] text-white border-orange-600 shadow-md ring-2 ring-orange-500/50"
                    : "bg-slate-50 dark:bg-slate-900 text-slate-600 border-slate-200 dark:border-slate-700"
                }`}
              >
                <Tag className="w-3.5 h-3.5" />
                <span>Rack Designer</span>
              </button>
            </div>
          </div>

          {/* Search Filter for Products */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Cari & Pilih Produk dari Master ERP
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Cari berdasarkan nama, SKU, atau barcode..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-8.5 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 outline-none focus:border-emerald-500"
              />
            </div>

            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-bold text-slate-800 dark:text-slate-100 outline-none"
            >
              <option value="ALL">
                📦 SEMUA PRODUK / ALL ({filteredProducts.length} Produk)
              </option>
              <option value="">-- Custom Entry (Input Manual) --</option>
              {filteredProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.sku ? `[${p.sku}]` : ""} - (Rp
                  {p.sellingPrice.toLocaleString("id-ID")} | {p.barcode})
                </option>
              ))}
            </select>
            {filteredProducts.length === 0 && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 italic">
                Tidak ada produk cocok dengan pencarian "{searchTerm}".
              </p>
            )}
          </div>

          {!selectedProductId && (
            <div className="space-y-3 pt-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nama Produk Label
                </label>
                <input
                  type="text"
                  placeholder="e.g. T-SHIRT (CURRENTLY SUNBATHING)"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Kode Barcode
                  </label>
                  <input
                    type="text"
                    placeholder="8990000001001"
                    value={customBarcode}
                    onChange={(e) => setCustomBarcode(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Harga Display (Rp)
                  </label>
                  <input
                    type="number"
                    placeholder="110000"
                    value={customPrice}
                    onChange={(e) => setCustomPrice(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Jumlah Cetak Label (Per Sheet Halaman)
            </label>
            <select
              value={copies}
              onChange={(e) => setCopies(parseInt(e.target.value))}
              className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-bold"
            >
              <option value={6}>6 Label per Halaman</option>
              <option value={12}>12 Label per Halaman</option>
              <option value={24}>24 Label per Halaman</option>
              <option value={40}>40 Label per Halaman</option>
            </select>
          </div>

          <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 text-center space-y-2">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
              Preview Single Label Live
            </span>

            {template === "rack_designer" ? (
              <div className="bg-[#FF5500] text-black rounded-xl p-3.5 shadow-md border-2 border-[#FF5500] max-w-[240px] mx-auto text-left flex flex-col justify-between font-sans min-h-[145px] select-none relative overflow-hidden">
                <div>
                  <div className="bg-black text-white px-2.5 py-1.5 rounded-md text-center font-black text-xs uppercase tracking-wide leading-tight line-clamp-2 shadow-xs">
                    {selectedProductId === "ALL"
                      ? activeProduct?.name || "SEMUA PRODUK RAK"
                      : displayName}
                  </div>
                </div>

                {/* Polos / Clean orange middle body */}
                <div className="flex-1 min-h-[35px] flex items-center justify-center">
                  {selectedProductId === "ALL" && (
                    <span className="text-[10px] font-bold text-black/70 bg-black/10 px-2 py-0.5 rounded">
                      Mode Semua Produk ({filteredProducts.length} Item)
                    </span>
                  )}
                </div>

                <div className="flex items-baseline justify-end text-black font-black pt-1">
                  <span className="text-sm font-bold mr-1">Rp</span>
                  <span className="text-2xl font-black tracking-tight">
                    {formattedDisplayPrice}
                  </span>
                </div>
              </div>
            ) : template === "orange_tag" ? (
              <div className="bg-[#FF5500] text-black rounded-lg p-3 shadow-md border-2 border-[#FF5500] max-w-[240px] mx-auto text-left flex flex-col justify-between font-sans min-h-[145px] select-none">
                <div>
                  <div className="bg-black text-white px-2 py-1 rounded-xs text-center font-black text-[11px] uppercase tracking-wide leading-tight line-clamp-2">
                    {displayName}
                  </div>
                  {displaySku && (
                    <div className="text-[8.5px] font-bold text-black/80 text-center mt-1 truncate">
                      SKU: {displaySku}
                    </div>
                  )}
                </div>
                <div className="my-1.5 bg-white p-1 rounded flex justify-center items-center shadow-xs">
                  <svg ref={barcodeSvgRef} />
                </div>
                <div className="flex items-baseline justify-end text-black font-black">
                  <span className="text-xs font-bold mr-1">Rp</span>
                  <span className="text-xl font-black tracking-tight">
                    {formattedDisplayPrice}
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-3 bg-white text-black rounded-lg border border-slate-300 max-w-[220px] mx-auto shadow-xs text-center font-sans">
                <p className="font-bold text-xs truncate">
                  {settings.shopName || "SakuPOS - Retail"}
                </p>
                <p className="text-[11px] font-semibold truncate leading-tight mt-0.5">
                  {displayName}
                </p>
                {displaySku && (
                  <p className="text-[8.5px] text-slate-500 font-mono">
                    SKU: {displaySku}
                  </p>
                )}
                <div className="my-1 flex justify-center">
                  <svg ref={barcodeSvgRef} />
                </div>
                <p className="font-bold text-sm font-mono">
                  PRICE: Rp{formattedDisplayPrice}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right Preview Sheet (7 Cols) */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="flex items-center justify-between mb-4 border-b border-slate-200 dark:border-slate-700 pb-2">
            <div>
              <h3 className="font-bold text-sm text-slate-800 dark:text-slate-200">
                {selectedProductId === "ALL"
                  ? `Tata Letak Cetak Halaman Label (${filteredProducts.length} Produk)`
                  : `Tata Letak Cetak Halaman Label (${copies} Label)`}
              </h3>
              <p className="text-[11px] text-slate-400">
                {selectedProductId === "ALL"
                  ? `Menampilkan seluruh ${filteredProducts.length} produk katalog untuk label rak gondola.`
                  : "Format kertas stiker sheet siap cetak ke printer barcode / printer dokumen."}
              </p>
            </div>
            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-mono font-bold bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800">
              Grid 3-Kolom
            </span>
          </div>

          <div className="printable-area p-4 bg-slate-100 dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700 min-h-[400px]">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {selectedProductId === "ALL"
                ? filteredProducts.map((p) => (
                    <StickerItem
                      key={p.id}
                      shopName=""
                      name={p.name}
                      sku=""
                      barcode={p.barcode}
                      price={p.sellingPrice}
                      currency={currency}
                      template={template}
                    />
                  ))
                : Array.from({ length: copies }).map((_, idx) => (
                    <StickerItem
                      key={idx}
                      shopName={settings.shopName || "SakuPOS - Retail"}
                      name={displayName}
                      sku={displaySku}
                      barcode={displayBarcode}
                      price={displayPrice}
                      currency={currency}
                      template={template}
                    />
                  ))}
            </div>
          </div>
        </div>
      </div>

      {/* LabelDesignerModal Dialog */}
      {isDesignerModalOpen && (
        <LabelDesignerModal
          settings={settings}
          products={productList}
          initialProductId={selectedProductId}
          onClose={() => setIsDesignerModalOpen(false)}
        />
      )}
    </div>
  );
};
