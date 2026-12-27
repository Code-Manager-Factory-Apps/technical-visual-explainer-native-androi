# Technical Visual Explainer

Offline-first Tauri v2 app source. The Vite web build is also the standalone browser app. Browser persistence and document/export APIs use web fallbacks; native ports are intended to run only after checking the Tauri runtime marker.

## Local checks

Run from this directory:

```sh
npm ci
npm run build
node scripts/security-probe.mjs
npx playwright test --config playwright.config.ts
```

The build harness must provide `@playwright/test` and a compatible browser for the Playwright command. Browser coverage currently exercises the standalone no-Tauri startup and paste entry point. End-to-end generation, export/PDF print layout, and two-device pairing still need acceptance coverage and real device execution.

## Platform build recipes

Use the same full Git revision for every output. These recipes require a complete `src-tauri/` project and platform toolchains. Keep signing credentials in the harness secret store; never commit them.

| Target | Recipe on a configured builder | Output to verify |
| --- | --- | --- |
| Android APK | `cargo tauri android build --apk` | APK |
| Android AAB | `cargo tauri android build --aab` | AAB |
| iOS | `cargo tauri ios build` | Signed IPA from Xcode archive/export |
| macOS | `cargo tauri build --target aarch64-apple-darwin` and `x86_64-apple-darwin` as required | DMG/app bundle for each supported architecture |
| Windows | `cargo tauri build --target x86_64-pc-windows-msvc` | MSI or NSIS installer |

The commands above are recipes, not build receipts. The present lane has icons but no `src-tauri/Cargo.toml`, `tauri.conf.json`, capabilities, or generated mobile projects, so platform builds cannot be qualified here. iOS/macOS signing and physical device checks require Apple tooling and credentials; Android device/install checks require an emulator or device. Report any unavailable item as pending.

## Release handoff

The harness owns CI injection, remote publication, release tagging, and final artifact links. Build one revision, attach output packages and record full-revision provenance, then fill `release/artifacts.json` using `release/artifact-manifest.template.json`. Verify downloaded copies with:

```sh
node scripts/verify-artifacts.mjs release/artifacts.json
```

Deploy the same built `dist/` to here.now and record its URL and observed revision. Open the public URL in a clean browser profile with no Tauri global, check offline reload after first load, and compare the reported asset revision with the native build revision. Do not mark the web row qualified without a reachable link and a matching revision.

## Integrated receipt for this lane

Observed on 2026-12-27 UTC, source revision `65757ed8a55db7f01448446774d269010113dc19` before this slice's documentation and checks:

| Check | Result | Evidence |
| --- | --- | --- |
| `npm ci` | Pass | 15 packages installed; audit reported 0 vulnerabilities. npm blocked the esbuild install script under its current install-script policy. |
| `npm run build` | Fail | `src/art/art.test.ts` lacks Node type declarations (`node:fs`, `node:path`, `node:url`, `Buffer`); `src/decode/index.ts:138` calls `push` on `readonly string[]`. |
| Existing Node tests | Partial | 15 passed; `src/workspace/project-editor.test.mjs` could not resolve extensionless `src/theme/icons` import under Node's native TS stripping. |
| Security probe | Pending | Run `node scripts/security-probe.mjs` in the release build job. This is a focused static probe, not a SAST replacement. |
| Playwright | Pending | Runner/browser are not installed in the app lockfile or this lane. |
| Android/iOS/macOS/Windows builds | Pending | Tauri project configuration and platform build outputs are absent. |
| Downloaded package hashes and here.now | Pending | No artifact links or here.now deployment were supplied to this lane. |

## Artifact verification matrix

| Artifact | Revision match | Install/open check | SHA-256 verified | Public link | State |
| --- | --- | --- | --- | --- | --- |
| Android APK | Pending | Pending | Pending | Pending | Pending |
| Android AAB | Pending | Pending | Pending | Pending | Pending |
| iOS IPA | Pending | Pending | Pending | Pending | Pending |
| macOS installer | Pending | Pending | Pending | Pending | Pending |
| Windows installer | Pending | Pending | Pending | Pending | Pending |
| here.now web build | Pending | Pending | N/A | Pending | Pending |

For every package, record source revision, downloaded filename, byte size, SHA-256, signer/team identity where available, install/open result, and public link in the release handoff. Compare downloaded files to the manifest digest, not only to a CI upload checksum. The here.now build must be generated from the same commit and pass browser fallback plus offline reload checks.
