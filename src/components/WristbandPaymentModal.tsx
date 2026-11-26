import React, { useState, useEffect, useRef } from "react";
import { CartItem } from "../types";
import {
  AppCoinApiService,
  WristbandAccount,
} from "../services/storeCoinApi.service";
import { convertRupiahToCoins, formatCoins } from "../utils/storeCoin.util";
import { NfcService } from "../services/nfcService";
import {
  Coins,
  Nfc,
  CheckCircle2,
  AlertCircle,
  X,
  Loader2,
  UserCheck,
  ShieldCheck,
  Sparkles,
  ArrowRight,
  ShoppingBag,
} from "lucide-react";

interface WristbandPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalIdr: number;
  rate?: number;
  invoiceNumber?: string;
  cart?: CartItem[];
  customerName?: string;
  customerPhone?: string;
  onPaymentSuccess: (
    nfcCode: string,
    customerName: string,
    coinAmount: number,
    encryptedKey: string,
    customerId: string,
  ) => void;
}

export const WristbandPaymentModal: React.FC<WristbandPaymentModalProps> = ({
  isOpen,
  onClose,
  totalIdr,
  rate = 1000,
  invoiceNumber,
  cart = [],
  customerName,
  customerPhone,
  onPaymentSuccess,
}) => {
  const [nfcInput, setNfcInput] = useState<string>("");
  const [account, setAccount] = useState<WristbandAccount | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pcscReaderName, setPcscReaderName] = useState<string | null>(null);
  const [isPcscActive, setIsPcscActive] = useState<boolean>(false);

  const inputRef = useRef<HTMLInputElement | null>(null);

  const requiredCoins = convertRupiahToCoins(totalIdr, rate, "floor");

  useEffect(() => {
    if (!isOpen) return;

    setErrorMessage(null);
    setAccount(null);
    setNfcInput("");
    setTimeout(() => {
      if (inputRef.current) inputRef.current.focus();
    }, 100);

    // Auto-connect to PC/SC NFC Reader (ACS ACR122U, etc.)
    let unsubScan = () => {};
    let unsubConnected = () => {};
    let unsubDisconnected = () => {};

    if (NfcService.isSupported()) {
      NfcService.start().then((res) => {
        if (res.success && res.readers && res.readers.length > 0) {
          setIsPcscActive(true);
          setPcscReaderName(res.readers[0]);
        }
      });

      unsubScan = NfcService.onScan((payload) => {
        if (!payload?.scannedUid || !payload.scannedEncryptedKey) {
          setErrorMessage(
            "Kunci gelang tidak terbaca. Tempelkan ulang pada reader NFC.",
          );
          setAccount(null);
          return;
        }
        const uid = payload.scannedUid.toUpperCase();
        setNfcInput(uid);
        void handleCheckBalance(uid, payload.scannedEncryptedKey);
      });

      unsubConnected = NfcService.onReaderConnected((data) => {
        setIsPcscActive(true);
        setPcscReaderName(data?.readerName || "ACR122U / PC-SC");
      });

      unsubDisconnected = NfcService.onReaderDisconnected(() => {
        setIsPcscActive(false);
        setPcscReaderName(null);
      });
    }

    return () => {
      unsubScan();
      unsubConnected();
      unsubDisconnected();
    };
  }, [isOpen]);

  const handleCheckBalance = async (
    codeToTest: string,
    encryptedKey: string,
  ) => {
    if (!codeToTest.trim() || !encryptedKey.trim()) {
      setErrorMessage(
        "Tempelkan gelang pada reader NFC. UID dan kunci kartu wajib terbaca.",
      );
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);
    try {
      const acc = await AppCoinApiService.checkWristbandBalance(
        codeToTest,
        encryptedKey,
      );
      setAccount(acc);
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : "Gagal membaca kartu NFC Wristband.";
      setErrorMessage(message);
      setAccount(null);
    } finally {
      setIsLoading(false);
    }
  };

  const handleConfirmPayment = async () => {
    if (!account) return;

    if (account.balance < requiredCoins) {
      setErrorMessage(
        `Saldo Koin tidak mencukupi (${account.balance} Coin). Diperlukan: ${requiredCoins} Coin.`,
      );
      return;
    }

    const encryptedKey = account.encrypted_key?.trim();
    if (!encryptedKey) {
      setErrorMessage(
        "Kunci gelang belum terbaca. Tempelkan ulang pada reader NFC.",
      );
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const customerId = account.customer_id?.trim();
      if (!customerId) {
        setErrorMessage(
          "Member tidak terdeteksi pada gelang ini. Tidak dapat melanjutkan pembayaran Store Coin.",
        );
        return;
      }

      const payerName = (
        account.customer_name ||
        customerName ||
        "Pengunjung"
      ).trim();

      onPaymentSuccess(
        account.nfc_code,
        payerName,
        requiredCoins,
        encryptedKey,
        customerId,
      );
      onClose();
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : "Gagal memproses pembayaran wristband.";
      setErrorMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const isInsufficient = account ? account.balance < requiredCoins : false;

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full overflow-hidden shadow-2xl text-white">
        {/* Header Modal */}
        <div className="bg-gradient-to-r from-orange-600 to-amber-600 p-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center border border-white/30">
              <Nfc className="w-5 h-5 text-white animate-pulse" />
            </div>
            <div>
              <h3 className="font-bold text-lg leading-tight flex items-center gap-1.5">
                Pembayaran Store Coin
                <Sparkles className="w-4 h-4 text-amber-200 fill-amber-200" />
              </h3>
              <p className="text-xs text-orange-100 font-medium">
                Scan Store Coin
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-black/20 hover:bg-black/40 flex items-center justify-center transition"
          >
            <X className="w-4 h-4 text-white" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Cart Total Summary */}
          <div className="bg-slate-800/80 border border-slate-700/60 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs text-slate-400 font-medium uppercase tracking-wider block">
                  Tagihan Pembayaran
                </span>
                <span className="text-xl font-black text-white">
                  Rp {totalIdr.toLocaleString("id-ID")}
                </span>
              </div>
              <div className="text-right bg-orange-500/10 border border-orange-500/30 px-3 py-1.5 rounded-xl">
                <span className="text-[10px] text-orange-400 font-bold uppercase tracking-wider block">
                  Wajib Bayar
                </span>
                <span className="text-lg font-black text-orange-400 flex items-center gap-1">
                  <Coins className="w-4 h-4 text-amber-400 fill-amber-400" />
                  {requiredCoins} Coin
                </span>
              </div>
            </div>

            {/* Item Order Overview */}
            {cart.length > 0 && (
              <div className="pt-2 border-t border-slate-700/60">
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
                  <span className="flex items-center gap-1 font-semibold text-slate-300">
                    <ShoppingBag className="w-3.5 h-3.5 text-orange-400" />
                    <span>
                      Daftar Item ({cart.reduce((s, c) => s + c.quantity, 0)}{" "}
                      pcs)
                    </span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {invoiceNumber || "Draft Sale"}
                  </span>
                </div>
                <div className="max-h-24 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
                  {cart.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between text-[11px] bg-slate-900/60 px-2 py-1 rounded-lg"
                    >
                      <span className="text-slate-300 truncate max-w-[200px]">
                        {item.quantity}x {item.product.name}
                      </span>
                      <span className="text-orange-300 font-mono font-semibold">
                        {convertRupiahToCoins(item.totalPrice, rate, "floor")}{" "}
                        Coin
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* NFC Hardware Connection Status Banner */}
          <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full ${isPcscActive ? "bg-amber-400" : "bg-slate-400"} opacity-75`}
                ></span>
                <span
                  className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isPcscActive ? "bg-amber-500" : "bg-slate-500"}`}
                ></span>
              </span>
              <span className="font-semibold text-slate-300">
                Pembaca NFC:{" "}
                {isPcscActive ? (
                  <span className="text-amber-400 font-bold">
                    PC/SC Reader ({pcscReaderName || "ACR122U"})
                  </span>
                ) : (
                  <span className="text-slate-400 font-bold">
                    Auto-Scan Keyboard / Manual
                  </span>
                )}
              </span>
            </div>
            <span
              className={`text-[10px] px-2 py-0.5 rounded font-mono font-bold ${
                isPcscActive
                  ? "bg-amber-950 text-amber-300 border border-amber-800"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {isPcscActive ? "PC/SC CONNECTED" : "KEYBOARD READY"}
            </span>
          </div>

          {/* NFC Wristband Code Input / Reader Scanner */}
          <div>
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2 flex items-center justify-between">
              <span>Scan</span>
              <span className="text-[10px] text-amber-400 font-semibold">
                Tap gelang
              </span>
            </label>
          </div>

          {/* Account & Balance Info Card */}
          {account && (
            <div
              className={`p-4 rounded-2xl border transition-all ${isInsufficient ? "bg-rose-950/20 border-rose-800/60" : "bg-emerald-950/20 border-emerald-800/60"}`}
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm ${isInsufficient ? "bg-rose-500/20 text-rose-400" : "bg-emerald-500/20 text-emerald-400"}`}
                  >
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-white">
                      {account.customer_name}
                    </h4>
                    <span className="text-xs text-emerald-400 font-semibold flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" /> Gelang NFC
                      Terverifikasi
                    </span>
                  </div>
                </div>
                <span className="text-[10px] bg-emerald-500/20 text-emerald-400 font-bold px-2 py-0.5 rounded-full border border-emerald-500/30 uppercase">
                  {account.wallet_status}
                </span>
              </div>

              <div className="mt-3 pt-3 border-t border-slate-800/80 flex items-center justify-between">
                <div>
                  <span className="text-[11px] text-slate-400 block font-medium">
                    Saldo Wristband Aktif
                  </span>
                  <span className="text-xl font-black text-amber-400 flex items-center gap-1">
                    <Coins className="w-4 h-4 fill-amber-400" />
                    {formatCoins(account.balance)}
                  </span>
                </div>

                {isInsufficient ? (
                  <div className="text-right max-w-[9rem]">
                    <span className="text-[10px] text-rose-400 font-semibold block">
                      Saldo tidak cukup
                    </span>
                    <span className="text-xs font-bold text-rose-300">
                      Kurang {formatCoins(requiredCoins - account.balance)}
                    </span>
                  </div>
                ) : (
                  <div className="text-right">
                    <span className="text-[10px] text-emerald-400 font-semibold block">
                      Sisa Saldo Setelah TRX
                    </span>
                    <span className="text-sm font-bold text-emerald-300">
                      {account.balance - requiredCoins} Coin
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Error / Alert Message */}
          {errorMessage && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-300 rounded-xl text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Payment CTA Button */}
          <button
            onClick={handleConfirmPayment}
            disabled={!account || isInsufficient || isSubmitting || isLoading}
            className={`w-full py-3.5 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition shadow-lg disabled:opacity-50 disabled:cursor-not-allowed ${
              !account || isInsufficient
                ? "bg-slate-700 text-slate-400"
                : "bg-orange-600 hover:bg-orange-500 text-white"
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Memproses Potong Saldo Koin...
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                Konfirmasi Pembayaran ({requiredCoins} Coin)
                <ArrowRight className="w-4 h-4 ml-auto" />
              </>
            )}
          </button>
        </div>

        {/* Footer info */}
        <div className="bg-slate-950 px-6 py-3 border-t border-slate-800 text-center">
          <p className="text-[11px] text-slate-400">
            Redenomination Rate:{" "}
            <strong className="text-orange-400">1.000 IDR = 1 Store Coin</strong>{" "}
            (Pajak PPN: 0%)
          </p>
        </div>
      </div>
    </div>
  );
};
