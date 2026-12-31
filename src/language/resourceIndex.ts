import * as fs from 'fs';
import * as path from 'path';

export type ResourceType =
  | 'string'
  | 'color'
  | 'dimen'
  | 'style'
  | 'bool'
  | 'integer'
  | 'array'
  | 'plurals'
  | 'id'
  | 'drawable'
  | 'mipmap'
  | 'layout'
  | 'menu'
  | 'raw'
  | 'xml'
  | 'navigation'
  | 'font'
  | 'anim'
  | 'animator';

export const ALL_RESOURCE_TYPES: ResourceType[] = [
  'string',
  'color',
  'dimen',
  'drawable',
  'id',
  'layout',
  'style',
  'mipmap',
  'menu',
  'raw',
  'bool',
  'integer',
  'array',
  'plurals',
  'xml',
  'navigation',
  'font',
  'anim',
  'animator',
];

const FILE_RESOURCE_FOLDER_TYPES = new Set<ResourceType>([
  'drawable',
  'mipmap',
  'layout',
  'menu',
  'raw',
  'xml',
  'navigation',
  'font',
  'anim',
  'animator',
]);

export interface ResourceEntry {
  type: ResourceType;
  name: string;
  value?: string;
  filePath: string;
  line: number;     // 1-indexed
  column: number;   // 1-indexed
  moduleName?: string;
  qualifier?: string;
}

function getLineAndColumn(content: string, index: number): { line: number; column: number } {
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < index; i++) {
    if (content.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: index - lastNewline };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

/**
 * Parses Android `res/values` XML files for strings, colors, dimens, styles,
 * bools, integers, arrays, plurals, and `<item type="id" name="..." />`.
 */
export function parseValuesXml(
  content: string,
  filePath: string,
  moduleName?: string,
  qualifier?: string
): ResourceEntry[] {
  const entries: ResourceEntry[] = [];

  // Mask XML comments with spaces of equal length so line/column offsets remain exact
  const cleaned = content.replace(/<!--[\s\S]*?-->/g, (m) =>
    m.replace(/[^\r\n]/g, ' ')
  );

  // Simple value tags with inner text: string, color, dimen, bool, integer
  const simpleTagRegex =
    /<(string|color|dimen|bool|integer)\b[^>]*\bname\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/\1>/g;
  let match: RegExpExecArray | null;
  while ((match = simpleTagRegex.exec(cleaned)) !== null) {
    const type = match[1] as ResourceType;
    const name = match[2];
    const value = decodeXmlEntities(match[3]);
    const pos = getLineAndColumn(cleaned, match.index);
    entries.push({
      type,
      name,
      value,
      filePath,
      line: pos.line,
      column: pos.column,
      moduleName,
      qualifier,
    });
  }

  // Container tags: style, plurals, string-array, integer-array, array
  const containerTagRegex =
    /<(style|plurals|string-array|integer-array|array)\b[^>]*\bname\s*=\s*["']([^"']+)["'][^>]*>/g;
  while ((match = containerTagRegex.exec(cleaned)) !== null) {
    const rawTag = match[1];
    const type: ResourceType =
      rawTag === 'string-array' || rawTag === 'integer-array' ? 'array' : (rawTag as ResourceType);
    const name = match[2];
    const pos = getLineAndColumn(cleaned, match.index);
    entries.push({
      type,
      name,
      filePath,
      line: pos.line,
      column: pos.column,
      moduleName,
      qualifier,
    });
  }

  // <item type="id|string|color|dimen|..." name="..." />
  const itemTagRegex = /<item\b([^>]*?)(?:\/>|>([\s\S]*?)<\/item>)/g;
  while ((match = itemTagRegex.exec(cleaned)) !== null) {
    const attrs = match[1];
    const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']+)["']/);
    const nameMatch = attrs.match(/\bname\s*=\s*["']([^"']+)["']/);
    if (!typeMatch || !nameMatch) {
      continue;
    }
    const rawType = typeMatch[1] as ResourceType;
    if (!ALL_RESOURCE_TYPES.includes(rawType)) {
      continue;
    }
    const pos = getLineAndColumn(cleaned, match.index);
    entries.push({
      type: rawType,
      name: nameMatch[1],
      value: match[2] ? decodeXmlEntities(match[2]) : undefined,
      filePath,
      line: pos.line,
      column: pos.column,
      moduleName,
      qualifier,
    });
  }

  return entries;
}

/**
 * Extracts `@+id/...` declarations from layout, menu, and navigation XML files.
 */
export function parseLayoutIds(
  content: string,
  filePath: string,
  moduleName?: string,
  qualifier?: string
): ResourceEntry[] {
  const entries: ResourceEntry[] = [];
  const cleaned = content.replace(/<!--[\s\S]*?-->/g, (m) =>
    m.replace(/[^\r\n]/g, ' ')
  );

  const idRegex = /@\+id\/([A-Za-z0-9_]+)/g;
  let match: RegExpExecArray | null;
  while ((match = idRegex.exec(cleaned)) !== null) {
    const pos = getLineAndColumn(cleaned, match.index);
    entries.push({
      type: 'id',
      name: match[1],
      filePath,
      line: pos.line,
      column: pos.column,
      moduleName,
      qualifier,
    });
  }
  return entries;
}

/**
 * Derives a file-based resource entry (drawable, layout, mipmap, etc.) from its path.
 */
export function parseResourceFileEntry(
  filePath: string,
  moduleName?: string
): { entry?: ResourceEntry; folderBase: string; qualifier?: string } {
  const parentFolder = path.basename(path.dirname(filePath));
  const dashIdx = parentFolder.indexOf('-');
  const folderBase = dashIdx === -1 ? parentFolder : parentFolder.slice(0, dashIdx);
  const qualifier = dashIdx === -1 ? undefined : parentFolder.slice(dashIdx + 1);

  if (!FILE_RESOURCE_FOLDER_TYPES.has(folderBase as ResourceType)) {
    return { folderBase, qualifier };
  }

  const fileName = path.basename(filePath);
  // Strip `.9.png` or standard extension
  const resourceName = fileName.endsWith('.9.png')
    ? fileName.slice(0, -6)
    : fileName.replace(/\.[^.]+$/, '');

  if (!resourceName || !/^[a-z0-9_]+$/i.test(resourceName)) {
    return { folderBase, qualifier };
  }

  return {
    folderBase,
    qualifier,
    entry: {
      type: folderBase as ResourceType,
      name: resourceName,
      value: path.basename(filePath),
      filePath,
      line: 1,
      column: 1,
      moduleName,
      qualifier,
    },
  };
}

/**
 * Incremental in-memory index of Android `res/` resources across one or more modules.
 */
export class AndroidResourceIndex {
  private readonly entriesByFile = new Map<string, ResourceEntry[]>();

  public clear(): void {
    this.entriesByFile.clear();
  }

  public get fileCount(): number {
    return this.entriesByFile.size;
  }

  public indexResDirectory(resDir: string, moduleName?: string): void {
    if (!fs.existsSync(resDir)) {
      return;
    }
    try {
      for (const sub of fs.readdirSync(resDir, { withFileTypes: true })) {
        if (!sub.isDirectory()) {
          continue;
        }
        const subDirPath = path.join(resDir, sub.name);
        for (const file of fs.readdirSync(subDirPath, { withFileTypes: true })) {
          if (!file.isFile()) {
            continue;
          }
          this.indexFile(path.join(subDirPath, file.name), moduleName);
        }
      }
    } catch {
      // Ignore transient filesystem errors
    }
  }

  public indexFile(filePath: string, moduleName?: string): void {
    const normalized = path.resolve(filePath);
    if (!fs.existsSync(normalized)) {
      this.entriesByFile.delete(normalized);
      return;
    }

    const { entry, folderBase, qualifier } = parseResourceFileEntry(normalized, moduleName);
    const collected: ResourceEntry[] = [];

    if (entry) {
      collected.push(entry);
    }

    if (normalized.endsWith('.xml')) {
      try {
        const content = fs.readFileSync(normalized, 'utf8');
        if (folderBase === 'values') {
          collected.push(...parseValuesXml(content, normalized, moduleName, qualifier));
        } else if (
          folderBase === 'layout' ||
          folderBase === 'menu' ||
          folderBase === 'navigation'
        ) {
          collected.push(...parseLayoutIds(content, normalized, moduleName, qualifier));
        }
      } catch {
        // Ignore unreadable XML files
      }
    }

    if (collected.length > 0) {
      this.entriesByFile.set(normalized, collected);
    } else {
      this.entriesByFile.delete(normalized);
    }
  }

  public removeFile(filePath: string): void {
    this.entriesByFile.delete(path.resolve(filePath));
  }

  /**
   * Returns unique resource entries for a given type (preferring default/unqualified entries).
   */
  public getUniqueByType(type: ResourceType): ResourceEntry[] {
    const bestByName = new Map<string, ResourceEntry>();
    for (const list of this.entriesByFile.values()) {
      for (const entry of list) {
        if (entry.type !== type) {
          continue;
        }
        const existing = bestByName.get(entry.name);
        if (!existing || (existing.qualifier && !entry.qualifier)) {
          bestByName.set(entry.name, entry);
        }
      }
    }
    return Array.from(bestByName.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Returns all definitions (across qualifiers/modules) matching `type` and `name`.
   */
  public findDefinitions(type: ResourceType, name: string): ResourceEntry[] {
    const matches: ResourceEntry[] = [];
    for (const list of this.entriesByFile.values()) {
      for (const entry of list) {
        if (entry.type === type && entry.name === name) {
          matches.push(entry);
        }
      }
    }
    // Sort unqualified (default) definitions first
    return matches.sort((a, b) => {
      if (!a.qualifier && b.qualifier) return -1;
      if (a.qualifier && !b.qualifier) return 1;
      return a.filePath.localeCompare(b.filePath);
    });
  }
}
