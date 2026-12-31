import * as net from 'net';
import { AdbDevice, AdbDeviceState } from '../core/types';

const VALID_STATES = new Set<AdbDeviceState>([
  'device',
  'offline',
  'unauthorized',
  'bootloader',
  'recovery',
]);

/**
 * Encodes an ADB protocol message with a 4-character hexadecimal length prefix.
 */
export function encodeAdbCommand(command: string): Buffer {
  const payload = Buffer.from(command, 'utf8');
  const lenHex = payload.length.toString(16).padStart(4, '0');
  return Buffer.concat([Buffer.from(lenHex, 'ascii'), payload]);
}

/**
 * Parses the output of `host:devices-l` or `host:track-devices` into AdbDevice objects.
 */
export function parseDevicesOutput(output: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length < 2) {
      continue;
    }
    const serial = parts[0];
    const rawState = parts[1] as AdbDeviceState;
    const state: AdbDeviceState = VALID_STATES.has(rawState) ? rawState : 'unknown';

    const device: AdbDevice = {
      serial,
      state,
      isEmulator: serial.startsWith('emulator-'),
    };

    for (const token of parts.slice(2)) {
      const idx = token.indexOf(':');
      if (idx === -1) {
        continue;
      }
      const key = token.slice(0, idx);
      const value = token.slice(idx + 1);
      if (key === 'product') {
        device.product = value;
      } else if (key === 'model') {
        device.model = value.replace(/_/g, ' ');
      } else if (key === 'device') {
        device.device = value;
      } else if (key === 'transport_id') {
        device.transportId = value;
      }
    }

    devices.push(device);
  }
  return devices;
}

class SocketReader {
  private buffer: Buffer = Buffer.alloc(0);
  private waiters: Array<() => void> = [];
  private ended = false;
  private error?: Error;

  constructor(private readonly socket: net.Socket) {
    socket.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.flushWaiters();
    });
    socket.on('end', () => {
      this.ended = true;
      this.flushWaiters();
    });
    socket.on('close', () => {
      this.ended = true;
      this.flushWaiters();
    });
    socket.on('error', (err) => {
      this.error = err;
      this.ended = true;
      this.flushWaiters();
    });
  }

  private flushWaiters(): void {
    const list = this.waiters.splice(0, this.waiters.length);
    for (const w of list) {
      w();
    }
  }

  public async readExact(length: number): Promise<Buffer> {
    while (this.buffer.length < length) {
      if (this.error) {
        throw this.error;
      }
      if (this.ended) {
        throw new Error(`ADB socket closed unexpectedly (expected ${length} bytes, got ${this.buffer.length})`);
      }
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    const result = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    return result;
  }

  public async readLengthPrefixed(): Promise<string> {
    const lenBuf = await this.readExact(4);
    const len = parseInt(lenBuf.toString('ascii'), 16);
    if (Number.isNaN(len) || len < 0) {
      throw new Error(`Invalid ADB length prefix: "${lenBuf.toString('ascii')}"`);
    }
    if (len === 0) {
      return '';
    }
    const payload = await this.readExact(len);
    return payload.toString('utf8');
  }

  public async readStatus(): Promise<void> {
    const status = (await this.readExact(4)).toString('ascii');
    if (status === 'OKAY') {
      return;
    }
    if (status === 'FAIL') {
      const reason = await this.readLengthPrefixed();
      throw new Error(`ADB FAIL: ${reason}`);
    }
    throw new Error(`Unexpected ADB status: "${status}"`);
  }

  public async readToEnd(): Promise<string> {
    while (!this.ended) {
      if (this.error) {
        throw this.error;
      }
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    if (this.error) {
      throw this.error;
    }
    const out = this.buffer.toString('utf8');
    this.buffer = Buffer.alloc(0);
    return out;
  }
}

export class AdbProtocolClient {
  constructor(
    public readonly host = '127.0.0.1',
    public readonly port = 5037
  ) {}

  private connect(timeoutMs = 5000): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`Timed out connecting to ADB server at ${this.host}:${this.port}`));
      }, timeoutMs);

      socket.once('connect', () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  public async sendHostCommand(command: string, timeoutMs = 5000): Promise<string> {
    const socket = await this.connect(timeoutMs);
    const reader = new SocketReader(socket);
    try {
      socket.write(encodeAdbCommand(command));
      await reader.readStatus();
      return await reader.readLengthPrefixed();
    } finally {
      socket.destroy();
    }
  }

  public async getServerVersion(): Promise<number> {
    const hex = await this.sendHostCommand('host:version');
    return parseInt(hex, 16);
  }

  public async listDevices(): Promise<AdbDevice[]> {
    const output = await this.sendHostCommand('host:devices-l');
    return parseDevicesOutput(output);
  }

  public async shell(serial: string, shellCommand: string, timeoutMs = 8000): Promise<string> {
    const socket = await this.connect(timeoutMs);
    const reader = new SocketReader(socket);
    const timer = setTimeout(() => socket.destroy(), timeoutMs);
    try {
      socket.write(encodeAdbCommand(`host:transport:${serial}`));
      await reader.readStatus();
      socket.write(encodeAdbCommand(`shell:${shellCommand}`));
      await reader.readStatus();
      return await reader.readToEnd();
    } finally {
      clearTimeout(timer);
      socket.destroy();
    }
  }

  /**
   * Opens a persistent `host:track-devices` stream and invokes `onChange` whenever
   * the connected device list changes. Returns a dispose function to stop tracking.
   */
  public trackDevices(
    onChange: (devices: AdbDevice[]) => void,
    onDisconnect: (err?: Error) => void
  ): () => void {
    let disposed = false;
    let activeSocket: net.Socket | undefined;

    (async () => {
      try {
        const socket = await this.connect(5000);
        if (disposed) {
          socket.destroy();
          return;
        }
        activeSocket = socket;
        const reader = new SocketReader(socket);
        socket.write(encodeAdbCommand('host:track-devices'));
        await reader.readStatus();

        while (!disposed) {
          const payload = await reader.readLengthPrefixed();
          if (disposed) {
            break;
          }
          onChange(parseDevicesOutput(payload));
        }
      } catch (err) {
        if (!disposed) {
          onDisconnect(err instanceof Error ? err : new Error(String(err)));
        }
      } finally {
        activeSocket?.destroy();
      }
    })();

    return () => {
      disposed = true;
      activeSocket?.destroy();
    };
  }
}
