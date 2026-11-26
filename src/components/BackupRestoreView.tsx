import React, { useRef, useState, useMemo } from "react";
import { ImportBackupResult, sqliteDB } from "../db/sqliteStorage";
import {
  DatabaseBackup,
  Download,
  Upload,
  RotateCcw,
  ShieldCheck,
  HardDrive,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Sparkles,
  Info,
  Calendar,
  FileCode,
  Package,
  Receipt,
  Users,
  Layers,
  ArrowRight,
} from "lucide-react";

interface BackupRestoreViewProps {
  onExportBackup: () => void;
  onImportBackup: (jsonContent: string) => ImportBackupResult;
  onResetToSampleData: () => void;
  onClearAllData: () => void;
}

interface BackupPreviewInfo {
  version?: string;
  exportedAt?: string;
  shopName?: string;
  productsCount: number;
  salesCount: number;
  customersCount: number;
  employeesCount: number;
  rawContent: string;
}

export const BackupRestoreView: React.FC<BackupRestoreViewProps> = ({
  onExportBackup,
  onImportBackup,
  onResetToSampleData,
  onClearAllData,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [statusMsg, setStatusMsg] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [confirmModal, setConfirmModal] = useState<"clear" | "sample" | null>(
    null,
  );
  const [previewBackup, setPreviewBackup] = useState<BackupPreviewInfo | null>(
    null,
  );

  // Live snapshot stats
  const diag = useMemo(() => sqliteDB.getHealthDiagnostics(), [statusMsg]);
  const settings = sqliteDB.getSettings();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        try {
          const parsed = JSON.parse(content);
          if (parsed && (parsed.products || parsed.sales || parsed.settings)) {
            setPreviewBackup({
              version: parsed.version || "1.0",
              exportedAt: parsed.exportedAt || "Tidak diketahui",
              shopName: parsed.settings?.shopName || "App Store",
              productsCount: Array.isArray(parsed.products)
                ? parsed.products.length
                : 0,
              salesCount: Array.isArray(parsed.sales) ? parsed.sales.length : 0,
              customersCount: Array.isArray(parsed.customers)
                ? parsed.customers.length
                : 0,
              employeesCount: Array.isArray(parsed.employees)
                ? parsed.employees.length
                : 0,
              rawContent: content,
            });
          } else {
            setStatusMsg({
              type: "error",
              text: "Format file backup tidak valid. Header tabel database tidak ditemukan.",
            });
          }
        } catch {
          setStatusMsg({
            type: "error",
            text: "File bukan format JSON database SQLite yang valid.",
          });
        }
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const executeRestore = () => {
    if (!previewBackup) return;
    const result = onImportBackup(previewBackup.rawContent);
    if (result.success) {
      const persisted = sqliteDB.getSales().length;
      const mismatch =
        result.salesPersisted !== previewBackup.salesCount ||
        persisted !== previewBackup.salesCount;
      setStatusMsg({
        type: mismatch ? "error" : "success",
        text: mismatch
          ? `Restore selesai tetapi jumlah penjualan tidak cocok: file ${previewBackup.salesCount}, tersimpan ${result.salesPersisted} (memori ${persisted}). Pastikan restore & export dari aplikasi yang sama (browser vs Electron = storage berbeda).`
          : `Database terminal berhasil dipulihkan (${previewBackup.productsCount} produk, ${result.salesPersisted} transaksi penjualan).`,
      });
      setPreviewBackup(null);
    } else {
      setStatusMsg({
        type: "error",
        text:
          result.message ||
          "Gagal memulihkan database. Terjadi kesalahan pada integritas file.",
      });
    }
  };

  const handleExport = () => {
    onExportBackup();
    setStatusMsg({
      type: "success",
      text: "File snapshot database disaster recovery (.json) berhasil diunduh ke komputer Anda.",
    });
  };

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <DatabaseBackup className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
            Disaster Recovery & SQLite Database Backup Manager
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Pencadangan snapshot penuh database lokal kasir (katalog produk,
            transaksi offline, kasir shift, & audit log) untuk mitigasi bencana
            kegagalan perangkat keras.
          </p>
        </div>

        <div className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-xs font-mono text-slate-700 dark:text-slate-300 self-start sm:self-auto">
          Ukuran DB:{" "}
          <span className="font-bold text-emerald-600 dark:text-emerald-400">
            {diag.dbSizeKb} KB
          </span>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`p-4 rounded-2xl text-xs font-semibold flex items-center justify-between gap-2 ${
            statusMsg.type === "success"
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800"
              : "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200 border border-rose-200 dark:border-rose-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {statusMsg.type === "success" ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-600" />
            )}
            <span>{statusMsg.text}</span>
          </div>
          <button
            onClick={() => setStatusMsg(null)}
            className="p-1 hover:opacity-75"
          >
            &times;
          </button>
        </div>
      )}

      {/* Info Notice: Arsitektur Disaster Recovery */}
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-700 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300">
        <Info className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-bold text-slate-800 dark:text-slate-100">
            Arsitektur Disaster Recovery: Export JSON SQLite Lokal
          </p>
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
            Pencadangan ini menghasilkan file snapshot utuh dalam format JSON
            terstruktur yang berisi seluruh tabel SQLite lokal. Jika terminal
            kasir mengalami kerusakan fisik atau penggantian unit komputer toko,
            kasir cukup melakukan restore snapshot file ini untuk memulihkan
            seluruh operasional toko dalam hitungan detik.
          </p>
          <p className="text-amber-700 dark:text-amber-300 font-semibold mt-2">
            Restore dan export harus dari aplikasi yang sama: jendela Electron
            (EXE) dan tab browser (localhost) punya penyimpanan terpisah. File{" "}
            <span className="font-mono">real-4-sales</span> (7 transaksi) hanya
            mengganti data di profil tempat Anda klik Restore — export dari
            profil lain tetap bisa 77.
          </p>
          <p className="text-slate-500 dark:text-slate-400 mt-1">
            Saat ini di mesin ini:{" "}
            <span className="font-mono font-bold">
              {sqliteDB.getSales().length}
            </span>{" "}
            transaksi di <span className="font-mono">grocery_pos_sales_v2</span>
            .
          </p>
        </div>
      </div>

      {/* Current Database Summary Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Package className="w-3.5 h-3.5 text-emerald-600" />
            <span>Katalog Produk</span>
          </div>
          <div className="text-lg font-bold text-slate-800 dark:text-slate-100">
            {diag.totalProducts}
          </div>
          <div className="text-[10px] text-slate-400">
            Termasuk varian & barcode
          </div>
        </div>

        <div className="p-3.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Receipt className="w-3.5 h-3.5 text-sky-600" />
            <span>Penjualan & Faktur</span>
          </div>
          <div className="text-lg font-bold text-slate-800 dark:text-slate-100">
            {diag.totalInvoices}
          </div>
          <div className="text-[10px] text-slate-400">
            Jejak transaksi tersimpan
          </div>
        </div>

        <div className="p-3.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-purple-600" />
            <span>Pelanggan & Member</span>
          </div>
          <div className="text-lg font-bold text-slate-800 dark:text-slate-100">
            {diag.totalCustomers}
          </div>
          <div className="text-[10px] text-slate-400">
            Data poin & piutang toko
          </div>
        </div>

        <div className="p-3.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-amber-600" />
            <span>Pencadangan Terakhir</span>
          </div>
          <div className="text-xs font-mono font-bold text-slate-800 dark:text-slate-100 truncate">
            {settings?.lastBackupDate
              ? new Date(settings.lastBackupDate).toLocaleDateString()
              : "Belum Ada"}
          </div>
          <div className="text-[10px] text-slate-400">
            {settings?.lastBackupDate
              ? new Date(settings.lastBackupDate).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "Buat backup sekarang"}
          </div>
        </div>
      </div>

      {/* Main Actions: Export vs Restore Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        {/* Export Backup Card */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col justify-between space-y-4">
          <div>
            <div className="p-3 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-xl w-fit mb-3">
              <Download className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
              Export Disaster Recovery Snapshot (.json)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              Unduh salinan cadangan lengkap database SQLite lokal (
              <code className="font-mono bg-slate-100 dark:bg-slate-700 px-1 py-0.5 rounded text-[11px]">
                grocery_pos_backup_YYYY-MM-DD.json
              </code>
              ) yang mencakup katalog produk, log stok gudang, riwayat
              transaksi, sesi kasir, dan pengaturan toko.
            </p>
          </div>

          <button
            onClick={handleExport}
            className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md transition text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Ekspor File Snapshot Sekarang</span>
          </button>
        </div>

        {/* Restore Backup Card */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col justify-between space-y-4">
          <div>
            <div className="p-3 bg-sky-100 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 rounded-xl w-fit mb-3">
              <Upload className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
              Restore Database dari File Snapshot
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              Pilih file cadangan JSON yang telah disimpan sebelumnya untuk
              memulihkan seluruh data toko secara instan ke terminal ini dengan
              validasi preview sebelum diaplikasikan.
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.sqlite,.db"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-3 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl shadow-md transition text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Pilih & Pulihkan File Snapshot</span>
          </button>
        </div>
      </div>

      {/* Preview & Confirmation Modal Before Restore */}
      {previewBackup && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 border border-slate-200 dark:border-slate-700 shadow-2xl">
            <div className="flex items-center gap-3 text-sky-600 dark:text-sky-400">
              <ShieldCheck className="w-6 h-6 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Konfirmasi Pemulihan Database Terminal
                </h3>
                <p className="text-xs text-slate-500">
                  Pratinjau isi snapshot sebelum diaplikasikan
                </p>
              </div>
            </div>

            <div className="p-4 bg-slate-50 dark:bg-slate-900 rounded-xl space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-slate-200 dark:border-slate-700 pb-2">
                <span className="text-slate-500">Nama Toko Asal:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {previewBackup.shopName}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-200 dark:border-slate-700 pb-2">
                <span className="text-slate-500">Waktu Snapshot:</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {previewBackup.exportedAt
                    ? new Date(previewBackup.exportedAt).toLocaleString()
                    : "-"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="p-2 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-slate-400">Total Produk:</span>
                  <div className="font-bold text-emerald-600 text-sm">
                    {previewBackup.productsCount} Item
                  </div>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-slate-400">Total Transaksi:</span>
                  <div className="font-bold text-sky-600 text-sm">
                    {previewBackup.salesCount} Faktur
                  </div>
                </div>
              </div>
            </div>

            <p className="text-[11px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-3 rounded-xl border border-amber-200 dark:border-amber-800 leading-relaxed">
              ⚠️ <b>Peringatan:</b> Tindakan ini akan menimpa seluruh data lokal
              saat ini dengan isi file snapshot tersebut. Pastikan data penting
              saat ini sudah dicadangkan jika diperlukan.
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPreviewBackup(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={executeRestore}
                className="px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Konfirmasi & Terapkan Restore</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fresh Start / Clean Slate Option for Real Store Owners */}
      <div className="p-5 rounded-2xl bg-rose-50/80 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-900/60 text-rose-600 dark:text-rose-400 shrink-0">
            <Trash2 className="w-6 h-6" />
          </div>
          <div>
            <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
              Fresh Store Start (Bersihkan Semua Data Demo)
              <span className="text-[10px] uppercase bg-rose-200 dark:bg-rose-900 text-rose-800 dark:text-rose-200 font-extrabold px-2 py-0.5 rounded-full">
                Toko Baru
              </span>
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Hapus seluruh data sampel produk demo, riwayat penjualan awal, dan
              catatan latihan kasir untuk memulai database bersih bagi
              operasional toko nyata.
            </p>
          </div>
        </div>

        <button
          onClick={() => setConfirmModal("clear")}
          className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs shrink-0 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          Bersihkan Data Demo
        </button>
      </div>

      {/* Demo Sample Data Reset Option */}
      <div className="p-5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <RotateCcw className="w-6 h-6 text-amber-600 shrink-0" />
          <div>
            <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">
              Reset & Muat Ulang Sampel Data Retail
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Muat ulang katalog produk sampel untuk pelatihan staf kasir baru
              atau demonstrasi operasional POS.
            </p>
          </div>
        </div>

        <button
          onClick={() => setConfirmModal("sample")}
          className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl text-xs shrink-0 transition cursor-pointer"
        >
          Muat Data Sampel
        </button>
      </div>

      {/* Custom Confirmation Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 border border-slate-200 dark:border-slate-700 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              {confirmModal === "clear" ? (
                <>
                  <Trash2 className="w-5 h-5 text-rose-600" />
                  Hapus Seluruh Data Demo & Mulai Toko Bersih?
                </>
              ) : (
                <>
                  <RotateCcw className="w-5 h-5 text-amber-600" />
                  Muat Ulang Sampel Data Retail?
                </>
              )}
            </h3>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {confirmModal === "clear"
                ? "Apakah Anda yakin ingin menghapus semua data produk contoh, faktur penjualan demo, pelanggan dummy, dan catatan opex? Tindakan ini memberikan lembar bersih (clean slate) untuk operasional toko Anda."
                : "Apakah Anda yakin ingin memuat kembali data contoh barang ritel untuk simulasi atau pelatihan kasir?"}
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirmModal === "clear") {
                    onClearAllData();
                    setStatusMsg({
                      type: "success",
                      text: "Semua data demo telah dibersihkan! Anda kini siap memasukkan master produk & data riil toko Anda.",
                    });
                  } else {
                    onResetToSampleData();
                    setStatusMsg({
                      type: "success",
                      text: "Database berhasil direset dengan data ritel sampel!",
                    });
                  }
                  setConfirmModal(null);
                }}
                className={`px-4 py-2 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer ${
                  confirmModal === "clear"
                    ? "bg-rose-600 hover:bg-rose-700"
                    : "bg-amber-600 hover:bg-amber-700"
                }`}
              >
                {confirmModal === "clear"
                  ? "Ya, Bersihkan & Mulai Baru"
                  : "Ya, Muat Data Sampel"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
