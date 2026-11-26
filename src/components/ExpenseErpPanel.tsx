import React, { useState, useEffect } from 'react';
import { ShopSettings } from '../types';
import {
  ExpenseOpexApiService,
  ErpVendorOpexRequest,
  ErpCoaItem,
} from '../services/expenseOpexApi.service';
import { VendorApiService, ErpVendor } from '../services/vendorApi.service';
import {
  TrendingDown,
  Plus,
  Search,
  RefreshCw,
  FileText,
  Clock,
  CheckCircle,
  XCircle,
  AlertCircle,
  Send,
  Building2,
  DollarSign,
  User,
  X,
  CreditCard,
  ShieldCheck,
} from 'lucide-react';

interface ExpenseErpPanelProps {
  settings: ShopSettings;
}

export const ExpenseErpPanel: React.FC<ExpenseErpPanelProps> = ({ settings }) => {
  const [requests, setRequests] = useState<ErpVendorOpexRequest[]>([]);
  const [vendors, setVendors] = useState<ErpVendor[]>([]);
  const [coaList, setCoaList] = useState<ErpCoaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [toastMsg, setToastMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedRequestDetail, setSelectedRequestDetail] = useState<ErpVendorOpexRequest | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  // Form State
  const [entityType, setEntityType] = useState<'VENDOR' | 'EMPLOYEE'>('VENDOR');
  const [vendorId, setVendorId] = useState('');
  const [selectedCoaId, setSelectedCoaId] = useState('');
  const [itemName, setItemName] = useState('');
  const [amount, setAmount] = useState<number | ''>('');
  const [justification, setJustification] = useState('');
  const [autoSubmit, setAutoSubmit] = useState(true);
  const [formSaving, setFormSaving] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setToastMsg(null);
    try {
      const [resReq, resVen, resCoa] = await Promise.all([
        ExpenseOpexApiService.listOpexRequests({
          search: search || undefined,
          status: statusFilter,
        }),
        VendorApiService.listVendors({ limit: 100 }),
        ExpenseOpexApiService.getExpenseCoaList(),
      ]);

      if (resReq.ok) {
        setRequests(resReq.requests);
      } else {
        setToastMsg({ ok: false, text: resReq.message });
      }

      if (resVen.ok) setVendors(resVen.vendors);
      if (resCoa.ok) setCoaList(resCoa.coaList);
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || 'Gagal terhubung ke ERP Finance' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [statusFilter]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadData();
  };

  const handleCreateOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName || !amount || Number(amount) <= 0 || !justification) {
      setToastMsg({ ok: false, text: 'Mohon lengkapi nama pengeluaran, nominal, dan alasan pengajuan.' });
      return;
    }

    setFormSaving(true);
    setToastMsg(null);
    try {
      const res = await ExpenseOpexApiService.createOpexRequest({
        entity_type: entityType,
        vendor_id: entityType === 'VENDOR' && vendorId ? vendorId : undefined,
        justification,
        coa_id: selectedCoaId || undefined,
        is_ap_voucher: true,
        items: [
          {
            item_name: itemName,
            quantity: 1,
            unit_price: Number(amount),
            description: justification,
            coa_id: selectedCoaId || undefined,
          },
        ],
      });

      if (!res.ok) {
        setToastMsg({ ok: false, text: `Gagal membuat AP-Voucher: ${res.message}` });
        return;
      }

      // Jika autoSubmit aktif dan ada ID
      if (autoSubmit && res.id) {
        const subRes = await ExpenseOpexApiService.submitOpexRequest(res.id);
        if (subRes.ok) {
          setToastMsg({
            ok: true,
            text: `AP-Voucher ${res.vorNumber || ''} berhasil dibuat dan diajukan ke Approval Keuangan.`,
          });
        } else {
          setToastMsg({
            ok: true,
            text: `AP-Voucher ${res.vorNumber || ''} berhasil dibuat (Draft), namun gagal auto-submit: ${subRes.message}`,
          });
        }
      } else {
        setToastMsg({
          ok: true,
          text: `AP-Voucher ${res.vorNumber || ''} berhasil disimpan sebagai Draft di ERP.`,
        });
      }

      // Reset form
      setShowAddModal(false);
      setItemName('');
      setAmount('');
      setJustification('');
      setVendorId('');
      setSelectedCoaId('');
      loadData();
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || 'Terjadi kesalahan sistem' });
    } finally {
      setFormSaving(false);
    }
  };

  const handleSubmitForApproval = async (id: string, vorNumber: string) => {
    setSubmittingId(id);
    try {
      const res = await ExpenseOpexApiService.submitOpexRequest(id);
      if (res.ok) {
        setToastMsg({ ok: true, text: `Voucher ${vorNumber} berhasil dikirim ke workflow approval.` });
        loadData();
      } else {
        setToastMsg({ ok: false, text: res.message });
      }
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || 'Gagal submit pengajuan' });
    } finally {
      setSubmittingId(null);
    }
  };

  // Stat perhitungan
  const totalAmount = requests.reduce((acc, r) => acc + (r.grand_total || 0), 0);
  const waitingApprovalCount = requests.filter(r => r.status === 'waiting_approval' || r.status === 'submitted').length;
  const approvedCount = requests.filter(r => r.status === 'approved' || r.status === 'completed').length;

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'approved':
      case 'completed':
        return (
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 flex items-center gap-1 w-fit">
            <CheckCircle className="w-3 h-3" /> Approved / Siap Cair
          </span>
        );
      case 'waiting_approval':
      case 'submitted':
        return (
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 flex items-center gap-1 w-fit">
            <Clock className="w-3 h-3" /> Waiting Approval
          </span>
        );
      case 'rejected':
      case 'void':
        return (
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 flex items-center gap-1 w-fit">
            <XCircle className="w-3 h-3" /> Ditolak / Void
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 flex items-center gap-1 w-fit">
            <FileText className="w-3 h-3" /> Draft
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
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
            {toastMsg.ok ? <CheckCircle className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span className="font-medium">{toastMsg.text}</span>
          </div>
          <button onClick={() => setToastMsg(null)} className="p-1 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Info Card Posting Keuangan ERP */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-slate-900 to-indigo-950 text-white border border-slate-800 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              Modul AP Opex & Accounting ERP
            </span>
          </div>
          <h3 className="text-sm font-bold">
            Pengeluaran Operasional Toko Terhubung ke Buku Besar & Approval Keuangan
          </h3>
          <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
            Pengeluaran kas toko yang resmi tidak menduplikasi tabel lokal terisolasi, melainkan diajukan sebagai
            <strong> AP-Voucher / Vendor Opex Request (VOR)</strong> dengan alokasi Bagan Akun (COA Beban) untuk diaudit dan disetujui manajemen keuangan.
          </p>
        </div>

        <button
          onClick={() => setShowAddModal(true)}
          className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-2 transition shadow-sm shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Buat Voucher Opex Baru</span>
        </button>
      </div>

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Total Nilai Opex Terdata
            </p>
            <p className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1">
              {settings.currencySymbol}{totalAmount.toLocaleString()}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">{requests.length} pengajuan tercatat</p>
          </div>
          <div className="p-3 bg-rose-50 dark:bg-rose-950/50 rounded-xl text-rose-600 dark:text-rose-400">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Menunggu Approval Keuangan
            </p>
            <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">
              {waitingApprovalCount}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">Sedang dalam proses review</p>
          </div>
          <div className="p-3 bg-amber-50 dark:bg-amber-950/50 rounded-xl text-amber-600 dark:text-amber-400">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Disetujui / Siap Dibayar
            </p>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
              {approvedCount}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">Approved oleh Finance</p>
          </div>
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-emerald-600 dark:text-emerald-400">
            <CheckCircle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-center justify-between gap-4">
        <form onSubmit={handleSearchSubmit} className="relative w-full md:w-80">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor VOR, vendor, keperluan..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </form>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0 text-xs">
            {['ALL', 'draft', 'waiting_approval', 'approved', 'rejected'].map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl font-medium transition whitespace-nowrap capitalize ${
                  statusFilter === st
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                {st === 'ALL' ? 'Semua Status' : st.replace('_', ' ')}
              </button>
            ))}
          </div>

          <button
            onClick={loadData}
            disabled={loading}
            className="p-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl transition"
            title="Refresh Data"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Tabel Daftar Pengajuan VOR */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="p-3.5 pl-5">Nomor VOR / AP</th>
                <th className="p-3.5">Tanggal</th>
                <th className="p-3.5">Tipe & Penerima</th>
                <th className="p-3.5">Keperluan / Justifikasi</th>
                <th className="p-3.5 text-right">Nominal (IDR)</th>
                <th className="p-3.5">Status Approval</th>
                <th className="p-3.5 text-center pr-5">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
              {loading && requests.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-emerald-500" />
                    Memuat data pengajuan opex dari ERP...
                  </td>
                </tr>
              ) : requests.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-12 text-slate-400">
                    <TrendingDown className="w-8 h-8 mx-auto mb-2 opacity-30 text-slate-500" />
                    <p className="font-semibold text-slate-600 dark:text-slate-300">Belum ada voucher opex tercatat</p>
                    <p className="text-[11px] mt-0.5">Klik "Buat Voucher Opex Baru" untuk mengajukan biaya operasional toko.</p>
                  </td>
                </tr>
              ) : (
                requests.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-750 transition">
                    <td className="p-3.5 pl-5 font-mono font-bold text-slate-800 dark:text-slate-100">
                      <div className="flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-indigo-500" />
                        <span>{r.vor_number}</span>
                      </div>
                      {r.is_ap_voucher && (
                        <span className="text-[9px] font-sans px-1.5 py-0.2 bg-indigo-50 text-indigo-700 rounded dark:bg-indigo-950/60 dark:text-indigo-300 block w-fit mt-0.5">
                          AP-Voucher
                        </span>
                      )}
                    </td>

                    <td className="p-3.5 whitespace-nowrap text-slate-500 dark:text-slate-400 text-[11px]">
                      {r.request_date || '-'}
                    </td>

                    <td className="p-3.5">
                      <div className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        {r.entity_type === 'VENDOR' ? (
                          <Building2 className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <User className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        <span>{r.vendor_name || 'Vendor Umum'}</span>
                      </div>
                      <span className="text-[10px] text-slate-400 block">
                        Diajukan oleh: {r.requested_by || 'POS'}
                      </span>
                    </td>

                    <td className="p-3.5 max-w-xs truncate text-slate-700 dark:text-slate-300 font-normal">
                      {r.justification || '-'}
                    </td>

                    <td className="p-3.5 text-right font-mono font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                      {settings.currencySymbol}{r.grand_total.toLocaleString()}
                    </td>

                    <td className="p-3.5 whitespace-nowrap">
                      {renderStatusBadge(r.status)}
                    </td>

                    <td className="p-3.5 text-center pr-5 whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        {r.status === 'draft' && (
                          <button
                            onClick={() => handleSubmitForApproval(r.id, r.vor_number)}
                            disabled={submittingId === r.id}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-semibold flex items-center gap-1 transition shadow-xs"
                            title="Kirim ke Approval Keuangan"
                          >
                            <Send className="w-3 h-3" />
                            <span>{submittingId === r.id ? 'Mengirim...' : 'Submit'}</span>
                          </button>
                        )}

                        <button
                          onClick={() => setSelectedRequestDetail(r)}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-[10px] font-semibold transition"
                        >
                          Detail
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

      {/* Modal Buat Voucher Opex Baru */}
      {showAddModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <div>
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-emerald-600" />
                  Pengajuan AP Opex / Voucher Toko
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Posting beban operasional resmi ke Modul Keuangan & Buku Besar ERP
                </p>
              </div>
              <button onClick={() => setShowAddModal(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateOpex} className="space-y-3.5 text-xs">
              {/* Tipe Penerima */}
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Penerima Pembayaran *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEntityType('VENDOR')}
                    className={`py-2 px-3 rounded-xl border text-center font-semibold transition ${
                      entityType === 'VENDOR'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Vendor / Pihak Ketiga
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntityType('EMPLOYEE')}
                    className={`py-2 px-3 rounded-xl border text-center font-semibold transition ${
                      entityType === 'EMPLOYEE'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Karyawan / Kasir (Reimbursement)
                  </button>
                </div>
              </div>

              {/* Pilihan Vendor (Jika VENDOR) */}
              {entityType === 'VENDOR' && (
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Pilih Vendor / Supplier Terdaftar
                  </label>
                  <select
                    value={vendorId}
                    onChange={(e) => setVendorId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none"
                  >
                    <option value="">-- Pilih Vendor (Opsional / Vendor Umum) --</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} {v.city ? `(${v.city})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Bagan Akun Beban (COA) */}
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Bagan Akun Beban (COA ERP)
                </label>
                <select
                  value={selectedCoaId}
                  onChange={(e) => setSelectedCoaId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none"
                >
                  <option value="">-- Alokasikan Akun Beban Otomatis (Default OPEX) --</option>
                  {coaList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} - {c.name}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  Akun debit buku besar (misal: Biaya Listrik, Sewa Tempat, ATK/Perlengkapan Kasir).
                </p>
              </div>

              {/* Nama Item Pengeluaran */}
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Nama Beban / Deskripsi Singkat *
                </label>
                <input
                  type="text"
                  required
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="Contoh: Tagihan Listrik Toko Periode Oktober 2026"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none"
                />
              </div>

              {/* Nominal Biaya */}
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Nominal Biaya (IDR) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">
                    {settings.currencySymbol}
                  </span>
                  <input
                    type="number"
                    required
                    min={1}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value ? Number(e.target.value) : '')}
                    placeholder="0"
                    className="w-full pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none font-mono font-bold"
                  />
                </div>
              </div>

              {/* Keperluan / Justifikasi */}
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Justifikasi / Alasan Pengajuan Toko *
                </label>
                <textarea
                  rows={3}
                  required
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  placeholder="Jelaskan kebutuhan pengeluaran ini untuk verifikasi manajer / finance..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none"
                />
              </div>

              {/* Checkbox auto-submit */}
              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={autoSubmit}
                  onChange={(e) => setAutoSubmit(e.target.checked)}
                  className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  Langsung ajukan ke Approval Keuangan (Status: Waiting Approval)
                </span>
              </label>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold hover:bg-slate-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold transition shadow-sm flex items-center gap-1.5"
                >
                  {formSaving ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Simpan & Ajukan</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Detail VOR */}
      {selectedRequestDetail && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <div>
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
                  Detail Voucher {selectedRequestDetail.vor_number}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Diajukan: {selectedRequestDetail.request_date} oleh {selectedRequestDetail.requested_by}
                </p>
              </div>
              <button onClick={() => setSelectedRequestDetail(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase block">Penerima</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {selectedRequestDetail.vendor_name || 'Umum'} ({selectedRequestDetail.entity_type})
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase block">Status</span>
                  <div className="mt-0.5">{renderStatusBadge(selectedRequestDetail.status)}</div>
                </div>
                <div className="col-span-2">
                  <span className="text-[10px] text-slate-400 uppercase block">Justifikasi</span>
                  <span className="text-slate-700 dark:text-slate-300">
                    {selectedRequestDetail.justification || '-'}
                  </span>
                </div>
              </div>

              {/* Item Lines */}
              <div>
                <h4 className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Rincian Beban / Line Items:</h4>
                <div className="space-y-1.5">
                  {selectedRequestDetail.items && selectedRequestDetail.items.length > 0 ? (
                    selectedRequestDetail.items.map((it, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 rounded-xl border border-slate-100 dark:border-slate-700/60 bg-white dark:bg-slate-800 flex items-center justify-between"
                      >
                        <div>
                          <p className="font-bold text-slate-800 dark:text-slate-100">{it.item_name}</p>
                          <p className="text-[10px] text-slate-400">
                            Qty: {it.quantity} @ {settings.currencySymbol}{it.unit_price.toLocaleString()}
                          </p>
                        </div>
                        <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                          {settings.currencySymbol}{(it.total_amount || it.quantity * it.unit_price).toLocaleString()}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="p-3 rounded-xl border border-dashed text-slate-400 text-center">
                      Total Nilai: {settings.currencySymbol}{selectedRequestDetail.grand_total.toLocaleString()}
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between font-bold text-sm">
                <span>Grand Total:</span>
                <span className="font-mono text-rose-600 dark:text-rose-400">
                  {settings.currencySymbol}{selectedRequestDetail.grand_total.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setSelectedRequestDetail(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
