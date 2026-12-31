import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AndroidModule, AndroidProjectModel, AndroidVariant } from '../core/types';
import { readModuleManifest } from './manifestParser';

export const MODEL_START_MARKER = '<<<ANDROID_KOTLIN_MODEL_START>>>';
export const MODEL_END_MARKER = '<<<ANDROID_KOTLIN_MODEL_END>>>';
export const EXPORT_TASK_NAME = 'androidKotlinExportModel';

/**
 * Lightweight, read-only Gradle init script that inspects Android Gradle Plugin
 * modules (AGP 7.x / 8.x / 9.x) and emits a JSON model without modifying the repo.
 */
export const GRADLE_INIT_SCRIPT = `
import groovy.json.JsonOutput

gradle.projectsEvaluated {
    rootProject.tasks.register("${EXPORT_TASK_NAME}") {
        doLast {
            def modules = []
            rootProject.allprojects.each { proj ->
                def isApp = proj.plugins.hasPlugin("com.android.application")
                def isLib = proj.plugins.hasPlugin("com.android.library")
                if (!isApp && !isLib) return

                def androidExt = proj.extensions.findByName("android")
                if (androidExt == null) return

                def safeGet = { obj, prop ->
                    try {
                        return obj?.hasProperty(prop) ? obj."$prop" : null
                    } catch (Throwable ignored) {
                        return null
                    }
                }

                def defaultConfig = safeGet(androidExt, "defaultConfig")
                def namespace = safeGet(androidExt, "namespace")?.toString()
                def appId = safeGet(defaultConfig, "applicationId")?.toString() ?: namespace

                def extractSdk = { val ->
                    if (val == null) return null
                    if (val instanceof Number) return val.intValue()
                    def apiLevel = safeGet(val, "apiLevel")
                    if (apiLevel instanceof Number) return apiLevel.intValue()
                    def str = val.toString()
                    def m = (str =~ /(\\d+)/)
                    return m.find() ? Integer.parseInt(m.group(1)) : null
                }

                def minSdk = extractSdk(safeGet(defaultConfig, "minSdk") ?: safeGet(defaultConfig, "minSdkVersion"))
                def targetSdk = extractSdk(safeGet(defaultConfig, "targetSdk") ?: safeGet(defaultConfig, "targetSdkVersion"))
                def compileSdk = extractSdk(safeGet(androidExt, "compileSdk") ?: safeGet(androidExt, "compileSdkVersion"))

                def variants = []
                def rawVariants = isApp ? safeGet(androidExt, "applicationVariants") : safeGet(androidExt, "libraryVariants")
                if (rawVariants != null) {
                    rawVariants.each { v ->
                        def vName = v.name.toString()
                        def capName = vName.capitalize()
                        def bType = safeGet(v, "buildType")?.name?.toString() ?: "debug"
                        def flavors = []
                        def rawFlavors = safeGet(v, "productFlavors")
                        if (rawFlavors != null) {
                            rawFlavors.each { f -> flavors.add(f.name.toString()) }
                        }
                        def vAppId = safeGet(v, "applicationId")?.toString() ?: appId
                        def prefix = proj.path == ":" ? "" : proj.path
                        variants.add([
                            name: vName,
                            buildType: bType,
                            flavors: flavors,
                            applicationId: vAppId,
                            assembleTask: "\${prefix}:assemble\${capName}",
                            installTask: isApp ? "\${prefix}:install\${capName}" : null
                        ])
                    }
                }

                // Fallback if variants collection wasn't populated (e.g. newer AGP lazy DSL)
                if (variants.isEmpty()) {
                    def buildTypes = []
                    def rawBuildTypes = safeGet(androidExt, "buildTypes")
                    if (rawBuildTypes != null) {
                        rawBuildTypes.each { bt -> buildTypes.add(bt.name.toString()) }
                    }
                    if (buildTypes.isEmpty()) {
                        buildTypes = ["debug", "release"]
                    }
                    def prefix = proj.path == ":" ? "" : proj.path
                    buildTypes.each { bt ->
                        def capName = bt.capitalize()
                        variants.add([
                            name: bt,
                            buildType: bt,
                            flavors: [],
                            applicationId: appId,
                            assembleTask: "\${prefix}:assemble\${capName}",
                            installTask: isApp ? "\${prefix}:install\${capName}" : null
                        ])
                    }
                }

                modules.add([
                    name: proj.name.toString(),
                    gradlePath: proj.path.toString(),
                    projectDir: proj.projectDir.absolutePath,
                    type: isApp ? "application" : "library",
                    namespace: namespace,
                    applicationId: appId,
                    minSdk: minSdk,
                    targetSdk: targetSdk,
                    compileSdk: compileSdk,
                    variants: variants
                ])
            }

            println("${MODEL_START_MARKER}")
            println(JsonOutput.toJson([modules: modules]))
            println("${MODEL_END_MARKER}")
        }
    }
}
`;

export function writeTempInitScript(): string {
  const scriptPath = path.join(os.tmpdir(), 'android-kotlin-vscode-init.gradle');
  fs.writeFileSync(scriptPath, GRADLE_INIT_SCRIPT, 'utf8');
  return scriptPath;
}

interface RawModelPayload {
  modules: Array<{
    name: string;
    gradlePath: string;
    projectDir: string;
    type: 'application' | 'library';
    namespace?: string | null;
    applicationId?: string | null;
    minSdk?: number | null;
    targetSdk?: number | null;
    compileSdk?: number | null;
    variants: Array<{
      name: string;
      buildType: string;
      flavors: string[];
      applicationId?: string | null;
      assembleTask: string;
      installTask?: string | null;
    }>;
  }>;
}

export function parseGradleModelOutput(
  stdout: string,
  rootDir: string,
  gradleWrapperPath: string
): AndroidProjectModel {
  const startIdx = stdout.indexOf(MODEL_START_MARKER);
  const endIdx = stdout.indexOf(MODEL_END_MARKER);

  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new Error('Could not find Android model markers in Gradle output.');
  }

  const jsonText = stdout.slice(startIdx + MODEL_START_MARKER.length, endIdx).trim();
  const parsed = JSON.parse(jsonText) as RawModelPayload;

  const modules: AndroidModule[] = (parsed.modules || []).map((m) => {
    const manifest = readModuleManifest(m.projectDir);
    const variants: AndroidVariant[] = (m.variants || []).map((v) => ({
      name: v.name,
      buildType: v.buildType,
      flavors: v.flavors || [],
      applicationId: v.applicationId ?? m.applicationId ?? manifest.packageName ?? undefined,
      assembleTask: v.assembleTask,
      installTask: v.installTask ?? undefined,
    }));

    return {
      name: m.name,
      gradlePath: m.gradlePath,
      projectDir: m.projectDir,
      type: m.type,
      namespace: m.namespace ?? manifest.packageName ?? undefined,
      applicationId: m.applicationId ?? m.namespace ?? manifest.packageName ?? undefined,
      minSdk: m.minSdk ?? undefined,
      targetSdk: m.targetSdk ?? undefined,
      compileSdk: m.compileSdk ?? undefined,
      launcherActivity: manifest.launcherActivity,
      variants,
    };
  });

  return {
    rootDir,
    gradleWrapperPath,
    syncedAt: Date.now(),
    modules,
  };
}

export function getCacheFilePath(rootDir: string): string {
  return path.join(rootDir, '.vscode', '.android-kotlin-cache.json');
}

export function loadCachedProjectModel(rootDir: string): AndroidProjectModel | undefined {
  const cachePath = getCacheFilePath(rootDir);
  if (!fs.existsSync(cachePath)) {
    return undefined;
  }
  try {
    const raw = fs.readFileSync(cachePath, 'utf8');
    const parsed = JSON.parse(raw) as AndroidProjectModel;
    if (parsed && parsed.rootDir === rootDir && Array.isArray(parsed.modules)) {
      return parsed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function saveCachedProjectModel(model: AndroidProjectModel): void {
  try {
    const cachePath = getCacheFilePath(model.rootDir);
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify(model, null, 2), 'utf8');
  } catch {
    // Non-fatal if workspace is read-only
  }
}
