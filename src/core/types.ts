export interface AndroidEnvironment {
  sdkPath?: string;
  sdkSource?: string;
  jdkPath?: string;
  jdkVersion?: string;
  jdkMajorVersion?: number;
  jdkSource?: string;
  gradleVersion?: string;
  jdkCompatibilityWarning?: string;
  adbPath?: string;
  emulatorPath?: string;
  avdManagerPath?: string;
  sdkManagerPath?: string;
  kotlinLspInstalled: boolean;
  kotlinLspExtensionId: string;
}

export interface DoctorCheckItem {
  id: string;
  label: string;
  status: 'ok' | 'warning' | 'error';
  detail: string;
  actionTitle?: string;
  actionCommand?: string;
}

export interface AndroidVariant {
  name: string;           // e.g., "debug", "freeDebug", "release"
  buildType: string;      // e.g., "debug", "release"
  flavors: string[];      // e.g., ["free"]
  applicationId?: string;
  assembleTask: string;   // e.g., ":app:assembleDebug"
  installTask?: string;   // e.g., ":app:installDebug"
}

export interface AndroidModule {
  name: string;           // e.g., "app"
  gradlePath: string;     // e.g., ":app"
  projectDir: string;     // absolute path
  type: 'application' | 'library';
  namespace?: string;
  applicationId?: string;
  minSdk?: number;
  targetSdk?: number;
  compileSdk?: number;
  launcherActivity?: string;
  variants: AndroidVariant[];
}

export interface AndroidProjectModel {
  rootDir: string;
  gradleWrapperPath: string;
  syncedAt: number;
  modules: AndroidModule[];
}

export type AdbDeviceState =
  | 'device'
  | 'offline'
  | 'unauthorized'
  | 'bootloader'
  | 'recovery'
  | 'unknown';

export interface AdbDevice {
  serial: string;
  state: AdbDeviceState;
  product?: string;
  model?: string;
  device?: string;
  transportId?: string;
  apiLevel?: number;
  androidVersion?: string;
  abi?: string;
  isEmulator: boolean;
  avdName?: string;
}

export interface AvdInfo {
  name: string;
  target?: string;
  apiLevel?: number;
  abi?: string;
  deviceName?: string;
}

export interface BuildProblem {
  filePath: string;
  line: number;       // 1-indexed
  column: number;     // 1-indexed
  severity: 'error' | 'warning' | 'info';
  message: string;
  source: 'kotlinc' | 'javac' | 'aapt2' | 'gradle';
}
