import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { digest, practiceDatabase, practiceNote as fixture } from '../scripts/recovery-check.mjs';
import { restoreNote } from '../scripts/restore-note.mjs';
import { runAttackChecks } from '../src/attack-check.mjs';

const asBytes = value => Buffer.from(JSON.stringify(value));

test('restore one exported row with its original owner and metadata', async () => {
  const other = fixture();
  const db = practiceDatabase([other]);
  const note = { ...fixture(), legacy_id: null, created_at: '2026-10-01T00:00:00.123456Z' };
  const exported = [{ ...note, id: note.id.toUpperCase(), owner_id: note.owner_id.toUpperCase() }];
  const bytes = Buffer.from('\uFEFF' + JSON.stringify(exported));
  assert.equal(await restoreNote(bytes, digest(bytes).toUpperCase(), db.client), 'restored');
  assert.deepEqual([...db.rows.values()], [other, note]);
  assert.deepEqual(db.methods, ['POST', 'GET']);
});

test('concurrent restores leave exactly one verified note', async () => {
  const db = practiceDatabase();
  const note = fixture();
  const bytes = asBytes(note);
  const restore = () => restoreNote(bytes, digest(bytes), db.client);
  assert.deepEqual((await Promise.all([restore(), restore()])).sort(), ['already_present', 'restored']);
  assert.deepEqual([...db.rows.values()], [note]);
});

for (const column of ['owner_id', 'title', 'content', 'legacy_id', 'updated_at']) {
  test('an existing note with a different ' + column + ' is preserved', async () => {
    const note = { ...fixture(), legacy_id: 1, updated_at: null };
    const changes = { ...fixture(), legacy_id: 2, updated_at: '2026-10-02T00:00:00Z' };
    const existing = { ...note, [column]: changes[column] };
    if (column === 'title') existing.title += ' (수정)';
    const db = practiceDatabase([existing]);
    const bytes = asBytes(note);
    await assert.rejects(restoreNote(bytes, digest(bytes), db.client), /일치하지/u);
    assert.deepEqual([...db.rows.values()], [existing]);
  });
}

test('a changed file or invalid saved digest is refused before database access', async () => {
  const db = practiceDatabase();
  const note = fixture();
  const bytes = asBytes(note);
  const changed = asBytes({ ...note, owner_id: randomUUID() });
  await assert.rejects(restoreNote(changed, digest(bytes), db.client), /SHA-256/u);
  await assert.rejects(restoreNote(bytes, '', db.client), /SHA-256/u);
  assert.deepEqual(db.methods, []);
});

test('refuse malformed, unowned and multi-note backups before any write', async () => {
  const db = practiceDatabase();
  const note = fixture();
  for (const bytes of [
    Buffer.from('{'), Buffer.from([0xff]), asBytes([]), asBytes([note, fixture()]),
    asBytes({ ...note, owner_id: null }), asBytes({ ...note, id: 'invalid' }),
    asBytes({ ...note, content: null }), asBytes({ ...note, legacy_id: {} }),
    asBytes({ ...note, created_at: 'now' }), asBytes({ ...note, unsupported_column: true })
  ]) {
    await assert.rejects(restoreNote(bytes, digest(bytes), db.client));
  }
  assert.deepEqual(db.methods, []);
});

test('a failed read-back is reported and a retry verifies the original insert', async () => {
  const db = practiceDatabase([], { failFirstRead: true });
  const note = fixture();
  const bytes = asBytes(note);
  await assert.rejects(restoreNote(bytes, digest(bytes), db.client), /조회에 실패/u);
  assert.equal(await restoreNote(bytes, digest(bytes), db.client), 'already_present');
  assert.deepEqual([...db.rows.values()], [note]);
});


test('legacy body backup compatibility', async () => {
  const note = fixture();
  const db = practiceDatabase();
  const { content, ...fields } = note;
  const bytes = asBytes({ ...fields, body: content });

  assert.equal(
    await restoreNote(bytes, digest(bytes), db.client),
    'restored'
  );

  assert.deepEqual([...db.rows.values()], [note]);
});

test('conflicting backup body and content are rejected', async () => {
  const note = fixture();
  const db = practiceDatabase();
  const bytes = asBytes({
    ...note,
    body: note.content + ' conflict'
  });

  await assert.rejects(
    restoreNote(bytes, digest(bytes), db.client)
  );

  assert.deepEqual(db.methods, []);
});

test('Stage 10 submission runs recovery checks and fits the 20-entry limit', async t => {
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://practice.invalid');
    assert.equal(init.method ?? 'GET', 'GET');
    if (/^\/api\/notes\/[a-f0-9-]{36}$/u.test(url.pathname)) {
      assert.equal(new Headers(init.headers).has('authorization'), false);
      return new Response(null, { status: 401 });
    }
    switch (url.pathname) {
      case '/data.json': return new Response(null, { status: 404 });
      case '/api/notes': return new Response(null, { status: 401 });
      case '/aleph.json': return Response.json({ step: 10 });
      case '/': return new Response(null);
      default: throw new Error('Unexpected practice request');
    }
  });
  const checks = await runAttackChecks({
    step: 10, publicAppUrl: 'https://practice.invalid', sampleMarker: 'practice'
  });
  assert.ok(checks.length <= 20);
  assert.equal(new Set(checks.map(check => check.attackId)).size, checks.length);
  const observed = Object.fromEntries(checks.map(check => [check.attackId, check.observed]));
  assert.match(observed.stage10_note_restore, /restored.+already_present/u);
  assert.match(observed.stage10_restore_refusal, /DB 요청 0건.+충돌 거부/u);
  assert.match(observed.stage10_anonymous_note, /HTTP 401$/u);
});
