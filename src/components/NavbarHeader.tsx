import React, { useState, useEffect } from "react";
import { ShopSettings } from "../types";
import {
  ShoppingCart,
  Database,
  Plus,
  Store,
  Clock,
  HardDrive,
  WifiOff,
  Search,
  Lock,
  UserCheck,
  LogOut,
  Building,
  ArrowLeft,
} from "lucide-react";
import { sqliteDB } from "../db/sqliteStorage";
import { ssoAuthService } from "../services/ssoAuthService";
import { OutletApiService, ErpOutlet } from "../services/outletApi.service";
import { OutletSwitchModal } from "./OutletSwitchModal";
import { SyncStatusBadge } from "./SyncStatusBadge";
import AppLogo from "../../assets/logo.png";

interface NavbarHeaderProps {
  settings: ShopSettings;
  onUpdateSettings: (newSettings: Partial<ShopSettings>) => void;
  onNavigate: (tab: any) => void;
  activeTab: string;
  onOpenSearch?: () => void;
  onLockTerminal?: () => void;
  onGoBack?: () => void;
  canGoBack?: boolean;
}

export const NavbarHeader: React.FC<NavbarHeaderProps> = ({
  settings,
  onUpdateSettings,
  onNavigate,
  activeTab,
  onOpenSearch,
  onLockTerminal,
  onGoBack,
  canGoBack = false,
}) => {
  const [timeStr, setTimeStr] = useState<string>("");
  const [currentUser, setCurrentUser] = useState(() =>
    sqliteDB.getCurrentUser(),
  );
  const [activeOutlet, setActiveOutlet] = useState<ErpOutlet | null>(() =>
    OutletApiService.getActiveOutlet(),
  );
  const [isOutletModalOpen, setIsOutletModalOpen] = useState(false);

  useEffect(() => {
    const handleSessionChange = () => {
      setCurrentUser(sqliteDB.getCurrentUser());
      setActiveOutlet(OutletApiService.getActiveOutlet());
    };
    window.addEventListener("user_session_changed", handleSessionChange);
    window.addEventListener("outlet_changed", handleSessionChange);
    return () => {
      window.removeEventListener("user_session_changed", handleSessionChange);
      window.removeEventListener("outlet_changed", handleSessionChange);
    };
  }, []);

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTimeStr(
        now.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <header className="no-print bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 h-14 pos-mini:h-12 px-2.5 sm:px-4 pos-mini:px-2 flex items-center justify-between gap-2 pos-mini:gap-1 shadow-xs sticky top-0 z-30 select-none">
      {/* Left branding & Electron Window decoration */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink">
        {/* Electron Window Control Buttons Simulation */}
        <div className="hidden lg:flex items-center gap-1.5 mr-1 shrink-0">
          <div
            className="w-3 h-3 rounded-full bg-rose-500/80 hover:bg-rose-600 transition cursor-pointer"
            title="Close Application"
          />
          <div
            className="w-3 h-3 rounded-full bg-amber-500/80 hover:bg-amber-600 transition cursor-pointer"
            title="Minimize Application"
          />
          <div
            className="w-3 h-3 rounded-full bg-emerald-500/80 hover:bg-emerald-600 transition cursor-pointer"
            title="Maximize Window"
          />
        </div>

        <div className="flex items-center gap-2 min-w-0">
          {onGoBack && (
            <button
              type="button"
              onClick={onGoBack}
              disabled={!canGoBack}
              title="Kembali (Alt + ←)"
              className="p-1.5 sm:p-2 rounded-lg border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="h-9 px-2 bg-white rounded-lg border border-slate-200 flex items-center justify-center shadow-xs overflow-hidden shrink-0">
            <img
              src={
                settings.merchantLogo && settings.merchantLogo !== "/logo.png"
                  ? settings.merchantLogo
                  : AppLogo
              }
              alt="SakuPOS - Retail Logo"
              className="h-6 w-auto object-contain"
            />
          </div>
          <div className="min-w-0">
            <h1 className="font-bold text-slate-800 dark:text-slate-100 text-xs sm:text-sm leading-tight flex items-center gap-1.5 sm:gap-2">
              <span className="truncate max-w-[90px] pos-mini:max-w-[72px] sm:max-w-[170px] md:max-w-[220px]">
                {settings.shopName || "SakuPOS - Retail"}
              </span>
              <span className="hidden 2xl:inline-flex text-[10px] bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-md font-mono border border-slate-200 dark:border-slate-600 shrink-0">
                v2.0 Commercial
              </span>
            </h1>
            <p className="hidden xl:flex text-[11px] text-slate-500 dark:text-slate-400 items-center gap-1.5">
              <span className="flex items-center text-emerald-600 dark:text-emerald-400 font-medium gap-1">
                <WifiOff className="w-3 h-3" />
                100% Offline
              </span>
              <span>•</span>
              <span className="flex items-center gap-1 font-mono text-slate-600 dark:text-slate-400">
                <HardDrive className="w-3 h-3 text-sky-500" />
                Local SQLite DB
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* Right Controls & Quick Action Buttons */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Global Search Button */}
        {onOpenSearch && (
          <button
            onClick={onOpenSearch}
            className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 bg-slate-100 dark:bg-slate-700/60 hover:bg-slate-200 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-medium transition border border-slate-200 dark:border-slate-600/50"
            title="Global Search (Ctrl + K)"
          >
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="hidden xl:inline">Search...</span>
            <kbd className="hidden xl:inline-block px-1.5 py-0.5 bg-white dark:bg-slate-800 rounded text-[9px] font-mono border text-slate-400">
              Ctrl K
            </kbd>
          </button>
        )}

        {/* Live Clock */}
        <div className="hidden 2xl:flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-300 text-xs font-mono px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-600/50 shrink-0">
          <Clock className="w-3.5 h-3.5 text-slate-500" />
          <span>{timeStr}</span>
        </div>

        {/* Active Outlet / Branch Indicator */}
        {activeOutlet && (
          <button
            onClick={() => setIsOutletModalOpen(true)}
            className="hidden md:flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sky-800 dark:text-sky-300 rounded-xl text-xs font-semibold border border-sky-200 dark:border-sky-800/60 transition cursor-pointer shrink-0"
            title={`Outlet: ${activeOutlet.name} (${activeOutlet.code || activeOutlet.id}) - Klik untuk ganti`}
          >
            <Building className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="font-bold max-w-[80px] lg:max-w-[120px] truncate">
              {activeOutlet.name}
            </span>
          </button>
        )}

        {/* Durable Offline / Cloud Sync Status Badge */}
        <div className="shrink-0">
          <SyncStatusBadge />
        </div>

        {/* Active Staff Session Indicator & Logout Button */}
        {currentUser ? (
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <div
              className="px-2 sm:px-2.5 py-1.5 bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-slate-200 dark:border-slate-600/50"
              title={`Logged in as ${currentUser.name} (${currentUser.role})`}
            >
              <UserCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="font-bold max-w-[70px] sm:max-w-[100px] lg:max-w-[130px] truncate">
                {currentUser.name}
              </span>
              <span className="hidden lg:inline-block text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300 font-semibold shrink-0">
                {currentUser.role}
              </span>
            </div>

            <button
              onClick={async () => {
                await ssoAuthService.logout();
                sqliteDB.setCurrentUser(null);
                window.dispatchEvent(new Event("user_session_changed"));
                onLockTerminal?.();
              }}
              className="px-2 sm:px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-400 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition border border-rose-200 dark:border-rose-900/50 cursor-pointer shrink-0"
              title="Logout from SakuPOS - Retail"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">Logout</span>
            </button>
          </div>
        ) : (
          <button
            onClick={onLockTerminal}
            className="px-2.5 sm:px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition shadow-xs shrink-0"
          >
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Login Staff</span>
          </button>
        )}

        {/* Quick New Sale POS Shortcut */}
        <button
          onClick={() => onNavigate("pos")}
          className={`px-2.5 sm:px-3.5 py-1.5 rounded-xl font-medium text-xs flex items-center gap-1.5 transition shadow-xs shrink-0 ${
            activeTab === "pos"
              ? "bg-emerald-600 text-white shadow-emerald-200"
              : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
          }`}
        >
          <ShoppingCart className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">New Sale (F2)</span>
          <span className="sm:hidden font-bold">F2</span>
        </button>
      </div>

      {/* Outlet Switch Modal */}
      <OutletSwitchModal
        isOpen={isOutletModalOpen}
        onClose={() => setIsOutletModalOpen(false)}
        onOutletSelected={(selected) => setActiveOutlet(selected)}
      />
    </header>
  );
};
