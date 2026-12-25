# Buk native app setup

Buk now uses one Tauri 2 codebase for Windows and Android. The browser/PWA build remains available too.

## Automatic local JSON storage

- Windows desktop: `%LOCALAPPDATA%\BukApp\logbook-data.json`
- Android: private app-specific internal storage (`files/logbook-data.json` under Buk's application data directory). Android intentionally keeps this private rather than writing into shared storage that other apps can modify.
- Web/PWA: browser localStorage remains the local safety copy.

No local-file picker or local-file setup step is used. Native builds read the device JSON during startup and write it automatically after changes. The JSON is validated before replacement; a malformed existing backup is not overwritten on read.

## Requirements

- Node.js 20+
- Rust stable toolchain
- Windows: Visual Studio C++ Build Tools and WebView2 runtime
- Android: Android Studio, Android SDK, NDK, Java 17, and Rust Android targets

## Windows development/build

```bash
npm install
npm run tauri:dev
npm run tauri:build
```

The Windows JSON path is explicitly `%LOCALAPPDATA%\BukApp\logbook-data.json`.

## Android initialization/build

Run once after installing Android Studio and configuring the Android SDK:

```bash
npm install
npm run android:init
npm run android:dev
npm run android:build
```

Tauri generates the Gradle Android project in `src-tauri/gen/android`. Build/sign the resulting APK or AAB using the generated Android project/Gradle tooling. The Android JSON backup is kept in Buk's private app data directory; uninstalling the app may remove that private data, so keep cloud sync or export backups for recovery.

## Web/PWA

```bash
npm install
npm run build
```

Serve the generated `dist` directory over HTTPS (or localhost). The PWA continues to use browser storage and its service worker cache.

## Notes

The native wrapper scaffolding is included, but platform binaries are not prebuilt in this source archive. Google sign-in should be tested on the target WebView/platform; some Android OAuth providers require a native/deep-link OAuth flow rather than a popup flow.
