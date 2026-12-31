import { describe, expect, it } from 'vitest';
import { parseBuildProblems } from '../src/gradle/problemMatcher';

describe('Gradle & Kotlin Problem Matcher', () => {
  it('parses modern kotlinc URI errors and warnings', () => {
    const output = [
      'e: file:///C:/projects/app/src/main/java/com/example/MainActivity.kt:24:13 Unresolved reference: fooBar',
      'w: file:///C:/projects/app/src/main/java/com/example/MainActivity.kt:10:5 Parameter "x" is never used',
    ].join('\n');

    const problems = parseBuildProblems(output);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatchObject({
      line: 24,
      column: 13,
      severity: 'error',
      message: 'Unresolved reference: fooBar',
      source: 'kotlinc',
    });
    expect(problems[0].filePath).toContain('MainActivity.kt');
    expect(problems[1].severity).toBe('warning');
  });

  it('parses legacy kotlinc, javac, and aapt2 errors', () => {
    const output = [
      'e: C:\\work\\app\\Main.kt: (12, 5): Type mismatch: inferred type is String but Int was expected',
      '/work/app/Helper.java:42: error: cannot find symbol',
      '/work/app/src/main/res/layout/activity_main.xml:15: AAPT: error: resource color/missing not found.',
    ].join('\n');

    const problems = parseBuildProblems(output);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatchObject({
      line: 12,
      column: 5,
      severity: 'error',
      source: 'kotlinc',
    });
    expect(problems[1]).toMatchObject({
      line: 42,
      severity: 'error',
      source: 'javac',
    });
    expect(problems[2]).toMatchObject({
      line: 15,
      severity: 'error',
      source: 'aapt2',
    });
  });

  it('deduplicates repeated compiler diagnostics', () => {
    const line = 'e: file:///tmp/Test.kt:5:1 Syntax error';
    const problems = parseBuildProblems(`${line}\n${line}`);
    expect(problems).toHaveLength(1);
  });
});
