import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AndroidEnvironment, DoctorCheckItem } from './types';
import { runProcess } from './processRunner';

export const RECOMMENDED_KOTLIN_LSP_ID = 'jetbrains.kotlin-server';

export interface SdkDetectionOptions {
  configuredSdkPath?: string;
  configuredJdkPath?: string;
  workspaceRoot?: string;
  isKotlinLspInstalled?: boolean;
}

/**
 * Parses `sdk.dir` from a Gradle `local.properties` file, handling Java properties escaping.
 */
export function parseLocalPropertiesSdkDir(filePath: string): string | undefined {
  if (!fs.existsSync(filePath)) {
    return undefined;
  }
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) {
      continue;
    }
    const match = line.match(/^sdk\.dir\s*[=:]\s*(.+)$/);
    if (match) {
      // Unescape Java .properties backslashes (e.g. C\:\\Users\\me\\AppData\\Local\\Android\\Sdk)
      return match[1]
        .trim()
        .replace(/\\:/g, ':')
        .replace(/\\\\/g, '\\');
    }
  }
  return undefined;
}

function findExecutable(candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function getDefaultSdkCandidates(): Array<{ path: string; source: string }> {
  const home = os.homedir();
  const candidates: Array<{ path: string; source: string }> = [];

  if (process.env.ANDROID_HOME) {
    candidates.push({ path: process.env.ANDROID_HOME, source: 'ANDROID_HOME' });
  }
  if (process.env.ANDROID_SDK_ROOT) {
    candidates.push({ path: process.env.ANDROID_SDK_ROOT, source: 'ANDROID_SDK_ROOT' });
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push({
      path: path.join(localAppData, 'Android', 'Sdk'),
      source: 'Windows default',
    });
  } else if (process.platform === 'darwin') {
    candidates.push({
      path: path.join(home, 'Library', 'Android', 'sdk'),
      source: 'macOS default',
    });
  } else {
    candidates.push({
      path: path.join(home, 'Android', 'Sdk'),
      source: 'Linux default',
    });
  }

  return candidates;
}

function getDefaultJdkCandidates(): Array<{ path: string; source: string }> {
  const candidates: Array<{ path: string; source: string }> = [];
  if (process.env.JAVA_HOME) {
    candidates.push({ path: process.env.JAVA_HOME, source: 'JAVA_HOME' });
  }

  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    candidates.push(
      { path: path.join(programFiles, 'Android', 'Android Studio', 'jbr'), source: 'Android Studio JBR' },
      { path: path.join(programFiles, 'Android', 'Android Studio', 'jre'), source: 'Android Studio JRE' }
    );
  } else if (process.platform === 'darwin') {
    candidates.push({
      path: '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
      source: 'Android Studio JBR',
    });
  } else {
    candidates.push(
      { path: '/opt/android-studio/jbr', source: 'Android Studio JBR' },
      { path: '/usr/lib/jvm/default-java', source: 'System JVM' }
    );
  }

  return candidates;
}

function findCmdlineTool(sdkPath: string, toolBaseName: string): string | undefined {
  const ext = process.platform === 'win32' ? '.bat' : '';
  const exeName = `${toolBaseName}${ext}`;
  const cmdlineToolsDir = path.join(sdkPath, 'cmdline-tools');

  const candidates: string[] = [
    path.join(cmdlineToolsDir, 'latest', 'bin', exeName),
  ];

  if (fs.existsSync(cmdlineToolsDir)) {
    try {
      const entries = fs.readdirSync(cmdlineToolsDir).sort().reverse();
      for (const entry of entries) {
        if (entry !== 'latest') {
          candidates.push(path.join(cmdlineToolsDir, entry, 'bin', exeName));
        }
      }
    } catch {
      // ignore read errors
    }
  }

  // Legacy location
  candidates.push(path.join(sdkPath, 'tools', 'bin', exeName));
  return findExecutable(candidates);
}

async function probeJavaVersion(javaExe: string): Promise<string | undefined> {
  try {
    const result = await runProcess(javaExe, ['-version'], { timeoutMs: 5000 });
    const combined = `${result.stderr}\n${result.stdout}`;
    const match = combined.match(/version\s+"([^"]+)"/);
    return match ? match[1] : undefined;
  } catch {
    return undefined;
  }
}

export async function detectAndroidEnvironment(
  options: SdkDetectionOptions = {}
): Promise<AndroidEnvironment> {
  const isWin = process.platform === 'win32';
  const exeExt = isWin ? '.exe' : '';

  // 1. Android SDK
  let sdkPath: string | undefined;
  let sdkSource: string | undefined;

  const sdkCandidates: Array<{ path: string; source: string }> = [];
  if (options.configuredSdkPath?.trim()) {
    sdkCandidates.push({ path: options.configuredSdkPath.trim(), source: 'VS Code setting' });
  }
  if (options.workspaceRoot) {
    const localPropsSdk = parseLocalPropertiesSdkDir(
      path.join(options.workspaceRoot, 'local.properties')
    );
    if (localPropsSdk) {
      sdkCandidates.push({ path: localPropsSdk, source: 'local.properties' });
    }
  }
  sdkCandidates.push(...getDefaultSdkCandidates());

  for (const candidate of sdkCandidates) {
    if (candidate.path && fs.existsSync(candidate.path)) {
      sdkPath = path.resolve(candidate.path);
      sdkSource = candidate.source;
      break;
    }
  }

  // 2. SDK binaries
  const adbPath = sdkPath
    ? findExecutable([path.join(sdkPath, 'platform-tools', `adb${exeExt}`)])
    : undefined;

  const emulatorPath = sdkPath
    ? findExecutable([
        path.join(sdkPath, 'emulator', `emulator${exeExt}`),
        path.join(sdkPath, 'tools', `emulator${exeExt}`),
      ])
    : undefined;

  const avdManagerPath = sdkPath ? findCmdlineTool(sdkPath, 'avdmanager') : undefined;
  const sdkManagerPath = sdkPath ? findCmdlineTool(sdkPath, 'sdkmanager') : undefined;

  // 3. JDK
  let jdkPath: string | undefined;
  let jdkSource: string | undefined;
  let jdkVersion: string | undefined;

  const jdkCandidates: Array<{ path: string; source: string }> = [];
  if (options.configuredJdkPath?.trim()) {
    jdkCandidates.push({ path: options.configuredJdkPath.trim(), source: 'VS Code setting' });
  }
  jdkCandidates.push(...getDefaultJdkCandidates());

  for (const candidate of jdkCandidates) {
    const javaBin = path.join(candidate.path, 'bin', `java${exeExt}`);
    if (fs.existsSync(javaBin)) {
      jdkPath = path.resolve(candidate.path);
      jdkSource = candidate.source;
      jdkVersion = await probeJavaVersion(javaBin);
      break;
    }
  }

  // Fallback: check java on PATH
  if (!jdkVersion) {
    const pathVersion = await probeJavaVersion(`java${exeExt}`);
    if (pathVersion) {
      jdkVersion = pathVersion;
      jdkSource = 'PATH';
    }
  }

  return {
    sdkPath,
    sdkSource,
    jdkPath,
    jdkVersion,
    jdkSource,
    adbPath,
    emulatorPath,
    avdManagerPath,
    sdkManagerPath,
    kotlinLspInstalled: Boolean(options.isKotlinLspInstalled),
    kotlinLspExtensionId: RECOMMENDED_KOTLIN_LSP_ID,
  };
}

export function buildDoctorReport(env: AndroidEnvironment): DoctorCheckItem[] {
  const items: DoctorCheckItem[] = [];

  items.push(
    env.sdkPath
      ? {
          id: 'sdk',
          label: 'Android SDK',
          status: 'ok',
          detail: `${env.sdkPath} (${env.sdkSource})`,
        }
      : {
          id: 'sdk',
          label: 'Android SDK',
          status: 'error',
          detail: 'Not found. Set ANDROID_HOME or androidKotlin.sdkPath.',
          actionTitle: 'Configure SDK Path',
          actionCommand: 'workbench.action.openSettings',
        }
  );

  items.push(
    env.jdkVersion
      ? {
          id: 'jdk',
          label: 'JDK',
          status: 'ok',
          detail: `Java ${env.jdkVersion}${env.jdkPath ? ` — ${env.jdkPath}` : ''} (${env.jdkSource})`,
        }
      : {
          id: 'jdk',
          label: 'JDK',
          status: 'error',
          detail: 'Not found. Install JDK 17+ and set JAVA_HOME or androidKotlin.jdkPath.',
          actionTitle: 'Configure JDK Path',
          actionCommand: 'workbench.action.openSettings',
        }
  );

  items.push(
    env.adbPath
      ? {
          id: 'adb',
          label: 'ADB (platform-tools)',
          status: 'ok',
          detail: env.adbPath,
        }
      : {
          id: 'adb',
          label: 'ADB (platform-tools)',
          status: 'error',
          detail: 'adb binary not found under SDK platform-tools.',
        }
  );

  items.push(
    env.emulatorPath
      ? {
          id: 'emulator',
          label: 'Android Emulator',
          status: 'ok',
          detail: env.emulatorPath,
        }
      : {
          id: 'emulator',
          label: 'Android Emulator',
          status: 'warning',
          detail: 'Emulator binary not found (optional if using physical devices).',
        }
  );

  items.push(
    env.kotlinLspInstalled
      ? {
          id: 'kotlin-lsp',
          label: 'Kotlin LSP (JetBrains)',
          status: 'ok',
          detail: `Installed (${env.kotlinLspExtensionId})`,
        }
      : {
          id: 'kotlin-lsp',
          label: 'Kotlin LSP (JetBrains)',
          status: 'warning',
          detail: `Recommended companion (${env.kotlinLspExtensionId}) is not installed.`,
          actionTitle: 'Install Kotlin LSP',
          actionCommand: 'androidKotlin.installKotlinLsp',
        }
  );

  return items;
}
