/**
 * Health Check & Hardware Runtime Service (EAL-POS ERP)
 * 
 * Sesuai arsitektur POS:
 * 1. Ping ERP Cloud: GET /pos-sales/config untuk menguji latensi dan status konektivitas tenant API.
 * 2. Status Hardware Lokal: NFC PC/SC smartcard reader, thermal receipt printer, dan disk SQLite runtime Electron.
 */

import { NfcService } from './nfcService';
import { sqliteDB } from '../db/sqliteStorage';
import { ERP_API_PATHS } from '../constants/erp-api-endpoints';
import { buildErpAuthHeaders, erpHttpRequest, getErpApiBaseUrl } from './erpHttpClient';

export interface ErpHealthStatus {
  reachable: boolean;
  latencyMs: number;
  statusCode?: number;
  url: string;
  endpoint: string;
  config?: any;
  error?: string;
  checkedAt: string;
}

export interface HardwareRuntimeStatus {
  isElectron: boolean;
  platform: string;
  nfcSupported: boolean;
  nfcReaders: string[];
  printerAvailable: boolean;
  configuredPrinter: string;
  dbEngine: string;
  dbSizeKb: number;
  totalRecords: number;
  appVersion: string;
}

function getApiBaseUrl(): string {
  return getErpApiBaseUrl();
}

async function getTenantHeaders(): Promise<Record<string, string>> {
  return buildErpAuthHeaders('eagle-with-optional-jwt');
}

export class HealthCheckApiService {
  /**
   * Ping ERP Cloud via GET /pos-sales/config
   * Mengukur latensi jaringan round-trip dan memverifikasi kesiapan endpoint ERP POS.
   */
  static async pingErpConfig(): Promise<ErpHealthStatus> {
    const baseUrl = getApiBaseUrl();
    const endpoint = ERP_API_PATHS.posSales.config;
    const url = `${baseUrl}${endpoint}`;
    const startTime = performance.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const response = await erpHttpRequest(url, {
        method: 'GET',
        headers: await getTenantHeaders(),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const latencyMs = Math.round(performance.now() - startTime);

      if (!response.ok) {
        return {
          reachable: false,
          latencyMs,
          statusCode: response.status,
          url,
          endpoint,
          error: `ERP merespons HTTP ${response.status} (${response.statusText})`,
          checkedAt: new Date().toISOString(),
        };
      }

      const json = await response.json();
      return {
        reachable: true,
        latencyMs,
        statusCode: response.status,
        url,
        endpoint,
        config: json,
        checkedAt: new Date().toISOString(),
      };
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - startTime);
      return {
        reachable: false,
        latencyMs,
        url,
        endpoint,
        error: err?.name === 'AbortError' ? 'Koneksi ke ERP Cloud timeout (6000ms)' : (err?.message || 'Gagal menghubungi ERP Cloud'),
        checkedAt: new Date().toISOString(),
      };
    }
  }

  /**
   * Mengumpulkan status perangkat keras lokal (NFC, Printer, SQLite Disk, Runtime Electron)
   */
  static async getHardwareStatus(): Promise<HardwareRuntimeStatus> {
    const win = typeof window !== 'undefined' ? (window as any) : {};
    const isElectron = Boolean(win.electronAPI?.isElectron || win.electron?.isElectron);
    const platform = win.electronAPI?.platform || (typeof navigator !== 'undefined' ? navigator.platform : 'Unknown');

    // NFC Readers
    const nfcSupported = NfcService.isSupported();
    let nfcReaders: string[] = [];
    if (nfcSupported) {
      try {
        nfcReaders = await NfcService.checkReaders();
      } catch {
        nfcReaders = [];
      }
    }

    // Printer Detection
    const printerAvailable = Boolean(win.electronAPI?.printReceipt);
    const settings = sqliteDB.getSettings();
    const configuredPrinter = settings?.selectedPrinter || 'System Default Thermal / Document';

    // Local DB Diagnostics
    const diag = sqliteDB.getHealthDiagnostics();

    return {
      isElectron,
      platform,
      nfcSupported,
      nfcReaders,
      printerAvailable,
      configuredPrinter,
      dbEngine: diag.storageEngine || 'SQLite V2',
      dbSizeKb: diag.dbSizeKb || 0,
      totalRecords: diag.totalRecords || 0,
      appVersion: diag.appVersion || '1.0.2',
    };
  }
}
