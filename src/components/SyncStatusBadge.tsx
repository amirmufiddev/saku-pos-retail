import React, { useState, useEffect } from 'react';
import { Cloud, CloudOff, RefreshCw, AlertTriangle, CheckCircle } from 'lucide-react';
import { TransactionSyncService } from '../services/transactionSync.service';
import { runErpCatalogAutoSync } from '../services/erpCatalogAutoSync.service';
import { flushAllPendingPosSaleSync } from '../services/posSaleErpSync.service';
import { sqliteDB } from '../db/sqliteStorage';
import { SyncStats, ProductSyncMeta } from '../types';

export const SyncStatusBadge: React.FC = () => {
  const [stats, setStats] = useState<SyncStats>(sqliteDB.getOutboxStats());
  const [productMeta, setProductMeta] = useState<ProductSyncMeta>(sqliteDB.getProductSyncMeta());
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isManualSyncing, setIsManualSyncing] = useState<boolean>(false);

  useEffect(() => {
    const unsubscribe = TransactionSyncService.subscribe((newStats) => {
      setStats(newStats);
      setProductMeta(sqliteDB.getProductSyncMeta());
    });

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Start background sync worker
    TransactionSyncService.startWorker();

    return () => {
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleManualSync = async () => {
    if (isManualSyncing || !isOnline) return;
    setIsManualSyncing(true);

    try {
      // 0. Kembalikan antrean yang ditolak validasi sebelumnya (NEEDS_REVIEW) ke PENDING
      if (stats.needsReviewCount > 0) {
        await sqliteDB.requeueNeedsReviewOutbox();
      }
      // 1. Flush antrean POS sale ERP sync
      await flushAllPendingPosSaleSync();
      // 2. Trigger transaction outbox sync
      TransactionSyncService.triggerImmediateSync();
      // 3. Katalog retail resmi (GET /products/all-type + JWT)
      await runErpCatalogAutoSync();
    } catch (e) {
      console.error('Manual sync error:', e);
    } finally {
      setIsManualSyncing(false);
      setStats(sqliteDB.getOutboxStats());
      setProductMeta(sqliteDB.getProductSyncMeta());
    }
  };

  const pendingTotal = stats.pendingCount + stats.retryWaitCount + stats.inFlightCount;

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 bg-slate-900/80 border border-slate-700/60 rounded-lg px-2 sm:px-2.5 py-1 text-xs select-none shrink-0">
      {/* Network connectivity icon */}
      {isOnline ? (
        <span className="flex items-center text-emerald-400 gap-1 font-medium" title="Terhubung ke Jaringan / Cloud">
          <Cloud className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden lg:inline">Online</span>
        </span>
      ) : (
        <span className="flex items-center text-amber-400 gap-1 font-medium" title="Offline: Transaksi disimpan durable di antrean SQLite">
          <CloudOff className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden lg:inline">Offline</span>
        </span>
      )}

      <span className="text-slate-600">|</span>

      {/* Outbox Queue status */}
      {pendingTotal > 0 ? (
        <button
          onClick={handleManualSync}
          disabled={!isOnline || isManualSyncing}
          className="flex items-center gap-1 sm:gap-1.5 text-orange-400 hover:text-orange-300 font-medium cursor-pointer shrink-0"
          title={`${pendingTotal} transaksi menunggu sinkronisasi ke ERP. Klik untuk sinkronisasi sekarang.`}
        >
          <RefreshCw className={`w-3 h-3 shrink-0 ${isManualSyncing || stats.inFlightCount > 0 ? 'animate-spin' : ''}`} />
          <span>{pendingTotal}<span className="hidden sm:inline"> Antrean</span></span>
        </button>
      ) : (
        <div className="flex items-center gap-1 text-slate-400 shrink-0" title="Seluruh transaksi lokal sudah tersinkron ke cloud">
          <CheckCircle className="w-3 h-3 text-emerald-500 shrink-0" />
          <span className="hidden xl:inline">Tersinkron</span>
        </div>
      )}

      {/* Review needed badge (klik untuk coba sinkron ulang) */}
      {stats.needsReviewCount > 0 && (
        <button
          onClick={handleManualSync}
          disabled={!isOnline || isManualSyncing}
          className="flex items-center gap-1 text-rose-400 hover:text-rose-300 font-semibold bg-rose-950/60 hover:bg-rose-900/80 border border-rose-800/60 px-1.5 py-0.5 rounded text-[11px] shrink-0 cursor-pointer transition disabled:opacity-50"
          title={`${stats.needsReviewCount} transaksi membutuhkan peninjauan (ditolak validasi server). Klik untuk antrekan dan coba kirim ulang ke ERP.`}
        >
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>{stats.needsReviewCount}</span>
        </button>
      )}

      {/* Manual sync button */}
      <button
        onClick={handleManualSync}
        disabled={!isOnline || isManualSyncing}
        className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
        title="Sync Sekarang (Produk & Transaksi)"
      >
        <RefreshCw className={`w-3 h-3 ${isManualSyncing ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
};
