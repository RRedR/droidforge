import * as vscode from 'vscode';

export interface RgbaColor {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
  a: number; // 0..1
}

/**
 * Parses Android hex color strings:
 * - `#RGB`
 * - `#ARGB`
 * - `#RRGGBB`
 * - `#AARRGGBB` (Android XML standard)
 * - `0xAARRGGBB` (Jetpack Compose `Color(0xFF6200EE)`)
 */
export function parseAndroidHexColor(raw: string): RgbaColor | undefined {
  const hex = raw.replace(/^(#|0x)/i, '');
  let a = 255;
  let r = 0;
  let g = 0;
  let b = 0;

  if (hex.length === 3) {
    r = parseInt(hex[0] + hex[0], 16);
    g = parseInt(hex[1] + hex[1], 16);
    b = parseInt(hex[2] + hex[2], 16);
  } else if (hex.length === 4) {
    a = parseInt(hex[0] + hex[0], 16);
    r = parseInt(hex[1] + hex[1], 16);
    g = parseInt(hex[2] + hex[2], 16);
    b = parseInt(hex[3] + hex[3], 16);
  } else if (hex.length === 6) {
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
  } else if (hex.length === 8) {
    a = parseInt(hex.slice(0, 2), 16);
    r = parseInt(hex.slice(2, 4), 16);
    g = parseInt(hex.slice(4, 6), 16);
    b = parseInt(hex.slice(6, 8), 16);
  } else {
    return undefined;
  }

  if ([a, r, g, b].some((v) => Number.isNaN(v))) {
    return undefined;
  }

  return { r: r / 255, g: g / 255, b: b / 255, a: a / 255 };
}

export function formatAndroidColor(color: RgbaColor, style: 'xml' | 'compose'): string {
  const toHex = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();

  const a = toHex(color.a);
  const r = toHex(color.r);
  const g = toHex(color.g);
  const b = toHex(color.b);

  if (style === 'compose') {
    return `Color(0x${a}${r}${g}${b})`;
  }
  return a === 'FF' ? `#${r}${g}${b}` : `#${a}${r}${g}${b}`;
}

export class AndroidColorProvider implements vscode.DocumentColorProvider {
  public provideDocumentColors(document: vscode.TextDocument): vscode.ColorInformation[] {
    const text = document.getText();
    const results: vscode.ColorInformation[] = [];

    if (document.languageId === 'kotlin') {
      // Jetpack Compose: Color(0xFF6200EE)
      const composeRegex = /\bColor\(\s*(0x[0-9A-Fa-f]{8})\s*\)/g;
      let match: RegExpExecArray | null;
      while ((match = composeRegex.exec(text)) !== null) {
        const parsed = parseAndroidHexColor(match[1]);
        if (!parsed) {
          continue;
        }
        const range = new vscode.Range(
          document.positionAt(match.index),
          document.positionAt(match.index + match[0].length)
        );
        results.push(
          new vscode.ColorInformation(
            range,
            new vscode.Color(parsed.r, parsed.g, parsed.b, parsed.a)
          )
        );
      }
      return results;
    }

    if (document.languageId === 'xml') {
      const xmlHexRegex = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{4}|[0-9A-Fa-f]{3})\b/g;
      let match: RegExpExecArray | null;
      while ((match = xmlHexRegex.exec(text)) !== null) {
        const parsed = parseAndroidHexColor(match[0]);
        if (!parsed) {
          continue;
        }
        const range = new vscode.Range(
          document.positionAt(match.index),
          document.positionAt(match.index + match[0].length)
        );
        results.push(
          new vscode.ColorInformation(
            range,
            new vscode.Color(parsed.r, parsed.g, parsed.b, parsed.a)
          )
        );
      }
    }

    return results;
  }

  public provideColorPresentations(
    color: vscode.Color,
    context: { document: vscode.TextDocument; range: vscode.Range }
  ): vscode.ColorPresentation[] {
    const rgba: RgbaColor = {
      r: color.red,
      g: color.green,
      b: color.blue,
      a: color.alpha,
    };

    if (context.document.languageId === 'kotlin') {
      const label = formatAndroidColor(rgba, 'compose');
      return [new vscode.ColorPresentation(label)];
    }

    const xmlHex = formatAndroidColor(rgba, 'xml');
    return [new vscode.ColorPresentation(xmlHex)];
  }
}
