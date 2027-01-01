# DroidForge — Developer & Architecture Guide

This document is for contributors developing, testing, and releasing the **DroidForge** VS Code extension. For end-user installation and usage instructions, see [README.md](README.md).

## Project Structure

```text
android-extension/
├── package.json                      # VS Code extension manifest, commands, views, settings
├── esbuild.mjs                       # Fast esbuild bundler (outputs dist/extension.js)
├── src/
│   ├── extension.ts                  # Activation, command wiring, watchers
│   ├── core/
│   │   ├── types.ts                  # Shared domain types
│   │   ├── processRunner.ts          # Cross-platform process spawning & tree-kill cancellation
│   │   ├── sdkDetector.ts            # Android SDK, Gradle-aware JDK, ADB, Emulator & Kotlin LSP doctor
│   │   ├── workspaceDetector.ts      # Android Gradle project root detection
│   │   └── stateManager.ts           # Single source of truth for project/variant/device state
│   ├── adb/
│   │   ├── adbProtocol.ts            # Native TCP ADB wire protocol client (127.0.0.1:5037)
│   │   ├── adbService.ts             # Device enrichment, APK install, launch, screenshot, tracking
│   │   └── avdManager.ts             # AVD listing, config.ini parsing, launch/cold-boot/wipe
│   ├── gradle/
│   │   ├── initScript.ts             # Read-only Gradle init script & JSON model parser/cache
│   │   ├── manifestParser.ts         # AndroidManifest.xml package & launcher activity parser
│   │   ├── problemMatcher.ts         # kotlinc / javac / aapt2 diagnostics parser
│   │   └── gradleRunner.ts           # Gradle wrapper execution, APK lookup & diagnostics
│   ├── language/
│   │   ├── resourceIndex.ts          # Incremental res/ indexer (values, layouts, drawables, @+id)
│   │   ├── xmlCatalog.ts             # Manifest tags, permissions, layout widgets & attributes
│   │   ├── xmlCompletionProvider.ts  # Android XML completion provider
│   │   ├── kotlinResourceProvider.ts # Kotlin R.<type>.<name> completion provider
│   │   ├── projectSymbolIndex.ts     # Incremental Kotlin/Java top-level symbol indexer
│   │   ├── projectSymbolProvider.ts  # Import autocomplete, auto-import & Go-to-Definition
│   │   ├── definitionAndHoverProvider.ts # Cross-language R.* / @*/* Go-to-Definition & Hover
│   │   └── colorProvider.ts          # XML #AARRGGBB & Compose Color(0xAARRGGBB) color pickers
│   └── views/
│       ├── projectTreeView.ts        # Project & Variants sidebar view
│       ├── deviceTreeView.ts         # Devices & Emulators sidebar view
│       ├── doctorTreeView.ts         # Environment & SDK sidebar view
│       └── statusBar.ts              # Status bar quick-pickers & Run/Cancel button
├── test/                             # Vitest unit tests
└── .github/workflows/
    ├── ci.yml                        # Cross-platform CI (Ubuntu, Windows, macOS) + VSIX artifact
    └── release.yml                   # Tag-triggered GitHub Release & optional Marketplace publish
```

## Local Setup & Commands

```bash
npm install
npm run typecheck   # TypeScript type-checking (tsc --noEmit)
npm run build       # Bundle extension host into dist/extension.js
npm run watch       # Rebuild automatically on file changes
npm test            # Run Vitest unit tests
```

## Running & Debugging Locally

### Option A: Extension Development Host (F5)
1. Open this repository in VS Code.
2. Press **F5** to launch an Extension Development Host with DroidForge loaded.
3. Open any Android (Kotlin) Gradle project in the host window.

### Option B: Local `.vsix` Install (Recommended when testing alongside `Kotlin by JetBrains`)
Because `jetbrains.kotlin-server` can hang when launched under an F5 Extension Development Host debugger, test both extensions together in a regular VS Code window by packaging and installing locally:

```bash
npx @vscode/vsce package
code --install-extension droidforge-*.vsix
```

Then reload VS Code (`Ctrl+Shift+P` → `Developer: Reload Window`).

## Releasing

1. Bump `"version"` in `package.json` (SemVer `X.Y.Z`).
2. Commit and push to `main`.
3. Create and push a matching Git tag:
   ```bash
   git tag v0.1.1
   git push origin v0.1.1
   ```
   `.github/workflows/release.yml` will verify tests, build a minified production bundle, attach the `.vsix` to a GitHub Release, and publish to the VS Code Marketplace if `VSCE_PAT` is configured.
