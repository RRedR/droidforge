import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import {
  getMaxSupportedJavaMajor,
  parseGradleWrapperVersion,
  parseJavaMajorVersion,
  parseLocalPropertiesSdkDir,
} from '../src/core/sdkDetector';
import { isAndroidGradleProject } from '../src/core/workspaceDetector';
import {
  MODEL_END_MARKER,
  MODEL_START_MARKER,
  parseGradleModelOutput,
} from '../src/gradle/initScript';
import { parseAndroidManifest } from '../src/gradle/manifestParser';

describe('Manifest, SDK & Gradle Model Parsing', () => {
  it('extracts package and MAIN/LAUNCHER activity from AndroidManifest.xml', () => {
    const xml = `
      <?xml version="1.0" encoding="utf-8"?>
      <manifest xmlns:android="http://schemas.android.com/apk/res/android"
          package="com.example.demo">
        <application>
          <!-- <activity android:name=".CommentedOutActivity">
            <intent-filter>
              <action android:name="android.intent.action.MAIN" />
              <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
          </activity> -->
          <activity android:name=".SettingsActivity" />
          <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
              <action android:name="android.intent.action.MAIN" />
              <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
          </activity>
        </application>
      </manifest>
    `;

    const info = parseAndroidManifest(xml);
    expect(info.packageName).toBe('com.example.demo');
    expect(info.launcherActivity).toBe('.MainActivity');
  });

  it('parses escaped Windows sdk.dir from local.properties', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-ext-test-'));
    const propsPath = path.join(tmpDir, 'local.properties');
    fs.writeFileSync(
      propsPath,
      '# Auto-generated\nsdk.dir=C\\:\\\\Users\\\\dev\\\\AppData\\\\Local\\\\Android\\\\Sdk\n',
      'utf8'
    );

    expect(parseLocalPropertiesSdkDir(propsPath)).toBe(
      'C:\\Users\\dev\\AppData\\Local\\Android\\Sdk'
    );
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('detects Android Gradle project roots accurately', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-proj-test-'));
    fs.writeFileSync(path.join(tmpDir, 'settings.gradle.kts'), 'include(":app")', 'utf8');
    fs.mkdirSync(path.join(tmpDir, 'app'));
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'build.gradle.kts'),
      'plugins { id("com.android.application") }',
      'utf8'
    );

    expect(isAndroidGradleProject(tmpDir)).toBe(true);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('parses JSON model emitted by the Gradle init script', () => {
    const payload = {
      modules: [
        {
          name: 'app',
          gradlePath: ':app',
          projectDir: '/tmp/sample/app',
          type: 'application',
          namespace: 'com.example.sample',
          applicationId: 'com.example.sample',
          minSdk: 24,
          targetSdk: 35,
          compileSdk: 35,
          variants: [
            {
              name: 'debug',
              buildType: 'debug',
              flavors: [],
              applicationId: 'com.example.sample.debug',
              assembleTask: ':app:assembleDebug',
              installTask: ':app:installDebug',
            },
          ],
        },
      ],
    };

    const stdout = `> Task :androidKotlinExportModel\n${MODEL_START_MARKER}\n${JSON.stringify(payload)}\n${MODEL_END_MARKER}\nBUILD SUCCESSFUL`;
    const model = parseGradleModelOutput(stdout, '/tmp/sample', '/tmp/sample/gradlew');

    expect(model.modules).toHaveLength(1);
    expect(model.modules[0].gradlePath).toBe(':app');
    expect(model.modules[0].variants[0].assembleTask).toBe(':app:assembleDebug');
    expect(model.modules[0].variants[0].applicationId).toBe('com.example.sample.debug');
  });

  it('maps Gradle wrapper versions to max supported Java major versions', () => {
    expect(parseJavaMajorVersion('25.0.1')).toBe(25);
    expect(parseJavaMajorVersion('17.0.12')).toBe(17);
    expect(parseJavaMajorVersion('1.8.0_392')).toBe(8);

    expect(getMaxSupportedJavaMajor('7.5')).toBe(17);
    expect(getMaxSupportedJavaMajor('8.7')).toBe(21);
    expect(getMaxSupportedJavaMajor('9.0')).toBe(25);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gradle-wrapper-test-'));
    fs.mkdirSync(path.join(tmpDir, 'gradle', 'wrapper'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'gradle', 'wrapper', 'gradle-wrapper.properties'),
      'distributionUrl=https\\://services.gradle.org/distributions/gradle-7.5-bin.zip\n',
      'utf8'
    );
    expect(parseGradleWrapperVersion(tmpDir)).toBe('7.5');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
