import * as vscode from 'vscode';
import { StateManager } from '../core/stateManager';

export class AndroidStatusBar implements vscode.Disposable {
  private readonly variantItem: vscode.StatusBarItem;
  private readonly deviceItem: vscode.StatusBarItem;
  private readonly runItem: vscode.StatusBarItem;
  private readonly subscription: vscode.Disposable;

  constructor(private readonly state: StateManager) {
    this.variantItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 102);
    this.variantItem.command = 'androidKotlin.selectVariant';

    this.deviceItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 101);
    this.deviceItem.command = 'androidKotlin.selectDevice';

    this.runItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.runItem.command = 'androidKotlin.buildAndRun';

    this.subscription = this.state.onDidChangeState(() => this.refresh());
    this.refresh();
  }

  public refresh(): void {
    if (!this.state.projectRoot) {
      this.variantItem.hide();
      this.deviceItem.hide();
      this.runItem.hide();
      return;
    }

    const mod = this.state.selectedModule;
    const variant = this.state.selectedVariant;
    if (this.state.isSyncing) {
      this.variantItem.text = '$(sync~spin) Android: Syncing...';
      this.variantItem.tooltip = 'Syncing Android Gradle project model';
    } else if (mod && variant) {
      this.variantItem.text = `$(layers) ${mod.name}:${variant.name}`;
      this.variantItem.tooltip = `Android Module: ${mod.gradlePath}\nVariant: ${variant.name}\nClick to change variant`;
    } else {
      this.variantItem.text = '$(layers) Android: Sync Project';
      this.variantItem.command = 'androidKotlin.syncProject';
    }
    if (mod && variant) {
      this.variantItem.command = 'androidKotlin.selectVariant';
    }
    this.variantItem.show();

    const dev = this.state.selectedDevice;
    if (dev) {
      const label = dev.avdName || dev.model || dev.serial;
      this.deviceItem.text = `$(${dev.isEmulator ? 'vm-running' : 'device-mobile'}) ${label}`;
      this.deviceItem.tooltip = `Target Device: ${label} (${dev.serial})\nClick to switch device`;
    } else {
      this.deviceItem.text = '$(device-mobile) No Device';
      this.deviceItem.tooltip = 'Click to select a connected device or launch an AVD';
    }
    this.deviceItem.show();

    if (this.state.isBuilding) {
      this.runItem.text = `$(sync~spin) ${this.state.buildStatusText || 'Building...'}`;
      this.runItem.tooltip = 'Click to cancel active Gradle build';
      this.runItem.command = 'androidKotlin.cancelBuild';
    } else {
      this.runItem.text = '$(play) Run Android';
      this.runItem.tooltip = 'Build, install, and launch the selected Android app variant';
      this.runItem.command = 'androidKotlin.buildAndRun';
    }
    this.runItem.show();
  }

  public dispose(): void {
    this.subscription.dispose();
    this.variantItem.dispose();
    this.deviceItem.dispose();
    this.runItem.dispose();
  }
}
