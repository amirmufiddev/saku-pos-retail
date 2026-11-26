/**
 * Comprehensive Automated Safety & Recovery Tests for EDC Danamon (ECR)
 * Focus: Concurrency Guards, State Machine, Port Normalization, Recovery Procedures,
 * dan Isolated Mock Serial Transport.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'events';
import { edcManager } from '../electron/edc/src/edc-manager';
import { arePortPathsEquivalent, normalizeSerialPortPath } from '../electron/edc/src/edc/edc-protocol';

// Isolated MockSerialPort class for unit testing (does not modify node_modules)
class MockSerialPort extends EventEmitter {
  public path: string;
  public baudRate: number;
  public isOpen: boolean = false;

  public static mockPortsList: Array<{
    path: string;
    manufacturer?: string;
    serialNumber?: string;
    vendorId?: string;
    productId?: string;
  }> = [];

  public static openHook?: ((port: MockSerialPort) => Error | null) | null;
  public static writeHook?: ((port: MockSerialPort, data: Buffer) => void) | null;
  public static instances: MockSerialPort[] = [];

  constructor(options: { path: string; baudRate: number; autoOpen?: boolean; [key: string]: any }) {
    super();
    this.path = options.path;
    this.baudRate = options.baudRate;
    MockSerialPort.instances.push(this);

    if (options.autoOpen !== false) {
      setTimeout(() => this.open(() => {}), 0);
    }
  }

  static async list() {
    return [...MockSerialPort.mockPortsList];
  }

  static reset() {
    MockSerialPort.mockPortsList = [];
    MockSerialPort.openHook = null;
    MockSerialPort.writeHook = null;
    MockSerialPort.instances = [];
  }

  open(callback?: (err?: Error | null) => void) {
    if (MockSerialPort.openHook) {
      const err = MockSerialPort.openHook(this);
      if (err) {
        this.isOpen = false;
        if (callback) callback(err);
        this.emit('error', err);
        return;
      }
    }
    this.isOpen = true;
    if (callback) callback(null);
    this.emit('open');
  }

  close(callback?: (err?: Error | null) => void) {
    this.isOpen = false;
    if (callback) callback(null);
    this.emit('close');
  }

  write(data: Buffer | string, callback?: (err?: Error | null) => void): boolean {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (MockSerialPort.writeHook) {
      MockSerialPort.writeHook(this, buf);
    }
    if (callback) callback(null);
    return true;
  }

  set(_options: any, callback?: (err?: Error | null) => void) {
    if (callback) callback(null);
  }
}

describe('EDC Danamon COM Recovery & Safety Tests', () => {
  beforeEach(() => {
    MockSerialPort.reset();
    edcManager.setSerialPortClassForTesting(MockSerialPort);
    edcManager.stopReconnectScheduler();
    edcManager.resetRecovery('Test setup reset', 'SUPERVISOR_OVERRIDE');
    edcManager.setSavedDeviceIdentifier(null);
  });

  afterEach(() => {
    MockSerialPort.reset();
    edcManager.stopReconnectScheduler();
    edcManager.resetRecovery('Test teardown reset', 'SUPERVISOR_OVERRIDE');
    edcManager.resetSerialPortClass();
  });

  // --------------------------------------------------------------------------
  // Scenario 1: COM berubah setelah USB reconnect (Windows COM3 -> COM5)
  // --------------------------------------------------------------------------
  it('1. Auto-resolves port when USB COM path changes after reconnect', async () => {
    edcManager.setSavedDeviceIdentifier({
      vendorId: '079b',
      productId: '0028',
      serialNumber: 'ING12345',
      manufacturer: 'INGENICO',
    });

    MockSerialPort.mockPortsList = [
      {
        path: 'COM5',
        vendorId: '079b',
        productId: '0028',
        serialNumber: 'ING12345',
        manufacturer: 'INGENICO',
      },
      {
        path: 'COM1',
        vendorId: '8086',
        productId: '1c3d',
      },
    ];

    const result = await edcManager.resolvePortPath('COM3');

    assert.strictEqual(result.resolvedPath, 'COM5', 'Harus mendeteksi perpindahan ke COM5 berdasarkan SerialNumber');
    assert.strictEqual(result.matchedByIdentity, true, 'Harus terdeteksi via hardware identity');
    assert.strictEqual(result.ambiguous, false, 'Tidak boleh ambigu jika hanya 1 device cocok');
  });

  // --------------------------------------------------------------------------
  // Scenario 2: macOS Port Normalization (/dev/tty.* vs /dev/cu.*)
  // --------------------------------------------------------------------------
  it('2. Properly normalizes macOS serial port paths and matches calling units (/dev/cu.*)', async () => {
    // Testing normalization utility
    if (process.platform === 'darwin') {
      const normalized = normalizeSerialPortPath('/dev/tty.usbmodem1101');
      assert.strictEqual(normalized, '/dev/cu.usbmodem1101', 'macOS tty path harus dikonversi ke cu path');
      assert.strictEqual(arePortPathsEquivalent('/dev/tty.usbmodem1101', '/dev/cu.usbmodem1101'), true);
    }

    edcManager.setSavedDeviceIdentifier({
      vendorId: '079b',
      productId: '0028',
    });

    MockSerialPort.mockPortsList = [
      {
        path: '/dev/cu.usbmodem1101',
        vendorId: '079b',
        productId: '0028',
        manufacturer: 'INGENICO',
      },
    ];

    // Kasir sebelumnya mengonfigurasi /dev/tty.usbmodem1101
    const res = await edcManager.resolvePortPath('/dev/tty.usbmodem1101');
    assert.strictEqual(res.resolvedPath, '/dev/cu.usbmodem1101');
  });

  // --------------------------------------------------------------------------
  // Scenario 3: Perangkat tidak tersedia saat startup
  // --------------------------------------------------------------------------
  it('3. Handles missing EDC hardware at startup gracefully', async () => {
    MockSerialPort.mockPortsList = [
      {
        path: 'COM1',
        vendorId: '8086',
        productId: '1c3d',
      },
    ];

    const result = await edcManager.resolvePortPath('COM4', {
      vendorId: '079b',
      productId: '0028',
    });

    assert.strictEqual(result.resolvedPath, null, 'Tidak boleh mengikat ke port sembarangan');
    assert.strictEqual(result.matchedByIdentity, false);
    assert.ok(result.error?.includes('tidak ditemukan'), 'Harus menyertakan pesan error informatif');

    const testRes = await edcManager.testConnection({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      timeoutMs: 500,
    });
    assert.strictEqual(testRes.success, false);
    assert.strictEqual(edcManager.getStatus().state, 'DISCONNECTED');
  });

  // --------------------------------------------------------------------------
  // Scenario 4: Port busy / access denied
  // --------------------------------------------------------------------------
  it('4. Handles port busy / access denied without crashing or corrupting state', async () => {
    MockSerialPort.mockPortsList = [
      { path: 'COM4', vendorId: '079b', productId: '0028' },
    ];

    MockSerialPort.openHook = (port) => {
      if (port.path === 'COM4') {
        return new Error('Access denied: Port already opened by another process');
      }
      return null;
    };

    const testRes = await edcManager.testConnection({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      timeoutMs: 500,
    });

    assert.strictEqual(testRes.success, false);
    assert.ok(testRes.message.includes('Access denied'));
    assert.strictEqual(edcManager.getStatus().state, 'DISCONNECTED');
    assert.strictEqual(edcManager.getStatus().activeOperation, null, 'Lock harus dilepas setelah gagal buka');
  });

  // --------------------------------------------------------------------------
  // Scenario 5: Disconnect ketika transaksi berlangsung -> RECOVERY_REQUIRED
  // --------------------------------------------------------------------------
  it('5. Marks RECOVERY_REQUIRED when connection drops mid-payment after frame sent', async () => {
    MockSerialPort.mockPortsList = [
      { path: 'COM4', vendorId: '079b', productId: '0028' },
    ];

    MockSerialPort.writeHook = (port, data) => {
      // Jika data adalah frame STX
      if (data.length > 1 && data[0] === 0x02) {
        setTimeout(() => {
          port.emit('data', Buffer.from([0x06])); // ACK dari EDC
          setTimeout(() => {
            port.emit('close'); // Disconnect tak terduga
          }, 50);
        }, 20);
      }
    };

    const res = await edcManager.processPayment({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      amount: 150000,
      paymentType: 'DEBIT',
      timeoutMs: 2000,
    });

    assert.strictEqual(res.success, false);
    assert.strictEqual(res.responseCode, 'RECOVERY_REQUIRED');
    assert.strictEqual(edcManager.getStatus().state, 'RECOVERY_REQUIRED');
    assert.ok(edcManager.getStatus().recovery?.required, 'Recovery info harus tercatat');
    assert.strictEqual(edcManager.getStatus().recovery?.amount, 150000);
  });

  // --------------------------------------------------------------------------
  // Scenario 6: Timeout mid-payment after frame sent -> RECOVERY_REQUIRED
  // --------------------------------------------------------------------------
  it('6. Marks RECOVERY_REQUIRED when payment times out while awaiting result', async () => {
    MockSerialPort.mockPortsList = [
      { path: 'COM4', vendorId: '079b', productId: '0028' },
    ];

    MockSerialPort.writeHook = (port, data) => {
      if (data.length > 1 && data[0] === 0x02) {
        // Balas ACK bahwa frame masuk, lalu biarkan diam sampai timeout
        setTimeout(() => {
          port.emit('data', Buffer.from([0x06]));
        }, 20);
      }
    };

    const origDelay = process.env.EDC_PRE_SEND_DELAY_MS;
    process.env.EDC_PRE_SEND_DELAY_MS = '50';
    try {
      const res = await edcManager.processPayment({
        connectionType: 'SERIAL',
        portPath: 'COM4',
        amount: 200000,
        paymentType: 'QRIS',
        timeoutMs: 400,
      });

      assert.strictEqual(res.success, false);
      assert.strictEqual(res.responseCode, 'RECOVERY_REQUIRED');
      assert.strictEqual(edcManager.getStatus().state, 'RECOVERY_REQUIRED');
    } finally {
      process.env.EDC_PRE_SEND_DELAY_MS = origDelay;
    }
  });

  // --------------------------------------------------------------------------
  // Scenario 7: Dua permintaan pembayaran bersamaan -> Tolak konflik
  // --------------------------------------------------------------------------
  it('7. Rejects concurrent payment requests via centralized concurrency guard', async () => {
    MockSerialPort.mockPortsList = [
      { path: 'COM4', vendorId: '079b', productId: '0028' },
    ];

    const payment1 = edcManager.processPayment({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      amount: 50000,
      paymentType: 'DEBIT',
      timeoutMs: 2000,
    });

    const payment2 = await edcManager.processPayment({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      amount: 75000,
      paymentType: 'QRIS',
      timeoutMs: 1000,
    });

    assert.strictEqual(payment2.success, false);
    assert.strictEqual(payment2.responseCode, 'EDC_BUSY');
    assert.ok(payment2.message.includes('EDC_BUSY'));

    await payment1;
  });

  // --------------------------------------------------------------------------
  // Scenario 8: Test connection bersamaan dengan pembayaran
  // --------------------------------------------------------------------------
  it('8. Rejects testConnection while payment transaction is active without closing payment port', async () => {
    MockSerialPort.mockPortsList = [
      { path: 'COM4', vendorId: '079b', productId: '0028' },
    ];

    const paymentPromise = edcManager.processPayment({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      amount: 100000,
      paymentType: 'DEBIT',
      timeoutMs: 1500,
    });

    await new Promise(r => setTimeout(r, 200));

    const paymentPort = MockSerialPort.instances[0];
    assert.ok(paymentPort, 'Instance SerialPort untuk payment harus ada');
    assert.strictEqual(paymentPort.isOpen, true, 'Port payment harus dalam status open');

    const testResult = await edcManager.testConnection({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      timeoutMs: 500,
    });

    assert.strictEqual(testResult.success, false);
    assert.ok(testResult.message.includes('EDC_BUSY'));
    assert.strictEqual(paymentPort.isOpen, true, 'Port milik pembayaran aktif tidak boleh ditutup oleh test connection');

    await paymentPromise;
  });

  // --------------------------------------------------------------------------
  // Scenario 9: Cleanup port lama tidak menutup port operasi aktif
  // --------------------------------------------------------------------------
  it('9. Ensures cleanup only closes the specific port instance owned by that operation', async () => {
    MockSerialPort.mockPortsList = [
      { path: 'COM4', vendorId: '079b', productId: '0028' },
    ];

    const paymentPromise = edcManager.processPayment({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      amount: 100000,
      paymentType: 'DEBIT',
      timeoutMs: 1500,
    });

    await new Promise(r => setTimeout(r, 50));

    // Buat port instance tiruan lama
    const dummyOldPort = new MockSerialPort({ path: 'COM4', baudRate: 9600, autoOpen: false });
    dummyOldPort.open();
    assert.strictEqual(dummyOldPort.isOpen, true);

    const fakeHost = (edcManager as any).createSerialHost('fake-op-id', 'TEST');
    fakeHost.cleanup(dummyOldPort);

    assert.strictEqual(dummyOldPort.isOpen, false);
    assert.strictEqual(edcManager.getStatus().activeOperation, 'PAYMENT', 'Operasi pembayaran tetap aktif');

    await paymentPromise;
  });

  // --------------------------------------------------------------------------
  // Scenario 10: Retry scheduler tidak berjalan ganda & mematuhi backoff
  // --------------------------------------------------------------------------
  it('10. Single reconnect scheduler guard prevents duplicate schedulers and caps backoff', async () => {
    MockSerialPort.mockPortsList = [];

    edcManager.startReconnectScheduler('COM4');
    const timer1 = (edcManager as any).reconnectTimer;
    assert.ok(timer1 !== null, 'Timer harus dibuat');

    edcManager.startReconnectScheduler('COM4');
    const timer2 = (edcManager as any).reconnectTimer;
    assert.strictEqual(timer1, timer2, 'Tidak boleh membuat timer baru jika scheduler sudah berjalan');

    const backoff = (edcManager as any).backoffDelays;
    assert.deepStrictEqual(backoff, [1000, 2000, 5000, 10000]);

    edcManager.stopReconnectScheduler();
    assert.strictEqual((edcManager as any).reconnectTimer, null);
  });

  // --------------------------------------------------------------------------
  // Scenario 11: Transaksi ambigu tidak dikirim ulang otomatis & blok bayar baru
  // --------------------------------------------------------------------------
  it('11. Ambiguous transactions block new payments and are NEVER auto-retried', async () => {
    (edcManager as any).setRecoveryRequired({
      reason: 'Mid-flight disconnect simulation',
      amount: 250000,
      paymentType: 'DEBIT',
      portPath: 'COM4',
    });

    assert.strictEqual(edcManager.getStatus().state, 'RECOVERY_REQUIRED');

    const blockedPayment = await edcManager.processPayment({
      connectionType: 'SERIAL',
      portPath: 'COM4',
      amount: 10000,
      paymentType: 'QRIS',
    });

    assert.strictEqual(blockedPayment.success, false);
    assert.strictEqual(blockedPayment.responseCode, 'RECOVERY_REQUIRED');

    let writeCalled = false;
    MockSerialPort.writeHook = () => {
      writeCalled = true;
    };

    await (edcManager as any).executeReconnectCheck();

    assert.strictEqual(writeCalled, false, 'Tidak boleh menulis perintah pembayaran otomatis');
    assert.strictEqual(edcManager.getStatus().state, 'RECOVERY_REQUIRED');
  });

  // --------------------------------------------------------------------------
  // Scenario 12: Reset ambigu ditolak jika tanpa alasan rekonsiliasi yang valid
  // --------------------------------------------------------------------------
  it('12. Rejects resetting ambiguous state without valid reconciliation reason', async () => {
    (edcManager as any).setRecoveryRequired({
      reason: 'Mid-flight disconnect test',
      amount: 50000,
      paymentType: 'DEBIT',
      portPath: 'COM4',
    });

    // Reset tanpa alasan atau string kosong harus ditolak
    const invalidReset1 = edcManager.resetRecovery('');
    assert.strictEqual(invalidReset1.success, false);
    assert.strictEqual(edcManager.getStatus().state, 'RECOVERY_REQUIRED');

    const invalidReset2 = edcManager.resetRecovery('abc'); // Terlalu pendek
    assert.strictEqual(invalidReset2.success, false);
    assert.strictEqual(edcManager.getStatus().state, 'RECOVERY_REQUIRED');

    // Reset dengan alasan rekonsiliasi eksplisit
    const validReset = edcManager.resetRecovery('Diverifikasi fisik: tidak ada struk keluar', 'PHYSICAL_SLIP_VERIFIED');
    assert.strictEqual(validReset.success, true);
    assert.strictEqual(edcManager.getStatus().state, 'DISCONNECTED');
  });

  // --------------------------------------------------------------------------
  // Scenario 13: Beberapa perangkat cocok tanpa identitas unik -> Status ambigu
  // --------------------------------------------------------------------------
  it('13. Returns ambiguous status when multiple devices match without unique identifier', async () => {
    MockSerialPort.mockPortsList = [
      { path: 'COM3', vendorId: '0403', productId: '6001' }, // FTDI 1
      { path: 'COM4', vendorId: '0403', productId: '6001' }, // FTDI 2
    ];

    // Kasir tidak memiliki preferred path dan tidak ada serial number pembeda
    const res = await edcManager.resolvePortPath(undefined, {
      vendorId: '0403',
      productId: '6001',
    });

    assert.strictEqual(res.resolvedPath, null);
    assert.strictEqual(res.ambiguous, true, 'Harus menandai status ambigu jika ada >1 perangkat identik');
    assert.deepStrictEqual(res.candidatePaths, ['COM3', 'COM4']);
  });
});
