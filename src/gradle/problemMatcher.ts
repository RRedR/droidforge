import { fileURLToPath } from 'url';
import { BuildProblem } from '../core/types';

function normalizeFilePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith('file://')) {
    try {
      return fileURLToPath(trimmed);
    } catch {
      return trimmed.replace(/^file:\/\//, '');
    }
  }
  return trimmed;
}

/**
 * Parses kotlinc, javac, and aapt2 compiler output into structured BuildProblem items.
 */
export function parseBuildProblems(output: string): BuildProblem[] {
  const problems: BuildProblem[] = [];
  const seen = new Set<string>();

  const addProblem = (p: BuildProblem) => {
    const key = `${p.filePath}:${p.line}:${p.column}:${p.severity}:${p.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      problems.push(p);
    }
  };

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    // 1. Modern kotlinc: e: file:///C:/path/Main.kt:12:5 Message
    const kotlinUriMatch = line.match(
      /^([ew]):\s+(file:\/\/\/?[^\s:]+(?::[^\s:]+)?):(\d+):(\d+)\s+(.+)$/
    );
    if (kotlinUriMatch) {
      addProblem({
        filePath: normalizeFilePath(kotlinUriMatch[2]),
        line: parseInt(kotlinUriMatch[3], 10),
        column: parseInt(kotlinUriMatch[4], 10),
        severity: kotlinUriMatch[1] === 'e' ? 'error' : 'warning',
        message: kotlinUriMatch[5].trim(),
        source: 'kotlinc',
      });
      continue;
    }

    // 2. Legacy kotlinc: e: C:\path\Main.kt: (12, 5): Message
    const kotlinLegacyMatch = line.match(
      /^([ew]):\s+(.+?\.kts?):\s*\((\d+),\s*(\d+)\):\s*(.+)$/
    );
    if (kotlinLegacyMatch) {
      addProblem({
        filePath: normalizeFilePath(kotlinLegacyMatch[2]),
        line: parseInt(kotlinLegacyMatch[3], 10),
        column: parseInt(kotlinLegacyMatch[4], 10),
        severity: kotlinLegacyMatch[1] === 'e' ? 'error' : 'warning',
        message: kotlinLegacyMatch[5].trim(),
        source: 'kotlinc',
      });
      continue;
    }

    // 3. javac: /path/Foo.java:42: error: cannot find symbol
    const javacMatch = line.match(
      /^(.+?\.java):(\d+):\s+(error|warning):\s+(.+)$/
    );
    if (javacMatch) {
      addProblem({
        filePath: normalizeFilePath(javacMatch[1]),
        line: parseInt(javacMatch[2], 10),
        column: 1,
        severity: javacMatch[3] === 'error' ? 'error' : 'warning',
        message: javacMatch[4].trim(),
        source: 'javac',
      });
      continue;
    }

    // 4. AAPT2 / XML resource errors: /path/res/layout/main.xml:15: AAPT: error: ...
    const aaptMatch = line.match(
      /^(.+?\.xml):(\d+)(?::(\d+))?:\s*AAPT:\s*(error|warning):\s*(.+)$/i
    );
    if (aaptMatch) {
      addProblem({
        filePath: normalizeFilePath(aaptMatch[1]),
        line: parseInt(aaptMatch[2], 10),
        column: aaptMatch[3] ? parseInt(aaptMatch[3], 10) : 1,
        severity: aaptMatch[4].toLowerCase() === 'error' ? 'error' : 'warning',
        message: aaptMatch[5].trim(),
        source: 'aapt2',
      });
      continue;
    }
  }

  return problems;
}
