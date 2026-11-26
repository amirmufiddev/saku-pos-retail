import React, { useState, useEffect } from 'react';
import { sqliteDB } from '../db/sqliteStorage';
import { Branch } from '../types';
import { OutletApiService, ErpOutlet, adaptErpOutletToBranch } from '../services/outletApi.service';
import {
  Building2,
  Plus,
  MapPin,
  Phone,
  CheckCircle2,
  Trash2,
  Edit,
  Check,
  Store,
  RefreshCw,
  Search,
  ShieldCheck,
  Info,
  X,
  ExternalLink,
  Laptop,
} from 'lucide-react';

export const BranchManagementView: React.FC = () => {
  const [source, setSource] = useState<'erp' | 'local'>('erp');

  // ERP Outlets State
  const [erpOutlets, setErpOutlets] = useState<ErpOutlet[]>([]);
  const [activeOutlet, setActiveOutlet] = useState<ErpOutlet | null>(() => OutletApiService.getActiveOutlet());
  const [loadingErp, setLoadingErp] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedOutletDetail, setSelectedOutletDetail] = useState<ErpOutlet | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [toastMsg, setToastMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Local Branch State
  const [branches, setBranches] = useState<Branch[]>(sqliteDB.getBranches());
  const [showModal, setShowModal] = useState(false);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);

  const envOutletId = OutletApiService.getTerminalConfiguredOutletId();

  // Load ERP Outlets
  const loadErpOutlets = async () => {
    setLoadingErp(true);
    setToastMsg(null);
    try {
      const list = await OutletApiService.fetchOutlets();
      setErpOutlets(list);
      // Sinkronkan ke SQLite agar cache cabang offline terisi
      OutletApiService.syncOutletsToBranches(list, activeOutlet?.id);
      setBranches(sqliteDB.getBranches());
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || 'Gagal memuat outlet dari ERP. Menggunakan data lokal.' });
    } finally {
      setLoadingErp(false);
    }
  };

  useEffect(() => {
    loadErpOutlets();
    setActiveOutlet(OutletApiService.getActiveOutlet());
  }, []);

  const refreshLocal = () => {
    setBranches(sqliteDB.getBranches());
  };

  const handleActivateOutlet = (outlet: ErpOutlet) => {
    OutletApiService.selectAndActivateOutlet(outlet);
    setActiveOutlet(outlet);
    refreshLocal();
    setToastMsg({
      ok: true,
      text: `Terminal POS berhasil dialihkan ke outlet: ${outlet.name} (${outlet.id})`,
    });
  };

  const handleOpenDetail = async (outletId: string) => {
    setLoadingDetail(true);
    try {
      const detail = await OutletApiService.fetchOutletById(outletId);
      if (detail) {
        setSelectedOutletDetail(detail);
      } else {
        const found = erpOutlets.find((o) => o.id === outletId);
        if (found) setSelectedOutletDetail(found);
      }
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || 'Gagal mengambil detail outlet' });
    } finally {
      setLoadingDetail(false);
    }
  };

  // Local CRUD
  const openAddModal = () => {
    setEditingBranch(null);
    setName('');
    setCode('');
    setAddress('');
    setPhone('');
    setIsPrimary(false);
    setShowModal(true);
  };

  const openEditModal = (b: Branch) => {
    setEditingBranch(b);
    setName(b.name);
    setCode(b.code);
    setAddress(b.address);
    setPhone(b.phone);
    setIsPrimary(b.isPrimary);
    setShowModal(true);
  };

  const handleSubmitLocal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !code.trim()) return;

    sqliteDB.saveBranch({
      id: editingBranch?.id,
      name,
      code: code.toUpperCase(),
      address,
      phone,
      isPrimary,
    });

    setShowModal(false);
    refreshLocal();
  };

  const handleDeleteLocal = (id: string) => {
    sqliteDB.deleteBranch(id);
    refreshLocal();
  };

  const filteredErpOutlets = erpOutlets.filter(
    (o) =>
      o.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (o.code && o.code.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (o.address && o.address.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Toast Alert */}
      {toastMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            toastMsg.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {toastMsg.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <Info className="w-4 h-4 shrink-0" />}
            <span className="font-medium">{toastMsg.text}</span>
          </div>
          <button onClick={() => setToastMsg(null)} className="p-1 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Building2 className="w-6 h-6 text-emerald-600" />
            Branch & Outlet Locations Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Sinkronisasi master outlet ERP (/outlets), penentuan outlet aktif terminal (VITE_OUTLET_ID), dan pengelolaan cabang lokal.
          </p>
        </div>

        {source === 'erp' ? (
          <button
            onClick={loadErpOutlets}
            disabled={loadingErp}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs shadow-xs transition flex items-center gap-1.5 self-start sm:self-auto"
          >
            <RefreshCw className={`w-4 h-4 ${loadingErp ? 'animate-spin' : ''}`} />
            <span>Sinkronkan Outlet ERP</span>
          </button>
        ) : (
          <button
            onClick={openAddModal}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs shadow-xs transition flex items-center gap-1.5 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Branch</span>
          </button>
        )}
      </div>

      {/* Source Mode Switcher */}
      <div className="flex gap-2">
        <button
          onClick={() => setSource('erp')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            source === 'erp'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Resmi ERP Cloud (/outlets & /outlets/:id)</span>
        </button>

        <button
          onClick={() => setSource('local')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            source === 'local'
              ? 'bg-amber-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Direktori Cabang Lokal (Offline SQLite)</span>
        </button>
      </div>

      {/* 1. ERP OUTLETS VIEW */}
      {source === 'erp' && (
        <div className="space-y-6">
          {/* Active Terminal Banner */}
          <div className="p-4 rounded-2xl bg-gradient-to-r from-slate-900 to-indigo-950 text-white border border-slate-800 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Laptop className="w-4 h-4 text-emerald-400" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Outlet Aktif di Terminal POS Ini
                </span>
                {envOutletId && (
                  <span className="text-[9px] px-2 py-0.5 rounded-full bg-indigo-500/30 text-indigo-200 border border-indigo-400/30">
                    VITE_OUTLET_ID Env Configured
                  </span>
                )}
              </div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Store className="w-5 h-5 text-emerald-400" />
                {activeOutlet ? activeOutlet.name : 'Belum Dipilih'}
              </h2>
              <p className="text-xs text-slate-300">
                ID Outlet:{' '}
                <span className="font-mono text-emerald-300">{activeOutlet ? activeOutlet.id : '-'}</span>
                {activeOutlet?.address ? ` — ${activeOutlet.address}` : ''}
              </p>
            </div>

            <div className="text-right">
              <span className="text-[10px] text-slate-400 block uppercase">Scope Penjualan & Inventori</span>
              <span className="text-xs font-semibold text-slate-200">
                Semua billing POS, stock, dan PO merujuk ke outlet ini
              </span>
            </div>
          </div>

          {/* Search Bar */}
          <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Cari outlet atau kode..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Grid Outlet Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {loadingErp && erpOutlets.length === 0 ? (
              <div className="col-span-full py-12 text-center text-slate-400 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-emerald-600" />
                <p className="font-semibold text-xs text-slate-600 dark:text-slate-300">
                  Memuat daftar outlet resmi dari backend ERP Cloud (/outlets)...
                </p>
              </div>
            ) : filteredErpOutlets.length === 0 ? (
              <div className="col-span-full py-12 text-center text-slate-400 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">
                <Building2 className="w-8 h-8 mx-auto mb-2 opacity-30 text-slate-500" />
                <p className="font-semibold text-xs text-slate-600 dark:text-slate-300">
                  Tidak ada outlet ERP yang sesuai dengan pencarian.
                </p>
              </div>
            ) : (
              filteredErpOutlets.map((o) => {
                const isSelected = activeOutlet?.id === o.id;
                const isEnvFixed = envOutletId && envOutletId === o.id;

                return (
                  <div
                    key={o.id}
                    className={`bg-white dark:bg-slate-800 rounded-2xl border p-5 space-y-4 shadow-xs relative transition flex flex-col justify-between ${
                      isSelected
                        ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                        : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold ${
                              isSelected
                                ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <Store className="w-5 h-5" />
                          </div>
                          <div>
                            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">{o.name}</h3>
                            <span className="font-mono text-[10px] bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-300">
                              CODE: {o.code || 'OUTLET'}
                            </span>
                          </div>
                        </div>

                        {isSelected && (
                          <span className="px-2 py-0.5 bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 rounded-full text-[10px] font-bold flex items-center gap-1 shrink-0">
                            <Check className="w-3 h-3 text-emerald-600" />
                            Aktif
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-700/60">
                        <div className="flex items-start gap-2">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <span className="line-clamp-2">{o.address || 'Alamat belum diatur'}</span>
                        </div>
                        {o.phone && (
                          <div className="flex items-center gap-2">
                            <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{o.phone}</span>
                          </div>
                        )}
                        <div className="text-[10px] text-slate-400 font-mono truncate pt-1">
                          UUID: {o.id}
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between gap-2">
                      <button
                        onClick={() => handleOpenDetail(o.id)}
                        className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 flex items-center gap-1"
                      >
                        <Info className="w-3.5 h-3.5" />
                        <span>Detail (/outlets/:id)</span>
                      </button>

                      {isSelected ? (
                        <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Terminal Aktif</span>
                        </span>
                      ) : (
                        <button
                          onClick={() => handleActivateOutlet(o)}
                          className="px-3 py-1.5 bg-slate-100 hover:bg-emerald-600 hover:text-white dark:bg-slate-700 dark:hover:bg-emerald-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold transition"
                        >
                          Pilih Outlet Ini
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 2. LOCAL BRANCHES VIEW */}
      {source === 'local' && (
        <div className="space-y-6">
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
            Catatan: Cabang lokal ini tersimpan di SQLite perangkat POS dan berfungsi sebagai fallback saat bekerja offline.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {branches.map((b) => (
              <div
                key={b.id}
                className={`bg-white dark:bg-slate-800 rounded-2xl border p-5 space-y-4 shadow-xs relative transition ${
                  b.isPrimary
                    ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                {b.isPrimary && (
                  <span className="absolute top-4 right-4 px-2.5 py-1 bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 rounded-full text-[10px] font-bold flex items-center gap-1">
                    <Check className="w-3 h-3 text-emerald-600" />
                    Primary Hub
                  </span>
                )}

                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
                    <Store className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">{b.name}</h3>
                    <span className="font-mono text-[10px] bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-300">
                      CODE: {b.code}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex items-start gap-2">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <span>{b.address || 'Address not specified'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>{b.phone || 'Phone not specified'}</span>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between">
                  <button
                    onClick={() => openEditModal(b)}
                    className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 flex items-center gap-1"
                  >
                    <Edit className="w-3.5 h-3.5" />
                    Edit Details
                  </button>

                  {!b.isPrimary && branches.length > 1 && (
                    <button
                      onClick={() => handleDeleteLocal(b.id)}
                      className="text-xs font-semibold text-rose-600 hover:text-rose-700 flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Detail Outlet ERP (GET /outlets/:id) */}
      {selectedOutletDetail && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <div>
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base flex items-center gap-2">
                  <Store className="w-5 h-5 text-emerald-600" />
                  Detail Outlet ERP (/outlets/:id)
                </h3>
                <p className="text-[11px] text-slate-400 font-mono mt-0.5">{selectedOutletDetail.id}</p>
              </div>
              <button onClick={() => setSelectedOutletDetail(null)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase block">Nama Outlet</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                    {selectedOutletDetail.name}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase block">Kode Outlet</span>
                    <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                      {selectedOutletDetail.code || '-'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase block">Status</span>
                    <span
                      className={`font-bold ${
                        selectedOutletDetail.is_active ? 'text-emerald-600' : 'text-slate-400'
                      }`}
                    >
                      {selectedOutletDetail.is_active ? 'Aktif' : 'Non-aktif'}
                    </span>
                  </div>
                </div>

                {selectedOutletDetail.company_id && (
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase block">Company Scope</span>
                    <span className="font-mono text-slate-600 dark:text-slate-300 text-[11px]">
                      {selectedOutletDetail.company_id}
                    </span>
                  </div>
                )}

                {selectedOutletDetail.parking_gate_id && (
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase block">Parking Gate ID</span>
                    <span className="font-mono text-slate-600 dark:text-slate-300 text-[11px]">
                      {selectedOutletDetail.parking_gate_id}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <span className="text-[10px] text-slate-400 uppercase block">Alamat Fisik</span>
                <p className="text-slate-700 dark:text-slate-300 mt-0.5">
                  {selectedOutletDetail.address || 'Belum ada alamat tercatat.'}
                </p>
              </div>

              <div>
                <span className="text-[10px] text-slate-400 uppercase block">Kontak / Telepon</span>
                <p className="text-slate-700 dark:text-slate-300 mt-0.5">
                  {selectedOutletDetail.phone || 'Belum ada nomor telepon.'}
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-2">
              <button
                onClick={() => setSelectedOutletDetail(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold"
              >
                Tutup
              </button>

              {activeOutlet?.id !== selectedOutletDetail.id && (
                <button
                  onClick={() => {
                    handleActivateOutlet(selectedOutletDetail);
                    setSelectedOutletDetail(null);
                  }}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold transition"
                >
                  Jadikan Outlet Aktif
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Add / Edit Branch Lokal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitLocal}
            className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700"
          >
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Building2 className="w-5 h-5 text-emerald-600" />
              {editingBranch ? 'Edit Shop Branch Lokal' : 'Add New Shop Branch Lokal'}
            </h3>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Branch Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Indiranagar Express Store"
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100 font-semibold"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Branch Code (Short)
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g. IND"
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100 font-mono font-semibold"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Branch physical address..."
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+62 812..."
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center gap-2 pt-2">
              <input
                type="checkbox"
                id="isPrimary"
                checked={isPrimary}
                onChange={(e) => setIsPrimary(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
              />
              <label htmlFor="isPrimary" className="text-xs text-slate-700 dark:text-slate-300">
                Mark as Primary Operational Hub
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs shadow-xs"
              >
                Save Branch
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
