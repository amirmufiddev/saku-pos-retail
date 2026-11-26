import React, { useState, useEffect, useCallback } from "react";
import { sqliteDB } from "../db/sqliteStorage";
import { ssoAuthService } from "../services/ssoAuthService";
import { OutletApiService } from "../services/outletApi.service";
import { ShiftApiService } from "../services/shiftApi.service";
import { syncEdcMasterFromErp } from "../services/edcErpSync.service";
import type { Employee } from "../types";
import type { SsoLoginResult } from "../types/sso";
import { appLogger } from "../libs/appLogger";
import {
  extractRoleName,
  mapSsoRolesToEmployeeRole,
} from "../utils/mapSsoRole.util";

const LOG_AUTH = "PinLockModal";
import {
  Lock,
  Globe,
  Loader2,
  AlertCircle,
  ShieldCheck,
  Delete,
  Clock,
  Coins,
  Store,
  User,
  ArrowRight,
  ExternalLink,
} from "lucide-react";

interface PinLockModalProps {
  onUnlock: () => void;
  onClose?: () => void;
}

function createEmployeeFromSso(
  result: SsoLoginResult,
  pinEntered?: string,
): Employee {
  const role = mapSsoRolesToEmployeeRole(result.roles);
  const firstRole =
    Array.isArray(result.roles) && result.roles.length > 0
      ? extractRoleName(result.roles[0]) || role
      : role;

  return {
    id: result.user?.id || `sso_${Date.now()}`,
    name: result.user?.name || "Kasir SSO",
    phone: result.user?.phone || "",
    address: result.selectedOutlet?.name || "Outlet Utama",
    joiningDate: new Date().toISOString().split("T")[0],
    role: role,
    pin: pinEntered || "0000",
    status: "Active",
    branchId: result.selectedOutlet?.id,
    jabatan: firstRole,
  };
}

export const PinLockModal: React.FC<PinLockModalProps> = ({ onUnlock }) => {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [loadingText, setLoadingText] = useState("");

  // State untuk dialog Buka Shift Kasir di ERP
  const [showOpenShiftDialog, setShowOpenShiftDialog] = useState(false);
  const [isOpeningShift, setIsOpeningShift] = useState(false);
  const [shiftOpeningBalance, setShiftOpeningBalance] = useState("0");
  const [shiftNotes, setShiftNotes] = useState("Shift Kasir POS");
  const [pendingCashierInfo, setPendingCashierInfo] = useState<{
    cashierId?: string;
    cashierName?: string;
    outletId?: string;
    outletName?: string;
  } | null>(null);

  /**
   * Helper pemrosesan shift kasir pasca-login berhasil
   */
  const handlePostAuthSuccess = async (
    ssoResult: SsoLoginResult,
    pinEntered?: string,
  ) => {
    // 1. Simpan sesi & token SSO/ERP ke storage
    ssoAuthService.saveSessionToStorage(ssoResult);

    // 2. Resolusi Outlet
    setLoadingText("Menghubungkan ke Outlet ERP...");
    let activeOutlet: any = null;
    try {
      const outletRes =
        await OutletApiService.resolveActiveOutletAfterAuth(ssoResult);
      activeOutlet = outletRes.selectedOutlet;
      if (activeOutlet) {
        appLogger.debug(LOG_AUTH, "Outlet aktif setelah auth", activeOutlet);
      }
    } catch (outletErr) {
      appLogger.warn(LOG_AUTH, "Gagal sinkronisasi outlet otomatis", outletErr);
    }

    const outletIdForEdc =
      activeOutlet?.id ||
      OutletApiService.resolveTerminalOutletId() ||
      undefined;
    void syncEdcMasterFromErp(outletIdForEdc).catch((edcErr: unknown) => {
      appLogger.warn(
        LOG_AUTH,
        "Sinkron master EDC latar belakang gagal",
        edcErr,
      );
    });

    // 3. Set Current User di SQLite
    const employee = createEmployeeFromSso(ssoResult, pinEntered);
    appLogger.debug(LOG_AUTH, "Local employee session", employee?.id);
    sqliteDB.setCurrentUser(employee);
    window.dispatchEvent(new Event("user_session_changed"));

    // 4. Cek shift ERP (GET /shifts/me/active, fallback legacy cashier-shifts)
    setLoadingText("Memeriksa shift kasir aktif di ERP...");
    const cashierId = ssoResult.user?.id;
    const outletId =
      activeOutlet?.id || OutletApiService.resolveTerminalOutletId();
    const outletName =
      activeOutlet?.name ||
      OutletApiService.getActiveOutlet()?.name ||
      "SakuPOS - Retail";
    try {
      const activeShift = await ShiftApiService.fetchActiveCashierShift(
        outletId,
        cashierId,
      );
      if (activeShift) {
        appLogger.debug(LOG_AUTH, "Shift aktif", activeShift.id);
        setIsLoading(false);
        onUnlock();
        return;
      }

      // Jika kasir belum memiliki shift aktif, buka dialog untuk start shift
      appLogger.debug(LOG_AUTH, "Belum ada shift aktif — buka dialog shift");
      setPendingCashierInfo({
        cashierId,
        cashierName: ssoResult.user?.name || employee.name,
        outletId,
        outletName,
      });
      setShowOpenShiftDialog(true);
      setIsLoading(false);
    } catch (shiftErr) {
      appLogger.warn(
        LOG_AUTH,
        "Gagal mengecek shift, fallback unlock",
        shiftErr,
      );
      setIsLoading(false);
      onUnlock();
    }
  };

  /**
   * Eksekusi verifikasi PIN (SSO Direct Auth dengan fallback ke PIN lokal)
   */
  const handleVerify = useCallback(
    async (pinToVerify?: string) => {
      const targetPin = pinToVerify ?? pin;
      if (targetPin.length < 4 || isLoading) return;

      setIsLoading(true);
      setLoadingText("Memverifikasi ke SSO Server...");
      setError("");

      try {
        appLogger.debug(LOG_AUTH, "SSO PIN login attempt", {
          pinLength: targetPin.length,
        });
        const ssoResult = await ssoAuthService.loginWithPin(targetPin);

        appLogger.debug(
          LOG_AUTH,
          "SSO PIN login success envelope",
          ssoResult?.success,
        );

        if (ssoResult && ssoResult.success) {
          await handlePostAuthSuccess(ssoResult, targetPin);
          return;
        }
      } catch (ssoErr: unknown) {
        appLogger.error(LOG_AUTH, "SSO PIN login failed", ssoErr);

        const errMessage = ssoErr instanceof Error ? ssoErr.message : "";
        const isOfflineError =
          !navigator.onLine ||
          errMessage.toLowerCase().includes("failed to fetch") ||
          errMessage.toLowerCase().includes("network");

        // Fallback ke PIN Offline Lokal (SQLite) HANYA untuk PIN 4-digit atau jika offline
        if (targetPin.length === 4 || isOfflineError) {
          const localEmployee = sqliteDB.verifyEmployeePin(targetPin);
          if (localEmployee) {
            appLogger.debug(
              LOG_AUTH,
              "Fallback offline SQLite PIN",
              localEmployee.id,
            );
            sqliteDB.setCurrentUser(localEmployee);
            window.dispatchEvent(new Event("user_session_changed"));
            setIsLoading(false);
            onUnlock();
            return;
          }
        }

        const message = errMessage || "PIN SSO tidak valid.";
        setError(message);
        setPin("");
      } finally {
        setIsLoading(false);
        setLoadingText("");
      }
    },
    [pin, isLoading, onUnlock],
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (isLoading || showOpenShiftDialog) return;
      setPin((prev) => {
        if (prev.length < 5) {
          const next = prev + digit;
          if (next.length === 5) {
            setTimeout(() => handleVerify(next), 50);
          }
          return next;
        }
        return prev;
      });
      setError("");
    },
    [isLoading, showOpenShiftDialog, handleVerify],
  );

  const handleDelete = useCallback(() => {
    if (isLoading || showOpenShiftDialog) return;
    setPin((prev) => prev.slice(0, -1));
    setError("");
  }, [isLoading, showOpenShiftDialog]);

  const handleClear = useCallback(() => {
    if (isLoading || showOpenShiftDialog) return;
    setPin("");
    setError("");
  }, [isLoading, showOpenShiftDialog]);

  /**
   * Konfirmasi Buka Shift Kasir Baru di ERP (POST /cashier-shifts)
   */
  const handleConfirmOpenShift = async () => {
    if (!pendingCashierInfo) {
      onUnlock();
      return;
    }

    setIsOpeningShift(true);
    setError("");

    try {
      const balance = Number(shiftOpeningBalance) || 0;
      await ShiftApiService.openCashierShift({
        outlet_id:
          pendingCashierInfo.outletId ||
          OutletApiService.requireTerminalOutletId("buka shift setelah login"),
        outlet_name: pendingCashierInfo.outletName || "SakuPOS - Retail",
        opening_balance: balance,
        notes: shiftNotes.trim() || "Shift Kasir POS",
      });

      setShowOpenShiftDialog(false);
      onUnlock();
    } catch (err: any) {
      appLogger.error(LOG_AUTH, "Gagal membuka shift di ERP", err);
      setError(err?.message || "Gagal membuka shift di server ERP.");
    } finally {
      setIsOpeningShift(false);
    }
  };

  /**
   * Login via Web Popup SSO (OAuth 2.0 PKCE Flow)
   */
  const handleWebSsoLogin = async () => {
    if (isLoading) return;

    setIsLoading(true);
    setLoadingText("Membuka jendela otorisasi SSO...");
    setError("");

    try {
      const ssoResult = await ssoAuthService.loginWithWeb();
      if (ssoResult && ssoResult.success) {
        await handlePostAuthSuccess(ssoResult);
      }
    } catch (err: any) {
      appLogger.error(LOG_AUTH, "Web SSO login failed", err);
      setError(err?.message || "Login SSO dibatalkan atau terjadi kesalahan.");
    } finally {
      setIsLoading(false);
      setLoadingText("");
    }
  };

  // Keyboard navigation & numpad typing
  useEffect(() => {
    if (showOpenShiftDialog) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isLoading) return;

      if (e.key >= "0" && e.key <= "9") {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleDelete();
      } else if (e.key === "Escape") {
        e.preventDefault();
        handleClear();
      } else if (e.key === "Enter") {
        e.preventDefault();
        handleVerify();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    handleDigit,
    handleDelete,
    handleClear,
    handleVerify,
    isLoading,
    showOpenShiftDialog,
  ]);

  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md flex items-center justify-center z-50 p-4 select-none">
      <div className="bg-white dark:bg-slate-800 rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200 dark:border-slate-700 text-center animate-fadeIn">
        {/* ============================================================ */}
        {/* VIEW A: DIALOG BUKA SHIFT KASIR ERP */}
        {/* ============================================================ */}
        {showOpenShiftDialog ? (
          <div className="space-y-4 text-left">
            <div className="text-center">
              <div className="mx-auto w-14 h-14 bg-amber-50 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 rounded-2xl flex items-center justify-center shadow-xs border border-amber-200 dark:border-amber-800 mb-2">
                <Clock className="w-7 h-7" />
              </div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-lg">
                Buka Shift Kasir ERP
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Kasir belum memiliki shift aktif. Buka shift untuk mengaktifkan
                izin transaksi POS.
              </p>
            </div>

            {/* Info Kartu Kasir & Outlet */}
            <div className="p-3 bg-slate-50 dark:bg-slate-700/50 rounded-2xl border border-slate-200 dark:border-slate-600 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" />
                  Kasir:
                </span>
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  {pendingCashierInfo?.cashierName || "Siti Rahayu"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Store className="w-3.5 h-3.5" />
                  Outlet:
                </span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                  {pendingCashierInfo?.outletName || "SakuPOS - Retail"}
                </span>
              </div>
            </div>

            {/* Input Modal Awal / Opening Float */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Coins className="w-3.5 h-3.5 text-amber-500" />
                Modal Awal Kasir (Opening Balance)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                  Rp
                </span>
                <input
                  type="number"
                  min="0"
                  value={shiftOpeningBalance}
                  onChange={(e) => setShiftOpeningBalance(e.target.value)}
                  placeholder="0"
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <p className="text-[10px] text-slate-400">
                Masukkan 0 jika tidak ada modal uang tunai awal.
              </p>
            </div>

            {/* Input Catatan Shift */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Catatan / Sesi Shift
              </label>
              <input
                type="text"
                value={shiftNotes}
                onChange={(e) => setShiftNotes(e.target.value)}
                placeholder="Shift Pagi / Reguler"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {/* Error Message */}
            {error && (
              <div className="p-2.5 bg-rose-50 dark:bg-rose-950/60 rounded-xl border border-rose-200 dark:border-rose-900 flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 animate-fadeIn">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="leading-tight text-[11px] font-medium">
                  {error}
                </span>
              </div>
            )}

            {/* Tombol Aksi */}
            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={isOpeningShift}
                onClick={handleConfirmOpenShift}
                className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-md transition cursor-pointer flex items-center justify-center gap-2"
              >
                {isOpeningShift ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Membuka Shift ERP...</span>
                  </>
                ) : (
                  <>
                    <span>Buka Shift & Masuk POS</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isOpeningShift}
                onClick={() => {
                  setShowOpenShiftDialog(false);
                  onUnlock();
                }}
                className="w-full py-2 text-center text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition cursor-pointer"
              >
                Lewati ke POS (Mode Offline)
              </button>
            </div>
          </div>
        ) : (
          /* ============================================================ */
          /* VIEW B: PIN KEYPAD AUTHENTICATION */
          /* ============================================================ */
          <>
            {/* Header Icon & Brand */}
            <div className="relative mx-auto w-14 h-14 bg-emerald-50 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 rounded-2xl flex items-center justify-center shadow-xs border border-emerald-200 dark:border-emerald-800">
              <Lock className="w-7 h-7" />
              <span
                className="absolute -top-1 -right-1 w-4 h-4 bg-emerald-500 rounded-full border-2 border-white dark:border-slate-800 flex items-center justify-center"
                title="SSO Ready"
              >
                <span className="w-1.5 h-1.5 bg-white rounded-full animate-ping" />
              </span>
            </div>

            <div>
              <div className="flex items-center justify-center gap-1.5 mb-1">
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-lg">
                  SakuPOS - Retail
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300">
                  SSO
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Masukkan 5-digit PIN SSO atau gunakan Akun Web
              </p>
            </div>

            {/* PIN Display Dots (5 digits) */}
            <div className="flex justify-center gap-3 py-1">
              {[0, 1, 2, 3, 4].map((i) => {
                const isFilled = pin.length > i;
                return (
                  <div
                    key={i}
                    className={`w-4 h-4 rounded-full border-2 transition-all duration-150 ${
                      isFilled
                        ? "bg-emerald-600 border-emerald-600 scale-110 shadow-xs"
                        : "border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900"
                    }`}
                  />
                );
              })}
            </div>

            {/* Loading Indicator */}
            {isLoading && (
              <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 rounded-xl border border-emerald-200 dark:border-emerald-800 flex items-center justify-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 animate-fadeIn">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                <span>{loadingText}</span>
              </div>
            )}

            {/* Error Notification */}
            {error && !isLoading && (
              <div className="p-2.5 bg-rose-50 dark:bg-rose-950/60 rounded-xl border border-rose-200 dark:border-rose-900 flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 text-left animate-fadeIn">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="leading-tight text-[11px] font-medium">
                  {error}
                </span>
              </div>
            )}

            {/* Keypad */}
            <div className="grid grid-cols-3 gap-2 max-w-xs mx-auto">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={isLoading}
                  onClick={() => handleDigit(d)}
                  className="py-3 bg-slate-100 dark:bg-slate-700/70 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-2xl font-bold text-slate-800 dark:text-slate-100 text-base transition active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                disabled={isLoading || pin.length === 0}
                onClick={handleDelete}
                className="py-3 bg-slate-100 dark:bg-slate-700/70 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-2xl font-bold text-slate-600 dark:text-slate-300 text-xs transition active:scale-95 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                title="Hapus Digit"
              >
                <Delete className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => handleDigit("0")}
                className="py-3 bg-slate-100 dark:bg-slate-700/70 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-2xl font-bold text-slate-800 dark:text-slate-100 text-base transition active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                disabled={isLoading || pin.length < 4}
                onClick={() => handleVerify()}
                className="py-3 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white rounded-2xl font-bold text-xs shadow-md transition active:scale-95 disabled:opacity-60 cursor-pointer"
              >
                Enter
              </button>
            </div>

            {/* SSO Web Login Alternative Button */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-700 space-y-2">
              <button
                type="button"
                disabled={isLoading}
                onClick={handleWebSsoLogin}
                className="w-full py-2.5 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700/80 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer border border-slate-200 dark:border-slate-600"
              >
                <Globe className="w-4 h-4 text-emerald-600" />
                <span>Login dengan Akun SSO (Web)</span>
                <ExternalLink className="w-3 h-3 text-slate-400" />
              </button>

              <p className="text-[10px] text-slate-400 dark:text-slate-500 flex items-center justify-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Terhubung ke SSO IDP & ERP Cloud</span>
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
