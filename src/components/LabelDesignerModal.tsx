import React, { useState, useEffect, useRef } from "react";
import { Product, ShopSettings } from "../types";
import { sqliteDB } from "../db/sqliteStorage";
import {
  Barcode,
  Printer,
  X,
  Sliders,
  Sparkles,
  LayoutGrid,
  CheckCircle2,
  Info,
  Download,
  Tag,
} from "lucide-react";
import JsBarcode from "jsbarcode";
import { jsPDF } from "jspdf";

interface LabelDesignerModalProps {
  settings: ShopSettings;
  products?: Product[];
  initialProductId?: string;
  onClose: () => void;
}

export const LabelDesignerModal: React.FC<LabelDesignerModalProps> = ({
  settings,
  products: propProducts,
  initialProductId,
  onClose,
}) => {
  const products =
    propProducts && propProducts.length > 0
      ? propProducts
      : sqliteDB.getProducts();
  const [selectedProductId, setSelectedProductId] = useState<string>(
    initialProductId || products[0]?.id || "",
  );

  const [template, setTemplate] = useState<
    "orange_tag" | "classic" | "rack_designer"
  >("orange_tag");
  const [stickerWidth, setStickerWidth] = useState<number>(65); // mm
  const [stickerHeight, setStickerHeight] = useState<number>(42); // mm
  const [showShopName, setShowShopName] = useState(true);
  const [showSellingPrice, setShowSellingPrice] = useState(true);
  const [showShelfLocation, setShowShelfLocation] = useState(false);
  const [showSku, setShowSku] = useState(true);
  const [copies, setCopies] = useState<number>(12);

  const previewSvgRef = useRef<SVGSVGElement | null>(null);

  const product =
    products.find((p) => p.id === selectedProductId) || products[0];
  const barcodeValue = product?.barcode || "8990000001001";
  const displayName = product?.name || "PRODUK RETAIL App";
  const displaySku = product?.sku || "";
  const numPrice = product?.sellingPrice || 0;
  const formattedPrice = numPrice.toLocaleString("id-ID");

  useEffect(() => {
    if (previewSvgRef.current && barcodeValue) {
      try {
        JsBarcode(previewSvgRef.current, barcodeValue, {
          format: "CODE128",
          width: 1.2,
          height: 26,
          displayValue: true,
          fontSize: 9,
          margin: 1,
          background: "#ffffff",
          lineColor: "#000000",
        });
      } catch (err) {
        console.error("JsBarcode modal render error", err);
      }
    }
  }, [barcodeValue, template, stickerWidth, stickerHeight]);

  const handleSavePdf = () => {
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

      const cardW = stickerWidth;
      const cardH = stickerHeight;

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
      const itemsToPrint: Array<{
        name: string;
        price: number;
        sku?: string;
        barcode: string;
        product?: Product;
      }> = [];
      if (selectedProductId === "ALL") {
        for (const p of products) {
          itemsToPrint.push({
            name: p.name,
            price: p.sellingPrice,
            sku: p.sku,
            barcode: p.barcode,
            product: p,
          });
        }
      } else {
        for (let i = 0; i < copies; i++) {
          itemsToPrint.push({
            name: displayName,
            price: numPrice,
            sku: displaySku,
            barcode: barcodeValue,
            product,
          });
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

          if (template === "rack_designer") {
            // Rack Designer: Clean Orange Tag without QR / Barcode / SKU / Shop Banner (Polos)
            doc.setFillColor(255, 85, 0); // #FF5500
            doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, "F");
            doc.setDrawColor(224, 75, 0);
            doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, "S");

            // Top Black Header Box for Product Name
            const headerH = Math.min(12, Math.max(8, cardH * 0.28));
            doc.setFillColor(0, 0, 0);
            doc.roundedRect(x + 2, y + 2, cardW - 4, headerH, 1.2, 1.2, "F");

            doc.setTextColor(255, 255, 255);
            doc.setFont("helvetica", "bold");
            doc.setFontSize(headerH > 9 ? 8.5 : 7.5);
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

            // Polos: NO SKU, NO Shop Name / toko banner

            // Bottom Big Price
            if (showSellingPrice) {
              doc.setTextColor(0, 0, 0);
              doc.setFont("helvetica", "bold");
              const priceY = y + cardH - 3.5;
              doc.setFontSize(8.5);
              const priceStr = item.price.toLocaleString("id-ID");
              const pWidth = doc.getTextWidth(priceStr);
              doc.text("Rp", x + cardW - 4 - pWidth - 2.5, priceY);

              doc.setFontSize(15);
              doc.text(priceStr, x + cardW - 4, priceY, { align: "right" });
            }
          } else if (template === "orange_tag") {
            // App Orange Tag with Barcode
            doc.setFillColor(255, 85, 0);
            doc.roundedRect(x, y, cardW, cardH, 2, 2, "F");

            const headerH = Math.min(10, cardH * 0.25);
            doc.setFillColor(0, 0, 0);
            doc.roundedRect(x + 2, y + 2, cardW - 4, headerH, 1, 1, "F");
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(7.5);
            doc.setFont("helvetica", "bold");
            doc.text(
              item.name.toUpperCase().substring(0, 30),
              x + cardW / 2,
              y + 2 + headerH / 2 + 0.8,
              { align: "center", baseline: "middle" },
            );

            if (showSku && item.sku) {
              doc.setTextColor(0, 0, 0);
              doc.setFontSize(6.5);
              doc.text(`SKU: ${item.sku}`, x + cardW / 2, y + headerH + 5, {
                align: "center",
              });
            }

            doc.setFillColor(255, 255, 255);
            doc.rect(x + 3, y + headerH + 6, cardW - 6, 12, "F");
            doc.setTextColor(0, 0, 0);
            doc.setFontSize(8);
            doc.setFont("courier", "bold");
            doc.text(`* ${item.barcode} *`, x + cardW / 2, y + headerH + 13.5, {
              align: "center",
            });

            if (showSellingPrice) {
              doc.setFont("helvetica", "bold");
              doc.setFontSize(13);
              doc.text(
                `Rp ${item.price.toLocaleString("id-ID")}`,
                x + cardW - 3,
                y + cardH - 3,
                { align: "right" },
              );
            }
          } else {
            // Classic White
            doc.setFillColor(255, 255, 255);
            doc.rect(x, y, cardW, cardH, "F");
            doc.setDrawColor(0, 0, 0);
            doc.rect(x, y, cardW, cardH, "S");

            doc.setTextColor(0, 0, 0);
            doc.setFont("helvetica", "bold");
            doc.setFontSize(7);
            if (showShopName)
              doc.text(settings.shopName || "SakuPOS - Retail", x + cardW / 2, y + 4, {
                align: "center",
              });
            doc.setFontSize(8);
            doc.text(item.name.substring(0, 28), x + cardW / 2, y + 8, {
              align: "center",
            });

            if (showSku && item.sku) {
              doc.setFontSize(6.5);
              doc.text(`SKU: ${item.sku}`, x + cardW / 2, y + 11.5, {
                align: "center",
              });
            }

            doc.setFont("courier", "bold");
            doc.setFontSize(8);
            doc.text(`* ${item.barcode} *`, x + cardW / 2, y + cardH - 8, {
              align: "center",
            });

            doc.setFont("helvetica", "bold");
            doc.setFontSize(8);
            if (showSellingPrice)
              doc.text(
                `Price: Rp ${item.price.toLocaleString("id-ID")}`,
                x + 3,
                y + cardH - 3,
              );
            if (showShelfLocation && item.product?.shelfLocation)
              doc.text(
                `Rak: ${item.product.shelfLocation}`,
                x + cardW - 3,
                y + cardH - 3,
                { align: "right" },
              );
          }
        }

        currentCard += cardsOnThisPage;
        pageNumber++;
      }

      const filePrefix =
        template === "rack_designer"
          ? selectedProductId === "ALL"
            ? "Rack-Labels-ALL-PRODUCTS"
            : "Rack-Label"
          : selectedProductId === "ALL"
            ? "Barcode-Sheets-ALL-PRODUCTS"
            : "Barcode-Sheet";
      const safeName = displayName
        .replace(/[^a-zA-Z0-9]/g, "_")
        .substring(0, 20);
      doc.save(
        selectedProductId === "ALL"
          ? `${filePrefix}.pdf`
          : `${filePrefix}-${safeName}.pdf`,
      );
    } catch (err) {
      console.error("Failed to generate PDF", err);
      alert("Gagal membuat file PDF. Silakan coba kembali.");
    }
  };

  const handlePrint = async () => {
    // Rack designer is explicitly saved as PDF, not printed directly
    if (template === "rack_designer") {
      handleSavePdf();
      return;
    }

    // 1. Silent print in Electron desktop if available
    if (window.electronAPI?.printReceipt) {
      try {
        const res = await window.electronAPI.printReceipt({ silent: true });
        if (res.success) return;
      } catch (e) {
        console.warn("Electron print fallback to popup window", e);
      }
    }

    // 2. Popup window print fallback with custom dimensions
    const printWindow = window.open("", "_blank");
    if (!printWindow) return;

    const stickersHtml = Array.from({ length: copies })
      .map(() => {
        if (template === "orange_tag") {
          return `
          <div style="
            width: ${stickerWidth}mm;
            min-height: ${stickerHeight}mm;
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
            <div style="
              background-color: #000000;
              color: #ffffff;
              padding: 1.5mm 1mm;
              text-align: center;
              font-size: 10px;
              font-weight: 900;
              text-transform: uppercase;
              border-radius: 2px;
              line-height: 1.2;
              letter-spacing: 0.3px;
              overflow: hidden;
            ">${displayName}</div>

            ${
              showSku && displaySku
                ? `
              <div style="font-size: 8px; font-weight: bold; text-align: center; color: #111; margin-top: 1mm;">
                SKU: ${displaySku}
              </div>
            `
                : ""
            }

            <div style="
              background-color: #ffffff;
              padding: 1mm;
              border-radius: 4px;
              display: flex;
              justify-content: center;
              align-items: center;
              margin: 1.5mm 0;
            ">
              <svg class="barcode-svg" data-code="${barcodeValue}"></svg>
            </div>

            <div style="
              display: flex;
              align-items: baseline;
              justify-content: flex-end;
              font-weight: 900;
              color: #000000;
              padding-top: 1mm;
            ">
              ${
                showSellingPrice
                  ? `
                <span style="font-size: 11px; font-weight: bold; margin-right: 2px;">Rp</span>
                <span style="font-size: 20px; font-weight: 900; letter-spacing: -0.5px;">${formattedPrice}</span>
              `
                  : ""
              }
            </div>
          </div>
        `;
        }

        return `
        <div style="
          width: ${stickerWidth}mm;
          min-height: ${stickerHeight}mm;
          padding: 2.5mm;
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
          ${showShopName ? `<div style="font-size: 9.5px; font-weight: bold; text-transform: uppercase;">${settings.shopName || "SakuPOS - Retail"}</div>` : ""}
          <div style="font-size: 10.5px; font-weight: bold; margin: 1mm 0;">${displayName}</div>
          ${showSku && displaySku ? `<div style="font-size: 8px; font-mono; color: #444;">SKU: ${displaySku}</div>` : ""}
          <div style="margin: 1.5mm 0;">
            <svg class="barcode-svg" data-code="${barcodeValue}"></svg>
          </div>
          <div style="display: flex; justify-content: space-between; width: 100%; font-size: 10px; font-weight: bold; font-family: monospace;">
            ${showSellingPrice ? `<span>PRICE: Rp${formattedPrice}</span>` : "<span></span>"}
            ${showShelfLocation && product?.shelfLocation ? `<span style="font-size: 8px;">Rak: ${product.shelfLocation}</span>` : ""}
          </div>
        </div>
      `;
      })
      .join("");

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Custom Barcode Label Sheet Print</title>
          <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js"></script>
          <style>
            @page { margin: 5mm; size: auto; }
            body { margin: 5mm; padding: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .grid {
              display: grid;
              grid-template-columns: repeat(auto-fill, minmax(${stickerWidth}mm, 1fr));
              gap: 3mm;
            }
            @media print {
              body { margin: 0; }
              .grid { gap: 2.5mm; }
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
                    width: 1.1,
                    height: 24,
                    displayValue: true,
                    fontSize: 8,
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
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 no-print animate-fadeIn">
      <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-4xl w-full p-6 space-y-5 shadow-2xl border border-slate-200 dark:border-slate-700">
        {/* Header Modal */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
          <div>
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base flex items-center gap-2">
              <Sliders className="w-5 h-5 text-emerald-600" />
              Studio Desain & Custom Ukuran Label Barcode
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Kustomisasi dimensi fisik sticker (mm), elemen teks, dan template
              cetak thermal / laser.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 text-xs">
          {/* Options Panel (6 Cols) */}
          <div className="md:col-span-6 space-y-4">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Template Tampilan
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setTemplate("orange_tag")}
                  className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition cursor-pointer ${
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
                  className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition cursor-pointer ${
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
                  className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                    template === "rack_designer"
                      ? "bg-gradient-to-r from-orange-600 to-[#FF5500] text-white border-orange-600 shadow-md ring-2 ring-orange-500/50"
                      : "bg-slate-50 dark:bg-slate-900 text-slate-600 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>Rack Designer (PDF)</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Pilih Master Produk
              </label>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none font-bold"
              >
                <option value="ALL">
                  📦 SEMUA PRODUK / ALL ({products.length} Produk)
                </option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.sku ? `[${p.sku}]` : ""} - (Rp
                    {p.sellingPrice.toLocaleString("id-ID")})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Lebar Sticker (mm)
                </label>
                <input
                  type="number"
                  min={30}
                  max={120}
                  value={stickerWidth}
                  onChange={(e) => setStickerWidth(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-bold"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tinggi Sticker (mm)
                </label>
                <input
                  type="number"
                  min={20}
                  max={100}
                  value={stickerHeight}
                  onChange={(e) => setStickerHeight(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-bold"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Elemen yang Ditampilkan
              </label>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSku}
                    onChange={(e) => setShowSku(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-0"
                  />
                  <span>Tampilkan SKU Produk</span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSellingPrice}
                    onChange={(e) => setShowSellingPrice(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-0"
                  />
                  <span>Tampilkan Harga Jual</span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showShopName}
                    onChange={(e) => setShowShopName(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-0"
                  />
                  <span>Nama Toko ({settings.shopName || "App"})</span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showShelfLocation}
                    onChange={(e) => setShowShelfLocation(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-0"
                  />
                  <span>Lokasi Rak (Shelf)</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Jumlah Duplikat Cetak (Sticker)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={copies}
                onChange={(e) => setCopies(Math.max(1, Number(e.target.value)))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-bold"
              />
            </div>
          </div>

          {/* Live Sticker Preview Box (6 Cols) */}
          <div className="md:col-span-6 bg-slate-100 dark:bg-slate-900/80 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col items-center justify-between space-y-4">
            <div className="w-full flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              <span>
                Preview Ukuran ({stickerWidth}mm x {stickerHeight}mm)
              </span>
              <span className="font-mono text-emerald-600 dark:text-emerald-400">
                Scale 1:1 Display
              </span>
            </div>

            {/* Sticker Mock with Real SVG */}
            <div className="flex-1 flex items-center justify-center w-full py-2 overflow-auto">
              {template === "rack_designer" ? (
                /* Rack Designer: Clean Orange Tag WITHOUT QR / Barcode / SKU / Shop Banner (Polos) */
                <div
                  style={{
                    width: `${stickerWidth * 3.8}px`,
                    minHeight: `${stickerHeight * 3.5}px`,
                  }}
                  className="bg-[#FF5500] text-black border-2 border-[#FF5500] p-3 rounded-xl flex flex-col justify-between shadow-lg select-none text-left relative overflow-hidden"
                >
                  <div>
                    <div className="bg-black text-white px-2.5 py-1.5 rounded-md text-center font-black text-xs uppercase tracking-wide leading-tight line-clamp-2 shadow-xs">
                      {selectedProductId === "ALL"
                        ? "SEMUA PRODUK RAK"
                        : displayName}
                    </div>
                  </div>

                  {/* Polos / Clean orange middle body */}
                  <div className="flex-1 min-h-[30px] flex items-center justify-center">
                    {selectedProductId === "ALL" && (
                      <span className="text-[10px] font-bold text-black/70 bg-black/10 px-2 py-0.5 rounded">
                        Mode Semua Produk ({products.length} Item)
                      </span>
                    )}
                  </div>

                  {/* Big Price Display (Bottom Right) */}
                  <div className="flex items-baseline justify-end text-black font-black pt-1">
                    {showSellingPrice && (
                      <>
                        <span className="text-sm font-bold mr-1">Rp</span>
                        <span className="text-2xl font-black tracking-tight">
                          {formattedPrice}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              ) : template === "orange_tag" ? (
                <div
                  style={{
                    width: `${stickerWidth * 3.8}px`,
                    minHeight: `${stickerHeight * 3.5}px`,
                  }}
                  className="bg-[#FF5500] text-black border-2 border-[#FF5500] p-3 rounded-lg flex flex-col justify-between shadow-lg select-none text-left"
                >
                  <div className="bg-black text-white px-2 py-1 rounded-xs text-center font-black text-[11px] uppercase tracking-wide leading-tight line-clamp-2">
                    {displayName}
                  </div>

                  {showSku && displaySku && (
                    <div className="text-[9px] font-bold text-center text-slate-900 mt-1">
                      SKU: {displaySku}
                    </div>
                  )}

                  <div className="bg-white p-1 rounded flex justify-center items-center my-1.5 shadow-xs">
                    <svg ref={previewSvgRef} className="max-w-full h-auto" />
                  </div>

                  <div className="flex items-baseline justify-end text-black font-black">
                    {showSellingPrice && (
                      <>
                        <span className="text-xs font-bold mr-1">Rp</span>
                        <span className="text-xl font-black tracking-tight">
                          {formattedPrice}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    width: `${stickerWidth * 3.8}px`,
                    minHeight: `${stickerHeight * 3.5}px`,
                  }}
                  className="bg-white border-2 border-slate-900 text-slate-900 p-3 rounded-lg flex flex-col items-center justify-between text-center shadow-lg select-none"
                >
                  {showShopName && (
                    <div className="text-[10px] font-bold uppercase border-b border-slate-200 w-full pb-0.5">
                      {settings.shopName || "SakuPOS - Retail"}
                    </div>
                  )}
                  <div className="font-bold text-[11px] leading-tight line-clamp-2 mt-1">
                    {displayName}
                  </div>
                  {showSku && displaySku && (
                    <div className="text-[9px] font-mono text-slate-600">
                      SKU: {displaySku}
                    </div>
                  )}

                  <div className="my-1.5 flex justify-center">
                    <svg ref={previewSvgRef} className="max-w-full h-auto" />
                  </div>

                  <div className="flex items-center justify-between w-full pt-1 border-t border-slate-200 text-[10px] font-bold">
                    {showSellingPrice ? (
                      <span>Price: Rp{formattedPrice}</span>
                    ) : (
                      <span />
                    )}
                    {showShelfLocation && product?.shelfLocation && (
                      <span className="text-[9px] text-slate-500">
                        Rak: {product.shelfLocation}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="w-full text-center text-[10px] text-slate-400">
              Ukuran sticker akan dicetak proporsional sesuai dimensi printer
              thermal Anda.
            </div>
          </div>
        </div>

        {/* Modal Action Buttons */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Info className="w-4 h-4 text-emerald-600" />
            <span>Master barcode & harga disinkronkan dari ERP Cloud POS.</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-semibold text-xs transition cursor-pointer"
            >
              Tutup
            </button>

            {template === "rack_designer" ? (
              <button
                type="button"
                onClick={handleSavePdf}
                className="px-5 py-2 bg-gradient-to-r from-orange-600 to-[#FF5500] hover:brightness-110 text-white rounded-xl font-bold shadow-md text-xs flex items-center gap-2 transition cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>
                  {selectedProductId === "ALL"
                    ? `Save PDF Rack Labels (Semua ${products.length} Produk)`
                    : `Save PDF Rack Label (${copies} Tag)`}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleSavePdf}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-semibold text-xs flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Save PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrint}
                  className="px-5 py-2 bg-emerald-600 text-white rounded-xl font-bold hover:bg-emerald-700 shadow-md text-xs flex items-center gap-2 transition cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>
                    Cetak {copies} Label ({stickerWidth}x{stickerHeight}mm)
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
