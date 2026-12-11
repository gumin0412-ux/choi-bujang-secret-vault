import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { fixtureEnv, policyFixture } from './stage10-policy-fixture.mjs';

import handler, {
  createRestoreHandler
} from '../api/notes/restore.js';

import {
  digest,
  practiceDatabase,
  practiceNote
} from '../scripts/recovery-check.mjs';

async function call(fn, method, body) {
  const res = {
    setHeader() {},
    status(code) {
      this.code = code;
      return this;
    },
    json(data) {
      this.data = data;
      return this;
    }
  };

  await fn({
    method,
    body,
    headers: {}
  }, res);

  return res;
}

test('stage10_http_anonymous_denied', async () => {
  const r = await call(handler, 'POST', {});
  assert.equal(r.code, 401);
});

test('stage10_http_wrong_method_denied', async () => {
  const r = await call(handler, 'GET', {});
  assert.equal(r.code, 405);
});

test('stage10_http_owner_restore_and_retry', async () => {
  const note = practiceNote();
  const other = practiceNote();
  const db = practiceDatabase([other]);
  const bytes = Buffer.from(JSON.stringify(note));

  const restore = createRestoreHandler(
    async () => ({
      identity: { userId: note.owner_id },
      database: db.client
    }),
    {
      ...fixtureEnv,
      STAGE10_BACKUP_BASE64: bytes.toString('base64'),
      STAGE10_BACKUP_SHA256: digest(bytes)
    }
  );

  const first = await call(
    restore, 'POST', { id: note.id }
  );

  assert.equal(first.code, 201);

  const retry = await call(
    restore, 'POST', { id: note.id }
  );

  assert.equal(retry.code, 200);
  assert.equal(retry.data.result, 'already_present');

  assert.deepEqual(
    [...db.rows.values()], [other, note]
  );
});

test('stage10_http_other_owner_denied', async () => {
  const note = practiceNote();
  const db = practiceDatabase();
  const bytes = Buffer.from(JSON.stringify(note));

  const restore = createRestoreHandler(
    async () => ({
      identity: { userId: randomUUID() },
      database: db.client
    }),
    {
      ...fixtureEnv,
      STAGE10_BACKUP_BASE64: bytes.toString('base64'),
      STAGE10_BACKUP_SHA256: digest(bytes)
    }
  );

  const r = await call(
    restore, 'POST', { id: note.id }
  );

  assert.equal(r.code, 404);
  assert.deepEqual(db.methods, []);
});

test('stage10_http_invalid_backup_denied', async () => {
  const note = practiceNote();
  const db = practiceDatabase();
  const bytes = Buffer.from(JSON.stringify(note));

  const restore = createRestoreHandler(
    async () => ({
      identity: { userId: note.owner_id },
      database: db.client
    }),
    {
      ...fixtureEnv,
      STAGE10_BACKUP_BASE64: bytes.toString('base64'),
      STAGE10_BACKUP_SHA256: '0'.repeat(64)
    }
  );

  const r = await call(
    restore, 'POST', { id: note.id }
  );

  assert.equal(r.code, 503);
  assert.deepEqual(db.methods, []);
});

test('missing note, missing policy and damaged policy stop the HTTP route before storage', async () => {
  const note = practiceNote();
  const bytes = Buffer.from(JSON.stringify(note));
  const serverNote = { STAGE10_BACKUP_BASE64: bytes.toString('base64'), STAGE10_BACKUP_SHA256: digest(bytes) };
  const damaged = policyFixture();
  delete damaged.files['src/decider.mjs'];
  for (const env of [fixtureEnv, { STAGE10_POLICY_BACKUP_DIR: fixtureEnv.STAGE10_POLICY_BACKUP_DIR, ...serverNote },
    { ...fixtureEnv, ...serverNote, STAGE10_POLICY_BACKUP: JSON.stringify(damaged) }]) {
    const db = practiceDatabase();
    const route = createRestoreHandler(async () => ({ identity: { userId: note.owner_id }, database: db.client }), env);
    assert.equal((await call(route, 'POST', { id: note.id })).code, 503);
    assert.deepEqual(db.methods, []);
  }
});

test('repair only the server-designated ID and owner, reject client backup fields and owner conflicts', async () => {
  const note = practiceNote();
  const sibling = { ...practiceNote(), owner_id: note.owner_id };
  const other = practiceNote();
  const bytes = Buffer.from(JSON.stringify(note));
  const db = practiceDatabase([other, sibling, { ...note, title: '다름', content: '다름' }]);
  const route = createRestoreHandler(async () => ({ identity: { userId: note.owner_id }, database: db.client }),
    { ...fixtureEnv, STAGE10_BACKUP_BASE64: bytes.toString('base64'), STAGE10_BACKUP_SHA256: digest(bytes) });
  for (const extra of [{ owner_id: note.owner_id }, { title: '클라이언트' }, { backup: {} }, { content: '' }]) {
    assert.equal((await call(route, 'POST', { id: note.id, ...extra })).code, 400);
  }
  assert.equal((await call(route, 'POST', { id: sibling.id })).code, 404);
  assert.deepEqual(db.methods, []);
  const repaired = await call(route, 'POST', { id: note.id });
  assert.equal(repaired.code, 200);
  assert.deepEqual(repaired.data, { id: note.id, result: 'restored' });
  assert.deepEqual(db.methods, ['POST', 'GET', 'PATCH', 'GET']);
  assert.deepEqual([...db.rows.values()], [other, sibling, note]);
  const conflict = { ...note, owner_id: other.owner_id };
  db.rows.set(note.id, conflict);
  assert.equal((await call(route, 'POST', { id: note.id })).code, 409);
  assert.deepEqual([...db.rows.values()], [other, sibling, conflict]);
});
