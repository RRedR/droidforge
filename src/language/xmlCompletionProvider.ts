import * as path from 'path';
import * as vscode from 'vscode';
import {
  ALL_RESOURCE_TYPES,
  AndroidResourceIndex,
  ResourceType,
} from './resourceIndex';
import {
  ANDROID_ATTRIBUTES,
  ANDROID_PERMISSIONS,
  APP_ATTRIBUTES,
  ATTRIBUTE_ENUM_VALUES,
  LAYOUT_WIDGETS,
  MANIFEST_TAGS,
} from './xmlCatalog';

export type XmlCompletionContext =
  | { kind: 'resourceEntry'; resType: ResourceType; prefix: string }
  | { kind: 'resourceType'; prefix: string }
  | { kind: 'permission'; prefix: string }
  | { kind: 'attrValue'; attrName: string; prefix: string }
  | { kind: 'attrName'; namespace: 'android' | 'app' | 'tools'; prefix: string }
  | { kind: 'tagName'; prefix: string }
  | undefined;

/**
 * Pure helper to determine Android XML completion context from the text before the cursor.
 */
export function detectXmlCompletionContext(linePrefix: string): XmlCompletionContext {
  // 1. Inside a resource reference value: @string/foo or @+id/bar
  const resEntryMatch = linePrefix.match(/@\+?([a-z]+)\/([A-Za-z0-9_]*)$/);
  if (resEntryMatch) {
    const rawType = resEntryMatch[1] as ResourceType;
    if (ALL_RESOURCE_TYPES.includes(rawType)) {
      return { kind: 'resourceEntry', resType: rawType, prefix: resEntryMatch[2] };
    }
  }

  // 2. Typing resource type after `@` inside quotes or tag text: `@str`
  const resTypeMatch = linePrefix.match(/@(\+?[a-z]*)$/);
  if (resTypeMatch) {
    return { kind: 'resourceType', prefix: resTypeMatch[1] };
  }

  // 3. Inside <uses-permission android:name="..."
  const permMatch = linePrefix.match(/<uses-permission\b[^>]*\bandroid:name\s*=\s*["']([^"']*)$/);
  if (permMatch) {
    return { kind: 'permission', prefix: permMatch[1] };
  }

  // 4. Inside an attribute value: android:layout_width="ma
  const attrValMatch = linePrefix.match(/\b(?:android|app|tools):([A-Za-z0-9_]+)\s*=\s*["']([^"']*)$/);
  if (attrValMatch) {
    return { kind: 'attrValue', attrName: attrValMatch[1], prefix: attrValMatch[2] };
  }

  // 5. Typing attribute name after `android:`, `app:`, or `tools:`
  const attrNameMatch = linePrefix.match(/\b(android|app|tools):([A-Za-z0-9_]*)$/);
  if (attrNameMatch) {
    return {
      kind: 'attrName',
      namespace: attrNameMatch[1] as 'android' | 'app' | 'tools',
      prefix: attrNameMatch[2],
    };
  }

  // 6. Typing opening XML tag: `<Text` or `<activity`
  const tagMatch = linePrefix.match(/<([A-Za-z0-9_.]*)$/);
  if (tagMatch) {
    return { kind: 'tagName', prefix: tagMatch[1] };
  }

  return undefined;
}

export class AndroidXmlCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly resourceIndex: AndroidResourceIndex) {}

  public provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] | undefined {
    const filePath = document.uri.fsPath;
    const isManifest = path.basename(filePath) === 'AndroidManifest.xml';
    const isResXml = /[\\/]res[\\/]/i.test(filePath);
    if (!isManifest && !isResXml) {
      return undefined;
    }

    const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
    const ctx = detectXmlCompletionContext(linePrefix);
    if (!ctx) {
      return undefined;
    }

    switch (ctx.kind) {
      case 'resourceEntry': {
        const entries = this.resourceIndex.getUniqueByType(ctx.resType);
        return entries.map((entry) => {
          const item = new vscode.CompletionItem(
            entry.name,
            entry.type === 'color'
              ? vscode.CompletionItemKind.Color
              : vscode.CompletionItemKind.Value
          );
          item.detail = entry.value ?? `@${entry.type}/${entry.name}`;
          item.documentation = new vscode.MarkdownString(
            `\`@${entry.type}/${entry.name}\`${entry.value ? ` = \`${entry.value}\`` : ''}\n\nDefined in \`${path.basename(entry.filePath)}\``
          );
          return item;
        });
      }

      case 'resourceType': {
        const items: vscode.CompletionItem[] = ALL_RESOURCE_TYPES.map((t) => {
          const item = new vscode.CompletionItem(`${t}/`, vscode.CompletionItemKind.Folder);
          item.detail = `Android ${t} resource`;
          item.command = { command: 'editor.action.triggerSuggest', title: 'Re-trigger completions' };
          return item;
        });
        const plusId = new vscode.CompletionItem('+id/', vscode.CompletionItemKind.Folder);
        plusId.detail = 'Declare a new Android view ID';
        items.unshift(plusId);
        return items;
      }

      case 'permission': {
        return ANDROID_PERMISSIONS.map((perm) => {
          const item = new vscode.CompletionItem(perm, vscode.CompletionItemKind.EnumMember);
          item.detail = 'Android Permission';
          return item;
        });
      }

      case 'attrValue': {
        const enumVals = ATTRIBUTE_ENUM_VALUES[ctx.attrName];
        const items: vscode.CompletionItem[] = [];
        if (enumVals) {
          for (const val of enumVals) {
            items.push(new vscode.CompletionItem(val, vscode.CompletionItemKind.EnumMember));
          }
        }
        if (ctx.attrName.startsWith('layout_constraint')) {
          const parentItem = new vscode.CompletionItem('parent', vscode.CompletionItemKind.Keyword);
          parentItem.detail = 'Constrain to parent ConstraintLayout';
          items.push(parentItem);
        }
        return items.length > 0 ? items : undefined;
      }

      case 'attrName': {
        const catalog = ctx.namespace === 'app' ? APP_ATTRIBUTES : ANDROID_ATTRIBUTES;
        return catalog.map((attr) => {
          const item = new vscode.CompletionItem(attr.name, vscode.CompletionItemKind.Property);
          item.detail = attr.detail;
          item.insertText = new vscode.SnippetString(`${attr.name}="$1"`);
          return item;
        });
      }

      case 'tagName': {
        const tags = isManifest ? MANIFEST_TAGS : LAYOUT_WIDGETS;
        return tags.map((tag) => {
          const item = new vscode.CompletionItem(tag.name, vscode.CompletionItemKind.Class);
          item.detail = tag.detail;
          return item;
        });
      }
    }
  }
}
