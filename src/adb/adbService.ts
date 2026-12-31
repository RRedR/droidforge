import * as fs from 'fs';
import { AdbDevice } from '../core/types';
import { runProcess } from '../core/processRunner';
import { AdbProtocolClient } from './adbProtocol';

export class AdbService {
  private protocol: AdbProtocolClient;
  private adbPath?: string;
  private stopTrackingFn?: () => void;
  private reconnectTimer?: NodeJS.Timeout;

  constructor(host = '127.0.0.1', port = 5037) {
    this.protocol = new AdbProtocolClient(host, port);
  }

  public configure(options: { adbPath?: string; host?: string; port?: number }): void {
    if (options.adbPath !== undefined) {
      this.adbPath = options.adbPath;
    }
    if (options.host !== undefined || options.port !== undefined) {
      this.protocol = new AdbProtocolClient(
        options.host ?? this.protocol.host,
        options.port ?? this.protocol.port
      );
    }
  }

  public async ensureServerRunning(): Promise<boolean> {
    try {
      await this.protocol.getServerVersion();
      return true;
    } catch {
      if (!this.adbPath) {
        return false;
      }
      try {
        const res = await runProcess(this.adbPath, ['start-server'], { timeoutMs: 10000 });
        return res.exitCode === 0;
      } catch {
        return false;
      }
    }
  }

  public async listDevices(): Promise<AdbDevice[]> {
    const running = await this.ensureServerRunning();
    if (!running) {
      return [];
    }
    const devices = await this.protocol.listDevices();
    await Promise.all(devices.map((d) => this.enrichDevice(d)));
    return devices;
  }

  private async enrichDevice(device: AdbDevice): Promise<void> {
    if (device.state !== 'device') {
      return;
    }
    try {
      const output = await this.protocol.shell(
        device.serial,
        'getprop ro.product.model; echo "---"; getprop ro.build.version.sdk; echo "---"; getprop ro.build.version.release; echo "---"; getprop ro.product.cpu.abi; echo "---"; getprop ro.boot.qemu.avd_name',
        4000
      );
      const [model, sdk, release, abi, avdName] = output
        .split('---')
        .map((s) => s.trim());

      if (model && !device.model) {
        device.model = model;
      }
      if (sdk) {
        const parsed = parseInt(sdk, 10);
        if (!Number.isNaN(parsed)) {
          device.apiLevel = parsed;
        }
      }
      if (release) {
        device.androidVersion = release;
      }
      if (abi) {
        device.abi = abi;
      }
      if (avdName) {
        device.avdName = avdName.replace(/_/g, ' ');
      }
    } catch {
      // Non-fatal: device may still be booting
    }
  }

  /**
   * Starts real-time device tracking via `host:track-devices` with automatic reconnect.
   */
  public startTracking(onDevicesChanged: (devices: AdbDevice[]) => void): void {
    this.stopTracking();

    const connect = async () => {
      const ok = await this.ensureServerRunning();
      if (!ok) {
        this.scheduleReconnect(connect);
        return;
      }

      this.stopTrackingFn = this.protocol.trackDevices(
        async () => {
          try {
            // Re-fetch with `host:devices-l` + getprop enrichment for full metadata
            const enriched = await this.listDevices();
            onDevicesChanged(enriched);
          } catch {
            // Ignore transient read errors while a device is booting
          }
        },
        () => {
          this.scheduleReconnect(connect);
        }
      );
    };

    void connect();
  }

  private scheduleReconnect(fn: () => void): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = setTimeout(fn, 4000);
  }

  public stopTracking(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.stopTrackingFn?.();
    this.stopTrackingFn = undefined;
  }

  public async installApk(
    serial: string,
    apkPath: string,
    onOutput?: (line: string) => void
  ): Promise<void> {
    if (!this.adbPath) {
      throw new Error('ADB executable not found. Run "Android: Check Environment (Doctor)".');
    }
    const res = await runProcess(
      this.adbPath,
      ['-s', serial, 'install', '-r', '-t', apkPath],
      {
        timeoutMs: 120000,
        onStdout: onOutput,
        onStderr: onOutput,
      }
    );
    if (res.exitCode !== 0) {
      throw new Error(`APK install failed (exit ${res.exitCode}): ${res.stderr || res.stdout}`);
    }
  }

  public async launchActivity(
    serial: string,
    applicationId: string,
    launcherActivity?: string
  ): Promise<string> {
    if (!this.adbPath) {
      throw new Error('ADB executable not found.');
    }

    if (launcherActivity) {
      const component = launcherActivity.includes('/')
        ? launcherActivity
        : `${applicationId}/${launcherActivity}`;
      const res = await runProcess(
        this.adbPath,
        ['-s', serial, 'shell', 'am', 'start', '-n', component],
        { timeoutMs: 15000 }
      );
      if (res.exitCode === 0 && !res.stdout.includes('Error:')) {
        return res.stdout.trim();
      }
    }

    // Fallback: use monkey to launch the default MAIN/LAUNCHER intent for the package
    const fallback = await runProcess(
      this.adbPath,
      [
        '-s',
        serial,
        'shell',
        'monkey',
        '-p',
        applicationId,
        '-c',
        'android.intent.category.LAUNCHER',
        '1',
      ],
      { timeoutMs: 15000 }
    );
    if (fallback.exitCode !== 0) {
      throw new Error(`Failed to launch ${applicationId}: ${fallback.stderr || fallback.stdout}`);
    }
    return fallback.stdout.trim();
  }

  public async stopEmulator(serial: string): Promise<void> {
    if (!this.adbPath) {
      throw new Error('ADB executable not found.');
    }
    await runProcess(this.adbPath, ['-s', serial, 'emu', 'kill'], { timeoutMs: 10000 });
  }

  public async takeScreenshot(serial: string, outputPath: string): Promise<void> {
    if (!this.adbPath) {
      throw new Error('ADB executable not found.');
    }
    const { spawn } = await import('child_process');
    await new Promise<void>((resolve, reject) => {
      const child = spawn(this.adbPath!, ['-s', serial, 'exec-out', 'screencap', '-p'], {
        windowsHide: true,
      });
      const chunks: Buffer[] = [];
      let stderr = '';
      child.stdout.on('data', (c: Buffer) => chunks.push(c));
      child.stderr.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`screencap failed (exit ${code}): ${stderr}`));
          return;
        }
        try {
          fs.writeFileSync(outputPath, Buffer.concat(chunks));
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  public dispose(): void {
    this.stopTracking();
  }
}
