import React, { useState, useEffect } from "react";
import {
  CreditCard,
  Plus,
  Zap,
  Trash2,
  Pencil,
  Star,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Network,
  Usb,
  ShieldCheck,
  RefreshCw,
  Activity,
  Cloud,
  CloudDownload,
  CloudUpload,
  Coins,
  Server,
  Layers,
  AlertTriangle,
  Info,
} from "lucide-react";
import { sqliteDB } from "../db/sqliteStorage";
import type { EdcConfiguration, EdcConnectionType } from "../types/edc-config";
import {
  formatEdcConnectionLabel,
  mapEdcConfigToTestParams,
} from "../types/edc-config";
import { EdcService, isDesktopPos } from "../services/edcService";
import { EdcApiService, PosSalesErpConfig } from "../services/edcApi.service";
import { syncEdcMasterFromErp } from "../services/edcErpSync.service";
import { EdcConfigurationFormModal } from "./EdcConfigurationFormModal";
import { EdcConnectionTestResultModal } from "./EdcConnectionTestResultModal";

export const EdcSettingsSection: React.FC = () => {
  const [configs, setConfigs] = useState<EdcConfiguration[]>([]);
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingConfig, setEditingConfig] = useState<EdcConfiguration | null>(
    null,
  );

  // ERP Cloud Sync State
  const [isSyncingErp, setIsSyncingErp] = useState(false);
  const [pushingId, setPushingId] = useState<string | null>(null);
  const [erpConfig, setErpConfig] = useState<PosSalesErpConfig | null>(null);
  const [syncStatusMsg, setSyncStatusMsg] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  // Test modal states
  const [isTestModalOpen, setIsTestModalOpen] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    config?: EdcConfiguration | null;
    errorDetail?: string;
    terminalId?: string;
  }>({
    success: false,
    message: "",
  });

  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const tenantInfo = EdcApiService.getTenantInfo();

  const loadConfigs = () => {
    setConfigs(sqliteDB.getEdcConfigurations());
  };

  const loadErpSalesConfig = async () => {
    const res = await EdcApiService.fetchPosSalesConfig();
    if (res.ok && res.config) {
      setErpConfig(res.config);
    }
  };

  useEffect(() => {
    loadConfigs();
    loadErpSalesConfig();
  }, []);

  const handleSyncFromErp = async () => {
    setIsSyncingErp(true);
    setSyncStatusMsg(null);
    try {
      // 1. Ambil config sales/coin
      await loadErpSalesConfig();

      // 2. Ambil list EDC dari ERP
      const syncRes = await syncEdcMasterFromErp();
      if (syncRes.ok && syncRes.count > 0) {
        loadConfigs();
        setSyncStatusMsg({
          type: "success",
          text: `Berhasil sinkronisasi ${syncRes.count} mesin EDC dari ERP Cloud! Data tersimpan di SQLite lokal.`,
        });
      } else if (syncRes.ok && syncRes.count === 0) {
        setSyncStatusMsg({
          type: "info",
          text: "Koneksi ERP aktif, belum ada mesin EDC yang terdaftar di Cloud untuk outlet ini. Anda dapat mendaftarkan EDC lokal.",
        });
      } else {
        setSyncStatusMsg({
          type: "error",
          text: syncRes.message,
        });
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Gagal sinkronisasi dengan ERP Cloud.";
      setSyncStatusMsg({
        type: "error",
        text: message,
      });
    } finally {
      setIsSyncingErp(false);
    }
  };

  const handlePushToErp = async (config: EdcConfiguration) => {
    setPushingId(config.id);
    setSyncStatusMsg(null);
    try {
      const res = await EdcApiService.pushEdcConfiguration(config);
      if (res.ok) {
        setSyncStatusMsg({
          type: "success",
          text: res.message,
        });
      } else {
        setSyncStatusMsg({
          type: "error",
          text: res.message,
        });
      }
    } catch (err: any) {
      setSyncStatusMsg({
        type: "error",
        text: err?.message || "Gagal mengirim konfigurasi ke ERP Cloud.",
      });
    } finally {
      setPushingId(null);
    }
  };

  const handleOpenAddModal = () => {
    setEditingConfig(null);
    setIsFormModalOpen(true);
  };

  const handleOpenEditModal = (config: EdcConfiguration) => {
    setEditingConfig(config);
    setIsFormModalOpen(true);
  };

  const handleSaveConfig = (
    configData: Partial<EdcConfiguration> & {
      name: string;
      connectionType: EdcConnectionType;
    },
  ) => {
    sqliteDB.saveEdcConfiguration(configData);
    loadConfigs();
  };

  const handleDelete = (id: string) => {
    sqliteDB.deleteEdcConfiguration(id);
    setDeleteConfirmId(null);
    loadConfigs();
  };

  const handleSetDefault = (id: string) => {
    sqliteDB.setDefaultEdcConfiguration(id);
    loadConfigs();
  };

  const handleTestConnection = async (config: EdcConfiguration) => {
    setTestingId(config.id);
    const testParams = mapEdcConfigToTestParams(config);

    try {
      const result = await EdcService.testConnection(testParams);
      const timestamp = new Date().toISOString();

      // Update SQLite record with persistent hardware identity
      sqliteDB.updateEdcTestResult(config.id, {
        lastTestStatus: result.success ? "CONNECTED" : "FAILED",
        lastTestedAt: timestamp,
        lastTestError: result.success ? undefined : result.message,
        terminalId: result.terminalId,
        vendorId: result.deviceIdentifier?.vendorId,
        productId: result.deviceIdentifier?.productId,
        serialNumber: result.deviceIdentifier?.serialNumber,
        manufacturer: result.deviceIdentifier?.manufacturer,
      });
      loadConfigs();

      setTestResult({
        success: result.success,
        message: result.message,
        config,
        errorDetail: result.success ? undefined : result.message,
        terminalId: result.terminalId,
      });
      setIsTestModalOpen(true);
    } catch (err: any) {
      const timestamp = new Date().toISOString();
      const errorMsg = err?.message || "Gagal menghubungi mesin EDC.";
      sqliteDB.updateEdcTestResult(config.id, {
        lastTestStatus: "FAILED",
        lastTestedAt: timestamp,
        lastTestError: errorMsg,
      });
      loadConfigs();

      setTestResult({
        success: false,
        message: "Koneksi ke mesin EDC gagal.",
        config,
        errorDetail: errorMsg,
      });
      setIsTestModalOpen(true);
    } finally {
      setTestingId(null);
    }
  };

  const isDesktop = isDesktopPos();

  return (
    <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-emerald-600 dark:text-emerald-400">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <span>EDC Machine Configuration</span>
              <span className="text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 px-2 py-0.5 rounded-full border border-emerald-300 dark:border-emerald-800">
                ECR Ingenico
              </span>
              <span className="text-[10px] font-semibold bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300 px-2 py-0.5 rounded-full border border-sky-300 dark:border-sky-800">
                ERP Sync Ready
              </span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Integrasi pembayaran kartu Debit / Kredit & QRIS EDC (Bank Danamon
              / ECR Protocol) diselaraskan dengan Master ERP.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {/* Sync Button */}
          <button
            type="button"
            onClick={handleSyncFromErp}
            disabled={isSyncingErp}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-xs rounded-xl transition cursor-pointer disabled:opacity-50"
            title="Sinkronisasi konfigurasi EDC dari ERP Cloud"
          >
            <CloudDownload
              className={`w-4 h-4 text-sky-500 ${isSyncingErp ? "animate-bounce" : ""}`}
            />
            <span>{isSyncingErp ? "Syncing..." : "Sync dari ERP"}</span>
          </button>

          {/* Add EDC Button */}
          <button
            type="button"
            onClick={handleOpenAddModal}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Mesin EDC</span>
          </button>
        </div>
      </div>

      {/* Sync Status Banner */}
      {syncStatusMsg && (
        <div
          className={`p-3.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 animate-fadeIn ${
            syncStatusMsg.type === "success"
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800"
              : syncStatusMsg.type === "info"
                ? "bg-sky-50 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200 border border-sky-200 dark:border-sky-800"
                : "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200 border border-rose-200 dark:border-rose-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {syncStatusMsg.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : syncStatusMsg.type === "info" ? (
              <Info className="w-4 h-4 text-sky-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{syncStatusMsg.text}</span>
          </div>
          <button
            onClick={() => setSyncStatusMsg(null)}
            className="p-1 hover:opacity-75 cursor-pointer"
          >
            &times;
          </button>
        </div>
      )}

      {/* Cloud ERP Configuration & Tenant Header Card */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-700 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200">
            <Server className="w-4 h-4 text-indigo-500" />
            <span>Eagle ERP Tenant & Sales Configuration Status</span>
          </div>
          <span className="font-mono text-[10px] text-slate-400">
            {tenantInfo.apiUrl}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-2.5 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            <span className="text-[10px] text-slate-400 block">
              Tenant App Name:
            </span>
            <span className="font-mono font-bold text-slate-700 dark:text-slate-200 truncate block">
              {tenantInfo.appName}
            </span>
          </div>

          <div className="p-2.5 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            <span className="text-[10px] text-slate-400 block">
              Active Outlet:
            </span>
            <span
              className="font-bold text-slate-700 dark:text-slate-200 truncate block"
              title={
                tenantInfo.outletId !== "Belum diisi"
                  ? tenantInfo.outletId
                  : undefined
              }
            >
              {tenantInfo.outletName}
            </span>
          </div>

          <div className="p-2.5 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            <span className="text-[10px] text-slate-400 block flex items-center gap-1">
              <Coins className="w-3 h-3 text-amber-500" /> Store Coin Rate:
            </span>
            <span className="font-bold text-emerald-600 dark:text-emerald-400 block">
              {erpConfig?.redenomination?.is_active
                ? `1 Coin = Rp${(erpConfig.redenomination.rate || 1000).toLocaleString()}`
                : "Tidak Aktif (1:1)"}
            </span>
          </div>

          <div className="p-2.5 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            <span className="text-[10px] text-slate-400 block">
              Request Timeout:
            </span>
            <span className="font-mono font-bold text-slate-700 dark:text-slate-200 block">
              {erpConfig?.API_REQUEST_TIMEOUT_MS
                ? `${erpConfig.API_REQUEST_TIMEOUT_MS / 1000}s`
                : "30s"}
            </span>
          </div>
        </div>

        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 pt-1">
          <Info className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
          <span>
            <b>Arsitektur Hybrid:</b> Konfigurasi EDC dan parameter Store Coin
            disinkronkan dari ERP Cloud, namun disimpan di SQLite lokal untuk
            memastikan kasir dapat memproses transaksi kartu/QRIS 100% offline
            tanpa hambatan.
          </span>
        </div>
      </div>

      {/* Environment Notice for Browser vs Desktop */}
      {!isDesktop && (
        <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            Aplikasi sedang berjalan di browser. Fitur test koneksi fisik &
            komunikasi ECR Serial/USB memerlukan runtime{" "}
            <strong>Electron Desktop POS</strong>.
          </span>
        </div>
      )}

      {/* EDC List */}
      {configs.length === 0 ? (
        <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl space-y-3">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-100 dark:bg-slate-700/60 flex items-center justify-center text-slate-400">
            <CreditCard className="w-6 h-6" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300">
              Belum Ada Mesin EDC Dikonfigurasi
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
              Tambahkan konfigurasi mesin EDC Ingenico atau klik "Sync dari ERP"
              untuk mengunduh master EDC yang telah didaftarkan di portal
              manajemen ERP.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleSyncFromErp}
              disabled={isSyncingErp}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-xs rounded-xl shadow-xs transition cursor-pointer inline-flex items-center gap-1.5"
            >
              <CloudDownload className="w-3.5 h-3.5 text-sky-500" />
              <span>Sync dari ERP Cloud</span>
            </button>
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Konfigurasi Manual</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-400 font-semibold">
                <th className="py-2.5 px-3">Mesin EDC</th>
                <th className="py-2.5 px-3">Bank</th>
                <th className="py-2.5 px-3">Tipe Koneksi</th>
                <th className="py-2.5 px-3">Terminal ID (TID)</th>
                <th className="py-2.5 px-3">Status Terakhir</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {configs.map((config) => {
                const isTesting = testingId === config.id;
                const isPushing = pushingId === config.id;
                const isConnected = config.lastTestStatus === "CONNECTED";
                const isFailed = config.lastTestStatus === "FAILED";

                return (
                  <tr
                    key={config.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-700/30 transition group"
                  >
                    {/* Name & Default Tag */}
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          {config.name}
                        </span>
                        {config.isDefault && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                            <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                            Default
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Bank */}
                    <td className="py-3 px-3">
                      <span className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                        {config.bank || "Danamon"}
                      </span>
                    </td>

                    {/* Connection */}
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {config.connectionType === "TCP_IP" ? (
                          <>
                            <Network className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                            <span>{formatEdcConnectionLabel(config)}</span>
                          </>
                        ) : (
                          <>
                            <Usb className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                            <span>{formatEdcConnectionLabel(config)}</span>
                          </>
                        )}
                      </div>
                      {config.connectionType === "TCP_IP" && (
                        <span className="block text-[10px] text-slate-400 mt-0.5">
                          Host {config.host || "-"} · PIS {config.ipPis || "-"}{" "}
                          · {config.baudRate} baud
                        </span>
                      )}
                    </td>

                    {/* Terminal ID */}
                    <td className="py-3 px-3">
                      <span className="font-mono text-slate-700 dark:text-slate-300">
                        {config.terminalId || "-"}
                      </span>
                    </td>

                    {/* Status */}
                    <td className="py-3 px-3">
                      {isConnected ? (
                        <div className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Connected</span>
                        </div>
                      ) : isFailed ? (
                        <div className="flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold text-[11px]">
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Failed</span>
                        </div>
                      ) : (
                        <span className="text-slate-400 text-[11px]">
                          Belum dites
                        </span>
                      )}
                      {config.lastTestedAt && (
                        <span className="block text-[10px] text-slate-400 mt-0.5">
                          {new Date(config.lastTestedAt).toLocaleTimeString(
                            [],
                            {
                              hour: "2-digit",
                              minute: "2-digit",
                            },
                          )}
                        </span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="py-3 px-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {/* Test Connection Button */}
                        <button
                          type="button"
                          onClick={() => handleTestConnection(config)}
                          disabled={isTesting}
                          title="Uji Koneksi & Handshake ke EDC"
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900 text-emerald-700 dark:text-emerald-300 rounded-lg text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                        >
                          <Zap
                            className={`w-3.5 h-3.5 ${isTesting ? "animate-bounce text-amber-500" : ""}`}
                          />
                          <span>{isTesting ? "Testing..." : "Test"}</span>
                        </button>

                        {/* Push to Cloud Button */}
                        <button
                          type="button"
                          onClick={() => handlePushToErp(config)}
                          disabled={isPushing}
                          title="Daftarkan / Push Konfigurasi ini ke ERP Cloud"
                          className="p-1.5 text-slate-400 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-lg transition cursor-pointer disabled:opacity-50"
                        >
                          <CloudUpload
                            className={`w-3.5 h-3.5 ${isPushing ? "animate-spin text-sky-500" : ""}`}
                          />
                        </button>

                        {/* Set Default */}
                        {!config.isDefault && (
                          <button
                            type="button"
                            onClick={() => handleSetDefault(config.id)}
                            title="Jadikan Mesin EDC Default"
                            className="p-1.5 text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
                          >
                            <Star className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* Edit */}
                        <button
                          type="button"
                          onClick={() => handleOpenEditModal(config)}
                          title="Edit Konfigurasi"
                          className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>

                        {/* Delete */}
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(config.id)}
                          title="Hapus Konfigurasi"
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-sm w-full p-5 space-y-3 border border-slate-200 dark:border-slate-700 shadow-2xl animate-zoomIn">
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Hapus Konfigurasi Mesin EDC?
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Apakah Anda yakin ingin menghapus konfigurasi EDC ini? Pengaturan
              ini akan dihapus dari database lokal.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => handleDelete(deleteConfirmId)}
                className="px-3.5 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs transition cursor-pointer"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Form Modal */}
      <EdcConfigurationFormModal
        isOpen={isFormModalOpen}
        onClose={() => setIsFormModalOpen(false)}
        onSave={handleSaveConfig}
        editingConfig={editingConfig}
        existingCount={configs.length}
      />

      {/* Connection Test Result Modal */}
      <EdcConnectionTestResultModal
        isOpen={isTestModalOpen}
        onClose={() => setIsTestModalOpen(false)}
        success={testResult.success}
        message={testResult.message}
        config={testResult.config}
        errorDetail={testResult.errorDetail}
        terminalId={testResult.terminalId}
      />
    </div>
  );
};
