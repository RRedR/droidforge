import * as path from 'path';
import * as vscode from 'vscode';
import {
  ALL_RESOURCE_TYPES,
  AndroidResourceIndex,
  ResourceType,
} from './resourceIndex';

export type KotlinResourceContext =
  | { kind: 'resourceType' }
  | { kind: 'resourceEntry'; resType: ResourceType; prefix: string }
  | undefined;

/**
 * Pure helper to detect `R.` or `R.<type>.<prefix>` in Kotlin source code.
 */
export function detectKotlinResourceContext(linePrefix: string): KotlinResourceContext {
  // Match `R.string.app_` or `com.example.R.drawable.ic_`
  const entryMatch = linePrefix.match(/(?:^|[^A-Za-z0-9_])R\.([a-z]+)\.([A-Za-z0-9_]*)$/);
  if (entryMatch) {
    const rawType = entryMatch[1] as ResourceType;
    if (ALL_RESOURCE_TYPES.includes(rawType)) {
      return { kind: 'resourceEntry', resType: rawType, prefix: entryMatch[2] };
    }
  }

  // Match `R.`
  if (/(?:^|[^A-Za-z0-9_])R\.$/.test(linePrefix)) {
    return { kind: 'resourceType' };
  }

  return undefined;
}

export class KotlinResourceCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly resourceIndex: AndroidResourceIndex) {}

  public provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] | undefined {
    const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
    const ctx = detectKotlinResourceContext(linePrefix);
    if (!ctx) {
      return undefined;
    }

    if (ctx.kind === 'resourceType') {
      return ALL_RESOURCE_TYPES.map((t) => {
        const count = this.resourceIndex.getUniqueByType(t).length;
        const item = new vscode.CompletionItem(t, vscode.CompletionItemKind.Module);
        item.detail = count > 0 ? `R.${t} (${count} resources)` : `R.${t}`;
        return item;
      });
    }

    const entries = this.resourceIndex.getUniqueByType(ctx.resType);
    return entries.map((entry) => {
      const item = new vscode.CompletionItem(
        entry.name,
        entry.type === 'color'
          ? vscode.CompletionItemKind.Color
          : vscode.CompletionItemKind.Constant
      );
      item.detail = entry.value ?? `R.${entry.type}.${entry.name}`;
      item.documentation = new vscode.MarkdownString(
        `\`R.${entry.type}.${entry.name}\`${entry.value ? ` = \`${entry.value}\`` : ''}\n\nDefined in \`${path.basename(entry.filePath)}\`${entry.moduleName ? ` (${entry.moduleName})` : ''}`
      );
      return item;
    });
  }
}
