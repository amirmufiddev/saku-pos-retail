import React, { useState, useEffect } from "react";
import { ShopSettings } from "../types";
import { VendorApiService, ErpVendor } from "../services/vendorApi.service";
import {
  Truck,
  Plus,
  Search,
  Phone,
  Mail,
  MapPin,
  FileText,
  Building2,
  Edit,
  RefreshCw,
  X,
  CreditCard,
  CheckCircle,
  AlertCircle,
  Check,
} from "lucide-react";

interface SupplierErpPanelProps {
  settings: ShopSettings;
}

export const SupplierErpPanel: React.FC<SupplierErpPanelProps> = ({
  settings,
}) => {
  const [vendors, setVendors] = useState<ErpVendor[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [toastMsg, setToastMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Modal State
  const [showAddEditModal, setShowAddEditModal] = useState(false);
  const [editingVendor, setEditingVendor] = useState<ErpVendor | null>(null);
  const [formData, setFormData] = useState({
    name: "",
    contact_person: "",
    phone: "",
    email: "",
    address: "",
    city: "",
    npwp: "",
    is_pkp: false,
    bank_name: "",
    account_number: "",
    account_name: "",
    payment_due: 30,
  });

  const loadVendors = async () => {
    setLoading(true);
    setToastMsg(null);
    try {
      const res = await VendorApiService.listVendors({
        search: search || undefined,
      });
      if (res.ok) {
        setVendors(res.vendors);
      } else {
        setToastMsg({ ok: false, text: `Gagal memuat vendor: ${res.message}` });
      }
    } catch (err: any) {
      setToastMsg({
        ok: false,
        text: err?.message || "Gagal koneksi ke server ERP",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadVendors();
  }, []);

  const handleOpenAdd = () => {
    setEditingVendor(null);
    setFormData({
      name: "",
      contact_person: "",
      phone: "",
      email: "",
      address: "",
      city: "",
      npwp: "",
      is_pkp: false,
      bank_name: "",
      account_number: "",
      account_name: "",
      payment_due: 30,
    });
    setShowAddEditModal(true);
  };

  const handleOpenEdit = (v: ErpVendor) => {
    setEditingVendor(v);
    setFormData({
      name: v.name,
      contact_person: v.contact_person || "",
      phone: v.phone || "",
      email: v.email || "",
      address: v.address || "",
      city: v.city || "",
      npwp: v.npwp || "",
      is_pkp: Boolean(v.is_pkp),
      bank_name: v.bank_name || "",
      account_number: v.account_number || "",
      account_name: v.account_name || "",
      payment_due: v.payment_due != null ? v.payment_due : 30,
    });
    setShowAddEditModal(true);
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setToastMsg({ ok: false, text: "Nama vendor wajib diisi." });
      return;
    }

    setLoading(true);
    try {
      if (editingVendor) {
        const res = await VendorApiService.updateVendor(
          editingVendor.id,
          formData,
        );
        if (res.ok) {
          setToastMsg({
            ok: true,
            text: "Data vendor berhasil diperbarui di ERP!",
          });
          setShowAddEditModal(false);
          loadVendors();
        } else {
          setToastMsg({
            ok: false,
            text: `Gagal update vendor: ${res.message}`,
          });
        }
      } else {
        const res = await VendorApiService.createVendor(formData);
        if (res.ok) {
          setToastMsg({
            ok: true,
            text: "Vendor baru berhasil didaftarkan ke ERP Cloud!",
          });
          setShowAddEditModal(false);
          loadVendors();
        } else {
          setToastMsg({
            ok: false,
            text: `Gagal mendaftar vendor: ${res.message}`,
          });
        }
      }
    } catch (err: any) {
      setToastMsg({ ok: false, text: err?.message || "Error simpan vendor" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Notice Banner */}
      <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200 flex items-center justify-between gap-2">
        <span>
          Direktori master distributor & supplier terhubung langsung dengan
          backend ERP P2P (<code>/vendors</code>).
        </span>
      </div>

      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="Cari nama vendor, PIC, telepon..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && loadVendors()}
            className="w-full pl-9 pr-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs text-slate-800 dark:text-slate-100 outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={loadVendors}
            disabled={loading}
            className="p-2 bg-sky-100 hover:bg-sky-200 dark:bg-sky-950 dark:hover:bg-sky-900 text-sky-700 dark:text-sky-300 rounded-xl transition cursor-pointer"
            title="Refresh Vendors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>

          <button
            onClick={handleOpenAdd}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Vendor ERP</span>
          </button>
        </div>
      </div>

      {toastMsg && (
        <div
          className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
            toastMsg.ok
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
              : "bg-rose-50 text-rose-800 border border-rose-200"
          }`}
        >
          {toastMsg.ok ? (
            <CheckCircle className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* Grid of Vendor Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {vendors.length === 0 ? (
          <div className="col-span-full py-12 text-center text-slate-400">
            <Truck className="w-8 h-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
            <p className="text-xs">
              {loading
                ? "Memuat vendor ERP..."
                : "Belum ada data vendor terdaftar di ERP."}
            </p>
          </div>
        ) : (
          vendors.map((v) => (
            <div
              key={v.id}
              className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 shadow-xs hover:border-slate-300 dark:hover:border-slate-600 transition"
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                      {v.name}
                    </span>
                    {v.is_pkp && (
                      <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 text-[9px] font-bold">
                        PKP
                      </span>
                    )}
                  </div>
                  {v.contact_person && (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      PIC: {v.contact_person}
                    </div>
                  )}
                </div>

                <button
                  onClick={() => handleOpenEdit(v)}
                  className="p-1 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-slate-400 hover:text-slate-600"
                  title="Edit Vendor"
                >
                  <Edit className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                {v.phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    <span>{v.phone}</span>
                  </div>
                )}
                {v.email && (
                  <div className="flex items-center gap-2">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    <span className="truncate max-w-[200px]">{v.email}</span>
                  </div>
                )}
                {v.address && (
                  <div className="flex items-center gap-2">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    <span className="truncate max-w-[200px]">{v.address}</span>
                  </div>
                )}
                {v.bank_name && (
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-3.5 h-3.5 text-slate-400" />
                    <span className="truncate max-w-[200px]">
                      {v.bank_name}{" "}
                      {v.account_number ? `(${v.account_number})` : ""}
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between text-[11px]">
                <span className="text-slate-500">Termin Pembayaran:</span>
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  {v.payment_due != null ? `${v.payment_due} Hari` : "Net 30"}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Add / Edit Vendor Modal */}
      {showAddEditModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <h3 className="font-bold text-base text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Truck className="w-5 h-5 text-emerald-600" />
                <span>
                  {editingVendor
                    ? "Edit Vendor ERP"
                    : "Tambah Vendor Baru ke ERP"}
                </span>
              </h3>
              <button
                onClick={() => setShowAddEditModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">
                  Nama Perusahaan Vendor / Distributor *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: PT. Contoh Supplier"
                  value={formData.name}
                  onChange={(e) =>
                    setFormData({ ...formData, name: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">
                    Nama Kontak / PIC
                  </label>
                  <input
                    type="text"
                    placeholder="Nama penanggung jawab"
                    value={formData.contact_person}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        contact_person: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">
                    Nomor Telepon / WA
                  </label>
                  <input
                    type="text"
                    placeholder="08123456789"
                    value={formData.phone}
                    onChange={(e) =>
                      setFormData({ ...formData, phone: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Email</label>
                  <input
                    type="email"
                    placeholder="vendor@mail.com"
                    value={formData.email}
                    onChange={(e) =>
                      setFormData({ ...formData, email: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">
                    Termin Pembayaran (Hari)
                  </label>
                  <input
                    type="number"
                    min="0"
                    placeholder="30"
                    value={formData.payment_due}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        payment_due: Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">NPWP</label>
                  <input
                    type="text"
                    placeholder="Nomor NPWP"
                    value={formData.npwp}
                    onChange={(e) =>
                      setFormData({ ...formData, npwp: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>

                <div className="flex items-center gap-2 pt-6">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.is_pkp}
                      onChange={(e) =>
                        setFormData({ ...formData, is_pkp: e.target.checked })
                      }
                      className="w-4 h-4 rounded text-emerald-600 accent-emerald-600"
                    />
                    <span className="font-semibold">
                      PKP (Pengusaha Kena Pajak)
                    </span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Nama Bank</label>
                  <input
                    type="text"
                    placeholder="Contoh: BCA, Mandiri"
                    value={formData.bank_name}
                    onChange={(e) =>
                      setFormData({ ...formData, bank_name: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">
                    Nomor Rekening
                  </label>
                  <input
                    type="text"
                    placeholder="1234567890"
                    value={formData.account_number}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        account_number: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  Alamat Kantor / Gudang
                </label>
                <input
                  type="text"
                  placeholder="Jl. Industri No. 45"
                  value={formData.address}
                  onChange={(e) =>
                    setFormData({ ...formData, address: e.target.value })
                  }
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
                  {loading
                    ? "Menyimpan..."
                    : editingVendor
                      ? "Update Vendor"
                      : "Simpan ke ERP"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
