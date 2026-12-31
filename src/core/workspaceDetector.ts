import * as fs from 'fs';
import * as path from 'path';

const AGP_MARKERS = [
  'com.android.application',
  'com.android.library',
  'com.android.tools.build:gradle',
  'com.android.dynamic-feature',
];

function fileContainsAgpMarker(filePath: string): boolean {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return AGP_MARKERS.some((marker) => content.includes(marker));
  } catch {
    return false;
  }
}

/**
 * Checks whether a folder looks like an Android Gradle project root.
 */
export function isAndroidGradleProject(rootDir: string): boolean {
  const hasSettings =
    fs.existsSync(path.join(rootDir, 'settings.gradle.kts')) ||
    fs.existsSync(path.join(rootDir, 'settings.gradle'));

  if (!hasSettings) {
    return false;
  }

  // Check root build scripts and version catalog
  const filesToCheck = [
    path.join(rootDir, 'build.gradle.kts'),
    path.join(rootDir, 'build.gradle'),
    path.join(rootDir, 'gradle', 'libs.versions.toml'),
    path.join(rootDir, 'app', 'build.gradle.kts'),
    path.join(rootDir, 'app', 'build.gradle'),
  ];

  if (filesToCheck.some(fileContainsAgpMarker)) {
    return true;
  }

  // Check immediate subdirectories for non-"app" Android modules
  try {
    for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'build') {
        continue;
      }
      const subDir = path.join(rootDir, entry.name);
      if (
        fileContainsAgpMarker(path.join(subDir, 'build.gradle.kts')) ||
        fileContainsAgpMarker(path.join(subDir, 'build.gradle'))
      ) {
        return true;
      }
    }
  } catch {
    // ignore read errors
  }

  return false;
}

/**
 * Resolves the Gradle wrapper executable for the current OS.
 */
export function findGradleWrapper(rootDir: string): string | undefined {
  const wrapperName = process.platform === 'win32' ? 'gradlew.bat' : 'gradlew';
  const candidate = path.join(rootDir, wrapperName);
  return fs.existsSync(candidate) ? candidate : undefined;
}
