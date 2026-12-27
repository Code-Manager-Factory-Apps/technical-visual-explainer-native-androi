# Integrated acceptance and release readiness

## Receipt

Lane checkout HEAD at receipt time: `206c76432a6207feb4eb95b777a7aa58331bb3ae` (the acceptance files in this lane are working-tree changes and must be included before the harness assigns a release revision).

| Check | Receipt | Result |
| --- | --- | --- |
| `npm ci` | completed; 15 packages installed, audit reported 0 vulnerabilities | Pass |
| `npm run build` | TypeScript failed: test imports lack Node declarations (`node:fs`, `node:path`, `node:url`, `Buffer`); `src/decode/index.ts:138` mutates a readonly string array | Blocked |
| Existing Node tests | 24 passed; `src/workspace/project-editor.test.mjs` failed to resolve extensionless `src/theme/icons` import | Blocked |
| `node scripts/security-probe.mjs` | scanned 69 source files; no flagged dynamic execution, `innerHTML` assignment, hard-coded network URL, or missing native gate | Pass (source probe only) |
| Playwright browser smoke | not run; Playwright dependency/browser is not installed in this lane | Pending harness |
| Native package builds | not run; Tauri config, Rust project manifest, CLI and platform SDKs are absent from this integrated checkout | Pending integration/toolchains |
| Downloaded package install and launch | no release package URLs or files supplied | Pending artifacts |
| here.now build qualification | no deployed URL supplied | Pending publication |

The Node test command used was `node --test src/**/*.test.mjs src/**/*.test.ts`; it executed the JavaScript tests and the TypeScript art test before the project-editor module resolution error. The TypeScript build failures must be resolved by their owning slices before this receipt can become a release pass.

## Artifact verification matrix

Fill each evidence cell with the tested package URL or local artifact path, SHA-256, source revision, target OS/version, and install/launch result. Artifact names are examples of expected deliverables; actual bundle naming is platform/toolchain dependent.

| Target | Expected downloadable deliverable | Same-revision digest and install evidence | Status |
| --- | --- | --- | --- |
| Android | APK and/or AAB | No artifact or signing evidence supplied | Pending |
| iOS | signed IPA / harness distribution package | No artifact, signing identity, or device evidence supplied | Pending |
| macOS | DMG or app archive | No artifact or signing/notarization evidence supplied | Pending |
| Windows | MSI or NSIS installer | No artifact or signing evidence supplied | Pending |
| here.now web | deployed standalone `dist/` | No URL or deployed revision supplied | Pending |

## Harness handoff

1. Integrate this lane and assign the resulting immutable revision.
2. Resolve and rerun the blocked build and test receipts, then run `node scripts/security-probe.mjs` and `npx playwright test`.
3. Build all platform packages and standalone web output from that exact revision. Record signing availability; keep unavailable signing or device checks pending.
4. Download the published packages, populate the artifact manifest, and run `node scripts/verify-artifacts.mjs release/artifacts.json <revision>`.
5. Install and launch each package on its target, and test the here.now URL against the same revision. Add evidence to the matrix.
6. Harness owns CI injection, remote publication, and tagging.
