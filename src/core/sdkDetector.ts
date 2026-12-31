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

export function parseJavaMajorVersion(versionStr?: string): number | undefined {
  if (!versionStr) {
    return undefined;
  }
  const legacyMatch = versionStr.match(/^1\.(\d+)/);
  if (legacyMatch) {
    return parseInt(legacyMatch[1], 10);
  }
  const modernMatch = versionStr.match(/^(\d+)/);
  return modernMatch ? parseInt(modernMatch[1], 10) : undefined;
}

/**
 * Reads the Gradle version from `gradle/wrapper/gradle-wrapper.properties`.
 */
export function parseGradleWrapperVersion(workspaceRoot: string): string | undefined {
  const propsPath = path.join(workspaceRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties');
  if (!fs.existsSync(propsPath)) {
    return undefined;
  }
  try {
    const content = fs.readFileSync(propsPath, 'utf8');
    const match = content.match(/gradle-(\d+\.\d+(?:\.\d+)?)/);
    return match?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Returns the maximum Java major version officially supported by a given Gradle version.
 * Reference: https://docs.gradle.org/current/userguide/compatibility.html
 */
export function getMaxSupportedJavaMajor(gradleVersion: string): number {
  const parts = gradleVersion.split('.').map((n) => parseInt(n, 10));
  const major = parts[0] || 0;
  const minor = parts[1] || 0;

  if (major < 7) {
    return 15;
  }
  if (major === 7) {
    if (minor <= 2) return 16;
    if (minor <= 5) return 17;
    return 19;
  }
  if (major === 8) {
    if (minor <= 4) return 20;
    if (minor <= 9) return 21;
    if (minor <= 13) return 23;
    return 24;
  }
  // Gradle 9+
  return 25;
}

function getDefaultJdkCandidates(): Array<{ path: string; source: string }> {
  const candidates: Array<{ path: string; source: string }> = [];
  const home = os.homedir();

  if (process.env.JAVA_HOME) {
    candidates.push({ path: process.env.JAVA_HOME, source: 'JAVA_HOME' });
  }

  const scanSubdirs = (parentDir: string, sourceLabel: string) => {
    if (!fs.existsSync(parentDir)) {
      return;
    }
    try {
      for (const entry of fs.readdirSync(parentDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          candidates.push({
            path: path.join(parentDir, entry.name),
            source: sourceLabel,
          });
        }
      }
    } catch {
      // ignore permission/read errors
    }
  };

  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    candidates.push(
      { path: path.join(programFiles, 'Android', 'Android Studio', 'jbr'), source: 'Android Studio JBR' },
      { path: path.join(programFiles, 'Android', 'Android Studio', 'jre'), source: 'Android Studio JRE' }
    );
    scanSubdirs(path.join(home, '.jdks'), 'IntelliJ/Android Studio JDKs');
    scanSubdirs(path.join(programFiles, 'Java'), 'Program Files\\Java');
    scanSubdirs(path.join(programFiles, 'Eclipse Adoptium'), 'Eclipse Adoptium');
    scanSubdirs(path.join(programFiles, 'Microsoft'), 'Microsoft OpenJDK');
    scanSubdirs(path.join(programFiles, 'Zulu'), 'Azul Zulu');
    scanSubdirs(path.join(programFiles, 'Amazon Corretto'), 'Amazon Corretto');
    scanSubdirs(path.join(programFiles, 'BellSoft'), 'BellSoft Liberica');
  } else if (process.platform === 'darwin') {
    candidates.push({
      path: '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
      source: 'Android Studio JBR',
    });
    scanSubdirs(path.join(home, '.jdks'), 'User JDKs');
    const jvmDir = '/Library/Java/JavaVirtualMachines';
    if (fs.existsSync(jvmDir)) {
      try {
        for (const entry of fs.readdirSync(jvmDir, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            candidates.push({
              path: path.join(jvmDir, entry.name, 'Contents', 'Home'),
              source: 'macOS JVM',
            });
          }
        }
      } catch {
        // ignore
      }
    }
  } else {
    candidates.push(
      { path: '/opt/android-studio/jbr', source: 'Android Studio JBR' },
      { path: '/usr/lib/jvm/default-java', source: 'System JVM' }
    );
    scanSubdirs(path.join(home, '.jdks'), 'User JDKs');
    scanSubdirs('/usr/lib/jvm', 'System JVM');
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

  // 3. JDK (Gradle-version aware)
  const gradleVersion = options.workspaceRoot
    ? parseGradleWrapperVersion(options.workspaceRoot)
    : undefined;
  const maxSupportedJava = gradleVersion ? getMaxSupportedJavaMajor(gradleVersion) : undefined;

  let jdkPath: string | undefined;
  let jdkSource: string | undefined;
  let jdkVersion: string | undefined;
  let jdkMajorVersion: number | undefined;
  let jdkCompatibilityWarning: string | undefined;

  const discoveredJdks: Array<{
    path: string;
    source: string;
    version?: string;
    major?: number;
  }> = [];

  if (options.configuredJdkPath?.trim()) {
    const configuredPath = path.resolve(options.configuredJdkPath.trim());
    const javaBin = path.join(configuredPath, 'bin', `java${exeExt}`);
    if (fs.existsSync(javaBin)) {
      const version = await probeJavaVersion(javaBin);
      discoveredJdks.push({
        path: configuredPath,
        source: 'VS Code setting',
        version,
        major: parseJavaMajorVersion(version),
      });
    }
  } else {
    const seenPaths = new Set<string>();
    const validCandidates: Array<{ resolved: string; javaBin: string; source: string }> = [];
    for (const candidate of getDefaultJdkCandidates()) {
      const resolved = path.resolve(candidate.path);
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seenPaths.has(key)) {
        continue;
      }
      seenPaths.add(key);

      const javaBin = path.join(resolved, 'bin', `java${exeExt}`);
      if (fs.existsSync(javaBin)) {
        validCandidates.push({ resolved, javaBin, source: candidate.source });
      }
    }

    const probed = await Promise.all(
      validCandidates.map(async (c) => {
        const version = await probeJavaVersion(c.javaBin);
        return {
          path: c.resolved,
          source: c.source,
          version,
          major: parseJavaMajorVersion(version),
        };
      })
    );
    discoveredJdks.push(...probed);
  }

  if (discoveredJdks.length > 0) {
    let chosen = discoveredJdks[0];

    // If the default JDK is newer than what the project's Gradle version supports,
    // automatically pick the highest compatible installed JDK instead!
    if (
      !options.configuredJdkPath?.trim() &&
      maxSupportedJava !== undefined &&
      chosen.major !== undefined &&
      chosen.major > maxSupportedJava
    ) {
      const compatible = discoveredJdks
        .filter((j) => j.major !== undefined && j.major >= 11 && j.major <= maxSupportedJava)
        .sort((a, b) => (b.major ?? 0) - (a.major ?? 0));

      if (compatible.length > 0) {
        chosen = compatible[0];
      }
    }

    jdkPath = chosen.path;
    jdkSource = chosen.source;
    jdkVersion = chosen.version;
    jdkMajorVersion = chosen.major;
  }

  // Fallback: check java on PATH
  if (!jdkVersion) {
    const pathVersion = await probeJavaVersion(`java${exeExt}`);
    if (pathVersion) {
      jdkVersion = pathVersion;
      jdkMajorVersion = parseJavaMajorVersion(pathVersion);
      jdkSource = 'PATH';
    }
  }

  if (
    gradleVersion &&
    maxSupportedJava !== undefined &&
    jdkMajorVersion !== undefined &&
    jdkMajorVersion > maxSupportedJava
  ) {
    jdkCompatibilityWarning = `Java ${jdkMajorVersion} is too new for Gradle ${gradleVersion} (max Java ${maxSupportedJava}). Install JDK 17 or set androidKotlin.jdkPath.`;
  }

  return {
    sdkPath,
    sdkSource,
    jdkPath,
    jdkVersion,
    jdkMajorVersion,
    jdkSource,
    gradleVersion,
    jdkCompatibilityWarning,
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
          status: env.jdkCompatibilityWarning ? 'error' : 'ok',
          detail: env.jdkCompatibilityWarning
            ? env.jdkCompatibilityWarning
            : `Java ${env.jdkVersion}${env.jdkPath ? ` — ${env.jdkPath}` : ''} (${env.jdkSource})`,
          actionTitle: env.jdkCompatibilityWarning ? 'Configure JDK Path' : undefined,
          actionCommand: env.jdkCompatibilityWarning ? 'workbench.action.openSettings' : undefined,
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
