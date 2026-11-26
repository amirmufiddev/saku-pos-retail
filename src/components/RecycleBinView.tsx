import React, { useState, useMemo } from 'react';
import { sqliteDB } from '../db/sqliteStorage';
import { RecycleBinItem } from '../types';
import { 
  Trash2, 
  RotateCcw, 
  AlertTriangle, 
  CheckCircle2, 
  Package, 
  Users, 
  Truck, 
  TrendingDown,
  Receipt,
  Search,
  Filter,
  Info,
  Clock,
  ShieldAlert,
  Database
} from 'lucide-react';

export const RecycleBinView: React.FC = () => {
  const [items, setItems] = useState<RecycleBinItem[]>(() => sqliteDB.getRecycleBin());
  const [successMsg, setSuccessMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [selectedType, setSelectedType] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [confirmEmptyModal, setConfirmEmptyModal] = useState<boolean>(false);
  const [confirmDeleteSingle, setConfirmDeleteSingle] = useState<RecycleBinItem | null>(null);

  const refresh = () => {
    setItems(sqliteDB.getRecycleBin());
  };

  const handleRestore = (id: string, title: string) => {
    const ok = sqliteDB.restoreFromRecycleBin(id);
    if (ok) {
      setSuccessMsg({ ok: true, text: `Berhasil memulihkan "${title}" kembali ke database lokal aktif.` });
      setTimeout(() => setSuccessMsg(null), 4000);
      refresh();
    }
  };

  const handleEmpty = () => {
    sqliteDB.emptyRecycleBin();
    setConfirmEmptyModal(false);
    refresh();
    setSuccessMsg({ ok: true, text: 'Tempat sampah lokal berhasil dikosongkan sepenuhnya.' });
    setTimeout(() => setSuccessMsg(null), 3500);
  };

  const handleDeletePermanently = (item: RecycleBinItem) => {
    const ok = sqliteDB.deletePermanentlyFromRecycleBin(item.id);
    if (ok) {
      setConfirmDeleteSingle(null);
      refresh();
      setSuccessMsg({ ok: true, text: `Item "${item.title}" telah dihapus secara permanen dari cache lokal.` });
      setTimeout(() => setSuccessMsg(null), 3500);
    }
  };

  // Filter items based on type and search query
  const filteredItems = useMemo(() => {
    return items.filter(item => {
      const matchType = selectedType === 'ALL' || item.type === selectedType;
      const q = searchTerm.toLowerCase().trim();
      const matchSearch =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.originalId.toLowerCase().includes(q) ||
        item.deletedBy.toLowerCase().includes(q);
      return matchType && matchSearch;
    });
  }, [items, selectedType, searchTerm]);

  // Count by item type
  const counts = useMemo(() => {
    const res: Record<string, number> = { ALL: items.length, Product: 0, Customer: 0, Supplier: 0, Expense: 0, Sale: 0 };
    items.forEach(it => {
      if (res[it.type] !== undefined) {
        res[it.type]++;
      }
    });
    return res;
  }, [items]);

  const getItemIcon = (type: RecycleBinItem['type']) => {
    switch (type) {
      case 'Product': return <Package className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />;
      case 'Customer': return <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />;
      case 'Supplier': return <Truck className="w-4 h-4 text-purple-600 dark:text-purple-400" />;
      case 'Expense': return <TrendingDown className="w-4 h-4 text-rose-600 dark:text-rose-400" />;
      case 'Sale': return <Receipt className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
      default: return <Database className="w-4 h-4 text-slate-500" />;
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      
      {/* Toast Feedback */}
      {successMsg && (
        <div className={`p-4 border rounded-2xl flex items-center justify-between text-xs font-semibold ${
          successMsg.ok
            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
            : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
        }`}>
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>{successMsg.text}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="p-1 hover:opacity-75">
            &times;
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Trash2 className="w-6 h-6 text-rose-600 dark:text-rose-400" />
            Recycle Bin & Local Recovery Center
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Penampungan sementara aman untuk item cache SQLite yang dihapus secara lokal dengan fitur 1-klik pemulihan.
          </p>
        </div>

        {items.length > 0 && (
          <button
            onClick={() => setConfirmEmptyModal(true)}
            className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold text-xs shadow-xs transition flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            Kosongkan Tempat Sampah
          </button>
        )}
      </div>

      {/* Info Notice: Arsitektur Soft-Delete Lokal vs ERP Admin */}
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-700 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300">
        <Info className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-bold text-slate-800 dark:text-slate-100">
            Arsitektur Soft-Delete: Cache SQLite Lokal vs Master ERP
          </p>
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
            Tempat sampah ini mengelola soft-delete pada cache SQLite lokal terminal POS (pelanggan toko offline, draft supplier lokal, catatan kasbon/opex kasir, dsb). Master produk resmi dan data enterprise pada ERP Cloud dikelola secara terpusat oleh admin backoffice melalui mekanisme soft-delete ERP.
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          
          {/* Type Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'ALL', label: 'Semua Item', count: counts.ALL },
              { id: 'Product', label: 'Produk', count: counts.Product },
              { id: 'Customer', label: 'Pelanggan', count: counts.Customer },
              { id: 'Supplier', label: 'Supplier', count: counts.Supplier },
              { id: 'Expense', label: 'Opex/Expense', count: counts.Expense },
              { id: 'Sale', label: 'Transaksi', count: counts.Sale },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedType(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  selectedType === tab.id
                    ? 'bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-300'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  selectedType === tab.id
                    ? 'bg-white/20 text-white dark:bg-black/20 dark:text-slate-900'
                    : 'bg-slate-200 dark:bg-slate-600 text-slate-700 dark:text-slate-300'
                }`}>
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* Search Input */}
          <div className="relative min-w-[240px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Cari judul, ID, atau penghapus..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 outline-none focus:border-emerald-500"
            />
          </div>

        </div>
      </div>

      {/* Recycle Bin Items List */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4 shadow-xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Daftar Item Terhapus ({filteredItems.length} dari {items.length})
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-100 dark:bg-slate-700/60 uppercase text-[10px] font-bold text-slate-500 dark:text-slate-400">
              <tr>
                <th className="p-3 rounded-l-xl">Tipe Record</th>
                <th className="p-3">Judul / ID Item</th>
                <th className="p-3">Waktu Dihapus</th>
                <th className="p-3">Dihapus Oleh</th>
                <th className="p-3 rounded-r-xl text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-10 text-center text-slate-400">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                    <p className="font-semibold text-slate-600 dark:text-slate-300">
                      Tidak ada rekaman data di tempat sampah.
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {searchTerm ? 'Coba ubah kata kunci pencarian Anda.' : 'Semua data lokal dalam kondisi aktif dan bersih.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredItems.map(item => (
                  <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                    <td className="p-3">
                      <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
                        {getItemIcon(item.type)}
                        <span>{item.type}</span>
                      </div>
                    </td>
                    <td className="p-3 font-semibold text-slate-800 dark:text-slate-100">
                      <div>{item.title}</div>
                      <div className="font-mono text-[10px] text-slate-400">{item.originalId}</div>
                    </td>
                    <td className="p-3 text-slate-500">
                      <div className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>{new Date(item.deletedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                      </div>
                    </td>
                    <td className="p-3 text-slate-500">
                      <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-700 rounded-md font-mono text-[10px]">
                        {item.deletedBy || 'Kasir Toko'}
                      </span>
                    </td>
                    <td className="p-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => handleRestore(item.id, item.title)}
                          className="px-3 py-1.5 bg-emerald-100 dark:bg-emerald-950/80 hover:bg-emerald-200 dark:hover:bg-emerald-900 text-emerald-800 dark:text-emerald-300 rounded-lg font-semibold text-xs transition inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Pulihkan</span>
                        </button>
                        <button
                          onClick={() => setConfirmDeleteSingle(item)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition cursor-pointer"
                          title="Hapus Permanen"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirmation Modal: Empty All Items */}
      {confirmEmptyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 border border-slate-200 dark:border-slate-700 shadow-2xl">
            <div className="flex items-center gap-3 text-rose-600">
              <ShieldAlert className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Kosongkan Seluruh Tempat Sampah?
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Tindakan ini akan menghapus secara permanen seluruh ({items.length}) data yang berada di tempat sampah lokal. Data yang telah dihapus permanen tidak dapat dipulihkan kembali.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmEmptyModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleEmpty}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Ya, Kosongkan</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Delete Single Item Permanently */}
      {confirmDeleteSingle && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 border border-slate-200 dark:border-slate-700 shadow-2xl">
            <div className="flex items-center gap-3 text-rose-600">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Hapus Permanen Item?
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Apakah Anda yakin ingin menghapus record <span className="font-bold text-slate-900 dark:text-slate-100 font-mono">"{confirmDeleteSingle.title}"</span> ({confirmDeleteSingle.type}) secara permanen dari penyimpanan lokal?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteSingle(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => handleDeletePermanently(confirmDeleteSingle)}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Permanen</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

