import * as fs from 'fs';
import * as path from 'path';

export type ProjectSymbolKind =
  | 'class'
  | 'interface'
  | 'object'
  | 'enum'
  | 'typealias'
  | 'function';

export interface ProjectSymbol {
  name: string;
  packageName: string;
  fqn: string;
  kind: ProjectSymbolKind;
  filePath: string;
  line: number;   // 1-indexed
  column: number; // 1-indexed
  moduleName?: string;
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

/**
 * Strips comments and string literals while preserving newlines and character offsets
 * so line/column numbers remain exact.
 */
function maskCommentsAndStrings(content: string): string {
  return content.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
    (match) => match.replace(/[^\r\n]/g, ' ')
  );
}

/**
 * Extracts package name and top-level/declared classes, interfaces, objects,
 * enums, typealiases, and top-level functions from a `.kt` or `.java` file.
 */
export function parseSourceSymbols(
  content: string,
  filePath: string,
  moduleName?: string
): ProjectSymbol[] {
  const cleaned = maskCommentsAndStrings(content);
  const pkgMatch = cleaned.match(/^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;?/m);
  const packageName = pkgMatch?.[1] ?? '';

  const symbols: ProjectSymbol[] = [];
  const seen = new Set<string>();
  const isKotlin = filePath.endsWith('.kt') || filePath.endsWith('.kts');

  const addSymbol = (name: string, kind: ProjectSymbolKind, matchIndex: number) => {
    if (!name || name === 'companion') {
      return;
    }
    const key = `${kind}:${name}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const pos = getLineAndColumn(cleaned, matchIndex);
    const fqn = packageName ? `${packageName}.${name}` : name;
    symbols.push({
      name,
      packageName,
      fqn,
      kind,
      filePath,
      line: pos.line,
      column: pos.column,
      moduleName,
    });
  };

  // Walk top-level brace depth (depth === 0) to accurately capture top-level declarations
  // while also capturing top-level classes/interfaces/objects/enums.
  const lines = cleaned.split(/\r?\n/);
  let braceDepth = 0;
  let offset = 0;

  for (const line of lines) {
    if (braceDepth === 0) {
      if (isKotlin) {
        // Kotlin class / interface / object / enum class / data class / sealed class / annotation class
        const typeMatch = line.match(
          /^\s*(?:(?:public|internal|open|abstract|final|sealed|data|value|inline|inner|annotation|expect|actual)\s+)*(?:(enum)\s+)?(class|interface|object)\s+([A-Za-z_][A-Za-z0-9_]*)\b/
        );
        if (typeMatch) {
          const isEnum = Boolean(typeMatch[1]);
          const keyword = typeMatch[2];
          const name = typeMatch[3];
          const kind: ProjectSymbolKind = isEnum
            ? 'enum'
            : keyword === 'interface'
              ? 'interface'
              : keyword === 'object'
                ? 'object'
                : 'class';
          addSymbol(name, kind, offset + line.indexOf(name));
        }

        // Kotlin typealias
        const aliasMatch = line.match(
          /^\s*(?:(?:public|internal)\s+)*typealias\s+([A-Za-z_][A-Za-z0-9_]*)\b/
        );
        if (aliasMatch) {
          addSymbol(aliasMatch[1], 'typealias', offset + line.indexOf(aliasMatch[1]));
        }

        // Kotlin top-level function (excluding private)
        const funMatch = line.match(
          /^\s*(?:(?:public|internal|inline|suspend|operator|infix|tailrec|external)\s+)*fun\s+(?:<[^>]+>\s+)?(?:[A-Za-z0-9_<>?.,\s]+\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/
        );
        if (funMatch && !/^\s*private\b/.test(line)) {
          addSymbol(funMatch[1], 'function', offset + line.indexOf(funMatch[1]));
        }
      } else {
        // Java class / interface / enum / record / @interface
        const javaMatch = line.match(
          /^\s*(?:(?:public|protected|abstract|final|static|sealed|non-sealed)\s+)*(?:(@interface|interface|enum|record|class))\s+([A-Za-z_][A-Za-z0-9_]*)\b/
        );
        if (javaMatch) {
          const keyword = javaMatch[1];
          const name = javaMatch[2];
          const kind: ProjectSymbolKind =
            keyword === 'enum'
              ? 'enum'
              : keyword === 'interface' || keyword === '@interface'
                ? 'interface'
                : 'class';
          addSymbol(name, kind, offset + line.indexOf(name));
        }
      }
    }

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '{') {
        braceDepth++;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      }
    }
    offset += line.length + 1;
  }

  return symbols;
}

/**
 * Incremental in-memory index of local Kotlin and Java symbols across all Android modules.
 */
export class ProjectSymbolIndex {
  private readonly symbolsByFile = new Map<string, ProjectSymbol[]>();

  public clear(): void {
    this.symbolsByFile.clear();
  }

  public get fileCount(): number {
    return this.symbolsByFile.size;
  }

  public indexSourceDirectory(srcDir: string, moduleName?: string): void {
    if (!fs.existsSync(srcDir)) {
      return;
    }

    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'build' || entry.name.startsWith('.')) {
            continue;
          }
          walk(fullPath);
        } else if (
          entry.isFile() &&
          (entry.name.endsWith('.kt') || entry.name.endsWith('.java'))
        ) {
          this.indexFile(fullPath, moduleName);
        }
      }
    };

    walk(srcDir);
  }

  public indexFile(filePath: string, moduleName?: string): void {
    const normalized = path.resolve(filePath);
    if (!fs.existsSync(normalized)) {
      this.symbolsByFile.delete(normalized);
      return;
    }
    try {
      const content = fs.readFileSync(normalized, 'utf8');
      const symbols = parseSourceSymbols(content, normalized, moduleName);
      if (symbols.length > 0) {
        this.symbolsByFile.set(normalized, symbols);
      } else {
        this.symbolsByFile.delete(normalized);
      }
    } catch {
      // Ignore unreadable files
    }
  }

  public removeFile(filePath: string): void {
    this.symbolsByFile.delete(path.resolve(filePath));
  }

  public getAllSymbols(): ProjectSymbol[] {
    const all: ProjectSymbol[] = [];
    for (const list of this.symbolsByFile.values()) {
      all.push(...list);
    }
    return all;
  }

  public getAllPackages(): string[] {
    const pkgs = new Set<string>();
    for (const list of this.symbolsByFile.values()) {
      for (const sym of list) {
        if (sym.packageName) {
          pkgs.add(sym.packageName);
        }
      }
    }
    return Array.from(pkgs).sort();
  }

  public findByFqn(fqn: string): ProjectSymbol[] {
    const results: ProjectSymbol[] = [];
    for (const list of this.symbolsByFile.values()) {
      for (const sym of list) {
        if (sym.fqn === fqn) {
          results.push(sym);
        }
      }
    }
    return results;
  }

  public findByName(name: string): ProjectSymbol[] {
    const results: ProjectSymbol[] = [];
    for (const list of this.symbolsByFile.values()) {
      for (const sym of list) {
        if (sym.name === name) {
          results.push(sym);
        }
      }
    }
    return results;
  }
}
