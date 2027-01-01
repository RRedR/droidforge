import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}));

import { formatAndroidColor, parseAndroidHexColor } from '../src/language/colorProvider';
import { extractResourceReferenceAtPosition } from '../src/language/definitionAndHoverProvider';
import { detectKotlinResourceContext } from '../src/language/kotlinResourceProvider';
import {
  parseSourceSymbols,
  ProjectSymbolIndex,
} from '../src/language/projectSymbolIndex';
import {
  analyzeDocumentImports,
  detectImportStatementPrefix,
  needsAutoImport,
} from '../src/language/projectSymbolProvider';
import {
  AndroidResourceIndex,
  parseLayoutIds,
  parseValuesXml,
} from '../src/language/resourceIndex';
import { detectXmlCompletionContext } from '../src/language/xmlCompletionProvider';

describe('Android Language & Resource Intelligence', () => {
  it('parses values XML resources with exact line numbers', () => {
    const xml = [
      '<resources>',
      '    <!-- <string name="commented">ignore</string> -->',
      '    <string name="app_name">DroidForge &amp; Friends</string>',
      '    <color name="primary">#FF6200EE</color>',
      '    <dimen name="padding_md">16dp</dimen>',
      '    <style name="Theme.Demo" parent="Theme.Material3.DayNight" />',
      '    <item type="id" name="custom_view_id" />',
      '</resources>',
    ].join('\n');

    const entries = parseValuesXml(xml, '/app/src/main/res/values/strings.xml', 'app');
    expect(entries).toHaveLength(5);

    const appName = entries.find((e) => e.name === 'app_name');
    expect(appName).toMatchObject({
      type: 'string',
      value: 'DroidForge & Friends',
      line: 3,
    });

    const primary = entries.find((e) => e.name === 'primary');
    expect(primary).toMatchObject({ type: 'color', value: '#FF6200EE', line: 4 });

    const customId = entries.find((e) => e.name === 'custom_view_id');
    expect(customId).toMatchObject({ type: 'id', line: 7 });
  });

  it('extracts @+id declarations from layout XML', () => {
    const layout = [
      '<LinearLayout>',
      '    <TextView android:id="@+id/title_text" />',
      '    <Button android:id="@+id/submit_btn" />',
      '</LinearLayout>',
    ].join('\n');

    const ids = parseLayoutIds(layout, '/app/src/main/res/layout/activity_main.xml');
    expect(ids.map((i) => ({ name: i.name, line: i.line }))).toEqual([
      { name: 'title_text', line: 2 },
      { name: 'submit_btn', line: 3 },
    ]);
  });

  it('indexes a full res/ directory and prioritizes default qualifiers', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-res-index-'));
    fs.mkdirSync(path.join(tmpDir, 'values'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'values-he'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'drawable-xhdpi'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'layout'), { recursive: true });

    fs.writeFileSync(
      path.join(tmpDir, 'values', 'strings.xml'),
      '<resources><string name="hello">Hello</string></resources>',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'values-he', 'strings.xml'),
      '<resources><string name="hello">שלום</string></resources>',
      'utf8'
    );
    fs.writeFileSync(path.join(tmpDir, 'drawable-xhdpi', 'btn_bg.9.png'), '', 'utf8');
    fs.writeFileSync(
      path.join(tmpDir, 'layout', 'activity_main.xml'),
      '<FrameLayout><View android:id="@+id/root_box" /></FrameLayout>',
      'utf8'
    );

    const index = new AndroidResourceIndex();
    index.indexResDirectory(tmpDir, 'app');

    const uniqueStrings = index.getUniqueByType('string');
    expect(uniqueStrings).toHaveLength(1);
    expect(uniqueStrings[0].value).toBe('Hello');

    const allDefs = index.findDefinitions('string', 'hello');
    expect(allDefs).toHaveLength(2);
    expect(allDefs[0].qualifier).toBeUndefined();
    expect(allDefs[1].qualifier).toBe('he');

    expect(index.getUniqueByType('drawable').map((d) => d.name)).toEqual(['btn_bg']);
    expect(index.getUniqueByType('layout').map((l) => l.name)).toEqual(['activity_main']);
    expect(index.getUniqueByType('id').map((i) => i.name)).toEqual(['root_box']);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('detects Android XML completion contexts accurately', () => {
    expect(detectXmlCompletionContext('android:text="@string/app_')).toEqual({
      kind: 'resourceEntry',
      resType: 'string',
      prefix: 'app_',
    });
    expect(detectXmlCompletionContext('android:text="@')).toEqual({
      kind: 'resourceType',
      prefix: '',
    });
    expect(
      detectXmlCompletionContext('<uses-permission android:name="android.permission.INT')
    ).toEqual({
      kind: 'permission',
      prefix: 'android.permission.INT',
    });
    expect(detectXmlCompletionContext('android:layout_width="ma')).toEqual({
      kind: 'attrValue',
      attrName: 'layout_width',
      prefix: 'ma',
    });
    expect(detectXmlCompletionContext('    app:layout_constraint')).toEqual({
      kind: 'attrName',
      namespace: 'app',
      prefix: 'layout_constraint',
    });
    expect(detectXmlCompletionContext('    <Text')).toEqual({
      kind: 'tagName',
      prefix: 'Text',
    });
  });

  it('detects Kotlin R.* contexts and cross-language resource references', () => {
    expect(detectKotlinResourceContext('val s = getString(R.')).toEqual({
      kind: 'resourceType',
    });
    expect(detectKotlinResourceContext('val s = getString(R.string.app_')).toEqual({
      kind: 'resourceEntry',
      resType: 'string',
      prefix: 'app_',
    });
    expect(detectKotlinResourceContext('com.example.R.drawable.ic_')).toEqual({
      kind: 'resourceEntry',
      resType: 'drawable',
      prefix: 'ic_',
    });

    const ktLine = 'textView.setText(R.string.app_name)';
    expect(extractResourceReferenceAtPosition(ktLine, 22)).toMatchObject({
      type: 'string',
      name: 'app_name',
    });

    const xmlLine = 'android:textColor="@color/primary_dark"';
    expect(extractResourceReferenceAtPosition(xmlLine, 25)).toMatchObject({
      type: 'color',
      name: 'primary_dark',
    });
  });

  it('parses and formats Android XML and Jetpack Compose hex colors', () => {
    const parsed = parseAndroidHexColor('0x806200EE');
    expect(parsed).toBeDefined();
    expect(Math.round(parsed!.a * 255)).toBe(0x80);
    expect(Math.round(parsed!.r * 255)).toBe(0x62);
    expect(Math.round(parsed!.g * 255)).toBe(0x00);
    expect(Math.round(parsed!.b * 255)).toBe(0xee);

    expect(formatAndroidColor(parsed!, 'compose')).toBe('Color(0x806200EE)');
    expect(formatAndroidColor(parsed!, 'xml')).toBe('#806200EE');

    const opaque = parseAndroidHexColor('#FF6200EE')!;
    expect(formatAndroidColor(opaque, 'xml')).toBe('#6200EE');
  });

  it('parses Kotlin and Java top-level classes, interfaces, objects, and functions', () => {
    const ktSource = [
      'package com.google.mlkit.samples.nl.translate.kotlin',
      '',
      '/* class CommentedOut */',
      'class TranslateFragment : Fragment() {',
      '  class NestedShouldBeIgnored',
      '}',
      'data class TranslationResult(val text: String)',
      'object TranslationHelper {}',
      'fun formatLanguage(code: String): String = code',
      'private fun secretHelper() {}',
    ].join('\n');

    const ktSymbols = parseSourceSymbols(ktSource, '/app/src/main/java/TranslateFragment.kt', 'app');
    expect(ktSymbols.map((s) => `${s.kind}:${s.fqn}@${s.line}`)).toEqual([
      'class:com.google.mlkit.samples.nl.translate.kotlin.TranslateFragment@4',
      'class:com.google.mlkit.samples.nl.translate.kotlin.TranslationResult@7',
      'object:com.google.mlkit.samples.nl.translate.kotlin.TranslationHelper@8',
      'function:com.google.mlkit.samples.nl.translate.kotlin.formatLanguage@9',
    ]);

    const javaSource = [
      'package com.google.mlkit.samples.nl.translate.java;',
      'public class TranslateViewModel extends AndroidViewModel {',
      '}',
    ].join('\n');

    const javaSymbols = parseSourceSymbols(javaSource, '/app/src/main/java/TranslateViewModel.java', 'app');
    expect(javaSymbols).toHaveLength(1);
    expect(javaSymbols[0]).toMatchObject({
      name: 'TranslateViewModel',
      fqn: 'com.google.mlkit.samples.nl.translate.java.TranslateViewModel',
      kind: 'class',
      line: 2,
    });
  });

  it('analyzes imports and auto-import requirements accurately', () => {
    const doc = [
      'package com.example.ui',
      '',
      'import android.os.Bundle',
      'import com.example.model.*',
      '',
      'class MainActivity',
    ].join('\n');

    const info = analyzeDocumentImports(doc);
    expect(info.packageName).toBe('com.example.ui');
    expect(info.insertLine).toBe(4);

    expect(detectImportStatementPrefix('import com.google.ml')).toBe('com.google.ml');
    expect(detectImportStatementPrefix('import ')).toBe('');
    expect(detectImportStatementPrefix('val x = 1')).toBeUndefined();

    const samePkgSym = {
      name: 'OtherScreen',
      packageName: 'com.example.ui',
      fqn: 'com.example.ui.OtherScreen',
      kind: 'class' as const,
      filePath: '/a.kt',
      line: 1,
      column: 1,
    };
    const wildcardSym = {
      name: 'User',
      packageName: 'com.example.model',
      fqn: 'com.example.model.User',
      kind: 'class' as const,
      filePath: '/b.kt',
      line: 1,
      column: 1,
    };
    const otherPkgSym = {
      name: 'TranslateViewModel',
      packageName: 'com.example.vm',
      fqn: 'com.example.vm.TranslateViewModel',
      kind: 'class' as const,
      filePath: '/c.kt',
      line: 1,
      column: 1,
    };

    expect(needsAutoImport(info, samePkgSym)).toBe(false);
    expect(needsAutoImport(info, wildcardSym)).toBe(false);
    expect(needsAutoImport(info, otherPkgSym)).toBe(true);
  });

  it('indexes Kotlin/Java source directories across modules', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-sym-index-'));
    const pkgDir = path.join(tmpDir, 'com', 'example');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, 'EntryChoiceActivity.kt'),
      'package com.example\nclass EntryChoiceActivity\n',
      'utf8'
    );

    const index = new ProjectSymbolIndex();
    index.indexSourceDirectory(tmpDir, 'app');

    expect(index.findByName('EntryChoiceActivity')).toHaveLength(1);
    expect(index.findByFqn('com.example.EntryChoiceActivity')).toHaveLength(1);
    expect(index.getAllPackages()).toEqual(['com.example']);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
