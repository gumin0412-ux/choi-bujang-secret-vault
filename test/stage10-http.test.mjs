import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';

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