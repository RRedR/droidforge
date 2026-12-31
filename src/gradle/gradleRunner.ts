import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  AndroidEnvironment,
  AndroidModule,
  AndroidProjectModel,
  AndroidVariant,
} from '../core/types';
import { runProcess } from '../core/processRunner';
import { findGradleWrapper } from '../core/workspaceDetector';
import {
  EXPORT_TASK_NAME,
  parseGradleModelOutput,
  saveCachedProjectModel,
  writeTempInitScript,
} from './initScript';
import { parseBuildProblems } from './problemMatcher';

interface OutputMetadataJson {
  variantName?: string;
  elements?: Array<{
    outputFile?: string;
  }>;
}

/**
 * Locates the built APK for a module + variant by reading AGP's `output-metadata.json`
 * (and falling back to scanning `build/outputs/apk`).
 */
export function findBuiltApk(module: AndroidModule, variant: AndroidVariant): string | undefined {
  const apkRoot = path.join(module.projectDir, 'build', 'outputs', 'apk');
  if (!fs.existsSync(apkRoot)) {
    return undefined;
  }

  // Build candidate output directories (e.g. build/outputs/apk/debug or build/outputs/apk/free/debug)
  const candidates: string[] = [];
  if (variant.flavors.length > 0) {
    const flavorDir = variant.flavors.join('');
    candidates.push(path.join(apkRoot, flavorDir, variant.buildType));
    candidates.push(path.join(apkRoot, ...variant.flavors, variant.buildType));
  }
  candidates.push(path.join(apkRoot, variant.buildType));
  candidates.push(path.join(apkRoot, variant.name));

  for (const dir of candidates) {
    const metaPath = path.join(dir, 'output-metadata.json');
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as OutputMetadataJson;
        const outputFile = meta.elements?.[0]?.outputFile;
        if (outputFile) {
          const fullPath = path.join(dir, outputFile);
          if (fs.existsSync(fullPath)) {
            return fullPath;
          }
        }
      } catch {
        // fallback below
      }
    }
  }

  // Fallback: walk apkRoot and pick the most recently modified .apk matching the variant or buildType
  const apks: Array<{ filePath: string; mtimeMs: number }> = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.apk')) {
        const stat = fs.statSync(full);
        apks.push({ filePath: full, mtimeMs: stat.mtimeMs });
      }
    }
  };
  walk(apkRoot);

  if (apks.length === 0) {
    return undefined;
  }
  apks.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const exact = apks.find((a) =>
    a.filePath.toLowerCase().includes(variant.buildType.toLowerCase())
  );
  return (exact ?? apks[0]).filePath;
}

export class GradleRunner {
  private activeAbortController?: AbortController;

  constructor(
    private readonly outputChannel: vscode.OutputChannel,
    private readonly diagnostics: vscode.DiagnosticCollection
  ) {}

  public get isRunning(): boolean {
    return Boolean(this.activeAbortController);
  }

  public cancelActiveBuild(): void {
    if (this.activeAbortController) {
      this.outputChannel.appendLine('\n[DroidForge] Cancelling active Gradle build...');
      this.activeAbortController.abort();
      this.activeAbortController = undefined;
    }
  }

  private buildEnv(env?: AndroidEnvironment): NodeJS.ProcessEnv {
    const extra: NodeJS.ProcessEnv = {};
    if (env?.sdkPath) {
      extra.ANDROID_HOME = env.sdkPath;
      extra.ANDROID_SDK_ROOT = env.sdkPath;
    }
    if (env?.jdkPath) {
      extra.JAVA_HOME = env.jdkPath;
    }
    return extra;
  }

  private publishDiagnostics(combinedOutput: string): void {
    this.diagnostics.clear();
    const problems = parseBuildProblems(combinedOutput);
    const byFile = new Map<string, vscode.Diagnostic[]>();

    for (const p of problems) {
      const lineIdx = Math.max(0, p.line - 1);
      const colIdx = Math.max(0, p.column - 1);
      const range = new vscode.Range(lineIdx, colIdx, lineIdx, colIdx + 1);
      const severity =
        p.severity === 'error'
          ? vscode.DiagnosticSeverity.Error
          : p.severity === 'warning'
            ? vscode.DiagnosticSeverity.Warning
            : vscode.DiagnosticSeverity.Information;
      const diag = new vscode.Diagnostic(range, p.message, severity);
      diag.source = p.source;

      const list = byFile.get(p.filePath) ?? [];
      list.push(diag);
      byFile.set(p.filePath, list);
    }

    for (const [filePath, diags] of byFile.entries()) {
      this.diagnostics.set(vscode.Uri.file(filePath), diags);
    }
  }

  public async syncProjectModel(
    rootDir: string,
    env?: AndroidEnvironment,
    extraGradleArgs: string[] = []
  ): Promise<AndroidProjectModel> {
    const wrapper = findGradleWrapper(rootDir);
    if (!wrapper) {
      throw new Error(`Gradle wrapper (gradlew) not found in ${rootDir}`);
    }

    const initScriptPath = writeTempInitScript();
    const args = [
      '--init-script',
      initScriptPath,
      EXPORT_TASK_NAME,
      '--no-configuration-cache',
      '--console=plain',
      ...extraGradleArgs,
    ];

    this.outputChannel.appendLine(`[DroidForge] Syncing Gradle project model...`);
    this.outputChannel.appendLine(`[DroidForge] Command: ${wrapper} ${args.join(' ')}`);
    const result = await runProcess(wrapper, args, {
      cwd: rootDir,
      env: this.buildEnv(env),
      onStdout: (chunk) => {
        // Avoid dumping the raw JSON payload into the user's output channel
        if (!chunk.includes('ANDROID_KOTLIN_MODEL_')) {
          this.outputChannel.append(chunk);
        }
      },
      onStderr: (chunk) => this.outputChannel.append(chunk),
    });

    if (result.exitCode !== 0) {
      const combined = `${result.stdout}\n${result.stderr}`;
      this.publishDiagnostics(combined);
      this.outputChannel.show(true);

      const majorMatch = combined.match(/Unsupported class file major version (\d+)/);
      if (majorMatch) {
        const classVersion = parseInt(majorMatch[1], 10);
        const javaVersion = classVersion - 44;
        const gradleHint = env?.gradleVersion ? `Gradle ${env.gradleVersion}` : 'This project\'s Gradle version';
        throw new Error(
          `${gradleHint} does not support Java ${javaVersion} (class version ${classVersion}). Install JDK 17 or configure "androidKotlin.jdkPath" in VS Code settings.`
        );
      }

      throw new Error(`Gradle sync failed with exit code ${result.exitCode}. See "DroidForge" output.`);
    }

    const model = parseGradleModelOutput(result.stdout, rootDir, wrapper);
    saveCachedProjectModel(model);
    this.outputChannel.appendLine(
      `[DroidForge] Synced ${model.modules.length} Android module(s).`
    );
    return model;
  }

  public async runTask(
    rootDir: string,
    tasks: string[],
    env?: AndroidEnvironment,
    extraGradleArgs: string[] = []
  ): Promise<{ success: boolean; cancelled: boolean }> {
    const wrapper = findGradleWrapper(rootDir);
    if (!wrapper) {
      throw new Error(`Gradle wrapper (gradlew) not found in ${rootDir}`);
    }

    if (this.activeAbortController) {
      throw new Error('A Gradle build is already running. Cancel it first.');
    }

    const controller = new AbortController();
    this.activeAbortController = controller;
    this.diagnostics.clear();

    const args = [...tasks, '--console=plain', ...extraGradleArgs];
    this.outputChannel.show(true);
    this.outputChannel.appendLine(`\n[DroidForge] Running: gradlew ${args.join(' ')}`);

    try {
      const result = await runProcess(wrapper, args, {
        cwd: rootDir,
        env: this.buildEnv(env),
        signal: controller.signal,
        onStdout: (chunk) => this.outputChannel.append(chunk),
        onStderr: (chunk) => this.outputChannel.append(chunk),
      });

      this.publishDiagnostics(`${result.stdout}\n${result.stderr}`);

      if (result.cancelled) {
        this.outputChannel.appendLine('[DroidForge] Build cancelled.');
        return { success: false, cancelled: true };
      }

      if (result.exitCode !== 0) {
        this.outputChannel.appendLine(
          `[DroidForge] Build failed (exit code ${result.exitCode}).`
        );
        return { success: false, cancelled: false };
      }

      this.outputChannel.appendLine('[DroidForge] Build succeeded.');
      return { success: true, cancelled: false };
    } finally {
      this.activeAbortController = undefined;
    }
  }
}
