import * as vscode from 'vscode';
import { StateManager } from '../core/stateManager';
import { buildDoctorReport } from '../core/sdkDetector';
import { DoctorCheckItem } from '../core/types';

export class DoctorTreeItem extends vscode.TreeItem {
  constructor(public readonly check: DoctorCheckItem) {
    super(check.label, vscode.TreeItemCollapsibleState.None);
    this.description = check.detail;
    this.tooltip = `${check.label}\n${check.detail}`;

    if (check.status === 'ok') {
      this.iconPath = new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'));
    } else if (check.status === 'warning') {
      this.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'));
    } else {
      this.iconPath = new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground'));
    }

    if (check.actionCommand) {
      this.command = {
        command: check.actionCommand,
        title: check.actionTitle ?? check.label,
        arguments:
          check.actionCommand === 'workbench.action.openSettings'
            ? [`androidKotlin.${check.id === 'jdk' ? 'jdkPath' : 'sdkPath'}`]
            : [],
      };
    }
  }
}

export class DoctorTreeDataProvider implements vscode.TreeDataProvider<DoctorTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  public readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly state: StateManager) {
    this.state.onDidChangeState(() => this._onDidChangeTreeData.fire());
  }

  public getTreeItem(element: DoctorTreeItem): vscode.TreeItem {
    return element;
  }

  public getChildren(): DoctorTreeItem[] {
    if (!this.state.environment) {
      return [];
    }
    return buildDoctorReport(this.state.environment).map((check) => new DoctorTreeItem(check));
  }
}
