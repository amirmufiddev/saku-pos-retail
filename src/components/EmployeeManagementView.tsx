import React, { useState, useEffect } from 'react';
import { Employee, EmployeeRole, ShopSettings } from '../types';
import { sqliteDB } from '../db/sqliteStorage';
import {
  EmployeeAuthApiService,
  SsoRoleDetail,
} from '../services/employeeAuthApi.service';
import {
  UserCheck,
  UserPlus,
  ShieldAlert,
  KeyRound,
  Phone,
  Edit,
  X,
  BadgeCheck,
  Lock,
  LogOut,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Laptop,
  Check,
} from 'lucide-react';

interface EmployeeManagementViewProps {
  settings: ShopSettings;
}

export const EmployeeManagementView: React.FC<EmployeeManagementViewProps> = ({ settings }) => {
  const [activeTab, setActiveTab] = useState<'sso_session' | 'local_pin'>('sso_session');
  const [employees, setEmployees] = useState<Employee[]>(() => sqliteDB.getEmployees());
  const [currentUser, setCurrentUser] = useState(() => sqliteDB.getCurrentUser());

  // SSO Session State
  const [ssoSession, setSsoSession] = useState(() => EmployeeAuthApiService.getActiveSsoSession());
  const [roleDetail, setRoleDetail] = useState<SsoRoleDetail | null>(null);
  const [loadingRole, setLoadingRole] = useState(false);

  // SSO PIN Login Modal
  const [showSsoLoginModal, setShowSsoLoginModal] = useState(false);
  const [ssoPin, setSsoPin] = useState('');
  const [ssoLoggingIn, setSsoLoggingIn] = useState(false);

  // Local CRUD Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Partial<Employee> | null>(null);

  // Toast
  const [toastMsg, setToastMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshSession = () => {
    setEmployees(sqliteDB.getEmployees());
    setCurrentUser(sqliteDB.getCurrentUser());
    const session = EmployeeAuthApiService.getActiveSsoSession();
    setSsoSession(session);

    // Ambil detail role pertama jika ada
    if (session.roles && session.roles.length > 0) {
      const firstRole = session.roles[0];
      const roleId = typeof firstRole === 'string' ? firstRole : firstRole.id;
      if (roleId) loadRoleDetail(roleId);
    }
  };

  const loadRoleDetail = async (roleId: string) => {
    setLoadingRole(true);
    try {
      const res = await EmployeeAuthApiService.fetchRoleDetail(roleId);
      if (res.ok && res.role) {
        setRoleDetail(res.role);
      }
    } catch (_) {}
    finally {
      setLoadingRole(false);
    }
  };

  useEffect(() => {
    refreshSession();
  }, []);

  const handleSsoPinLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ssoPin || ssoPin.length < 4) {
      setToastMsg({ ok: false, text: 'Masukkan minimal 4 digit PIN SSO kasir.' });
      return;
    }

    setSsoLoggingIn(true);
    setToastMsg(null);
    try {
      const res = await EmployeeAuthApiService.loginWithPin(ssoPin);
      if (res.success) {
        setToastMsg({
          ok: true,
          text: `Autentikasi SSO Kasir berhasil! Login sebagai ${res.user?.name || 'Kasir ERP'}.`,
        });
        setShowSsoLoginModal(false);
        setSsoPin('');
        refreshSession();
      } else {
        setToastMsg({ ok: false, text: 'PIN SSO kasir tidak cocok atau akun tidak aktif.' });
      }
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || 'Gagal login SSO dengan PIN.' });
    } finally {
      setSsoLoggingIn(false);
    }
  };

  // Local Employee Save
  const handleSaveEmployee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee?.name || !editingEmployee?.phone || !editingEmployee?.pin) return;

    sqliteDB.saveEmployee({
      ...editingEmployee,
      name: editingEmployee.name,
      phone: editingEmployee.phone,
      role: editingEmployee.role || 'Cashier',
      pin: editingEmployee.pin,
    });

    setShowAddModal(false);
    setEditingEmployee(null);
    setEmployees(sqliteDB.getEmployees());
    setToastMsg({ ok: true, text: 'Akun kasir lokal & Quick-Action PIN berhasil disimpan.' });
  };

  const handleSwitchUser = (emp: Employee) => {
    sqliteDB.setCurrentUser(emp);
    window.dispatchEvent(new Event('user_session_changed'));
    setCurrentUser(emp);
    setToastMsg({ ok: true, text: `Sesi kasir aktif dialihkan ke: ${emp.name} (${emp.role})` });
  };

  const handleLogoutSso = () => {
    localStorage.removeItem('eal_sso_token');
    localStorage.removeItem('eal_erp_token');
    localStorage.removeItem('eal_auth_user');
    refreshSession();
    setToastMsg({ ok: true, text: 'Sesi token SSO / ERP kasir telah di-logout.' });
  };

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
            {toastMsg.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span className="font-medium">{toastMsg.text}</span>
          </div>
          <button onClick={() => setToastMsg(null)} className="p-1 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <UserCheck className="w-6 h-6 text-emerald-600" />
            Employee Management & Role Security
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Autentikasi kasir resmi ERP Cloud (SSO PIN & JWT), inspeksi izin role (/roles/:id), dan PIN manager lokal untuk aksi cepat.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {ssoSession.isAuthenticated ? (
            <button
              onClick={handleLogoutSso}
              className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <LogOut className="w-4 h-4" />
              <span>Logout Sesi SSO</span>
            </button>
          ) : (
            <button
              onClick={() => setShowSsoLoginModal(true)}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-2 transition shadow-sm"
            >
              <KeyRound className="w-4 h-4" />
              <span>Login Kasir via SSO PIN</span>
            </button>
          )}

          {activeTab === 'local_pin' && (
            <button
              onClick={() => {
                setEditingEmployee({ role: 'Cashier', pin: '1234' });
                setShowAddModal(true);
              }}
              className="px-4 py-2 bg-slate-900 text-white dark:bg-white dark:text-slate-900 rounded-xl text-xs font-semibold flex items-center gap-2 transition shadow-sm"
            >
              <UserPlus className="w-4 h-4" />
              <span>Tambah Staff Lokal</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Session Banner */}
      <div className="bg-gradient-to-r from-slate-900 to-emerald-950 text-white p-5 rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border border-slate-800 shadow-md">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-white/10 backdrop-blur-xs flex items-center justify-center font-bold text-lg text-emerald-400 border border-white/10">
            {currentUser?.name.charAt(0) || 'K'}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase tracking-wider font-bold bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded-md border border-emerald-500/30">
                {ssoSession.isAuthenticated ? 'SSO Cloud Authenticated' : 'Offline Local Operator'}
              </span>
              <span className="text-xs text-slate-400 font-mono">
                {currentUser?.id ? `ID: ${currentUser.id}` : ''}
              </span>
            </div>
            <h3 className="text-base font-bold mt-1 text-white">
              {currentUser?.name || ssoSession.cashierName || 'Kasir Default'}
            </h3>
            <p className="text-xs text-slate-300 flex items-center gap-1.5 mt-0.5">
              <BadgeCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Role Aktif: {currentUser?.role || 'Cashier'}</span>
              {ssoSession.user?.email && (
                <span className="text-slate-400">&bull; {ssoSession.user.email}</span>
              )}
            </p>
          </div>
        </div>

        <div className="text-right">
          <p className="text-[11px] text-slate-300">Status Otorisasi Kasir</p>
          <div className="flex items-center justify-end gap-2 mt-1">
            <span
              className={`px-3 py-1 rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 ${
                ssoSession.isAuthenticated
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              }`}
            >
              {ssoSession.isAuthenticated ? <ShieldCheck className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              <span>{ssoSession.isAuthenticated ? 'JWT Bearer Active' : 'Offline PIN Mode'}</span>
            </span>
          </div>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex gap-2">
        <button
          onClick={() => setActiveTab('sso_session')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'sso_session'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Status Sesi Kasir & Izin Role SSO (/roles/:id)</span>
        </button>

        <button
          onClick={() => setActiveTab('local_pin')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'local_pin'
              ? 'bg-amber-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <KeyRound className="w-4 h-4" />
          <span>PIN Manager Lokal untuk Aksi Cepat (Offline SQLite)</span>
        </button>
      </div>

      {/* 1. TAB SSO SESSION & ROLES */}
      {activeTab === 'sso_session' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Card Token & Status Akun Kasir */}
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-xs">
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
                <Laptop className="w-4 h-4 text-emerald-600" />
                Status Kredensial SSO & Token Kasir
              </h3>

              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500 font-medium">SSO Access Token:</span>
                    <span
                      className={`font-mono font-bold text-[11px] ${
                        ssoSession.ssoToken ? 'text-emerald-600' : 'text-slate-400'
                      }`}
                    >
                      {ssoSession.ssoToken ? 'Tersedia (JWT Active)' : 'Tidak Tersedia'}
                    </span>
                  </div>

                  <div className="flex justify-between items-center">
                    <span className="text-slate-500 font-medium">ERP Session Token:</span>
                    <span
                      className={`font-mono font-bold text-[11px] ${
                        ssoSession.erpToken ? 'text-emerald-600' : 'text-slate-400'
                      }`}
                    >
                      {ssoSession.erpToken ? 'Tersedia (Bearer Active)' : 'Tidak Tersedia'}
                    </span>
                  </div>

                  <div className="flex justify-between items-center">
                    <span className="text-slate-500 font-medium">Status Autentikasi:</span>
                    <span className="font-bold text-slate-800 dark:text-slate-100">
                      {ssoSession.isAuthenticated ? 'Terhubung ke SSO Cloud' : 'Mode Offline'}
                    </span>
                  </div>
                </div>

                {ssoSession.user && (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[10px] text-slate-400 uppercase font-bold">Data Pengguna SSO:</span>
                    <p className="text-slate-700 dark:text-slate-300 font-medium">
                      Nama: <strong>{ssoSession.user.name || ssoSession.user.username}</strong>
                    </p>
                    {ssoSession.user.email && (
                      <p className="text-slate-500 text-[11px]">Email: {ssoSession.user.email}</p>
                    )}
                  </div>
                )}

                <div className="pt-2">
                  <button
                    onClick={() => setShowSsoLoginModal(true)}
                    className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition shadow-xs text-xs"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{ssoSession.isAuthenticated ? 'Ganti Akun Kasir SSO (PIN)' : 'Login SSO Direct PIN'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Card Hak Akses Role & Permissions (/roles/:id) */}
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-xs">
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                Hak Akses & Izin Role Kasir (/roles/:id)
              </h3>

              <div className="space-y-3 text-xs">
                {roleDetail ? (
                  <div className="space-y-2">
                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                      <span className="text-[10px] text-emerald-800 dark:text-emerald-300 uppercase block font-bold">
                        Role Resmi ERP
                      </span>
                      <span className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5 block">
                        {roleDetail.name} {roleDetail.code ? `(${roleDetail.code})` : ''}
                      </span>
                      {roleDetail.description && (
                        <p className="text-[11px] text-slate-500 mt-1">{roleDetail.description}</p>
                      )}
                    </div>

                    <div>
                      <span className="text-[10px] text-slate-400 uppercase font-bold block mb-1.5">
                        Daftar Izin & Otoritas (Permissions):
                      </span>
                      <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                        {roleDetail.permissions && roleDetail.permissions.length > 0 ? (
                          roleDetail.permissions.map((p, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-mono"
                            >
                              {p}
                            </span>
                          ))
                        ) : (
                          <span className="text-slate-400 italic">Izin bawaan POS kasir standar.</span>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-slate-400 space-y-1">
                    <ShieldAlert className="w-6 h-6 mx-auto opacity-40 text-slate-500" />
                    <p className="font-semibold text-slate-600 dark:text-slate-300">
                      {ssoSession.isAuthenticated
                        ? 'Memuat rincian izin role dari SSO...'
                        : 'Belum login via SSO Cloud.'}
                    </p>
                    <p className="text-[11px]">
                      Lakukan login kasir via SSO PIN untuk menarik hak akses role resmi ERP.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. TAB LOCAL PIN MANAGER */}
      {activeTab === 'local_pin' && (
        <div className="space-y-6">
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
            PIN manager lokal ini digunakan sebagai <strong>Quick-Action PIN</strong> untuk verifikasi cepat aksi kasir di terminal (misalnya: Supervisor Override, Buka Laci Kas, Retur/Void Barang) saat koneksi offline.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {employees.map((emp) => (
              <div
                key={emp.id}
                className={`bg-white dark:bg-slate-800 rounded-2xl border p-5 space-y-3 shadow-xs transition relative flex flex-col justify-between ${
                  currentUser?.id === emp.id
                    ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="text-[10px] font-mono bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded-md text-slate-500">
                        {emp.id}
                      </span>
                      <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm mt-1">{emp.name}</h3>
                      <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">{emp.role}</p>
                    </div>

                    <button
                      onClick={() => {
                        setEditingEmployee(emp);
                        setShowAddModal(true);
                      }}
                      className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 rounded-lg"
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-1 text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-700 mt-2">
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span>{emp.phone}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                      <span className="font-mono">Quick PIN: ****</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between">
                  {currentUser?.id === emp.id ? (
                    <span className="text-xs font-bold text-emerald-600 flex items-center gap-1">
                      <BadgeCheck className="w-4 h-4" /> Operator Aktif
                    </span>
                  ) : (
                    <button
                      onClick={() => handleSwitchUser(emp)}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-emerald-600 hover:text-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold transition"
                    >
                      Pilih Operator Ini
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal SSO Direct PIN Login */}
      {showSsoLoginModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <div>
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-emerald-600" />
                  SSO Kasir Direct Auth
                </h3>
                <p className="text-[11px] text-slate-400">Masuk menggunakan PIN SSO kasir resmi ERP</p>
              </div>
              <button onClick={() => setShowSsoLoginModal(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSsoPinLogin} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Masukkan PIN Kasir SSO *
                </label>
                <input
                  type="password"
                  required
                  maxLength={6}
                  value={ssoPin}
                  onChange={(e) => setSsoPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="Contoh: 12345"
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-center font-mono font-bold text-xl tracking-widest focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  autoFocus
                />
                <p className="text-[10px] text-slate-400 mt-1 text-center">
                  PIN akun kasir terdaftar di SSO ERP EAL
                </p>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSsoLoginModal(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={ssoLoggingIn}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold flex items-center gap-1.5 transition shadow-sm"
                >
                  {ssoLoggingIn ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Verifikasi...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Masuk Kasir</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Add / Edit Staff Lokal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
                {editingEmployee?.id ? 'Edit Staff Member' : 'Add New Staff Member'}
              </h3>
              <button onClick={() => setShowAddModal(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEmployee} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Staff Full Name *</label>
                <input
                  type="text"
                  required
                  value={editingEmployee?.name || ''}
                  onChange={(e) => setEditingEmployee((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. Budi Santoso"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Phone Number *</label>
                <input
                  type="text"
                  required
                  value={editingEmployee?.phone || ''}
                  onChange={(e) => setEditingEmployee((prev) => ({ ...prev, phone: e.target.value }))}
                  placeholder="+62 812..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Staff Role</label>
                  <select
                    value={editingEmployee?.role || 'Cashier'}
                    onChange={(e) => setEditingEmployee((prev) => ({ ...prev, role: e.target.value as EmployeeRole }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none"
                  >
                    <option value="Cashier">Cashier</option>
                    <option value="Store Associate">Store Associate</option>
                    <option value="Inventory Staff">Inventory Staff</option>
                    <option value="Manager">Manager</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Quick-Action PIN (4-Digit) *
                  </label>
                  <input
                    type="password"
                    required
                    maxLength={4}
                    value={editingEmployee?.pin || ''}
                    onChange={(e) => setEditingEmployee((prev) => ({ ...prev, pin: e.target.value }))}
                    placeholder="1234"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-mono text-center font-bold focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-600 text-white rounded-xl font-semibold hover:bg-emerald-700 shadow-sm"
                >
                  Save Staff Member
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
