import * as path from 'path';
import * as vscode from 'vscode';
import {
  ProjectSymbol,
  ProjectSymbolIndex,
  ProjectSymbolKind,
} from './projectSymbolIndex';

export interface DocumentImportInfo {
  packageName?: string;
  imports: Set<string>;
  wildcardPackages: Set<string>;
  insertLine: number; // 0-indexed line where a new import statement should be inserted
}

/**
 * Inspects a Kotlin or Java document's package declaration and existing imports,
 * and computes the ideal 0-indexed line number to insert a new import statement.
 */
export function analyzeDocumentImports(documentText: string): DocumentImportInfo {
  const lines = documentText.split(/\r?\n/);
  let packageName: string | undefined;
  let packageLine = -1;
  let lastImportLine = -1;
  const imports = new Set<string>();
  const wildcardPackages = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!packageName) {
      const pkgMatch = trimmed.match(/^package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;?$/);
      if (pkgMatch) {
        packageName = pkgMatch[1];
        packageLine = i;
        continue;
      }
    }
    const impMatch = trimmed.match(/^import\s+(?:static\s+)?([A-Za-z_][A-Za-z0-9_.*]*)\s*;?$/);
    if (impMatch) {
      const target = impMatch[1];
      lastImportLine = i;
      if (target.endsWith('.*')) {
        wildcardPackages.add(target.slice(0, -2));
      } else {
        imports.add(target);
      }
    }
  }

  let insertLine = 0;
  if (lastImportLine >= 0) {
    insertLine = lastImportLine + 1;
  } else if (packageLine >= 0) {
    insertLine = packageLine + 1;
  }

  return { packageName, imports, wildcardPackages, insertLine };
}

export function needsAutoImport(info: DocumentImportInfo, symbol: ProjectSymbol): boolean {
  if (!symbol.packageName) {
    return false;
  }
  if (info.packageName === symbol.packageName) {
    return false;
  }
  if (info.imports.has(symbol.fqn)) {
    return false;
  }
  if (info.wildcardPackages.has(symbol.packageName)) {
    return false;
  }
  return true;
}

/**
 * Checks whether the cursor is currently inside an `import ...` line and returns
 * the typed prefix after `import `.
 */
export function detectImportStatementPrefix(linePrefix: string): string | undefined {
  const match = linePrefix.match(/^\s*import\s+(?:static\s+)?([A-Za-z0-9_.]*)$/);
  return match ? match[1] : undefined;
}

function toVscodeCompletionKind(kind: ProjectSymbolKind): vscode.CompletionItemKind {
  switch (kind) {
    case 'interface':
      return vscode.CompletionItemKind.Interface;
    case 'enum':
      return vscode.CompletionItemKind.Enum;
    case 'object':
      return vscode.CompletionItemKind.Module;
    case 'function':
      return vscode.CompletionItemKind.Function;
    case 'typealias':
      return vscode.CompletionItemKind.TypeParameter;
    default:
      return vscode.CompletionItemKind.Class;
  }
}

export class ProjectSymbolCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly symbolIndex: ProjectSymbolIndex) {}

  public provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] | undefined {
    const lineText = document.lineAt(position.line).text;
    const linePrefix = lineText.slice(0, position.character);
    const isJava = document.uri.fsPath.endsWith('.java');

    // 1. Inside an `import ...` statement: suggest project packages and FQNs
    const importPrefix = detectImportStatementPrefix(linePrefix);
    if (importPrefix !== undefined) {
      const importStartCol = position.character - importPrefix.length;
      const replaceRange = new vscode.Range(
        position.line,
        importStartCol,
        position.line,
        position.character
      );
      const semicolon = isJava ? ';' : '';
      const items: vscode.CompletionItem[] = [];

      // Suggest full project symbols (FQNs)
      for (const sym of this.symbolIndex.getAllSymbols()) {
        if (importPrefix && !sym.fqn.toLowerCase().includes(importPrefix.toLowerCase())) {
          continue;
        }
        const item = new vscode.CompletionItem(sym.fqn, toVscodeCompletionKind(sym.kind));
        item.detail = `${sym.kind} in ${sym.moduleName ? `:${sym.moduleName}` : path.basename(sym.filePath)}`;
        item.insertText = `${sym.fqn}${semicolon}`;
        item.range = replaceRange;
        item.filterText = `${sym.fqn} ${sym.name}`;
        items.push(item);
      }

      // Suggest project packages (for `import com.example.*` or navigating package hierarchy)
      for (const pkg of this.symbolIndex.getAllPackages()) {
        if (importPrefix && !pkg.toLowerCase().startsWith(importPrefix.toLowerCase())) {
          continue;
        }
        const item = new vscode.CompletionItem(pkg, vscode.CompletionItemKind.Folder);
        item.detail = 'Project package';
        item.insertText = `${pkg}.`;
        item.range = replaceRange;
        item.command = { command: 'editor.action.triggerSuggest', title: 'Trigger Suggest' };
        items.push(item);
      }

      return items;
    }

    // 2. Skip member access (e.g. `obj.foo` or `R.string.`) and comments/strings
    if (/\.\s*[A-Za-z0-9_]*$/.test(linePrefix)) {
      return undefined;
    }
    if (/\/\//.test(linePrefix)) {
      return undefined;
    }
    const quoteCount = (linePrefix.match(/(?<!\\)"/g) || []).length;
    if (quoteCount % 2 === 1) {
      return undefined;
    }

    // 3. In regular code: suggest local project classes/objects/interfaces/top-level functions
    //    with automatic `import` insertion when from another package!
    const allSymbols = this.symbolIndex.getAllSymbols();
    if (allSymbols.length === 0) {
      return undefined;
    }

    const docInfo = analyzeDocumentImports(document.getText());
    const currentFile = path.resolve(document.uri.fsPath);
    const semicolon = isJava ? ';' : '';

    return allSymbols.map((sym) => {
      const item = new vscode.CompletionItem(sym.name, toVscodeCompletionKind(sym.kind));
      const samePkg = docInfo.packageName === sym.packageName;
      const autoImport = needsAutoImport(docInfo, sym);

      item.detail = sym.packageName
        ? `${sym.packageName}${autoImport ? ' (auto-import)' : ''}`
        : path.basename(sym.filePath);

      item.documentation = new vscode.MarkdownString(
        `\`${sym.kind} ${sym.fqn}\`\n\nDefined in \`${path.basename(sym.filePath)}\`${sym.moduleName ? ` (\`:${sym.moduleName}\`)` : ''}`
      );

      // Slightly prioritize same-package & same-file symbols
      if (sym.filePath === currentFile) {
        item.sortText = `0_${sym.name}`;
      } else if (samePkg) {
        item.sortText = `1_${sym.name}`;
      } else {
        item.sortText = `2_${sym.name}`;
      }

      if (autoImport) {
        const prefixNewline =
          docInfo.imports.size === 0 && docInfo.packageName ? '\n' : '';
        const importStatement = `${prefixNewline}import ${sym.fqn}${semicolon}\n`;
        const insertPos = new vscode.Position(docInfo.insertLine, 0);
        item.additionalTextEdits = [vscode.TextEdit.insert(insertPos, importStatement)];
      }

      return item;
    });
  }
}

export class ProjectSymbolDefinitionProvider implements vscode.DefinitionProvider {
  constructor(private readonly symbolIndex: ProjectSymbolIndex) {}

  public provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Location[] | undefined {
    const lineText = document.lineAt(position.line).text;

    // 1. Check if cursor is on an `import <fqn>` line
    const importMatch = lineText.match(/^\s*import\s+(?:static\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*;?$/);
    if (importMatch) {
      const fqnMatches = this.symbolIndex.findByFqn(importMatch[1]);
      if (fqnMatches.length > 0) {
        return fqnMatches.map(
          (s) =>
            new vscode.Location(
              vscode.Uri.file(s.filePath),
              new vscode.Position(Math.max(0, s.line - 1), Math.max(0, s.column - 1))
            )
        );
      }
    }

    // 2. Check identifier under cursor
    const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_][A-Za-z0-9_]*/);
    if (!wordRange) {
      return undefined;
    }
    const word = document.getText(wordRange);
    const candidates = this.symbolIndex.findByName(word);
    if (candidates.length === 0) {
      return undefined;
    }

    // Prefer exact imported FQN or same-package symbol
    const docInfo = analyzeDocumentImports(document.getText());
    const preferred = candidates.filter(
      (c) =>
        docInfo.imports.has(c.fqn) ||
        c.packageName === docInfo.packageName ||
        docInfo.wildcardPackages.has(c.packageName)
    );
    const finalMatches = preferred.length > 0 ? preferred : candidates;

    return finalMatches.map(
      (s) =>
        new vscode.Location(
          vscode.Uri.file(s.filePath),
          new vscode.Position(Math.max(0, s.line - 1), Math.max(0, s.column - 1))
        )
    );
  }
}
