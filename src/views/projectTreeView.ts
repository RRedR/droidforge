import * as vscode from 'vscode';
import { StateManager } from '../core/stateManager';
import { AndroidModule } from '../core/types';

export class ProjectTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly nodeType: 'info' | 'module' | 'section' | 'task',
    public readonly module?: AndroidModule,
    public readonly gradleTask?: string
  ) {
    super(label, collapsibleState);
  }
}

export class ProjectTreeDataProvider implements vscode.TreeDataProvider<ProjectTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  public readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly state: StateManager) {
    this.state.onDidChangeState(() => this._onDidChangeTreeData.fire());
  }

  public getTreeItem(element: ProjectTreeItem): vscode.TreeItem {
    return element;
  }

  public getChildren(element?: ProjectTreeItem): ProjectTreeItem[] {
    if (!this.state.projectRoot) {
      const empty = new ProjectTreeItem(
        'No Android Gradle project detected',
        vscode.TreeItemCollapsibleState.None,
        'info'
      );
      empty.iconPath = new vscode.ThemeIcon('info');
      return [empty];
    }

    if (this.state.isSyncing && !this.state.projectModel) {
      const syncing = new ProjectTreeItem(
        'Syncing Gradle project...',
        vscode.TreeItemCollapsibleState.None,
        'info'
      );
      syncing.iconPath = new vscode.ThemeIcon('sync~spin');
      return [syncing];
    }

    const model = this.state.projectModel;
    if (!model || model.modules.length === 0) {
      const prompt = new ProjectTreeItem(
        'Click to Sync Gradle Project',
        vscode.TreeItemCollapsibleState.None,
        'info'
      );
      prompt.iconPath = new vscode.ThemeIcon('sync');
      prompt.command = {
        command: 'androidKotlin.syncProject',
        title: 'Sync Gradle Project',
      };
      return [prompt];
    }

    if (!element) {
      const items: ProjectTreeItem[] = [];

      // Active build variant switcher row
      const selectedMod = this.state.selectedModule;
      const selectedVar = this.state.selectedVariant;
      if (selectedMod && selectedVar) {
        const variantItem = new ProjectTreeItem(
          `Active Variant: ${selectedVar.name}`,
          vscode.TreeItemCollapsibleState.None,
          'info'
        );
        variantItem.description = selectedMod.gradlePath;
        variantItem.iconPath = new vscode.ThemeIcon('layers');
        variantItem.tooltip = `Click to change build variant (${selectedVar.applicationId ?? ''})`;
        variantItem.command = {
          command: 'androidKotlin.selectVariant',
          title: 'Select Build Variant',
        };
        items.push(variantItem);
      }

      // Modules list
      for (const mod of model.modules) {
        const isSelected = mod.gradlePath === selectedMod?.gradlePath;
        const item = new ProjectTreeItem(
          mod.gradlePath,
          isSelected
            ? vscode.TreeItemCollapsibleState.Expanded
            : vscode.TreeItemCollapsibleState.Collapsed,
          'module',
          mod
        );
        item.description = `${mod.type}${isSelected ? ' (active)' : ''}`;
        item.iconPath = new vscode.ThemeIcon(
          mod.type === 'application' ? 'device-mobile' : 'library'
        );
        item.tooltip = [
          `Module: ${mod.gradlePath}`,
          `Type: ${mod.type}`,
          mod.applicationId ? `Application ID: ${mod.applicationId}` : undefined,
          mod.minSdk ? `SDK: min ${mod.minSdk} / target ${mod.targetSdk ?? '?'} / compile ${mod.compileSdk ?? '?'}` : undefined,
        ]
          .filter(Boolean)
          .join('\n');
        items.push(item);
      }

      return items;
    }

    if (element.nodeType === 'module' && element.module) {
      const mod = element.module;
      const children: ProjectTreeItem[] = [];

      if (mod.applicationId) {
        const appIdItem = new ProjectTreeItem(
          mod.applicationId,
          vscode.TreeItemCollapsibleState.None,
          'info'
        );
        appIdItem.description = 'applicationId';
        appIdItem.iconPath = new vscode.ThemeIcon('tag');
        children.push(appIdItem);
      }

      if (mod.minSdk !== undefined || mod.compileSdk !== undefined) {
        const sdkItem = new ProjectTreeItem(
          `minSdk ${mod.minSdk ?? '?'} · targetSdk ${mod.targetSdk ?? '?'} · compileSdk ${mod.compileSdk ?? '?'}`,
          vscode.TreeItemCollapsibleState.None,
          'info'
        );
        sdkItem.iconPath = new vscode.ThemeIcon('versions');
        children.push(sdkItem);
      }

      const activeVar =
        mod.gradlePath === this.state.selectedModule?.gradlePath
          ? this.state.selectedVariant
          : mod.variants.find((v) => v.buildType === 'debug') ?? mod.variants[0];

      const prefix = mod.gradlePath === ':' ? '' : mod.gradlePath;
      const tasks: Array<{ label: string; task: string; icon: string }> = [];

      if (activeVar) {
        tasks.push({
          label: `Assemble (${activeVar.name})`,
          task: activeVar.assembleTask,
          icon: 'tools',
        });
      }
      tasks.push(
        { label: 'Run Unit Tests', task: `${prefix}:testDebugUnitTest`, icon: 'beaker' },
        { label: 'Lint', task: `${prefix}:lint`, icon: 'checklist' },
        { label: 'Clean', task: `${prefix}:clean`, icon: 'trash' }
      );

      for (const t of tasks) {
        const taskItem = new ProjectTreeItem(
          t.label,
          vscode.TreeItemCollapsibleState.None,
          'task',
          mod,
          t.task
        );
        taskItem.description = t.task;
        taskItem.contextValue = 'gradleTask';
        taskItem.iconPath = new vscode.ThemeIcon(t.icon);
        taskItem.command = {
          command: 'androidKotlin.runGradleTask',
          title: 'Run Gradle Task',
          arguments: [taskItem],
        };
        children.push(taskItem);
      }

      return children;
    }

    return [];
  }
}
