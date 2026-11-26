import React, { useState } from 'react';
import { AttendanceRecord, ShopSettings } from '../types';
import { sqliteDB } from '../db/sqliteStorage';
import { EmployeeAuthApiService } from '../services/employeeAuthApi.service';
import {
  Clock,
  UserCheck,
  LogIn,
  LogOut,
  Calendar,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Search,
  Download,
  Info,
  BadgeCheck,
  Laptop,
} from 'lucide-react';

interface AttendanceViewProps {
  settings: ShopSettings;
}

export const AttendanceView: React.FC<AttendanceViewProps> = ({ settings }) => {
  const [employees, setEmployees] = useState(() => sqliteDB.getEmployees());
  const [attendance, setAttendance] = useState<AttendanceRecord[]>(() => sqliteDB.getAttendance());
  const [currentUser] = useState(() => sqliteDB.getCurrentUser());
  const ssoSession = EmployeeAuthApiService.getActiveSsoSession();

  const [searchTerm, setSearchTerm] = useState('');
  const [filterDate, setFilterDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [toastMsg, setToastMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshAttendance = () => {
    setAttendance(sqliteDB.getAttendance());
    setEmployees(sqliteDB.getEmployees());
  };

  const todayStr = new Date().toISOString().split('T')[0];

  const handleCheckIn = (empId: string, empName: string) => {
    sqliteDB.checkInEmployee(empId);
    refreshAttendance();
    setToastMsg({ ok: true, text: `${empName} berhasil melakukan Check-In (Masuk Shift).` });
  };

  const handleCheckOut = (empId: string, empName: string) => {
    sqliteDB.checkOutEmployee(empId);
    refreshAttendance();
    setToastMsg({ ok: true, text: `${empName} berhasil melakukan Check-Out (Selesai Shift).` });
  };

  // Filter attendance log
  const filteredAttendance = attendance.filter((a) => {
    const matchesSearch =
      a.employeeName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      a.employeeId.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesDate = !filterDate || a.date === filterDate;
    return matchesSearch && matchesDate;
  });

  // Perhitungan statistik hari ini
  const todayRecords = attendance.filter((a) => a.date === todayStr);
  const activeShiftCount = todayRecords.filter((a) => a.checkInTime && !a.checkOutTime).length;
  const completedShiftCount = todayRecords.filter((a) => a.checkOutTime).length;
  const notCheckedInCount = employees.filter((e) => !todayRecords.some((a) => a.employeeId === e.id)).length;

  // Cek operator login saat ini
  const currentOperatorRecord = currentUser
    ? todayRecords.find((a) => a.employeeId === currentUser.id)
    : null;

  // Ekspor CSV Log Presensi
  const exportCsv = () => {
    if (attendance.length === 0) return;
    const headers = ['Date', 'Employee ID', 'Employee Name', 'Check In', 'Check Out', 'Status'];
    const rows = filteredAttendance.map((a) => [
      a.date,
      a.employeeId,
      `"${a.employeeName.replace(/"/g, '""')}"`,
      a.checkInTime || '-',
      a.checkOutTime || '-',
      a.status,
    ]);
    const csvContent =
      'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `attendance_log_${filterDate || todayStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Toast */}
      {toastMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            toastMsg.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="font-medium">{toastMsg.text}</span>
          </div>
          <button onClick={() => setToastMsg(null)} className="p-1 hover:opacity-75">
            &times;
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Clock className="w-6 h-6 text-emerald-600" />
            Employee Daily Attendance & Duty Roster
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Pencatatan presensi shift kasir & staf toko ritel. Tanggal operasional:{' '}
            <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{todayStr}</span>
          </p>
        </div>

        {attendance.length > 0 && (
          <button
            onClick={exportCsv}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-2 transition self-start sm:self-auto"
          >
            <Download className="w-4 h-4" />
            <span>Ekspor CSV</span>
          </button>
        )}
      </div>

      {/* Info Notice: Arsitektur HR / SSO */}
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-700 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300">
        <Info className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-bold text-slate-800 dark:text-slate-100">
            Modul Presensi Lokal POS (Duty Roster Toko)
          </p>
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
            Sistem HRIS pusat, penggajian (payroll), dan cuti karyawan dikelola terpisah di Portal HR/SSO ERP. Modul ini
            mencatat kehadiran shift kerja dan jam bertugas kasir di level terminal kasir untuk keperluan operasional harian.
          </p>
        </div>
      </div>

      {/* Quick Action: Current Active Operator Clock-in */}
      {currentUser && (
        <div className="p-5 rounded-2xl bg-gradient-to-r from-slate-900 to-indigo-950 text-white border border-slate-800 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Laptop className="w-4 h-4 text-emerald-400" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                Operator Aktif di Terminal Ini
              </span>
              <span className="text-[9px] px-2 py-0.5 rounded-full bg-white/10 text-slate-300">
                {ssoSession.isAuthenticated ? 'SSO Authenticated' : 'Local Cashier'}
              </span>
            </div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-emerald-400" />
              {currentUser.name}
            </h3>
            <p className="text-xs text-slate-300">
              Role: {currentUser.role} | Status Hari Ini:{' '}
              <span className="font-bold text-emerald-300">
                {currentOperatorRecord
                  ? currentOperatorRecord.checkOutTime
                    ? `Sudah Checkout (${currentOperatorRecord.checkOutTime})`
                    : `Sedang Bertugas (In: ${currentOperatorRecord.checkInTime})`
                  : 'Belum Presensi'}
              </span>
            </p>
          </div>

          <div>
            {!currentOperatorRecord ? (
              <button
                onClick={() => handleCheckIn(currentUser.id, currentUser.name)}
                className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-2 transition shadow-xs"
              >
                <LogIn className="w-4 h-4" />
                <span>Clock-In Sekarang (Mulai Shift)</span>
              </button>
            ) : !currentOperatorRecord.checkOutTime ? (
              <button
                onClick={() => handleCheckOut(currentUser.id, currentUser.name)}
                className="px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-2 transition shadow-xs"
              >
                <LogOut className="w-4 h-4" />
                <span>Clock-Out (Selesai Shift)</span>
              </button>
            ) : (
              <span className="px-3 py-1.5 rounded-xl bg-white/10 text-emerald-300 text-xs font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>Shift Selesai Hari Ini</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Total Staf Toko</p>
          <p className="text-2xl font-bold text-slate-800 dark:text-slate-100 mt-1">{employees.length}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">Staf & Kasir Terdaftar</p>
        </div>

        <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Sedang Bertugas</p>
          <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{activeShiftCount}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">Active Clock-In</p>
        </div>

        <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Selesai Bertugas</p>
          <p className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mt-1">{completedShiftCount}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">Shift Completed</p>
        </div>

        <div className="p-4 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Belum Presensi</p>
          <p className="text-2xl font-bold text-slate-400 mt-1">{notCheckedInCount}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">Hari ini</p>
        </div>
      </div>

      {/* Staff Action Cards for Today */}
      <div className="space-y-3">
        <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
          Daftar Staf & Aksi Presensi Hari Ini ({todayStr})
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {employees.map((emp) => {
            const todayRecord = attendance.find((a) => a.employeeId === emp.id && a.date === todayStr);

            return (
              <div
                key={emp.id}
                className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-xs flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">{emp.name}</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{emp.role}</p>
                    </div>

                    {todayRecord ? (
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                          todayRecord.status === 'Late'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        }`}
                      >
                        {todayRecord.status}
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-700 text-slate-500 rounded-full text-[10px] font-bold">
                        Belum Hadir
                      </span>
                    )}
                  </div>

                  <div className="bg-slate-50 dark:bg-slate-900 p-3 rounded-xl text-xs space-y-1 font-mono text-slate-600 dark:text-slate-300 border border-slate-100 dark:border-slate-800">
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Jam Masuk (In):</span>
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        {todayRecord?.checkInTime || '--:--'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Jam Keluar (Out):</span>
                      <span className="font-bold text-amber-600 dark:text-amber-400">
                        {todayRecord?.checkOutTime || '--:--'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-2">
                  {!todayRecord ? (
                    <button
                      onClick={() => handleCheckIn(emp.id, emp.name)}
                      className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition shadow-xs"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Clock In</span>
                    </button>
                  ) : !todayRecord.checkOutTime ? (
                    <button
                      onClick={() => handleCheckOut(emp.id, emp.name)}
                      className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition shadow-xs"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Clock Out</span>
                    </button>
                  ) : (
                    <div className="w-full py-2 bg-slate-100 dark:bg-slate-700 text-slate-500 text-xs font-bold text-center rounded-xl">
                      Shift Selesai Hari Ini
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Attendance History Log Table */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-xs space-y-3">
        <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
              Log Riwayat Presensi Staf
            </h3>
            <p className="text-xs text-slate-400">Daftar rekaman kehadiran dan jam kerja di terminal</p>
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
            />

            <div className="relative w-full md:w-48">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Cari nama staf..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 font-semibold uppercase tracking-wider text-[10px]">
                <th className="py-3 px-4 pl-5">Tanggal</th>
                <th className="py-3 px-4">Nama Staf</th>
                <th className="py-3 px-4">Jam Masuk</th>
                <th className="py-3 px-4">Jam Keluar</th>
                <th className="py-3 px-4 text-center pr-5">Status Shift</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-slate-700 dark:text-slate-300">
              {filteredAttendance.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    Tidak ada rekaman presensi pada tanggal yang dipilih.
                  </td>
                </tr>
              ) : (
                filteredAttendance.map((att) => (
                  <tr key={att.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-750 transition">
                    <td className="py-3 px-4 pl-5 font-mono text-[11px]">{att.date}</td>
                    <td className="py-3 px-4 font-bold text-slate-800 dark:text-slate-100">{att.employeeName}</td>
                    <td className="py-3 px-4 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {att.checkInTime || '-'}
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-amber-600 dark:text-amber-400">
                      {att.checkOutTime || 'Sedang Bertugas'}
                    </td>
                    <td className="py-3 px-4 text-center pr-5">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                        {att.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
