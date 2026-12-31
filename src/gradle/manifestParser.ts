import * as fs from 'fs';
import * as path from 'path';

export interface ManifestInfo {
  packageName?: string;
  launcherActivity?: string;
}

/**
 * Lightweight XML parser for AndroidManifest.xml to extract package name
 * and the default MAIN/LAUNCHER activity.
 */
export function parseAndroidManifest(xmlContent: string): ManifestInfo {
  // Strip XML comments to avoid matching commented-out activities
  const cleaned = xmlContent.replace(/<!--[\s\S]*?-->/g, '');

  const pkgMatch = cleaned.match(/<manifest\b[^>]*\bpackage\s*=\s*["']([^"']+)["']/);
  const packageName = pkgMatch?.[1];

  // Match both self-closing <activity ... /> and block <activity ...>...</activity>
  const activityRegex = /<(activity(?:-alias)?)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g;
  let match: RegExpExecArray | null;
  let launcherActivity: string | undefined;

  while ((match = activityRegex.exec(cleaned)) !== null) {
    const attrs = match[2];
    const body = match[3];
    if (!body) {
      continue;
    }

    const hasMain = /android\.intent\.action\.MAIN/.test(body);
    const hasLauncher = /android\.intent\.category\.LAUNCHER/.test(body);

    if (hasMain && hasLauncher) {
      const nameMatch = attrs.match(/\bandroid:name\s*=\s*["']([^"']+)["']/);
      if (nameMatch?.[1]) {
        launcherActivity = nameMatch[1];
        break;
      }
    }
  }

  return { packageName, launcherActivity };
}

/**
 * Finds and parses the main AndroidManifest.xml for a given Android module directory.
 */
export function readModuleManifest(moduleDir: string): ManifestInfo {
  const manifestPath = path.join(moduleDir, 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    return {};
  }
  try {
    const content = fs.readFileSync(manifestPath, 'utf8');
    return parseAndroidManifest(content);
  } catch {
    return {};
  }
}
