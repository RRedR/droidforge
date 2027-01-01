import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { AdbService } from './adb/adbService';
import { AvdManager } from './adb/avdManager';
import {
  buildDoctorReport,
  detectAndroidEnvironment,
  RECOMMENDED_KOTLIN_LSP_ID,
} from './core/sdkDetector';
import { StateManager } from './core/stateManager';
import { isAndroidGradleProject } from './core/workspaceDetector';
import { findBuiltApk, GradleRunner } from './gradle/gradleRunner';
import { loadCachedProjectModel } from './gradle/initScript';
import { AndroidColorProvider } from './language/colorProvider';
import {
  AndroidResourceDefinitionProvider,
  AndroidResourceHoverProvider,
} from './language/definitionAndHoverProvider';
import { KotlinResourceCompletionProvider } from './language/kotlinResourceProvider';
import { ProjectSymbolIndex } from './language/projectSymbolIndex';
import {
  ProjectSymbolCompletionProvider,
  ProjectSymbolDefinitionProvider,
} from './language/projectSymbolProvider';
import { AndroidResourceIndex } from './language/resourceIndex';
import { AndroidXmlCompletionProvider } from './language/xmlCompletionProvider';
import { DeviceTreeDataProvider, DeviceTreeItem } from './views/deviceTreeView';
import { DoctorTreeDataProvider } from './views/doctorTreeView';
import { ProjectTreeDataProvider, ProjectTreeItem } from './views/projectTreeView';
import { AndroidStatusBar } from './views/statusBar';

function getConfig() {
  return vscode.workspace.getConfiguration('androidKotlin');
}

function findAndroidWorkspaceRoot(): string | undefined {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders?.length) {
    return undefined;
  }
  for (const folder of folders) {
    if (isAndroidGradleProject(folder.uri.fsPath)) {
      return folder.uri.fsPath;
    }
  }
  return undefined;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const outputChannel = vscode.window.createOutputChannel('DroidForge');
  const diagnostics = vscode.languages.createDiagnosticCollection('android-kotlin');
  const state = new StateManager();
  const adbService = new AdbService();
  const avdManager = new AvdManager();
  const gradleRunner = new GradleRunner(outputChannel, diagnostics);
  const resourceIndex = new AndroidResourceIndex();
  const symbolIndex = new ProjectSymbolIndex();

  const projectTree = new ProjectTreeDataProvider(state);
  const deviceTree = new DeviceTreeDataProvider(state);
  const doctorTree = new DoctorTreeDataProvider(state);
  const statusBar = new AndroidStatusBar(state);

  const rebuildProjectIndexes = (rootDir?: string) => {
    resourceIndex.clear();
    symbolIndex.clear();
    if (!rootDir) {
      return;
    }

    const indexedResDirs = new Set<string>();
    const addResDir = (resDir: string, moduleName?: string) => {
      const resolved = path.resolve(resDir);
      if (indexedResDirs.has(resolved) || !fs.existsSync(resolved)) {
        return;
      }
      indexedResDirs.add(resolved);
      resourceIndex.indexResDirectory(resolved, moduleName);
    };

    const indexedSrcDirs = new Set<string>();
    const addModuleSrcDirs = (moduleDir: string, moduleName?: string) => {
      const candidates = [
        path.join(moduleDir, 'src', 'main', 'kotlin'),
        path.join(moduleDir, 'src', 'main', 'java'),
        path.join(moduleDir, 'src', 'debug', 'kotlin'),
        path.join(moduleDir, 'src', 'debug', 'java'),
      ];
      for (const srcDir of candidates) {
        const resolved = path.resolve(srcDir);
        if (indexedSrcDirs.has(resolved) || !fs.existsSync(resolved)) {
          continue;
        }
        indexedSrcDirs.add(resolved);
        symbolIndex.indexSourceDirectory(resolved, moduleName);
      }
    };

    // 1. Index synced Gradle modules (includes external module dirs like ../internal/chooserx)
    if (state.projectModel?.modules.length) {
      for (const mod of state.projectModel.modules) {
        addResDir(path.join(mod.projectDir, 'src', 'main', 'res'), mod.name);
        addResDir(path.join(mod.projectDir, 'src', 'debug', 'res'), mod.name);
        addModuleSrcDirs(mod.projectDir, mod.name);
      }
    }

    // 2. Fallback scan of root & immediate subprojects so autocomplete works before Gradle sync
    addResDir(path.join(rootDir, 'src', 'main', 'res'), path.basename(rootDir));
    addModuleSrcDirs(rootDir, path.basename(rootDir));
    try {
      for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'build') {
          continue;
        }
        const subDir = path.join(rootDir, entry.name);
        addResDir(path.join(subDir, 'src', 'main', 'res'), entry.name);
        addModuleSrcDirs(subDir, entry.name);
      }
    } catch {
      // Ignore read errors
    }

    // 3. Also scan external projectDir overrides declared in settings.gradle(.kts)
    for (const settingsName of ['settings.gradle.kts', 'settings.gradle']) {
      const settingsPath = path.join(rootDir, settingsName);
      if (!fs.existsSync(settingsPath)) {
        continue;
      }
      try {
        const settingsText = fs.readFileSync(settingsPath, 'utf8');
        const dirRegex = /projectDir\s*=\s*file\(\s*['"]([^'"]+)['"]\s*\)/g;
        let match: RegExpExecArray | null;
        while ((match = dirRegex.exec(settingsText)) !== null) {
          const extDir = path.resolve(rootDir, match[1]);
          const modName = path.basename(extDir);
          addResDir(path.join(extDir, 'src', 'main', 'res'), modName);
          addModuleSrcDirs(extDir, modName);
        }
      } catch {
        // Ignore read errors
      }
    }
  };

  // Register Android XML, Kotlin R.*, Project Symbols/Imports, Go-to-Definition, Hover, and Color providers
  const xmlSelector: vscode.DocumentSelector = [{ language: 'xml', scheme: 'file' }];
  const kotlinSelector: vscode.DocumentSelector = [
    { language: 'kotlin', scheme: 'file' },
    { pattern: '**/*.{kt,kts}', scheme: 'file' },
  ];
  const jvmSourceSelector: vscode.DocumentSelector = [
    { language: 'kotlin', scheme: 'file' },
    { pattern: '**/*.{kt,kts}', scheme: 'file' },
    { language: 'java', scheme: 'file' },
  ];
  const androidLangSelector: vscode.DocumentSelector = [
    ...jvmSourceSelector,
    { language: 'xml', scheme: 'file' },
  ];

  context.subscriptions.push(
    outputChannel,
    diagnostics,
    state,
    adbService,
    statusBar,
    vscode.window.registerTreeDataProvider('androidKotlin.projectView', projectTree),
    vscode.window.registerTreeDataProvider('androidKotlin.devicesView', deviceTree),
    vscode.window.registerTreeDataProvider('androidKotlin.doctorView', doctorTree),
    vscode.languages.registerCompletionItemProvider(
      xmlSelector,
      new AndroidXmlCompletionProvider(resourceIndex),
      '@',
      '/',
      ':',
      '<',
      '"',
      "'"
    ),
    vscode.languages.registerCompletionItemProvider(
      kotlinSelector,
      new KotlinResourceCompletionProvider(resourceIndex),
      '.'
    ),
    vscode.languages.registerCompletionItemProvider(
      jvmSourceSelector,
      new ProjectSymbolCompletionProvider(symbolIndex),
      '.',
      ' '
    ),
    vscode.languages.registerDefinitionProvider(
      jvmSourceSelector,
      new ProjectSymbolDefinitionProvider(symbolIndex)
    ),
    vscode.languages.registerDefinitionProvider(
      androidLangSelector,
      new AndroidResourceDefinitionProvider(resourceIndex)
    ),
    vscode.languages.registerHoverProvider(
      androidLangSelector,
      new AndroidResourceHoverProvider(resourceIndex)
    ),
    vscode.languages.registerColorProvider(
      [
        { language: 'xml', scheme: 'file' },
        { language: 'kotlin', scheme: 'file' },
        { pattern: '**/*.{kt,kts}', scheme: 'file' },
      ],
      new AndroidColorProvider()
    )
  );

  const refreshEnvironment = async () => {
    const cfg = getConfig();
    const isKotlinLspInstalled = Boolean(vscode.extensions.getExtension(RECOMMENDED_KOTLIN_LSP_ID));
    const env = await detectAndroidEnvironment({
      configuredSdkPath: cfg.get<string>('sdkPath'),
      configuredJdkPath: cfg.get<string>('jdkPath'),
      workspaceRoot: state.projectRoot,
      isKotlinLspInstalled,
    });
    state.setEnvironment(env);

    adbService.configure({
      adbPath: env.adbPath,
      host: cfg.get<string>('adbHost', '127.0.0.1'),
      port: cfg.get<number>('adbPort', 5037),
    });
    avdManager.configure(env.emulatorPath);
    return env;
  };

  const refreshDevicesAndAvds = async () => {
    const [devices, avds] = await Promise.all([
      adbService.listDevices().catch(() => []),
      avdManager.listAvds().catch(() => []),
    ]);
    state.setDevices(devices);
    state.setAvds(avds);
  };

  const syncProject = async (silent = false) => {
    const root = state.projectRoot;
    if (!root) {
      if (!silent) {
        vscode.window.showWarningMessage('No Android Gradle project found in this workspace.');
      }
      return;
    }
    if (state.isSyncing) {
      return;
    }
    state.setSyncing(true);
    try {
      const extraArgs = getConfig().get<string[]>('extraGradleArgs', []);
      const model = await gradleRunner.syncProjectModel(root, state.environment, extraArgs);
      state.setProjectModel(model);
      rebuildProjectIndexes(root);
      if (!silent) {
        vscode.window.showInformationMessage(
          `Android project synced: ${model.modules.length} module(s) found.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      outputChannel.appendLine(`[DroidForge] Sync error: ${msg}`);
      if (!silent) {
        vscode.window.showErrorMessage(`Android Gradle Sync failed: ${msg}`);
      }
    } finally {
      state.setSyncing(false);
    }
  };

  // --- Register Commands ---

  context.subscriptions.push(
    vscode.commands.registerCommand('androidKotlin.doctor', async () => {
      const env = await refreshEnvironment();
      const report = buildDoctorReport(env);
      outputChannel.show(true);
      outputChannel.appendLine('\n=== DroidForge Environment Doctor ===');
      for (const item of report) {
        const icon = item.status === 'ok' ? '[OK]' : item.status === 'warning' ? '[WARN]' : '[ERR]';
        outputChannel.appendLine(`${icon} ${item.label}: ${item.detail}`);
      }

      const errors = report.filter((r) => r.status === 'error');
      if (errors.length > 0) {
        vscode.window.showErrorMessage(
          `Android Doctor found ${errors.length} issue(s). Check the "Environment & SDK" view or Output panel.`
        );
      } else {
        vscode.window.showInformationMessage('Android Doctor: Environment looks good!');
      }
    }),

    vscode.commands.registerCommand('androidKotlin.installKotlinLsp', async () => {
      await vscode.commands.executeCommand(
        'workbench.extensions.installExtension',
        RECOMMENDED_KOTLIN_LSP_ID
      );
      await refreshEnvironment();
    }),

    vscode.commands.registerCommand('androidKotlin.syncProject', async () => {
      await syncProject(false);
    }),

    vscode.commands.registerCommand('androidKotlin.selectModule', async () => {
      const modules = state.projectModel?.modules ?? [];
      if (modules.length === 0) {
        vscode.window.showWarningMessage('No Android modules available. Sync the project first.');
        return;
      }
      const picked = await vscode.window.showQuickPick(
        modules.map((m) => ({
          label: m.gradlePath,
          description: m.type,
          detail: m.applicationId,
          module: m,
        })),
        { placeHolder: 'Select active Android module' }
      );
      if (picked) {
        state.selectModule(picked.module.gradlePath);
      }
    }),

    vscode.commands.registerCommand('androidKotlin.selectVariant', async () => {
      const mod = state.selectedModule;
      if (!mod || mod.variants.length === 0) {
        vscode.window.showWarningMessage('No build variants available. Sync the project first.');
        return;
      }
      const picked = await vscode.window.showQuickPick(
        mod.variants.map((v) => ({
          label: v.name,
          description: v.assembleTask,
          detail: v.applicationId,
          variant: v,
        })),
        { placeHolder: `Select build variant for ${mod.gradlePath}` }
      );
      if (picked) {
        state.selectVariant(picked.variant.name);
      }
    }),

    vscode.commands.registerCommand('androidKotlin.selectDevice', async (serialArg?: string) => {
      if (typeof serialArg === 'string') {
        state.selectDevice(serialArg);
        return;
      }
      await refreshDevicesAndAvds();

      const items: Array<vscode.QuickPickItem & { serial?: string; avdName?: string }> = [];
      for (const dev of state.devices) {
        if (dev.state !== 'device') {
          continue;
        }
        items.push({
          label: `$(${dev.isEmulator ? 'vm-running' : 'device-mobile'}) ${dev.avdName || dev.model || dev.serial}`,
          description: `${dev.serial}${dev.apiLevel ? ` · API ${dev.apiLevel}` : ''}`,
          serial: dev.serial,
        });
      }
      for (const avd of state.avds) {
        items.push({
          label: `$(play) Launch AVD: ${avd.name.replace(/_/g, ' ')}`,
          description: avd.apiLevel ? `API ${avd.apiLevel}` : 'Emulator',
          avdName: avd.name,
        });
      }

      if (items.length === 0) {
        vscode.window.showWarningMessage('No connected Android devices or AVDs found.');
        return;
      }

      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select target Android device or launch an AVD',
      });
      if (!picked) {
        return;
      }
      if (picked.serial) {
        state.selectDevice(picked.serial);
      } else if (picked.avdName) {
        avdManager.launchAvd(picked.avdName);
        vscode.window.showInformationMessage(`Launching emulator "${picked.avdName}"...`);
      }
    }),

    vscode.commands.registerCommand('androidKotlin.refreshDevices', async () => {
      await refreshDevicesAndAvds();
    }),

    vscode.commands.registerCommand('androidKotlin.launchAvd', async (item?: DeviceTreeItem) => {
      const avdName = item?.avd?.name ?? (await pickAvdName(avdManager));
      if (!avdName) {
        return;
      }
      try {
        avdManager.launchAvd(avdName);
        vscode.window.showInformationMessage(`Launching emulator "${avdName}"...`);
      } catch (err) {
        vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
      }
    }),

    vscode.commands.registerCommand(
      'androidKotlin.launchAvdColdBoot',
      async (item?: DeviceTreeItem) => {
        const avdName = item?.avd?.name ?? (await pickAvdName(avdManager));
        if (!avdName) {
          return;
        }
        try {
          avdManager.launchAvd(avdName, { coldBoot: true });
          vscode.window.showInformationMessage(`Cold booting emulator "${avdName}"...`);
        } catch (err) {
          vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
        }
      }
    ),

    vscode.commands.registerCommand('androidKotlin.wipeAvd', async (item?: DeviceTreeItem) => {
      const avdName = item?.avd?.name ?? (await pickAvdName(avdManager));
      if (!avdName) {
        return;
      }
      const confirm = await vscode.window.showWarningMessage(
        `Wipe all user data on emulator "${avdName}" and launch?`,
        { modal: true },
        'Wipe & Launch'
      );
      if (confirm !== 'Wipe & Launch') {
        return;
      }
      try {
        avdManager.launchAvd(avdName, { wipeData: true });
      } catch (err) {
        vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
      }
    }),

    vscode.commands.registerCommand('androidKotlin.stopEmulator', async (item?: DeviceTreeItem) => {
      const serial = item?.device?.serial ?? state.selectedDevice?.serial;
      if (!serial || !serial.startsWith('emulator-')) {
        vscode.window.showWarningMessage('Select a running emulator to stop.');
        return;
      }
      await adbService.stopEmulator(serial);
      vscode.window.showInformationMessage(`Stopping emulator ${serial}...`);
    }),

    vscode.commands.registerCommand('androidKotlin.takeScreenshot', async (item?: DeviceTreeItem) => {
      const device = item?.device ?? state.selectedDevice;
      if (!device || device.state !== 'device') {
        vscode.window.showWarningMessage('No online Android device selected.');
        return;
      }
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const outPath = path.join(os.tmpdir(), `android-screenshot-${timestamp}.png`);
      try {
        await adbService.takeScreenshot(device.serial, outPath);
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(outPath));
      } catch (err) {
        vscode.window.showErrorMessage(
          `Screenshot failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand(
      'androidKotlin.openLogcatTerminal',
      async (item?: DeviceTreeItem) => {
        const device = item?.device ?? state.selectedDevice;
        const adbPath = state.environment?.adbPath;
        if (!adbPath) {
          vscode.window.showErrorMessage('ADB not found. Run Android Doctor.');
          return;
        }
        if (!device || device.state !== 'device') {
          vscode.window.showWarningMessage('No online Android device selected.');
          return;
        }
        const term = vscode.window.createTerminal({
          name: `Logcat (${device.avdName || device.model || device.serial})`,
          shellPath: adbPath,
          shellArgs: ['-s', device.serial, 'logcat', '-v', 'color'],
        });
        term.show();
      }
    ),

    vscode.commands.registerCommand('androidKotlin.cancelBuild', () => {
      gradleRunner.cancelActiveBuild();
    }),

    vscode.commands.registerCommand(
      'androidKotlin.runGradleTask',
      async (item?: ProjectTreeItem | string) => {
        const root = state.projectRoot;
        if (!root) {
          return;
        }
        let taskName = typeof item === 'string' ? item : item?.gradleTask;
        if (!taskName) {
          taskName = await vscode.window.showInputBox({
            prompt: 'Enter Gradle task to run (e.g. :app:assembleDebug)',
            placeHolder: ':app:assembleDebug',
          });
        }
        if (!taskName) {
          return;
        }
        const extraArgs = getConfig().get<string[]>('extraGradleArgs', []);
        state.setBuilding(true, `Running ${taskName}...`);
        try {
          await gradleRunner.runTask(root, [taskName], state.environment, extraArgs);
        } finally {
          state.setBuilding(false);
        }
      }
    ),

    vscode.commands.registerCommand('androidKotlin.build', async () => {
      const root = state.projectRoot;
      const mod = state.selectedModule;
      const variant = state.selectedVariant;
      if (!root || !mod || !variant) {
        vscode.window.showWarningMessage('Sync the Android project before building.');
        return;
      }
      const extraArgs = getConfig().get<string[]>('extraGradleArgs', []);
      state.setBuilding(true, `Building ${variant.name}...`);
      try {
        const res = await gradleRunner.runTask(
          root,
          [variant.assembleTask],
          state.environment,
          extraArgs
        );
        if (res.success) {
          vscode.window.showInformationMessage(`Built ${mod.gradlePath} (${variant.name}).`);
        } else if (!res.cancelled) {
          vscode.window.showErrorMessage(`Build failed for ${variant.assembleTask}. Check Problems/Output.`);
        }
      } finally {
        state.setBuilding(false);
      }
    }),

    vscode.commands.registerCommand('androidKotlin.buildAndRun', async () => {
      const root = state.projectRoot;
      const mod = state.selectedModule;
      const variant = state.selectedVariant;
      if (!root || !mod || !variant) {
        vscode.window.showWarningMessage('Sync the Android project before running.');
        return;
      }
      if (mod.type !== 'application') {
        vscode.window.showWarningMessage(
          `Module ${mod.gradlePath} is a library. Select an application module to run.`
        );
        return;
      }

      let device = state.selectedDevice;
      if (!device) {
        await vscode.commands.executeCommand('androidKotlin.selectDevice');
        device = state.selectedDevice;
        if (!device) {
          return;
        }
      }

      const extraArgs = getConfig().get<string[]>('extraGradleArgs', []);
      state.setBuilding(true, `Building ${variant.name}...`);
      try {
        const buildRes = await gradleRunner.runTask(
          root,
          [variant.assembleTask],
          state.environment,
          extraArgs
        );
        if (!buildRes.success) {
          if (!buildRes.cancelled) {
            vscode.window.showErrorMessage(`Build failed. See "DroidForge" output.`);
          }
          return;
        }

        const apkPath = findBuiltApk(mod, variant);
        if (!apkPath) {
          vscode.window.showErrorMessage(
            `Build succeeded, but could not locate APK under ${mod.projectDir}/build/outputs/apk.`
          );
          return;
        }

        state.setBuilding(true, 'Installing APK...');
        outputChannel.appendLine(`[DroidForge] Installing ${apkPath} on ${device.serial}...`);
        await adbService.installApk(device.serial, apkPath, (chunk) =>
          outputChannel.append(chunk)
        );

        const appId = variant.applicationId ?? mod.applicationId;
        if (appId) {
          state.setBuilding(true, 'Launching app...');
          outputChannel.appendLine(`[DroidForge] Launching ${appId}...`);
          await adbService.launchActivity(device.serial, appId, mod.launcherActivity);
          vscode.window.showInformationMessage(
            `Launched ${appId} on ${device.avdName || device.model || device.serial}.`
          );
        } else {
          vscode.window.showInformationMessage('APK installed (no applicationId detected to launch).');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        outputChannel.appendLine(`[DroidForge] Error: ${msg}`);
        vscode.window.showErrorMessage(`Build & Run failed: ${msg}`);
      } finally {
        state.setBuilding(false);
      }
    })
  );

  // --- Initialization ---

  const projectRoot = findAndroidWorkspaceRoot();
  state.setProjectRoot(projectRoot);

  const env = await refreshEnvironment();

  // Recommend JetBrains Kotlin LSP companion if not installed
  if (
    projectRoot &&
    !env.kotlinLspInstalled &&
    getConfig().get<boolean>('recommendKotlinLsp', true)
  ) {
    void vscode.window
      .showInformationMessage(
        'Install "Kotlin by JetBrains" (recommended companion) for full Kotlin code completion, navigation, and diagnostics?',
        'Install Kotlin LSP',
        "Don't Ask Again"
      )
      .then(async (choice) => {
        if (choice === 'Install Kotlin LSP') {
          await vscode.commands.executeCommand('androidKotlin.installKotlinLsp');
        } else if (choice === "Don't Ask Again") {
          await getConfig().update('recommendKotlinLsp', false, vscode.ConfigurationTarget.Global);
        }
      });
  }

  // Start real-time ADB tracking and load AVDs in the background (don't block activation)
  void refreshDevicesAndAvds().then(() => {
    adbService.startTracking((devices) => state.setDevices(devices));
  });

  // Load cached project model immediately, then sync only if no cache exists
  // (avoids competing with JetBrains Kotlin LSP for the Gradle lock on startup)
  if (projectRoot) {
    const cached = loadCachedProjectModel(projectRoot);
    if (cached) {
      state.setProjectModel(cached);
    }
    rebuildProjectIndexes(projectRoot);

    // Incrementally update Android resource index when files under res/ change
    const resWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(projectRoot, '**/src/*/res/**')
    );
    resWatcher.onDidCreate((uri) => resourceIndex.indexFile(uri.fsPath));
    resWatcher.onDidChange((uri) => resourceIndex.indexFile(uri.fsPath));
    resWatcher.onDidDelete((uri) => resourceIndex.removeFile(uri.fsPath));
    context.subscriptions.push(resWatcher);

    // Incrementally update Kotlin/Java project symbol index when source files change
    const srcWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(projectRoot, '**/src/**/*.{kt,java}')
    );
    srcWatcher.onDidCreate((uri) => symbolIndex.indexFile(uri.fsPath));
    srcWatcher.onDidChange((uri) => symbolIndex.indexFile(uri.fsPath));
    srcWatcher.onDidDelete((uri) => symbolIndex.removeFile(uri.fsPath));
    context.subscriptions.push(srcWatcher);

    if (!cached && getConfig().get<boolean>('autoSyncOnOpen', true)) {
      const syncDelay = setTimeout(() => void syncProject(true), 5000);
      context.subscriptions.push({ dispose: () => clearTimeout(syncDelay) });
    }

    // Re-sync when Gradle build files change
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(projectRoot, '**/{build.gradle,build.gradle.kts,settings.gradle,settings.gradle.kts,libs.versions.toml}')
    );
    let debounceTimer: NodeJS.Timeout | undefined;
    const scheduleSync = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        if (getConfig().get<boolean>('autoSyncOnOpen', true)) {
          void syncProject(true);
        }
      }, 2000);
    };
    watcher.onDidChange(scheduleSync);
    watcher.onDidCreate(scheduleSync);
    context.subscriptions.push(watcher);
  }

  // React to config changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (e.affectsConfiguration('androidKotlin')) {
        await refreshEnvironment();
        await refreshDevicesAndAvds();
      }
    })
  );
}

async function pickAvdName(avdManager: AvdManager): Promise<string | undefined> {
  const avds = await avdManager.listAvds();
  if (avds.length === 0) {
    vscode.window.showWarningMessage('No AVDs found.');
    return undefined;
  }
  const picked = await vscode.window.showQuickPick(
    avds.map((a) => ({
      label: a.name.replace(/_/g, ' '),
      description: [a.apiLevel ? `API ${a.apiLevel}` : '', a.abi ?? ''].filter(Boolean).join(' · '),
      avdName: a.name,
    })),
    { placeHolder: 'Select an Android Virtual Device (AVD)' }
  );
  return picked?.avdName;
}

export function deactivate(): void {
  // All disposables are cleaned up via context.subscriptions
}
