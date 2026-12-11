import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { policyFiles, policyRevision, sha256 } from '../scripts/recovery-policy.mjs';

// Build a new test export from the repository's public policy sources. Never open a private backup in tests.
export function policyFixture({ revision = policyRevision, replace = {} } = {}) {
  const files = {};
  const entries = [];
  for (const name of policyFiles) {
    let bytes = replace[name];
    if (!bytes && name === 'allowedRoutes.json') {
      const config = JSON.parse(readFileSync(new URL('../aleph.config.json', import.meta.url), 'utf8'));
      bytes = Buffer.from(JSON.stringify(config.allowedRoutes));
    }
    bytes ??= readFileSync(new URL('../' + name, import.meta.url));
    files[name] = bytes.toString('base64');
    entries.push({ file: name, sha256: sha256(bytes) });
  }
  const manifest = Buffer.from(JSON.stringify({ version: revision, algorithm: 'SHA256', files: entries }));
  return { manifest: manifest.toString('base64'), manifestSha256: sha256(manifest), files };
}

export const fixtureEnv = { STAGE10_POLICY_BACKUP: JSON.stringify(policyFixture()),
  STAGE10_POLICY_BACKUP_DIR: join(tmpdir(), 'stage10-no-backup-' + randomUUID()) };
