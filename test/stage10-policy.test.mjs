import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { policyRevision, verifyRecoveryPolicy } from '../scripts/recovery-policy.mjs';
import { prepareServerRecovery } from '../scripts/restore-note.mjs';
import { runAttackChecks } from '../src/attack-check.mjs';
import { fixtureEnv, policyFixture } from './stage10-policy-fixture.mjs';
import { digest, practiceNote } from '../scripts/recovery-check.mjs';

test('read the saved manifest and every safe file again on each preflight', async t => {
  const root = await mkdtemp(join(tmpdir(), 'stage10-policy-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { STAGE10_POLICY_BACKUP_DIR: root };
  const copy = policyFixture();
  await assert.rejects(verifyRecoveryPolicy(env));
  await writeFile(join(root, 'manifest.json'), Buffer.from(copy.manifest, 'base64'));
  await writeFile(join(root, 'manifest.sha256'), copy.manifestSha256 + '\r\n');
  for (const [name, value] of Object.entries(copy.files)) {
    const file = join(root, 'safe', name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(value, 'base64'));
  }
  assert.deepEqual(await verifyRecoveryPolicy(env), { revision: policyRevision, files: 12 });
  const note = practiceNote();
  const bytes = Buffer.from(JSON.stringify(note));
  await mkdir(join(root, 'note-backup'));
  await writeFile(join(root, 'note-backup', 'note-b.json'), bytes);
  await writeFile(join(root, 'note-backup', 'note-b.json.sha256'), digest(bytes));
  const recovery = await prepareServerRecovery(env);
  assert.equal(recovery.id, note.id);
  assert.equal(recovery.ownerId, note.owner_id);
  await writeFile(join(root, 'safe', 'src', 'decider.mjs'), 'changed in fixture');
  await assert.rejects(prepareServerRecovery(env), /정책/u);
});

test('reject bad saved checksums, missing items, changed policies and a different original revision', async () => {
  const copy = policyFixture();
  const missing = { ...copy.files };
  delete missing['allowedRoutes.json'];
  for (const invalid of [
    { ...copy, manifestSha256: '0'.repeat(64) },
    { ...copy, manifest: Buffer.from('{}').toString('base64') },
    { ...copy, files: missing },
    { ...copy, files: { ...copy.files, 'allowedRoutes.json': Buffer.from('[]').toString('base64') } },
    policyFixture({ revision: '0'.repeat(40) }),
    policyFixture({ replace: { 'allowedRoutes.json': Buffer.from('[]') } })
  ]) {
    await assert.rejects(verifyRecoveryPolicy({ STAGE10_POLICY_BACKUP: JSON.stringify(invalid) }), /정책/u);
  }
});

test('a failed preflight stops the Stage 10 retest before the first external request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
  await assert.rejects(runAttackChecks({ step: 10, publicAppUrl: 'https://practice.invalid', sampleMarker: 'practice' },
    { recoveryEnv: { ...fixtureEnv, STAGE10_POLICY_BACKUP: '{}' } }), /정책/u);
  assert.equal(fetch.mock.callCount(), 0);
});
