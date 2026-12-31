import * as vscode from 'vscode';
import { StateManager } from '../core/stateManager';
import { AdbDevice, AvdInfo } from '../core/types';

export class DeviceTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly nodeType: 'section' | 'device' | 'avd' | 'empty',
    public readonly device?: AdbDevice,
    public readonly avd?: AvdInfo
  ) {
    super(label, collapsibleState);
  }
}

export class DeviceTreeDataProvider implements vscode.TreeDataProvider<DeviceTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  public readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly state: StateManager) {
    this.state.onDidChangeState(() => this._onDidChangeTreeData.fire());
  }

  public getTreeItem(element: DeviceTreeItem): vscode.TreeItem {
    return element;
  }

  public getChildren(element?: DeviceTreeItem): DeviceTreeItem[] {
    if (!element) {
      const connectedSection = new DeviceTreeItem(
        `Connected Devices (${this.state.devices.length})`,
        vscode.TreeItemCollapsibleState.Expanded,
        'section'
      );
      connectedSection.id = 'section-devices';

      const avdSection = new DeviceTreeItem(
        `Virtual Devices / AVDs (${this.state.avds.length})`,
        vscode.TreeItemCollapsibleState.Expanded,
        'section'
      );
      avdSection.id = 'section-avds';

      return [connectedSection, avdSection];
    }

    if (element.id === 'section-devices') {
      if (this.state.devices.length === 0) {
        const empty = new DeviceTreeItem(
          'No connected devices',
          vscode.TreeItemCollapsibleState.None,
          'empty'
        );
        empty.iconPath = new vscode.ThemeIcon('info');
        return [empty];
      }

      const selectedSerial = this.state.selectedDevice?.serial;
      return this.state.devices.map((dev) => {
        const displayName = dev.avdName || dev.model || dev.serial;
        const isSelected = dev.serial === selectedSerial;
        const item = new DeviceTreeItem(
          displayName,
          vscode.TreeItemCollapsibleState.None,
          'device',
          dev
        );

        const details: string[] = [];
        if (dev.state !== 'device') {
          details.push(dev.state);
        } else {
          if (dev.apiLevel) {
            details.push(`API ${dev.apiLevel}`);
          }
          if (dev.abi) {
            details.push(dev.abi);
          }
        }
        if (isSelected) {
          details.push('★ active');
        }

        item.description = details.join(' · ');
        item.contextValue = dev.isEmulator ? 'device-emulator' : 'device-physical';
        item.iconPath = new vscode.ThemeIcon(
          dev.state !== 'device'
            ? 'warning'
            : dev.isEmulator
              ? 'vm-running'
              : 'device-mobile'
        );
        item.tooltip = [
          `Name: ${displayName}`,
          `Serial: ${dev.serial}`,
          `State: ${dev.state}`,
          dev.androidVersion ? `Android: ${dev.androidVersion} (API ${dev.apiLevel ?? '?'})` : undefined,
          dev.abi ? `ABI: ${dev.abi}` : undefined,
        ]
          .filter(Boolean)
          .join('\n');

        if (dev.state === 'device') {
          item.command = {
            command: 'androidKotlin.selectDevice',
            title: 'Select Target Device',
            arguments: [dev.serial],
          };
        }

        return item;
      });
    }

    if (element.id === 'section-avds') {
      if (this.state.avds.length === 0) {
        const empty = new DeviceTreeItem(
          'No AVDs found',
          vscode.TreeItemCollapsibleState.None,
          'empty'
        );
        empty.iconPath = new vscode.ThemeIcon('info');
        return [empty];
      }

      return this.state.avds.map((avd) => {
        const item = new DeviceTreeItem(
          avd.name.replace(/_/g, ' '),
          vscode.TreeItemCollapsibleState.None,
          'avd',
          undefined,
          avd
        );
        const parts: string[] = [];
        if (avd.apiLevel) {
          parts.push(`API ${avd.apiLevel}`);
        }
        if (avd.abi) {
          parts.push(avd.abi);
        }
        item.description = parts.join(' · ');
        item.contextValue = 'avd';
        item.iconPath = new vscode.ThemeIcon('vm');
        item.tooltip = `AVD: ${avd.name}\nClick play icon to launch`;
        return item;
      });
    }

    return [];
  }
}
