import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = new URL('../src/', import.meta.url);
const files = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (/\.(?:ts|js)$/.test(entry.name)) files.push(path);
  }
}
await walk(root.pathname);
const failures = [];
for (const path of files) {
  const source = await readFile(path, 'utf8');
  const checks = [
    [/\beval\s*\(/, 'eval call'],
    [/\bnew\s+Function\s*\(/, 'dynamic Function constructor'],
    [/\.innerHTML\s*=/, 'innerHTML assignment'],
    [/https?:\/\/(?!www\.w3\.org|192\.168\.1\.1)/i, 'hard-coded network URL'],
  ];
  for (const [pattern, name] of checks) if (pattern.test(source)) failures.push(`${path}: ${name}`);
}
const gate = await readFile(new URL('../src/runtime/native-gate.ts', import.meta.url), 'utf8');
if (!gate.includes("typeof window !== 'undefined'") || !gate.includes("'__TAURI_INTERNALS__' in window")) {
  failures.push('runtime/native-gate.ts: required native runtime guard is missing');
}
const compose = await readFile(new URL('../src/runtime/compose.ts', import.meta.url), 'utf8');
const nativePorts = await readFile(new URL('../src/runtime/tauri-ports.ts', import.meta.url), 'utf8');
if (!compose.includes('if (!isTauriRuntime()) return createBrowserPorts()') || !compose.includes("import('./tauri-ports')")) {
  failures.push('runtime/compose.ts: browser fallback or guarded native import is missing');
}
if ((nativePorts.match(/\binvoke\s*(?:<[^>]+>)?\s*\(/g) ?? []).length > 0 && !nativePorts.includes('if (!isTauriRuntime())')) {
  failures.push('runtime/tauri-ports.ts: native invoke lacks a runtime fallback guard');
}
if (failures.length) {
  console.error(`Security probe failed:\n${failures.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`Security probe passed: ${files.length} source files scanned; no eval, Function, innerHTML assignment, or hard-coded network URL found.`);
}
