import React, { useState, useEffect } from 'react';
import {
  CreditCard,
  Network,
  Usb,
  X,
  RefreshCw,
  HelpCircle
} from 'lucide-react';
import type {
  EdcConfiguration,
  EdcConnectionType,
} from '../types/edc-config';
import {
  EDC_BAUD_RATE_OPTIONS,
  EDC_DEFAULT_SERIAL_BAUD_RATE,
  EDC_DEFAULT_TCP_BAUD_RATE,
  EDC_DEFAULT_TCP_PORT,
  POPULAR_INDONESIAN_BANKS
} from '../types/edc-config';
import { EdcService, EdcSerialPortInfo } from '../services/edcService';

interface EdcConfigurationFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (config: Partial<EdcConfiguration> & { name: string; connectionType: EdcConnectionType }) => void;
  editingConfig?: EdcConfiguration | null;
  existingCount: number;
}

export const EdcConfigurationFormModal: React.FC<EdcConfigurationFormModalProps> = ({
  isOpen,
  onClose,
  onSave,
  editingConfig,
  existingCount,
}) => {
  const [connectionType, setConnectionType] = useState<EdcConnectionType>('TCP_IP');
  const [name, setName] = useState('');
  const [bank, setBank] = useState('Danamon');
  const [customBank, setCustomBank] = useState('');
  const [isDefault, setIsDefault] = useState(false);

  // TCP/IP Fields — sama dengan form eal-pos: Host, IP PIS, IP Terminal, Port, Baud Rate
  const [host, setHost] = useState('');
  const [ipPis, setIpPis] = useState('');
  const [ipTerminal, setIpTerminal] = useState('');
  const [port, setPort] = useState(EDC_DEFAULT_TCP_PORT);

  // Serial Fields
  const [portPath, setPortPath] = useState('');
  const [baudRate, setBaudRate] = useState<number>(EDC_DEFAULT_TCP_BAUD_RATE);

  // Ports detection
  const [availablePorts, setAvailablePorts] = useState<EdcSerialPortInfo[]>([]);
  const [scanningPorts, setScanningPorts] = useState(false);
  const [portScanNotice, setPortScanNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (editingConfig) {
        setConnectionType(editingConfig.connectionType);
        setName(editingConfig.name);
        if (editingConfig.bank && POPULAR_INDONESIAN_BANKS.includes(editingConfig.bank as any)) {
          setBank(editingConfig.bank);
          setCustomBank('');
        } else if (editingConfig.bank) {
          setBank('Other');
          setCustomBank(editingConfig.bank);
        } else {
          setBank('Danamon');
          setCustomBank('');
        }
        setIsDefault(editingConfig.isDefault);
        setHost(editingConfig.host || '');
        setIpPis(editingConfig.ipPis || '');
        setIpTerminal(editingConfig.ipTerminal || '');
        setPort(editingConfig.port || EDC_DEFAULT_TCP_PORT);
        setPortPath(editingConfig.portPath || '');
        setBaudRate(
          editingConfig.baudRate ||
            (editingConfig.connectionType === 'SERIAL'
              ? EDC_DEFAULT_SERIAL_BAUD_RATE
              : EDC_DEFAULT_TCP_BAUD_RATE)
        );
      } else {
        setConnectionType('TCP_IP');
        setName(`EDC Danamon Kasir #${existingCount + 1}`);
        setBank('Danamon');
        setCustomBank('');
        setIsDefault(existingCount === 0);
        setHost('');
        setIpPis('');
        setIpTerminal('');
        setPort(EDC_DEFAULT_TCP_PORT);
        setPortPath('');
        setBaudRate(EDC_DEFAULT_TCP_BAUD_RATE);
      }
      handleScanPorts();
    }
  }, [isOpen, editingConfig, existingCount]);

  const handleScanPorts = async () => {
    setScanningPorts(true);
    setPortScanNotice(null);
    try {
      const ports = await EdcService.listPorts();
      setAvailablePorts(ports);
      if (ports.length === 0) {
        setPortScanNotice('Tidak ada port USB/Serial terdeteksi. Pastikan kabel EDC terhubung.');
      } else if (!portPath && ports[0]) {
        setPortPath(ports[0].path);
      }
    } catch {
      setPortScanNotice('Gagal memindai port serial.');
    } finally {
      setScanningPorts(false);
    }
  };

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      alert('Nama mesin EDC wajib diisi.');
      return;
    }

    const selectedBank = bank === 'Other' ? customBank.trim() : bank;

    if (connectionType === 'TCP_IP') {
      if (!host.trim()) {
        alert('Host wajib diisi.');
        return;
      }
      if (!ipPis.trim()) {
        alert('IP PIS wajib diisi.');
        return;
      }
      if (!ipTerminal.trim()) {
        alert('IP Terminal wajib diisi.');
        return;
      }
      if (!port || Number(port) <= 0) {
        alert('Port wajib diisi.');
        return;
      }
      onSave({
        id: editingConfig?.id,
        name: name.trim(),
        bank: selectedBank || null,
        connectionType: 'TCP_IP',
        host: host.trim(),
        ipPis: ipPis.trim(),
        ipTerminal: ipTerminal.trim(),
        port: Number(port),
        baudRate: Number(baudRate) || EDC_DEFAULT_TCP_BAUD_RATE,
        portPath: null,
        isDefault,
        isActive: true,
      });
    } else {
      if (!portPath.trim()) {
        alert('Port serial (misal COM3 atau /dev/cu.usbserial) wajib diisi.');
        return;
      }
      onSave({
        id: editingConfig?.id,
        name: name.trim(),
        bank: selectedBank || null,
        connectionType: 'SERIAL',
        host: null,
        ipPis: null,
        ipTerminal: null,
        port: null,
        baudRate: Number(baudRate) || EDC_DEFAULT_SERIAL_BAUD_RATE,
        portPath: portPath.trim(),
        isDefault,
        isActive: true,
      });
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4 animate-fadeIn">
      <div className="bg-white dark:bg-slate-800 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-lg overflow-hidden animate-zoomIn">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-emerald-600 dark:text-emerald-400">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {editingConfig ? 'Edit Konfigurasi EDC' : 'Tambah Mesin EDC Baru'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Hubungkan mesin EDC Ingenico / Danamon ECR via LAN atau Kabel USB
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Connection Type Switcher */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Tipe Koneksi Mesin EDC *
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setConnectionType('TCP_IP');
                  setBaudRate(EDC_DEFAULT_TCP_BAUD_RATE);
                }}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  connectionType === 'TCP_IP'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Network className="w-4 h-4" />
                <span>TCP / IP (LAN Ethernet)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setConnectionType('SERIAL');
                  setBaudRate(EDC_DEFAULT_SERIAL_BAUD_RATE);
                }}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  connectionType === 'SERIAL'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Usb className="w-4 h-4" />
                <span>Serial / USB RS-232</span>
              </button>
            </div>
          </div>

          {/* Name & Bank */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Label / Nama Mesin *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="misal: EDC Danamon Kasir 1"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Bank Acquirer
              </label>
              <select
                value={bank}
                onChange={(e) => setBank(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {POPULAR_INDONESIAN_BANKS.map((b) => (
                  <option key={b} value={b}>
                    Bank {b}
                  </option>
                ))}
                <option value="Other">Lainnya...</option>
              </select>
            </div>
          </div>

          {bank === 'Other' && (
            <div className="text-xs">
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Ketik Nama Bank
              </label>
              <input
                type="text"
                value={customBank}
                onChange={(e) => setCustomBank(e.target.value)}
                placeholder="misal: Bank Mega / Nobu"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}

          {/* Dynamic Inputs according to Connection Type */}
          {connectionType === 'TCP_IP' ? (
            <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                <Network className="w-3.5 h-3.5 text-emerald-600" />
                <span>Parameter Jaringan TCP/IP</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Host *
                  </label>
                  <input
                    type="text"
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="192.168.10.100 atau edc.bca.local"
                    className="w-full font-mono px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    IP PIS *
                  </label>
                  <input
                    type="text"
                    required
                    value={ipPis}
                    onChange={(e) => setIpPis(e.target.value)}
                    placeholder="192.168.10.1"
                    className="w-full font-mono px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    IP Terminal *
                  </label>
                  <input
                    type="text"
                    required
                    value={ipTerminal}
                    onChange={(e) => setIpTerminal(e.target.value)}
                    placeholder="192.168.10.50"
                    className="w-full font-mono px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Port *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(Number(e.target.value))}
                    placeholder="2001"
                    className="w-full font-mono px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Baud Rate *
                  </label>
                  <select
                    value={baudRate}
                    onChange={(e) => setBaudRate(Number(e.target.value))}
                    className="w-full font-mono px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {EDC_BAUD_RATE_OPTIONS.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                  <Usb className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Port Serial / USB RS-232</span>
                </div>
                <button
                  type="button"
                  onClick={handleScanPorts}
                  disabled={scanningPorts}
                  className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg hover:bg-slate-50 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${scanningPorts ? 'animate-spin' : ''}`} />
                  <span>{scanningPorts ? 'Scanning...' : 'Scan Port'}</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Port Serial COM *
                  </label>
                  <input
                    type="text"
                    required
                    list="edc-port-options"
                    value={portPath}
                    onChange={(e) => setPortPath(e.target.value)}
                    placeholder="misal: COM3 atau /dev/cu.usbserial"
                    className="w-full font-mono px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <datalist id="edc-port-options">
                    {availablePorts.map((p) => (
                      <option key={p.path} value={p.path}>
                        {p.manufacturer ? `${p.path} (${p.manufacturer})` : p.path}
                      </option>
                    ))}
                  </datalist>

                  {portScanNotice && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                      {portScanNotice}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Baud Rate *
                  </label>
                  <select
                    value={baudRate}
                    onChange={(e) => setBaudRate(Number(e.target.value))}
                    className="w-full font-mono px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {EDC_BAUD_RATE_OPTIONS.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Is Default Checkbox */}
          <div className="pt-1">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault || existingCount === 0}
                disabled={existingCount === 0}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer"
              />
              <span>Jadikan mesin EDC default untuk transaksi kasir</span>
            </label>
            {existingCount === 0 && (
              <p className="text-[10px] text-slate-400 ml-6 mt-0.5">
                Mesin pertama otomatis dijadikan default.
              </p>
            )}
          </div>

          {/* Tips Info Box */}
          <div className="p-3 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 rounded-xl text-[11px] text-blue-800 dark:text-blue-300 flex items-start gap-2">
            <HelpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <span>
              Setelah disimpan, gunakan tombol <strong>Test Koneksi</strong> untuk memverifikasi handshake ECR dan mengambil <strong>Terminal ID (TID)</strong> dari mesin EDC.
            </span>
          </div>

          {/* Action Buttons */}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs transition cursor-pointer"
            >
              {editingConfig ? 'Simpan Perubahan' : 'Tambahkan EDC'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
