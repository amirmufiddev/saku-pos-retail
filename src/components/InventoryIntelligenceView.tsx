import React, { useState, useEffect, useMemo } from 'react';
import { ShopSettings } from '../types';
import { sqliteDB } from '../db/sqliteStorage';
import {
  InventoryIntelligenceApiService,
  ErpSoldItemSummary,
  ErpWarehouseStockItem,
} from '../services/inventoryIntelligenceApi.service';
import { IncomingStockApiService, ErpWarehouse } from '../services/incomingStockApi.service';
import {
  Zap,
  TrendingUp,
  TrendingDown,
  PackageX,
  AlertTriangle,
  Calendar,
  Cloud,
  Database,
  RefreshCw,
  Search,
  Warehouse,
  BarChart3,
  Layers,
  MapPin,
  Sparkles,
} from 'lucide-react';

interface InventoryIntelligenceViewProps {
  settings: ShopSettings;
}

export const InventoryIntelligenceView: React.FC<InventoryIntelligenceViewProps> = ({ settings }) => {
  const [source, setSource] = useState<'erp' | 'local'>('erp');
  const [activeTab, setActiveTab] = useState<'fast' | 'slow' | 'dead' | 'expiring' | 'low' | 'warehouse'>('fast');
  const [searchQuery, setSearchQuery] = useState('');

  // ERP State
  const [erpLoading, setErpLoading] = useState(false);
  const [erpSoldItems, setErpSoldItems] = useState<ErpSoldItemSummary[]>([]);
  const [erpWarehouseStocks, setErpWarehouseStocks] = useState<ErpWarehouseStockItem[]>([]);
  const [warehouses, setWarehouses] = useState<ErpWarehouse[]>([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  const [erpError, setErpError] = useState<string | null>(null);

  // Local State
  const localProducts = sqliteDB.getProducts();
  const localSales = sqliteDB.getSales();
  const currency = settings.currencySymbol || 'Rp';

  // Fetch ERP Data
  const loadErpData = async () => {
    setErpLoading(true);
    setErpError(null);
    try {
      const [soldRes, stockRes, whRes] = await Promise.all([
        InventoryIntelligenceApiService.getSoldItemsSummary(),
        InventoryIntelligenceApiService.getWarehouseStock({ warehouseId: selectedWarehouseId || undefined }),
        IncomingStockApiService.listWarehouses(),
      ]);

      if (soldRes.ok) {
        setErpSoldItems(soldRes.items);
      } else {
        setErpError(`Laporan terjual ERP: ${soldRes.message}`);
      }

      if (stockRes.ok) {
        setErpWarehouseStocks(stockRes.stockItems);
      }

      if (whRes.ok) {
        setWarehouses(whRes.warehouses);
      }
    } catch (err: any) {
      setErpError(err?.message || 'Gagal terhubung ke ERP Cloud.');
    } finally {
      setErpLoading(false);
    }
  };

  useEffect(() => {
    if (source === 'erp') {
      loadErpData();
    }
  }, [source, selectedWarehouseId]);

  // --- Compute Local Analytics ---
  const localProductSalesMap = useMemo(() => {
    const map: Record<string, number> = {};
    localSales.forEach(s => {
      s.items.forEach(i => {
        map[i.productId] = (map[i.productId] || 0) + i.quantity;
      });
    });
    return map;
  }, [localSales]);

  // Combined fast moving, slow moving, dead stock, and low stock
  const analyticsData = useMemo(() => {
    // Mapping of ERP sold items by ID
    const erpSoldMap = new Map<string, ErpSoldItemSummary>();
    erpSoldItems.forEach(it => {
      erpSoldMap.set(it.productId, it);
    });

    // Mapping of ERP warehouse stock by Item ID
    const erpStockMap = new Map<string, number>();
    erpWarehouseStocks.forEach(ws => {
      erpStockMap.set(ws.itemId, (erpStockMap.get(ws.itemId) || 0) + ws.currentStock);
    });

    const items = localProducts.map(p => {
      const erpSold = erpSoldMap.get(p.id);
      const erpStock = erpStockMap.get(p.id);

      const soldUnits = source === 'erp' ? (erpSold?.totalQuantitySold ?? (localProductSalesMap[p.id] || 0)) : (localProductSalesMap[p.id] || 0);
      const revenue = source === 'erp' ? (erpSold?.totalRevenue ?? (soldUnits * p.sellingPrice)) : (soldUnits * p.sellingPrice);
      const currentStock = source === 'erp' ? (erpStock ?? p.quantity) : p.quantity;

      return {
        ...p,
        soldUnits,
        revenue,
        computedStock: currentStock,
      };
    });

    // Fast moving: > 2 units sold or highest
    const fast = [...items].sort((a, b) => b.soldUnits - a.soldUnits).filter(p => p.soldUnits > 0).slice(0, 20);

    // Slow moving: 1 - 2 units sold
    const slow = items.filter(p => p.soldUnits > 0 && p.soldUnits <= 2);

    // Dead stock: 0 sales
    const dead = items.filter(p => p.soldUnits === 0);

    // Low stock: below minStockLevel or threshold
    const low = items.filter(p => p.computedStock <= (p.minStockLevel || settings.lowStockThreshold));

    // Expiring soon: < 30 days
    const expiring = items.filter(p => {
      if (!p.expiryDate) return false;
      const exp = new Date(p.expiryDate).getTime();
      const thirtyDays = Date.now() + 30 * 24 * 3600 * 1000;
      return exp <= thirtyDays;
    });

    return {
      fast,
      slow,
      dead,
      low,
      expiring,
      all: items,
    };
  }, [localProducts, erpSoldItems, erpWarehouseStocks, source, localProductSalesMap, settings.lowStockThreshold]);

  // Current list filtered by search query
  const displayedItems = useMemo(() => {
    let list: any[] = [];
    if (activeTab === 'fast') list = analyticsData.fast;
    else if (activeTab === 'slow') list = analyticsData.slow;
    else if (activeTab === 'dead') list = analyticsData.dead;
    else if (activeTab === 'low') list = analyticsData.low;
    else if (activeTab === 'expiring') list = analyticsData.expiring;
    else if (activeTab === 'warehouse') list = erpWarehouseStocks;

    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase();
    return list.filter((it: any) =>
      (it.name || it.itemName || '').toLowerCase().includes(q) ||
      (it.category || it.warehouseName || '').toLowerCase().includes(q)
    );
  }, [activeTab, analyticsData, erpWarehouseStocks, searchQuery]);

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Zap className="w-6 h-6 text-amber-500" />
            Inventory Intelligence & Analytics
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Analisis rotasi produk, dead stock, risiko kadaluwarsa, dan level stok gudang ERP terpadu.
          </p>
        </div>

        {/* Source Switcher */}
        <div className="flex items-center gap-2">
          <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
            <button
              onClick={() => setSource('erp')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                source === 'erp' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>ERP Cloud (Terpadu)</span>
            </button>
            <button
              onClick={() => setSource('local')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                source === 'local' ? 'bg-amber-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              <span>Offline SQLite POS</span>
            </button>
          </div>

          {source === 'erp' && (
            <button
              onClick={loadErpData}
              disabled={erpLoading}
              className="p-2 bg-sky-100 hover:bg-sky-200 dark:bg-sky-950 dark:hover:bg-sky-900 text-sky-700 dark:text-sky-300 rounded-xl transition cursor-pointer"
              title="Refresh Data ERP"
            >
              <RefreshCw className={`w-4 h-4 ${erpLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {erpError && source === 'erp' && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{erpError} Sistem beralih menampilkan fallback data SQLite lokal.</span>
        </div>
      )}

      {/* Analytics Summary Banner */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-600" /> Fast Moving
          </div>
          <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-1">
            {analyticsData.fast.length} <span className="text-xs font-normal text-slate-400">SKU</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase flex items-center gap-1">
            <TrendingDown className="w-3.5 h-3.5 text-amber-600" /> Slow Moving
          </div>
          <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-1">
            {analyticsData.slow.length} <span className="text-xs font-normal text-slate-400">SKU</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase flex items-center gap-1">
            <PackageX className="w-3.5 h-3.5 text-rose-600" /> Dead Stock
          </div>
          <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-1">
            {analyticsData.dead.length} <span className="text-xs font-normal text-slate-400">SKU</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 text-sky-600" /> Low Stock
          </div>
          <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-1">
            {analyticsData.low.length} <span className="text-xs font-normal text-slate-400">SKU</span>
          </div>
        </div>
      </div>

      {/* Filter Tabs & Warehouse Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          <button
            onClick={() => setActiveTab('fast')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 ${
              activeTab === 'fast' ? 'bg-emerald-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Fast Moving ({analyticsData.fast.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('slow')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 ${
              activeTab === 'slow' ? 'bg-amber-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <TrendingDown className="w-3.5 h-3.5" />
            <span>Slow Moving ({analyticsData.slow.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('dead')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 ${
              activeTab === 'dead' ? 'bg-rose-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <PackageX className="w-3.5 h-3.5" />
            <span>Dead Stock ({analyticsData.dead.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('low')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 ${
              activeTab === 'low' ? 'bg-sky-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Low Stock ({analyticsData.low.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('expiring')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 ${
              activeTab === 'expiring' ? 'bg-purple-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Expiry Risk ({analyticsData.expiring.length})</span>
          </button>

          {source === 'erp' && (
            <button
              onClick={() => setActiveTab('warehouse')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 ${
                activeTab === 'warehouse' ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Warehouse className="w-3.5 h-3.5" />
              <span>Stok Gudang ERP ({erpWarehouseStocks.length})</span>
            </button>
          )}
        </div>

        {/* Warehouse Selector & Search */}
        <div className="flex items-center gap-2">
          {source === 'erp' && warehouses.length > 0 && (
            <select
              value={selectedWarehouseId}
              onChange={e => setSelectedWarehouseId(e.target.value)}
              className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-700 dark:text-slate-200 outline-none"
            >
              <option value="">Semua Gudang ERP</option>
              {warehouses.map(w => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}

          <div className="relative w-48">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Cari item..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-700 dark:text-slate-200 outline-none"
            />
          </div>
        </div>
      </div>

      {/* Product List Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {displayedItems.length === 0 ? (
          <div className="col-span-full py-12 text-center text-slate-400 space-y-2">
            <BarChart3 className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-xs">Tidak ada data untuk kategori analytics yang dipilih.</p>
          </div>
        ) : activeTab === 'warehouse' ? (
          // Warehouse stock cards
          displayedItems.map((ws: ErpWarehouseStockItem) => (
            <div
              key={ws.id || ws.itemId}
              className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 shadow-xs hover:border-indigo-400 transition"
            >
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-mono bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 px-2 py-0.5 rounded-md">
                    {ws.warehouseName || 'Gudang ERP'}
                  </span>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm mt-1">{ws.itemName}</h3>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">ID: {ws.itemId}</div>
                </div>

                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Stok Gudang</span>
                  <span className="text-base font-black text-indigo-600 dark:text-indigo-400">
                    {ws.currentStock} pcs
                  </span>
                </div>
              </div>

              {ws.minimumStock != null && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex justify-between text-xs text-slate-500">
                  <span>Min Stock: {ws.minimumStock}</span>
                  {ws.unitCost != null && (
                    <span>HPP: {currency}{ws.unitCost.toLocaleString()}</span>
                  )}
                </div>
              )}
            </div>
          ))
        ) : (
          // Product Analytics Cards
          displayedItems.map((product: any) => (
            <div
              key={product.id}
              className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 shadow-xs hover:border-slate-300 dark:hover:border-slate-600 transition"
            >
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-mono bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded-md text-slate-500">
                    {product.category}
                  </span>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm mt-1">{product.name}</h3>
                  <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-1">
                    <MapPin className="w-3 h-3 text-amber-500" />
                    <span>Shelf: {product.shelfLocation || 'Unassigned'}</span>
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">
                    {source === 'erp' ? 'Stok Terpadu' : 'Stok Lokal'}
                  </span>
                  <span
                    className={`text-base font-bold ${
                      product.computedStock <= settings.lowStockThreshold ? 'text-rose-600' : 'text-emerald-600'
                    }`}
                  >
                    {product.computedStock} {product.unit || 'pcs'}
                  </span>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex justify-between text-xs text-slate-600 dark:text-slate-300">
                <span>
                  Terjual: <strong className="text-emerald-600 font-bold">{product.soldUnits}</strong>
                </span>
                <span>
                  Harga: <strong>{currency}{Number(product.sellingPrice || 0).toLocaleString()}</strong>
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
