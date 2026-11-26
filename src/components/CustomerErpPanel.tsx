import React, { useState, useEffect } from 'react';
import { Customer, ShopSettings } from '../types';
import {
  CustomerApiService,
  ErpCustomer,
  ErpMember,
} from '../services/customerApi.service';
import {
  Users,
  UserPlus,
  Search,
  Phone,
  Mail,
  MapPin,
  Award,
  RefreshCw,
  Plus,
  CheckCircle,
  AlertCircle,
  X,
  CreditCard,
  Edit,
  ShieldCheck,
  Check,
} from 'lucide-react';

interface CustomerErpPanelProps {
  settings: ShopSettings;
  onSelectCustomerForPOS?: (customer: Customer) => void;
}

export const CustomerErpPanel: React.FC<CustomerErpPanelProps> = ({
  settings,
  onSelectCustomerForPOS,
}) => {
  const [activeTab, setActiveTab] = useState<'customers' | 'members'>('customers');
  const [customers, setCustomers] = useState<ErpCustomer[]>([]);
  const [members, setMembers] = useState<ErpMember[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [toastMsg, setToastMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Modal State
  const [showAddEditModal, setShowAddEditModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<ErpCustomer | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    customer_type: 'Regular',
    notes: '',
    is_vip: false,
    is_member: false,
  });

  const loadData = async () => {
    setLoading(true);
    setToastMsg(null);
    try {
      if (activeTab === 'customers') {
        const res = await CustomerApiService.listCustomers({ search: search || undefined });
        if (res.ok) {
          setCustomers(res.customers);
        } else {
          setToastMsg({ ok: false, text: `Gagal memuat pelanggan: ${res.message}` });
        }
      } else {
        const res = await CustomerApiService.listMembers(search || undefined);
        if (res.ok) {
          setMembers(res.members);
        } else {
          setToastMsg({ ok: false, text: `Gagal memuat loyalty members: ${res.message}` });
        }
      }
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || 'Gagal koneksi ke server ERP' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeTab]);

  const handleOpenAdd = () => {
    setEditingCustomer(null);
    setFormData({
      name: '',
      phone: '',
      email: '',
      address: '',
      customer_type: 'Regular',
      notes: '',
      is_vip: false,
      is_member: false,
    });
    setShowAddEditModal(true);
  };

  const handleOpenEdit = (c: ErpCustomer) => {
    setEditingCustomer(c);
    setFormData({
      name: c.name,
      phone: c.phone || '',
      email: c.email || '',
      address: c.address || '',
      customer_type: c.customer_type || 'Regular',
      notes: c.notes || '',
      is_vip: Boolean(c.is_vip),
      is_member: Boolean(c.is_member),
    });
    setShowAddEditModal(true);
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setToastMsg({ ok: false, text: 'Nama pelanggan wajib diisi.' });
      return;
    }

    setLoading(true);
    try {
      if (editingCustomer) {
        const res = await CustomerApiService.updateCustomer(editingCustomer.id, formData);
        if (res.ok) {
          setToastMsg({ ok: true, text: 'Data pelanggan berhasil diperbarui di ERP!' });
          setShowAddEditModal(false);
          loadData();
        } else {
          setToastMsg({ ok: false, text: `Gagal update: ${res.message}` });
        }
      } else {
        const res = await CustomerApiService.createCustomer(formData);
        if (res.ok) {
          setToastMsg({ ok: true, text: 'Pelanggan baru berhasil didaftarkan ke ERP!' });
          setShowAddEditModal(false);
          loadData();
        } else {
          setToastMsg({ ok: false, text: `Gagal simpan: ${res.message}` });
        }
      }
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || 'Error simpan pelanggan' });
    } finally {
      setLoading(false);
    }
  };

  // Select customer for POS checkout
  const handleSelectCustomer = (c: ErpCustomer) => {
    if (onSelectCustomerForPOS) {
      onSelectCustomerForPOS({
        id: c.id,
        name: c.name,
        phone: c.phone || '-',
        email: c.email || '',
        address: c.address || '',
        tag: c.is_vip ? 'VIP' : 'Regular',
        loyaltyPoints: c.loyalty_points || 0,
        storeCredit: 0,
        outstandingDues: 0,
        totalSpent: 0,
        createdAt: c.created_at || new Date().toISOString(),
      });
      setToastMsg({ ok: true, text: `Pelanggan "${c.name}" terpilih untuk transaksi POS.` });
    }
  };

  return (
    <div className="space-y-4">
      {/* Notice Banner */}
      <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200 flex items-center justify-between gap-2">
        <span>
          Data master pelanggan & loyalty points resmi disinkronkan langsung dengan backend ERP Cloud (<code>/customers</code> & <code>/members</code>).
        </span>
      </div>

      {/* Tabs & Search Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setActiveTab('customers');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === 'customers'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Pelanggan ERP ({customers.length})</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('members');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === 'members'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Award className="w-4 h-4" />
            <span>Loyalty Members ({members.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="Cari nama, hp, email..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && loadData()}
              className="pl-9 pr-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100 outline-none w-56"
            />
          </div>

          <button
            onClick={loadData}
            disabled={loading}
            className="p-2 bg-sky-100 hover:bg-sky-200 dark:bg-sky-950 dark:hover:bg-sky-900 text-sky-700 dark:text-sky-300 rounded-xl transition cursor-pointer"
            title="Refresh Data"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {activeTab === 'customers' && (
            <button
              onClick={handleOpenAdd}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Tambah Pelanggan</span>
            </button>
          )}
        </div>
      </div>

      {toastMsg && (
        <div
          className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
            toastMsg.ok
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {toastMsg.ok ? <CheckCircle className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* Grid Content */}
      {activeTab === 'customers' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {customers.length === 0 ? (
            <div className="col-span-full py-12 text-center text-slate-400">
              <Users className="w-8 h-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
              <p className="text-xs">{loading ? 'Memuat data pelanggan...' : 'Belum ada data pelanggan di ERP.'}</p>
            </div>
          ) : (
            customers.map(c => (
              <div
                key={c.id}
                className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 shadow-xs hover:border-slate-300 dark:hover:border-slate-600 transition"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{c.name}</span>
                      {c.is_vip && (
                        <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[9px] font-bold">
                          VIP
                        </span>
                      )}
                      {c.is_member && (
                        <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 text-[9px] font-bold">
                          MEMBER
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5">Tipe: {c.customer_type || 'Regular'}</div>
                  </div>

                  <button
                    onClick={() => handleOpenEdit(c)}
                    className="p-1 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-slate-400 hover:text-slate-600"
                    title="Edit Pelanggan"
                  >
                    <Edit className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                  {c.phone && (
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span>{c.phone}</span>
                    </div>
                  )}
                  {c.email && (
                    <div className="flex items-center gap-2">
                      <Mail className="w-3.5 h-3.5 text-slate-400" />
                      <span className="truncate max-w-[200px]">{c.email}</span>
                    </div>
                  )}
                  {c.address && (
                    <div className="flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span className="truncate max-w-[200px]">{c.address}</span>
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between">
                  <div className="flex items-center gap-1 text-[11px] text-amber-600 font-semibold">
                    <Award className="w-3.5 h-3.5" />
                    <span>{c.loyalty_points || 0} Poin</span>
                  </div>

                  {onSelectCustomerForPOS && (
                    <button
                      onClick={() => handleSelectCustomer(c)}
                      className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg text-[11px] font-bold transition flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" />
                      <span>Pilih di POS</span>
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        /* Members Tab */
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-700/50 uppercase text-[10px] font-bold text-slate-500">
                <tr>
                  <th className="p-3">Member ID</th>
                  <th className="p-3">Nama Member</th>
                  <th className="p-3">Kontak (HP / Email)</th>
                  <th className="p-3 text-right">Loyalty Points</th>
                  <th className="p-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-slate-700 dark:text-slate-300">
                {members.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      {loading ? 'Memuat loyalty members...' : 'Belum ada data member terdaftar di ERP.'}
                    </td>
                  </tr>
                ) : (
                  members.map(m => (
                    <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/40">
                      <td className="p-3 font-mono font-bold text-indigo-600">{m.member_id}</td>
                      <td className="p-3 font-semibold">{m.name}</td>
                      <td className="p-3 text-slate-500">
                        {m.phone || '-'} {m.email ? `• ${m.email}` : ''}
                      </td>
                      <td className="p-3 text-right font-bold text-amber-600">{m.points.toLocaleString()} pts</td>
                      <td className="p-3 text-center">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          {m.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Customer Modal */}
      {showAddEditModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <h3 className="font-bold text-base text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-emerald-600" />
                <span>{editingCustomer ? 'Edit Pelanggan ERP' : 'Daftar Pelanggan Baru ke ERP'}</span>
              </h3>
              <button onClick={() => setShowAddEditModal(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Nama Lengkap *</label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Budi Santoso"
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Nomor WhatsApp / HP</label>
                  <input
                    type="text"
                    placeholder="081234567890"
                    value={formData.phone}
                    onChange={e => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Email</label>
                  <input
                    type="email"
                    placeholder="nama@email.com"
                    value={formData.email}
                    onChange={e => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Tipe Pelanggan</label>
                  <select
                    value={formData.customer_type}
                    onChange={e => setFormData({ ...formData, customer_type: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  >
                    <option value="Regular">Regular</option>
                    <option value="VIP">VIP</option>
                    <option value="VVIP">VVIP</option>
                    <option value="Group">Group</option>
                    <option value="Corporate">Corporate</option>
                    <option value="Employee">Employee</option>
                  </select>
                </div>

                <div className="flex items-center gap-4 pt-5">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.is_vip}
                      onChange={e => setFormData({ ...formData, is_vip: e.target.checked })}
                      className="w-4 h-4 rounded text-emerald-600 accent-emerald-600"
                    />
                    <span className="font-semibold">VIP</span>
                  </label>

                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.is_member}
                      onChange={e => setFormData({ ...formData, is_member: e.target.checked })}
                      className="w-4 h-4 rounded text-indigo-600 accent-indigo-600"
                    />
                    <span className="font-semibold">Member</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Alamat</label>
                <input
                  type="text"
                  placeholder="Jl. Raya No. 123"
                  value={formData.address}
                  onChange={e => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Catatan</label>
                <input
                  type="text"
                  placeholder="Preferensi pelanggan..."
                  value={formData.notes}
                  onChange={e => setFormData({ ...formData, notes: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddEditModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-bold"
                >
                  {loading ? 'Menyimpan...' : editingCustomer ? 'Update Pelanggan' : 'Simpan ke ERP'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
