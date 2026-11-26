import React from 'react';
import { SlidersHorizontal, Cpu, ShieldCheck } from 'lucide-react';
import { EdcSettingsSection } from './EdcSettingsSection';

export const GlobalSettingView: React.FC = () => {
  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <SlidersHorizontal className="w-6 h-6 text-emerald-600" />
              Global Hardware & Device Setting
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
              Akses Terbuka (Semua User)
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Konfigurasi perangkat keras mesin EDC, port USB/Serial, dan parameter jaringan terminal kasir tanpa dibatasi hak akses user.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono bg-slate-50 dark:bg-slate-900 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
          <Cpu className="w-4 h-4 text-emerald-600" />
          <span>Local Device Settings</span>
        </div>
      </div>

      {/* EDC Machine Configuration Section */}
      <EdcSettingsSection />
    </div>
  );
};
