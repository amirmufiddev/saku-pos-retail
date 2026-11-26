export interface NfcScanPayload {
  scannedUid: string;
  scannedEncryptedKey?: string;
  readerName?: string;
}

export interface NfcStartResult {
  success: boolean;
  readers?: string[];
  error?: string;
}

function getNfcBridge() {
  const win = window as any;
  return win.electronAPI?.nfc || win.electron?.nfc || null;
}

export const NfcService = {
  isSupported: (): boolean => {
    return Boolean(getNfcBridge());
  },

  start: async (forceRetry = false): Promise<NfcStartResult> => {
    const bridge = getNfcBridge();
    if (!bridge?.start) {
      return { success: false, error: 'NFC PC/SC hanya tersedia di aplikasi POS Desktop (Electron).' };
    }
    try {
      return await bridge.start(forceRetry);
    } catch (err: any) {
      return { success: false, error: err?.message || 'Gagal memulai pembaca NFC PC/SC.' };
    }
  },

  checkReaders: async (): Promise<string[]> => {
    const bridge = getNfcBridge();
    if (!bridge?.checkReaders) return [];
    try {
      return await bridge.checkReaders();
    } catch {
      return [];
    }
  },

  onScan: (callback: (data: NfcScanPayload) => void): (() => void) => {
    const bridge = getNfcBridge();
    if (!bridge?.onScan) return () => {};
    return bridge.onScan(callback);
  },

  onError: (callback: (errorMessage: string) => void): (() => void) => {
    const bridge = getNfcBridge();
    if (!bridge?.onError) return () => {};
    return bridge.onError(callback);
  },

  onReaderConnected: (callback: (data?: { readerName?: string }) => void): (() => void) => {
    const bridge = getNfcBridge();
    if (!bridge?.onReaderConnected) return () => {};
    return bridge.onReaderConnected(callback);
  },

  onReaderDisconnected: (callback: () => void): (() => void) => {
    const bridge = getNfcBridge();
    if (!bridge?.onReaderDisconnected) return () => {};
    return bridge.onReaderDisconnected(callback);
  },

  onCardRemoved: (callback: (data?: { readerName?: string }) => void): (() => void) => {
    const bridge = getNfcBridge();
    if (!bridge?.onCardRemoved) return () => {};
    return bridge.onCardRemoved(callback);
  },
};
