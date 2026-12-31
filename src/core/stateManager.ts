import * as vscode from 'vscode';
import {
  AdbDevice,
  AndroidEnvironment,
  AndroidModule,
  AndroidProjectModel,
  AndroidVariant,
  AvdInfo,
} from './types';

export class StateManager implements vscode.Disposable {
  private readonly _onDidChangeState = new vscode.EventEmitter<void>();
  public readonly onDidChangeState = this._onDidChangeState.event;

  private _environment?: AndroidEnvironment;
  private _projectRoot?: string;
  private _projectModel?: AndroidProjectModel;
  private _selectedModulePath?: string;
  private _selectedVariantName?: string;
  private _devices: AdbDevice[] = [];
  private _avds: AvdInfo[] = [];
  private _selectedDeviceSerial?: string;
  private _isSyncing = false;
  private _isBuilding = false;
  private _buildStatusText?: string;

  public get environment(): AndroidEnvironment | undefined {
    return this._environment;
  }

  public get projectRoot(): string | undefined {
    return this._projectRoot;
  }

  public get projectModel(): AndroidProjectModel | undefined {
    return this._projectModel;
  }

  public get devices(): AdbDevice[] {
    return this._devices;
  }

  public get avds(): AvdInfo[] {
    return this._avds;
  }

  public get isSyncing(): boolean {
    return this._isSyncing;
  }

  public get isBuilding(): boolean {
    return this._isBuilding;
  }

  public get buildStatusText(): string | undefined {
    return this._buildStatusText;
  }

  public get selectedModule(): AndroidModule | undefined {
    if (!this._projectModel?.modules.length) {
      return undefined;
    }
    return (
      this._projectModel.modules.find((m) => m.gradlePath === this._selectedModulePath) ??
      this._projectModel.modules.find((m) => m.type === 'application') ??
      this._projectModel.modules[0]
    );
  }

  public get selectedVariant(): AndroidVariant | undefined {
    const mod = this.selectedModule;
    if (!mod?.variants.length) {
      return undefined;
    }
    return (
      mod.variants.find((v) => v.name === this._selectedVariantName) ??
      mod.variants.find((v) => v.buildType === 'debug') ??
      mod.variants[0]
    );
  }

  public get selectedDevice(): AdbDevice | undefined {
    const onlineDevices = this._devices.filter((d) => d.state === 'device');
    if (this._selectedDeviceSerial) {
      const exact = onlineDevices.find((d) => d.serial === this._selectedDeviceSerial);
      if (exact) {
        return exact;
      }
    }
    return onlineDevices[0];
  }

  public setEnvironment(env: AndroidEnvironment): void {
    this._environment = env;
    this._onDidChangeState.fire();
  }

  public setProjectRoot(root: string | undefined): void {
    this._projectRoot = root;
    this._onDidChangeState.fire();
  }

  public setProjectModel(model: AndroidProjectModel | undefined): void {
    this._projectModel = model;
    if (model?.modules.length) {
      const mod = this.selectedModule;
      this._selectedModulePath = mod?.gradlePath;
      const variant = this.selectedVariant;
      this._selectedVariantName = variant?.name;
    }
    this._onDidChangeState.fire();
  }

  public selectModule(gradlePath: string): void {
    this._selectedModulePath = gradlePath;
    const mod = this.selectedModule;
    if (mod && !mod.variants.some((v) => v.name === this._selectedVariantName)) {
      this._selectedVariantName =
        mod.variants.find((v) => v.buildType === 'debug')?.name ?? mod.variants[0]?.name;
    }
    this._onDidChangeState.fire();
  }

  public selectVariant(variantName: string): void {
    this._selectedVariantName = variantName;
    this._onDidChangeState.fire();
  }

  public setDevices(devices: AdbDevice[]): void {
    this._devices = devices;
    if (
      this._selectedDeviceSerial &&
      !devices.some((d) => d.serial === this._selectedDeviceSerial && d.state === 'device')
    ) {
      // Keep selection cleared if device disconnected; getter falls back to first online device
      this._selectedDeviceSerial = devices.find((d) => d.state === 'device')?.serial;
    } else if (!this._selectedDeviceSerial) {
      this._selectedDeviceSerial = devices.find((d) => d.state === 'device')?.serial;
    }
    this._onDidChangeState.fire();
  }

  public setAvds(avds: AvdInfo[]): void {
    this._avds = avds;
    this._onDidChangeState.fire();
  }

  public selectDevice(serial: string): void {
    this._selectedDeviceSerial = serial;
    this._onDidChangeState.fire();
  }

  public setSyncing(syncing: boolean): void {
    this._isSyncing = syncing;
    this._onDidChangeState.fire();
  }

  public setBuilding(building: boolean, statusText?: string): void {
    this._isBuilding = building;
    this._buildStatusText = statusText;
    this._onDidChangeState.fire();
  }

  public dispose(): void {
    this._onDidChangeState.dispose();
  }
}
