/**
 * NFC Manager for PC/SC Architecture (ACS ACR122U & CCID Smart Card Readers)
 * Ported from eal-pos to en-retail-pos.
 */

const keyA = Buffer.from('FFFFFFFFFFFF', 'hex');
const block = 4;

let NFC = null;
try {
  const nfcPcsc = require('nfc-pcsc');
  NFC = nfcPcsc.NFC;
} catch (e) {
  console.warn('[nfc-manager] nfc-pcsc module not available in this environment:', e.message);
}

let nfc = null;
const connectedReaders = new Set();
let lastInitError = null;
let nfcReady = false;
let lastFailedAt = 0;
let startNfcInFlight = null;

const RETRY_COOLDOWN_MS = 3000;
const NFC_INIT_HARD_TIMEOUT_MS = 4000;

let mainWindow = null;
let cardReadChain = Promise.resolve();
let lastDispatchedUid = '';
let lastDispatchedAt = 0;
const UID_DEBOUNCE_MS = 1200;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readBlock4Key(reader) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await reader.authenticate(block, 0x60, keyA);
      const data = await reader.read(block, 16, 16);
      return data.toString('hex');
    } catch (err) {
      lastError = err;
      await delay(60);
    }
  }
  throw lastError;
}

function setMainWindow(window) {
  if (window && window.isDestroyed()) {
    mainWindow = null;
    return;
  }
  mainWindow = window;
}

function getActiveWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow;
  }
  return null;
}

function getNfcErrorMessage(err) {
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (!message) return null;

  if (message.includes('0x80100069') || message.includes('Card removed') || message.includes('SCARD_W_REMOVED_CARD')) {
    return null;
  }

  if (message.includes('0x80100002') || message.toLowerCase().includes('scardcancel')) {
    return null;
  }

  if (message.includes('Smart Card Resource Manager is not running') || message.includes('0x8010001d')) {
    return 'Layanan Smart Card Windows tidak berjalan. Buka services.msc, start service "Smart Card", lalu restart POS.';
  }

  if (process.platform === 'darwin') {
    if (
      message.includes('dlopen') ||
      message.includes('libpcsclite') ||
      message.includes('pcscd') ||
      message.includes('PCSCLITE') ||
      message.includes('SCardEstablishContext')
    ) {
      return 'NFC: layanan pcscd tidak ditemukan di macOS. Jalankan: brew install pcsclite && brew services start pcscd';
    }
  }

  if (process.platform === 'linux') {
    if (
      message.includes('libpcsclite') ||
      message.includes('pcscd') ||
      message.includes('SCardEstablishContext')
    ) {
      return 'NFC: layanan pcscd tidak ditemukan. Install paket pcscd dan libpcsclite1, lalu jalankan service pcscd.';
    }
  }

  return message;
}

function attachReader(reader) {
  const readerName = reader.reader?.name || 'NFC Reader';
  if (connectedReaders.has(readerName)) return;

  connectedReaders.add(readerName);
  console.log(`[nfc-manager] Reader ${readerName} detected`);
  getActiveWindow()?.webContents.send('nfc-reader-connected', { readerName });

  reader.on('card', (card) => {
    cardReadChain = cardReadChain
      .then(() => handleCard(reader, card, readerName))
      .catch((err) => {
        console.warn('[nfc-manager] Card read skipped:', err?.message || err);
      });
  });

  reader.on('error', (err) => {
    const message = getNfcErrorMessage(err);
    if (message === null) return;
    console.error('[nfc-manager] Reader Error:', message);
    getActiveWindow()?.webContents.send('nfc-error', message);
  });

  reader.on('card.off', () => {
    console.log(`[nfc-manager] Card removed from ${readerName}`);
    getActiveWindow()?.webContents.send('nfc-card-removed', { readerName });
  });

  reader.on('end', () => {
    console.log(`[nfc-manager] Reader ${readerName} disconnected`);
    connectedReaders.delete(readerName);

    setTimeout(() => {
      if (!connectedReaders.has(readerName)) {
        getActiveWindow()?.webContents.send(
          'nfc-reader-disconnected',
          'NFC reader disconnected. Please reconnect.'
        );
      }
    }, 1000);
  });
}

async function handleCard(reader, card, readerName) {
  const scannedUid = (card?.uid || '').toUpperCase();
  if (!scannedUid) return;

  const now = Date.now();
  if (scannedUid === lastDispatchedUid && now - lastDispatchedAt < UID_DEBOUNCE_MS) {
    return;
  }

  console.log(`[nfc-manager] Card detected! UID: ${scannedUid}`);

  let scannedEncryptedKey = '';
  try {
    if (typeof reader.authenticate === 'function' && typeof reader.read === 'function') {
      scannedEncryptedKey = await readBlock4Key(reader);
    }
  } catch (err) {
    console.warn('[nfc-manager] Block 4 read note (UID still valid):', err?.message || err);
  }

  lastDispatchedUid = scannedUid;
  lastDispatchedAt = Date.now();
  getActiveWindow()?.webContents.send('nfc-uid', {
    scannedUid,
    scannedEncryptedKey,
    readerName,
  });
}

function ensureNfcInstance() {
  if (nfc) return nfc;
  if (!NFC) {
    throw new Error('Modul nfc-pcsc tidak tersedia di runtime ini.');
  }

  nfc = new NFC();
  nfc.on('reader', (reader) => attachReader(reader));
  nfc.on('error', (err) => {
    const message = getNfcErrorMessage(err);
    if (message === null) return;
    lastInitError = message;
    nfcReady = false;
    console.error('[nfc-manager] Global NFC error:', err);
    try {
      nfc?.close();
    } catch (e) {
      console.error('[nfc-manager] Failed to close NFC instance on error:', e);
    }
    nfc = null;
    connectedReaders.clear();
    getActiveWindow()?.webContents.send('nfc-error', message);
  });

  return nfc;
}

function waitForNfcReady(timeoutMs) {
  return new Promise((resolve) => {
    if (lastInitError || connectedReaders.size > 0) {
      resolve();
      return;
    }

    const startedAt = Date.now();
    const interval = setInterval(() => {
      if (lastInitError || connectedReaders.size > 0 || Date.now() - startedAt >= timeoutMs) {
        clearInterval(interval);
        resolve();
      }
    }, 100);
  });
}

async function runStartNfc() {
  if (!NFC) {
    return {
      success: false,
      error: 'Modul nfc-pcsc tidak terpasang atau belum di-compile untuk runtime ini.',
    };
  }

  if (nfcReady && connectedReaders.size > 0) {
    return { success: true, readers: Array.from(connectedReaders) };
  }

  const now = Date.now();
  if (lastFailedAt > 0 && now - lastFailedAt < RETRY_COOLDOWN_MS) {
    return {
      success: false,
      error:
        lastInitError ||
        'Reader NFC tidak terdeteksi. Pastikan reader PC/SC terhubung via USB dan driver PC/SC aktif.',
    };
  }

  if (nfc) {
    try {
      nfc.close();
    } catch (e) {}
    nfc = null;
    connectedReaders.clear();
  }

  lastInitError = null;

  try {
    ensureNfcInstance();
    await waitForNfcReady(2000);

    if (lastInitError) {
      const error = lastInitError;
      try {
        nfc?.close();
      } catch (e) {}
      nfc = null;
      connectedReaders.clear();
      nfcReady = false;
      lastInitError = null;
      lastFailedAt = Date.now();
      return { success: false, error };
    }

    if (!nfc || connectedReaders.size === 0) {
      try {
        nfc?.close();
      } catch (e) {}
      nfc = null;
      connectedReaders.clear();
      lastFailedAt = Date.now();
      return {
        success: false,
        error:
          'Reader NFC tidak terdeteksi. Pastikan reader PC/SC terhubung via USB, driver terinstall, dan service Smart Card aktif.',
      };
    }

    nfcReady = true;
    lastFailedAt = 0;
    return { success: true, readers: Array.from(connectedReaders) };
  } catch (err) {
    try {
      nfc?.close();
    } catch (e) {}
    nfc = null;
    connectedReaders.clear();
    lastFailedAt = Date.now();
    nfcReady = false;
    const message = getNfcErrorMessage(err);
    return { success: false, error: message || 'Inisialisasi NFC PC/SC gagal.' };
  }
}

function startNfc(forceRetry = false) {
  if (forceRetry) {
    lastFailedAt = 0;
  }

  if (nfcReady && nfc && connectedReaders.size > 0) {
    return Promise.resolve({ success: true, readers: Array.from(connectedReaders) });
  }

  if (startNfcInFlight) {
    return startNfcInFlight;
  }

  const startedAt = Date.now();
  let timeoutId = null;
  const inflight = runStartNfc();

  startNfcInFlight = new Promise((resolve) => {
    timeoutId = setTimeout(() => {
      if (nfcReady && nfc && connectedReaders.size > 0) {
        resolve({ success: true, readers: Array.from(connectedReaders) });
        return;
      }

      const elapsed = Date.now() - startedAt;
      console.warn(`[nfc-manager] start-nfc hard-timeout after ${elapsed}ms`);
      try {
        nfc?.close();
      } catch (_) {}
      nfc = null;
      connectedReaders.clear();
      nfcReady = false;
      lastFailedAt = Date.now();
      lastInitError = 'NFC init timed out (no reader response within 4s)';
      resolve({
        success: false,
        error: 'NFC init timed out. Pastikan reader PC/SC terhubung dengan baik.',
      });
    }, NFC_INIT_HARD_TIMEOUT_MS);

    inflight
      .then((result) => {
        if (timeoutId) clearTimeout(timeoutId);
        resolve(result);
      })
      .catch(() => {
        if (timeoutId) clearTimeout(timeoutId);
        resolve({ success: false, error: 'Inisialisasi NFC PC/SC gagal.' });
      });
  }).finally(() => {
    startNfcInFlight = null;
  });

  return startNfcInFlight;
}

function getConnectedReaders() {
  return Array.from(connectedReaders);
}

function closeNfc() {
  try {
    nfc?.close();
  } catch (_) {}
  nfc = null;
  connectedReaders.clear();
  nfcReady = false;
}

module.exports = {
  setMainWindow,
  startNfc,
  getConnectedReaders,
  closeNfc,
};
