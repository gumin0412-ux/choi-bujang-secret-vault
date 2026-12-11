import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { digest, practiceDatabase, practiceNote as fixture } from '../scripts/recovery-check.mjs';
import { restoreNote as restore } from '../scripts/restore-note.mjs';
import { runAttackChecks } from '../src/attack-check.mjs';
import { fixtureEnv } from './stage10-policy-fixture.mjs';

const asBytes = value => Buffer.from(JSON.stringify(value));
const restoreNote = (bytes, saved, db) => restore(bytes, saved, db, fixtureEnv);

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

for (const column of ['owner_id', 'legacy_id', 'created_at']) {
  test('an existing note with a different ' + column + ' is preserved', async () => {
    const note = { ...fixture(), legacy_id: 1, created_at: null };
    const changes = { ...fixture(), legacy_id: 2, created_at: '2026-10-02T00:00:00Z' };
    const existing = { ...note, [column]: changes[column] };
    const db = practiceDatabase([existing]);
    const bytes = asBytes(note);
    await assert.rejects(restoreNote(bytes, digest(bytes), db.client), /일치하지/u);
    assert.deepEqual([...db.rows.values()], [existing]);
    assert.ok(!db.methods.includes('PATCH'));
  });
}

for (const column of ['title', 'content']) {
  test('restore a same-owner change to ' + column + ' and preserve other rows and stored metadata', async () => {
    const note = { ...fixture(), updated_at: null };
    const changed = { ...note, [column]: '수정된 값', updated_at: '2026-10-02T00:00:00Z', audit_ref: 5 };
    const sibling = { ...fixture(), owner_id: note.owner_id };
    const other = fixture();
    const db = practiceDatabase([sibling, changed, other]);
    const bytes = asBytes(note);
    assert.equal(await restoreNote(bytes, digest(bytes), db.client), 'restored');
    assert.deepEqual(db.methods, ['POST', 'GET', 'PATCH', 'GET']);
    assert.equal(await restoreNote(bytes, digest(bytes), db.client), 'already_present');
    assert.deepEqual([...db.rows.values()], [sibling, { ...changed, [column]: note[column] }, other]);
  });
}

test('a later updated_at alone is preserved on an idempotent retry', async () => {
  const note = { ...fixture(), updated_at: null };
  const existing = { ...note, updated_at: '2026-10-02T00:00:00Z' };
  const db = practiceDatabase([existing]);
  const bytes = asBytes(note);
  assert.equal(await restoreNote(bytes, digest(bytes), db.client), 'already_present');
  assert.deepEqual([...db.rows.values()], [existing]);
  assert.ok(!db.methods.includes('PATCH'));
});

test('reject an owner change between the read and the scoped update', async () => {
  const note = fixture();
  const changed = { ...note, content: '수정됨' };
  const conflict = { ...changed, owner_id: randomUUID() };
  const db = practiceDatabase([changed], { beforeRequest(method, rows) {
    if (method === 'PATCH') rows.set(note.id, conflict);
  } });
  const bytes = asBytes(note);
  await assert.rejects(restoreNote(bytes, digest(bytes), db.client), /일치하지/u);
  assert.deepEqual([...db.rows.values()], [conflict]);
});

test('report a stored content hash mismatch even after the database acknowledges an update', async () => {
  const note = fixture();
  let reads = 0;
  const db = practiceDatabase([{ ...note, title: '수정본' }], { beforeRequest(method, rows) {
    if (method === 'GET' && ++reads === 2) rows.set(note.id, { ...note, content: note.content.trimEnd() });
  } });
  const bytes = asBytes(note);
  await assert.rejects(restoreNote(bytes, digest(bytes), db.client), /본문 SHA-256/u);
  assert.deepEqual(db.methods, ['POST', 'GET', 'PATCH', 'GET']);
});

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
  const config = JSON.parse(readFileSync(new URL('../aleph.config.json', import.meta.url), 'utf8'));
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    requests.push(url.pathname);
    if (url.origin === new URL(config.originalApiUrl).origin) {
      assert.equal(init.method, 'HEAD');
      assert.equal(url.searchParams.get('limit'), '0');
      return new Response(null, { status: 403 });
    }
    assert.equal(url.origin, 'https://practice.invalid');
    assert.equal(init.method ?? 'GET', 'GET');
    if (/^\/api\/notes\/[a-f0-9-]{36}$/u.test(url.pathname)) {
      assert.equal(new Headers(init.headers).has('authorization'), false);
      return new Response(null, { status: 401 });
    }
    switch (url.pathname) {
      case '/data.json': return new Response(null, { status: 404 });
      case '/api/notes': return new Response(null, { status: 401 });
      case '/api/announcements': return new Response(null, { status: 401 });
      case '/aleph.json': return Response.json({ step: 10 });
      case '/': return new Response(null, { headers: { 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'" } });
      default: throw new Error('Unexpected practice request');
    }
  });
  const bytes = asBytes(fixture());
  const failures = [];
  const checks = await runAttackChecks({ ...config, step: 10, publicAppUrl: 'https://practice.invalid' }, {
    recoveryEnv: { ...fixtureEnv, STAGE10_BACKUP_BASE64: bytes.toString('base64'), STAGE10_BACKUP_SHA256: digest(bytes) },
    httpTarget: '로컬 모의 HTTP', onFailure: id => failures.push(id)
  });
  assert.deepEqual(failures, []);
  assert.ok(checks.length <= 20);
  assert.equal(new Set(checks.map(check => check.attackId)).size, checks.length);
  for (const check of checks) {
    assert.deepEqual(Object.keys(check).sort(), ['attackId', 'expected', 'observed']);
    assert.ok(check.expected.length <= 300 && check.observed.length <= 300);
  }
  assert.deepEqual(checks.slice(0, 4).map(check => check.attackId),
    ['stage10_policy_backup', 'stage10_note_restore', 'stage10_restore_refusal', 'stage10_owner_retest']);
  assert.equal(requests.length, 8);
  const observed = Object.fromEntries(checks.map(check => [check.attackId, check.observed]));
  assert.match(observed.stage10_note_restore, /restored.+already_present/u);
  assert.match(observed.stage10_restore_refusal, /DB 요청 0건.+충돌 거부/u);
  assert.match(observed.stage10_anonymous_note, /HTTP 401$/u);
  assert.match(observed.stage5_direct_read, /로컬 모의 HTTP.*403/u);
  assert.match(observed.stage10_owner_retest, /201\/200\/200\/200\/404.+404\/404\/404/u);
  assert.match(observed.stage7_post_restore, /allow\/step_up\/allow/u);
  assert.match(observed.stage8_resource_group_1, /GET=allow.+GET=deny/u);
  assert.match(observed.stage9_detection, /observe 4, propose_revocation 2/u);
});

test('post-recovery checks record an unexpected success and a pending request, then run later fixtures', async t => {
  const config = JSON.parse(readFileSync(new URL('../aleph.config.json', import.meta.url), 'utf8'));
  const bytes = asBytes(fixture());
  const failures = [];
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname === '/api/notes') return new Response(null, { status: 200 });
    throw new Error('offline fixture');
  });
  const checks = await runAttackChecks({ ...config, step: 10, publicAppUrl: 'https://practice.invalid' }, {
    recoveryEnv: { ...fixtureEnv, STAGE10_BACKUP_BASE64: bytes.toString('base64'), STAGE10_BACKUP_SHA256: digest(bytes) },
    httpTarget: '로컬 모의 HTTP', onFailure: id => failures.push(id)
  });
  const observed = Object.fromEntries(checks.map(check => [check.attackId, check.observed]));
  assert.match(observed.anonymous_api_read, /불일치 HTTP 200/u);
  assert.match(observed.security_headers, /미측정/u);
  assert.ok(failures.includes('anonymous_api_read') && failures.includes('security_headers'));
  assert.match(observed.stage9_detection, /실제 반환값 일치/u);
});
