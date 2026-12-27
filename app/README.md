# Fieldnotes · Visual explainer

This app turns text you provide into a visual guide. It works from that text and does not add facts. Review the outline before printing. The built-in router sample is original and works offline.

## Local checks

From this directory:

```sh
npm ci
npm run typecheck
npm run build
node scripts/security-probe.mjs
npx playwright test
```

The Playwright browser check expects `@playwright/test` and a Chromium install to be supplied by the harness. It launches Vite without a Tauri global, checks the browser fallback, and fails on uncaught page errors or external requests. The two-page independent acceptance fixture is `tests/fixtures/router-two-page.md`.

`security-probe.mjs` checks application TypeScript/JavaScript for dynamic code execution, `innerHTML` assignment, hard-coded network URLs, and the runtime guard. It is a lightweight source probe; run the harness SAST checks as well.

## Native build recipes

The integrated worktree currently has no `src-tauri/tauri.conf.json`, Rust manifest, or Tauri CLI dependency, so these recipes become runnable after the harness integrates the native project files. Use the same revision and app source for every target:

```sh
npm ci
npm run build
npx tauri build --bundles dmg,app
npx tauri build --bundles msi,nsis
npx tauri android build --apk
npx tauri android build --aab
npx tauri ios build
```

Run macOS packaging on macOS, Windows packaging on Windows, and Android/iOS builds on supported hosts with the required SDKs and signing identities. Store produced files in a harness-controlled artifact directory. Do not commit credentials. Release signing, remote publishing, CI injection, and tags belong to the harness.

For standalone web delivery, publish the exact same `npm run build` output (`dist/`) through the harness's here.now path. No second source build or revision is acceptable. Record the deployed URL, source revision, and a smoke-test receipt in `release/acceptance.md`.

## Artifact verification

Create a harness-owned JSON manifest with a top-level `revision` and `artifacts` array. Each artifact entry has `platform`, `kind`, `path`, and the lowercase SHA-256 digest in `sha256`. Then run:

```sh
node scripts/verify-artifacts.mjs release/artifacts.json <git-revision>
```

The verifier checks revision equality, file availability, and digests. Qualification still requires opening/installing each downloaded package on its target platform and checking that it matches the manifest.
