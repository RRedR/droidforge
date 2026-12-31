import * as path from 'path';
import * as vscode from 'vscode';
import {
  ALL_RESOURCE_TYPES,
  AndroidResourceIndex,
  ResourceType,
} from './resourceIndex';

export interface ResourceReferenceMatch {
  type: ResourceType;
  name: string;
  startCol: number;
  endCol: number;
}

/**
 * Finds an Android resource reference (`R.type.name` in Kotlin/Java or `@type/name` in XML)
 * spanning the given character column on a line.
 */
export function extractResourceReferenceAtPosition(
  lineText: string,
  charIndex: number
): ResourceReferenceMatch | undefined {
  // 1. Kotlin/Java `R.<type>.<name>`
  const kotlinRegex = /\bR\.([a-z]+)\.([A-Za-z0-9_]+)\b/g;
  let match: RegExpExecArray | null;
  while ((match = kotlinRegex.exec(lineText)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (charIndex >= start && charIndex <= end) {
      const type = match[1] as ResourceType;
      if (ALL_RESOURCE_TYPES.includes(type)) {
        return { type, name: match[2], startCol: start, endCol: end };
      }
    }
  }

  // 2. XML `@<type>/<name>` or `@+id/<name>`
  const xmlRegex = /@\+?([a-z]+)\/([A-Za-z0-9_]+)/g;
  while ((match = xmlRegex.exec(lineText)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (charIndex >= start && charIndex <= end) {
      const type = match[1] as ResourceType;
      if (ALL_RESOURCE_TYPES.includes(type)) {
        return { type, name: match[2], startCol: start, endCol: end };
      }
    }
  }

  return undefined;
}

export class AndroidResourceDefinitionProvider implements vscode.DefinitionProvider {
  constructor(private readonly resourceIndex: AndroidResourceIndex) {}

  public provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Location[] | undefined {
    const lineText = document.lineAt(position.line).text;
    const ref = extractResourceReferenceAtPosition(lineText, position.character);
    if (!ref) {
      return undefined;
    }

    const defs = this.resourceIndex.findDefinitions(ref.type, ref.name);
    if (defs.length === 0) {
      return undefined;
    }

    return defs.map(
      (d) =>
        new vscode.Location(
          vscode.Uri.file(d.filePath),
          new vscode.Position(Math.max(0, d.line - 1), Math.max(0, d.column - 1))
        )
    );
  }
}

export class AndroidResourceHoverProvider implements vscode.HoverProvider {
  constructor(private readonly resourceIndex: AndroidResourceIndex) {}

  public provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const lineText = document.lineAt(position.line).text;
    const ref = extractResourceReferenceAtPosition(lineText, position.character);
    if (!ref) {
      return undefined;
    }

    const defs = this.resourceIndex.findDefinitions(ref.type, ref.name);
    if (defs.length === 0) {
      return undefined;
    }

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Android Resource** \`@${ref.type}/${ref.name}\`\n\n`);

    for (const def of defs.slice(0, 6)) {
      const qual = def.qualifier ? ` (${def.qualifier})` : ' (default)';
      const val = def.value ? `: \`${def.value}\`` : '';
      const fileName = path.basename(def.filePath);
      md.appendMarkdown(`- \`${fileName}\`${qual}${val}\n`);
    }

    if (defs.length > 6) {
      md.appendMarkdown(`\n*...and ${defs.length - 6} more variant(s)*`);
    }

    const range = new vscode.Range(position.line, ref.startCol, position.line, ref.endCol);
    return new vscode.Hover(md, range);
  }
}
