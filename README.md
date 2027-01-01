# DroidForge — Android (Kotlin) Toolkit for VS Code

**DroidForge** brings a unified, lightweight Android (Kotlin) development workflow to Visual Studio Code — combining Gradle project sync, 1-click Build & Run, real-time ADB & Emulator management, Android XML/Resource intelligence, and local Kotlin/Java auto-imports in one cohesive extension.

---

## Features

### 1. Project Sync & 1-Click Build, Install & Run
- **Lightweight Gradle Sync**: Automatically discovers Android application and library modules, build variants (flavors & build types), `applicationId`, SDK versions, and launcher activities using a read-only Gradle init script (zero changes to your repository).
- **Status Bar & Sidebar Controls**: Switch active module, build variant, and target device in one click, then press **Run Android** to assemble the APK, install via ADB, and launch your main activity.
- **Native Problems Panel Diagnostics**: Surfaces `kotlinc`, `javac`, and `aapt2` build errors directly in VS Code's **Problems** panel with clickable file/line links.
- **Gradle-Aware JDK Selection**: Automatically reads `gradle-wrapper.properties` and picks a compatible installed JDK when your default `JAVA_HOME` is too new for an older Gradle version.

### 2. Real-Time ADB & Emulator (AVD) Manager
- **Zero-Polling Device Tracking**: Connects directly to the ADB server (`127.0.0.1:5037`, `host:track-devices`) for instant updates when physical devices or emulators connect/disconnect.
- **AVD Controls**: List installed Android Virtual Devices with API level & ABI details, and launch with **Normal Boot**, **Cold Boot**, or **Wipe Data**.
- **Quick Device Actions**: Stop running emulators, capture and open device screenshots directly in VS Code, and open colorized **Logcat** terminals for any connected device.

### 3. Android XML, Resource & Project Symbol Intelligence
- **Live Android Resource Indexing**: Incrementally indexes `res/` across all modules (`strings.xml`, `colors.xml`, `dimens.xml`, `styles.xml`, `drawable/`, `layout/`, `mipmap/`, `@+id/`, etc.).
- **Android XML Autocomplete**:
  - Resource references (`@string/`, `@color/`, `@dimen/`, `@drawable/`, `@id/`, `@+id/`, `@style/`, `@layout/`).
  - `AndroidManifest.xml` tags and standard `android.permission.*` constants.
  - Layout XML widgets (`ConstraintLayout`, `RecyclerView`, Material components, etc.) and `android:` / `app:` attributes & enum values.
- **Kotlin `R.*` Autocomplete, Hover & Go-to-Definition**:
  - Autocomplete `R.string.`, `R.drawable.`, `R.color.`, `R.id.`, `R.layout.`, and more.
  - Hover over `R.string.app_name` or `@string/app_name` to preview values across default and locale qualifiers.
  - Press **`F12`** / **`Ctrl+Click`** to jump directly to the XML declaration or resource file.
- **Local Project Imports & Auto-Import**:
  - Indexes Kotlin and Java classes, interfaces, objects, enums, and top-level functions across all modules (including external `projectDir` modules).
  - Provides `import` statement completion, automatic `import` insertion when completing local classes from another package, and Go-to-Definition.
- **Inline Color Pickers**: Interactive color swatches for Android XML `#AARRGGBB` / `#RRGGBB` and Jetpack Compose `Color(0xAARRGGBB)` literals.

### 4. Environment & SDK Doctor
- Automatically detects `ANDROID_HOME` / `local.properties`, JDK (`JAVA_HOME`, Android Studio JBR, `~/.jdks`, system JDKs), `adb`, `emulator`, and `cmdline-tools`.
- Displays a live health checklist in the **Environment & SDK** sidebar view with click-to-fix actions.

---

## Requirements & Recommended Companion

1. **Android SDK** (with `platform-tools` for `adb`, and optionally `emulator` for AVDs).
2. **JDK 17+** (or a JDK compatible with your project's Gradle version).
3. **Recommended Companion — Kotlin by JetBrains (`jetbrains.kotlin-server`)**:
   - DroidForge pairs with JetBrains' official Kotlin Language Server for full Kotlin semantic completion, type checking, refactoring, and Android SDK / Compose APIs.
   - If not installed, DroidForge will show a one-click install action in the **Environment & SDK** sidebar.

---

## Getting Started

1. Install **DroidForge** (and **Kotlin by JetBrains** for full Kotlin language support).
2. Open the root folder of any Android Gradle project (the folder containing `settings.gradle` or `settings.gradle.kts`).
3. Click the **DroidForge** icon in the Activity Bar on the left:
   - Check **Environment & SDK** to verify your Android SDK and JDK are detected.
   - Pick a device or launch an AVD under **Devices & Emulators**.
   - Click **Run Android** in the bottom-left Status Bar (or the play button in **Project & Variants**) to build, install, and launch your app.

---

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and search for **`Android:`**:

| Command | Description |
| :--- | :--- |
| `Android: Check Environment (Doctor)` | Inspect Android SDK, JDK, ADB, Emulator, and Kotlin LSP status |
| `Android: Sync Gradle Project` | Sync Android modules, build variants, and application IDs |
| `Android: Select Module` | Switch the active Android Gradle module |
| `Android: Select Build Variant` | Switch the active build variant (e.g. `debug`, `release`, flavors) |
| `Android: Select Target Device` | Choose an online device/emulator or launch an AVD |
| `Android: Build APK` | Assemble the APK for the selected module and variant |
| `Android: Build & Run` | Build APK, install via ADB, and launch the default activity |
| `Android: Cancel Active Build` | Stop an in-progress Gradle build |
| `Android: Launch Emulator (AVD)` | Launch an Android Virtual Device |
| `Android: Cold Boot Emulator` | Launch an AVD without snapshot load |
| `Android: Wipe Emulator Data` | Wipe user data and launch an AVD |
| `Android: Stop Emulator` | Shut down a running emulator |
| `Android: Take Device Screenshot` | Capture and open a PNG screenshot from the target device |
| `Android: Open Filtered Logcat` | Open a colorized `adb logcat` terminal for the target device |
| `Android: Run Gradle Task` | Run any Gradle task in the workspace |
| `Android: Install Recommended Kotlin LSP` | Install `jetbrains.kotlin-server` in one click |

---

## Extension Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `androidKotlin.sdkPath` | `""` | Custom Android SDK path (leave empty to auto-detect) |
| `androidKotlin.jdkPath` | `""` | Custom JDK home path for Gradle builds (leave empty for Gradle-aware auto-detection) |
| `androidKotlin.adbHost` | `"127.0.0.1"` | ADB server hostname |
| `androidKotlin.adbPort` | `5037` | ADB server TCP port |
| `androidKotlin.autoSyncOnOpen` | `true` | Automatically sync the Gradle project model when opening a workspace without a cached model |
| `androidKotlin.extraGradleArgs` | `[]` | Extra CLI arguments passed to Gradle (e.g. `["--offline", "--stacktrace"]`) |
| `androidKotlin.recommendKotlinLsp` | `true` | Prompt to install `jetbrains.kotlin-server` when not installed |

---

## Troubleshooting

- **Gradle sync fails with `Unsupported class file major version`**: Your project's Gradle version is older than your default JDK. DroidForge auto-selects a compatible installed JDK when available; otherwise install JDK 17 and set `androidKotlin.jdkPath` (or `org.gradle.java.home` in `gradle.properties`).
- **Kotlin stdlib / Android SDK completions not showing in `.kt` files**: Ensure **Kotlin by JetBrains** (`jetbrains.kotlin-server`) is installed and that your project uses a modern Android Gradle Plugin (AGP 8+ / Gradle 8+).
- **No devices detected**: Run `Android: Check Environment (Doctor)` to verify `adb` is found under `platform-tools`, and ensure USB Debugging is enabled on physical devices.

---

## Contributing

Interested in building DroidForge from source or contributing? See [DEVELOPMENT.md](DEVELOPMENT.md).
