import { ErpPaymentMethod, isUuid } from "../services/posBillingApi.service";

export type BillingPaymentMode =
  | "Cash"
  | "QRIS"
  | "Card"
  | "Credit"
  | "Wristband"
  | "UPI";

/** ERP `MANUAL_EDC` — kartu/QR dicatat manual, ref dari struk wajib di kasir. */
export function isManualEdcPaymentMethod(
  method: ErpPaymentMethod | null | undefined,
): boolean {
  if (!method) {
    return false;
  }
  const key = (method.key || "").toLowerCase();
  const type = (method.type || "").toUpperCase();
  const name = (method.name || "").toLowerCase();
  return (
    type === "MANUAL_EDC" ||
    key === "manual_edc" ||
    key.includes("manual_edc") ||
    name.includes("manual_edc") ||
    name.includes("manual edc")
  );
}

function isQrisLike(key: string, type: string, name: string): boolean {
  return (
    type === "QRIS" ||
    type.includes("QRIS") ||
    type.includes("QR") ||
    key === "edc_qris" ||
    key === "qris" ||
    key.includes("qris") ||
    key.includes("qr") ||
    name.includes("qris") ||
    name.includes("upi") ||
    name.includes("qr")
  );
}

function isCashLike(key: string, type: string, name: string): boolean {
  if (isQrisLike(key, type, name)) {
    return false;
  }
  return (
    key === "cash" ||
    (key.includes("cash") && !key.includes("qris")) ||
    type === "CASH" ||
    name.includes("tunai") ||
    (name.includes("cash") && !name.includes("qris"))
  );
}

export function erpPaymentLineToSyntheticMethod(p: {
  payment_method?: string | null;
  payment_method_name?: string | null;
  payment_method_type?: string | null;
}): ErpPaymentMethod {
  return {
    id: "",
    key: (p.payment_method || "").trim(),
    name: (p.payment_method_name || "").trim(),
    type: (p.payment_method_type || "").trim(),
    is_active: true,
  };
}

/** Null = metode tidak dikenali (jangan default ke Cash untuk laporan/EOD). */
export function tryResolveErpPaymentMethodMode(
  method: ErpPaymentMethod,
): BillingPaymentMode | null {
  const key = (method.key || "").toLowerCase();
  const type = (method.type || "").toUpperCase();
  const name = (method.name || "").toLowerCase();

  if (
    key === "wristband" ||
    type === "EWALLET" ||
    name.includes("coin") ||
    name.includes("wristband")
  ) {
    return "Wristband";
  }
  if (isManualEdcPaymentMethod(method)) {
    return "Card";
  }
  if (isQrisLike(key, type, name)) {
    return "QRIS";
  }
  if (isCashLike(key, type, name)) {
    return "Cash";
  }
  if (
    key === "edc_kredit" ||
    key === "credit" ||
    key.includes("kredit") ||
    name.includes("kredit") ||
    name.includes("credit")
  ) {
    return "Credit";
  }
  if (
    key === "edc_debit" ||
    key === "debit" ||
    key.includes("debit") ||
    name.includes("debit") ||
    (name.includes("card") && !name.includes("credit")) ||
    name.includes("kartu") ||
    type === "EDC" ||
    type === "DEBIT_CARD" ||
    type === "CARD" ||
    key === "edc" ||
    key.startsWith("edc_") ||
    name.includes("edc")
  ) {
    return "Card";
  }
  return null;
}

export function resolveErpPaymentMethodMode(
  method: ErpPaymentMethod,
): BillingPaymentMode {
  return tryResolveErpPaymentMethodMode(method) ?? "Cash";
}

/**
 * Urutan tampilan metode pembayaran dari kiri ke kanan:
 * 1. QRIS EDC (wajib paling kiri / posisi 1)
 * 2. CASH / Tunai (posisi 2)
 * 3. Card / Debit EDC (posisi 3)
 * 4. Manual EDC (posisi 4)
 * 5. Kredit EDC (posisi 5)
 * 6. Wristband / Store Coin (posisi 6)
 * 7. Lainnya
 */
export function getPaymentMethodSortOrder(method: ErpPaymentMethod): number {
  const key = (method.key || "").toLowerCase();
  const type = (method.type || "").toUpperCase();
  const name = (method.name || "").toLowerCase();
  const mode = resolveErpPaymentMethodMode(method);

  if (mode === "QRIS" || isQrisLike(key, type, name)) {
    return 1;
  }
  if (mode === "Cash" || isCashLike(key, type, name)) {
    return 2;
  }
  const isManual = isManualEdcPaymentMethod(method);
  if (
    !isManual &&
    (key === "edc_debit" ||
      key === "debit" ||
      key.includes("debit") ||
      name.includes("debit") ||
      (name.includes("card") && !name.includes("credit")) ||
      name.includes("kartu") ||
      type === "DEBIT_CARD" ||
      type === "CARD" ||
      (type === "EDC" && !name.includes("kredit") && !key.includes("kredit")))
  ) {
    return 3;
  }
  if (isManual) {
    return 4;
  }
  if (
    mode === "Credit" ||
    key === "edc_kredit" ||
    key === "credit" ||
    key.includes("kredit") ||
    name.includes("kredit") ||
    name.includes("credit") ||
    type === "CREDIT_CARD"
  ) {
    return 5;
  }
  if (
    mode === "Wristband" ||
    key === "wristband" ||
    type === "EWALLET" ||
    name.includes("coin") ||
    name.includes("wristband")
  ) {
    return 6;
  }
  return 99;
}

export function sortErpPaymentMethods(
  methods: ErpPaymentMethod[],
): ErpPaymentMethod[] {
  return [...methods].sort((a, b) => {
    const orderDiff =
      getPaymentMethodSortOrder(a) - getPaymentMethodSortOrder(b);
    if (orderDiff !== 0) return orderDiff;
    return (a.name || "").localeCompare(b.name || "");
  });
}

/** Setelah refresh daftar metode dari ERP, jangan reset ke Cash jika user sudah pilih QRIS/kartu. */
export function pickMatchingPaymentMethod(
  methods: ErpPaymentMethod[],
  prev: ErpPaymentMethod | null,
  preferredMode?: BillingPaymentMode,
): ErpPaymentMethod | null {
  if (methods.length === 0) {
    return null;
  }
  if (prev?.id) {
    const byId = methods.find((m) => m.id === prev.id);
    if (byId) {
      return byId;
    }
  }
  if (prev?.key) {
    const byKey = methods.find((m) => m.key === prev.key);
    if (byKey) {
      return byKey;
    }
  }
  if (prev) {
    const prevMode = resolveErpPaymentMethodMode(prev);
    const byPrevMode = methods.find(
      (m) => resolveErpPaymentMethodMode(m) === prevMode,
    );
    if (byPrevMode) {
      return byPrevMode;
    }
  }
  if (preferredMode) {
    const targetMode =
      (preferredMode as string) === "UPI" ? "QRIS" : preferredMode;
    const byPreferred = methods.find(
      (m) => resolveErpPaymentMethodMode(m) === targetMode,
    );
    if (byPreferred) {
      return byPreferred;
    }
    if (targetMode !== "Cash") {
      return null;
    }
  }
  return (
    methods.find((m) => resolveErpPaymentMethodMode(m) === "QRIS") || methods[0]
  );
}

export function resolveErpPaymentMethodId(
  methods: ErpPaymentMethod[],
  mode: Exclude<BillingPaymentMode, "Wristband">,
  selected: ErpPaymentMethod | null | undefined,
): string {
  const normalizedMode = (
    (mode as string) === "UPI" ? "QRIS" : mode
  ) as Exclude<BillingPaymentMode, "Wristband" | "UPI">;
  const fromSelected =
    selected && resolveErpPaymentMethodMode(selected) === normalizedMode
      ? selected
      : null;
  const method =
    fromSelected ||
    methods.find((m) => resolveErpPaymentMethodMode(m) === normalizedMode);
  const id = (method?.id || method?.key || "").trim();
  if (!isUuid(id)) {
    throw new Error(
      `Metode pembayaran ${normalizedMode} tidak ditemukan di ERP. Buka billing setelah login, klik refresh metode bayar, atau cek Postman folder 7.1.`,
    );
  }
  return id;
}
