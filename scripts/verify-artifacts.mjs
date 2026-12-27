import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const [manifestPath, expectedRevision] = process.argv.slice(2);
if (!manifestPath || !expectedRevision) {
  console.error('Usage: node scripts/verify-artifacts.mjs release/artifacts.json <expected-git-revision>');
  process.exit(2);
}
const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8'));
if (manifest.revision !== expectedRevision) throw new Error(`Revision mismatch: manifest ${manifest.revision}, expected ${expectedRevision}`);
if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) throw new Error('Manifest has no artifacts');
for (const artifact of manifest.artifacts) {
  if (!artifact.platform || !artifact.kind || !artifact.path || !/^[a-f\d]{64}$/i.test(artifact.sha256 ?? '')) throw new Error(`Invalid artifact record: ${JSON.stringify(artifact)}`);
  const path = resolve(artifact.path);
  await access(path);
  const digest = createHash('sha256').update(await readFile(path)).digest('hex');
  if (digest !== artifact.sha256.toLowerCase()) throw new Error(`SHA-256 mismatch: ${artifact.path}`);
  console.log(`verified ${artifact.platform} ${artifact.kind} ${digest} ${artifact.path}`);
}
console.log(`Verified ${manifest.artifacts.length} artifacts for ${expectedRevision}`);
