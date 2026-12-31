import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AvdInfo } from '../core/types';
import { runProcess, spawnDetached } from '../core/processRunner';

export interface LaunchAvdOptions {
  coldBoot?: boolean;
  wipeData?: boolean;
}

function getAvdHomeDir(): string {
  if (process.env.ANDROID_AVD_HOME) {
    return process.env.ANDROID_AVD_HOME;
  }
  const androidHome = process.env.ANDROID_USER_HOME || path.join(os.homedir(), '.android');
  return path.join(androidHome, 'avd');
}

function readAvdConfig(avdName: string): Partial<AvdInfo> {
  const avdHome = getAvdHomeDir();
  const configPath = path.join(avdHome, `${avdName}.avd`, 'config.ini');
  if (!fs.existsSync(configPath)) {
    return {};
  }
  const info: Partial<AvdInfo> = {};
  try {
    const content = fs.readFileSync(configPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const idx = rawLine.indexOf('=');
      if (idx === -1) {
        continue;
      }
      const key = rawLine.slice(0, idx).trim();
      const value = rawLine.slice(idx + 1).trim();
      if (key === 'abi.type') {
        info.abi = value;
      } else if (key === 'hw.device.name') {
        info.deviceName = value;
      } else if (key === 'image.sysdir.1') {
        const apiMatch = value.match(/android-(\d+)/i);
        if (apiMatch) {
          info.apiLevel = parseInt(apiMatch[1], 10);
        }
      }
    }
  } catch {
    // ignore read errors
  }
  return info;
}

export class AvdManager {
  private emulatorPath?: string;

  public configure(emulatorPath?: string): void {
    this.emulatorPath = emulatorPath;
  }

  public async listAvds(): Promise<AvdInfo[]> {
    if (!this.emulatorPath) {
      return [];
    }
    try {
      const res = await runProcess(this.emulatorPath, ['-list-avds'], { timeoutMs: 10000 });
      if (res.exitCode !== 0) {
        return [];
      }
      return res.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('INFO'))
        .map((name) => ({
          name,
          ...readAvdConfig(name),
        }));
    } catch {
      return [];
    }
  }

  public launchAvd(avdName: string, options: LaunchAvdOptions = {}): void {
    if (!this.emulatorPath) {
      throw new Error('Android Emulator binary not found. Run "Android: Check Environment (Doctor)".');
    }
    const args = ['-avd', avdName];
    if (options.coldBoot) {
      args.push('-no-snapshot-load');
    }
    if (options.wipeData) {
      args.push('-wipe-data');
    }
    spawnDetached(this.emulatorPath, args);
  }
}
