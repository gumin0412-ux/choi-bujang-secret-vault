import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { policyFiles, policyRevision, sha256 } from '../scripts/recovery-policy.mjs';

// Read immutable public Git blobs, even when testing a damaged export or a different manifest version.
function originalFile(name) {
  return execFileSync('git', ['cat-file', 'blob', policyRevision + ':' + name], {
    cwd: new URL('../', import.meta.url), windowsHide: true
  });
}
const originals = new Map(policyFiles.map(name => [name, name === 'allowedRoutes.json'
  ? Buffer.from(JSON.stringify(JSON.parse(originalFile('aleph.config.json')).allowedRoutes))
  : originalFile(name)]));

export function policyFixture({ revision = policyRevision, replace = {} } = {}) {
  const files = {};
  const entries = [];
  for (const name of policyFiles) {
    const bytes = replace[name] ?? originals.get(name);
    files[name] = bytes.toString('base64');
    entries.push({ file: name, sha256: sha256(bytes) });
  }
  const manifest = Buffer.from(JSON.stringify({ version: revision, algorithm: 'SHA256', files: entries }));
  return { manifest: manifest.toString('base64'), manifestSha256: sha256(manifest), files };
}

export const fixtureEnv = { STAGE10_POLICY_BACKUP: JSON.stringify(policyFixture()),
  STAGE10_POLICY_BACKUP_DIR: join(tmpdir(), 'stage10-no-backup-' + randomUUID()) };
