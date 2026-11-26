/**
 * Electron Preload Script (ContextBridge IPC Bridge)
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  sso: {
    loginWithPin: (pin) => ipcRenderer.invoke('start-sso-pin-login', pin),
    loginWithWeb: () => ipcRenderer.invoke('start-sso-login'),
  },
  exportDatabaseFile: (dataString) => ipcRenderer.invoke('export-db-file', dataString),
  importDatabaseFile: () => ipcRenderer.invoke('import-db-file'),
  getPrinters: () => ipcRenderer.invoke('get-printers'),
  printReceipt: (options) => ipcRenderer.invoke('print-receipt', options),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  getInitialUpdateStatus: () => ipcRenderer.invoke('get-initial-update-status'),
  restartAndInstall: () => ipcRenderer.invoke('restart-and-install'),
  onUpdateStatus: (callback) => {
    const subscription = (_event, value) => callback(value);
    ipcRenderer.on('update-status', subscription);
    return () => ipcRenderer.removeListener('update-status', subscription);
  },
  edc: {
    listPorts: () => ipcRenderer.invoke('edc:list-ports'),
    testConnection: (params) => ipcRenderer.invoke('edc:test-connection', params),
    processPayment: (params) => ipcRenderer.invoke('edc:process-payment', params),
    voidTransaction: (params) => ipcRenderer.invoke('edc:void-transaction', params),
    settleTransaction: (params) => ipcRenderer.invoke('edc:settle-transaction', params),
    inquiryQrisLastTransaction: (params) => ipcRenderer.invoke('edc:inquiry-qris-last', { ...params, inquiryKind: 'LAST' }),
    inquiryQrisAnyTransaction: (params) => ipcRenderer.invoke('edc:inquiry-qris-any', { ...params, inquiryKind: 'ANY' }),
    getStatus: () => ipcRenderer.invoke('edc:get-status'),
    resetRecovery: (params) => ipcRenderer.invoke('edc:reset-recovery', params),
    onStatusChange: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('edc:status-changed', sub);
      return () => ipcRenderer.removeListener('edc:status-changed', sub);
    },
  },
  nfc: {
    start: (forceRetry) => ipcRenderer.invoke('start-nfc', forceRetry),
    checkReaders: () => ipcRenderer.invoke('check-readers'),
    onScan: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('nfc-uid', sub);
      return () => ipcRenderer.removeListener('nfc-uid', sub);
    },
    onError: (callback) => {
      const sub = (_event, err) => callback(err);
      ipcRenderer.on('nfc-error', sub);
      return () => ipcRenderer.removeListener('nfc-error', sub);
    },
    onReaderConnected: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('nfc-reader-connected', sub);
      return () => ipcRenderer.removeListener('nfc-reader-connected', sub);
    },
    onReaderDisconnected: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('nfc-reader-disconnected', sub);
      return () => ipcRenderer.removeListener('nfc-reader-disconnected', sub);
    },
    onCardRemoved: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('nfc-card-removed', sub);
      return () => ipcRenderer.removeListener('nfc-card-removed', sub);
    },
  },
  db: {
    recordSaleAtomic: (params) => ipcRenderer.invoke('db:record-sale-atomic', params),
    recordSaleAtomicSync: (params) => ipcRenderer.sendSync('db:record-sale-atomic-sync', params),
    listSalesWithItemsSync: () => ipcRenderer.sendSync('db:list-sales-sync'),
    getMaxInvoiceSequenceForYearSync: (params) =>
      ipcRenderer.sendSync('db:get-max-invoice-seq-sync', params),
    getPendingOutboxItems: (limit) => ipcRenderer.invoke('db:get-pending-outbox', limit),
    getOutboxItemBySaleId: (saleId) => ipcRenderer.invoke('db:get-outbox-by-sale-id', saleId),
    markOutboxInFlight: (ids) => ipcRenderer.invoke('db:mark-outbox-in-flight', ids),
    markOutboxInFlightSync: (ids) => ipcRenderer.sendSync('db:mark-outbox-in-flight-sync', ids),
    markOutboxSynced: (id, serverRef) => ipcRenderer.invoke('db:mark-outbox-synced', id, serverRef),
    markOutboxSyncedSync: (id, serverRef) => ipcRenderer.sendSync('db:mark-outbox-synced-sync', { id, serverRef }),
    markOutboxRetryWait: (id, errorMsg, backoffMs) => ipcRenderer.invoke('db:mark-outbox-retry-wait', id, errorMsg, backoffMs),
    markOutboxRetryWaitSync: (id, errorMsg, backoffMs) => ipcRenderer.sendSync('db:mark-outbox-retry-wait-sync', { id, errorMsg, backoffMs }),
    markOutboxNeedsReview: (id, reason) => ipcRenderer.invoke('db:mark-outbox-needs-review', id, reason),
    markOutboxNeedsReviewSync: (id, reason) => ipcRenderer.sendSync('db:mark-outbox-needs-review-sync', { id, reason }),
    requeueNeedsReviewOutbox: () => ipcRenderer.invoke('db:requeue-needs-review-outbox'),
    reclaimStalledInFlightOutbox: (maxAgeMs) => ipcRenderer.invoke('db:reclaim-stalled-outbox', maxAgeMs),
    reconcileMissingOutboxFromSales: () => ipcRenderer.invoke('db:reconcile-missing-outbox'),
    migrateFromLegacyJson: (legacyData) => ipcRenderer.invoke('db:migrate-legacy-json', legacyData),
  },
  localDb: {
    call: (payload) => ipcRenderer.sendSync('db:local-doc', payload),
  },
  isElectron: true,
  platform: process.platform,
});

contextBridge.exposeInMainWorld('electron', {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  sso: {
    loginWithPin: (pin) => ipcRenderer.invoke('start-sso-pin-login', pin),
    loginWithWeb: () => ipcRenderer.invoke('start-sso-login'),
  },
  edc: {
    listPorts: () => ipcRenderer.invoke('edc:list-ports'),
    testConnection: (params) => ipcRenderer.invoke('edc:test-connection', params),
    processPayment: (params) => ipcRenderer.invoke('edc:process-payment', params),
    voidTransaction: (params) => ipcRenderer.invoke('edc:void-transaction', params),
    settleTransaction: (params) => ipcRenderer.invoke('edc:settle-transaction', params),
    inquiryQrisLastTransaction: (params) => ipcRenderer.invoke('edc:inquiry-qris-last', { ...params, inquiryKind: 'LAST' }),
    inquiryQrisAnyTransaction: (params) => ipcRenderer.invoke('edc:inquiry-qris-any', { ...params, inquiryKind: 'ANY' }),
    getStatus: () => ipcRenderer.invoke('edc:get-status'),
    resetRecovery: (params) => ipcRenderer.invoke('edc:reset-recovery', params),
    onStatusChange: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('edc:status-changed', sub);
      return () => ipcRenderer.removeListener('edc:status-changed', sub);
    },
  },
  nfc: {
    start: (forceRetry) => ipcRenderer.invoke('start-nfc', forceRetry),
    checkReaders: () => ipcRenderer.invoke('check-readers'),
    onScan: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('nfc-uid', sub);
      return () => ipcRenderer.removeListener('nfc-uid', sub);
    },
    onError: (callback) => {
      const sub = (_event, err) => callback(err);
      ipcRenderer.on('nfc-error', sub);
      return () => ipcRenderer.removeListener('nfc-error', sub);
    },
    onReaderConnected: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('nfc-reader-connected', sub);
      return () => ipcRenderer.removeListener('nfc-reader-connected', sub);
    },
    onReaderDisconnected: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('nfc-reader-disconnected', sub);
      return () => ipcRenderer.removeListener('nfc-reader-disconnected', sub);
    },
    onCardRemoved: (callback) => {
      const sub = (_event, data) => callback(data);
      ipcRenderer.on('nfc-card-removed', sub);
      return () => ipcRenderer.removeListener('nfc-card-removed', sub);
    },
  },
  db: {
    recordSaleAtomic: (params) => ipcRenderer.invoke('db:record-sale-atomic', params),
    recordSaleAtomicSync: (params) => ipcRenderer.sendSync('db:record-sale-atomic-sync', params),
    listSalesWithItemsSync: () => ipcRenderer.sendSync('db:list-sales-sync'),
    getMaxInvoiceSequenceForYearSync: (params) =>
      ipcRenderer.sendSync('db:get-max-invoice-seq-sync', params),
    getPendingOutboxItems: (limit) => ipcRenderer.invoke('db:get-pending-outbox', limit),
    getOutboxItemBySaleId: (saleId) => ipcRenderer.invoke('db:get-outbox-by-sale-id', saleId),
    markOutboxInFlight: (ids) => ipcRenderer.invoke('db:mark-outbox-in-flight', ids),
    markOutboxInFlightSync: (ids) => ipcRenderer.sendSync('db:mark-outbox-in-flight-sync', ids),
    markOutboxSynced: (id, serverRef) => ipcRenderer.invoke('db:mark-outbox-synced', id, serverRef),
    markOutboxSyncedSync: (id, serverRef) => ipcRenderer.sendSync('db:mark-outbox-synced-sync', { id, serverRef }),
    markOutboxRetryWait: (id, errorMsg, backoffMs) => ipcRenderer.invoke('db:mark-outbox-retry-wait', id, errorMsg, backoffMs),
    markOutboxRetryWaitSync: (id, errorMsg, backoffMs) => ipcRenderer.sendSync('db:mark-outbox-retry-wait-sync', { id, errorMsg, backoffMs }),
    markOutboxNeedsReview: (id, reason) => ipcRenderer.invoke('db:mark-outbox-needs-review', id, reason),
    markOutboxNeedsReviewSync: (id, reason) => ipcRenderer.sendSync('db:mark-outbox-needs-review-sync', { id, reason }),
    requeueNeedsReviewOutbox: () => ipcRenderer.invoke('db:requeue-needs-review-outbox'),
    reclaimStalledInFlightOutbox: (maxAgeMs) => ipcRenderer.invoke('db:reclaim-stalled-outbox', maxAgeMs),
    reconcileMissingOutboxFromSales: () => ipcRenderer.invoke('db:reconcile-missing-outbox'),
    migrateFromLegacyJson: (legacyData) => ipcRenderer.invoke('db:migrate-legacy-json', legacyData),
  },
  localDb: {
    call: (payload) => ipcRenderer.sendSync('db:local-doc', payload),
  },
  isElectron: true,
});


