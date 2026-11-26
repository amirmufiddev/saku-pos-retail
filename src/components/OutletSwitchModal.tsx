import React, { useState, useEffect } from 'react';
import { OutletApiService, ErpOutlet } from '../services/outletApi.service';
import { Building, Check, Search, X, MapPin, Phone } from 'lucide-react';

interface OutletSwitchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOutletSelected?: (outlet: ErpOutlet) => void;
}

export const OutletSwitchModal: React.FC<OutletSwitchModalProps> = ({
  isOpen,
  onClose,
  onOutletSelected,
}) => {
  const [outlets, setOutlets] = useState<ErpOutlet[]>([]);
  const [currentOutlet, setCurrentOutlet] = useState<ErpOutlet | null>(() => OutletApiService.getActiveOutlet());
  const [searchTerm, setSearchTerm] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    const loadOutlets = async () => {
      setIsLoading(true);
      try {
        const list = await OutletApiService.fetchOutlets();
        setOutlets(list);
      } catch (e) {
        console.warn('[OutletSwitchModal] Fallback to cached/local outlets:', e);
        // Fallback to SQLite branches
        const local = OutletApiService.getActiveOutlet();
        if (local) setOutlets([local]);
      } finally {
        setIsLoading(false);
      }
    };

    setCurrentOutlet(OutletApiService.getActiveOutlet());
    loadOutlets();
  }, [isOpen]);

  if (!isOpen) return null;

  const filteredOutlets = outlets.filter((o) =>
    (o.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (o.code || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (o.address || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const handleSelect = (outlet: ErpOutlet) => {
    OutletApiService.selectAndActivateOutlet(outlet);
    setCurrentOutlet(outlet);
    onOutletSelected?.(outlet);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 select-none">
      <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col max-h-[85vh] animate-fadeIn">
        {/* Header */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400">
              <Building className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                Pilih Outlet / Branch Aktif
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pilih outlet yang aktif untuk transaksi kasir di terminal ini
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Bar */}
        <div className="p-3 border-b border-slate-100 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/50">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Cari outlet atau kode cabang..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-white dark:bg-slate-700 rounded-xl text-xs border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500"
            />
          </div>
        </div>

        {/* Outlets List */}
        <div className="p-3 overflow-y-auto space-y-2 flex-1">
          {isLoading && outlets.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Memuat daftar outlet ERP...
            </div>
          ) : filteredOutlets.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Tidak ada outlet yang cocok dengan pencarian.
            </div>
          ) : (
            filteredOutlets.map((outlet) => {
              const isSelected = currentOutlet?.id === outlet.id;

              return (
                <div
                  key={outlet.id}
                  onClick={() => handleSelect(outlet)}
                  className={`p-3 rounded-xl border transition cursor-pointer flex items-center justify-between ${
                    isSelected
                      ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-300 dark:border-sky-700 text-sky-900 dark:text-sky-200 shadow-xs'
                      : 'bg-white dark:bg-slate-700/40 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <h4 className="font-bold text-xs">
                        {outlet.name}
                      </h4>
                      {outlet.code && (
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-600 text-slate-600 dark:text-slate-300">
                          {outlet.code}
                        </span>
                      )}
                    </div>
                    {outlet.address && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-400" />
                        <span className="line-clamp-1">{outlet.address}</span>
                      </p>
                    )}
                    {outlet.phone && (
                      <p className="text-[10px] text-slate-400 flex items-center gap-1 font-mono">
                        <Phone className="w-2.5 h-2.5" />
                        <span>{outlet.phone}</span>
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 ml-3">
                    {isSelected ? (
                      <div className="w-6 h-6 rounded-full bg-sky-600 text-white flex items-center justify-center shadow-xs">
                        <Check className="w-3.5 h-3.5" />
                      </div>
                    ) : (
                      <div className="w-6 h-6 rounded-full border border-slate-300 dark:border-slate-600" />
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex items-center justify-between text-xs text-slate-500">
          <span>{outlets.length} outlet terdaftar di ERP</span>
          <button
            onClick={onClose}
            className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-medium transition"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
