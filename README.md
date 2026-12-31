# DroidForge — Android (Kotlin) Toolkit

A unified, lightweight VS Code extension for Android (Kotlin) development.

## Implemented Features (Phase 0 + Phase 1 + Phase 2)

- **SDK & Environment Doctor**: Auto-detects `ANDROID_HOME` / `local.properties`, Gradle-version-compatible JDKs (`JAVA_HOME`, Android Studio JBR, installed JDKs), `adb`, `emulator`, and `cmdline-tools`.
- **Recommended Kotlin LSP Companion**: Integrates with **Kotlin by JetBrains** (`jetbrains.kotlin-server`) with a 1-click install prompt when missing.
- **Android XML & Resource Autocomplete (Phase 2)**:
  - Live incremental indexing of `res/` across modules (`strings.xml`, `colors.xml`, `dimens.xml`, `styles.xml`, `drawable/`, `layout/`, `mipmap/`, `@+id/`).
  - Autocomplete for `@string/`, `@color/`, `@drawable/`, `@id/`, `AndroidManifest.xml` tags & `android.permission.*`, and Layout XML widgets & `android:`/`app:` attributes.
  - Kotlin `R.<type>.<name>` autocomplete, hover value previews, and cross-language Go-to-Definition (`F12` / `Ctrl+Click`) straight to XML resources.
  - Inline color swatches and pickers for Android XML `#AARRGGBB` and Jetpack Compose `Color(0xAARRGGBB)`.
- **Real-time ADB & AVD Manager**: Connects directly to the ADB TCP server (`127.0.0.1:5037`, `host:track-devices`) for instant device updates, plus AVD launch (normal, cold boot, wipe data), stop emulator, screenshots, and colorized Logcat terminal.
- **Lightweight Gradle Project Sync**: Uses a read-only injected Gradle init script (no changes to your repo) to extract AGP modules, build variants, `applicationId`, SDK versions, and launcher activities, with local caching.
- **1-Click Build & Run**: Status bar & sidebar controls to select module/variant/device, assemble APKs, install via ADB, launch the main activity, and surface `kotlinc`/`javac`/`aapt2` errors directly in the VS Code Problems panel.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

Press **F5** in VS Code to launch an Extension Development Host with this extension loaded, then open any Kotlin Android Gradle project.
