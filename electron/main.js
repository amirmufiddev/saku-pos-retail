/**
 * Electron Main Process Entry Point for SakuPOS - Retail Desktop (.exe)
 */

import { app, BrowserWindow, ipcMain, dialog, nativeImage } from 'electron';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import dotenv from 'dotenv';
import pkg from 'electron-updater';
const { autoUpdater } = pkg;
import * as dbManager from './db/database.js';
import { handleLocalDoc } from './db/local-documents.js';
import { ssoManager } from './sso/sso-manager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const projectRoot = path.join(__dirname, '..');

function loadProjectEnv() {
  const envBase = path.join(projectRoot, '.env');
  if (fs.existsSync(envBase)) {
    dotenv.config({ path: envBase });
  }

  const mode = (process.env.APP_ENV || 'production').trim().toLowerCase();
  const modeFile = path.join(projectRoot, `.env.${mode}`);
  if (fs.existsSync(modeFile)) {
    dotenv.config({ path: modeFile, override: true });
  }

  const localFile = path.join(projectRoot, '.env.local');
  if (fs.existsSync(localFile)) {
    dotenv.config({ path: localFile, override: true });
  }

  dotenv.config({ path: path.join(projectRoot, '../.env'), override: false });

  if (!process.env.OAUTH_CLIENT_ID && process.env.VITE_OAUTH_CLIENT_ID) {
    process.env.OAUTH_CLIENT_ID = process.env.VITE_OAUTH_CLIENT_ID;
  }
  if (!process.env.OAUTH_CLIENT_SECRET && process.env.VITE_OAUTH_CLIENT_SECRET) {
    process.env.OAUTH_CLIENT_SECRET = process.env.VITE_OAUTH_CLIENT_SECRET;
  }
  if (!process.env.ERP_API_URL && process.env.VITE_ERP_API_URL) {
    process.env.ERP_API_URL = process.env.VITE_ERP_API_URL;
  }
}

loadProjectEnv();

let edcManager = null;
try {
  const edcModule = require('./edc/edc-manager.cjs');
  edcManager = edcModule.edcManager || (edcModule.EDCManager && edcModule.EDCManager.getInstance());
  if (edcManager?.onStatusChange) {
    edcManager.onStatusChange((status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('edc:status-changed', status);
      }
    });
  }
} catch (e) {
  console.warn('[EDC Main] Failed to load EDC module:', e);
}

/** Lazy-loaded — avoids nfc-pcsc + PC/SC init at cold start (Blueprint TM800 hang). */
let nfcManager = null;
let nfcManagerLoadAttempted = false;

function getNfcManager() {
  if (nfcManager) return nfcManager;
  if (nfcManagerLoadAttempted) return null;
  nfcManagerLoadAttempted = true;
  try {
    nfcManager = require('./nfc/nfc-manager.cjs');
  } catch (e) {
    console.warn('[NFC Main] Failed to load NFC module:', e);
  }
  return nfcManager;
}

function isNfcAutoStartEnabled() {
  const flag = (process.env.NFC_AUTO_START || '').trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (token) {
  process.env.GH_TOKEN = token;
  process.env.GITHUB_TOKEN = token;
}

let mainWindow = null;
let lastUpdateStatus = null;

function sendUpdateStatus(data) {
  lastUpdateStatus = data;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-status', data);
  }
}

// Configure electron-updater logger & silent auto-update behavior
autoUpdater.logger = console;
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;

autoUpdater.on('checking-for-update', () => {
  console.log('[AutoUpdater] Checking for available updates...');
});

autoUpdater.on('update-available', (info) => {
  console.log('[AutoUpdater] Update available:', info?.version);
  sendUpdateStatus({ status: 'available', info });
});

autoUpdater.on('update-not-available', (info) => {
  console.log('[AutoUpdater] Application is up to date:', info?.version);
  sendUpdateStatus({ status: 'not-available', info });
});

autoUpdater.on('download-progress', (progressObj) => {
  console.log(`[AutoUpdater] Download speed: ${progressObj.bytesPerSecond} - ${progressObj.percent?.toFixed(1)}%`);
  sendUpdateStatus({ status: 'downloading', progress: progressObj });
});

autoUpdater.on('update-downloaded', (info) => {
  console.log('[AutoUpdater] Update downloaded. Ready for silent installation.');
  sendUpdateStatus({ status: 'downloaded', info });
});

autoUpdater.on('error', (err) => {
  console.error('[AutoUpdater] Error:', err);
  sendUpdateStatus({ status: 'error', error: err?.message || String(err) });
});

// Ensure single instance lock for desktop application
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  function createWindow() {
    const icoPath = path.join(__dirname, '../assets/icon.ico');
    const pngPath = path.join(__dirname, '../assets/icon.png');
    const iconPath = fs.existsSync(icoPath) ? icoPath : (fs.existsSync(pngPath) ? pngPath : undefined);

    mainWindow = new BrowserWindow({
      width: 1366,
      height: 768,
      minWidth: 1024,
      minHeight: 600,
      title: 'SakuPOS - Retail',
      icon: iconPath,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: false, // Allow local file loading smoothly in production
      },
      autoHideMenuBar: true,
    });

    const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;
    const indexPath = path.join(__dirname, '../dist/index.html');

    if (isDev) {
      mainWindow.loadURL('http://localhost:3000').catch(() => {
        console.warn('[Electron] http://localhost:3000 connection refused. Falling back to dist/index.html');
        if (fs.existsSync(indexPath)) {
          mainWindow.loadFile(indexPath);
        }
      });
    } else {
      mainWindow.loadFile(indexPath);
    }

    mainWindow.once('ready-to-show', () => {
      mainWindow.show();
      if (isNfcAutoStartEnabled()) {
        const manager = getNfcManager();
        manager?.setMainWindow(mainWindow);
        manager?.startNfc().catch(() => {});
      }
    });

    mainWindow.on('closed', () => {
      nfcManager?.setMainWindow(null);
      mainWindow = null;
    });
  }

  app.whenReady().then(() => {
    // Set macOS Dock icon dynamically (vital for dev mode & macOS runtime)
    if (process.platform === 'darwin' && app.dock) {
      const dockIconPath = path.join(__dirname, '../assets/icon.png');
      if (fs.existsSync(dockIconPath)) {
        const dockImage = nativeImage.createFromPath(dockIconPath);
        if (!dockImage.isEmpty()) {
          app.dock.setIcon(dockImage);
        }
      }
    }

    // Initialize Native SQLite Database (with safe migration from legacy DB filename)
    try {
      const userDataDir = app.getPath('userData');
      const dbPath = path.join(userDataDir, 'sakupos_retail.sqlite');
      const legacyDbPath = path.join(userDataDir, 'eiger_mart_pos.sqlite');
      if (!fs.existsSync(dbPath) && fs.existsSync(legacyDbPath)) {
        fs.copyFileSync(legacyDbPath, dbPath);
        for (const suffix of ['-wal', '-shm']) {
          const legacySidecar = `${legacyDbPath}${suffix}`;
          if (fs.existsSync(legacySidecar)) {
            fs.copyFileSync(legacySidecar, `${dbPath}${suffix}`);
          }
        }
        console.log('[SQLite Main] Migrated legacy database to:', dbPath);
      }
      dbManager.initDatabase(dbPath);
      console.log('[SQLite Main] Initialized native database at:', dbPath);
    } catch (dbErr) {
      console.error('[SQLite Main] Critical failure initializing SQLite database:', dbErr);
    }

    createWindow();

    // Trigger silent background update check in packaged production mode
    if (app.isPackaged) {
      setTimeout(() => {
        autoUpdater.checkForUpdatesAndNotify().catch((err) => {
          console.warn('[AutoUpdater] Initial silent update check error:', err);
        });
      }, 5000);

      // Check periodically every 2 hours
      setInterval(() => {
        autoUpdater.checkForUpdates().catch((err) => {
          console.warn('[AutoUpdater] Periodic update check error:', err);
        });
      }, 2 * 60 * 60 * 1000);
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

// SSO PIN / Web login (secrets stay in main process; uses loadProjectEnv URLs)
ipcMain.handle('start-sso-pin-login', async (_event, pin) => {
  try {
    return await ssoManager.loginWithPin(String(pin || '').trim());
  } catch (err) {
    const message = err instanceof Error ? err.message : 'PIN SSO gagal.';
    throw new Error(message);
  }
});

ipcMain.handle('start-sso-login', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  try {
    return await ssoManager.loginWithWeb(win);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Login SSO Web gagal.';
    throw new Error(message);
  }
});

// Native IPC Listeners for Desktop File Backup & Printing & Updates
ipcMain.handle('export-db-file', async (event, dataString) => {
  if (!mainWindow) return { success: false };
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Export SakuPOS - Retail Database Backup',
    defaultPath: `sakupos_retail_backup_${new Date().toISOString().split('T')[0]}.sqlite`,
    filters: [
      { name: 'SQLite Database', extensions: ['sqlite', 'db'] },
      { name: 'JSON Backup', extensions: ['json'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (filePath) {
    fs.writeFileSync(filePath, dataString, 'utf-8');
    return { success: true, filePath };
  }
  return { success: false };
});

ipcMain.handle('import-db-file', async () => {
  if (!mainWindow) return { success: false };
  const { filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Import SakuPOS - Retail Database Backup',
    properties: ['openFile'],
    filters: [
      { name: 'Database & Backup', extensions: ['sqlite', 'db', 'json'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (filePaths && filePaths.length > 0) {
    const content = fs.readFileSync(filePaths[0], 'utf-8');
    return { success: true, content, filePath: filePaths[0] };
  }
  return { success: false };
});

// --- EDC Machine (ECR Ingenico / Danamon) IPC Handlers ---
ipcMain.handle('edc:list-ports', async () => {
  if (!edcManager) return [];
  try {
    return await edcManager.listPorts();
  } catch (err) {
    console.error('[EDC Main] listPorts error:', err);
    return [];
  }
});

ipcMain.handle('edc:test-connection', async (_event, params) => {
  if (!edcManager) {
    return { success: false, message: 'Modul EDC belum terpasang atau gagal dimuat di sistem.' };
  }
  try {
    return await edcManager.testConnection(params);
  } catch (err) {
    console.error('[EDC Main] testConnection error:', err);
    return { success: false, message: err?.message || 'Error pengujian koneksi EDC.' };
  }
});

ipcMain.handle('edc:process-payment', async (_event, params) => {
  if (!edcManager) {
    return { success: false, message: 'Modul EDC tidak tersedia.' };
  }
  try {
    return await edcManager.processPayment(params);
  } catch (err) {
    console.error('[EDC Main] processPayment error:', err);
    return { success: false, message: err?.message || 'Gagal memproses transaksi EDC.' };
  }
});

ipcMain.handle('edc:void-transaction', async (_event, params) => {
  if (!edcManager) {
    return { success: false, message: 'Modul EDC tidak tersedia.' };
  }
  try {
    return await edcManager.voidTransaction(params);
  } catch (err) {
    console.error('[EDC Main] voidTransaction error:', err);
    return { success: false, message: err?.message || 'Gagal void transaksi EDC.' };
  }
});

ipcMain.handle('edc:settle-transaction', async (_event, params) => {
  if (!edcManager) {
    return { success: false, message: 'Modul EDC tidak tersedia.' };
  }
  try {
    return await edcManager.settleTransaction(params);
  } catch (err) {
    console.error('[EDC Main] settleTransaction error:', err);
    return { success: false, message: err?.message || 'Gagal settlement EDC.' };
  }
});

ipcMain.handle('edc:inquiry-qris-last', async (_event, params) => {
  if (!edcManager) {
    return { success: false, message: 'Modul EDC tidak tersedia.' };
  }
  try {
    return await edcManager.inquiryQrisLastTransaction(params);
  } catch (err) {
    console.error('[EDC Main] inquiryQrisLast error:', err);
    return { success: false, message: err?.message || 'Gagal inquiry QRIS EDC.' };
  }
});

ipcMain.handle('edc:inquiry-qris-any', async (_event, params) => {
  if (!edcManager) {
    return { success: false, message: 'Modul EDC tidak tersedia.' };
  }
  try {
    return await edcManager.inquiryQrisAnyTransaction(params);
  } catch (err) {
    console.error('[EDC Main] inquiryQrisAny error:', err);
    return { success: false, message: err?.message || 'Gagal inquiry QRIS EDC.' };
  }
});

ipcMain.handle('edc:get-status', async () => {
  if (!edcManager) {
    return { state: 'DISCONNECTED', activePortPath: null, activeOperation: null, recovery: null, savedDevice: null };
  }
  try {
    return edcManager.getStatus();
  } catch (err) {
    console.error('[EDC Main] getStatus error:', err);
    return { state: 'DISCONNECTED', activePortPath: null, activeOperation: null, recovery: null, savedDevice: null };
  }
});

ipcMain.handle('edc:reset-recovery', async (_event, params) => {
  if (!edcManager) {
    return { success: false, message: 'Modul EDC tidak tersedia.' };
  }
  try {
    return edcManager.resetRecovery(params?.reason, params?.method);
  } catch (err) {
    console.error('[EDC Main] resetRecovery error:', err);
    return { success: false, message: err?.message || 'Gagal reset recovery EDC.' };
  }
});

// --- NFC PC/SC Reader IPC Handlers ---
ipcMain.handle('start-nfc', async (_event, forceRetry = false) => {
  const manager = getNfcManager();
  if (!manager) {
    return { success: false, error: 'Modul NFC PC/SC belum terpasang di sistem.' };
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    manager.setMainWindow(mainWindow);
  }
  return await manager.startNfc(forceRetry);
});

ipcMain.handle('check-readers', async () => {
  const manager = getNfcManager();
  if (!manager) return [];
  return manager.getConnectedReaders();
});

ipcMain.handle('get-printers', async () => {
  if (!mainWindow) return [];
  try {
    return await mainWindow.webContents.getPrintersAsync();
  } catch (e) {
    return [];
  }
});

function triggerCashDrawer(deviceName) {
  if (process.platform !== 'win32') return;
  const printerName = (deviceName || '').trim();
  if (!printerName) {
    console.warn('[Electron] Cash drawer kick dilewati — nama printer tidak dikenali.');
    return;
  }
  try {
    // ESC/POS: ESC p 0 25 250 — harus dikirim RAW, bukan lewat Out-Printer (byte tercetak sebagai angka 27/112/…)
    const drawerBuffer = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);
    const scriptPath = path.join(__dirname, 'cash-drawer-kick.ps1');
    if (!fs.existsSync(scriptPath)) {
      console.error('[Electron] cash-drawer-kick.ps1 tidak ditemukan:', scriptPath);
      return;
    }
    const base64 = drawerBuffer.toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-PrinterName', printerName, '-Base64Payload', base64],
      (err, _stdout, stderr) => {
        if (err) {
          console.error('[Electron] Cash drawer RAW kick error:', err.message, stderr || '');
        }
      },
    );
  } catch (err) {
    console.error('[Electron] Failed to trigger cash drawer:', err);
  }
}

ipcMain.handle('print-receipt', async (event, options = {}) => {
  const { htmlContent, silent = true, deviceName = '', openCashDrawer = false } = options;

  let printers = [];
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      printers = await mainWindow.webContents.getPrintersAsync();
    }
  } catch (e) {
    console.error('[Electron Print] Failed to get printers:', e);
  }

  // 1. Check if ANY printer is connected to the OS
  if (!printers || printers.length === 0) {
    return {
      success: false,
      error: 'PRINTER_NOT_FOUND',
      message: 'Printer Not Found! Tidak ada perangkat printer yang terhubung atau terdeteksi di sistem. Silakan pastikan printer thermal (misal: EPSON) terhubung via USB/LAN dan dalam kondisi menyala.',
    };
  }

  // Auto-detect POS80 / Blueprint / Thermal printer if deviceName not explicitly provided
  let selectedDevice = deviceName;
  if (!selectedDevice && printers.length > 0) {
    const posPrinter = printers.find(p => {
      const n = p.name.toLowerCase();
      return n.includes('pos80') || n.includes('pos-80') || n.includes('blueprint') || n.includes('thermal') || n.includes('receipt');
    });
    if (posPrinter) {
      selectedDevice = posPrinter.name;
    } else {
      // Fallback to default printer
      const defaultP = printers.find(p => p.isDefault);
      if (defaultP) selectedDevice = defaultP.name;
    }
  }

  if (deviceName && selectedDevice) {
    const targetPrinter = printers.find(p => p.name.toLowerCase() === selectedDevice.toLowerCase());
    if (!targetPrinter) {
      return {
        success: false,
        error: 'PRINTER_NOT_FOUND',
        message: `Printer Not Found! Printer "${selectedDevice}" tidak ditemukan di komputer atau sedang offline.`,
      };
    }
  }

  // 2. Perform Direct Silent Print via background worker window
  if (htmlContent) {
    const workerWin = new BrowserWindow({
      show: false,
      width: 300,
      height: 1000,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    try {
      await new Promise((resolveLoad) => {
        workerWin.webContents.once('did-finish-load', () => resolveLoad(true));
        workerWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlContent));
      });
      // Give Chromium renderer time to layout & paint text before printing
      await new Promise(r => setTimeout(r, 250));

      return new Promise((resolve) => {
        workerWin.webContents.print(
          {
            silent,
            printBackground: true,
            color: true,
            margins: {
              marginType: 'none',
            },
            pageSize: { width: 80000, height: 297000 },
            deviceName: selectedDevice || '',
          },
          (success, failureReason) => {
            if (!workerWin.isDestroyed()) workerWin.close();
            if (!success) {
              resolve({
                success: false,
                error: 'PRINTER_NOT_FOUND',
                message: `Printer Error: ${failureReason || 'Printer POS80 / Blueprint tidak merespon atau offline.'}`,
              });
            } else {
              if (openCashDrawer) {
                triggerCashDrawer(selectedDevice);
              }
              resolve({ success: true });
            }
          }
        );
      });
    } catch (err) {
      if (!workerWin.isDestroyed()) workerWin.close();
      return {
        success: false,
        error: 'PRINTER_NOT_FOUND',
        message: `Printer Error: ${err?.message || 'Gagal memproses pencetakan.'}`,
      };
    }
  }

  if (!mainWindow) return { success: false, error: 'PRINTER_NOT_FOUND', message: 'Main window unavailable.' };
  return new Promise((resolve) => {
    mainWindow.webContents.print(
      {
        silent,
        printBackground: true,
        deviceName: deviceName || '',
      },
      (success, failureReason) => {
        if (!success) {
          resolve({
            success: false,
            error: 'PRINTER_NOT_FOUND',
            message: `Printer Error: ${failureReason || 'Pencetakan gagal.'}`,
          });
        } else {
          if (openCashDrawer) {
            triggerCashDrawer(selectedDevice || deviceName);
          }
          resolve({ success: true });
        }
      }
    );
  });
});

ipcMain.handle('print-direct', async (event, options = {}) => {
  return ipcMain.handlers.get('print-receipt')(event, options);
});

ipcMain.handle('check-for-updates', async () => {
  try {
    const result = await autoUpdater.checkForUpdates();
    return { success: true, result };
  } catch (err) {
    return { success: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('get-initial-update-status', () => {
  return lastUpdateStatus;
});

ipcMain.handle('restart-and-install', () => {
  autoUpdater.quitAndInstall(true, true);
});

// --- Native SQLite Database IPC Handlers (Validated & Scoped) ---
ipcMain.on('db:local-doc', (event, payload) => {
  try {
    event.returnValue = handleLocalDoc(dbManager.getDatabase(), payload);
  } catch (err) {
    event.returnValue = {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.on('db:record-sale-atomic-sync', (event, params) => {
  try {
    const result = dbManager.recordSaleAtomic(null, params);
    event.returnValue = { success: true, result };
  } catch (err) {
    event.returnValue = { success: false, error: err.message };
  }
});

ipcMain.on('db:list-sales-sync', (event) => {
  try {
    event.returnValue = { success: true, sales: dbManager.listSalesWithItems(null) };
  } catch (err) {
    event.returnValue = { success: false, error: err?.message || String(err), sales: [] };
  }
});

ipcMain.on('db:get-max-invoice-seq-sync', (event, params) => {
  try {
    const maxSeq = params?.dayPrefix
      ? dbManager.getMaxInvoiceSequenceForDay(null, params)
      : dbManager.getMaxInvoiceSequenceForYear(null, params);
    event.returnValue = { success: true, maxSeq };
  } catch (err) {
    event.returnValue = { success: false, error: err.message, maxSeq: 0 };
  }
});

ipcMain.handle('db:record-sale-atomic', async (_event, params) => {
  return dbManager.recordSaleAtomic(null, params);
});

ipcMain.handle('db:get-pending-outbox', async (_event, limit) => {
  return dbManager.getPendingOutboxItems(null, limit);
});

ipcMain.handle('db:get-outbox-by-sale-id', async (_event, saleId) => {
  return dbManager.getOutboxItemBySaleId(null, saleId);
});

ipcMain.handle('db:mark-outbox-in-flight', async (_event, ids) => {
  return dbManager.markOutboxInFlight(null, ids);
});

ipcMain.on('db:mark-outbox-in-flight-sync', (event, ids) => {
  try {
    const result = dbManager.markOutboxInFlight(null, ids);
    event.returnValue = { success: true, count: result };
  } catch (err) {
    event.returnValue = { success: false, error: err.message };
  }
});

ipcMain.handle('db:mark-outbox-synced', async (_event, id, serverRef) => {
  return dbManager.markOutboxSynced(null, id, serverRef);
});

ipcMain.on('db:mark-outbox-synced-sync', (event, { id, serverRef }) => {
  try {
    const result = dbManager.markOutboxSynced(null, id, serverRef);
    event.returnValue = { success: true, updated: result };
  } catch (err) {
    event.returnValue = { success: false, error: err.message };
  }
});

ipcMain.handle('db:mark-outbox-retry-wait', async (_event, id, errorMsg, backoffMs) => {
  return dbManager.markOutboxRetryWait(null, id, errorMsg, backoffMs);
});

ipcMain.on('db:mark-outbox-retry-wait-sync', (event, { id, errorMsg, backoffMs }) => {
  try {
    const result = dbManager.markOutboxRetryWait(null, id, errorMsg, backoffMs);
    event.returnValue = { success: true, updated: result };
  } catch (err) {
    event.returnValue = { success: false, error: err.message };
  }
});

ipcMain.handle('db:mark-outbox-needs-review', async (_event, id, reason) => {
  return dbManager.markOutboxNeedsReview(null, id, reason);
});

ipcMain.on('db:mark-outbox-needs-review-sync', (event, { id, reason }) => {
  try {
    const result = dbManager.markOutboxNeedsReview(null, id, reason);
    event.returnValue = { success: true, updated: result };
  } catch (err) {
    event.returnValue = { success: false, error: err.message };
  }
});

ipcMain.handle('db:requeue-needs-review-outbox', async () => {
  return dbManager.requeueNeedsReviewOutbox(null);
});

ipcMain.handle('db:reclaim-stalled-outbox', async (_event, maxAgeMs) => {
  return dbManager.reclaimStalledInFlightOutbox(null, maxAgeMs);
});

ipcMain.handle('db:reconcile-missing-outbox', async () => {
  return dbManager.reconcileMissingOutboxFromSales(null);
});

ipcMain.handle('db:migrate-legacy-json', async (_event, legacyData) => {
  return dbManager.migrateFromLegacyJson(null, legacyData);
});

